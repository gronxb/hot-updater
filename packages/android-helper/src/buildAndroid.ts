import path from "path";

import { defaultWindowsCmakePropertyForApp } from "@hot-updater-internal/react-native-tools/runtime";
import {
  type CredentialResolver,
  createMinBundleId,
  getCwd,
} from "@hot-updater/cli-tools";

import { runGradle, runGradleTasks } from "./builder/runGradle";
import { withChannelGradleArgs } from "./utils/channelGradle";
import type { EnrichedNativeBuildAndroidScheme } from "./utils/enrichNativeBuildAndroidScheme";
import { resolveGradleSigningEnv } from "./utils/gradleSigning";
import { readBuiltApp } from "./utils/readBuiltApp";
import { withSandboxGradleArgs } from "./utils/sandboxGradle";
import { mergeManifestTask, readMergedManifest } from "./utils/sandboxManifest";

export const buildAndroid = async ({
  schemeConfig,
  minBundleId = createMinBundleId(),
  credentials,
  windowsCmakeObjectPathMaxProperty = defaultWindowsCmakePropertyForApp(
    getCwd(),
  ),
  logHeader,
  minVersionCode,
  channel,
}: {
  schemeConfig: EnrichedNativeBuildAndroidScheme;
  /** The MIN_BUNDLE_ID the build compiles in. */
  minBundleId?: string;
  /** Resolves the scheme's `signing` keystore, when it signs with one. */
  credentials?: Pick<CredentialResolver, "resolve">;
  /** Lines the build log starts with, such as the native build key. */
  logHeader?: string[];
  /**
   * The build runtime's `windowsCmakeObjectPathMaxProperty`, or null without
   * one. When omitted, use React Native's property in a React
   * Native app.
   */
  windowsCmakeObjectPathMaxProperty?: string | null;
  /** The lowest version code a sandbox build may have. */
  minVersionCode?: number;
  /**
   * The channel the build embeds, whatever the project's files or an Expo
   * config plugin set; without it, theirs.
   */
  channel?: string;
}): Promise<{
  buildDirectory: string;
  buildArtifactPath: string;
  /** The build log, or null without one. */
  logFilePath: string | null;
  /** What the built artifact reports, or undefined without aapt2. */
  builtApp?: {
    appVersion: string | null;
    /** undefined when the artifact's channel cannot be read exactly. */
    channel?: string | null;
    /** The manifest's `versionCode`. */
    buildNumber: string | null;
  };
}> => {
  const androidProjectPath = path.join(getCwd(), "android");

  const env = await resolveGradleSigningEnv({ schemeConfig, credentials });
  const result = await withSandboxGradleArgs(
    schemeConfig,
    async () => {
      await runGradleTasks({
        args: { extraParams: [`-PMIN_BUNDLE_ID=${minBundleId}`] },
        env,
        appModuleName: schemeConfig.appModuleName,
        windowsCmakeObjectPathMaxProperty,
        tasks: [mergeManifestTask(schemeConfig.variant)],
        logPrefix: `android-${schemeConfig.hotUpdaterSchemeName}-manifest`,
        androidProjectPath,
        logHeader,
      });
      return readMergedManifest({
        androidProjectPath,
        appModuleName: schemeConfig.appModuleName,
        variant: schemeConfig.variant,
      });
    },
    (sandboxArgs) =>
      withChannelGradleArgs(channel, schemeConfig, (channelArgs) =>
        runGradle({
          args: {
            extraParams: [
              `-PMIN_BUNDLE_ID=${minBundleId}`,
              ...sandboxArgs,
              ...channelArgs,
            ],
          },
          env,
          appModuleName: schemeConfig.appModuleName,
          windowsCmakeObjectPathMaxProperty,
          tasks: schemeConfig.aab
            ? [`bundle${schemeConfig.variant}`]
            : [`assemble${schemeConfig.variant}`],
          logPrefix: `android-${schemeConfig.hotUpdaterSchemeName}-build`,
          androidProjectPath,
          logHeader,
        }),
      ),
    minVersionCode === undefined ? {} : { minVersionCode },
  );
  return {
    ...result,
    builtApp: await readBuiltApp({
      artifactPath: result.buildArtifactPath,
      androidProjectPath,
    }),
  };
};
