---
"@hot-updater/native-core": patch
"@hot-updater/react-native": patch
---

Preparing the files an install already has does less work for each, on Android and iOS. With 40 files or more, progress in that step is reported 20 to 30 times instead of once per file. The index of built-in files is written at most once per install, and Android opens each APK at most once for all the files it copies.
