---
"hot-updater": patch
"@hot-updater/apple-helper": patch
"@hot-updater/cli-tools": patch
"@hot-updater/protocol": patch
"@hot-updater/plugin-core": patch
---

Respect the selected app runtime in CLI diagnostics, fingerprints, artifact imports and native builds. A SwiftPM-only iOS app can build without CocoaPods, and a Nitro UI app using pods skips React Native Codegen. Scope expo-updates conflict checks to the app being initialized, bundled or built. An iOS scheme with no `installPods` setting installs pods when the project has a Podfile after prebuild.
