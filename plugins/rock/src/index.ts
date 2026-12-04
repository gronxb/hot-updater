import fs from "fs/promises";
import path from "path";

import {
  reactNativeArtifactLayout,
  reactNativeArchiveFiles,
} from "@hot-updater-internal/react-native-tools/artifact";
import { reactNativeBuildKeyRules } from "@hot-updater-internal/react-native-tools/build-key";
import {
  createInterfaceFingerprint,
  readReactNativeInterface,
  reactNativeLinkedInputs,
} from "@hot-updater-internal/react-native-tools/fingerprint";
import { assertReactNativeSdkEmbedsFingerprint } from "@hot-updater-internal/react-native-tools/fingerprint-sdk";
import { expoGeneratedProject } from "@hot-updater-internal/react-native-tools/generated-project";
import { reactNativeRuntimeCapabilities } from "@hot-updater-internal/react-native-tools/runtime";
import { rockSandbox } from "@hot-updater-internal/react-native-tools/sandbox";
import {
  commandFailedError,
  npxCommandLine,
  log,
} from "@hot-updater/cli-tools";
import { runtimeGuideForBuild } from "@hot-updater/cli-tools/build-adapter";
import type {
  BuildAdapterArgs,
  BuildAdapter,
  BuildAdapterConfig,
  NativeFingerprintOptions,
} from "@hot-updater/plugin-core";
import { execa } from "execa";
import { uuidv7 } from "uuidv7";

interface RunBundleArgs {
  entryFile: string;
  cwd: string;
  platform: keyof typeof reactNativeArtifactLayout.artifactEntry;
  buildPath: string;
  sourcemap: boolean;
  hermes: boolean;
}

const runBundle = async ({
  entryFile,
  cwd,
  platform,
  buildPath,
  sourcemap,
  hermes,
}: RunBundleArgs) => {
  const bundleOutput = path.join(
    buildPath,
    reactNativeArtifactLayout.artifactEntry[platform],
  );
  const bundleId = uuidv7();

  const args = [
    "rock",
    "bundle",
    "--entry-file",
    entryFile,
    "--platform",
    platform,
    ...(hermes ? ["--hermes"] : []),
    "--bundle-output",
    bundleOutput,
    ...(sourcemap ? ["--sourcemap-output", `${bundleOutput}.map`] : []),
    "--assets-dest",
    buildPath,
    "--dev",
    String(false),
  ];

  log.normal("\n");

  let stdout: string | null = null;
  try {
    const result = await execa("npx", args, {
      cwd,
      reject: true,
      all: true,
    });
    stdout = result.stdout;
  } catch (error) {
    throw commandFailedError("rock bundle", error, npxCommandLine(cwd, args));
  }

  return {
    bundleId,
    stdout,
  };
};

/**
 * The Rock adapter's native fingerprint: the native interface
 * `rock config -p <platform>` reports. `hot-updater fingerprint hash` calls
 * it during native builds, from the inputs fingerprint.json records.
 */
export const rockFingerprint = async (
  cwd: string,
  options: NativeFingerprintOptions,
) =>
  createInterfaceFingerprint(
    cwd,
    options,
    await readReactNativeInterface({
      cwd,
      command: "npx",
      args: ["rock", "config", "-p", options.platform],
      platform: options.platform,
    }),
  );

export interface RockAdapterConfig extends BuildAdapterConfig {
  /**
   * @default "index.js"
   * The entry file to bundle.
   */
  entryFile?: string;
  /**
   * @default false
   * Whether to generate sourcemap for the bundle.
   */
  sourcemap?: boolean;
  /**
   * Whether to use Hermes to compile the bundle
   * Since React Native v0.70+, Hermes is enabled by default, so it's recommended to enable it.
   * @default true
   */
  hermes?: boolean;
}

export const rock =
  (
    config: RockAdapterConfig = {
      outDir: "dist",
      sourcemap: false,
      entryFile: "index.js",
      hermes: true,
    },
  ) =>
  ({ cwd }: BuildAdapterArgs): BuildAdapter => {
    const {
      outDir = "dist",
      sourcemap = false,
      entryFile = "index.js",
      hermes = true,
    } = config;
    return {
      archiveFiles: reactNativeArchiveFiles,
      nativeBuild: {
        generatedProject: () => expoGeneratedProject(cwd),
        ...reactNativeArtifactLayout,
        sandbox: rockSandbox,
        validateFingerprint: () => assertReactNativeSdkEmbedsFingerprint(cwd),
        linkedNativeInputs: reactNativeLinkedInputs(cwd, "rock"),
        buildKeyRules: reactNativeBuildKeyRules,
        fingerprintPackage: "@hot-updater/rock",
        fingerprint: (options) => rockFingerprint(cwd, options),
      },
      build: async ({ platform }) => {
        const buildPath = path.join(cwd, outDir);

        await fs.rm(buildPath, { recursive: true, force: true });
        await fs.mkdir(buildPath, { recursive: true });

        const { bundleId, stdout } = await runBundle({
          entryFile,
          cwd,
          platform,
          buildPath,
          sourcemap,
          hermes,
        });

        return {
          buildPath,
          bundleId,
          stdout,
        };
      },
      name: "rock",
      runtime: {
        ...runtimeGuideForBuild("rock"),
        ...reactNativeRuntimeCapabilities,
      },
    };
  };
