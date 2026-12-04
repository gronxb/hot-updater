import type { NativeBuildKeyRules } from "@hot-updater/plugin-core";

/**
 * What a React Native build reads, with Expo's and React Native CLI's
 * tooling, for the native build key, which the React Native CLI, Expo, and
 * Rock adapters key their builds by alike: React Native's `RCT_*` and
 * Expo's `EXPO_PUBLIC_*` variables, which Expo bundles into the app, Babel's
 * environment, react-native-config's `ENVFILE`, Expo's native templates'
 * switch to React Native CLI's autolinking, the Babel, Metro, Expo, and
 * React Native CLI configs, react-native's Android sources in
 * `ReactAndroid`, and the React Native template's JavaScriptCore
 * dependency, which only a build with Hermes disabled resolves.
 */
export const reactNativeBuildKeyRules = {
  envPrefixes: {
    ios: ["EXPO_PUBLIC_", "RCT_"],
    android: ["EXPO_PUBLIC_", "RCT_"],
  },
  envNames: ["BABEL_ENV", "ENVFILE", "EXPO_USE_COMMUNITY_AUTOLINKING"],
  publicEnvPrefixes: ["EXPO_PUBLIC_"],
  configFiles: [
    /(^|\/)(babel|metro|app|react-native)\.config\.(c|m)?(j|t)s$/,
    /(^|\/)\.babelrc(\.js)?$/,
  ],
  platformDirs: { android: ["ReactAndroid"] },
  gradleBranches: [
    {
      property: "hermesEnabled",
      value: "true",
      source:
        /if\s*\(\s*hermesEnabled\.toBoolean\(\)\s*\)\s*\{[^{}]*\}\s*else\s*\{\s*implementation\s*\(?\s*jscFlavor\s*\)?\s*\}/g,
    },
  ],
} as const satisfies NativeBuildKeyRules;
