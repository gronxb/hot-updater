import fs from "fs";
import path from "path";

import {
  type ConfigResponse,
  credentialPutCommand,
  getBundleSigningPublicKey,
  getCwd,
  getHotUpdaterEnvValue,
  getPackageManager,
  INVALID_SIGNING_NEXT_STEP,
  ISSUE_SIGNING_KEY_COMMAND,
  loadConfig,
  LOCAL_SECRETS_NAME,
  p,
  PUT_SIGNING_KEY_COMMAND,
  readBundleSigningState,
  readLoadedHotUpdaterEnv,
  readPackageUp,
  resolvePackageVersion,
  nonInteractiveReason,
  UNSIGNED_BUNDLES_NEXT_STEP,
  UNSIGNED_BUNDLES_WARNING,
} from "@hot-updater/cli-tools";
import {
  isRemoteDatabase,
  type ConfiguredDatabase,
  type PluginClientPlugin,
} from "@hot-updater/plugin-core";
import fg from "fast-glob";
import {
  findMinimumForRange,
  normalize,
  normalizeRange,
  satisfies,
} from "verkit";

import { packageJsonData } from "../packageJson";
import { type MaybeRow, ui } from "../utils/cli-ui";
import { AndroidConfigParser } from "../utils/configParser/androidParser";
import { IosConfigParser } from "../utils/configParser/iosParser";
import type { FingerprintResult } from "../utils/fingerprint/common";
import { showFingerprintChanges } from "../utils/fingerprint/diff";
import {
  type SigningConfigIssue,
  validateSigningConfig,
} from "../utils/signing/validateSigningConfig";
import { getNativeAppVersion } from "../utils/version/getNativeAppVersion";
import { parseBuildFlag } from "./buildAdapterChoices";
import { findMissingClientPlugins } from "./doctor/clientPlugins";
import { createDoctorContext, type DoctorContext } from "./doctor/context";
import {
  checkDeploySecrets,
  deploySecretsAdvice,
  type DeploySecretsStatus,
  deploySecretsInitCommand,
} from "./doctor/deploySecrets";
import { checkExpoSdk } from "./doctor/expoSdk";
import {
  checkFingerprintJson,
  checkUnusedFingerprintJson,
} from "./doctor/fingerprint";
import {
  checkGooglePlay,
  formatGooglePlayStatus,
  type GooglePlayStatus,
} from "./doctor/googlePlay";
import { humanText, unusedSecretsText } from "./doctor/humanText";
import {
  type NativeCheckIssue,
  type NativePlatform,
  type ReleaseCatalogStatus,
  type SchemaStatus,
} from "./doctor/issues";
import { inspectNitroHost, nitroHostFiles } from "./doctor/nitroUi";
import { checkSandboxSchemes } from "./doctor/sandbox";
import {
  findScaffoldDeployments,
  recordedBaseUrls,
} from "./doctor/scaffoldRecords";
import { checkSchema } from "./doctor/schema";
import {
  checkSecrets,
  distinctSecretFailures,
  listNames,
  missingRequiredSecrets,
  type SecretsStatus,
  uncheckedSecretNames,
} from "./doctor/secrets";
import {
  checkServerData,
  type LabelSchemaRepair,
  releaseCatalogsUnchecked,
} from "./doctor/serverData";
import { checkTestFlightCompliance } from "./doctor/testFlightCompliance";
import {
  hasVerificationOptions,
  verifyInfrastructure,
  type DoctorVerification,
  type VerificationOptions,
} from "./doctor/verification";
import {
  checkInfrastructureStatus,
  createInfrastructureRemediation,
  getRequiredUpdateTarget,
  type InfrastructureStatus,
} from "./doctorInfrastructure";
import {
  INIT_PROVIDER_PACKAGES,
  type InitProviderPackage,
  providerOfDatabase,
} from "./initProviders";

export {
  checkInfrastructureStatus,
  createInfrastructureRemediation,
  getRequiredInfrastructureVersion,
  getRequiredServerVersion,
  isInfrastructureUpdateRequired,
  resolveVersionEndpoint,
} from "./doctorInfrastructure";

interface PackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

interface VersionMismatch {
  packageName: string;
  currentVersion: string;
  expectedVersion: string;
}

type Runtime = "react-native" | "nitro-ui";

/** Official adapters identify their target even in workspaces with both SDKs. */
function appRuntime(
  adapter: string,
  hasNitro: boolean,
  hasReactNative: boolean,
): Runtime | undefined {
  const build = parseBuildFlag(adapter);
  if (build) return build === "nitro-ui" ? "nitro-ui" : "react-native";
  if (hasNitro === hasReactNative) return undefined;
  return hasNitro ? "nitro-ui" : "react-native";
}

interface NativePlatformStatus {
  detected: boolean;
  files: string[];
  /** The version the native project builds: what the app reports. */
  appVersion?: string;
  channel?: string;
  bundleProviderConfigured?: boolean;
}

interface NativeStatus {
  runtime?: Runtime;
  updateStrategy: ConfigResponse["updateStrategy"];
  fingerprintJsonPath?: string;
  ios?: NativePlatformStatus;
  android?: NativePlatformStatus;
  issues: NativeCheckIssue[];
}

interface LocalFingerprint {
  ios?: FingerprintResult | null;
  android?: FingerprintResult | null;
}

interface DoctorDetails {
  verification?: DoctorVerification;
  // Version related
  hotUpdaterVersion?: string;
  versionMismatches?: VersionMismatch[];
  infrastructure?: InfrastructureStatus & {
    /** The scaffold deployment record the server's URL came from, without --server-base-url. */
    recordedIn?: string;
  };
  /** The server's version was not checked: no URL was given or recorded. */
  infrastructureUnchecked?: {
    message: string;
    resolution: string;
    commands: string[];
  };
  native?: NativeStatus;
  /** The schema the server's fence checks, when it does not pass. */
  schema?: SchemaStatus;
  /** The server's release catalogs, each against a rebuild from its releases. */
  releaseCatalogs?: ReleaseCatalogStatus;
  /** No `signing`, or a value deploy refuses. */
  signing?: SigningStatus;
  /** Where each build credential's `secret()` is read from. */
  secrets?: SecretsStatus;
  /** Where each name the config's adapter `secret()`s read comes from. */
  deploySecrets?: DeploySecretsStatus;
  /** The Play service account's access to each Android package. */
  googlePlay?: GooglePlayStatus;

  // Package info
  packageJsonPath?: string;
  installedHotUpdaterPackages?: string[];

  // Future extensibility - can add more checks here
  // e.g., configurationIssues?: ConfigIssue[];
  // e.g., compatibilityWarnings?: Warning[];
}

/** What doctor says about `signing`, as deploy says it, with the next step. */
interface SigningStatus {
  readonly type: "error" | "warning";
  readonly message: string;
  /** The lead of the next-step line, before `command`. */
  readonly next: string;
  readonly command: string;
}

interface DoctorResult {
  success: boolean;
  error?: string;
  details?: DoctorDetails;
}

interface DoctorOptions extends VerificationOptions {
  cwd?: string;
  serverBaseUrl?: string;
  fetch?: typeof fetch;
}

interface HandleDoctorOptions extends VerificationOptions {
  serverBaseUrl?: string;
  json?: boolean;
}

