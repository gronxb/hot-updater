---
"@hot-updater/native-core": patch
"@hot-updater/react-native": patch
---

iOS no longer waits for the system's download daemon (`nsurlsessiond`) on the main thread while the app launches. Hot Updater created its background `URLSession` there, so the app stayed on its launch screen until the daemon answered. It now creates that session on another thread.
