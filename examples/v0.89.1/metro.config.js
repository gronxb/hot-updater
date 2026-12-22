require("./hot-updater-build-config.cjs");
const path = require("path");
const { getDefaultConfig, mergeConfig } = require("@react-native/metro-config");

const workspaceRoot = path.resolve(__dirname, "../..");
const appPackageJson = path.join(__dirname, "package.json");

// Resolve React and React Native from this app, not from the workspace
// packages' own devDependencies.
const pinnedModule = /^(react|react-native)(\/|$)/;

module.exports = mergeConfig(getDefaultConfig(__dirname), {
  // The workspace packages the app links, and pnpm's store.
  watchFolders: [workspaceRoot],
  resolver: {
    resolveRequest: (context, moduleName, platform) =>
      context.resolveRequest(
        pinnedModule.test(moduleName)
          ? { ...context, originModulePath: appPackageJson }
          : context,
        moduleName,
        platform,
      ),
  },
});
