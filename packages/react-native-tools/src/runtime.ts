import type { RuntimeHostChecks } from "@hot-updater/plugin-core";

import { reactNativeWindowsCmakeProperty } from "./declaredApp.js";
import { prepareReactNativePods } from "./preparePods.js";
import { reactNativeSandbox } from "./sandbox.js";

export { defaultWindowsCmakePropertyForApp } from "./declaredApp.js";

/** React Native's release bundle hooks, including Objective-C and Kotlin's Companion. */
export const reactNativeHost: RuntimeHostChecks = {
  checkNativeConfig: true,
  files: {
    ios: ["**/{AppDelegate,SceneDelegate}.{swift,mm,m}"],
    android: ["**/MainApplication.{kt,java}"],
  },
  inspect(platform, files) {
    const ios = platform === "ios";
    const paths = files.map((file) => file.path);
    if (files.length === 0) {
      return {
        bundleProviderConfigured: false,
        issues: [
          {
            type: "error",
            platform,
            code: ios ? "APP_DELEGATE_NOT_FOUND" : "MAIN_APPLICATION_NOT_FOUND",
            message: ios
              ? "iOS AppDelegate or SceneDelegate file was not found."
              : "Android MainApplication file was not found.",
            resolution: ios
              ? "Add HotUpdater.bundleURL() to the app's iOS bundleURL provider."
              : "Add HotUpdater.getJSBundleFile(applicationContext) to the Android host configuration.",
          },
        ],
      };
    }
    const pattern = ios
      ? /HotUpdater\.bundleURL\s*\(|\[HotUpdater\s+bundleURL(?:WithBundle)?:?/u
      : /HotUpdater\s*(?:\.\s*Companion\s*)?\.\s*getJSBundleFile\s*\(/u;
    const configured = files.some(({ source }) => pattern.test(source));
    return {
      bundleProviderConfigured: configured,
      issues: configured
        ? []
        : [
            {
              type: "error",
              platform,
              code: ios
                ? "MISSING_IOS_BUNDLE_PROVIDER"
                : "MISSING_ANDROID_BUNDLE_PROVIDER",
              message: ios
                ? "iOS AppDelegate/SceneDelegate does not use HotUpdater.bundleURL()."
                : "Android MainApplication does not use HotUpdater.getJSBundleFile().",
              resolution: ios
                ? "Replace the release JS bundle URL provider with HotUpdater.bundleURL()."
                : "Pass HotUpdater.getJSBundleFile(applicationContext) to React Native's JS bundle provider.",
              paths,
            },
          ],
    };
  },
};

export const reactNativeRuntimeCapabilities = {
  host: reactNativeHost,
  sandbox: reactNativeSandbox,
  preparePods: prepareReactNativePods,
  windowsCmakeObjectPathMaxProperty: reactNativeWindowsCmakeProperty,
};
