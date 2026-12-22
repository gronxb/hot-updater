---
"hot-updater": patch
"@hot-updater/apple-helper": patch
"@hot-updater/plugin-core": patch
"@hot-updater/react-native": patch
---

Support React Native 0.89 apps, which build iOS with Swift Package Manager by default. `hot-updater native-build ios` runs `react-native spm update` for them instead of `pod install`, and `@hot-updater/react-native` declares its Swift package name in `swiftpmConfig`.
