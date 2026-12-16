#include "HotUpdaterCrashMarker.h"
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <pthread.h>
#include <signal.h>
#include <stdlib.h>
#include <stdio.h>
#include <stdatomic.h>
#include <string.h>
#include <unistd.h>

// The signal handler reads one published watch, never the list.
// Keep each distinct registration until process exit so a concurrent fatal
// cannot read freed memory while normal code hands the runtime to another client.
struct watch {
    char *candidate;
    char *marker;
#if defined(__ANDROID__) || defined(HU_CRASH_WATCH_TEST_ANDROID)
    char *temporary;
#endif
    struct watch *next;
    int id;
    int armed;
};
static struct watch *watches;
static int count;
static pthread_mutex_t registration = PTHREAD_MUTEX_INITIALIZER;
static pthread_once_t installation = PTHREAD_ONCE_INIT;
_Static_assert(ATOMIC_POINTER_LOCK_FREE == 2, "Fatal signal handling needs lock-free state");
static _Atomic(struct watch *) observed;
static _Atomic(int) permanent_publish;
static struct sigaction previous[NSIG];

#if defined(__ANDROID__) || defined(HU_CRASH_WATCH_TEST_ANDROID)
// Android app domains can create and rename their own files but cannot hard link
// app_data_file objects. Keep the candidate intact in case a previous signal
// handler recovers and another, genuinely terminal failure follows.
static atomic_flag publishing = ATOMIC_FLAG_INIT;

static int copy_snapshot(int source, int target) {
    char block[256];
    size_t total = 0;
    for (;;) {
        ssize_t count = read(source, block, sizeof(block));
        if (count == 0) return total != 0;
        if (count < 0) {
            if (errno == EINTR) continue;
            return 0;
        }
        // The record contains two UUIDs and a flag. Bound I/O for a corrupt file.
        total += (size_t)count;
        if (total > 4096) return 0;
        for (ssize_t offset = 0; offset < count;) {
            ssize_t n = write(target, block + offset, (size_t)(count - offset));
            if (n < 0 && errno == EINTR) continue;
            if (n <= 0) return 0;
            offset += n;
        }
    }
}

static int publish_snapshot(const struct watch *watch) {
    // Never wait in a fatal handler, including if it interrupted this very call.
    if (atomic_flag_test_and_set_explicit(&publishing, memory_order_acquire)) return 0;
    int created = 0;
    if (access(watch->marker, F_OK) == -1 && errno == ENOENT) {
        int source = open(watch->candidate, O_RDONLY | O_CLOEXEC);
        if (source >= 0) {
            int target = open(watch->temporary, O_WRONLY | O_CREAT | O_TRUNC | O_NOFOLLOW | O_CLOEXEC, 0600);
            if (target >= 0) {
                int complete = copy_snapshot(source, target);
                int closed = close(target);
                created = complete && closed == 0 && rename(watch->temporary, watch->marker) == 0;
                if (!created) unlink(watch->temporary);
            }
            close(source);
        }
    }
    atomic_flag_clear_explicit(&publishing, memory_order_release);
    return created;
}
#else
static int publish_snapshot(const struct watch *watch) {
    return link(watch->candidate, watch->marker) == 0;
}
#endif

static const char *publish(void) {
    int saved_errno = errno;
    const struct watch *current = atomic_load_explicit(&observed, memory_order_acquire);
    const char *created = current && publish_snapshot(current) ? current->marker : NULL;
    errno = saved_errno;
    return created;
}

void hu_crash_watch_uncaught(void) {
    atomic_store_explicit(&permanent_publish, 1, memory_order_seq_cst);
    (void)publish();
}

// Observe an actual subsequent default delivery after a prior handler returns.
static void observe_default(int number, siginfo_t *info, void *context) {
    (void)info;
    (void)context;
    atomic_store_explicit(&permanent_publish, 1, memory_order_seq_cst);
    (void)publish();
    struct sigaction action = {0};
    action.sa_handler = SIG_DFL;
    sigemptyset(&action.sa_mask);
    sigaction(number, &action, NULL);
    raise(number);
}

