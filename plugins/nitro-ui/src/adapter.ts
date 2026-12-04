import { execFile } from "node:child_process";
import { rm } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

import type {
  BuildAdapter,
  BuildAdapterArgs,
  BuildRuntime,
  BuildAdapterConfig,
} from "@hot-updater/plugin-core";
import { uuidv7 } from "uuidv7";

import manifest from "../package.json" with { type: "json" };
import { nitroUIFingerprint, resolveNitroSwiftPackages } from "./fingerprint";
import { nitroUIHost } from "./host";

export { nitroUIFingerprint };

export const nitroUIRuntime: BuildRuntime = {
  sandbox: { platforms: [], label: "Nitro UI" },
  ...(manifest.hotUpdater.runtime as BuildRuntime),
  host: nitroUIHost,
};

const run = promisify(execFile);

// Keep the manifest names accepted by existing native Nitro UI clients.
const artifactEntry = {
  ios: "index.ios.bundle",
  android: "index.android.bundle",
} as const;

export const nitroUI =
  ({ outDir = ".hot-updater/nitro-ui" }: BuildAdapterConfig = {}) =>
  ({ cwd }: BuildAdapterArgs): BuildAdapter => ({
    name: "nitro-ui",
    runtime: nitroUIRuntime,
    nativeBuild: {
      fingerprintPackage: "@hot-updater/nitro-ui",
      fingerprint: (options) => nitroUIFingerprint(cwd, options),
      linkedNativeHash: async (platform) =>
        (await nitroUIFingerprint(cwd, { platform })).hash,
      buildKeyRules: {},
      artifactEntry,
      embeddedBundle: { ios: "main.hbc", android: "main.js" },
      builtInTargetFile: {
        ios: "NitroUIFramework.id",
        android: "NitroUIFramework.id",
      },
      iosInfoPlistIdentity: true,
      async prebuild({ platform }) {
        await run("bun", ["run", "nitro-ui", "prepare"], { cwd });
        if (platform === "ios") await resolveNitroSwiftPackages(cwd);
      },
    },
    async build({ platform, builtInTarget }) {
      const bundleId = uuidv7();
      const buildPath = path.resolve(cwd, outDir, platform, bundleId);
      try {
        // Bytecode compiled against the store build's static framework runs
        // only with it, so it targets that framework only when these sources
        // compile the same one. Otherwise standalone bytecode runs on any
        // build of the app's Hermes. A Nitro UI CLI without `framework-id`
        // can't tell, so it builds standalone, and the bundle step reports
        // any error compiling the sources.
        const frameworkId =
          builtInTarget === undefined
            ? undefined
            : await run(
                "bun",
                ["run", "nitro-ui", "framework-id", "--platform", platform],
                { cwd },
              ).then(
                ({ stdout }) => stdout.trim(),
                () => undefined,
              );
        const targetsStoreBuild =
          frameworkId !== undefined && frameworkId === builtInTarget;
        const { stdout } = await run(
          "bun",
          [
            "run",
            "nitro-ui",
            "bundle",
            "--release",
            "--platform",
            platform,
            "--output",
            path.join(buildPath, artifactEntry[platform]),
            "--bundle-assets-dir",
            path.join(buildPath, "assets"),
            ...(targetsStoreBuild
              ? ["--static-framework-id", builtInTarget]
              : []),
          ],
          { cwd },
        );
        const note =
          builtInTarget === undefined
            ? null
            : targetsStoreBuild
              ? "Compiled against the store build's static framework."
              : "The store build's static framework differs from these sources', so the update carries standalone bytecode.";
        return {
          buildPath,
          bundleId,
          stdout: [stdout.trim(), note].filter(Boolean).join("\n"),
        };
      } catch (error) {
        await rm(buildPath, { recursive: true, force: true });
        throw error;
      }
    },
  });
