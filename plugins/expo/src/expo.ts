import fs from "fs";
import path from "path";

import {
  reactNativeArtifactLayout,
  reactNativeArchiveFiles,
} from "@hot-updater-internal/react-native-tools/artifact";
import { reactNativeBuildKeyRules } from "@hot-updater-internal/react-native-tools/build-key";
import { diagnoseExpoSdk } from "@hot-updater-internal/react-native-tools/expo-sdk";
import { reactNativeLinkedInputs } from "@hot-updater-internal/react-native-tools/fingerprint";
import { assertReactNativeSdkEmbedsFingerprint } from "@hot-updater-internal/react-native-tools/fingerprint-sdk";
import { expoGeneratedProject } from "@hot-updater-internal/react-native-tools/generated-project";
import { compileHermes } from "@hot-updater-internal/react-native-tools/hermes";
import { reactNativeRuntimeCapabilities } from "@hot-updater-internal/react-native-tools/runtime";
import { expoSandbox } from "@hot-updater-internal/react-native-tools/sandbox";
import {
  assertSupportedExpoSdk,
  commandFailedError,
  npxCommandLine,
  log,
  readBundleSigningPublicKeyFile,
} from "@hot-updater/cli-tools";
import { runtimeGuideForBuild } from "@hot-updater/cli-tools/build-adapter";
import type {
  BuildAdapterArgs,
  BuildAdapter,
  BuildAdapterConfig,
  Platform,
} from "@hot-updater/plugin-core";
import { execa } from "execa";
import { uuidv7 } from "uuidv7";

import { getConfig, getConfigPlugins } from "./expoConfig";
import { expoFingerprint } from "./expoFingerprint";
import { resolveMain } from "./resolveMain";
import { runExpoPrebuild } from "./util/prebuild";

interface RunBundleArgs {
  cwd: string;
  platform: Platform;
  buildPath: string;
  sourcemap: boolean;
  resetCache: boolean;
}

type HotUpdaterExpoPluginProps = {
  channel?: string;
  publicKeyPath?: string;
};

const isHotUpdaterExpoPlugin = (name: unknown) =>
  name === "@hot-updater/expo" || name === "@hot-updater/expo/app.plugin.js";

const getHotUpdaterExpoPluginProps = (
  plugins: Awaited<ReturnType<typeof getConfig>>["exp"]["plugins"],
): HotUpdaterExpoPluginProps | undefined => {
  const entry = plugins?.find(
    (plugin) => Array.isArray(plugin) && isHotUpdaterExpoPlugin(plugin[0]),
  );
  if (!entry || !Array.isArray(entry)) return undefined;
  const props = entry[1];
  return typeof props === "object" && props !== null
    ? (props as HotUpdaterExpoPluginProps)
    : undefined;
};

/**
 * What `expo prebuild` would write into a platform's native project, from
 * the Expo config and with the project's own config plugins, without
 * writing it: the version Expo's version plugin writes, and the channel and
 * the trust-anchor file the `@hot-updater/expo` config plugin writes when the
 * config lists it.
 */
export const getExpoNativeProjectValues = async (
  cwd: string,
  platform: Platform,
): Promise<{
  appVersion?: string;
  channel?: string;
  publicKeyPath?: string;
}> => {
  const { exp } = await getConfig(cwd, {
    skipSDKVersionRequirement: true,
  });
  const { AndroidConfig, IOSConfig } = getConfigPlugins(cwd);
  const appVersion =
    platform === "ios"
      ? IOSConfig.Version.getVersion(exp)
      : AndroidConfig.Version.getVersionName(exp);
  const listsPlugin = (exp.plugins ?? []).some((plugin) =>
    isHotUpdaterExpoPlugin(Array.isArray(plugin) ? plugin[0] : plugin),
  );
  const props = getHotUpdaterExpoPluginProps(exp.plugins);
  const publicKeyPath = props?.publicKeyPath;
  return {
    ...(appVersion ? { appVersion } : {}),
    ...(listsPlugin ? { channel: props?.channel || "production" } : {}),
    ...(typeof publicKeyPath === "string" && publicKeyPath.trim()
      ? { publicKeyPath }
      : {}),
  };
};

export const getExpoFingerprintExtraSources = async (
  cwd: string,
): Promise<string[]> => {
  const { exp } = await getConfig(cwd, {
    skipSDKVersionRequirement: true,
  });
  const publicKeyPath = getHotUpdaterExpoPluginProps(
    exp.plugins,
  )?.publicKeyPath;
  if (publicKeyPath === undefined) return [];
  if (typeof publicKeyPath !== "string" || !publicKeyPath.trim()) {
    throw new Error(
      "@hot-updater/expo publicKeyPath must be a non-empty path.",
    );
  }
  return [publicKeyPath];
};

