---
"@hot-updater/react-native": patch
---

Enable recovery from bundle-loading errors in named Android brownfield React hosts. Call `HotUpdater.installReactHostExceptionHandler(host, bundleFile)` before starting the host, passing the bundle selected by the named instance's `getJSBundleFile()`. A failure before the Hot Updater module is created can then roll back that instance's bundle.
