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
import { nitroUIHost } from "./host";
import { nitroUIFingerprint, resolveNitroSwiftPackages } from "./fingerprint";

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
      artifactEntry,
      embeddedBundle: { ios: "main.hbc", android: "main.js" },
      iosInfoPlistIdentity: true,
      async prebuild({ platform }) {
        await run("bun", ["run", "nitro-ui", "prepare"], { cwd });
        if (platform === "ios") await resolveNitroSwiftPackages(cwd);
      },
    },
    async build({ platform }) {
      const bundleId = uuidv7();
      const buildPath = path.resolve(cwd, outDir, platform, bundleId);
      try {
        // Standalone HBC runs on the app's Hermes without depending on
        // chunk IDs from the machine that compiled its static framework.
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
          ],
          { cwd },
        );
        return { buildPath, bundleId, stdout };
      } catch (error) {
        await rm(buildPath, { recursive: true, force: true });
        throw error;
      }
    },
  });
