import { diagnoseExpoSdk } from "@hot-updater-internal/react-native-tools/expo-sdk";
import type { BuildAdapter } from "@hot-updater/plugin-core";

import type { NativeCheckIssue } from "./issues";

/** `bare()` from the deprecated `@hot-updater/bare` names its adapter `bare`. */
const BARE_DEPRECATED: NativeCheckIssue = {
  type: "warning",
  platform: "project",
  code: "BUILD_ADAPTER_BARE_DEPRECATED",
  message: "`@hot-updater/bare` is deprecated.",
  resolution:
    'Use `reactNativeCli()` from "@hot-updater/react-native/adapter" in hot-updater.config.ts, then uninstall `@hot-updater/bare`.',
};

export const diagnoseBuildAdapter = (
  adapter: BuildAdapter,
  cwd: string,
): readonly NativeCheckIssue[] => [
  ...(adapter.name === "bare" ? [BARE_DEPRECATED] : []),
  ...(adapter.nativeBuild?.diagnose?.() ??
    // Legacy: Expo adapters published before nativeBuild.diagnose.
    (!adapter.runtime && adapter.name === "expo" ? diagnoseExpoSdk(cwd) : [])),
];
