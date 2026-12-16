---
"@hot-updater/native-core": patch
"@hot-updater/react-native": patch
---

Defer Android's OkHttp download client initialization until the first download so bundle lookup skips that work on the main thread.
