import { assertReactNativeSdkEmbedsFingerprint } from "@hot-updater-internal/react-native-tools/fingerprint-sdk";
import type { NativeFingerprintOptions } from "@hot-updater/plugin-core";

import { appRuntime, declaredAppDependencies } from "../appRuntime";

export { isNativeSdkWithoutBuildFingerprintError } from "@hot-updater-internal/react-native-tools/fingerprint-sdk";

/** Only adapters without a declared runtime fall back to React Native's behavior in an RN project. */
const usesReactNativeDefaults = (
  cwd: string,
  adapter: string | undefined,
  runtime?: string,
) =>
  runtime === undefined &&
  appRuntime(adapter ?? "", declaredAppDependencies(cwd)) === "react-native";

export const defaultReactNativeFingerprintId = "react-native";
export async function computeDefaultReactNativeFingerprint(
  cwd: string,
  options: NativeFingerprintOptions,
) {
  const { reactNativeCliFingerprint } =
    await import("@hot-updater-internal/react-native-tools/fingerprint");
  return reactNativeCliFingerprint(cwd, options);
}

export const defaultReactNativeFingerprintProvider = (
  cwd: string,
  adapter: string,
  runtime?: string,
) =>
  usesReactNativeDefaults(cwd, adapter, runtime)
    ? (options: NativeFingerprintOptions) =>
        computeDefaultReactNativeFingerprint(cwd, options)
    : undefined;

export async function fallbackReactNativeLinkedInputs(
  cwd: string,
  adapter?: string,
  runtime?: string,
) {
  if (!usesReactNativeDefaults(cwd, adapter, runtime)) return undefined;
  const { reactNativeLinkedInputs } =
    await import("@hot-updater-internal/react-native-tools/fingerprint");
  return reactNativeLinkedInputs(cwd, adapter);
}

export function validateDefaultFingerprintSdk(
  cwd: string,
  adapter?: string,
  runtime?: string,
) {
  if (usesReactNativeDefaults(cwd, adapter, runtime))
    assertReactNativeSdkEmbedsFingerprint(cwd);
}

export function canComputeDefaultReactNativeRecord(cwd: string) {
  const runtime = appRuntime("", declaredAppDependencies(cwd));
  return runtime === undefined || runtime === "react-native";
}

interface AdapterFingerprintModule {
  readonly packageName: string;
  readonly exportName: string;
}

const reactNativeCliModule: AdapterFingerprintModule = {
  packageName: "@hot-updater/react-native/adapter",
  exportName: "reactNativeCliFingerprint",
};

/**
 * Records without `fingerprintPackage` only name the adapter. Each recorded
 * name maps to the entries that computed its fingerprint, tried in order: a
 * `bare` project that moved to the React Native SDK's adapter no longer
 * installs `@hot-updater/bare`.
 */
const fingerprintModulesByAdapter: Readonly<
  Record<string, readonly AdapterFingerprintModule[]>
> = {
  "nitro-ui": [
    {
      packageName: "@hot-updater/nitro-ui/adapter",
      exportName: "nitroUIFingerprint",
    },
  ],
  "react-native-cli": [reactNativeCliModule],
  bare: [
    { packageName: "@hot-updater/bare", exportName: "bareFingerprint" },
    reactNativeCliModule,
  ],
  rock: [{ packageName: "@hot-updater/rock", exportName: "rockFingerprint" }],
  one: [{ packageName: "@hot-updater/one", exportName: "oneFingerprint" }],
  expo: [{ packageName: "@hot-updater/expo", exportName: "expoFingerprint" }],
};

/** Fingerprint providers to try for a record that only names its adapter. */
export const fingerprintModulesForAdapter = (
  adapter: string,
): readonly AdapterFingerprintModule[] =>
  Object.hasOwn(fingerprintModulesByAdapter, adapter)
    ? fingerprintModulesByAdapter[adapter]!
    : [];