const FINGERPRINT_RECOVERY_COMMANDS = [
  "npx hot-updater fingerprint create",
] as const;

const EXPORT_PUBLIC_KEY_COMMANDS = [
  "npx hot-updater keys export-public",
] as const;

const REMOVE_PUBLIC_KEY_COMMANDS = ["npx hot-updater keys remove"] as const;

/** Compare the installed version for a PR preview or a packed local SDK. */
function versionForDoctor(name: string, spec: string, cwd: string): string {
  if (
    path.isAbsolute(spec) ||
    /^(?:https?:|file:|link:|\.{1,2}\/)/u.test(spec)
  ) {
    try {
      return resolvePackageVersion(name, { searchFrom: cwd });
    } catch {
      // The declared source still identifies a missing or unreadable package.
    }
  }
  return spec;
}

/**
 * Checks if two versions (or version and range) are compatible.
 * @param versionA - First version or range string.
 * @param versionB - Second version or range string.
 * @returns True if compatible, false otherwise.
 */
export function areVersionsCompatible(
  versionA: string,
  versionB: string,
): boolean {
  if (versionA === versionB) {
    return true;
  }

  const normalizedRangeA = normalizeRange(versionA);
  const normalizedRangeB = normalizeRange(versionB);
  const parsedVersionA = normalizedRangeA
    ? findMinimumForRange(normalizedRangeA)
    : null;
  const parsedVersionB = normalizedRangeB
    ? findMinimumForRange(normalizedRangeB)
    : null;
  const prereleaseChannelA = parsedVersionA?.prerelease?.[0];
  const prereleaseChannelB = parsedVersionB?.prerelease?.[0];

  if (
    parsedVersionA &&
    parsedVersionB &&
    parsedVersionA.major === parsedVersionB.major &&
    parsedVersionA.minor === parsedVersionB.minor &&
    parsedVersionA.patch === parsedVersionB.patch &&
    prereleaseChannelA !== undefined &&
    prereleaseChannelA === prereleaseChannelB
  ) {
    return true;
  }

  if (
    parsedVersionA &&
    parsedVersionB &&
    (parsedVersionA.prerelease?.length ?? 0) === 0 &&
    (parsedVersionB.prerelease?.length ?? 0) === 0 &&
    parsedVersionA.major === parsedVersionB.major &&
    (parsedVersionA.major > 0 || parsedVersionA.minor === parsedVersionB.minor)
  ) {
    return true;
  }

  const options = { includePrerelease: true };

  // Check if versionA satisfies versionB (when versionB is a range)
  if (
    normalize(versionA) &&
    normalizedRangeB &&
    satisfies(versionA, normalizedRangeB, options)
  ) {
    return true;
  }

  // Check if versionB satisfies versionA (when versionA is a range)
  if (
    normalize(versionB) &&
    normalizedRangeA &&
    satisfies(versionB, normalizedRangeA, options)
  ) {
    return true;
  }

  return false;
}

const toRelativePath = (cwd: string, filePath: string) =>
  path.relative(cwd, filePath);

const resolveProjectPath = (cwd: string, filePath: string) =>
  path.isAbsolute(filePath) ? filePath : path.join(cwd, filePath);

const findNativeFiles = ({
  cwd,
  platform,
  pattern,
}: {
  cwd: string;
  platform: NativePlatform;
  pattern: string | string[];
}) => {
  const platformRoot = path.join(cwd, platform);
  if (!fs.existsSync(platformRoot)) {
    return [];
  }

  return fg
    .sync(pattern, {
      cwd: platformRoot,
      absolute: true,
      onlyFiles: true,
      ignore: [
        "**/Pods/**",
        "**/DerivedData/**",
        "**/SourcePackages/checkouts/**",
        "**/build/**",
        "**/Build/**",
        "**/*.app/**",
        "**/*.xcarchive/**",
      ],
    })
    .map((filePath) => toRelativePath(cwd, filePath))
    .sort();
};

const findFirstMatchingFile = async ({
  cwd,
  files,
  patterns,
}: {
  cwd: string;
  files: string[];
  patterns: RegExp[];
}) => {
  for (const filePath of files) {
    const absolutePath = resolveProjectPath(cwd, filePath);
    const content = await fs.promises.readFile(absolutePath, "utf-8");
    if (patterns.some((pattern) => pattern.test(content))) {
      return filePath;
    }
  }

  return null;
};

/** The version the native project builds, or null when it cannot be read. */
const readNativeAppVersion = async (
  platform: NativePlatform,
): Promise<string | null> => {
  try {
    return await getNativeAppVersion(platform);
  } catch {
    return null;
  }
};

/**
 * fingerprint.json as doctor reads it: its value, `"invalid"` when its text
 * isn't JSON, as after a merge conflict, or null when it can't be read.
 */
const readLocalFingerprintFile = async (cwd: string) => {
  const fingerprintJsonPath = path.join(cwd, "fingerprint.json");
  let content: string;
  try {
    content = await fs.promises.readFile(fingerprintJsonPath, "utf-8");
  } catch {
    return null;
  }
  try {
    return {
      path: "fingerprint.json",
      value: JSON.parse(content) as LocalFingerprint,
    };
  } catch {
    return "invalid" as const;
  }
};

