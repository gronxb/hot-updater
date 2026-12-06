import fs from "node:fs/promises";
import path from "node:path";

import type { PreparePods } from "@hot-updater/plugin-core";

import { isDeclaredReactNativeApp } from "./declaredApp.js";
import { readReactNativeMetadatas } from "./getReactNativeMetadatas.js";

/**
 * The environment `pod install` runs with, and whether codegen runs first.
 *
 * From React Native 0.79, `RCT_IGNORE_PODS_DEPRECATION=1` silences the
 * deprecation notice for calling `pod install` directly and also sets
 * `RCT_SKIP_CODEGEN=1`, because the React Native CLI runs codegen itself
 * first. Hot Updater sets it the same way and runs codegen too, unless the
 * user's `RCT_SKIP_CODEGEN=1` takes codegen over. Before 0.79, and when the
 * version is unknown, CocoaPods runs codegen. A user's value of a flag wins.
 */
export const resolvePodInstallPlan = ({
  version,
  env,
}: {
  version: { major: number; minor: number };
  env: NodeJS.ProcessEnv;
}): { env: Record<string, string>; runCodegen: boolean } => {
  const podsSkipCodegen = version.major > 0 || version.minor >= 79;
  const usePrebuiltReactNative = version.major > 0 || version.minor >= 81;
  const ignorePodsDeprecation =
    env["RCT_IGNORE_PODS_DEPRECATION"] ?? (podsSkipCodegen ? "1" : undefined);

  return {
    runCodegen:
      podsSkipCodegen &&
      ignorePodsDeprecation === "1" &&
      env["RCT_SKIP_CODEGEN"] !== "1",
    env: {
      ...(ignorePodsDeprecation !== undefined && {
        RCT_IGNORE_PODS_DEPRECATION: ignorePodsDeprecation,
      }),
      RCT_USE_RN_DEP:
        env["RCT_USE_RN_DEP"] ?? (usePrebuiltReactNative ? "1" : "0"),
      RCT_USE_PREBUILT_RNCORE:
        env["RCT_USE_PREBUILT_RNCORE"] ?? (usePrebuiltReactNative ? "1" : "0"),
    },
  };
};

export const prepareReactNativePods: PreparePods = async ({
  cwd,
  sourceDir,
  run,
}) => {
  let metadata;
  try {
    metadata = readReactNativeMetadatas(cwd);
  } catch {
    // Legacy projects can delegate code generation to the Podfile even when
    // package metadata isn't resolvable from the app's JavaScript workspace.
    return {
      env: resolvePodInstallPlan({
        version: { major: 0, minor: 0 },
        env: process.env,
      }).env,
      codegen: false,
    };
  }
  const plan = resolvePodInstallPlan({
    version: metadata.version,
    env: process.env,
  });
  if (plan.runCodegen) {
    await fs.rm(path.join(sourceDir, "build", "generated", "ios"), {
      recursive: true,
      force: true,
    });
    await run("React Native codegen", "node", [
      path.join(
        metadata.packagePath,
        "scripts",
        "generate-codegen-artifacts.js",
      ),
      "-p",
      cwd,
      "-o",
      sourceDir,
      "-t",
      "ios",
    ]);
  }
  return { env: plan.env, codegen: plan.runCodegen };
};

/** Compatibility for direct rc.65 platform-helper calls without an adapter hook. */
export function legacyPodPreparation(
  cwd: string,
  requested?: boolean,
): PreparePods | undefined {
  return (requested ?? isDeclaredReactNativeApp(cwd))
    ? prepareReactNativePods
    : undefined;
}
