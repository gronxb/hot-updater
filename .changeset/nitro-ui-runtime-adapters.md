---
"@hot-updater/native-core": minor
"@hot-updater/nitro-ui": minor
"@hot-updater/react-native": minor
"@hot-updater/bare": patch
"@hot-updater/cli-tools": patch
"@hot-updater/plugin-core": patch
"@hot-updater/apple-helper": patch
"@hot-updater/android-helper": patch
"@hot-updater/protocol": patch
"@hot-updater/console": patch
"@hot-updater/server": patch
"@hot-updater/test-utils": patch
"@hot-updater/aws": patch
"@hot-updater/azure": patch
"@hot-updater/cloudflare": patch
"@hot-updater/firebase": patch
"@hot-updater/supabase": patch
"@hot-updater/vercel": patch
"hot-updater": patch
---

Ship a runtime-independent native OTA client and a Nitro UI JavaScript SDK. Import `HotUpdater` from `@hot-updater/nitro-ui` in the app and `nitroUI()` from `@hot-updater/nitro-ui/adapter` in the deployment config. React Native CLI projects can configure `reactNativeCli()` from `@hot-updater/react-native/adapter`.

Nitro UI projects can build, import, and track native preview and release artifacts using app version or native fingerprint targeting.

New OTA deployments record the build adapter name in bundle metadata. The Console shows which adapter produced a bundle, including after promotion to another channel.

Nitro UI apps can configure Insights, Remote Config and custom client plugins with `HotUpdater.init({ plugins })`. The SDK reports native checks, downloads, verification failures and launch transitions, and persists each plugin’s storage across app launches.
