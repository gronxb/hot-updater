import { constants, existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

import {
  previousBuildBundleId,
  upgradedBuildBundleId,
} from "../shared/scenarios/same-version-native-upgrade.ts";
import { nativeAppPath } from "../shared/targets.ts";
import {
  createNativeBuildPlan,
  type NativeBuildOptions,
  runNativeBuildCommand,
} from "./build.ts";

export async function buildAppVersionUpgrade(
  options: NativeBuildOptions,
  repositoryRoot: string,
  env: NodeJS.ProcessEnv,
  destination: string,
  signal: AbortSignal,
) {
  if (options.target.brownfield) {
    throw new Error("The native upgrade fixture requires a greenfield target");
  }
  const appRoot = path.join(destination, "app-version");
  // The native fingerprint generators use appVersion isolation when the
  // supplied app root has no fingerprint.json.
  await fs.mkdir(appRoot, { recursive: true });
  // Rebuilding in the project's ios/build, where React Native's codegen also
  // writes build/generated, makes Xcode report a dependency cycle through
  // ReactCodegen. The upgrade builds get derived data of their own.
  const buildEnv =
    options.platform === "ios"
      ? {
          ...env,
          HOT_UPDATER_E2E_IOS_DERIVED_DATA_PATH: path.join(
            destination,
            "ios-derived-data",
          ),
        }
      : env;
  const builtApp = nativeAppPath(
    options.target,
    options.platform,
    repositoryRoot,
    {
      HOT_UPDATER_E2E_IOS_DERIVED_DATA_PATH:
        buildEnv.HOT_UPDATER_E2E_IOS_DERIVED_DATA_PATH,
    },
  );
  const basename = path.basename(builtApp);
  // Gradle replaces the whole APK output directory during packaging.
  const backupDir = path.join(destination, "prepared");
  const backup = path.join(backupDir, basename);
  const copyOptions = {
    recursive: true,
    verbatimSymlinks: true,
    mode: constants.COPYFILE_FICLONE,
  };
  const hadPreparedApp = existsSync(builtApp);
  if (hadPreparedApp) {
    await fs.mkdir(backupDir);
    await fs.cp(builtApp, backup, copyOptions);
  }
  try {
    await fs.rm(builtApp, { recursive: true, force: true });
    const build = async (
      name: "previous" | "upgraded",
      minBundleId: string,
    ) => {
      const plan = createNativeBuildPlan(
        { ...options, appVersionBuild: { appRoot, minBundleId } },
        repositoryRoot,
        buildEnv,
      );
      // The split checkout can contain Pods/Manifest.lock while ios/build/generated
      // was excluded from the copy. Pod install regenerates those Xcode inputs
      // here. Both app versions use the same Pods and generated sources.
      const dependencies =
        options.platform === "ios" && name === "previous"
          ? plan.filter(({ command }) => command === "bundle")
          : [];
      for (const command of [...dependencies, plan.at(-1)!]) {
        const code = await runNativeBuildCommand(command, buildEnv, signal);
        if (code !== 0)
          throw new Error(`Building the ${name} app failed (${code})`);
      }
      const artifact = path.join(destination, name, basename);
      await fs.mkdir(path.dirname(artifact), { recursive: true });
      await fs.cp(builtApp, artifact, copyOptions);
      return artifact;
    };
    const previous = await build("previous", previousBuildBundleId);
    const upgraded = await build("upgraded", upgradedBuildBundleId);
    return { previous, upgraded };
  } finally {
    await fs.rm(builtApp, { recursive: true, force: true });
    if (hadPreparedApp) {
      await fs.cp(backup, builtApp, copyOptions);
      await fs.rm(backupDir, { recursive: true });
    }
  }
}
