#include "HotUpdaterCrashMarker.h"
#include <errno.h>
#include <limits.h>
#include <pthread.h>
#include <signal.h>
#include <stdlib.h>
#include <stdatomic.h>
#include <string.h>
#include <unistd.h>

// The signal handler reads a single immutable pair of paths, never the list.
// Keep each distinct registration until process exit so a concurrent fatal
// cannot read freed memory while normal code hands the runtime to another client.
struct watch {
    char *candidate;
    char *marker;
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
static struct sigaction previous[NSIG];

static const char *publish(void) {
    const char *created = NULL;
    int saved_errno = errno;
    const struct watch *current = atomic_load_explicit(&observed, memory_order_acquire);
    // link neither allocates nor overwrites. The marker contains one whole
    // snapshot even if another thread is replacing the candidate right now.
    if (current && link(current->candidate, current->marker) == 0) created = current->marker;
    errno = saved_errno;
    return created;
}

void hu_crash_watch_uncaught(void) { (void)publish(); }

static void handle(int number, siginfo_t *info, void *context) {
    const char *created = publish();
    const struct sigaction *old = &previous[number];
    if (old->sa_handler == SIG_DFL) {
        sigaction(number, old, NULL);
        raise(number);
    } else if (old->sa_handler != SIG_IGN) {
        if (old->sa_flags & SA_SIGINFO) old->sa_sigaction(number, info, context);
        else old->sa_handler(number);
        // Some runtimes catch hardware signals as part of normal execution.
        // A handler that returns without restoring the default disposition
        // handled this signal. Its process is still alive.
        if (created) {
            int saved_errno = errno;
            struct sigaction current;
            if (sigaction(number, NULL, &current) == 0 && current.sa_handler != SIG_DFL) unlink(created);
            errno = saved_errno;
        }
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
            if (item->candidate && item->marker) {
                item->id = count++;
                item->next = watches;
                watches = item;
            } else {
                free(item->candidate);
                free(item->marker);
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
    atomic_store_explicit(&observed, armed_count == 1 ? current : NULL, memory_order_release);
    pthread_mutex_unlock(&registration);
}

void hu_crash_watch_arm(int slot) {
    if (slot < 0) return;
    pthread_once(&installation, install);
    set_armed(slot, 1);
}

void hu_crash_watch_disarm(int slot) { set_armed(slot, 0); }