export const getExpoBundleSigningPublicKey = async (
  cwd: string,
): Promise<{ readonly publicKey: string } | null> => {
  const { exp } = await getConfig(cwd, {
    skipSDKVersionRequirement: true,
  });
  const publicKeyPath = getHotUpdaterExpoPluginProps(
    exp.plugins,
  )?.publicKeyPath;
  if (publicKeyPath === undefined) return null;
  if (typeof publicKeyPath !== "string" || !publicKeyPath.trim()) {
    throw new Error(
      "@hot-updater/expo publicKeyPath must be a non-empty path.",
    );
  }
  return {
    publicKey: await readBundleSigningPublicKeyFile(publicKeyPath, { cwd }),
  };
};

const isHermesEnabled = async (
  cwd: string,
  platform: Platform,
): Promise<boolean> => {
  const { exp } = await getConfig(cwd, {
    skipSDKVersionRequirement: true,
  });
  return (exp[platform]?.jsEngine ?? exp.jsEngine ?? "hermes") === "hermes";
};

const runBundle = async ({
  cwd,
  platform,
  buildPath,
  sourcemap,
  resetCache,
}: RunBundleArgs) => {
  const bundleOutput = path.join(
    buildPath,
    reactNativeArtifactLayout.artifactEntry[platform],
  );
  const entryFile = resolveMain(cwd);
  const bundleId = uuidv7();
  const enableHermes = await isHermesEnabled(cwd, platform);

  const args = [
    "expo",
    "export:embed",
    "--platform",
    platform,
    "--entry-file",
    entryFile,
    "--bundle-output",
    bundleOutput,
    "--dev",
    String(false),
    // disable minify when enableHermes is true
    "--minify",
    String(!enableHermes),
    "--assets-dest",
    buildPath,
    ...(sourcemap ? ["--sourcemap-output", `${bundleOutput}.map`] : []),
    ...(resetCache ? ["--reset-cache"] : []),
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
    throw commandFailedError(
      "expo export:embed",
      error,
      npxCommandLine(cwd, args),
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
    stdout,
  };
};

export interface ExpoAdapterConfig extends BuildAdapterConfig {
  /**
   * @default false
   * Whether to generate sourcemap for the bundle.
   */
  sourcemap?: boolean;
  /**
   * @default true
   * Whether to reset the Metro cache before bundling.
   */
  resetCache?: boolean;
}

export const expo =
  (config: ExpoAdapterConfig = { outDir: "dist", sourcemap: false }) =>
  ({ cwd }: BuildAdapterArgs): BuildAdapter => {
    const { outDir = "dist", sourcemap = false, resetCache = true } = config;
    return {
      archiveFiles: reactNativeArchiveFiles,
      nativeBuild: {
        generatedProject: () => expoGeneratedProject(cwd),
        diagnose: () => diagnoseExpoSdk(cwd),
        ...reactNativeArtifactLayout,
        sandbox: expoSandbox,
        validateFingerprint: () => assertReactNativeSdkEmbedsFingerprint(cwd),
        linkedNativeInputs: reactNativeLinkedInputs(cwd, "expo"),
        buildKeyRules: reactNativeBuildKeyRules,
        fingerprintPackage: "@hot-updater/expo",
        fingerprint: (options) => expoFingerprint(cwd, options),
        getBundleSigningPublicKey: () => getExpoBundleSigningPublicKey(cwd),
        getFingerprintExtraSources: async () =>
          getExpoFingerprintExtraSources(cwd),
        getNativeProjectValues: ({ platform }) =>
          getExpoNativeProjectValues(cwd, platform),
        prebuild: async ({ platform }) => {
          await runExpoPrebuild({ platform });
        },
      },
      build: async ({ platform }) => {
        assertSupportedExpoSdk(cwd);
        const buildPath = path.join(cwd, outDir);

        await fs.promises.rm(buildPath, { recursive: true, force: true });
        await fs.promises.mkdir(buildPath, { recursive: true });

        const { bundleId, stdout } = await runBundle({
          cwd,
          platform,
          buildPath,
          sourcemap,
          resetCache,
        });

        return {
          buildPath,
          bundleId,
          stdout,
        };
      },
      name: "expo",
      runtime: {
        ...runtimeGuideForBuild("expo"),
        ...reactNativeRuntimeCapabilities,
      },
    };
  };
