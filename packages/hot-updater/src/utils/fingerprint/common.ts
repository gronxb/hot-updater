import { getCwd, loadConfig, p } from "@hot-updater/cli-tools";
import type {
  BuildAdapter,
  FingerprintExtraSources,
  NativeFingerprint,
  NativeFingerprintProvider,
  NativeFingerprintSource,
} from "@hot-updater/plugin-core";

import {
  defaultReactNativeFingerprintId,
  defaultReactNativeFingerprintProvider,
} from "./fallback";

/** The adapter's provider or the default for the project's runtime. */
export const getFingerprintProvider = (
  adapter: BuildAdapter,
  cwd = getCwd(),
): NativeFingerprintProvider => {
  const direct = adapter.nativeBuild?.fingerprint;
  if (direct) return direct;
  const fallback =
    adapter.nativeBuild?.allowDefaultFingerprint !== false
      ? defaultReactNativeFingerprintProvider(
          cwd,
          adapter.name,
          adapter.runtime?.id,
        )
      : undefined;
  if (fallback) return fallback;
  throw new Error(
    `The ${adapter.name} build adapter has no native fingerprint provider. Set updateStrategy to "appVersion" in hot-updater.config.ts.`,
  );
};

export const appendFingerprintExtraSources = (
  extraSources: FingerprintExtraSources | undefined,
  additions: readonly string[],
): FingerprintExtraSources | undefined => {
  if (additions.length === 0) return extraSources;

  const append = (sources: readonly string[] = []) => [
    ...new Set([...sources, ...additions]),
  ];

  if (!extraSources || Array.isArray(extraSources)) {
    return append(extraSources);
  }

  return {
    ios: append(extraSources.ios),
    android: append(extraSources.android),
  };
};

export const ensureFingerprintConfig = async (
  additionalExtraSources?: readonly string[],
) => {
  const config = await loadConfig(null);
  if (config.updateStrategy === "appVersion") {
    p.log.error(
      "The updateStrategy in hot-updater.config.ts is set to 'appVersion'. This command only works with 'fingerprint' strategy.",
    );
    process.exit(1);
  }
  const buildAdapter = await config.build({ cwd: getCwd() });
  const provider = getFingerprintProvider(buildAdapter);
  const nativeExtraSources =
    additionalExtraSources ??
    (await buildAdapter.nativeBuild?.getFingerprintExtraSources?.()) ??
    [];

  return {
    ...config.fingerprint,
    extraSources: appendFingerprintExtraSources(
      config.fingerprint.extraSources,
      nativeExtraSources,
    ),
    adapter: buildAdapter.nativeBuild?.fingerprint
      ? buildAdapter.name
      : defaultReactNativeFingerprintId,
    ...(buildAdapter.nativeBuild?.validateFingerprint && {
      validateFingerprint: buildAdapter.nativeBuild.validateFingerprint,
    }),
    ...(buildAdapter.runtime && { runtime: buildAdapter.runtime.id }),
    ...(buildAdapter.nativeBuild?.fingerprintPackage && {
      fingerprintPackage: buildAdapter.nativeBuild.fingerprintPackage,
    }),
    provider,
  };
};

/**
 * What fingerprint.json records so a native build can compute the fingerprint
 * without loading hot-updater.config.ts, whose storage and database need
 * deploy secrets a build machine may not have: the build adapter and the
 * fingerprint settings it receives.
 */
export interface FingerprintInputs {
  adapter: string;
  /** The installed package that opted in to config-free fingerprinting. */
  fingerprintPackage?: string;
  extraSources?: FingerprintExtraSources;
  ignorePaths?: string[];
  nativeVersion?: string | number;
}

export const getFingerprintInputs = (
  options: Pick<
    FingerprintOptions,
    | "adapter"
    | "fingerprintPackage"
    | "extraSources"
    | "ignorePaths"
    | "nativeVersion"
  >,
): FingerprintInputs => ({
  adapter: options.adapter ?? "unknown",
  ...(options.fingerprintPackage && {
    fingerprintPackage: options.fingerprintPackage,
  }),
  ...(options.extraSources === undefined
    ? {}
    : { extraSources: options.extraSources }),
  ...(options.ignorePaths === undefined
    ? {}
    : { ignorePaths: options.ignorePaths }),
  ...(options.nativeVersion === undefined
    ? {}
    : { nativeVersion: options.nativeVersion }),
});

/** fingerprint.json: each platform's fingerprint and the inputs it came from. */
export interface FingerprintFile {
  ios: FingerprintResult;
  android: FingerprintResult;
  inputs?: FingerprintInputs;
}

