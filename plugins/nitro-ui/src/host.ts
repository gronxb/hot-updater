import type {
  RuntimeHostChecks,
  RuntimeDiagnostic,
} from "@hot-updater/plugin-core";

const hosts = {
  ios: {
    // Includes app-owned helpers as well as the template's two delegates.
    files: ["**/*.swift", "!**/*Tests*/**", "!**/Tests/**"],
    entry: /:\s*(?:[\w.]+\.)?NitroUIAppDelegate\b/u,
    loader: /\boverride\s+func\s+releaseBundleURL\s*\(/u,
    selection: /\.\s*(?:beginRuntime|launchURL)\s*\(\s*embedded\s*:/u,
    loadHint:
      "Return the client's beginRuntime(embedded:) from releaseBundleURL().",
  },
  android: {
    files: ["**/src/{main,release}/**/*.{kt,java}"],
    entry: /(?:[:]|\bextends)\s*(?:[\w.]+\.)?NitroActivity\b/u,
    loader: /\b(?:fun|File)\s+releaseBundleFile\s*\(/u,
    selection: /\.\s*(?:beginRuntime|launchFile)\s*\(/u,
    loadHint: "Use the client's beginRuntime() in releaseBundleFile().",
  },
};

// Ignore examples in comments and strings, including URLs containing //.
const nativeCode = (source: string) =>
  source.replace(
    /"""[\s\S]*?"""|"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/gu,
    " ",
  );

export const nitroUIHost: RuntimeHostChecks = {
  files: { ios: hosts.ios.files, android: hosts.android.files },
  missingNativeProject: {
    type: "warning",
    platform: "project",
    code: "NITRO_UI_HOST_UNCHECKED",
    message:
      "No ios or android source directory was found for the Nitro UI app.",
    resolution:
      "Check the release loader and bridge registration in the app's native projects.",
  },
  devOnlySdk: {
    type: "error",
    platform: "project",
    code: "NITRO_UI_SDK_DEV_DEPENDENCY",
    message: "The Nitro UI SDK is installed only as a development dependency.",
    resolution:
      "Move @hot-updater/nitro-ui to the app's dependencies so nitro-ui prepare discovers its native module.",
    paths: ["package.json"],
  },
  inspect(platform, hostFiles) {
    const host = hosts[platform];
    const sources = hostFiles.map(({ source }) => nativeCode(source));
    const files = hostFiles.map(({ path }) => path);
    const has = (pattern: RegExp) =>
      sources.some((source) => pattern.test(source));
    if (!has(host.entry)) {
      return {
        issues: [
          {
            type: "warning",
            platform,
            code: "NITRO_UI_HOST_UNCHECKED",
            message: "Couldn't identify the Nitro UI release host.",
            resolution:
              "Verify bundle selection, bridge registration and launch completion in the installed Release app.",
            paths: files,
          },
        ],
      };
    }

    const loader = has(host.loader) && has(host.selection);
    const issues: RuntimeDiagnostic[] = [];
    if (!loader) {
      issues.push({
        type: "error",
        platform,
        code:
          platform === "ios"
            ? "MISSING_IOS_BUNDLE_PROVIDER"
            : "MISSING_ANDROID_BUNDLE_PROVIDER",
        message: "Couldn't find the Nitro UI release bundle provider.",
        resolution: host.loadHint,
        paths: files,
      });
    }
    if (!has(/\bHotUpdaterBridge\s*\.\s*configure\s*\(/u)) {
      issues.push({
        type: "error",
        platform,
        code: "MISSING_NITRO_UI_BRIDGE",
        message:
          "Couldn't find HotUpdaterBridge.configure in the Nitro UI host.",
        resolution:
          "Register the release loader's client before the JS runtime starts.",
        paths: files,
      });
    }
    if (!has(/\.\s*markLaunchCompleted\s*\(/u)) {
      issues.push({
        type: "error",
        platform,
        code: "MISSING_NITRO_UI_LAUNCH_CONFIRMATION",
        message: "Couldn't find launch confirmation in the Nitro UI host.",
        resolution:
          "Call markLaunchCompleted() after the release window appears.",
        paths: files,
      });
    }
    return { bundleProviderConfigured: loader, issues };
  },
};
