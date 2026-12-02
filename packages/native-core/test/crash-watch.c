// A subprocess owns its signal handlers. A normal process exit, a headless
// runtime, and an OS fatal error all exercise the same published C observer.
#include "HotUpdaterCrashMarker.h"
#include <signal.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static void handled(int signal) { (void)signal; }
static void existing_handler(int signal) { _exit(128 + signal); }

int main(int argc, char **argv) {
    if (argc != 4 && argc != 6) return 2;
    const char *mode = argv[1];
    if (strcmp(mode, "prior") == 0) signal(SIGABRT, existing_handler);
    if (strcmp(mode, "handled") == 0) signal(SIGTRAP, handled);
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
    if (strcmp(mode, "handled") == 0) { raise(SIGTRAP); return 0; }
    if (strcmp(mode, "headless") == 0) hu_crash_watch_disarm(slot);
    abort();
}
