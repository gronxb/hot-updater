import { assertReactNativeSdkEmbedsFingerprint } from "@hot-updater-internal/react-native-tools/fingerprint-sdk";
import type { NativeFingerprintOptions } from "@hot-updater/plugin-core";

import { appRuntime, declaredAppDependencies } from "../appRuntime";

export { isNativeSdkWithoutBuildFingerprintError } from "@hot-updater-internal/react-native-tools/fingerprint-sdk";

/** Legacy adapters inherited RN behavior only in an RN project. New runtime contracts opt in via hooks. */
const legacyReactNative = (
  cwd: string,
  adapter: string | undefined,
  runtime?: string,
) =>
  runtime === undefined &&
  appRuntime(adapter ?? "", declaredAppDependencies(cwd)) === "react-native";

export const legacyFingerprintAdapter = "react-native";
export async function computeLegacyFingerprint(
  cwd: string,
  options: NativeFingerprintOptions,
) {
  const { reactNativeCliFingerprint } =
    await import("@hot-updater-internal/react-native-tools/fingerprint");
  return reactNativeCliFingerprint(cwd, options);
}

export const legacyFingerprintProvider = (
  cwd: string,
  adapter: string,
  runtime?: string,
) =>
  legacyReactNative(cwd, adapter, runtime)
    ? (options: NativeFingerprintOptions) =>
        computeLegacyFingerprint(cwd, options)
    : undefined;

export async function legacyLinkedNativeInputs(
  cwd: string,
  adapter?: string,
  runtime?: string,
) {
  if (!legacyReactNative(cwd, adapter, runtime)) return undefined;
  const { reactNativeLinkedInputs } =
    await import("@hot-updater-internal/react-native-tools/fingerprint");
  return reactNativeLinkedInputs(cwd, adapter);
}

export function validateLegacyFingerprintSdk(
  cwd: string,
  adapter?: string,
  runtime?: string,
) {
  if (legacyReactNative(cwd, adapter, runtime))
    assertReactNativeSdkEmbedsFingerprint(cwd);
}

export function canComputeLegacyRecord(cwd: string) {
  const runtime = appRuntime("", declaredAppDependencies(cwd));
  return runtime === undefined || runtime === "react-native";
}

/**
 * Legacy: fingerprint.json through rc.65 recorded only the adapter name.
 */
const legacyFingerprintModules: Readonly<
  Record<string, { readonly packageName: string; readonly exportName: string }>
> = {
  "nitro-ui": {
    packageName: "@hot-updater/nitro-ui/adapter",
    exportName: "nitroUIFingerprint",
  },
  "react-native-cli": {
    packageName: "@hot-updater/react-native/adapter",
    exportName: "reactNativeCliFingerprint",
  },
  bare: { packageName: "@hot-updater/bare", exportName: "bareFingerprint" },
  rock: { packageName: "@hot-updater/rock", exportName: "rockFingerprint" },
  one: { packageName: "@hot-updater/one", exportName: "oneFingerprint" },
  expo: { packageName: "@hot-updater/expo", exportName: "expoFingerprint" },
};

export const legacyFingerprintModule = (adapter: string) =>
  Object.hasOwn(legacyFingerprintModules, adapter)
    ? legacyFingerprintModules[adapter]
    : undefined;
