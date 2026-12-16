// A subprocess owns its signal handlers. A normal process exit, a headless
// runtime, and an OS fatal error all exercise the same published C observer.
#include "HotUpdaterCrashMarker.h"
#include <pthread.h>
#include <signal.h>
#include <stdatomic.h>
#include <errno.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#ifdef HU_CRASH_WATCH_TEST_ANDROID
// Match Android's untrusted_app SELinux denial even on a POSIX CI host.
int hu_test_denied_link(const char *source, const char *target) {
    (void)source; (void)target;
    errno = EACCES;
    return -1;
}
#endif

static void handled(int signal) { (void)signal; }
static _Atomic(int) concurrent_trigger = 0;
static _Atomic(int) concurrent_done = 0;
static void *uncaught_worker(void *arg) {
    (void)arg;
    while (!atomic_load_explicit(&concurrent_trigger, memory_order_acquire)) {}
    hu_crash_watch_uncaught();
    atomic_store_explicit(&concurrent_done, 1, memory_order_release);
    return NULL;
}
static void handled_with_concurrent_uncaught(int signal) {
    (void)signal;
    atomic_store_explicit(&concurrent_trigger, 1, memory_order_release);
    while (!atomic_load_explicit(&concurrent_done, memory_order_acquire)) {}
}
static void handled_once(int number) {
    struct sigaction action = {0};
    action.sa_handler = SIG_DFL;
    sigemptyset(&action.sa_mask);
    sigaction(number, &action, NULL);
}
static void existing_handler(int signal) { _exit(128 + signal); }

int main(int argc, char **argv) {
    if (argc != 4 && argc != 6) return 2;
    const char *mode = argv[1];
    if (strcmp(mode, "prior") == 0) signal(SIGABRT, existing_handler);
    int once = strncmp(mode, "handled-once", strlen("handled-once")) == 0;
    if (once) {
        struct sigaction action = {0};
        action.sa_handler = handled_once;
        sigemptyset(&action.sa_mask);
        sigaction(SIGFPE, &action, NULL);
    }
    if (strcmp(mode, "handled") == 0 || strcmp(mode, "handled-fatal") == 0) signal(SIGTRAP, handled);
    if (strcmp(mode, "handled-concurrent-uncaught") == 0) {
        signal(SIGTRAP, handled_with_concurrent_uncaught);
    }
    int slot = hu_crash_watch_register(argv[2], argv[3]);
    if (slot < 0) return 2;
    hu_crash_watch_arm(slot);
    if (argc == 6) {
        int second = hu_crash_watch_register(argv[4], argv[5]);
        if (second < 0 || second == slot) return 2;
        hu_crash_watch_arm(second);
        if (strcmp(mode, "handoff") == 0) hu_crash_watch_disarm(slot);
    }
    if (strcmp(mode, "normal") == 0) return 0;
    if (once || strcmp(mode, "handled") == 0 || strcmp(mode, "handled-fatal") == 0) {
        raise(once ? SIGFPE : SIGTRAP);
        if (access(argv[3], F_OK) == 0) return 2;
        if (strcmp(mode, "handled") == 0 || strcmp(mode, "handled-once") == 0) return 0;
        if (once) raise(SIGFPE);
    }
    if (strcmp(mode, "handled-concurrent-uncaught") == 0) {
        pthread_t worker;
        if (pthread_create(&worker, NULL, uncaught_worker, NULL) != 0) return 2;
        raise(SIGTRAP);
        pthread_join(worker, NULL);
        return 0;
    }
    if (strcmp(mode, "java-exit") == 0) {
        hu_crash_watch_uncaught();
        hu_crash_watch_uncaught();
        return 0;
    }
    if (strcmp(mode, "headless") == 0) hu_crash_watch_disarm(slot);
    abort();
}
