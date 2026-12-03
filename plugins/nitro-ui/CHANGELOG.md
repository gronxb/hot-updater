# @hot-updater/nitro-ui

## 1.2.0-rc.65

### Patch Changes

- Updated dependencies [13cb1ee]
  - @hot-updater/protocol@1.2.0-rc.65
  - @hot-updater/plugin-insights@1.2.0-rc.65
  - @hot-updater/plugin-remote-config@1.2.0-rc.65
  - @hot-updater/native-core@1.2.0-rc.65

## 1.2.0-rc.64

### Minor Changes

- b70e4ef: Ship a runtime-independent native OTA client and a Nitro UI JavaScript SDK. Import `HotUpdater` from `@hot-updater/nitro-ui` in the app and `nitroUI()` from `@hot-updater/nitro-ui/adapter` in the deployment config. React Native CLI projects can configure `reactNativeCli()` from `@hot-updater/react-native/adapter`.

  Nitro UI projects can build, import, and track native preview and release artifacts using app version or native fingerprint targeting.

  New OTA deployments record the build adapter name in bundle metadata. The Console shows which adapter produced a bundle, including after promotion to another channel.

  Nitro UI apps can configure Insights, Remote Config and custom client plugins with `HotUpdater.init({ plugins })`. The SDK reports native checks, downloads, verification failures and launch transitions, and persists each plugin’s storage across app launches.

### Patch Changes

- 83fc8c1: Give each iOS update install its own temporary directory so consecutive installs cannot delete each other's downloads.
- Updated dependencies [83fc8c1]
- Updated dependencies [b70e4ef]
  - @hot-updater/native-core@1.2.0-rc.64
  - @hot-updater/protocol@1.2.0-rc.64
  - @hot-updater/plugin-insights@1.2.0-rc.64
  - @hot-updater/plugin-remote-config@1.2.0-rc.64
