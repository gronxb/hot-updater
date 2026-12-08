import fs from "fs/promises";
import path from "path";

import {
  reactNativeArtifactLayout,
  reactNativeArchiveFiles,
} from "@hot-updater-internal/react-native-tools/artifact";
import { reactNativeBuildKeyRules } from "@hot-updater-internal/react-native-tools/build-key";
import {
  reactNativeCliFingerprint as computeFingerprint,
  reactNativeLinkedInputs,
} from "@hot-updater-internal/react-native-tools/fingerprint";
import { assertReactNativeSdkEmbedsFingerprint } from "@hot-updater-internal/react-native-tools/fingerprint-sdk";
import { expoGeneratedProject } from "@hot-updater-internal/react-native-tools/generated-project";
import { compileHermes } from "@hot-updater-internal/react-native-tools/hermes";
import { reactNativeRuntimeCapabilities } from "@hot-updater-internal/react-native-tools/runtime";
import { runtimeGuideForBuild } from "@hot-updater/cli-tools/build-adapter";
import {
  commandFailedError,
  npxCommandLine,
  log,
} from "@hot-updater/cli-tools/build-adapter";
import type {
  BuildAdapterArgs,
  BuildAdapter,
  BuildAdapterConfig,
  NativeFingerprintOptions,
} from "@hot-updater/plugin-core";
import { execa } from "execa";
import { uuidv7 } from "uuidv7";

/** Doctor and custom build adapters can reuse the React Native SDK's runtime checks. */
export const reactNativeRuntime = {
  ...runtimeGuideForBuild("bare"),
  ...reactNativeRuntimeCapabilities,
};

interface RunBundleArgs {
  entryFile: string;
  cwd: string;
  platform: keyof typeof reactNativeArtifactLayout.artifactEntry;
  buildPath: string;
  sourcemap: boolean;
  enableHermes: boolean;
  resetCache: boolean;
}

const runBundle = async ({
  entryFile,
  cwd,
  platform,
  buildPath,
  sourcemap,
  enableHermes,
  resetCache,
}: RunBundleArgs) => {
  const reactNativePath = require.resolve("react-native/package.json", {
    paths: [cwd],
  });
  const cliPath = path.join(path.dirname(reactNativePath), "cli.js");

  const bundleOutput = path.join(
    buildPath,
    reactNativeArtifactLayout.artifactEntry[platform],
  );
  const bundleId = uuidv7();

  const args = [
    "bundle",
    "--assets-dest",
    buildPath,
    "--bundle-output",
    bundleOutput,
    "--dev",
    String(false),
    "--entry-file",
    entryFile,
    "--platform",
    platform,
    // disable minify when enableHermes is true
    "--minify",
    String(!enableHermes),
    ...(sourcemap ? ["--sourcemap-output", `${bundleOutput}.map`] : []),
    ...(resetCache ? ["--reset-cache"] : []),
  ];

  log.normal("\n");

  try {
    // Run by this Node, not as a program: Windows can't run a .js file.
    await execa(process.execPath, [cliPath, ...args], {
      cwd,
      reject: true,
      all: true,
    });
  } catch (error) {
    throw commandFailedError(
      "react-native bundle",
      error,
      npxCommandLine(cwd, ["react-native", ...args]),
    );
  }

  if (enableHermes) {
    const { hermesVersion } = await compileHermes({
      cwd,
      inputJsFile: bundleOutput,
      sourcemap,
    });

    return {
      bundleId,
      stdout: hermesVersion,
    };
  }

  return {
    bundleId,
    stdout: null,
  };
};

/**
 * The bare adapter's native fingerprint: the native interface React Native
 * CLI's `react-native config` reports. `hot-updater fingerprint hash` calls
 * it during native builds, from the inputs fingerprint.json records.
 */
export const reactNativeCliFingerprint = (
  cwd: string,
  options: NativeFingerprintOptions,
) => computeFingerprint(cwd, options);

export interface ReactNativeCliAdapterConfig extends BuildAdapterConfig {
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
   * @link https://reactnative.dev/docs/hermes
   * @recommended true
   */
  enableHermes?: boolean;
  /**
   * @default true
   * Whether to reset the Metro cache before bundling.
   */
  resetCache?: boolean;
}

export const reactNativeCli =
  (config: ReactNativeCliAdapterConfig = {}) =>
  ({ cwd }: BuildAdapterArgs): BuildAdapter => {
    const {
      outDir = "dist",
      sourcemap = false,
      entryFile = "index.js",
      enableHermes = true,
      resetCache = true,
    } = config;
    return {
      archiveFiles: reactNativeArchiveFiles,
      nativeBuild: {
        generatedProject: () => expoGeneratedProject(cwd),
        ...reactNativeArtifactLayout,
        validateFingerprint: () => assertReactNativeSdkEmbedsFingerprint(cwd),
        linkedNativeInputs: reactNativeLinkedInputs(cwd, "react-native-cli"),
        buildKeyRules: reactNativeBuildKeyRules,
        fingerprintPackage: "@hot-updater/react-native",
        fingerprint: (options) => reactNativeCliFingerprint(cwd, options),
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
          enableHermes,
          resetCache,
        });

        return {
          buildPath,
          bundleId,
          stdout,
        };
      },
      name: "react-native-cli",
      runtime: reactNativeRuntime,
    };
  };
