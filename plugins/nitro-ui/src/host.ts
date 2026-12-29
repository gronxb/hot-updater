import type { RuntimeHostChecks } from "@hot-updater/plugin-core";

const hosts = {
  ios: {
    // Includes app-owned helpers as well as the template's two delegates.
    files: ["**/*.swift", "!**/*Tests*/**", "!**/Tests/**"],
    entry: /:\s*(?:[\w.]+\.)?NitroUIAppDelegate\b/u,
    registration: /\bHotUpdater\s*\.\s*register\s*\(/u,
    loadHint:
      "Call HotUpdater.register() in AppDelegate.application(_:didFinishLaunchingWithOptions:) before super.application(...).",
  },
  android: {
    files: ["**/src/{main,release}/**/*.{kt,java}"],
    entry: /(?:[:]|\bextends)\s*(?:[\w.]+\.)?NitroActivity\b/u,
    registration: /\bHotUpdater\s*\.\s*register\s*\(/u,
    loadHint:
      "Call HotUpdater.register(this) in MainActivity.onCreate before super.onCreate(savedInstanceState).",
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
      "Check the OTA provider registration in the app's native projects.",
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
              "Verify OTA bundle provider registration in the installed Release app.",
            paths: files,
          },
        ],
      };
    }

    const configured = has(host.registration);
    return {
      bundleProviderConfigured: configured,
      issues: configured
        ? []
        : [
            {
              type: "error",
              platform,
              code:
                platform === "ios"
                  ? "MISSING_IOS_BUNDLE_PROVIDER"
                  : "MISSING_ANDROID_BUNDLE_PROVIDER",
              message: "Couldn't find the Nitro UI release bundle provider.",
              resolution: host.loadHint,
              paths: files,
            },
          ],
    };
  },
};
