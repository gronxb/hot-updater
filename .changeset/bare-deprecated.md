---
"@hot-updater/bare": minor
"@hot-updater/expo": minor
"hot-updater": minor
---

`@hot-updater/bare` is deprecated. React Native CLI projects build with `reactNativeCli()` from `@hot-updater/react-native/adapter`, which the app's SDK package already installs, and `init` writes it. `bare()` still works; `doctor` warns `BUILD_ADAPTER_BARE_DEPRECATED` while a config uses it and names the replacement. `@hot-updater/expo` no longer depends on `@hot-updater/bare`: it carries its own copy of the Hermes compile step, so an Expo project no longer installs it.
