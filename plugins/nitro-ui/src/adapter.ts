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
import { isNativeTarget } from "@hot-updater/protocol";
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

const PATCHES_REQUIRED =
  "It needs the Nitro UI patches @hot-updater/nitro-ui ships: add them to `patchedDependencies` as https://hot-updater.dev/docs/get-started/nitro-ui shows, then run `bun install`.";

/**
 * The ID of the static framework a Release build of these sources compiles,
 * from the Nitro UI CLI the SDK's patches extend. Without it no update can
 * name the framework it runs on, so the deploy stops rather than ship
 * bytecode a binary might not run.
 */
const readFrameworkId = async (
  cwd: string,
  platform: "ios" | "android",
): Promise<string> => {
  let stdout: string;
  try {
    ({ stdout } = await run(
      "bun",
      ["run", "nitro-ui", "framework-id", "--platform", platform, "--json"],
      { cwd },
    ));
  } catch (error) {
    const stderr =
      error !== null && typeof error === "object" && "stderr" in error
        ? String(error.stderr ?? "").trim()
        : "";
    throw new Error(
      [
        `\`nitro-ui framework-id\` failed, so the update can't name the framework it runs on. ${PATCHES_REQUIRED}`,
        stderr,
      ]
        .filter(Boolean)
        .join("\n"),
      { cause: error },
    );
  }
  let id: unknown;
  try {
    ({ id } = JSON.parse(stdout) as { id?: unknown });
  } catch {
    id = undefined;
  }
  if (!isNativeTarget(id)) {
    throw new Error(
      `\`nitro-ui framework-id --json\` printed no framework ID: ${JSON.stringify(stdout.trim().slice(0, 200))}. ${PATCHES_REQUIRED}`,
    );
  }
  return id;
};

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
      const frameworkId = await readFrameworkId(cwd, platform);
      const bundleId = uuidv7();
      const buildPath = path.resolve(cwd, outDir, platform, bundleId);
      try {
        // A Release build compiles the framework into the binary and runs
        // app bytecode for that framework alone, so the update is app
        // bytecode for the framework these sources compile, and its ID is
        // the release's native target: only a binary with the same
        // framework selects it.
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
            "--static-framework-id",
            frameworkId,
          ],
          { cwd },
        );
        return {
          buildPath,
          bundleId,
          stdout,
          nativeTarget: frameworkId,
        };
      } catch (error) {
        await rm(buildPath, { recursive: true, force: true });
        throw error;
      }
    },
  });