const checkIosNativeStatus = async ({
  cwd,
  config,
}: {
  cwd: string;
  config: ConfigResponse;
}): Promise<{ status?: NativePlatformStatus; issues: NativeCheckIssue[] }> => {
  const configuredPaths = config.platform.ios.infoPlistPaths;
  const iosDetected =
    fs.existsSync(path.join(cwd, "ios")) || configuredPaths.length > 0;

  if (!iosDetected) {
    return { issues: [] };
  }

  const iosParser = new IosConfigParser(configuredPaths);
  const files = configuredPaths.filter((filePath) =>
    fs.existsSync(resolveProjectPath(cwd, filePath)),
  );
  const issues: NativeCheckIssue[] = [];

  if (!(await iosParser.exists())) {
    issues.push({
      type: "error",
      platform: "ios",
      code: "NATIVE_FILES_NOT_FOUND",
      message: "iOS Info.plist files were not found.",
      resolution:
        "Check platform.ios.infoPlistPaths in hot-updater.config.ts or run iOS prebuild first.",
      paths: configuredPaths,
    });
  }

  const channel = await iosParser.get("HOT_UPDATER_CHANNEL");
  const appDelegateFiles = findNativeFiles({
    cwd,
    platform: "ios",
    pattern: "**/{AppDelegate,SceneDelegate}.{swift,mm,m}",
  });

  let bundleProviderConfigured = false;
  if (appDelegateFiles.length === 0) {
    issues.push({
      type: "error",
      platform: "ios",
      code: "APP_DELEGATE_NOT_FOUND",
      message: "iOS AppDelegate or SceneDelegate file was not found.",
      resolution:
        "Add HotUpdater.bundleURL() to the app's iOS bundleURL provider.",
    });
  } else {
    const matchedFile = await findFirstMatchingFile({
      cwd,
      files: appDelegateFiles,
      patterns: [
        /HotUpdater\.bundleURL\s*\(/,
        /\[HotUpdater\s+bundleURL(?:WithBundle)?:?/,
      ],
    });
    bundleProviderConfigured = matchedFile !== null;

    if (!bundleProviderConfigured) {
      issues.push({
        type: "error",
        platform: "ios",
        code: "MISSING_IOS_BUNDLE_PROVIDER",
        message:
          "iOS AppDelegate/SceneDelegate does not use HotUpdater.bundleURL().",
        resolution:
          "Replace the release JS bundle URL provider with HotUpdater.bundleURL().",
        paths: appDelegateFiles,
      });
    }
  }

  const appVersion = await readNativeAppVersion("ios");
  return {
    status: {
      detected: true,
      files: [...files, ...appDelegateFiles],
      ...(appVersion === null ? {} : { appVersion }),
      channel: channel.value ?? undefined,
      bundleProviderConfigured,
    },
    issues,
  };
};

const checkAndroidNativeStatus = async ({
  cwd,
  config,
}: {
  cwd: string;
  config: ConfigResponse;
}): Promise<{ status?: NativePlatformStatus; issues: NativeCheckIssue[] }> => {
  const configuredManifestPaths =
    config.platform.android.androidManifestPaths ?? [];
  const androidDetected =
    fs.existsSync(path.join(cwd, "android")) ||
    configuredManifestPaths.length > 0;

  if (!androidDetected) {
    return { issues: [] };
  }

  const androidParser = new AndroidConfigParser(configuredManifestPaths);
  const files = configuredManifestPaths.filter((filePath) =>
    fs.existsSync(resolveProjectPath(cwd, filePath)),
  );
  const issues: NativeCheckIssue[] = [];

  if (!(await androidParser.exists())) {
    issues.push({
      type: "error",
      platform: "android",
      code: "NATIVE_FILES_NOT_FOUND",
      message: "Android native config files were not found.",
      resolution:
        "Check platform.android.androidManifestPaths in hot-updater.config.ts or run Android prebuild first.",
      paths: configuredManifestPaths,
    });
  }

  const channel = await androidParser.get("com.hotupdater.CHANNEL");
  const mainApplicationFiles = findNativeFiles({
    cwd,
    platform: "android",
    pattern: "**/MainApplication.{kt,java}",
  });

  let bundleProviderConfigured = false;
  if (mainApplicationFiles.length === 0) {
    issues.push({
      type: "error",
      platform: "android",
      code: "MAIN_APPLICATION_NOT_FOUND",
      message: "Android MainApplication file was not found.",
      resolution:
        "Add HotUpdater.getJSBundleFile(applicationContext) to the Android host configuration.",
    });
  } else {
    const matchedFile = await findFirstMatchingFile({
      cwd,
      files: mainApplicationFiles,
      patterns: [
        /HotUpdater\s*(?:\.\s*Companion\s*)?\.\s*getJSBundleFile\s*\(/,
      ],
    });
    bundleProviderConfigured = matchedFile !== null;

    if (!bundleProviderConfigured) {
      issues.push({
        type: "error",
        platform: "android",
        code: "MISSING_ANDROID_BUNDLE_PROVIDER",
        message:
          "Android MainApplication does not use HotUpdater.getJSBundleFile().",
        resolution:
          "Pass HotUpdater.getJSBundleFile(applicationContext) to React Native's JS bundle provider.",
        paths: mainApplicationFiles,
      });
    }
  }

  const appVersion = await readNativeAppVersion("android");
  return {
    status: {
      detected: true,
      files: [...files, ...mainApplicationFiles],
      ...(appVersion === null ? {} : { appVersion }),
      channel: channel.value ?? undefined,
      bundleProviderConfigured,
    },
    issues,
  };
};

const toNativeIssue = (issue: SigningConfigIssue): NativeCheckIssue => {
  if (issue.code === "NATIVE_FILES_NOT_FOUND") {
    return {
      type: issue.type,
      platform: issue.platform,
      code: issue.code,
      message: issue.message,
      resolution: issue.resolution,
    };
  }

  return {
    type: issue.type,
    platform: issue.platform,
    code: issue.code,
    message: issue.message,
    resolution: issue.resolution,
    commands:
      issue.code === "ORPHAN_PUBLIC_KEY"
        ? [...REMOVE_PUBLIC_KEY_COMMANDS]
        : [...EXPORT_PUBLIC_KEY_COMMANDS],
  };
};

/**
 * The configured signing key's public key, or, when doctor cannot read it,
 * such as a secret this machine lacks, which the Secrets rows report as
 * an error, a warning with the reason: the native
 * public keys are then not compared, rather than reported as a mismatch
 * whose resolution is a new native release. A `signing` value deploy
 * refuses is the signing row's (`checkSigning`): its native keys are not
 * checked either.
 */
const readSigningPublicKey = async (
  config: ConfigResponse,
  cwd: string,
): Promise<{
  publicKey: string | undefined;
  issues: NativeCheckIssue[];
  checked: boolean;
}> => {
  if (readBundleSigningState(config.signing).status === "invalid") {
    return { publicKey: undefined, issues: [], checked: false };
  }
  try {
    return {
      publicKey:
        (await getBundleSigningPublicKey(config.signing, {
          cwd,
          secrets: config.secrets,
        })) ?? undefined,
      issues: [],
      checked: true,
    };
  } catch (error) {
    return {
      publicKey: undefined,
      issues: [
        {
          type: "warning",
          platform: "project",
          code: "SIGNING_PUBLIC_KEY_UNAVAILABLE",
          message: `The native public keys were not checked against the configured bundle signing key: ${
            error instanceof Error ? error.message : String(error)
          }`,
          resolution:
            "Run doctor where the signing key's secret is set to check the native public keys.",
        },
      ],
      checked: true,
    };
  }
};

/**
 * The signing row: a `signing` value deploy refuses, as an error, or no
 * `signing`, which deploy warns about, as a warning. Nothing for a config
 * that signs or sets `{ enabled: false }`.
 */
const checkSigning = (config: ConfigResponse): SigningStatus | undefined => {
  const state = readBundleSigningState(config.signing);
  if (state.status === "invalid") {
    return {
      type: "error",
      message: state.message,
      next: INVALID_SIGNING_NEXT_STEP,
      command: PUT_SIGNING_KEY_COMMAND,
    };
  }
  if (state.status === "unsigned") {
    return {
      type: "warning",
      message: UNSIGNED_BUNDLES_WARNING,
      next: UNSIGNED_BUNDLES_NEXT_STEP,
      command: ISSUE_SIGNING_KEY_COMMAND,
    };
  }
  return undefined;
};

/**
 * fingerprint.json's checks for a fingerprint project, with or without
 * native folders (Expo CNG has none): MISSING_FINGERPRINT_JSON without it,
 * INVALID_FINGERPRINT_JSON when it isn't JSON,
 * which deploy refuses and native builds embed no fingerprint without, else
 * its comparison with the project's fingerprint. Nothing for appVersion.
 */
async function checkProjectFingerprint(
  cwd: string,
  updateStrategy: string,
  context: DoctorContext,
): Promise<{ fingerprintJsonPath?: string; issues: NativeCheckIssue[] }> {
  if (updateStrategy !== "fingerprint") return { issues: [] };
  const localFingerprint = await readLocalFingerprintFile(cwd);
  if (localFingerprint === "invalid") {
    return {
      issues: [
        {
          type: "error",
          platform: "project",
          code: "INVALID_FINGERPRINT_JSON",
          message: "fingerprint.json isn't valid JSON.",
          resolution: "Run `npx hot-updater fingerprint create`.",
          commands: [...FINGERPRINT_RECOVERY_COMMANDS],
          paths: ["fingerprint.json"],
        },
      ],
    };
  }
  if (!localFingerprint) {
    return {
      issues: [
        {
          type: "error",
          platform: "project",
          code: "MISSING_FINGERPRINT_JSON",
          message:
            "fingerprint.json is missing for fingerprint update strategy.",
          resolution: "Run `npx hot-updater fingerprint create`.",
          commands: [...FINGERPRINT_RECOVERY_COMMANDS],
          paths: ["fingerprint.json"],
        },
      ],
    };
  }
  return {
    fingerprintJsonPath: localFingerprint.path,
    issues: await checkFingerprintJson(
      localFingerprint.value,
      context.fingerprints,
    ),
  };
}

async function checkNitroPlatform(
  cwd: string,
  platform: NativePlatform,
): Promise<{
  status?: NativePlatformStatus;
  issues: NativeCheckIssue[];
}> {
  if (!fs.existsSync(path.join(cwd, platform))) return { issues: [] };
  const files = findNativeFiles({
    cwd,
    platform,
    pattern: nitroHostFiles(platform),
  });
  const { bundleProviderConfigured, issues } = await inspectNitroHost(
    cwd,
    platform,
    files,
  );
  const appVersion = await readNativeAppVersion(platform);
  return {
    status: {
      detected: true,
      files,
      bundleProviderConfigured,
      ...(appVersion === null ? {} : { appVersion }),
    },
    issues,
  };
}

async function checkNativeStatus({
  adapter,
  cwd,
  context,
  runtime,
  config,
}: {
  adapter: Awaited<ReturnType<ConfigResponse["build"]>>;
  cwd: string;
  context: DoctorContext;
  runtime: Runtime;
  config: ConfigResponse;
}): Promise<NativeStatus | undefined> {
  const hasNativeDirectories =
    fs.existsSync(path.join(cwd, "ios")) ||
    fs.existsSync(path.join(cwd, "android"));

  if (!hasNativeDirectories && runtime === "react-native") {
    const getNativeSigningPublicKey =
      adapter.nativeBuild?.getBundleSigningPublicKey;
    if (!getNativeSigningPublicKey) {
      const fingerprint = await checkProjectFingerprint(
        cwd,
        config.updateStrategy,
        context,
      );
      const issues = [
        ...checkUnusedFingerprintJson(cwd, config.updateStrategy),
        ...fingerprint.issues,
      ];
      return issues.length > 0 || fingerprint.fingerprintJsonPath
        ? {
            updateStrategy: config.updateStrategy,
            ...(fingerprint.fingerprintJsonPath
              ? { fingerprintJsonPath: fingerprint.fingerprintJsonPath }
              : {}),
            issues,
          }
        : undefined;
    }

    const [nativeSigningPublicKey, expectedSigningPublicKey] =
      await Promise.all([
        getNativeSigningPublicKey(),
        readSigningPublicKey(config, cwd),
      ]);
    const signing = await validateSigningConfig(config, {
      expectedPublicKey: expectedSigningPublicKey.publicKey,
      nativePublicKey: nativeSigningPublicKey?.publicKey ?? null,
    });
    const fingerprint = await checkProjectFingerprint(
      cwd,
      config.updateStrategy,
      context,
    );
    return {
      updateStrategy: config.updateStrategy,
      ...(fingerprint.fingerprintJsonPath
        ? { fingerprintJsonPath: fingerprint.fingerprintJsonPath }
        : {}),
      issues: [
        ...(await checkExpoSdk(config, cwd)),
        ...expectedSigningPublicKey.issues,
        ...(expectedSigningPublicKey.checked
          ? signing.issues.map(toNativeIssue)
          : []),
        ...checkUnusedFingerprintJson(cwd, config.updateStrategy),
        ...fingerprint.issues,
      ],
    };
  }

  const expectedSigningPublicKey = await readSigningPublicKey(config, cwd);

  const [ios, android, signing] = await Promise.all([
    runtime === "nitro-ui"
      ? checkNitroPlatform(cwd, "ios")
      : checkIosNativeStatus({ cwd, config }),
    runtime === "nitro-ui"
      ? checkNitroPlatform(cwd, "android")
      : checkAndroidNativeStatus({ cwd, config }),
    validateSigningConfig(config, {
      expectedPublicKey: expectedSigningPublicKey.publicKey,
    }),
  ]);

  const issues = [
    ...(runtime === "react-native" ? await checkExpoSdk(config, cwd) : []),
    ...ios.issues,
    ...android.issues,
    ...expectedSigningPublicKey.issues,
    ...(expectedSigningPublicKey.checked
      ? signing.issues.map(toNativeIssue)
      : []),
    ...checkUnusedFingerprintJson(cwd, config.updateStrategy),
    ...(await checkSandboxSchemes(config, cwd, runtime)),
    ...(await checkTestFlightCompliance(config, cwd)),
  ];
  const fingerprint = await checkProjectFingerprint(
    cwd,
    config.updateStrategy,
    context,
  );
  issues.push(...fingerprint.issues);
  if (runtime === "nitro-ui" && !ios.status && !android.status) {
    issues.push({
      type: "warning",
      platform: "project",
      code: "NITRO_UI_HOST_UNCHECKED",
      message:
        "No ios or android source directory was found for the Nitro UI app.",
      resolution:
        "Check the release loader and bridge registration in the app's native projects.",
    });
  }

  return {
    ...(runtime === "nitro-ui" ? { runtime } : {}),
    updateStrategy: config.updateStrategy,
    fingerprintJsonPath: fingerprint.fingerprintJsonPath,
    ios: ios.status,
    android: android.status,
    issues,
  };
}

/** The server's release catalogs, when hot-updater.config.ts names a database. */
async function checkServer(
  context: DoctorContext,
): Promise<ReleaseCatalogStatus | undefined> {
  let server: Awaited<ReturnType<DoctorContext["server"]>>;
  try {
    server = await context.server();
  } catch (error) {
    return releaseCatalogsUnchecked(error);
  }
  if (server === null) return undefined;
  const managed = await context.managed();
  // Labels need no redeploy: `db migrate` without a server file fills them
  // over the config's database, whichever deployment serves it.
  return checkServerData(
    server.core,
    "npx hot-updater db migrate",
    await labelSchemaRepair(
      context.cwd,
      server.database,
      managed?.command ?? "npx hot-updater db migrate <server file>",
    ),
  );
}

/** The resource a database reaches, as its factory marks it (CLAUDE.md). */
const DATABASE_TARGET = Symbol.for("@hot-updater/database-target");

/**
 * A database a 1.2 prerelease migrated lacks release labels' schema, and
 * the label check is then the first read of it to fail: its provider's
 * repair, or the migration that adds it. The repair names the resource init's
 * saved inputs name when they describe the configured database. A
 * self-hosted server's admin API fails it for its own reasons.
 */
const labelSchemaRepair = async (
  cwd: string,
  database: ConfiguredDatabase,
  repair: string,
): Promise<LabelSchemaRepair | undefined> => {
  if (isRemoteDatabase(database)) return undefined;
  const provider = providerOfDatabase(database.name);
  const repairs: InitProviderPackage | undefined =
    provider === undefined ? undefined : INIT_PROVIDER_PACKAGES[provider];
  if (repairs?.labelSchemaRepair === undefined) {
    return {
      resolution: "Migrating the database again adds what it lacks:",
      commands: [repair],
    };
  }
  const file = await readLoadedHotUpdaterEnv(cwd).catch(() => ({}));
  const read = (envKey: string) => getHotUpdaterEnvValue(file, envKey);
  const saved = repairs.target(read);
  const named =
    saved !== undefined && saved === Reflect.get(database, DATABASE_TARGET);
  return {
    resolution:
      "Add release labels' schema, which a 1.2 prerelease's migration left out:",
    commands: repairs.labelSchemaRepair(named ? read : () => undefined),
  };
};

/**
 * A warning for each client plugin a server plugin needs that the app does
 * not add to `HotUpdater.init({ plugins })`: the plugins
 * hot-updater.config.ts lists, as the server runs them.
 */
async function checkClientPlugins({
  cwd,
  context,
  runtime,
}: {
  cwd: string;
  context: DoctorContext;
  runtime: Runtime;
}): Promise<NativeCheckIssue[]> {
  let missing: readonly PluginClientPlugin[];
  try {
    const server = await context.server();
    if (server === null) return [];
    missing = await findMissingClientPlugins({
      clientPlugins: server.clientPlugins,
      cwd,
      runtime,
    });
  } catch (error) {
    return [
      {
        type: "warning",
        platform: "project",
        code: "CLIENT_PLUGINS_UNCHECKED",
        message: `Could not read the plugins in hot-updater.config.ts to check the app's client plugins: ${error instanceof Error ? error.message : String(error)}`,
        resolution:
          "Check that plugins in hot-updater.config.ts load, then rerun doctor.",
      },
    ];
  }
  return missing.map(({ module, name }) => ({
    type: "warning",
    platform: "project",
    code: "MISSING_CLIENT_PLUGIN",
    message: `The server runs a plugin whose client plugin ${name} the app does not add.`,
    resolution: `Import { ${name} } from "${module}" and pass ${name}() to HotUpdater.init({ plugins }).`,
  }));
}

/** Runs every check once: true when there is nothing to report. */
async function checkProject(
  options: DoctorOptions,
  context: DoctorContext,
): Promise<true | DoctorResult> {
  try {
    const { cwd = getCwd(), serverBaseUrl, fetch: fetchImpl } = options;

    if (hasVerificationOptions(options)) {
      const verification = await verifyInfrastructure({ ...options, cwd });
      return {
        success:
          verification.checks.length > 0 &&
          verification.checks.every((check) => check.status === "pass"),
        details: { verification },
      };
    }

    // Read package.json
    const packageResult = await readPackageUp<PackageJson>(cwd);

    if (!packageResult) {
      return {
        success: false,
        error: "Could not find package.json",
      };
    }

    const packageJson = packageResult.packageJson as PackageJson;
    const packageJsonPath = packageResult.path;

    // Merge all dependencies
    const allDependencies = {
      ...packageJson.optionalDependencies,
      ...packageJson.dependencies,
      ...packageJson.devDependencies,
    };

    // Check hot-updater version
    const cliSpec = allDependencies["hot-updater"];

    if (!cliSpec) {
      const packageManager = getPackageManager();
      return {
        success: false,
        error: [
          "hot-updater isn't in this project's package.json. Add it:",
          packageManager === "npm"
            ? "npm install hot-updater --save-dev"
            : `${packageManager} add -D hot-updater`,
        ].join("\n"),
      };
    }

    const hotUpdaterVersion = versionForDoctor("hot-updater", cliSpec, cwd);

    // Find all @hot-updater packages
    const hotUpdaterPackages = Object.keys(allDependencies).filter((key) =>
      key.startsWith("@hot-updater/"),
    );

    // Check for version mismatches
    const versionMismatches: VersionMismatch[] = [];

    for (const packageName of hotUpdaterPackages) {
      const spec = allDependencies[packageName];
      if (!spec) continue;
      const currentVersion = versionForDoctor(packageName, spec, cwd);
      if (!areVersionsCompatible(currentVersion, hotUpdaterVersion)) {
        versionMismatches.push({
          packageName,
          currentVersion,
          expectedVersion: hotUpdaterVersion,
        });
      }
    }

    // Build details object
    const details: DoctorDetails = {
      hotUpdaterVersion,
      packageJsonPath,
      installedHotUpdaterPackages: hotUpdaterPackages,
    };

    // Without --server-base-url, the server an agent scaffold records.
    const records = serverBaseUrl ? [] : await context.scaffolds();
    const recorded = recordedBaseUrls(records);
    const baseUrl =
      serverBaseUrl ?? (recorded.length === 1 ? recorded[0] : undefined);
    if (baseUrl) {
      const requiredTarget = getRequiredUpdateTarget(packageJsonData.version);
      details.infrastructure = {
        ...(await checkInfrastructureStatus({
          serverBaseUrl: baseUrl,
          fetchImpl,
          requiredTarget,
        })),
        ...(serverBaseUrl
          ? {}
          : {
              recordedIn: path.join(
                records.find(
                  (record) => record.baseUrl?.replace(/\/+$/u, "") === baseUrl,
                )!.dir,
                "deployment.json",
              ),
            }),
      };
    } else {
      details.infrastructureUnchecked = {
        message:
          recorded.length === 0
            ? "The server's version was not checked: doctor was given no --server-base-url, and no agent infrastructure scaffold in hot-updater-infra/ records the server."
            : `The server's version was not checked: the agent infrastructure scaffolds in hot-updater-infra/ record more than one server (${recorded.join(", ")}).`,
        resolution:
          "Run doctor with --server-base-url and the update server URL configured in the app, to check that the server runs the release this CLI needs.",
        commands: ["npx hot-updater doctor --server-base-url <url>"],
      };
    }

    const hasNitro = Boolean(
      allDependencies["@hot-updater/nitro-ui"] ||
      allDependencies["nitro-ui-core"],
    );
    const hasReactNative = Boolean(
      allDependencies["@hot-updater/react-native"] ||
      allDependencies["react-native"],
    );
    let nativeConfig: ConfigResponse | undefined;
    if (hasNitro || hasReactNative) {
      nativeConfig = await loadConfig(null);
      const adapter = await nativeConfig.build({ cwd });
      const runtime = appRuntime(adapter.name, hasNitro, hasReactNative);
      const appIssues: NativeCheckIssue[] = [];
      if (runtime) {
        details.native = await checkNativeStatus({
          adapter,
          cwd,
          context,
          runtime,
          config: nativeConfig,
        });
        appIssues.push(
          ...(await checkClientPlugins({ cwd, context, runtime })),
        );
        const sdk = `@hot-updater/${runtime}`;
        if (!allDependencies[sdk]) {
          appIssues.push({
            type: "error",
            platform: "project",
            code: "MISSING_APP_SDK",
            message: `This app doesn't declare ${sdk}.`,
            resolution: `Add ${sdk} to the app's dependencies at the same version as hot-updater.`,
            paths: ["package.json"],
          });
        } else if (
          runtime === "nitro-ui" &&
          !(
            packageJson.dependencies?.[sdk] ||
            packageJson.optionalDependencies?.[sdk]
          )
        ) {
          appIssues.push({
            type: "error",
            platform: "project",
            code: "NITRO_UI_SDK_DEV_DEPENDENCY",
            message:
              "The Nitro UI SDK is installed only as a development dependency.",
            resolution:
              "Move @hot-updater/nitro-ui to the app's dependencies so nitro-ui prepare discovers its native module.",
            paths: ["package.json"],
          });
        }
        if (
          runtime === "react-native" &&
          (allDependencies["expo-updates"] ||
            packageJson.peerDependencies?.["expo-updates"])
        ) {
          const manager = getPackageManager(cwd);
          const command = `${manager} ${manager === "npm" ? "uninstall" : "remove"} expo-updates`;
          appIssues.push({
            type: "error",
            platform: "project",
            code: "CONFLICTING_EXPO_UPDATES",
            message:
              "expo-updates and Hot Updater both load the React Native bundle at startup.",
            resolution: "Remove expo-updates from this app.",
            commands: [command],
            paths: ["package.json"],
          });
        }
      } else {
        appIssues.push({
          type: "warning",
          platform: "project",
          code: "APP_RUNTIME_UNCHECKED",
          message: `Both app runtimes are declared and the ${adapter.name} build adapter does not identify one.`,
          resolution:
            "Run doctor in the app workspace with its configured build adapter.",
          paths: ["package.json", "hot-updater.config.ts"],
        });
      }
      if (appIssues.length > 0) {
        details.native = {
          updateStrategy: nativeConfig.updateStrategy,
          ...details.native,
          issues: [...(details.native?.issues ?? []), ...appIssues],
        };
      }
    }

    // Rows to read, never a failure: a config that doesn't load is reported
    // by the checks that need it, and an adapter that can't be read is a row.
    const config =
      nativeConfig ?? (await loadConfig(null).catch(() => undefined));
    if (config) {
      const signing = checkSigning(config);
      if (signing) details.signing = signing;
      const secrets = await checkSecrets(config, cwd);
      if (secrets) details.secrets = secrets;
      const googlePlay = await checkGooglePlay(config, {
        cwd,
        ...(fetchImpl ? { fetch: fetchImpl } : {}),
        ...(secrets ? { secrets } : {}),
      }).catch(() => undefined);
      if (googlePlay) details.googlePlay = googlePlay;
      const deploySecrets = await checkDeploySecrets(config, {
        cwd,
        // Read only with a team store: the provider's own init lists them.
        managedSecrets: async () => {
          const managed = await context.managed();
          if (managed === null) return [];
          const provider = await INIT_PROVIDER_PACKAGES[managed.provider]
            .load()
            .catch(() => null);
          return provider?.initProvider.secrets ?? [];
        },
      }).catch(() => undefined);
      if (deploySecrets) {
        const initCommand =
          deploySecrets.processEnvReads.length === 0
            ? undefined
            : deploySecretsInitCommand({
                managed: await context.managed(),
                scaffolds: await context.scaffolds(),
              });
        details.deploySecrets =
          initCommand === undefined
            ? deploySecrets
            : { ...deploySecrets, initCommand };
      }
    }

    // The server's data reads through the fence, so it is checked once the
    // schema passes.
    const schema = await checkSchema(context);
    if (schema) {
      details.schema = schema;
    } else {
      const releaseCatalogs = await checkServer(context);
      if (releaseCatalogs) details.releaseCatalogs = releaseCatalogs;
    }

    // Named once the schema is known: an upgrade migrates the database.
    if (
      details.infrastructure &&
      (details.infrastructure.error !== undefined ||
        details.infrastructure.needsUpdate === true ||
        details.infrastructure.upgradeBlocked === true)
    ) {
      details.infrastructure.remediation = createInfrastructureRemediation({
        upgradeBlocked: details.infrastructure.upgradeBlocked,
        requiredVersion: details.infrastructure.requiredVersion,
        managed: await context.managed(),
        scaffold: await context.scaffoldUpgrade(),
        schemaBlockers: [
          ...new Set(
            (schema?.issues ?? [])
              .filter(({ code }) => code !== "SCHEMA_MIGRATION_PENDING")
              .map(({ code }) => code),
          ),
        ],
      });
    }

    // Add version mismatches if any
    if (versionMismatches.length > 0) {
      details.versionMismatches = versionMismatches;
    }

    // Check if there are any issues
    const hasInfrastructureIssue =
      details.infrastructure?.error !== undefined ||
      details.infrastructure?.needsUpdate === true ||
      details.infrastructure?.upgradeBlocked === true;
    const hasNativeIssue =
      details.native?.issues.some((issue) => issue.type === "error") === true;
    const hasServerDataIssue = [
      ...(details.schema?.issues ?? []),
      ...(details.releaseCatalogs?.issues ?? []),
    ].some((issue) => issue.type === "error");
    const hasIssues =
      versionMismatches.length > 0 ||
      hasInfrastructureIssue ||
      hasNativeIssue ||
      details.signing?.type === "error" ||
      missingRequiredSecrets(details.secrets).length > 0 ||
      hasServerDataIssue;
    // Future: || configurationIssues.length > 0 || etc.

    if (hasIssues) {
      return {
        success: false,
        details,
      };
    }

    if (details.infrastructure) {
      return {
        success: true,
        details,
      };
    }

    if (
      details.native ||
      details.schema ||
      details.releaseCatalogs ||
      details.signing ||
      details.secrets ||
      details.deploySecrets ||
      details.googlePlay ||
      details.infrastructureUnchecked
    ) {
      return {
        success: true,
        details,
      };
    }

    // Everything is healthy
    return true;
  } catch (error) {
    return {
      success: false,
      error: (error as Error).message,
    };
  }
}

const normalizeDoctorResult = (result: true | DoctorResult): DoctorResult => {
  if (result === true) {
    return { success: true };
  }

  return result;
};

/**
 * Performs health check on Hot Updater installation
 * @param options - Doctor check options
 * @returns true if everything is healthy, or DoctorResult with details if there are issues
 */
export async function doctor(
  options: DoctorOptions = {},
): Promise<true | DoctorResult> {
  // One server and one fingerprint for the whole run, closed once at its end.
  const context = createDoctorContext(options.cwd ?? getCwd());
  try {
    return await checkProject(options, context);
  } finally {
    await context.dispose();
  }
}

const promptServerBaseUrl = async () => {
  if (nonInteractiveReason() !== undefined || !process.stdout.isTTY) {
    return undefined;
  }

  const serverBaseUrl = await p.text({
    message: "Server base URL for infrastructure check (Enter to skip)",
    placeholder: "https://updates.example.com",
    validate(value) {
      const trimmed = value?.trim() ?? "";
      if (!trimmed) return;

      try {
        new URL(trimmed);
      } catch {
        return "Enter a valid URL";
      }

      return;
    },
  });

  if (p.isCancel(serverBaseUrl)) {
    p.cancel("Doctor check cancelled");
    process.exit(0);
  }

  const trimmed = serverBaseUrl.trim();
  return trimmed ? trimmed : undefined;
};

/**
 * Each issue, its resolution, and the commands it names that the resolution
 * doesn't already spell out, which `--json` prints as they are, as one entry.
 */
const reportIssues = (
  log: Pick<typeof p.log, "error" | "warn">,
  issues: readonly {
    readonly type: "error" | "warning";
    readonly code?: string;
    readonly names?: readonly string[];
    readonly message: string;
    readonly resolution: string;
    readonly commands?: readonly string[];
  }[],
) => {
  for (const issue of issues) {
    const report = issue.type === "error" ? log.error : log.warn;
    if (issue.code === "SECRETS_MISSING_UNUSED") {
      report(
        ui.prose(unusedSecretsText({ ...issue, names: issue.names ?? [] })),
      );
      continue;
    }
    const resolution = humanText(issue.resolution);
    report(
      [
        ui.prose(humanText(issue.message)),
        ui.prose(resolution),
        ...(issue.commands ?? [])
          .filter((command) => !resolution.includes(command))
          .map((command) => ui.command(command)),
      ].join("\n"),
    );
  }
};

/** `1 error`, `2 warnings`. */
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** A failing run's closing line: `Doctor found 1 error, 2 warnings.` */
const found = ({ errors, warnings }: { errors: number; warnings: number }) =>
  `Doctor found ${[
    count(errors, "error"),
    ...(warnings > 0 ? [count(warnings, "warning")] : []),
  ].join(", ")}.`;

/**
 * `p.log` that counts the errors and warnings it prints, so the run's
 * closing line says how many there are.
 */
const countingLog = () => {
  const counts = { errors: 0, warnings: 0 };
  return {
    counts,
    error: (message: string) => {
      counts.errors += 1;
      p.log.error(message);
    },
    warn: (message: string) => {
      counts.warnings += 1;
      p.log.warn(message);
    },
  };
};

export const handleDoctor = async ({
  serverBaseUrl,
  json = false,
  ...verificationOptions
}: HandleDoctorOptions = {}) => {
  if (json) {
    const result = normalizeDoctorResult(
      await doctor({
        serverBaseUrl,
        ...verificationOptions,
      }),
    );
    console.log(JSON.stringify(result, null, 2));
    if (!result.success) {
      process.exit(1);
    }
    return;
  }

  p.intro("Hot Updater doctor");

  // A server an agent scaffold records is checked without asking.
  const resolvedServerBaseUrl =
    hasVerificationOptions(verificationOptions) ||
    serverBaseUrl !== undefined ||
    recordedBaseUrls(await findScaffoldDeployments(getCwd())).length === 1
      ? serverBaseUrl
      : await promptServerBaseUrl();
  const result = await doctor({
    serverBaseUrl: resolvedServerBaseUrl,
    ...verificationOptions,
  });

  if (result === true) {
    p.log.success("All checks passed.");
    p.outro("Healthy.");
    return;
  }

  // Handle errors
  if (result.error) {
    p.log.error(result.error);
    p.outro("Doctor check failed.");
    // Match the --json path and the issue path below, which both exit non-zero.
    process.exit(1);
  }

  // Handle issues with details
  const { details } = result;
  const shouldExitWithFailure = !result.success;
  // From here on, each ■ and ▲ is counted for the closing line.
  const log = countingLog();

  if (details?.verification) {
    const { scope, checks, notChecked } = details.verification;
    p.log.step(ui.block("Verification", [ui.kv("Scope", scope)]));
    for (const check of checks) {
      const message = [
        ui.prose(`${check.status} ${check.code} ${check.message}`),
        check.paths?.length
          ? check.paths.map((file) => ui.path(ui.fitPath(file))).join("\n")
          : "",
        check.resolution ? ui.prose(check.resolution) : "",
      ]
        .filter(Boolean)
        .join("\n");
      if (check.status === "pass") p.log.success(message);
      else log.error(message);
    }
    p.log.info(ui.prose(`Not checked: ${notChecked.join(", ")}`));
    if (!result.success) {
      p.outro(found(log.counts));
      process.exit(1);
    }
    p.outro(`${scope} checks passed.`);
    return;
  }

  if (details?.hotUpdaterVersion) {
    p.log.step(
      ui.block("Version", [
        ui.kv("CLI", ui.version(details.hotUpdaterVersion)),
      ]),
    );
  }

  if (details?.infrastructureUnchecked) {
    const [command] = details.infrastructureUnchecked.commands;
    // --json keeps the message and resolution; the command says the rest.
    log.warn(
      [
        "Server version not checked.",
        command ? ui.withCommand("To check it:", command) : "",
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }

  if (details?.infrastructure) {
    const infrastructure = details.infrastructure;
    p.log.step(
      ui.block("Infrastructure", [
        ui.kv("Endpoint", ui.path(infrastructure.versionEndpoint)),
        infrastructure.recordedIn &&
          ui.kv("Recorded in", ui.path(ui.fitPath(infrastructure.recordedIn))),
        infrastructure.serverVersion &&
          ui.kv("Server", ui.version(infrastructure.serverVersion)),
        infrastructure.serverVersion &&
          ui.kv("Required", ui.version(infrastructure.requiredVersion)),
        infrastructure.infrastructureGeneration !== undefined &&
          ui.kv("Generation", String(infrastructure.infrastructureGeneration)),
      ]),
    );

    const reason = infrastructure.updateReason
      ? `\n${ui.prose(infrastructure.updateReason)}`
      : "";
    if (infrastructure.upgradeBlocked) {
      log.error(
        `In-place v0 to v1 infrastructure upgrade is not supported.${reason}`,
      );
    } else if (infrastructure.needsUpdate) {
      log.error(
        `Infrastructure update required: ${infrastructure.requiredVersion}+${reason}`,
      );
    } else if (infrastructure.error) {
      log.error(
        ui.prose(`Infrastructure check failed: ${infrastructure.error}`),
      );
    } else {
      p.log.success("Infrastructure is up to date.");
    }

    if (infrastructure.catalogMode) {
      p.log.info(ui.prose(`Release catalog: ${infrastructure.catalogMode}.`));
    }

    // The schema check below names the same commands when the upgrade is
    // the migration it reports: they are printed once, there.
    const schemaCommands = new Set(
      details.schema?.issues.flatMap(({ commands }) => commands ?? []) ?? [],
    );
    const repeated =
      infrastructure.remediation !== undefined &&
      infrastructure.remediation.commands.length > 0 &&
      infrastructure.remediation.commands.every((command) =>
        schemaCommands.has(command),
      );
    if (infrastructure.remediation && !repeated) {
      p.log.info(
        [
          ui.prose(humanText(infrastructure.remediation.reason)),
          ...infrastructure.remediation.commands.map((command) =>
            ui.command(command),
          ),
        ].join("\n"),
      );
    }
  }

  if (details?.native) {
    const native = details.native;
    const platformRows = (
      label: string,
      platform: NativeStatus["ios"] | NativeStatus["android"],
    ): MaybeRow[] =>
      platform?.detected
        ? [
            ui.kv(
              label,
              platform.bundleProviderConfigured === undefined
                ? "unchecked"
                : ui.status(platform.bundleProviderConfigured),
            ),
            platform.appVersion &&
              ui.kv(`${label} app version`, ui.version(platform.appVersion)),
            platform.channel &&
              ui.kv(`${label} channel`, ui.channel(platform.channel)),
          ]
        : [];
    p.log.step(
      ui.block("Native", [
        native.runtime === "nitro-ui" && ui.kv("Runtime", "Nitro UI"),
        ui.kv("Strategy", native.updateStrategy),
        ...platformRows("iOS", native.ios),
        ...platformRows("Android", native.android),
      ]),
    );

    // A signing key this machine lacks is the Secrets rows' error, with
    // the command that imports it: here it only explains the unchecked keys.
    const signingKeyMissing = missingRequiredSecrets(details.secrets).some(
      ({ fields }) => fields.some((field) => field.startsWith("signing")),
    );
    // Each platform's --json issue says the same thing to do: said once.
    const orphans = native.issues.filter(
      ({ code }) => code === "ORPHAN_PUBLIC_KEY",
    );
    const [orphan] = orphans;
    if (orphan) {
      log.warn(
        [
          `Signing is off, but ${orphans.map(({ platform }) => platform).join(" and ")} keep a public key: OTAs get rejected.`,
          ui.prose(humanText(orphan.resolution)),
        ].join("\n"),
      );
    }
    for (const issue of native.issues) {
      if (issue.code === "ORPHAN_PUBLIC_KEY") continue;
      if (
        issue.code === "SIGNING_PUBLIC_KEY_UNAVAILABLE" &&
        signingKeyMissing
      ) {
        log.warn("Native public keys not checked without the signing key.");
        continue;
      }
      const message = ui.prose(
        `${issue.platform}: ${humanText(issue.message)}`,
      );
      const report = issue.type === "error" ? log.error : log.warn;
      if (issue.changes) {
        report(message);
        showFingerprintChanges(
          issue.changes,
          issue.platform === "ios" ? "iOS" : "Android",
        );
        p.log.info(ui.prose(humanText(issue.resolution)));
      } else {
        report(`${message}\n${ui.prose(humanText(issue.resolution))}`);
      }
    }
  }

  if (details?.signing) {
    const { type, message, next, command } = details.signing;
    (type === "error" ? log.error : log.warn)(
      `${message}\n${ui.withCommand(next, command)}`,
    );
  }

  if (details?.secrets || details?.deploySecrets) {
    const { secrets, deploySecrets } = details;
    const adapter =
      secrets?.adapter ?? deploySecrets?.adapter ?? LOCAL_SECRETS_NAME;
    // The build credentials' `secret()`s, then the adapters', each with
    // where a command finds it.
    const rows = [
      ...(secrets?.references ?? []),
      ...(deploySecrets?.names ?? []),
    ];
    // The rows say where each name is; what is wrong, and what to do,
    // follows them as an error or a warning of its own, counted once.
    if (rows.length > 0) {
      p.log.step(
        ui.block("Secrets", [
          ui.kv("Adapter", adapter),
          ...rows.map((row) =>
            ui.kv(
              row.name,
              row.source === "environment"
                ? row.inAdapter === false
                  ? ui.warning("set by the environment, none in the adapter")
                  : "set by the environment"
                : row.source === "adapter"
                  ? "refused" in row && row.refused !== undefined
                    ? ui.warning("in the adapter, doesn't open")
                    : "in the adapter"
                  : row.source === "missing"
                    ? !("required" in row)
                      ? ui.warning("missing")
                      : row.required
                        ? ui.danger("missing")
                        : ui.warning("missing, unused")
                    : "not checked",
            ),
          ),
        ]),
      );
    }
    for (const { message } of missingRequiredSecrets(secrets)) {
      if (message !== undefined) log.error(message);
    }
    // A missing name nothing reads yet, or one the next deploy reads.
    reportIssues(log, [
      ...(secrets?.issues ?? []),
      ...(deploySecrets?.issues ?? []),
    ]);
    for (const { name, refused } of secrets?.references ?? []) {
      if (refused === undefined) continue;
      log.warn(
        [
          `${name}: ${refused}`,
          ui.withCommand(
            "Store it again:",
            credentialPutCommand("android-keystore", name),
          ),
        ].join("\n"),
      );
    }
    // One block for the adapter, with each distinct reason its reads failed.
    const failures = distinctSecretFailures([
      {
        ...(secrets?.error === undefined ? {} : { error: secrets.error }),
        names: secrets?.references.map(({ name }) => name) ?? [],
      },
      {
        ...(deploySecrets?.error === undefined
          ? {}
          : { error: deploySecrets.error }),
        names: deploySecrets?.names.map(({ name }) => name) ?? [],
      },
    ]);
    if (failures.length > 0) {
      const unchecked = uncheckedSecretNames(rows);
      log.warn(
        ui.prose(
          [
            `Couldn't read the ${adapter} secrets adapter${unchecked.length > 0 ? ` for ${listNames(unchecked)}` : ""}.`,
            ...failures,
          ].join("\n"),
        ),
      );
    }
    const processEnvReads = deploySecrets?.processEnvReads ?? [];
    if (processEnvReads.length > 0) {
      const them = processEnvReads.length === 1 ? "it" : "them";
      log.warn(
        [
          ui.prose(
            `hot-updater.config.ts reads ${processEnvReads.join(", ")} with process.env, so ${adapter} never supplies ${them}.`,
          ),
          ...deploySecretsAdvice(them, deploySecrets?.initCommand),
        ].join("\n"),
      );
    }
  }

  if (details?.googlePlay) {
    // A package whose only ✗ is the upload keystore the Secrets error
    // names isn't counted again.
    const { warned, text } = formatGooglePlayStatus(details.googlePlay);
    (warned ? log.warn : p.log.step)(text);
  }

  if (details?.schema) {
    p.log.step(
      ui.block(
        "Schema",
        details.schema.settings.map(({ key, expected, found }) => [
          key,
          `${found === null ? "missing" : ui.version(found)} → ${ui.version(expected)}`,
        ]),
      ),
    );
    reportIssues(log, details.schema.issues);
  }

  if (details?.releaseCatalogs) {
    const { scopes, issues } = details.releaseCatalogs;
    p.log.step(
      ui.block("Release catalogs", [
        ui.kv("Scopes", String(scopes.length)),
        ui.kv(
          "Verified",
          String(scopes.filter(({ state }) => state === "verified").length),
        ),
      ]),
    );
    reportIssues(log, issues);
  }

  if (details?.versionMismatches && details.versionMismatches.length > 0) {
    log.error(
      ui.block(
        "Version mismatches",
        details.versionMismatches.map((mismatch) => [
          mismatch.packageName,
          `${mismatch.currentVersion} (expected ${mismatch.expectedVersion})`,
        ]),
      ),
    );
  }

  if (shouldExitWithFailure) {
    // A failing run closes as a passing one does, with what it found.
    p.outro(found(log.counts));
    process.exit(1);
  }

  const { warnings } = log.counts;
  const unchecked = uncheckedSecretNames([
    ...(details?.secrets?.references ?? []),
    ...(details?.deploySecrets?.names ?? []),
  ]);
  if (unchecked.length > 0) {
    // Nothing verified these names, so this run can't call itself a pass.
    p.log.warn(
      `${count(unchecked.length, "secret")} not checked, ${count(warnings, "warning")}.`,
    );
  } else {
    p.log.success(
      warnings > 0
        ? `All checks passed with ${count(warnings, "warning")}.`
        : "All checks passed.",
    );
  }
  p.outro("Doctor complete.");
};