export type FingerprintSources = {
  extraSources: string[];
};

export type FingerprintSource = NativeFingerprintSource;

export type FingerprintOptions = {
  platform: "ios" | "android";
  extraSources?: FingerprintExtraSources;
  ignorePaths?: string[];
  nativeVersion?: string | number;
  debug?: boolean;
  /** The build adapter's name, which fingerprint.json records. */
  adapter?: string;
  runtime?: string;
  fingerprintPackage?: string;
  validateFingerprint?: () => void;
  provider?: NativeFingerprintProvider;
};

export type FingerprintResult = NativeFingerprint;

const EXPO_FINGERPRINT = "@expo/fingerprint";

/** An engine id without its version: `@expo/fingerprint@0.20.14` → `@expo/fingerprint`. */
const engineName = (engine: string) => {
  const at = engine.lastIndexOf("@");
  return at > 0 ? engine.slice(0, at) : engine;
};

/**
 * The engines of two fingerprints when they differ. The hash then changed with
 * the engine, whether or not a native input changed. A fingerprint without a
 * recorded engine counts as `@expo/fingerprint` against another engine.
 */
export const getFingerprintEngineChange = (
  before: Pick<FingerprintResult, "engine"> | null | undefined,
  after: Pick<FingerprintResult, "engine"> | null | undefined,
): { before: string; after: string } | null => {
  if (!before || !after?.engine) return null;
  // fingerprint.json files from before engines were recorded all came from
  // @expo/fingerprint, at a version nobody recorded.
  const beforeEngine =
    before.engine ??
    (engineName(after.engine) === EXPO_FINGERPRINT ? null : EXPO_FINGERPRINT);
  return beforeEngine && beforeEngine !== after.engine
    ? { before: beforeEngine, after: after.engine }
    : null;
};

/**
 * Explains a hash that changed with its engine, for deploy, doctor, and
 * `fingerprint create`.
 */
// Engines hash sources differently, so only the previous engine can tell
// whether native inputs changed as well.
const STILL_DIFFERS =
  "If the fingerprint still differs with it, native inputs changed too, and builds you shipped need a rebuild.";

export const describeFingerprintEngineChange = (
  change: { before: string; after: string },
  label: string,
  /** `fingerprint create` already recorded the new engine's hash. */
  recorded = false,
): { message: string; resolution: string } => ({
  message: `The ${label} fingerprint changed because fingerprint.json was created with ${change.before} and the project now uses ${change.after}. Native inputs may be unchanged.`,
  resolution:
    engineName(change.before) !== engineName(change.after)
      ? `${recorded ? `fingerprint.json now records the ${change.after} hash. Rebuild` : "Run `npx hot-updater fingerprint create`, then rebuild"} the ${label} app. Builds you already shipped keep the old fingerprint and receive no updates until users install the new build.`
      : recorded
        ? `fingerprint.json now records the ${change.after} hash. To keep updating ${label} builds you already shipped, go back to ${change.before} and run \`npx hot-updater fingerprint create\` again, or restore the previous fingerprint.json. ${STILL_DIFFERS} Otherwise rebuild the ${label} app.`
        : `To keep updating ${label} builds you already shipped, go back to ${change.before}. ${STILL_DIFFERS} Otherwise run \`npx hot-updater fingerprint create\`, then rebuild the ${label} app.`,
});

export function isFingerprintEquals(
  lhs?: FingerprintResult | null,
  rhs?: FingerprintResult | null,
): boolean;
export function isFingerprintEquals(
  lhs?: {
    android: FingerprintResult | null;
    ios: FingerprintResult | null;
  } | null,
  rhs?: {
    android: FingerprintResult | null;
    ios: FingerprintResult | null;
  } | null,
): boolean;
export function isFingerprintEquals(
  lhs?: Record<string, any> | null,
  rhs?: Record<string, any> | null,
): boolean {
  if (!lhs || !rhs) return false;
  if (isFingerprintResultsObject(lhs) && isFingerprintResultsObject(rhs)) {
    return (
      lhs.android.hash === rhs.android.hash && lhs.ios.hash === rhs.ios.hash
    );
  }
  if (!isFingerprintResultsObject(lhs) && !isFingerprintResultsObject(rhs)) {
    return lhs["hash"] === rhs["hash"];
  }

  return false;

  function isFingerprintResultsObject(
    result: Record<string, any>,
  ): result is { android: FingerprintResult; ios: FingerprintResult } {
    return (
      typeof result["android"] === "object" &&
      typeof result["ios"] === "object" &&
      !!result["android"]?.hash &&
      !!result["ios"]?.hash
    );
  }
}
