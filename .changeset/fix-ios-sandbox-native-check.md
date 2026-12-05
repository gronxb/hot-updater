---
"@hot-updater/react-native": patch
---

Fix the iOS sandbox Release build by passing native-core check options directly when opening a channel from the sandbox. The public Objective-C and Swift check APIs are unchanged.
