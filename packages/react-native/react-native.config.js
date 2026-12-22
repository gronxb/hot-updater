module.exports = {
  // React Native's SwiftPM autolinking names this package's Package.swift
  // after this name; the derived name would be the reserved `ReactNative`.
  // React Native 0.88 and later read `swiftpmConfig.name` in package.json, and
  // warn unless it is the same as this one, which 0.87 reads.
  spm: {
    name: "HotUpdater",
  },
};
