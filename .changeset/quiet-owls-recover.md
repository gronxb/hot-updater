---
"@hot-updater/react-native": patch
---

Fix iOS crash recovery for a named instance whose bundle throws as it loads, before its HotUpdater module exists. A fatal whose JavaScript stack points at a bundle built elsewhere was blamed on the main instance, so the named instance's bad bundle was never rolled back. Such a fatal is now treated as unattributed and counts against every launch that has not been verified yet.
