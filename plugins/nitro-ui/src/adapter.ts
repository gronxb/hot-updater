import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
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
import { staticFrameworkCompatibilityKey } from "./staticFramework";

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

const RELEASE_TOOLCHAIN_HINT =
  "Use a Nitro UI toolchain with the Release bundle APIs. For Nitro UI 0.3.0, apply the SDK's Nitro UI patches from https://hot-updater.dev/docs/get-started/nitro-ui.";

const frameworkIdScript = fileURLToPath(
  new URL("../scripts/framework-id.mjs", import.meta.url),
);

/**
 * The namespaced key for the ID from the bundler's `staticFrameworkId`. App
 * code doesn't change it, so a binary built from the same native framework
 * packages and toolchain derives the same key.
 */
const frameworkCompatibilityKey = async (
  cwd: string,
  platform: "ios" | "android",
): Promise<string> => {
  const { stdout } = await run("bun", [frameworkIdScript, platform], {
    cwd,
  }).catch((error: unknown) => {
    throw new Error(
      `The Nitro UI bundler couldn't compute the static framework ID. ${RELEASE_TOOLCHAIN_HINT}`,
      { cause: error },
    );
  });
  const id = stdout.trim().split("\n").at(-1)?.trim();
  const key = staticFrameworkCompatibilityKey(id);
  if (key === undefined) {
    throw new Error(
      `The Nitro UI bundler returned no static framework ID: ${JSON.stringify(stdout.trim().slice(0, 200))}. ${RELEASE_TOOLCHAIN_HINT}`,
    );
  }
  return key;
};

/**
 * Builds each update as the app bytecode a Release build of these sources runs
 * on its static framework, and returns a compatibility key so only a binary
 * that has the same framework selects it.
 */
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
      iosInfoPlistIdentity: true,
      async prebuild({ platform }) {
        await run("bun", ["run", "nitro-ui", "prepare"], { cwd });
        if (platform === "ios") await resolveNitroSwiftPackages(cwd);
      },
    },
    async build({ platform }) {
      const bundleId = uuidv7();
      const buildPath = path.resolve(cwd, outDir, platform, bundleId);
      const bytecode = path.join(buildPath, artifactEntry[platform]);
      const nativeOutput = await mkdtemp(
        path.join(tmpdir(), "hot-updater-nitro-ui-"),
      );
      try {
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
            bytecode,
            ...(platform === "ios"
              ? ["--asset-catalog", path.join(nativeOutput, "Images.xcassets")]
              : ["--android-assets-dir", path.join(nativeOutput, "res")]),
            "--static-framework-output",
            path.join(nativeOutput, "framework.c"),
            "--bundle-assets-dir",
            path.join(buildPath, "assets"),
          ],
          { cwd },
        );
        return {
          buildPath,
          bundleId,
          stdout,
          nativeCompatibilityKey: await frameworkCompatibilityKey(
            cwd,
            platform,
          ),
        };
      } catch (error) {
        await rm(buildPath, { recursive: true, force: true });
        throw error;
      } finally {
        await rm(nativeOutput, { recursive: true, force: true });
      }
    },
  });
