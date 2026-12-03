import { diagnoseExpoSdk } from "@hot-updater-internal/react-native-tools/expo-sdk";
import type { BuildAdapter } from "@hot-updater/plugin-core";

import type { NativeCheckIssue } from "./issues";

export const diagnoseBuildAdapter = (
  adapter: BuildAdapter,
  cwd: string,
): readonly NativeCheckIssue[] =>
  adapter.nativeBuild?.diagnose?.() ??
  // Legacy: Expo adapters published before nativeBuild.diagnose.
  (!adapter.runtime && adapter.name === "expo" ? diagnoseExpoSdk(cwd) : []);
