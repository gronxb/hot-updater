---
"@hot-updater/native-core": patch
"@hot-updater/react-native": patch
---

Fix native concurrency, lock-ordering, and data-race bugs across Android, iOS, and the shared C crash marker (`HotUpdaterCrashMarker.c`), with deterministic regression tests and Thread Sanitizer verification.
