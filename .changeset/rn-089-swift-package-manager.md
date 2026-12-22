---
"@hot-updater/apple-helper": patch
"@hot-updater/plugin-core": patch
"@hot-updater/react-native": patch
---

Backport React Native 0.89 Swift Package Manager support (#2145) to v1.1. An iOS native build with `installPods: true` runs `react-native spm update` instead of `pod install` in projects React Native builds with Swift Package Manager, and `@hot-updater/react-native` declares its Swift package name in `swiftpmConfig`.
