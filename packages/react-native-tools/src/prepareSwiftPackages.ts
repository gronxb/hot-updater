import path from "node:path";

import type { PreparePods } from "@hot-updater/plugin-core";

import { readReactNativeMetadatas } from "./getReactNativeMetadatas.js";

/**
 * Writes the Swift packages a React Native SwiftPM project references under
 * `ios/build`, which git ignores: a clean checkout does not build without
 * them. `update` refreshes the project `spm add` set up, and fails on one
 * CocoaPods is integrated into.
 */
export const prepareReactNativeSwiftPackages = async ({
  cwd,
  run,
}: Pick<Parameters<PreparePods>[0], "cwd" | "run">): Promise<void> => {
  const { packagePath } = readReactNativeMetadatas(cwd);
  await run("React Native spm update", "node", [
    path.join(packagePath, "scripts", "setup-apple-spm.js"),
    "update",
    "--yes",
  ]);
};