static void handle(int number, siginfo_t *info, void *context) {
    const char *created = publish();
    const struct sigaction *old = &previous[number];
    if (old->sa_handler == SIG_DFL) {
        atomic_store_explicit(&permanent_publish, 1, memory_order_seq_cst);
        sigaction(number, old, NULL);
        raise(number);
    } else if (old->sa_handler != SIG_IGN) {
        if (old->sa_flags & SA_SIGINFO) old->sa_sigaction(number, info, context);
        else old->sa_handler(number);
        // A handler can consume a hardware signal, even with SA_RESETHAND.
        // Undo this observation if it returns, unless a concurrent terminal
        // failure (uncaught exception or default-handled signal) already
        // claimed the marker. If it restored the default, a queued re-raise
        // (or a new fault) must still terminate normally and publish its own
        // marker for that actual fatal delivery.
        int saved_errno = errno;
        struct sigaction current;
        if (sigaction(number, NULL, &current) == 0 && current.sa_handler == SIG_DFL) {
            current.sa_sigaction = observe_default;
            current.sa_flags |= SA_SIGINFO | SA_ONSTACK | SA_RESETHAND;
            sigaction(number, &current, NULL);
        }
        if (created && !atomic_load_explicit(&permanent_publish, memory_order_seq_cst)) {
            unlink(created);
            if (atomic_load_explicit(&permanent_publish, memory_order_seq_cst)) {
                (void)publish();
            }
        }
        errno = saved_errno;
    }
}

static void install(void) {
    const int signals[] = { SIGABRT, SIGBUS, SIGFPE, SIGILL, SIGSEGV, SIGTRAP };
    for (size_t i = 0; i < sizeof(signals) / sizeof(signals[0]); i++) {
        int number = signals[i];
        struct sigaction action;
        if (sigaction(number, NULL, &action) != 0 || action.sa_handler == SIG_IGN) continue;
        previous[number] = action;
        action.sa_sigaction = handle;
        action.sa_flags |= SA_SIGINFO | SA_ONSTACK;
        sigaction(number, &action, NULL);
    }
}

int hu_crash_watch_register(const char *candidate, const char *marker) {
    pthread_mutex_lock(&registration);
    struct watch *item = watches;
    while (item && strcmp(item->marker, marker) != 0) item = item->next;
    if (!item && count < INT_MAX) {
        item = calloc(1, sizeof(*item));
        if (item) {
            item->candidate = strdup(candidate);
            item->marker = strdup(marker);
#if defined(__ANDROID__) || defined(HU_CRASH_WATCH_TEST_ANDROID)
            // Outside the store: cleanup may prune it while the running bundle crashes.
            size_t capacity = strlen(candidate) + 32;
            item->temporary = malloc(capacity);
            if (item->temporary) snprintf(item->temporary, capacity, "%s.%ld.tmp", candidate, (long)getpid());
            int complete = item->candidate && item->marker && item->temporary;
#else
            int complete = item->candidate && item->marker;
#endif
            if (complete) {
                item->id = count++;
                item->next = watches;
                watches = item;
            } else {
                free(item->candidate);
                free(item->marker);
#if defined(__ANDROID__) || defined(HU_CRASH_WATCH_TEST_ANDROID)
                free(item->temporary);
#endif
                free(item);
                item = NULL;
            }
        }
    }
    int id = item && strcmp(item->candidate, candidate) == 0 ? item->id : -1;
    pthread_mutex_unlock(&registration);
    return id;
}

static void set_armed(int id, int enabled) {
    if (id < 0) return;
    pthread_mutex_lock(&registration);
    int armed_count = 0;
    struct watch *current = NULL;
    for (struct watch *item = watches; item; item = item->next) {
        if (item->id == id) item->armed = enabled;
        if (item->armed) {
            armed_count++;
            current = item;
        }
    }
    // A process-wide failure cannot identify which of two active clients failed.
    if (enabled) atomic_store_explicit(&permanent_publish, 0, memory_order_seq_cst);
    atomic_store_explicit(&observed, armed_count == 1 ? current : NULL, memory_order_release);
    pthread_mutex_unlock(&registration);
}

void hu_crash_watch_arm(int slot) {
    if (slot < 0) return;
    pthread_once(&installation, install);
    set_armed(slot, 1);
}

void hu_crash_watch_disarm(int slot) { set_armed(slot, 0); }
