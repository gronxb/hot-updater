import type { RuntimeHostChecks } from "@hot-updater/plugin-core";

const hosts = {
  ios: {
    // Includes app-owned helpers as well as the template's two delegates.
    files: ["**/*.swift", "!**/*Tests*/**", "!**/Tests/**"],
    entry: /:\s*(?:[\w.]+\.)?NitroUIAppDelegate\b/u,
    // Nitro UI 0.8+ auto-runs hotUpdaterNitroInstallOTA when runtimeModules
    // includes .installed or .hotUpdaterNitro; apps may also call HotUpdater.register() explicitly.
    registration:
      /\bHotUpdater\s*\.\s*register\s*\(|\bvar\s+runtimeModules\b[\s\S]*?\.\s*(?:installed|hotUpdaterNitro)\b/u,
    loadHint:
      "Override `runtimeModules` to include `.installed` (auto-registers Hot Updater via Nitro UI 0.8+ appInitializer) or call `HotUpdater.register()` in AppDelegate.",
  },
  android: {
    files: [
      "**/src/{main,release}/**/*.{kt,java}",
      "settings.gradle",
      "settings.gradle.kts",
    ],
    entry: /(?:[:]|\bextends)\s*(?:[\w.]+\.)?NitroActivity\b/u,
    // Nitro UI 0.8+ auto-links nitro-ui.gradle and auto-runs
    // HotUpdaterActivityInitializer on every NitroActivity; legacy configs
    // apply android/nitro-ui.settings.gradle, and custom hosts may call
    // HotUpdater.register(this).
    registration:
      /\bHotUpdater\s*\.\s*register\s*\(|nitroUIConfigDirectory|android\/nitro-ui\.settings\.gradle/u,
    loadHint:
      "Run `bun run nitro-ui prepare` so Android auto-registers HotUpdaterActivityInitializer on NitroActivity, or call `HotUpdater.register(this)` in MainActivity.onCreate.",
  },
};

// Ignore examples in comments and strings, including URLs containing //.
// Keep settings.gradle(.kts) string literals intact so nitro-ui.settings.gradle matches.
const nativeCode = (filePath: string, source: string) =>
  /settings\.gradle(?:\.kts)?$/u.test(filePath)
    ? source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/gu, " ")
    : source.replace(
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
    const sources = hostFiles.map(({ path, source }) =>
      nativeCode(path, source),
    );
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
