#ifndef HOT_UPDATER_CRASH_MARKER_H
#define HOT_UPDATER_CRASH_MARKER_H
#ifdef __cplusplus
extern "C" {
#endif
// Paths must share a directory and remain valid for the app installation.
// Normal launch code atomically replaces the candidate with the current state.
int hu_crash_watch_register(const char *candidate, const char *marker);
void hu_crash_watch_arm(int slot);
void hu_crash_watch_disarm(int slot);
// Called from Android's uncaught-exception handler before forwarding the exception.
void hu_crash_watch_uncaught(void);
#ifdef __cplusplus
}
#endif
#endif
