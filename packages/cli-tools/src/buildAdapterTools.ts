import path from "node:path";

import {
  readReactNativeMetadatas,
  type ReactNativeMetadata,
} from "@hot-updater-internal/react-native-tools/metadata";

import { getCwd } from "./cwd";
import { p } from "./prompts";

export type { ReactNativeMetadata } from "@hot-updater-internal/react-native-tools/metadata";

/** Legacy: a requested metadata lookup without React Native returns a placeholder. */
export const getReactNativeMetadatas = (
  cwd = getCwd(),
): ReactNativeMetadata => {
  try {
    return readReactNativeMetadatas(cwd);
  } catch (e) {
    p.log.warn(
      `Failed to parse react-native dependency path. Default values will be returned. This can cause fatal issue in this process.\n${e}`,
    );
    return {
      packagePath: path.join(cwd, "node_modules", "react-native"),
      versionRaw: "0.0.0",
      version: {
        major: 0,
        minor: 0,
        patch: 0,
      },
    };
  }
};

export { commandFailedError, npxCommandLine } from "./commandFailedError";
export * from "@hot-updater-internal/react-native-tools/fingerprint";
export { log } from "./log";
export { packagedRuntimeGuides, runtimeGuideForBuild } from "./runtimeGuide";
