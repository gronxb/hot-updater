---
"@hot-updater/native-core": patch
"@hot-updater/react-native": patch
---

Launch selects an installed update with a fixed number of file reads. The install records its verified entry file beside the bundle, so startup no longer parses the manifest and checks every asset. Bundles installed by an earlier release are checked once on their next launch.
