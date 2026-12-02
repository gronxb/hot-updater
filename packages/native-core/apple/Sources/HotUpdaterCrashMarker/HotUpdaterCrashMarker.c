#include "HotUpdaterCrashMarker.h"
#include <errno.h>
#include <limits.h>
#include <pthread.h>
#include <signal.h>
#include <stdatomic.h>
#include <string.h>
#include <unistd.h>

enum { max_watches = 8 };
static struct { char candidate[PATH_MAX]; char marker[PATH_MAX]; } watches[max_watches];
static int count;
static pthread_mutex_t registration = PTHREAD_MUTEX_INITIALIZER;
static pthread_once_t installation = PTHREAD_ONCE_INIT;
_Static_assert(ATOMIC_INT_LOCK_FREE == 2, "Fatal signal handling needs lock-free state");
static atomic_uint armed;
static struct sigaction previous[NSIG];

void hu_crash_watch_uncaught(void) {
    int saved_errno = errno;
    unsigned observed = atomic_load_explicit(&armed, memory_order_acquire);
    // A process-wide failure cannot identify which of two active clients failed.
    for (int i = 0; i < max_watches; i++) {
        if (observed == (1u << i)) {
            // link neither allocates nor overwrites. The marker contains one whole
            // snapshot even if another thread is replacing the candidate right now.
            link(watches[i].candidate, watches[i].marker);
            break;
        }
    }
    errno = saved_errno;
}

static void handle(int number, siginfo_t *info, void *context) {
    hu_crash_watch_uncaught();
    const struct sigaction *old = &previous[number];
    if (old->sa_handler == SIG_DFL) {
        sigaction(number, old, NULL);
        raise(number);
    } else if (old->sa_handler != SIG_IGN) {
        if (old->sa_flags & SA_SIGINFO) old->sa_sigaction(number, info, context);
        else old->sa_handler(number);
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
    if (strlen(candidate) >= PATH_MAX || strlen(marker) >= PATH_MAX) return -1;
    pthread_mutex_lock(&registration);
    int slot = 0;
    while (slot < count && strcmp(watches[slot].marker, marker) != 0) slot++;
    if (slot == max_watches) slot = -1;
    else if (slot == count) {
        strcpy(watches[slot].candidate, candidate);
        strcpy(watches[slot].marker, marker);
        count++;
    }
    pthread_mutex_unlock(&registration);
    return slot;
}

void hu_crash_watch_arm(int slot) {
    if (slot < 0 || slot >= max_watches) return;
    pthread_once(&installation, install);
    atomic_fetch_or_explicit(&armed, 1u << slot, memory_order_release);
}

void hu_crash_watch_disarm(int slot) {
    if (slot < 0 || slot >= max_watches) return;
    atomic_fetch_and_explicit(&armed, ~(1u << slot), memory_order_release);
}
