import { execFile } from "node:child_process";
import { rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import type {
  BuildAdapter,
  BuildAdapterArgs,
  BuildAdapterConfig,
  BuildRuntime,
} from "@hot-updater/plugin-core";
import { uuidv7 } from "uuidv7";

import metadata from "../metadata.json" with { type: "json" };
import { nitroUIFingerprint, resolveNitroSwiftPackages } from "./fingerprint";
import { nitroUIHost } from "./host";
import { staticFrameworkCompatibilityKey } from "./staticFramework";

export { nitroUIFingerprint };

export const nitroUIRuntime: BuildRuntime = {
  sandbox: { platforms: [], label: "Nitro UI" },
  ...(metadata.runtime as BuildRuntime),
  host: nitroUIHost,
};

const run = promisify(execFile);

// Keep the manifest names accepted by existing native Nitro UI clients.
const artifactEntry = {
  ios: "index.ios.bundle",
  android: "index.android.bundle",
} as const;

const RELEASE_TOOLCHAIN_HINT =
  'Use Nitro UI 0.8.0 or newer with `"ota": { "enabled": true }` in app.json. See https://hot-updater.dev/docs/get-started/nitro-ui.';

const bundleOtaScript = fileURLToPath(
  new URL("../scripts/bundle-ota.mjs", import.meta.url),
);

const parseFrameworkId = (stdout: string): string | undefined => {
  const lastLine = stdout.trim().split("\n").at(-1)?.trim();
  if (!lastLine) return undefined;
  try {
    const parsed = JSON.parse(lastLine) as { frameworkId?: unknown };
    return typeof parsed.frameworkId === "string"
      ? parsed.frameworkId
      : undefined;
  } catch {
    return undefined;
  }
};

export interface NitroUIConfig extends BuildAdapterConfig {
  /**
   * Emit a composed Hermes source map (`index.ios.bundle.map` /
   * `index.android.bundle.map`) beside the bytecode in the build directory.
   * Source maps stay out of the OTA archive shipped to devices so crash
   * reporting plugins (Sentry, Datadog, Bugsnag) can upload them.
   * @default false
   */
  sourcemap?: boolean;
  /**
   * Path to the `embedded-manifest.json` produced by the target native Release
   * build (or per-platform paths `{ ios, android }`). When omitted, the bundler
   * auto-discovers a matching local `embedded-manifest.json` for the current
   * platform and `frameworkId` (or reads `HOT_UPDATER_NITRO_EMBEDDED_MANIFEST`).
   * Used to fail OTA deploys that add or modify SVGs, which are compiled at
   * native build time.
   */
  embeddedManifest?: string | { ios?: string; android?: string };
}

/**
 * Builds each update as the app bytecode a Release build of these sources runs
 * on Nitro UI 0.8+'s full-surface static framework (`ota.enabled: true`), and
 * returns a compatibility key so only a binary with the same framework selects it.
 */
export const nitroUI =
  ({
    outDir = ".hot-updater/nitro-ui",
    sourcemap = false,
    embeddedManifest,
  }: NitroUIConfig = {}) =>
  ({ cwd }: BuildAdapterArgs): BuildAdapter => ({
    name: "nitro-ui",
    runtime: nitroUIRuntime,
    archiveFiles: (paths) =>
      paths
        .filter((file) => !file.endsWith(".map"))
        .map((source) => ({ source, name: source })),
    nativeBuild: {
      fingerprintPackage: "@hot-updater/nitro-ui",
      fingerprint: (options) => nitroUIFingerprint(cwd, options),
      linkedNativeHash: async (platform) =>
        (await nitroUIFingerprint(cwd, { platform })).hash,
      buildKeyRules: {},
      artifactEntry,
      embeddedBundle: { ios: "main.hbc", android: "main.js" },
      async prebuild({ platform }) {
        await run("bun", ["run", "nitro-ui", "prepare"], { cwd });
        if (platform === "ios") await resolveNitroSwiftPackages(cwd);
      },
    },
    async build({ platform }) {
      const bundleId = uuidv7();
      const buildPath = path.resolve(cwd, outDir, platform, bundleId);
      const bytecode = path.join(buildPath, artifactEntry[platform]);
      const assetsDir = path.join(buildPath, "assets");
      const rawManifestPath =
        typeof embeddedManifest === "string"
          ? embeddedManifest
          : embeddedManifest?.[platform];
      const manifestPath = rawManifestPath?.trim() || undefined;
      const args = [
        bundleOtaScript,
        platform,
        bytecode,
        assetsDir,
        ...(sourcemap ? ["--sourcemap"] : []),
        ...(manifestPath ? ["--embedded-manifest", manifestPath] : []),
      ];
      try {
        const { stdout, stderr } = await run("bun", args, { cwd }).catch(
          (error: unknown) => {
            const stderr =
              typeof error === "object" &&
              error !== null &&
              "stderr" in error &&
              typeof (error as { stderr?: unknown }).stderr === "string"
                ? (error as { stderr: string }).stderr.trim()
                : "";
            const detail = stderr ? `\n${stderr}` : "";
            throw new Error(
              `The Nitro UI bundler couldn't build the OTA bundle. ${RELEASE_TOOLCHAIN_HINT}${detail}`,
              { cause: error },
            );
          },
        );
        if (stderr?.trim()) {
          process.stderr.write(stderr.endsWith("\n") ? stderr : `${stderr}\n`);
        }
        const frameworkId = parseFrameworkId(stdout);
        const key = staticFrameworkCompatibilityKey(frameworkId);
        if (key === undefined) {
          throw new Error(
            `The Nitro UI bundler returned no static framework ID: ${JSON.stringify(stdout.trim().slice(0, 200))}. ${RELEASE_TOOLCHAIN_HINT}`,
          );
        }
        return {
          buildPath,
          bundleId,
          stdout,
          nativeCompatibilityKey: key,
        };
      } catch (error) {
        await rm(buildPath, { recursive: true, force: true });
        throw error;
      }
    },
  });
