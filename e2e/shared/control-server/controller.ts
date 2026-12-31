import { spawn, spawnSync } from "child_process";
import { createHash, generateKeyPairSync, randomUUID } from "crypto";
import fs from "fs";
import fsPromises from "fs/promises";
import os from "os";
import path from "path";
import { setTimeout as sleep } from "timers/promises";
import { fileURLToPath } from "url";
import { brotliCompressSync, crc32, deflateSync } from "zlib";

import type {
  AnyHotUpdaterPlugin,
  ConfiguredDatabase,
  DeployReleasePolicy,
  HotUpdaterCoreApi,
  ReleaseCatalogRow,
  ReleaseRow,
  StorageAdapter,
} from "@hot-updater/plugin-core";
import type { InsightsModel } from "@hot-updater/plugin-insights/server";
import type { RemoteConfigApi } from "@hot-updater/plugin-remote-config/server";
import type { Bundle } from "@hot-updater/protocol";

import { BUILT_IN_MIN_BUNDLE_ID_SUFFIX } from "../built-in-bundle-id.ts";
import {
  ConsoleInsightsQaError,
  readObservedInsightsEvent,
  verifyConsoleInsights,
  type ObservedInsightsEvent,
} from "../console-insights-qa.ts";
import { createConsoleInsightsHttpClient } from "../insights-http-client.ts";
import { createConsoleInsightsProviderClient } from "../insights-provider-client.ts";
import {
  PAX_LONG_ASSET_ANDROID_MANIFEST_PATH,
  PAX_LONG_ASSET_MANIFEST_PATH,
  PAX_LONG_ASSET_RELATIVE_PATH,
  PAX_LONG_ASSET_REQUIRE_PATH,
} from "../pax-long-path-fixture.ts";
import { importPublished, publishedBin } from "../published.ts";
import { runtimeLaunchArguments } from "../scripts/runtime-launch-arguments.ts";
import { e2eTargetFixture } from "../target-fixtures.ts";
import {
  currentE2eTarget,
  nativeAppPath,
  otherNativeAppPath,
} from "../targets.ts";
import {
  readUntilComplete,
  readWithRetries,
  waitSync,
} from "./android-file-read.ts";
import { startAndroidLauncher } from "./android-launcher.ts";
import {
  advanceAndroidRestartWait,
  hasNativeRestartEvidenceAfterMarker,
  isAndroidRecoveryProcessReady,
} from "./android-restart-wait.ts";
import {
  advanceAppExitWait,
  describeAppExitWaitFailure,
  hasPostContentCrashAfterMarker,
  initialAppExitWaitState,
  isAppExitProved,
  POST_CONTENT_CRASH_LOG_PREFIX,
} from "./app-exit-wait.ts";
import {
  createArchiveInterruption,
  interruptArchive,
  resumeArchive,
  type ArchiveInterruption,
} from "./archive-interruption.ts";
import {
  BARE_BUILD_INLINE_PATTERN,
  setBareEntryFile,
} from "./bare-build-config.ts";
import { withCheckoutLock } from "./checkout-lock.ts";
import { createControlJobs, type JobExecutionContext } from "./control-jobs.ts";
import {
  createCrashRecoveryArtifactNames,
  getLaunchReportState,
  isCrashMarkerAskingRollback,
  isCrashRecovered,
  waitForCrashRecoveryState,
} from "./crash-recovery-wait.ts";
import type { CrashRecoveryArtifactNames } from "./crash-recovery-wait.ts";
import {
  acquireFairFileLock,
  DEPLOY_LOCK_CAPACITY,
  type FairFileLock,
} from "./fair-file-lock.ts";
import {
  deleteChannelReleases,
  getFixtureResetChannels as resolveFixtureResetChannels,
  resetFixtureReleases,
} from "./fixture-release-reset.ts";
import {
  PROJECT_SIGNING_KEY_VARIABLE,
  refusedForMissingSigningSecret,
  withForeignSigning,
  withSecretSigning,
} from "./foreign-signing.ts";
import { HeadlessTransfer } from "./headless-transfer.ts";
import { installIosNativeBuild } from "./ios-native-build.ts";
import { headersForApp } from "./loopback-connections.ts";
import {
  assertDependenciesInCheckout,
  NATIVE_BUILD_CHANNEL_PREFIX,
  nativeBuildChannel,
  parseNativeBuildImportOutput,
  parseNativeBuildMarkOutput,
  readArtifactMinBundleId,
} from "./native-build-registration.ts";
import { inferPatchAssetPathFromStorageUri } from "./patch-storage-path.ts";
import { resetProviderAfterReady } from "./provider-reset-retry.ts";
import { buildReleaseCatalogUrl } from "./release-catalog-url.ts";
import {
  createRemoteConfigAdminClient,
  type RemoteConfigAdminClient,
} from "./remote-config-admin.ts";
import { createRemoteConfigApiWriter } from "./remote-config-api-writer.ts";
import {
  prepareE2eStartupCheck,
  readE2eScreenStateSnapshot,
  resetE2eScreenState,
} from "./screen-state.ts";
import { isRejectedSimulatedPush } from "./simulated-push.ts";
import { terminateApp } from "./terminate-app.ts";
import {
  shouldProbeUpdateCheckVisibility,
  validateArtifactInfoVisibility,
} from "./update-check-visibility.ts";

// Hot Updater's packages through the entries they publish, as the example
// app installs them.
const {
  createReleaseCatalogScopeKey,
  decodeChannelKey,
  encodeChannelKey,
  getBundlePatch,
  getBundlePatches,
  getRolledOutNumericCohorts,
} = await importPublished<typeof import("@hot-updater/protocol")>(
  "@hot-updater/protocol",
);
const { createUUIDv7After, rowToBundle } = await importPublished<
  typeof import("@hot-updater/plugin-core")
>("@hot-updater/plugin-core");
const { assembleServer, loadConfig } = await importPublished<
  typeof import("@hot-updater/cli-tools")
>("@hot-updater/cli-tools");
const { createInsightsModel, createInsightsProvider } = await importPublished<
  typeof import("@hot-updater/server/plugins")
>("@hot-updater/server/plugins");

type Platform = "ios" | "android";
/**
 * A native Hot Updater instance of the brownfield host: `main` runs the
 * example, `widget` the second React Native runtime a scenario turns on.
 */
export type AppInstance = "main" | "widget";
type BundleProfile =
  | "assetHeavy"
  | "default"
  | "multiAssetReplacement"
  | "otherNativeCompatibilityKey"
  | "sizeAwareLargeDiff";

type JobResult = Record<string, unknown>;

// "slow-start" holds JavaScript before the first render, then renders: a healthy
// bundle that a user can leave before it shows anything.
// "crash-at-load" throws as the entry loads, on every run of the bundle, before
// the bundle creates its HotUpdater module: nothing in the fatal names its
// instance, and a built-in bundle never has the guard.
// "crash-after-content" renders, fails its own JavaScript update check (over
// `fetch` and XMLHttpRequest, the SDK's Android transport), and
// throws a fatal long after its first content, once main's launch monitoring
// (first content + 10 s) has ended: only a native check can reach a fix.
type DeployMode =
  | "crash"
  | "crash-after-content"
  | "crash-at-load"
  | "hang"
  | "reset"
  | "slow-start";

const SLOW_START_HOLD_MS = 30_000;
// Counted from the bundle's module evaluation, which precedes its first
// content, so it leaves the 10 s monitoring window a margin on a slow device.
const POST_CONTENT_CRASH_DELAY_MS = 20_000;
// From the start of the exit wait, which follows the crash launch.
const POST_CONTENT_CRASH_EXIT_WAIT_MS = 60_000;

type DeployedBundleRecord = {
  bundleId: string;
  bundleProfile: BundleProfile;
  /** The SHA-256 of each fixture image the deploy wrote, by its manifest path in a React Native bundle. */
  fixtureImageHashes: Record<string, string>;
  channel: string;
  instance: AppInstance;
  diffBaseBundleId: string | null;
  diffPatchAssetPath: string | null;
  enabled: boolean;
  marker: string;
  mode: DeployMode;
  patchBaseBundleIds: string[];
  releaseId: string;
  rolloutCohortCount: number | null;
  scopeKey: string;
  shouldForceUpdate: boolean;
  targetCohorts: string[] | null;
};

type SessionState = {
  appBaseUrl: string;
  appBackupPath: string | null;
  appId: string;
  appSourceFile: string;
  bootstrapResult: JobResult | null;
  builtInBundleId: string | null;
  configBackupPath: string | null;
  configSourceFile: string;
  deployedBundles: DeployedBundleRecord[];
  envBackupPath: string | null;
  envSourceFile: string;
  exampleDir: string;
  initialMarker: string;
  manifestBackupPath: string | null;
  manifestFile: string;
  multiAssetBackupPaths: Record<string, string | null>;
  observedInsightsEvents: ObservedInsightsEvent[];
  platform: Platform;
  resultsDir: string;
  sizeAwareLargeAssetBackupCaptured: boolean;
  sizeAwareLargeAssetBackupPath: string | null;
  sizeAwareLargeAssetPath: string;
  storePath: string | null;
  widgetAppBackupPath: string | null;
  widgetAppSourceFile: string;
};

type DeployBundleRequest = {
  bundleProfile?: BundleProfile;
  channel: string;
  disabled?: boolean;
  diffBaseBundleId?: string;
  forceUpdate?: boolean;
  /** The instance whose bundle this deploy builds; `main` by default. */
  instance?: AppInstance;
  marker: string;
  message?: string;
  mode: DeployMode;
  patchMaxBaseBundles?: number;
  rollout?: number;
  safeBundleIds: string[];
  /**
   * `foreign`: the deploy signs its bundle with a key generated for it, not
   * the one whose public key the app embeds. `secret`: the deploy reads the
   * project's key as `secret("bundle-signing-key")` from its environment
   * variable, with the key file moved away and an empty localSecrets() store.
   */
  signingKey?: "foreign" | "secret";
  strategy?: "appVersion" | "fingerprint";
  targetAppVersion: string;
  targetCohorts?: string[];
};

type PatchReleaseRequest = {
  releaseId: string;
  enabled?: boolean;
  rolloutCohortCount?: number | null;
  shouldForceUpdate?: boolean;
  targetCohorts?: string[] | null;
};

type LaunchReportAssertion = {
  fromBundleId?: string;
  fromReleaseId?: string;
  instance?: AppInstance;
  optional: boolean;
  status: string;
  toBundleId?: string;
  toReleaseId?: string;
};

type JsonSnapshot = {
  exists: boolean;
  path: string;
  readError: string | null;
  value: Record<string, unknown> | null;
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_DIR = path.resolve(__dirname, "../../..");
// The CLI the example app installs, as `npx hot-updater` runs it there.
const HOT_UPDATER_CLI_PATH = publishedBin("hot-updater");
const COMMAND_STDIO_DRAIN_GRACE_MS = 500;
// Prepared runs can install a standalone example in their own writable checkout.
const targetApp = currentE2eTarget();
// What the shared fixtures ask the target's app about.
const appFixture = e2eTargetFixture(targetApp);
const EXAMPLE_DIR =
  process.env.HOT_UPDATER_E2E_EXAMPLE_DIR ??
  path.join(REPO_DIR, targetApp.appDir);
const E2E_PATCH_SOURCE_FILE = path.join(
  EXAMPLE_DIR,
  "src/e2eApp/patchSurface.ts",
);
// The brownfield widget runtime: its own entry, patch surface, and channel
// (the app's index.widget.js and src/widgetApp).
const E2E_WIDGET_PATCH_SOURCE_FILE = path.join(
  EXAMPLE_DIR,
  "src/widgetApp/patchSurface.ts",
);
const WIDGET_ENTRY_FILE = "index.widget.js";
const WIDGET_CHANNEL = "widget";
// The env file the app's hot-updater.config.ts loads: the caller's, or the app's.
const HOT_UPDATER_ENV_FILE = process.env.HOT_UPDATER_E2E_ENV_TARGET_PATH
  ? path.resolve(REPO_DIR, process.env.HOT_UPDATER_E2E_ENV_TARGET_PATH)
  : path.join(EXAMPLE_DIR, ".env.hotupdater");
const HOT_UPDATER_CONFIG_FILE = path.join(EXAMPLE_DIR, "hot-updater.config.ts");
const SIGNING_PRIVATE_KEY_RELATIVE_PATH = "keys/private-key.pem";
const EMPTY_CRASH_HISTORY = {
  bundles: [],
  maxHistorySize: 10,
};
const CRASH_GUARD_START = "/* E2E_CRASH_GUARD_START */";
const CRASH_GUARD_END = "/* E2E_CRASH_GUARD_END */";
const CRASH_GUARD_PATTERN =
  /\/\* E2E_CRASH_GUARD_START \*\/[\s\S]*?\/\* E2E_CRASH_GUARD_END \*\//;
const DEPLOY_ASSET_GUARD_START = "/* E2E_DEPLOY_ASSET_GUARD_START */";
const DEPLOY_ASSET_GUARD_END = "/* E2E_DEPLOY_ASSET_GUARD_END */";
const DEPLOY_ASSET_GUARD_PATTERN =
  /\/\* E2E_DEPLOY_ASSET_GUARD_START \*\/[\s\S]*?\/\* E2E_DEPLOY_ASSET_GUARD_END \*\//;
const AUTO_PATCH_CONFIG_GUARD_START = "/* E2E_AUTO_PATCH_CONFIG_START */";
const AUTO_PATCH_CONFIG_GUARD_END = "/* E2E_AUTO_PATCH_CONFIG_END */";
const AUTO_PATCH_CONFIG_PATTERN =
  /\/\* E2E_AUTO_PATCH_CONFIG_START \*\/[\s\S]*?\/\* E2E_AUTO_PATCH_CONFIG_END \*\//;
const STANDALONE_REPOSITORY_BASE_URL_PATTERN =
  /(standaloneRepository\(\{\s*baseUrl:\s*)["'][^"']+["']/;
const UPDATE_STRATEGY_CONFIG_PATTERN =
  /updateStrategy:\s*["'](?:appVersion|fingerprint)["']/;
const MARKER_PATTERN =
  /export\s+const\s+E2E_SCENARIO_MARKER\s*(?::\s*string)?\s*=\s*["'][^"']*["'];/;
const BUILT_IN_APP_MARKER = "targeted-qa-detox";
const E2E_APP_VERSION = "1.0";
const E2E_DEFAULT_COHORT = process.env.HOT_UPDATER_E2E_DEFAULT_COHORT || "782";
const E2E_IOS_COHORT_DEFAULTS_KEY = "HotUpdater_CustomCohort";
const E2E_ANDROID_COHORT_PREFS_FILE = "HotUpdaterCohort.xml";
const E2E_ANDROID_COHORT_PREFS_KEY = "custom_cohort";
// Read by the brownfield host's framework and library before React Native
// starts (the app's HotUpdaterExampleBrownfield and brownfieldlib).
const E2E_IOS_NATIVE_CHECK_DEFAULTS_KEY = "HotUpdaterE2ENativeCheck";
const E2E_ANDROID_NATIVE_CHECK_PREFS_FILE = "HotUpdaterE2E.xml";
const E2E_ANDROID_NATIVE_CHECK_PREFS_KEY = "nativeCheck";
// Read by the same host code to show the second instance, `widget`.
const E2E_IOS_WIDGET_DEFAULTS_KEY = "HotUpdaterE2EWidget";
const E2E_ANDROID_WIDGET_PREFS_KEY = "widget";
const NATIVE_CHECK_REPORT_TIMEOUT_MS = 90_000;
const E2E_RUNTIME_CONFIG_URL_ENV_KEY = "HOT_UPDATER_E2E_RUNTIME_CONFIG_URL";
const DEPLOY_MAX_OLD_SPACE_SIZE_ENV_KEY =
  "HOT_UPDATER_E2E_DEPLOY_MAX_OLD_SPACE_SIZE_MB";
const DEPLOY_PROCESS_LOCK_DIR_ENV_KEY = "HOT_UPDATER_E2E_DEPLOY_LOCK_DIR";
const DEFAULT_DEPLOY_MAX_OLD_SPACE_SIZE_MB = 8192;
const NODE_MAX_OLD_SPACE_SIZE_PATTERN = /^--max-old-space-size(?:=|$)/;
const NIL_UUID = "00000000-0000-0000-0000-000000000000";
// The fixture images are named as BMP files, in the target's image format.
const fixtureImagePath = (bmpPath: string) =>
  appFixture.imageFormat === "png"
    ? bmpPath.replace(/\.bmp$/u, ".png")
    : bmpPath;
const SIZE_AWARE_LARGE_ASSET_RELATIVE_PATH = fixtureImagePath(
  "src/test/_fixture-size-aware-large-compressible.bmp",
);
const SIZE_AWARE_LARGE_ASSET_REQUIRE_PATH = fixtureImagePath(
  "../test/_fixture-size-aware-large-compressible.bmp",
);
const SIZE_AWARE_LARGE_BMP_WIDTH = 4096;
const SIZE_AWARE_LARGE_BMP_HEIGHT = 4096;
const SIZE_AWARE_LARGE_BMP_HEADER_SIZE = 54;
const SIZE_AWARE_LARGE_BMP_ROW_SIZE = SIZE_AWARE_LARGE_BMP_WIDTH * 3;
const SIZE_AWARE_LARGE_ASSET_SIZE_BYTES =
  SIZE_AWARE_LARGE_BMP_HEADER_SIZE +
  SIZE_AWARE_LARGE_BMP_ROW_SIZE * SIZE_AWARE_LARGE_BMP_HEIGHT;
const MULTI_ASSET_FIXTURES = [
  {
    androidManifestPath: "raw/src_test__fixturemultiasseta.bmp",
    manifestPath: "assets/src/test/_fixture-multi-asset-a.bmp",
    relativePath: "src/test/_fixture-multi-asset-a.bmp",
    requirePath: "../test/_fixture-multi-asset-a.bmp",
  },
  {
    androidManifestPath: "raw/src_test__fixturemultiassetb.bmp",
    manifestPath: "assets/src/test/_fixture-multi-asset-b.bmp",
    relativePath: "src/test/_fixture-multi-asset-b.bmp",
    requirePath: "../test/_fixture-multi-asset-b.bmp",
  },
  {
    androidManifestPath: "raw/src_test__fixturemultiassetc.bmp",
    manifestPath: "assets/src/test/_fixture-multi-asset-c.bmp",
    relativePath: "src/test/_fixture-multi-asset-c.bmp",
    requirePath: "../test/_fixture-multi-asset-c.bmp",
  },
  {
    androidManifestPath: PAX_LONG_ASSET_ANDROID_MANIFEST_PATH,
    manifestPath: PAX_LONG_ASSET_MANIFEST_PATH,
    relativePath: PAX_LONG_ASSET_RELATIVE_PATH,
    requirePath: PAX_LONG_ASSET_REQUIRE_PATH,
  },
] as const;
// Many small assets, each new per deploy, beside one large asset that stays the
// same. Random pixels keep the archive from compressing them below the files.
const ASSET_HEAVY_RELATIVE_DIR = "src/test/_fixture-asset-heavy";
const ASSET_HEAVY_REQUIRE_DIR = "../test/_fixture-asset-heavy";
const ASSET_HEAVY_SMALL_COUNT = 64;
const ASSET_HEAVY_SMALL_SIZE = 8;
const ASSET_HEAVY_LARGE_SIZE = 256;
const ASSET_HEAVY_FILE_NAMES = [
  "large.bmp",
  ...Array.from(
    { length: ASSET_HEAVY_SMALL_COUNT },
    (_, index) => `small-${String(index).padStart(2, "0")}.bmp`,
  ),
].map(fixtureImagePath);
const MULTI_ASSET_BMP_WIDTH = 64;
const MULTI_ASSET_BMP_HEIGHT = 64;
const MULTI_ASSET_BMP_HEADER_SIZE = 54;
const MULTI_ASSET_BMP_ROW_SIZE = Math.ceil((MULTI_ASSET_BMP_WIDTH * 3) / 4) * 4;
const MULTI_ASSET_BMP_SIZE_BYTES =
  MULTI_ASSET_BMP_HEADER_SIZE +
  MULTI_ASSET_BMP_ROW_SIZE * MULTI_ASSET_BMP_HEIGHT;
const PROVIDER_READY_WAIT_ATTEMPTS = Number(
  process.env.HOT_UPDATER_E2E_PROVIDER_READY_WAIT_ATTEMPTS || 120,
);
const PROVIDER_READY_WAIT_DELAY_MS = Number(
  process.env.HOT_UPDATER_E2E_PROVIDER_READY_WAIT_DELAY_MS || 1000,
);
const PROVIDER_READY_HTTP_TIMEOUT_MS = Number(
  process.env.HOT_UPDATER_E2E_PROVIDER_READY_HTTP_TIMEOUT_MS || 2000,
);
const REMOTE_RESET_READINESS_LIMIT = 100;
const PROVIDER_READY_BUNDLE_LIMITS = [1, REMOTE_RESET_READINESS_LIMIT] as const;
const UPDATE_CHECK_HTTP_TIMEOUT_MS = Number(
  process.env.HOT_UPDATER_E2E_UPDATE_CHECK_HTTP_TIMEOUT_MS || 2000,
);
const UPDATE_CHECK_VISIBILITY_ATTEMPTS = Number(
  process.env.HOT_UPDATER_E2E_UPDATE_CHECK_VISIBILITY_ATTEMPTS || 60,
);
const UPDATE_CHECK_EXCLUSION_ATTEMPTS = Number(
  process.env.HOT_UPDATER_E2E_UPDATE_CHECK_EXCLUSION_ATTEMPTS || 60,
);
const UPDATE_CHECK_PROGRESS_LOG_INTERVAL = 10;
const AUTO_PATCH_METADATA_WAIT_ATTEMPTS = Number(
  process.env.HOT_UPDATER_E2E_AUTO_PATCH_METADATA_WAIT_ATTEMPTS || 120,
);
const AUTO_PATCH_METADATA_WAIT_DELAY_MS = Number(
  process.env.HOT_UPDATER_E2E_AUTO_PATCH_METADATA_WAIT_DELAY_MS || 500,
);
const E2E_POLL_INTERVAL_MS = Number(
  process.env.HOT_UPDATER_E2E_POLL_INTERVAL_MS || 250,
);
const E2E_ANDROID_LAUNCH_SETTLE_MS = Number(
  process.env.HOT_UPDATER_E2E_ANDROID_LAUNCH_SETTLE_MS || 1000,
);
const E2E_ANDROID_FOREGROUND_POLL_MS = Number(
  process.env.HOT_UPDATER_E2E_ANDROID_FOREGROUND_POLL_MS || 500,
);
const E2E_ANDROID_RESTART_WAIT_ATTEMPTS = Number(
  process.env.HOT_UPDATER_E2E_ANDROID_RESTART_WAIT_ATTEMPTS || 120,
);
const E2E_ANDROID_RESTART_STABLE_OBSERVATIONS = 3;
const E2E_ANDROID_ANR_DISMISS_ATTEMPTS = Number(
  process.env.HOT_UPDATER_E2E_ANDROID_ANR_DISMISS_ATTEMPTS || 6,
);
const E2E_IOS_LAUNCH_SETTLE_MS = Number(
  process.env.HOT_UPDATER_E2E_IOS_LAUNCH_SETTLE_MS || 1000,
);
const E2E_METADATA_WAIT_ATTEMPTS_PER_LAUNCH = Number(
  process.env.HOT_UPDATER_E2E_METADATA_WAIT_ATTEMPTS_PER_LAUNCH || 120,
);
const E2E_ANDROID_METADATA_WAIT_ATTEMPTS_PER_LAUNCH = Number(
  process.env.HOT_UPDATER_E2E_ANDROID_METADATA_WAIT_ATTEMPTS_PER_LAUNCH || 40,
);
const E2E_METADATA_WAIT_RELAUNCH_LIMIT = Number(
  process.env.HOT_UPDATER_E2E_METADATA_WAIT_RELAUNCH_LIMIT || 2,
);
// Probes a stopped app is left alone first, so a crash still in progress or a
// restart already under way is not raced.
const E2E_POLLS_PER_PROCESS_PROBE = 4;
const E2E_STOPPED_OBSERVATIONS_BEFORE_RELAUNCH = 3;
const E2E_NAMED_CRASH_RELAUNCH_LIMIT = 3;
const LOG_PREFIX = "[e2e]";

function truncateForLog(value: string, maxLength = 400) {
  if (value.length <= maxLength) {
    return value;
  }

  return `${value.slice(0, maxLength - 3)}...`;
}

function formatLogValue(value: unknown) {
  if (typeof value === "string") {
    return truncateForLog(value);
  }

  try {
    return truncateForLog(JSON.stringify(value));
  } catch {
    return truncateForLog(String(value));
  }
}

function logE2eFixture(event: string, details?: unknown) {
  const suffix = details === undefined ? "" : ` ${formatLogValue(details)}`;
  console.log(`${LOG_PREFIX} ${event}${suffix}`);
}

function shouldLogUpdateCheckProgress(attempt: number, attempts: number) {
  return (
    attempt === 1 ||
    attempt === attempts ||
    attempt % UPDATE_CHECK_PROGRESS_LOG_INTERVAL === 0
  );
}

function writeResultDiagnosticFile(fileName: string, contents: string) {
  const filePath = path.join(fixtureSession.resultsDir, fileName);
  fs.writeFileSync(filePath, contents);
  return filePath;
}

function formatErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function formatErrorCause(error: unknown) {
  if (!(error instanceof Error) || error.cause === undefined) {
    return undefined;
  }

  const cause = error.cause;
  if (cause instanceof Error) {
    return {
      message: cause.message,
      name: cause.name,
      stack: cause.stack,
    };
  }

  return String(cause);
}

const platform = process.env.HOT_UPDATER_E2E_PLATFORM as Platform | undefined;
const appId = process.env.HOT_UPDATER_E2E_APP_ID;
const deviceId = process.env.HOT_UPDATER_E2E_DEVICE_ID;
const resultsDir = process.env.HOT_UPDATER_E2E_RESULTS_DIR;

if (!platform || (platform !== "ios" && platform !== "android")) {
  throw new Error("HOT_UPDATER_E2E_PLATFORM must be ios or android");
}
if (!appId) {
  throw new Error("HOT_UPDATER_E2E_APP_ID is required");
}
if (!deviceId) {
  throw new Error("HOT_UPDATER_E2E_DEVICE_ID is required");
}
if (!resultsDir) {
  throw new Error("HOT_UPDATER_E2E_RESULTS_DIR is required");
}

const fixtureSession: SessionState = {
  appBaseUrl:
    process.env.HOT_UPDATER_E2E_APP_BASE_URL ??
    "http://localhost:3007/hot-updater",
  appBackupPath: null,
  appId,
  appSourceFile: E2E_PATCH_SOURCE_FILE,
  bootstrapResult: null,
  builtInBundleId: null,
  configBackupPath: null,
  configSourceFile: HOT_UPDATER_CONFIG_FILE,
  deployedBundles: [],
  envBackupPath: null,
  envSourceFile: HOT_UPDATER_ENV_FILE,
  exampleDir: EXAMPLE_DIR,
  initialMarker: BUILT_IN_APP_MARKER,
  manifestBackupPath: null,
  manifestFile: path.join(EXAMPLE_DIR, "package.json"),
  multiAssetBackupPaths: {},
  observedInsightsEvents: [],
  platform,
  resultsDir,
  sizeAwareLargeAssetBackupCaptured: false,
  sizeAwareLargeAssetBackupPath: null,
  sizeAwareLargeAssetPath: path.join(
    EXAMPLE_DIR,
    SIZE_AWARE_LARGE_ASSET_RELATIVE_PATH,
  ),
  storePath: null,
  widgetAppBackupPath: null,
  widgetAppSourceFile: E2E_WIDGET_PATCH_SOURCE_FILE,
};

const channelNamespace =
  process.env.HOT_UPDATER_E2E_CHANNEL_NAMESPACE?.trim() || null;

function getFixtureChannel(channel: string) {
  // A native build's channel is its binary's own across jobs.
  return channelNamespace && !channel.startsWith(NATIVE_BUILD_CHANNEL_PREFIX)
    ? `${channelNamespace}-${channel}`
    : channel;
}

function getFixtureResetChannels() {
  return resolveFixtureResetChannels(channelNamespace);
}

const jobs = createControlJobs({
  onError: (jobId, error, cancelled) => {
    logE2eFixture(cancelled ? "control job cancelled" : "control job failed", {
      cause: formatErrorCause(error),
      error: error instanceof Error ? error.message : String(error),
      jobId,
      stack: error instanceof Error ? error.stack : undefined,
    });
  },
});
type RemoteAssetKind = "archive" | "file" | "manifest" | "patch";
type RemoteAssetProxyTarget = {
  readonly assetPath?: string;
  /** How the file is stored, as the update response names it, such as `br`. */
  readonly compression?: string;
  readonly kind: RemoteAssetKind;
  /** When the proxy handed the app this link, as storage signs one. */
  readonly mintedAt: number;
  readonly url: string;
};
const remoteAssetProxyTargets = new Map<string, RemoteAssetProxyTarget>();
type CapturedProxyResponse = {
  readonly body: string;
  readonly headers: readonly [string, string][];
  readonly status: number;
  readonly statusText: string;
};
type CapturedArtifactSelection = {
  readonly archiveUrl: string | null;
  /**
   * The URLs the device got per file: in artifact protocol v2, the patch from
   * the artifact response, and each file it asked the files route for.
   */
  readonly assets: ReadonlyArray<{
    fileUrl: string | null;
    patchUrl: string | null;
    path: string;
  }>;
  /** Artifact protocol v2 files requests for this target. */
  readonly filesRequests: number;
  readonly artifactProtocolVersion: number | null;
  readonly assetCount: number;
  readonly assetFileCount: number;
  readonly assetPatchCount: number;
  readonly assetsPresent: boolean;
  readonly currentBundleId: string;
  readonly manifestFileHashPresent: boolean;
  readonly manifestUrlPresent: boolean;
  readonly targetBundleId: string;
};
type ArchiveFailureMode = "corrupt" | "interrupt" | "not-found";
const proxyRequestCounts = {
  artifact: 0,
  catalog: 0,
  files: 0,
  other: 0,
};
const capturedArtifactSelections: CapturedArtifactSelection[] = [];
const remoteAssetTransfers = new Map<
  string,
  { requests: number; bytes: number }
>();
let artifactFailuresRemaining = 0;
/**
 * Serve the platform bundle as bytes that don't match its manifest hash, on
 * every request, as storage that holds a bad copy of the file would.
 */
let corruptPlatformBundle = false;
let archiveAvailable = true;
let archiveFailureMode: ArchiveFailureMode | null = null;
let archiveFailuresRemaining = 0;
// Interrupted archives by proxy path, kept to answer their resumed requests.
const archiveInterruptions = new Map<string, ArchiveInterruption>();
type PrefetchedResponse = {
  readonly body: Uint8Array;
  readonly headers: readonly [string, string][];
  readonly status: number;
  readonly statusText: string;
};
// Upstream responses fetched before the app asks for them, by upstream URL,
// so the proxy answers those requests at once whatever the backend's latency.
const prefetchedResponses = new Map<string, PrefetchedResponse>();
let prefetchedResponsesServed = 0;
const proxyPathCounts = new Map<string, number>();
const capturedCatalogResponses = new Map<
  string,
  Map<number, CapturedProxyResponse>
>();
let catalogProxyMode: "freeze" | "live" | "replay" = "live";
let updateServerUnreachable = false;
let replayCatalogGeneration: number | null = null;
let catalogResponseDelayMs = 0;
let artifactResponseDelayMs = 0;
let manifestResponseDelayMs = 0;
/**
 * How long a link the proxy hands the app stays valid, as a presigned storage
 * URL does: a request that arrives later is answered 403 `ExpiredRequest`.
 * Null keeps every link valid.
 */
let remoteLinkLifetimeMs: number | null = null;
type ExpiredLinkRequest = {
  readonly ageMs: number;
  readonly assetPath: string | null;
  readonly kind: RemoteAssetKind;
};
const expiredLinkRequests: ExpiredLinkRequest[] = [];
let linkLifetimeSetAt = 0;
const LINK_MINT_WAIT_MS = 30_000;
// A hold keeps artifact responses back until a scenario releases it, so it
// can order a download after a launch; the limit keeps a forgotten hold from
// hanging the run.
const ARTIFACT_HOLD_LIMIT_MS = 120_000;
let artifactHold: { promise: Promise<void>; release: () => void } | null = null;

function setArtifactHold(held: boolean) {
  if (held) {
    if (artifactHold) return;
    let release = () => {};
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    const hold = { promise, release };
    artifactHold = hold;
    // A hold a failed scenario never released ends for every request, so the
    // proxy answers at once again and a later hold can start.
    setTimeout(() => {
      if (artifactHold === hold) setArtifactHold(false);
    }, ARTIFACT_HOLD_LIMIT_MS).unref();
    return;
  }
  artifactHold?.release();
  artifactHold = null;
}

async function waitForArtifactRelease() {
  await artifactHold?.promise;
}
let bootstrapJobId: string | null = null;
let androidLaunchLogMarker: string | null = null;

/**
 * The iOS launch's post-content crash line, read from launch time: the
 * simulator keeps a JavaScript log line only for a stream that reads it, and
 * a slow run can reach the delayed fatal before the exit wait starts.
 */
type IosLaunchLogStream = {
  readonly process: ReturnType<typeof spawn>;
  output: string;
  error: Error | undefined;
};
let iosLaunchLogStream: IosLaunchLogStream | null = null;

function startIosLaunchLogStream(): IosLaunchLogStream {
  const child = spawn(
    "xcrun",
    [
      "simctl",
      "spawn",
      deviceId as string,
      "log",
      "stream",
      "--level",
      "debug",
      "--style",
      "compact",
      "--predicate",
      `eventMessage CONTAINS "${POST_CONTENT_CRASH_LOG_PREFIX}"`,
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  const stream: IosLaunchLogStream = {
    process: child,
    output: "",
    error: undefined,
  };
  child.on("error", (error) => {
    stream.error = error;
  });
  child.stdout?.on("data", (chunk) => {
    stream.output += chunk.toString();
  });
  child.stderr?.on("data", (chunk) => {
    stream.output += chunk.toString();
  });
  return stream;
}

function stopIosLaunchLogStream() {
  iosLaunchLogStream?.process.kill();
  iosLaunchLogStream = null;
}

process.once("exit", stopIosLaunchLogStream);

function throwIfAborted(signal?: AbortSignal) {
  signal?.throwIfAborted();
}

async function abortableSleep(durationMs: number, signal?: AbortSignal) {
  await sleep(durationMs, undefined, signal ? { signal } : undefined);
}

function fetchSignal(timeoutMs: number, signal?: AbortSignal) {
  return signal
    ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
    : AbortSignal.timeout(timeoutMs);
}

function captureCommand(
  command: string,
  args: string[],
  options: {
    allowFailure?: boolean;
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    maxBuffer?: number;
  } = {},
) {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    encoding: "utf8",
    maxBuffer: options.maxBuffer,
    stdio: ["ignore", "pipe", "pipe"],
  });

  if (result.error) {
    throw result.error;
  }

  if (result.status !== 0 && !options.allowFailure) {
    const message = `${command} ${args.join(" ")} failed with code ${result.status}\n${result.stderr}`;
    const apiKey = process.env.NITRO_QA_CLIENT_KEY;
    throw new Error(
      apiKey ? message.replaceAll(apiKey, "[redacted]") : message,
    );
  }

  return result.stdout.trim();
}

async function runLoggedCommand(
  command: string,
  args: string[],
  options: {
    allowFailure?: boolean;
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    logPath: string;
    signal?: AbortSignal;
    onInterrupted?: () => void;
  },
) {
  throwIfAborted(options.signal);
  await fsPromises.mkdir(path.dirname(options.logPath), { recursive: true });

  const output: Buffer[] = [];
  const logStream = fs.createWriteStream(options.logPath, { flags: "w" });
  const child = spawn(command, args, {
    cwd: options.cwd,
    detached: true,
    env: { ...process.env, ...options.env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let childExited = false;
  let killTimer: NodeJS.Timeout | null = null;
  const killChildGroup = () => {
    if (childExited || child.pid === undefined) {
      return;
    }

    options.onInterrupted?.();
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      try {
        child.kill("SIGTERM");
      } catch {
        return;
      }
    }
    killTimer = setTimeout(() => {
      if (childExited || child.pid === undefined) {
        return;
      }
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        try {
          child.kill("SIGKILL");
        } catch {
          return;
        }
      }
    }, 5000);
    killTimer.unref();
  };
  process.once("exit", killChildGroup);
  options.signal?.addEventListener("abort", killChildGroup, { once: true });
  if (options.signal?.aborted) {
    killChildGroup();
  }

  child.stdout.on("data", (chunk: Buffer) => {
    output.push(chunk);
    logStream.write(chunk);
  });
  child.stderr.on("data", (chunk: Buffer) => {
    output.push(chunk);
    logStream.write(chunk);
  });

  const exitResult = await new Promise<{
    code: number | null;
    signal: NodeJS.Signals | null;
  }>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      childExited = true;
      process.removeListener("exit", killChildGroup);
      options.signal?.removeEventListener("abort", killChildGroup);
      if (killTimer) {
        clearTimeout(killTimer);
      }
      resolve({ code, signal });
    });
  });

  await new Promise((resolve) =>
    setTimeout(resolve, COMMAND_STDIO_DRAIN_GRACE_MS),
  );
  logStream.end();
  throwIfAborted(options.signal);

  if ((exitResult.code !== 0 || exitResult.signal) && !options.allowFailure) {
    throw new Error(
      `${command} ${args.join(" ")} failed with ${
        exitResult.signal ?? `code ${exitResult.code}`
      }. See ${options.logPath}`,
    );
  }

  return Buffer.concat(output).toString("utf8");
}

const RELEASE_BUNDLE_ENV = {
  NODE_ENV: "production",
  BABEL_ENV: "production",
} satisfies NodeJS.ProcessEnv;

function stripAnsi(value: string) {
  return value.replace(
    new RegExp(`${String.fromCharCode(27)}\\[[0-?]*[ -/]*[@-~]`, "g"),
    "",
  );
}

/**
 * The release ID deploy's outro prints in its `ID  <uuid>` row. The harness
 * deploys one platform at a time with the workspace CLI, so no `iOS ID` or
 * `Android ID` row, or a released CLI's `ID:`, is ever read here.
 */
/**
 * The label `hot-updater deploy` printed for its release, such as `v12`: what
 * the server assigned, which the app must then show. Null when it printed none.
 */
function extractDeployReleaseLabel(output: string) {
  const match = stripAnsi(output).match(/^[ \t│]*Label[ \t]+(v\d+)[ \t]*$/im);
  return match?.[1] ?? null;
}

function extractDeployReleaseId(output: string) {
  const plainOutput = stripAnsi(output);
  const match = plainOutput.match(
    /^[ \t│]*ID[ \t]+([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})[ \t]*$/im,
  );

  return match?.[1] ?? null;
}

function deployProcessLockRoot() {
  const lockDir = process.env[DEPLOY_PROCESS_LOCK_DIR_ENV_KEY];
  if (lockDir) {
    return path.resolve(REPO_DIR, lockDir);
  }

  const worktreeHash = createHash("sha256")
    .update(REPO_DIR)
    .digest("hex")
    .slice(0, 16);
  return path.join(os.tmpdir(), "hot-updater-e2e-deploy-lock", worktreeHash);
}

/**
 * The lock of this checkout's deploy inputs (config, patch surfaces, fixture
 * assets), beside the shards' shared deploy lock: each shard deploys from a
 * checkout of its own, so only work in this checkout ever waits for it.
 */
function checkoutInputsLockRoot() {
  const checkoutHash = createHash("sha256")
    .update(REPO_DIR)
    .digest("hex")
    .slice(0, 16);
  return path.join(
    os.tmpdir(),
    "hot-updater-e2e-checkout-inputs-lock",
    checkoutHash,
  );
}

/**
 * Runs `task` alone on this checkout's deploy inputs: a deploy's writes and
 * the build that reads them, or bootstrap's and cleanup's resets. One
 * controller owns a checkout, so only its own jobs ever wait here.
 */
async function withCheckoutInputsLock<T>(
  purpose: string,
  signal: AbortSignal | undefined,
  task: (lock: FairFileLock) => Promise<T>,
): Promise<T> {
  return withCheckoutLock(
    {
      lockRoot: checkoutInputsLockRoot(),
      onAbandoned: ({ ageMs, lockPath, owner, reason }) => {
        logE2eFixture(
          reason === "owner-exited"
            ? "checkout inputs lock owner exited; removing"
            : "checkout inputs lock stale; removing",
          { ageMs, lockPath, owner },
        );
      },
      onWait: ({ owner, position }) => {
        logE2eFixture("checkout inputs lock waiting", {
          lockPath: checkoutInputsLockRoot(),
          owner,
          platform: fixtureSession.platform,
          position,
          purpose,
        });
      },
      ownerLabel: fixtureSession.platform,
      signal,
    },
    async (lock) => {
      logE2eFixture("checkout inputs lock acquired", {
        lockPath: lock.lockPath,
        platform: fixtureSession.platform,
        purpose,
      });
      return task(lock);
    },
  );
}

/**
 * The shards' shared deploy lock, a resource limit: at most
 * DEPLOY_LOCK_CAPACITY CLI builds at once across every shard of a run. It
 * guards no files, and bootstrap and cleanup never wait for it.
 */
async function withDeployProcessLock<T>(
  signal: AbortSignal | undefined,
  task: () => Promise<T>,
): Promise<T> {
  const deployProcessLock = await acquireFairFileLock({
    capacity: DEPLOY_LOCK_CAPACITY,
    lockRoot: deployProcessLockRoot(),
    onAbandoned: ({ ageMs, lockPath, owner, reason }) => {
      logE2eFixture(
        reason === "owner-exited"
          ? "deploy process lock owner exited; removing"
          : "deploy process lock stale; removing",
        { ageMs, lockPath, owner },
      );
    },
    onWait: ({ owner, position }) => {
      logE2eFixture("deploy process lock waiting", {
        lockPath: deployProcessLockRoot(),
        owner,
        platform: fixtureSession.platform,
        position,
      });
    },
    ownerLabel: fixtureSession.platform,
    signal,
  });
  logE2eFixture("deploy process lock acquired", {
    lockPath: deployProcessLock.lockPath,
    platform: fixtureSession.platform,
  });
  try {
    return await task();
  } finally {
    await deployProcessLock.release();
  }
}

async function exportNativePublicKeyFromSigningKey() {
  const privateKeyPath = path.join(
    fixtureSession.exampleDir,
    SIGNING_PRIVATE_KEY_RELATIVE_PATH,
  );

  if (!fs.existsSync(privateKeyPath)) {
    logE2eFixture("native public key export skipped", {
      privateKeyPath: path.relative(REPO_DIR, privateKeyPath),
      reason: "private key file missing",
    });
    return;
  }

  await runLoggedCommand(
    "node",
    [HOT_UPDATER_CLI_PATH, "keys", "export-public", "--yes"],
    {
      cwd: fixtureSession.exampleDir,
      env: RELEASE_BUNDLE_ENV,
      logPath: path.join(fixtureSession.resultsDir, "keys-export-public.log"),
    },
  );

  logE2eFixture("native public key exported", {
    privateKeyPath: path.relative(REPO_DIR, privateKeyPath),
  });
}

async function backupFile(filePath: string) {
  if (!fs.existsSync(filePath)) {
    return null;
  }

  const backupDir = await fsPromises.mkdtemp(path.join(os.tmpdir(), "hu-e2e-"));
  const backupPath = path.join(backupDir, path.basename(filePath));
  await fsPromises.copyFile(filePath, backupPath);
  return backupPath;
}

async function restoreFile(sourcePath: string | null, targetPath: string) {
  if (!sourcePath) {
    await fsPromises.rm(targetPath, { force: true });
    return;
  }

  await fsPromises.copyFile(sourcePath, targetPath);
}

function fillDeterministicPseudoRandomChunk(buffer: Buffer, seed: number) {
  let state = seed >>> 0;
  let offset = 0;

  while (offset + 4 <= buffer.length) {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state >>>= 0;
    state ^= state << 5;
    state >>>= 0;
    buffer.writeUInt32LE(state, offset);
    offset += 4;
  }

  if (offset < buffer.length) {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state >>>= 0;
    state ^= state << 5;
    state >>>= 0;

    for (let index = offset; index < buffer.length; index += 1) {
      buffer[index] = (state >>> ((index - offset) * 8)) & 0xff;
    }
  }

  return state;
}

function createMultiAssetBmpHeader() {
  const header = Buffer.alloc(MULTI_ASSET_BMP_HEADER_SIZE);
  const pixelDataSize = MULTI_ASSET_BMP_ROW_SIZE * MULTI_ASSET_BMP_HEIGHT;

  header.write("BM", 0, "ascii");
  header.writeUInt32LE(MULTI_ASSET_BMP_SIZE_BYTES, 2);
  header.writeUInt32LE(MULTI_ASSET_BMP_HEADER_SIZE, 10);
  header.writeUInt32LE(40, 14);
  header.writeInt32LE(MULTI_ASSET_BMP_WIDTH, 18);
  header.writeInt32LE(MULTI_ASSET_BMP_HEIGHT, 22);
  header.writeUInt16LE(1, 26);
  header.writeUInt16LE(24, 28);
  header.writeUInt32LE(0, 30);
  header.writeUInt32LE(pixelDataSize, 34);
  header.writeInt32LE(2835, 38);
  header.writeInt32LE(2835, 42);

  return header;
}

function createMultiAssetBmpBuffer(seedInput: string) {
  const seed = createHash("sha256").update(seedInput).digest().readUInt32LE(0);
  const pixelData = Buffer.alloc(
    MULTI_ASSET_BMP_ROW_SIZE * MULTI_ASSET_BMP_HEIGHT,
  );

  fillDeterministicPseudoRandomChunk(pixelData, seed);

  return Buffer.concat([createMultiAssetBmpHeader(), pixelData]);
}

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function pngChunk(type: string, data: Buffer) {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(data.length, 0);
  header.write(type, 4, "ascii");
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(data, crc32(header.subarray(4))));
  return Buffer.concat([header, data, checksum]);
}

/** An 8-bit RGB PNG of `rgb`'s rows. Level 0 stores them, so the file is as large as its pixels. */
function encodeRgbPng(
  width: number,
  height: number,
  rgb: Buffer,
  level: number,
) {
  const rowSize = width * 3;
  const scanlines = Buffer.alloc((rowSize + 1) * height);
  for (let row = 0; row < height; row += 1) {
    rgb.copy(
      scanlines,
      row * (rowSize + 1) + 1,
      row * rowSize,
      (row + 1) * rowSize,
    );
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(scanlines, { level })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function createRandomPngBuffer(size: number, seedInput: string) {
  const pixels = Buffer.alloc(size * size * 3);
  fillDeterministicPseudoRandomChunk(
    pixels,
    createHash("sha256").update(seedInput).digest().readUInt32LE(0),
  );
  return encodeRgbPng(size, size, pixels, 0);
}

function createMultiAssetImageBuffer(seedInput: string) {
  return appFixture.imageFormat === "png"
    ? createRandomPngBuffer(MULTI_ASSET_BMP_WIDTH, seedInput)
    : createMultiAssetBmpBuffer(seedInput);
}

async function ensureMultiAssetFixtures(marker: string) {
  const fileHashes: Record<string, string> = {};
  for (const fixture of MULTI_ASSET_FIXTURES) {
    const relativePath = fixtureImagePath(fixture.relativePath);
    const assetPath = path.join(EXAMPLE_DIR, relativePath);

    if (!(relativePath in fixtureSession.multiAssetBackupPaths)) {
      fixtureSession.multiAssetBackupPaths[relativePath] =
        await backupFile(assetPath);
    }

    await fsPromises.mkdir(path.dirname(assetPath), { recursive: true });
    const image = createMultiAssetImageBuffer(
      `${marker}:${fixture.relativePath}`,
    );
    await fsPromises.writeFile(assetPath, image);
    fileHashes[fixture.manifestPath] = createHash("sha256")
      .update(image)
      .digest("hex");
  }

  logE2eFixture("multi asset fixtures ready", {
    marker,
    paths: MULTI_ASSET_FIXTURES.map((fixture) =>
      fixtureImagePath(fixture.relativePath),
    ),
  });
  return fileHashes;
}

async function restoreMultiAssetFixtures() {
  for (const fixture of MULTI_ASSET_FIXTURES) {
    const relativePath = fixtureImagePath(fixture.relativePath);
    if (!(relativePath in fixtureSession.multiAssetBackupPaths)) continue;
    await restoreFile(
      fixtureSession.multiAssetBackupPaths[relativePath] ?? null,
      path.join(EXAMPLE_DIR, relativePath),
    );
  }
}

function createRandomBmpBuffer(size: number, seedInput: string) {
  const rowSize = Math.ceil((size * 3) / 4) * 4;
  const header = Buffer.alloc(MULTI_ASSET_BMP_HEADER_SIZE);
  header.write("BM", 0, "ascii");
  header.writeUInt32LE(MULTI_ASSET_BMP_HEADER_SIZE + rowSize * size, 2);
  header.writeUInt32LE(MULTI_ASSET_BMP_HEADER_SIZE, 10);
  header.writeUInt32LE(40, 14);
  header.writeInt32LE(size, 18);
  header.writeInt32LE(size, 22);
  header.writeUInt16LE(1, 26);
  header.writeUInt16LE(24, 28);
  header.writeUInt32LE(rowSize * size, 34);
  header.writeInt32LE(2835, 38);
  header.writeInt32LE(2835, 42);
  const pixelData = Buffer.alloc(rowSize * size);
  fillDeterministicPseudoRandomChunk(
    pixelData,
    createHash("sha256").update(seedInput).digest().readUInt32LE(0),
  );
  return Buffer.concat([header, pixelData]);
}

async function ensureAssetHeavyFixtures(marker: string) {
  const directory = path.join(EXAMPLE_DIR, ASSET_HEAVY_RELATIVE_DIR);
  await fsPromises.mkdir(directory, { recursive: true });
  const createImage =
    appFixture.imageFormat === "png"
      ? createRandomPngBuffer
      : createRandomBmpBuffer;
  for (const [index, fileName] of ASSET_HEAVY_FILE_NAMES.entries()) {
    await fsPromises.writeFile(
      path.join(directory, fileName),
      index === 0
        ? createImage(ASSET_HEAVY_LARGE_SIZE, "asset-heavy-large")
        : createImage(ASSET_HEAVY_SMALL_SIZE, `${marker}:${fileName}`),
    );
  }

  logE2eFixture("asset-heavy fixtures ready", {
    count: ASSET_HEAVY_FILE_NAMES.length,
    directory: path.relative(REPO_DIR, directory),
    marker,
  });
}

async function removeAssetHeavyFixtures() {
  await fsPromises.rm(path.join(EXAMPLE_DIR, ASSET_HEAVY_RELATIVE_DIR), {
    force: true,
    recursive: true,
  });
}

function createSizeAwareLargeBmpHeader() {
  const header = Buffer.alloc(SIZE_AWARE_LARGE_BMP_HEADER_SIZE);
  const pixelDataSize =
    SIZE_AWARE_LARGE_BMP_ROW_SIZE * SIZE_AWARE_LARGE_BMP_HEIGHT;

  header.write("BM", 0, "ascii");
  header.writeUInt32LE(SIZE_AWARE_LARGE_ASSET_SIZE_BYTES, 2);
  header.writeUInt32LE(SIZE_AWARE_LARGE_BMP_HEADER_SIZE, 10);
  header.writeUInt32LE(40, 14);
  header.writeInt32LE(SIZE_AWARE_LARGE_BMP_WIDTH, 18);
  header.writeInt32LE(SIZE_AWARE_LARGE_BMP_HEIGHT, 22);
  header.writeUInt16LE(1, 26);
  header.writeUInt16LE(24, 28);
  header.writeUInt32LE(0, 30);
  header.writeUInt32LE(pixelDataSize, 34);
  header.writeInt32LE(2835, 38);
  header.writeInt32LE(2835, 42);

  return header;
}

async function ensureSizeAwareLargeAsset(marker: string) {
  if (!fixtureSession.sizeAwareLargeAssetBackupCaptured) {
    fixtureSession.sizeAwareLargeAssetBackupPath = await backupFile(
      fixtureSession.sizeAwareLargeAssetPath,
    );
    fixtureSession.sizeAwareLargeAssetBackupCaptured = true;
  }

  await fsPromises.mkdir(path.dirname(fixtureSession.sizeAwareLargeAssetPath), {
    recursive: true,
  });
  if (appFixture.imageFormat === "png") {
    const pixels = Buffer.alloc(
      SIZE_AWARE_LARGE_BMP_ROW_SIZE * SIZE_AWARE_LARGE_BMP_HEIGHT,
    );
    createHash("sha256").update(marker).digest().copy(pixels);
    const image = encodeRgbPng(
      SIZE_AWARE_LARGE_BMP_WIDTH,
      SIZE_AWARE_LARGE_BMP_HEIGHT,
      pixels,
      0,
    );
    await fsPromises.writeFile(fixtureSession.sizeAwareLargeAssetPath, image);
    logE2eFixture("size-aware compressible asset ready", {
      marker,
      path: path.relative(REPO_DIR, fixtureSession.sizeAwareLargeAssetPath),
      sizeBytes: image.length,
    });
    return;
  }
  const handle = await fsPromises.open(
    fixtureSession.sizeAwareLargeAssetPath,
    "w",
  );
  try {
    const header = createSizeAwareLargeBmpHeader();
    await handle.write(header, 0, header.length);
    await handle.truncate(SIZE_AWARE_LARGE_ASSET_SIZE_BYTES);
    const variantBytes = createHash("sha256").update(marker).digest();
    await handle.write(
      variantBytes,
      0,
      variantBytes.length,
      SIZE_AWARE_LARGE_BMP_HEADER_SIZE,
    );
  } finally {
    await handle.close();
  }

  logE2eFixture("size-aware compressible asset ready", {
    marker,
    path: path.relative(REPO_DIR, fixtureSession.sizeAwareLargeAssetPath),
    sizeBytes: SIZE_AWARE_LARGE_ASSET_SIZE_BYTES,
  });
}

// Reconcile the inputs under the same lock as the build so that a prior
// deployment (successful or interrupted) cannot add files to this one.
// Returns the SHA-256 of each fixture image written, by its manifest path in
// a React Native bundle.
export async function prepareDeployFixtureAssets(
  profile: BundleProfile,
  marker: string,
): Promise<Record<string, string>> {
  let fixtureImageHashes: Record<string, string> = {};
  if (profile === "multiAssetReplacement") {
    fixtureImageHashes = await ensureMultiAssetFixtures(marker);
  } else {
    await restoreMultiAssetFixtures();
  }
  if (profile === "sizeAwareLargeDiff") {
    await ensureSizeAwareLargeAsset(marker);
  } else if (fixtureSession.sizeAwareLargeAssetBackupCaptured) {
    await restoreFile(
      fixtureSession.sizeAwareLargeAssetBackupPath,
      fixtureSession.sizeAwareLargeAssetPath,
    );
  }
  if (profile === "assetHeavy") {
    await ensureAssetHeavyFixtures(marker);
  } else {
    await removeAssetHeavyFixtures();
  }
  await applyAppDependencies(profile);
  return fixtureImageHashes;
}

// An update for another native build changes the resolved framework packages
// (Nitro UI 0.8+ resolves full-surface specifiers from node_modules, so hiding
// a hoisted framework package produces a distinct static framework ID).
async function restoreHiddenFrameworkPackages() {
  const dependencies = appFixture.otherNativeCompatibilityKeyDependencies;
  if (!dependencies) return;
  const nodeModules = path.join(fixtureSession.exampleDir, "node_modules");
  for (const name of Object.keys(dependencies)) {
    const target = path.join(nodeModules, name);
    const hidden = path.join(nodeModules, `.${name}.e2e-hidden`);
    try {
      await fsPromises.access(hidden);
      await fsPromises.rename(hidden, target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}

async function applyAppDependencies(profile: BundleProfile) {
  if (profile !== "otherNativeCompatibilityKey") {
    await restoreHiddenFrameworkPackages();
    if (fixtureSession.manifestBackupPath)
      await restoreFile(
        fixtureSession.manifestBackupPath,
        fixtureSession.manifestFile,
      );
    return;
  }
  const dependencies = appFixture.otherNativeCompatibilityKeyDependencies;
  if (dependencies === null)
    throw new Error("This target's updates carry no native target");
  fixtureSession.manifestBackupPath ??= await backupFile(
    fixtureSession.manifestFile,
  );
  const manifest: { dependencies?: Record<string, string> } = JSON.parse(
    await fsPromises.readFile(
      fixtureSession.manifestBackupPath ?? fixtureSession.manifestFile,
      "utf8",
    ),
  );
  manifest.dependencies = { ...manifest.dependencies, ...dependencies };
  await fsPromises.writeFile(
    fixtureSession.manifestFile,
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  const nodeModules = path.join(fixtureSession.exampleDir, "node_modules");
  for (const name of Object.keys(dependencies)) {
    const target = path.join(nodeModules, name);
    const hidden = path.join(nodeModules, `.${name}.e2e-hidden`);
    try {
      await fsPromises.access(target);
      await fsPromises.rename(target, hidden);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}

function resolveBundleProfile(value: BundleProfile | undefined): BundleProfile {
  return value ?? "default";
}

type AppScenarioInput = {
  bundleProfile: BundleProfile;
  marker: string;
  mode: DeployMode;
  safeBundleIds: string[];
  /** The example's patch surface, or the widget runtime's. */
  sourceFile?: string;
};

/** The patch surface a scenario's bundle builds from, without writing it. */
async function renderAppScenario({
  bundleProfile,
  marker,
  mode,
  safeBundleIds,
  sourceFile = fixtureSession.appSourceFile,
}: AppScenarioInput) {
  const source = await fsPromises.readFile(sourceFile, "utf8");

  if (!MARKER_PATTERN.test(source)) {
    throw createEndpointError(
      "Failed to locate E2E scenario marker in patchSurface.ts",
      {
        sourceFile: path.relative(REPO_DIR, sourceFile),
        sourceSnippet: sourceSnippet(source, "E2E_SCENARIO_MARKER"),
      },
    );
  }
  if (!CRASH_GUARD_PATTERN.test(source)) {
    throw new Error(
      "Failed to locate E2E crash guard markers in patchSurface.ts",
    );
  }
  if (!DEPLOY_ASSET_GUARD_PATTERN.test(source)) {
    throw new Error(
      "Failed to locate E2E deploy asset guard markers in patchSurface.ts",
    );
  }

  // The images a bundle ships, as the patch surface imports them.
  const deployImages =
    bundleProfile === "multiAssetReplacement"
      ? MULTI_ASSET_FIXTURES.map((fixture) =>
          fixtureImagePath(fixture.requirePath),
        )
      : bundleProfile === "assetHeavy"
        ? ASSET_HEAVY_FILE_NAMES.map(
            (fileName) => `${ASSET_HEAVY_REQUIRE_DIR}/${fileName}`,
          )
        : bundleProfile === "sizeAwareLargeDiff"
          ? [SIZE_AWARE_LARGE_ASSET_REQUIRE_PATH]
          : [];

  const crashGuardSource =
    mode === "crash-at-load"
      ? [
          CRASH_GUARD_START,
          '  throw new Error("hot-updater e2e crash bundle");',
          `  ${CRASH_GUARD_END}`,
        ].join("\n")
      : mode !== "reset"
      ? [
          CRASH_GUARD_START,
          `  const E2E_SAFE_BUNDLE_IDS = new Set(${JSON.stringify(safeBundleIds, null, 2)});`,
          `  const E2E_BUILT_IN_MIN_BUNDLE_ID_SUFFIX = ${JSON.stringify(BUILT_IN_MIN_BUNDLE_ID_SUFFIX)};`,
          `  const E2E_CURRENT_BUNDLE_ID = ${appFixture.patchSurface.runningBundleIdExpression};`,
          "  const E2E_IS_BUILT_IN_BUNDLE =",
          '    typeof E2E_CURRENT_BUNDLE_ID === "string" &&',
          "    E2E_CURRENT_BUNDLE_ID.endsWith(E2E_BUILT_IN_MIN_BUNDLE_ID_SUFFIX);",
          "",
          "  if (!E2E_IS_BUILT_IN_BUNDLE && !E2E_SAFE_BUNDLE_IDS.has(E2E_CURRENT_BUNDLE_ID)) {",
          ...(mode === "hang" || mode === "slow-start"
            ? [
                '    console.log("HotUpdaterE2EStartupHang:" + E2E_CURRENT_BUNDLE_ID);',
                `    const hangUntil = Date.now() + ${mode === "hang" ? 600_000 : SLOW_START_HOLD_MS};`,
                "    while (Date.now() < hangUntil) {}",
              ]
            : mode === "crash-after-content"
              ? appFixture.patchSurface.postContentCrash({
                  bundleIdExpression: "E2E_CURRENT_BUNDLE_ID",
                  delayMs: POST_CONTENT_CRASH_DELAY_MS,
                  logPrefix: POST_CONTENT_CRASH_LOG_PREFIX,
                })
              : ['    throw new Error("hot-updater e2e crash bundle");']),
          "  }",
          `  ${CRASH_GUARD_END}`,
        ].join("\n")
      : `${CRASH_GUARD_START}\n  ${CRASH_GUARD_END}`;
  const deployAssetSource = appFixture.patchSurface.deployAssetGuard(
    deployImages,
    { start: DEPLOY_ASSET_GUARD_START, end: DEPLOY_ASSET_GUARD_END },
  );

  const nextSource = source
    .replace(
      MARKER_PATTERN,
      `export const E2E_SCENARIO_MARKER = ${JSON.stringify(marker)};`,
    )
    .replace(CRASH_GUARD_PATTERN, crashGuardSource)
    .replace(DEPLOY_ASSET_GUARD_PATTERN, deployAssetSource);

  return nextSource;
}

async function writeAppScenario(input: AppScenarioInput, nextSource: string) {
  const sourceFile = input.sourceFile ?? fixtureSession.appSourceFile;
  await fsPromises.writeFile(sourceFile, nextSource);
  logE2eFixture("app scenario applied", {
    bundleProfile: input.bundleProfile,
    marker: input.marker,
    mode: input.mode,
    safeBundleIds: input.safeBundleIds,
    sourceFile: path.relative(REPO_DIR, sourceFile),
  });
}

async function applyAppScenario(input: AppScenarioInput) {
  await writeAppScenario(input, await renderAppScenario(input));
}

type DeployConfigInput = {
  /** The bundle's entry; null builds the example's default entry. */
  entryFile: string | null;
  patchEnabled: boolean;
  patchMaxBaseBundles?: number;
  strategy: "appVersion" | "fingerprint";
};

/** The hot-updater.config.ts a deploy builds with, without writing it. */
async function renderDeployConfig({
  entryFile,
  patchEnabled,
  patchMaxBaseBundles,
  strategy,
}: DeployConfigInput) {
  const source = await fsPromises.readFile(
    fixtureSession.configSourceFile,
    "utf8",
  );

  if (!AUTO_PATCH_CONFIG_PATTERN.test(source)) {
    throw new Error(
      "Failed to locate E2E auto patch config markers in hot-updater.config.ts",
    );
  }
  if (!UPDATE_STRATEGY_CONFIG_PATTERN.test(source)) {
    throw new Error("Failed to locate updateStrategy in hot-updater.config.ts");
  }

  const autoPatchSource = patchEnabled
    ? [
        AUTO_PATCH_CONFIG_GUARD_START,
        "  patch: {",
        "    enabled: true,",
        ...(typeof patchMaxBaseBundles === "number"
          ? [`    maxBaseBundles: ${patchMaxBaseBundles},`]
          : []),
        "  },",
        `  ${AUTO_PATCH_CONFIG_GUARD_END}`,
      ].join("\n")
    : `${AUTO_PATCH_CONFIG_GUARD_START}\n  ${AUTO_PATCH_CONFIG_GUARD_END}`;

  const sourceWithUpdateStrategy = source.replace(
    UPDATE_STRATEGY_CONFIG_PATTERN,
    `updateStrategy: ${JSON.stringify(strategy)}`,
  );
  const sourceWithWarmMetroCache = sourceWithUpdateStrategy.replace(
    BARE_BUILD_INLINE_PATTERN,
    (match, prefix: string, options: string, suffix: string) => {
      if (/\bresetCache\s*:/.test(options)) {
        return match;
      }

      const trimmedOptions = options.trim();
      const nextOptions = trimmedOptions
        ? `${trimmedOptions}, resetCache: false`
        : "resetCache: false";
      return `${prefix}${nextOptions}${suffix}`;
    },
  );
  const sourceWithEntryFile = setBareEntryFile(
    sourceWithWarmMetroCache,
    entryFile,
  );
  const deployBaseUrl = getControllerReachableAppBaseUrl();
  const sourceWithDeployBaseUrl = sourceWithEntryFile.replace(
    STANDALONE_REPOSITORY_BASE_URL_PATTERN,
    (_match, prefix: string) =>
      `${prefix}${JSON.stringify(`${deployBaseUrl}/admin`)}`,
  );

  return sourceWithDeployBaseUrl.replace(
    AUTO_PATCH_CONFIG_PATTERN,
    autoPatchSource,
  );
}

async function writeDeployConfig(input: DeployConfigInput, nextSource: string) {
  await fsPromises.writeFile(fixtureSession.configSourceFile, nextSource);
  logE2eFixture("deploy config applied", {
    deployBaseUrl: getControllerReachableAppBaseUrl(),
    entryFile: input.entryFile,
    patchEnabled: input.patchEnabled,
    patchMaxBaseBundles: input.patchMaxBaseBundles ?? null,
    resetMetroCache: false,
    sourceFile: path.relative(REPO_DIR, fixtureSession.configSourceFile),
    strategy: input.strategy,
  });
}

async function applyDeployConfig(input: DeployConfigInput) {
  await writeDeployConfig(input, await renderDeployConfig(input));
}

async function waitForFile(filePath: string, attempts = 360) {
  for (let index = 0; index < attempts; index += 1) {
    if (fs.existsSync(filePath)) {
      return;
    }
    await sleep(E2E_POLL_INTERVAL_MS);
  }

  throw new Error(`Timed out waiting for ${filePath}`);
}

/** The server the example's config describes: its database, core on it, the plugins it runs, and its storage. */
type ConfiguredServer = {
  readonly core: HotUpdaterCoreApi;
  readonly database: ConfiguredDatabase;
  readonly plugins: readonly AnyHotUpdaterPlugin[];
  readonly storage: StorageAdapter | undefined;
};

async function withConfiguredDatabase<T>(
  callback: (configured: ConfiguredServer) => Promise<T>,
): Promise<T> {
  const originalCwd = process.cwd();

  try {
    process.chdir(fixtureSession.exampleDir);
    return await withHotUpdaterControlEnv(async () => {
      const { database, plugins, storage } = await loadConfig(null);
      if (database === undefined) {
        throw new Error(
          "The example's hot-updater.config.ts sets no database.",
        );
      }
      try {
        return await callback({
          // Core alone, so the plugins' tables, which the server's
          // migrations create, never gate the fixtures the controller
          // writes. Over standaloneRepository, it is the server's admin API.
          core: assembleServer({ database }).core,
          database,
          plugins,
          storage,
        });
      } finally {
        await database.dispose?.();
      }
    });
  } finally {
    process.chdir(originalCwd);
  }
}

/**
 * Insights read in process, as the console does: through the plugins the
 * server runs. Null, over standaloneRepository or without insights(), sends
 * the verification to the server's admin routes.
 */
function readInsightsModel({
  database,
  plugins,
}: ConfiguredServer): InsightsModel | null {
  // Insights alone, so the server's other plugins, whose tables the server's
  // migrations create, never gate what the verification reads.
  const { api } = assembleServer({
    database,
    plugins: plugins.filter(({ id }) => id === "insights"),
  });
  return api?.insights === undefined
    ? null
    : createInsightsModel(
        api.insights as Parameters<typeof createInsightsModel>[0],
      );
}

async function verifyConfiguredConsoleInsights(args: { sinceMs: number }) {
  return withConfiguredDatabase(async (configured) => {
    const insights = readInsightsModel(configured);
    const client = insights
      ? createConsoleInsightsProviderClient(createInsightsProvider(insights))
      : createConsoleInsightsHttpClient({
          baseUrl: `${getControllerReachableAppBaseUrl()}/admin`,
          headers: getHotUpdaterAdminHeaders(),
        });
    for (let attempt = 1; attempt <= 30; attempt += 1) {
      try {
        const evidence = await verifyConsoleInsights(client, {
          observedEvents: fixtureSession.observedInsightsEvents,
          sinceMs: args.sinceMs,
        });
        return { skipped: false, ...evidence };
      } catch (error) {
        if (!(error instanceof ConsoleInsightsQaError) || attempt === 30) {
          throw error;
        }
        await sleep(1_000);
      }
    }
    throw new Error("Console Insights verification exhausted its retries.");
  });
}

async function fetchProviderBundleById(bundleId: string) {
  const detail = await withConfiguredDatabase(({ core }) =>
    core.getBundle(bundleId),
  );
  const bundle =
    detail === null ? null : rowToBundle(detail.bundle, detail.patches);

  if (!bundle) {
    throw new Error(`Failed to fetch bundle ${bundleId}: bundle not found`);
  }

  logE2eFixture("provider file details", {
    assetBaseStorageUri: bundle.assetBaseStorageUri,
    bundleId: bundle.id,
    manifestFileHash: bundle.manifestFileHash,
    manifestStorageUri: bundle.manifestStorageUri,
    platform: bundle.platform,
  });

  return bundle;
}

type DeployedRelease = {
  readonly catalogId: string;
  readonly catalog: ReleaseCatalogRow;
  readonly release: ReleaseRow;
};

async function resolveDeployedRelease(
  releaseId: string,
  channel: string,
): Promise<DeployedRelease> {
  let lastObserved: ReleaseRow | null = null;
  for (let attempt = 1; attempt <= 30; attempt += 1) {
    const result = await withConfiguredDatabase(
      async ({ core }): Promise<DeployedRelease | null> => {
        const channelId = (await core.findChannelByName(channel))?.id;
        if (channelId === undefined) return null;
        const release = await core.getRelease(releaseId);
        lastObserved = release;
        if (
          release === null ||
          release.channel_id !== channelId ||
          release.platform !== fixtureSession.platform
        )
          return null;
        const catalog = await core.getReleaseCatalogRow(release.scope_key);
        return catalog === null
          ? null
          : { catalogId: catalog.catalog_id, catalog, release };
      },
    );
    if (result !== null) return result;
    await sleep(1_000);
  }

  throw createEndpointError(
    `Failed to resolve deployed update ID ${releaseId}`,
    { releaseId, channel, lastObserved },
  );
}

async function fetchProviderReleaseById(releaseId: string) {
  const release = await withConfiguredDatabase(({ core }) =>
    core.getRelease(releaseId),
  );
  if (release === null) {
    throw new Error(`No Release with id ${releaseId}.`);
  }
  return release;
}

async function patchProviderRelease(
  releaseId: string,
  patch: Omit<PatchReleaseRequest, "releaseId">,
) {
  const result = await withConfiguredDatabase(({ core }) =>
    core.updateReleasePolicy({
      patch: {
        enabled: patch.enabled,
        rolloutCohortCount: patch.rolloutCohortCount ?? undefined,
        shouldForceUpdate: patch.shouldForceUpdate,
        targetCohorts: patch.targetCohorts ?? undefined,
      },
      releaseId,
    }),
  );
  if (result.release === null) {
    throw new Error(`Release ${releaseId} disappeared during its policy edit.`);
  }
  logE2eFixture("hot-updater Release policy patch", {
    generation: result.catalog.generation,
    patch,
    releaseId,
    revision: result.release.revision,
  });
  return result;
}

function resolvePatchAssetPath(
  bundle: Bundle | null | undefined,
  baseBundleId: string,
) {
  const patch = bundle ? getBundlePatch(bundle, baseBundleId) : null;
  return patch
    ? inferPatchAssetPathFromStorageUri({
        baseBundleId,
        patchFileHash: patch.patchFileHash,
        patchStorageUri: patch.patchStorageUri,
      })
    : null;
}

function getBundlePatchBaseBundleIds(bundle: Bundle | null | undefined) {
  if (!bundle) {
    return [];
  }

  return getBundlePatches(bundle).map((patch) => patch.baseBundleId);
}

async function resolveAutoPatchBundleDiff(
  baseBundleId: string,
  bundleId: string,
) {
  let observed: Record<string, string | null> | null = null;

  for (
    let attempt = 1;
    attempt <= AUTO_PATCH_METADATA_WAIT_ATTEMPTS;
    attempt += 1
  ) {
    const bundle = await fetchProviderBundleById(bundleId);
    const patchAssetPath = resolvePatchAssetPath(bundle, baseBundleId);
    const matchingPatch = getBundlePatch(bundle, baseBundleId);
    const patchBaseBundleId = matchingPatch?.baseBundleId ?? null;
    const patchBaseFileHash = matchingPatch?.baseFileHash ?? null;
    const patchFileHash = matchingPatch?.patchFileHash ?? null;
    const patchStorageUri = matchingPatch?.patchStorageUri ?? null;

    observed = {
      bundleId: bundle.id,
      patchAssetPath,
      patchBaseBundleId,
      patchBaseFileHash,
      patchFileHash,
      patchStorageUri,
    };

    if (
      bundle.id === bundleId &&
      patchBaseBundleId === baseBundleId &&
      patchAssetPath &&
      patchBaseFileHash &&
      patchFileHash &&
      patchStorageUri
    ) {
      logE2eFixture("auto patch metadata resolved", {
        attempt,
        baseBundleId,
        bundleId,
        patchAssetPath,
        patchStorageUri,
        platform: fixtureSession.platform,
      });

      return {
        baseBundleId,
        patchAssetPath,
      };
    }

    if (attempt < AUTO_PATCH_METADATA_WAIT_ATTEMPTS) {
      await sleep(AUTO_PATCH_METADATA_WAIT_DELAY_MS);
    }
  }

  throw createEndpointError(
    `Failed to resolve automatic bsdiff patch metadata for bundle ${bundleId}`,
    {
      attempts: AUTO_PATCH_METADATA_WAIT_ATTEMPTS,
      autoPatch: true,
      baseBundleId,
      bundleId,
      observed,
      retryDelayMs: AUTO_PATCH_METADATA_WAIT_DELAY_MS,
    },
  );
}

async function clearProviderReleases() {
  const result = await withConfiguredDatabase(({ core }) =>
    resetFixtureReleases({
      core,
      namespace: channelNamespace,
      platform: fixtureSession.platform,
    }),
  );
  logE2eFixture("remote Releases reset", {
    channels: result.channels,
    clearedCount: result.clearedReleaseIds.length,
    clearedReleaseIds: result.clearedReleaseIds,
    platform: fixtureSession.platform,
  });
}

async function clearProviderReleasesAfterReadiness() {
  await resetProviderAfterReady(clearProviderReleases, {
    onRetry: ({ attempt, error, retryDelayMs }) => {
      logE2eFixture("provider reset connection retry", {
        attempt,
        error: formatErrorMessage(error),
        platform: fixtureSession.platform,
        retryDelayMs,
      });
    },
  });
}

function updateTrackedReleaseRecord(
  releaseId: string,
  patch: {
    enabled?: boolean;
    rolloutCohortCount?: number | null;
    shouldForceUpdate?: boolean;
    targetCohorts?: string[] | null;
  },
) {
  const record = fixtureSession.deployedBundles.find(
    (entry) => entry.releaseId === releaseId,
  );

  if (!record) {
    return;
  }

  if (patch.enabled !== undefined) {
    record.enabled = patch.enabled;
  }

  if (patch.rolloutCohortCount !== undefined) {
    record.rolloutCohortCount = patch.rolloutCohortCount;
  }

  if (patch.shouldForceUpdate !== undefined) {
    record.shouldForceUpdate = patch.shouldForceUpdate;
  }

  if (patch.targetCohorts !== undefined) {
    record.targetCohorts = patch.targetCohorts;
  }
}

/**
 * The bundle store of `instance`. A named instance keeps its store beside
 * main's, in `hot-updater-instances/<name>/bundle-store` of the same
 * directory (Documents on iOS, files on Android).
 */
function ensureStorePath(instance: AppInstance = "main") {
  const mainStorePath = ensureMainStorePath();
  if (instance === "main") return mainStorePath;
  return path.join(
    path.dirname(mainStorePath),
    "hot-updater-instances",
    instance,
    "bundle-store",
  );
}

/** Diagnostics copied from the device keep each instance's files apart. */
function instanceFileName(instance: AppInstance, fileName: string) {
  return instance === "main" ? fileName : `${instance}-${fileName}`;
}

function ensureMainStorePath() {
  if (fixtureSession.storePath) {
    return fixtureSession.storePath;
  }

  if (fixtureSession.platform === "ios") {
    const appDataDir = captureCommand("xcrun", [
      "simctl",
      "get_app_container",
      deviceId as string,
      fixtureSession.appId,
      "data",
    ]);
    fixtureSession.storePath = path.join(appDataDir, "Documents/bundle-store");
    return fixtureSession.storePath;
  }

  fixtureSession.storePath = `/data/data/${fixtureSession.appId}/files/bundle-store`;
  return fixtureSession.storePath;
}

async function clearIosLocalBundleState() {
  captureCommand(
    "xcrun",
    ["simctl", "terminate", deviceId as string, fixtureSession.appId],
    { allowFailure: true },
  );
  captureCommand(
    "xcrun",
    [
      "simctl",
      "spawn",
      deviceId as string,
      "defaults",
      "delete",
      fixtureSession.appId,
    ],
    { allowFailure: true },
  );

  const appDataDir = captureCommand("xcrun", [
    "simctl",
    "get_app_container",
    deviceId as string,
    fixtureSession.appId,
    "data",
  ]);
  const documentsDir = path.join(appDataDir, "Documents");

  await fsPromises.rm(path.join(documentsDir, "bundle-store"), {
    force: true,
    recursive: true,
  });
  await fsPromises.rm(path.join(documentsDir, "bundle-temp"), {
    force: true,
    recursive: true,
  });
  await fsPromises.rm(path.join(documentsDir, "bundle-manifest-temp"), {
    force: true,
    recursive: true,
  });
  // Named instances' bundles; their key-value stores live in the
  // Application Support `instances` directory cleared below.
  await fsPromises.rm(path.join(documentsDir, "hot-updater-instances"), {
    force: true,
    recursive: true,
  });
  await fsPromises.rm(path.join(appDataDir, "Library/Preferences"), {
    force: true,
    recursive: true,
  });
  // The install id and client plugin storage, such as the Insights plugin's
  // daily launch report and pause, live outside backups in Application
  // Support. Clearing them starts each scenario as a new installation, as
  // `pm clear` does on Android; the Release Catalog cache beside them stays.
  const noBackupDir = path.join(
    appDataDir,
    "Library/Application Support/HotUpdater",
  );
  const noBackupEntries = await fsPromises
    .readdir(noBackupDir)
    .catch((): string[] => []);
  for (const entry of noBackupEntries) {
    if (entry === "ReleaseCatalogCache") continue;
    await fsPromises.rm(path.join(noBackupDir, entry), {
      force: true,
      recursive: true,
    });
  }

  const stalePaths = [
    path.join(documentsDir, "bundle-store", "metadata.json"),
    path.join(documentsDir, "bundle-store"),
    path.join(documentsDir, "bundle-temp"),
    path.join(documentsDir, "bundle-manifest-temp"),
    path.join(documentsDir, "hot-updater-instances"),
    path.join(noBackupDir, "instances"),
    path.join(noBackupDir, "storage.json"),
    path.join(noBackupDir, "install-identity.json"),
  ];
  for (const stalePath of stalePaths) {
    if (fs.existsSync(stalePath)) {
      throw new Error(`Failed to clear iOS local bundle state: ${stalePath}`);
    }
  }

  fixtureSession.storePath = null;
  logE2eFixture("ios local bundle state reset", {
    documentsDir,
    noBackupDir,
  });
}

function ensureAndroidFilesDir() {
  return `/data/data/${fixtureSession.appId}/files`;
}

function clearAndroidLocalAppState() {
  resetAndroidPackageData();
  captureCommand(
    "adb",
    [
      "-s",
      deviceId as string,
      "shell",
      "run-as",
      fixtureSession.appId,
      "sh",
      "-c",
      [
        `rm -rf ${ensureAndroidFilesDir()}/bundle-store`,
        `${ensureAndroidFilesDir()}/bundle-temp`,
        `${ensureAndroidFilesDir()}/bundle-manifest-temp`,
        `${ensureAndroidFilesDir()}/hot-updater-instances`,
        `/data/data/${fixtureSession.appId}/shared_prefs/HotUpdaterPrefs_*.xml`,
        `/data/data/${fixtureSession.appId}/shared_prefs/HotUpdaterInstancePrefs_*.xml`,
      ].join(" "),
    ],
    { allowFailure: true },
  );
  if (androidPathExists(`${ensureAndroidFilesDir()}/bundle-store`)) {
    throw new Error("Failed to clear Android bundle-store state");
  }
  fixtureSession.storePath = undefined;
  logE2eFixture("android local app state reset", {
    appId: fixtureSession.appId,
  });
}

function resetAndroidPackageData() {
  captureCommand(
    "adb",
    [
      "-s",
      deviceId as string,
      "shell",
      "am",
      "force-stop",
      fixtureSession.appId,
    ],
    { allowFailure: true },
  );
  captureCommand(
    "adb",
    ["-s", deviceId as string, "shell", "pm", "clear", fixtureSession.appId],
    { allowFailure: true },
  );
}

function androidRunAsReadablePath(remotePath: string) {
  const appFilesPrefix = `/data/data/${fixtureSession.appId}/files/`;
  const userFilesPrefix = `/data/user/0/${fixtureSession.appId}/files/`;

  if (remotePath.startsWith(appFilesPrefix)) {
    return `files/${remotePath.slice(appFilesPrefix.length)}`;
  }
  if (remotePath.startsWith(userFilesPrefix)) {
    return `files/${remotePath.slice(userFilesPrefix.length)}`;
  }

  return remotePath;
}

function readAndroidFileBuffer(remotePath: string) {
  const runAsPath = androidRunAsReadablePath(remotePath);
  return readWithRetries(
    [
      // A large file read over exec-out can fail fast once: read it again
      // before falling back.
      {
        args: [
          "-s",
          deviceId as string,
          "exec-out",
          "run-as",
          fixtureSession.appId,
          "cat",
          runAsPath,
        ],
        retries: 1,
      },
      {
        args: [
          "-s",
          deviceId as string,
          "shell",
          "run-as",
          fixtureSession.appId,
          "cat",
          runAsPath,
        ],
      },
      { args: ["-s", deviceId as string, "shell", "cat", remotePath] },
    ],
    (args) =>
      spawnSync("adb", args, {
        // Final-file assertions also read multi-megabyte Hermes bundles.
        maxBuffer: 64 * 1024 * 1024,
        stdio: ["ignore", "pipe", "pipe"],
      }),
    waitSync,
  );
}

function copyAndroidFile(remotePath: string, localPath: string) {
  const result = readAndroidFileBuffer(remotePath);
  if (!result.fileBuffer) {
    throw new Error(
      `Failed to read ${remotePath} from Android device: ${result.readError}`,
    );
  }

  fs.writeFileSync(localPath, result.fileBuffer);
}

function androidFileExists(remotePath: string) {
  return androidPathExists(remotePath, "-f");
}

function androidPathExists(remotePath: string, testFlag = "-e") {
  const runAsPath = androidRunAsReadablePath(remotePath);
  let exists = spawnSync(
    "adb",
    [
      "-s",
      deviceId as string,
      "shell",
      "run-as",
      fixtureSession.appId,
      "test",
      testFlag,
      runAsPath,
    ],
    { stdio: "ignore" },
  );

  if (exists.status !== 0) {
    exists = spawnSync(
      "adb",
      ["-s", deviceId as string, "shell", "[", testFlag, remotePath, "]"],
      { stdio: "ignore" },
    );
  }

  return exists.status === 0;
}

function copyAndroidFileIfExists(remotePath: string, localPath: string) {
  if (!androidFileExists(remotePath)) {
    return false;
  }

  copyAndroidFile(remotePath, localPath);
  return true;
}

function readJson(filePath: string) {
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as Record<
    string,
    unknown
  >;
}

function terminateFixtureApp() {
  if (fixtureSession.platform === "ios") {
    captureCommand(
      "xcrun",
      ["simctl", "terminate", deviceId as string, fixtureSession.appId],
      { allowFailure: true },
    );
    return;
  }
  captureCommand(
    "adb",
    [
      "-s",
      deviceId as string,
      "shell",
      "am",
      "force-stop",
      fixtureSession.appId,
    ],
    { allowFailure: true },
  );
}

function readDeviceStoreJson(fileName: string) {
  const storePath = ensureStorePath();
  if (fixtureSession.platform === "ios") {
    const filePath = path.join(storePath, fileName);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Device store file does not exist: ${filePath}`);
    }
    return readJson(filePath);
  }

  const result = readAndroidFileBuffer(`${storePath}/${fileName}`);
  if (result.fileBuffer === null) {
    throw new Error(
      `Failed to read Android device store file ${fileName}: ${result.readError}`,
    );
  }
  return JSON.parse(result.fileBuffer.toString("utf8")) as Record<
    string,
    unknown
  >;
}

function writeDeviceStoreJson(
  fileName: "crashed-history.json" | "metadata.json",
  value: Record<string, unknown>,
) {
  const serialized = `${JSON.stringify(value, null, 2)}\n`;
  const storePath = ensureStorePath();
  if (fixtureSession.platform === "ios") {
    fs.mkdirSync(storePath, { recursive: true });
    fs.writeFileSync(path.join(storePath, fileName), serialized);
    return;
  }

  const result = spawnSync(
    "adb",
    [
      "-s",
      deviceId as string,
      "shell",
      "run-as",
      fixtureSession.appId,
      "sh",
      "-c",
      shellSingleQuote(
        `mkdir -p files/bundle-store && cat > files/bundle-store/${fileName}`,
      ),
    ],
    { input: serialized, stdio: ["pipe", "pipe", "pipe"] },
  );
  if (result.status !== 0) {
    throw new Error(
      `Failed to write Android device store file ${fileName}: ${result.stderr.toString()}`,
    );
  }
}

function seedDeviceCrashHistory(bundleIds: readonly string[]) {
  terminateFixtureApp();
  const clamped = bundleIds.slice(-10);
  writeDeviceStoreJson("crashed-history.json", {
    bundles: clamped.map((bundleId, index) => ({
      bundleId,
      crashCount: 1,
      crashedAt: Date.now() + index,
    })),
    maxHistorySize: 10,
  });
  return { bundleIds: clamped, count: clamped.length };
}

function assertMetadataState(
  metadata: Record<string, unknown>,
  bundleId: string,
  releaseId?: string,
) {
  const metadataState = getMetadataState(metadata);
  const verificationPending = metadataState.verificationPending;

  if (!isMetadataActiveBundle(metadataState, bundleId)) {
    throw new Error(
      `Expected active bundle ${bundleId} but received stableBundleId=${String(metadataState.stableBundleId)} and stagingBundleId=${String(metadataState.stagingBundleId)}`,
    );
  }

  if (verificationPending !== false) {
    throw new Error(
      `Expected verificationPending false but received ${String(verificationPending)}`,
    );
  }

  const selection =
    metadataState.stagingSelection?.bundleId === bundleId
      ? metadataState.stagingSelection
      : metadataState.stableSelection?.bundleId === bundleId
        ? metadataState.stableSelection
        : null;
  if (selection === null || selection.kind !== "BUNDLE") {
    throw new Error(`Expected a BUNDLE receipt for active Bundle ${bundleId}`);
  }
  if (releaseId !== undefined && selection.releaseId !== releaseId) {
    throw new Error(
      `Expected active Release ${releaseId} but received ${String(selection.releaseId)}`,
    );
  }
  if (
    selection.releaseId === null ||
    selection.catalogId === null ||
    selection.scopeKey === null ||
    selection.generation === null ||
    selection.catalogHash === null ||
    selection.channel === null ||
    selection.selectionContextHash === null
  ) {
    throw new Error("Active Release receipt is incomplete");
  }
  const highWater =
    metadataState.highestSeenCatalogs[
      `${selection.catalogId}|${selection.scopeKey}`
    ];
  if (
    highWater === undefined ||
    highWater.generation < selection.generation ||
    (highWater.generation === selection.generation &&
      highWater.catalogHash !== selection.catalogHash)
  ) {
    throw new Error("Active Release receipt exceeds catalog high-water");
  }
}

function assertMetadataReset(metadata: Record<string, unknown>) {
  const metadataState = getMetadataState(metadata);
  const stableBundleId = metadataState.stableBundleId;
  const verificationPending = metadataState.verificationPending;

  if (stableBundleId !== null) {
    throw new Error(
      `Expected stableBundleId null but received ${String(stableBundleId)}`,
    );
  }

  if (verificationPending === true) {
    throw new Error(
      `Expected verificationPending false or null but received ${String(verificationPending)}`,
    );
  }
  const selection = metadataState.stagingSelection;
  if (
    selection?.kind !== "BUILTIN" ||
    selection.releaseId !== null ||
    selection.catalogId === null ||
    selection.scopeKey === null ||
    selection.generation === null ||
    selection.catalogHash === null ||
    selection.channel === null ||
    selection.selectionContextHash === null
  ) {
    throw new Error("Expected a complete persisted BUILTIN receipt");
  }
}

function assertLaunchReport(
  filePath: string,
  expected: {
    fromBundleId?: string;
    fromReleaseId?: string;
    status: string;
    toBundleId?: string;
    toReleaseId?: string;
  },
) {
  const report = readJson(filePath);

  if (report.status !== expected.status) {
    throw new Error(
      `Expected launch status ${expected.status} but received ${String(report.status)}`,
    );
  }

  for (const field of [
    "fromBundleId",
    "fromReleaseId",
    "toBundleId",
    "toReleaseId",
  ] as const) {
    const expectedValue = expected[field];
    if (expectedValue !== undefined && report[field] !== expectedValue) {
      throw new Error(
        `Expected ${field} ${expectedValue} but received ${String(report[field])}`,
      );
    }
  }
}

function crashHistoryHolds(
  history: Record<string, unknown> | null,
  bundleId: string,
) {
  const bundles = Array.isArray(history?.bundles) ? history.bundles : [];
  return bundles.some((entry) => {
    if (!entry || typeof entry !== "object") {
      return false;
    }
    return (entry as { bundleId?: string }).bundleId === bundleId;
  });
}

// The bundle an unfinished launch left one retry instead of crash history.
function retryingBundleId(history: Record<string, unknown>) {
  const interrupted = history.interruptedLaunch;
  if (!interrupted || typeof interrupted !== "object") {
    return null;
  }
  return (interrupted as { bundleId?: string }).bundleId ?? null;
}

function assertCrashHistoryContains(filePath: string, bundleId: string) {
  const history = readJson(filePath);

  if (!crashHistoryHolds(history, bundleId)) {
    throw new Error(`Crash history is missing bundle ${bundleId}`);
  }
  if (retryingBundleId(history) === bundleId) {
    throw new Error(`Bundle ${bundleId} still waits for its retry`);
  }
}

function assertCrashHistoryAwaitsRetry(filePath: string, bundleId: string) {
  const history = readJson(filePath);

  if (crashHistoryHolds(history, bundleId)) {
    throw new Error(`Crash history already holds bundle ${bundleId}`);
  }
  if (retryingBundleId(history) !== bundleId) {
    throw new Error(`Bundle ${bundleId} does not wait for its retry`);
  }
}

function createEndpointError(message: string, details?: unknown) {
  return Object.assign(new Error(message), { details });
}

function sourceSnippet(source: string, token: string) {
  const tokenIndex = source.indexOf(token);
  const center = tokenIndex === -1 ? 0 : tokenIndex;
  const start = Math.max(0, center - 160);
  const end = Math.min(source.length, center + token.length + 240);

  return source.slice(start, end);
}

function readOptionalJsonSnapshot(filePath: string): JsonSnapshot {
  if (!fs.existsSync(filePath)) {
    return {
      exists: false,
      path: filePath,
      readError: null,
      value: null,
    };
  }

  try {
    return {
      exists: true,
      path: filePath,
      readError: null,
      value: readJson(filePath),
    };
  } catch (error) {
    return {
      exists: true,
      path: filePath,
      readError: error instanceof Error ? error.message : String(error),
      value: null,
    };
  }
}

function firstMetadataValue(...values: unknown[]) {
  return values.find((value) => value !== undefined) ?? null;
}

function normalizeMetadataString(value: unknown) {
  if (
    value === null ||
    value === undefined ||
    value === "" ||
    value === "null"
  ) {
    return null;
  }

  return typeof value === "string" ? value : String(value);
}

function normalizeMetadataBoolean(value: unknown) {
  if (
    value === null ||
    value === undefined ||
    value === "" ||
    value === "null"
  ) {
    return null;
  }

  if (value === true || value === false) {
    return value;
  }

  if (value === "true") {
    return true;
  }

  if (value === "false") {
    return false;
  }

  return null;
}

type MetadataSelection = {
  catalogId: string | null;
  bundleId: string | null;
  catalogHash: string | null;
  channel: string | null;
  generation: number | null;
  kind: string | null;
  releaseId: string | null;
  scopeKey: string | null;
  selectionContextHash: string | null;
};

function normalizeMetadataNumber(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value)
    ? value
    : null;
}

function normalizeMetadataSelection(value: unknown): MetadataSelection | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const selection = value as Record<string, unknown>;
  return {
    catalogId: normalizeMetadataString(selection.catalogId),
    bundleId: normalizeMetadataString(selection.bundleId),
    catalogHash: normalizeMetadataString(selection.catalogHash),
    channel: normalizeMetadataString(selection.channel),
    generation: normalizeMetadataNumber(selection.generation),
    kind: normalizeMetadataString(selection.kind),
    releaseId: normalizeMetadataString(selection.releaseId),
    scopeKey: normalizeMetadataString(selection.scopeKey),
    selectionContextHash: normalizeMetadataString(
      selection.selectionContextHash,
    ),
  };
}

function normalizeCatalogHighWaters(value: unknown) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, raw]) => {
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        return [];
      }
      const highWater = raw as Record<string, unknown>;
      const generation = normalizeMetadataNumber(highWater.generation);
      const catalogHash = normalizeMetadataString(highWater.catalogHash);
      return generation === null || catalogHash === null
        ? []
        : [[key, { catalogHash, generation }]];
    }),
  ) as Record<string, { catalogHash: string; generation: number }>;
}

function getMetadataState(metadata: Record<string, unknown> | null) {
  return {
    highestSeenCatalogs: normalizeCatalogHighWaters(
      firstMetadataValue(
        metadata?.highestSeenCatalogs,
        metadata?.highest_seen_catalogs,
      ),
    ),
    schema: normalizeMetadataString(metadata?.schema),
    stableBundleId: normalizeMetadataString(
      firstMetadataValue(metadata?.stableBundleId, metadata?.stable_bundle_id),
    ),
    stableSelection: normalizeMetadataSelection(
      firstMetadataValue(metadata?.stableSelection, metadata?.stable_selection),
    ),
    stagingBundleId: normalizeMetadataString(
      firstMetadataValue(
        metadata?.stagingBundleId,
        metadata?.staging_bundle_id,
      ),
    ),
    stagingSelection: normalizeMetadataSelection(
      firstMetadataValue(
        metadata?.stagingSelection,
        metadata?.staging_selection,
      ),
    ),
    verificationPending: normalizeMetadataBoolean(
      firstMetadataValue(
        metadata?.verificationPending,
        metadata?.verification_pending,
      ),
    ),
  };
}

function isMetadataActiveBundle(
  metadataState: {
    stableBundleId: string | null;
    stagingBundleId: string | null;
  },
  bundleId: string,
) {
  return (
    metadataState.stagingBundleId === bundleId ||
    metadataState.stableBundleId === bundleId
  );
}

function isExpectedMetadataStateReached(
  metadataState: {
    stableBundleId: string | null;
    stagingBundleId: string | null;
    verificationPending: boolean | null;
    stagingSelection: MetadataSelection | null;
  },
  bundleId: string,
  verificationPending: boolean,
  releaseId?: string,
) {
  if (metadataState.stagingBundleId !== bundleId) {
    return false;
  }

  if (
    releaseId !== undefined &&
    metadataState.stagingSelection?.releaseId !== releaseId
  ) {
    return false;
  }

  if (metadataState.verificationPending === verificationPending) {
    return true;
  }

  return verificationPending && metadataState.verificationPending === false;
}

function isExpectedCrashRecoveryReached(
  metadataState: {
    stagingBundleId: string | null;
    verificationPending: boolean | null;
  },
  launchReportState: {
    fromBundleId: string | null;
    status: string | null;
    toBundleId: string | null;
  },
  crashedBundleId: string,
  stableBundleId: string | undefined,
) {
  return (
    stableBundleId !== undefined &&
    metadataState.stagingBundleId === stableBundleId &&
    metadataState.verificationPending === false &&
    launchReportState.status === "RECOVERED" &&
    launchReportState.fromBundleId === crashedBundleId &&
    launchReportState.toBundleId === stableBundleId
  );
}

function formatObservedMetadataState(details: {
  stagingBundleId: string | null;
  verificationPending: boolean | null;
}) {
  return [
    `Observed stagingBundleId=${String(details.stagingBundleId)}`,
    `verificationPending=${String(details.verificationPending)}`,
  ].join(" and ");
}

function createWaitForMetadataTimeoutError(args: {
  attempts: number;
  bundleId: string;
  crashHistory: JsonSnapshot;
  launchReport: JsonSnapshot;
  metadata: JsonSnapshot;
  verificationPending: boolean;
}) {
  const observedState = getMetadataState(args.metadata.value);
  const nativeLogs = readHotUpdaterNativeLogs();
  const nativeLogPath = writeResultDiagnosticFile(
    "wait-for-metadata-native.log",
    nativeLogs,
  );
  const nativeLogTail = nativeLogs.split("\n").filter(Boolean).slice(-30);
  const signatureFailure = nativeLogTail.find((line) =>
    /signature verification failed|SIGNATURE_VERIFICATION_FAILED/i.test(line),
  );
  const message = [
    "Timed out waiting for metadata state.",
    `Expected stagingBundleId=${args.bundleId} and verificationPending=${String(args.verificationPending)}.`,
    `${formatObservedMetadataState(observedState)}.`,
    ...(signatureFailure ? [`Native failure: ${signatureFailure}`] : []),
    `Metadata path: ${args.metadata.path}`,
    `Native log path: ${nativeLogPath}`,
  ].join("\n");

  return createEndpointError(message, {
    attempts: args.attempts,
    expected: {
      bundleId: args.bundleId,
      verificationPending: args.verificationPending,
    },
    observed: {
      crashHistory: args.crashHistory,
      launchReport: args.launchReport,
      metadata: args.metadata,
      metadataState: observedState,
      nativeLogPath,
      nativeLogTail,
    },
    platform: fixtureSession.platform,
  });
}

function createWaitForMetadataResetTimeoutError(args: {
  attempts: number;
  crashHistory: JsonSnapshot;
  launchReport: JsonSnapshot;
  metadata: JsonSnapshot;
}) {
  const observedState = getMetadataState(args.metadata.value);
  const message = [
    "Timed out waiting for metadata reset state.",
    "Expected stableBundleId=null and verificationPending=false/null.",
    `Observed stableBundleId=${String(observedState.stableBundleId)} and ${formatObservedMetadataState(observedState)}.`,
    `Metadata path: ${args.metadata.path}`,
  ].join("\n");

  return createEndpointError(message, {
    attempts: args.attempts,
    expected: {
      stableBundleId: null,
      verificationPending: "false/null",
    },
    observed: {
      crashHistory: args.crashHistory,
      launchReport: args.launchReport,
      metadata: args.metadata,
      metadataState: observedState,
    },
    platform: fixtureSession.platform,
  });
}

function readIosWaitForMetadataDiagnostics(instance: AppInstance = "main") {
  const storePath = ensureStorePath(instance);
  return {
    crashHistory: readOptionalJsonSnapshot(
      path.join(storePath, "crashed-history.json"),
    ),
    launchReport: readOptionalJsonSnapshot(
      path.join(storePath, "launch-report.json"),
    ),
    metadata: readOptionalJsonSnapshot(path.join(storePath, "metadata.json")),
  };
}

function readIosMetadataSnapshot(instance: AppInstance = "main") {
  return readOptionalJsonSnapshot(
    path.join(ensureStorePath(instance), "metadata.json"),
  );
}

function readAndroidStoreSnapshot(
  remoteFileName: string,
  localFileName: string,
  instance: AppInstance = "main",
) {
  const storePath = ensureStorePath(instance);
  const remotePath = `${storePath}/${remoteFileName}`;
  const localPath = path.join(
    fixtureSession.resultsDir,
    instanceFileName(instance, localFileName),
  );

  if (!copyAndroidFileIfExists(remotePath, localPath)) {
    return {
      exists: false,
      path: remotePath,
      readError: null,
      value: null,
    } satisfies JsonSnapshot;
  }

  const localSnapshot = readOptionalJsonSnapshot(localPath);
  return {
    ...localSnapshot,
    path: remotePath,
  };
}

function androidRecoveryLaunchReportPath(
  args: {
    crashedBundleId?: string;
    stableBundleId?: string;
  } = {},
) {
  if (args.crashedBundleId && args.stableBundleId) {
    const artifactNames = createCrashRecoveryArtifactNames({
      crashedBundleId: args.crashedBundleId,
      stableBundleId: args.stableBundleId,
    });
    return path.join(fixtureSession.resultsDir, artifactNames.launchReport);
  }

  return path.join(fixtureSession.resultsDir, "recovery-launch-report.json");
}

function readAndroidMetadataSnapshot(
  localFileName: string,
  instance: AppInstance = "main",
) {
  return readAndroidStoreSnapshot("metadata.json", localFileName, instance);
}

function readAndroidWaitForMetadataDiagnostics(instance: AppInstance = "main") {
  return {
    crashHistory: readAndroidStoreSnapshot(
      "crashed-history.json",
      "wait-for-metadata-crashed-history.json",
      instance,
    ),
    launchReport: readAndroidStoreSnapshot(
      "launch-report.json",
      "wait-for-metadata-launch-report.json",
      instance,
    ),
    metadata: readAndroidMetadataSnapshot(
      "wait-for-metadata-metadata.json",
      instance,
    ),
  };
}

function readWaitForMetadataDiagnostics(instance: AppInstance = "main") {
  return fixtureSession.platform === "ios"
    ? readIosWaitForMetadataDiagnostics(instance)
    : readAndroidWaitForMetadataDiagnostics(instance);
}

function readBundleFileSnapshot(bundleId: string) {
  const bundleFileName =
    fixtureSession.platform === "ios"
      ? "index.ios.bundle"
      : "index.android.bundle";
  const storePath = ensureStorePath();

  if (fixtureSession.platform === "ios") {
    const bundleFilePath = path.join(storePath, bundleId, bundleFileName);
    return {
      exists: fs.existsSync(bundleFilePath),
      path: bundleFilePath,
    };
  }

  const remotePath = `${storePath}/${bundleId}/${bundleFileName}`;

  return {
    exists: androidFileExists(remotePath),
    path: remotePath,
  };
}

function readBundleManifestSnapshot(bundleId: string) {
  if (fixtureSession.platform === "ios") {
    return readOptionalJsonSnapshot(
      path.join(ensureStorePath(), bundleId, "manifest.json"),
    );
  }

  return readAndroidStoreSnapshot(
    `${bundleId}/manifest.json`,
    `bundle-${bundleId}-manifest.json`,
  );
}

function getManifestAssetFileHash(manifest: JsonSnapshot, assetPath: string) {
  const assets = manifest.value?.assets;
  if (!assets || typeof assets !== "object" || Array.isArray(assets)) {
    return null;
  }

  const asset = (assets as Record<string, unknown>)[assetPath];
  if (!asset || typeof asset !== "object" || Array.isArray(asset)) {
    return null;
  }

  const fileHash = (asset as { fileHash?: unknown }).fileHash;
  return typeof fileHash === "string" && fileHash.length > 0 ? fileHash : null;
}

/**
 * The manifest path of an asset a scenario names by its path in a React
 * Native bundle. Where the manifest names an image after its contents, the
 * image is the one whose hash matches the fixture the bundle's deploy wrote.
 */
function resolveManifestAssetPath(
  assetPath: string,
  bundleId: string,
  manifest: JsonSnapshot,
) {
  if (appFixture.imageManifestPaths === "content") {
    const fileHash = fixtureSession.deployedBundles.findLast(
      (record) => record.bundleId === bundleId,
    )?.fixtureImageHashes[assetPath];
    const assets = manifest.value?.assets;
    if (
      fileHash === undefined ||
      !assets ||
      typeof assets !== "object" ||
      Array.isArray(assets)
    ) {
      return assetPath;
    }
    return (
      Object.keys(assets).find(
        (manifestPath) =>
          getManifestAssetFileHash(manifest, manifestPath) === fileHash,
      ) ?? assetPath
    );
  }
  if (fixtureSession.platform === "ios") {
    return assetPath;
  }

  return (
    MULTI_ASSET_FIXTURES.find((fixture) => fixture.manifestPath === assetPath)
      ?.androidManifestPath ?? assetPath
  );
}

function readIosBundleAssetFileHash(bundleId: string, assetPath: string) {
  const filePath = path.join(ensureStorePath(), bundleId, assetPath);
  if (!fs.existsSync(filePath)) {
    return {
      exists: false,
      fileHash: null,
      path: filePath,
      readError: null,
    };
  }

  try {
    const fileHash = createHash("sha256")
      .update(fs.readFileSync(filePath))
      .digest("hex");
    return {
      exists: true,
      fileHash,
      path: filePath,
      readError: null,
    };
  } catch (error) {
    return {
      exists: true,
      fileHash: null,
      path: filePath,
      readError: error instanceof Error ? error.message : String(error),
    };
  }
}

function readAndroidBundleAssetFileHash(bundleId: string, assetPath: string) {
  const remotePath = `${ensureStorePath()}/${bundleId}/${assetPath}`;
  const result = readUntilComplete(
    () => readAndroidFileBuffer(remotePath),
    readAndroidFileByteSize(remotePath),
    waitSync,
  );
  if (!result.fileBuffer) {
    return {
      exists: false,
      fileHash: null,
      path: remotePath,
      readError: result.readError,
    };
  }

  const fileBuffer = result.fileBuffer;
  const fileHash = createHash("sha256").update(fileBuffer).digest("hex");

  return {
    exists: true,
    fileHash,
    path: remotePath,
    readError: result.readError,
  };
}

/** The file's size on the device, or null when it can't be read. */
function readAndroidFileByteSize(remotePath: string): number | null {
  const result = spawnSync(
    "adb",
    [
      "-s",
      deviceId as string,
      "shell",
      "run-as",
      fixtureSession.appId,
      "stat",
      "-c",
      "%s",
      androidRunAsReadablePath(remotePath),
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  const size = result.status === 0 ? Number(result.stdout.trim()) : Number.NaN;
  return Number.isSafeInteger(size) ? size : null;
}

function readBundleAssetFileHash(bundleId: string, assetPath: string) {
  return fixtureSession.platform === "ios"
    ? readIosBundleAssetFileHash(bundleId, assetPath)
    : readAndroidBundleAssetFileHash(bundleId, assetPath);
}

/**
 * The built-in assets the device's resolver copied, by path. On Android a
 * re-encoded PNG keeps its packaged bytes, which native checks against the
 * APK; this test evidence only names them.
 */
function readBuiltInLocators(): Record<string, string> {
  if (fixtureSession.platform === "ios") return {};
  const locators = readAndroidStoreSnapshot(
    "builtin-index-v1.json",
    "builtin-index-v1.json",
  ).value?.locators;
  if (!locators || typeof locators !== "object" || Array.isArray(locators)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(locators).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

function readBundleAssetsStoredEvidence(args: {
  assetPaths: string[];
  bundleId: string;
}) {
  const manifest = readBundleManifestSnapshot(args.bundleId);
  const builtInLocators = readBuiltInLocators();
  const assets = args.assetPaths.map((assetPath) => {
    const manifestAssetPath = resolveManifestAssetPath(
      assetPath,
      args.bundleId,
      manifest,
    );
    const expectedHash = getManifestAssetFileHash(manifest, manifestAssetPath);
    const assetFile = readBundleAssetFileHash(args.bundleId, manifestAssetPath);
    // Re-encoded by the release build: packaged bytes, from the APK.
    const builtInEquivalent =
      fixtureSession.platform === "android" &&
      expectedHash !== null &&
      assetFile.fileHash !== expectedHash &&
      typeof builtInLocators[manifestAssetPath] === "string";

    return {
      assetFile,
      assetPath: manifestAssetPath,
      builtInEquivalent,
      expectedHash,
      ok:
        expectedHash !== null &&
        assetFile.exists &&
        assetFile.readError === null &&
        (assetFile.fileHash === expectedHash || builtInEquivalent),
      requestedAssetPath: assetPath,
    };
  });
  const ok =
    manifest.exists &&
    manifest.readError === null &&
    assets.every((asset) => asset.ok);

  return {
    assets,
    bundleId: args.bundleId,
    manifest,
    ok,
  };
}

function readMultipleAssetsReplacementEvidence(args: {
  assetPaths: string[];
  bundleId: string;
  previousBundleId: string;
}) {
  const previousManifest = readBundleManifestSnapshot(args.previousBundleId);
  const currentManifest = readBundleManifestSnapshot(args.bundleId);
  const assets = args.assetPaths.map((assetPath) => {
    // A manifest that names an image after its contents names a changed
    // image anew, so each Bundle has its own path.
    const previousAssetPath = resolveManifestAssetPath(
      assetPath,
      args.previousBundleId,
      previousManifest,
    );
    const manifestAssetPath = resolveManifestAssetPath(
      assetPath,
      args.bundleId,
      currentManifest,
    );
    const previousHash = getManifestAssetFileHash(
      previousManifest,
      previousAssetPath,
    );
    const currentHash = getManifestAssetFileHash(
      currentManifest,
      manifestAssetPath,
    );
    const assetFile = readBundleAssetFileHash(args.bundleId, manifestAssetPath);

    return {
      assetFile,
      assetPath: manifestAssetPath,
      previousAssetPath,
      currentHash,
      ok:
        previousHash !== null &&
        currentHash !== null &&
        previousHash !== currentHash &&
        assetFile.exists &&
        assetFile.readError === null &&
        assetFile.fileHash === currentHash,
      previousHash,
      requestedAssetPath: assetPath,
    };
  });
  const ok =
    previousManifest.exists &&
    previousManifest.readError === null &&
    currentManifest.exists &&
    currentManifest.readError === null &&
    assets.every((asset) => asset.ok);

  return {
    assets,
    bundleId: args.bundleId,
    currentManifest,
    ok,
    previousBundleId: args.previousBundleId,
    previousManifest,
  };
}

function readFirstOtaManifestState(bundleId: string) {
  const diagnostics = readWaitForMetadataDiagnostics();
  const metadataState = getMetadataState(diagnostics.metadata.value);
  const bundleFile = readBundleFileSnapshot(bundleId);
  const manifest = readBundleManifestSnapshot(bundleId);
  const assetPath = getPrimaryBundleAssetPath();
  const expectedHash = getManifestAssetFileHash(manifest, assetPath);
  const assetFile = readBundleAssetFileHash(bundleId, assetPath);

  return {
    assetFile,
    assetPath,
    bundleFile,
    diagnostics,
    expectedHash,
    manifest,
    metadataState,
  };
}

function getControllerReachableAppBaseUrl() {
  const url = new URL(fixtureSession.appBaseUrl);
  const androidReverseHostPort =
    fixtureSession.platform === "android"
      ? process.env.HOT_UPDATER_E2E_ANDROID_REVERSE_HOST_PORT
      : undefined;
  if (
    androidReverseHostPort &&
    /^\d+$/.test(androidReverseHostPort) &&
    isLoopbackHost(url.hostname)
  ) {
    url.hostname = "127.0.0.1";
    url.port = androidReverseHostPort;
  }
  if (
    url.hostname === "localhost" ||
    url.hostname === "10.0.2.2" ||
    url.hostname === "10.0.3.2"
  ) {
    url.hostname = "127.0.0.1";
  }
  return url.toString().replace(/\/+$/, "");
}

/** A page of bundles on the admin API: the provider answers once its database is migrated. */
function getControllerReachableProviderReadinessUrl({
  limit,
}: {
  readonly limit: number;
}) {
  const url = new URL(`${getControllerReachableAppBaseUrl()}/admin/bundles`);
  if (!isLoopbackHost(url.hostname)) {
    return null;
  }

  url.searchParams.set("platform", fixtureSession.platform);
  url.searchParams.set("limit", String(limit));
  url.hash = "";
  return url.toString();
}

function getLocalProviderReadinessUrls() {
  return PROVIDER_READY_BUNDLE_LIMITS.flatMap((limit) => {
    const url = getControllerReachableProviderReadinessUrl({ limit });
    return url === null ? [] : [url];
  });
}

function getAndroidControlDevicePort() {
  const port = Number.parseInt(
    process.env.HOT_UPDATER_E2E_ANDROID_CONTROL_DEVICE_PORT ?? "3107",
    10,
  );
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(
      "HOT_UPDATER_E2E_ANDROID_CONTROL_DEVICE_PORT must be a positive integer.",
    );
  }
  return port;
}

function getControlServerHostPort() {
  const port = Number.parseInt(
    process.env.PORT || process.env.HOT_UPDATER_E2E_CONTROL_PORT || "3107",
    10,
  );
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error("PORT must be a positive integer.");
  }
  return port;
}

function getAppReachableControlBaseUrl() {
  const port =
    fixtureSession.platform === "android"
      ? getAndroidControlDevicePort()
      : getControlServerHostPort();
  return `http://${appFixture.controlHost}:${port}`;
}

function getRuntimeConfigUrl() {
  return `${getAppReachableControlBaseUrl()}/e2e/runtime-config`;
}

async function patchEnvRuntimeConfigUrl() {
  const source = fs.existsSync(fixtureSession.envSourceFile)
    ? await fsPromises.readFile(fixtureSession.envSourceFile, "utf8")
    : "";
  const lines = source.split(/\r?\n/).filter((line) => {
    const trimmed = line.trim();
    return trimmed && !trimmed.startsWith(`${E2E_RUNTIME_CONFIG_URL_ENV_KEY}=`);
  });
  lines.push(`${E2E_RUNTIME_CONFIG_URL_ENV_KEY}=${getRuntimeConfigUrl()}`);
  await fsPromises.writeFile(
    fixtureSession.envSourceFile,
    `${lines.join("\n")}\n`,
  );
  logE2eFixture("runtime config url injected", {
    key: E2E_RUNTIME_CONFIG_URL_ENV_KEY,
    value: getRuntimeConfigUrl(),
  });
}

function getHotUpdaterAdminHeaders() {
  const adminToken = readHotUpdaterAdminToken();
  return adminToken ? { Authorization: `Bearer ${adminToken}` } : undefined;
}

function readHotUpdaterAdminToken() {
  return readHotUpdaterEnvValue("HOT_UPDATER_ADMIN_TOKEN");
}

function readHotUpdaterApiKey() {
  return readHotUpdaterEnvValue("HOT_UPDATER_API_KEY");
}

export function getHotUpdaterClientRequestHeaders() {
  const headers = new Headers();
  const apiKey = readHotUpdaterApiKey();
  if (apiKey) headers.set("x-api-key", apiKey);
  return headers;
}

function useFixtureCatalogEncoding(headers: Headers) {
  // The proxy and readiness probes must observe the same CDN cache entry.
  // CloudFront partitions catalogs by Accept-Encoding, and Node's default
  // encoding list for HTTPS can differ from the one sent by a device.
  headers.set("Accept-Encoding", "gzip");
  return headers;
}

function readHotUpdaterEnvValue(
  key: "HOT_UPDATER_API_KEY" | "HOT_UPDATER_ADMIN_TOKEN",
) {
  const envValue = process.env[key]?.trim();
  if (envValue) return envValue;

  if (!fs.existsSync(fixtureSession.envSourceFile)) {
    return null;
  }

  const source = fs.readFileSync(fixtureSession.envSourceFile, "utf8");
  for (const line of source.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const match = trimmed.match(new RegExp(`^${key}\\s*=\\s*(.*)$`));
    const value = match ? parseEnvTokenValue(match[1]).trim() : "";
    if (value) return value;
  }

  return null;
}

function parseEnvTokenValue(rawValue: string) {
  const value = rawValue.trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }

  const commentIndex = value.search(/\s#/);
  return commentIndex >= 0 ? value.slice(0, commentIndex).trim() : value;
}

async function waitForLocalProviderReady() {
  const urls = getLocalProviderReadinessUrls();
  if (urls.length === 0) {
    return;
  }

  let lastError: string | null = null;
  for (let attempt = 1; attempt <= PROVIDER_READY_WAIT_ATTEMPTS; attempt += 1) {
    let ready = true;
    for (const url of urls) {
      try {
        const response = await fetch(url, {
          headers: getHotUpdaterAdminHeaders(),
          signal: AbortSignal.timeout(PROVIDER_READY_HTTP_TIMEOUT_MS),
        });
        if (!response.ok) {
          ready = false;
          lastError = `${url} HTTP ${response.status}`;
          break;
        }
      } catch (error) {
        if (!(error instanceof Error)) {
          throw error;
        }
        ready = false;
        lastError = `${url} ${formatErrorMessage(error)}`;
        break;
      }
    }

    if (ready) {
      logE2eFixture("local provider ready", {
        attempt,
        platform: fixtureSession.platform,
        urls,
      });
      return;
    }

    if (attempt === 1 || attempt % 10 === 0) {
      logE2eFixture("local provider readiness pending", {
        attempt,
        lastError,
        platform: fixtureSession.platform,
        retryDelayMs: PROVIDER_READY_WAIT_DELAY_MS,
        urls,
      });
    }
    await sleep(PROVIDER_READY_WAIT_DELAY_MS);
  }

  throw new Error(
    `Timed out waiting for local provider ${urls.join(", ")}: ${lastError ?? "unknown error"}`,
  );
}

function getUrlPort(url: URL) {
  if (url.port) {
    return Number.parseInt(url.port, 10);
  }

  return url.protocol === "https:" ? 443 : 80;
}

function isLoopbackHost(hostname: string) {
  return hostname === "localhost" || hostname === "127.0.0.1";
}

function assertConfiguredBaseUrl() {
  try {
    const url = new URL(fixtureSession.appBaseUrl);
    if (!url.protocol || !url.hostname) {
      throw new Error("missing protocol or host");
    }
  } catch (error) {
    throw new Error(
      `HOT_UPDATER_E2E_APP_BASE_URL must be a valid absolute URL. Received ${JSON.stringify(fixtureSession.appBaseUrl)} (${formatErrorMessage(error)})`,
    );
  }
}

function getAndroidReversePorts() {
  const appBaseUrl = new URL(fixtureSession.appBaseUrl);
  if (!isLoopbackHost(appBaseUrl.hostname)) {
    return null;
  }

  const devicePort = getUrlPort(appBaseUrl);
  const hostPort = Number.parseInt(
    process.env.HOT_UPDATER_E2E_ANDROID_REVERSE_HOST_PORT ?? String(devicePort),
    10,
  );
  if (!Number.isInteger(hostPort) || hostPort <= 0) {
    throw new Error(
      "HOT_UPDATER_E2E_ANDROID_REVERSE_HOST_PORT must be a positive integer.",
    );
  }

  return { devicePort, hostPort };
}

function ensureAndroidReverse() {
  if (fixtureSession.platform !== "android") {
    return;
  }

  const reversePorts = getAndroidReversePorts();
  if (reversePorts === null) {
    return;
  }

  captureCommand("adb", [
    "-s",
    deviceId as string,
    "reverse",
    `tcp:${reversePorts.devicePort}`,
    `tcp:${reversePorts.hostPort}`,
  ]);
  logE2eFixture("android reverse ready", reversePorts);
}

function ensureAndroidControlReverse() {
  if (fixtureSession.platform !== "android") {
    return;
  }

  const devicePort = getAndroidControlDevicePort();
  const hostPort = getControlServerHostPort();
  captureCommand("adb", [
    "-s",
    deviceId as string,
    "reverse",
    `tcp:${devicePort}`,
    `tcp:${hostPort}`,
  ]);
  logE2eFixture("android control reverse ready", { devicePort, hostPort });
}

export function getHotUpdaterControlEnv() {
  const baseEnv = {
    ...RELEASE_BUNDLE_ENV,
    HOT_UPDATER_CONTROL_BASE_URL: getControllerReachableAppBaseUrl(),
  } satisfies NodeJS.ProcessEnv;

  return {
    ...baseEnv,
    NODE_OPTIONS: nodeOptionsForDeployChild(baseEnv),
  } satisfies NodeJS.ProcessEnv;
}

function nodeOptionsForDeployChild(env: NodeJS.ProcessEnv) {
  const existingOptions = (env.NODE_OPTIONS ?? "").split(/\s+/).filter(Boolean);
  if (
    existingOptions.some((option) =>
      NODE_MAX_OLD_SPACE_SIZE_PATTERN.test(option),
    )
  ) {
    return existingOptions.join(" ");
  }

  const configuredSize = Number.parseInt(
    env[DEPLOY_MAX_OLD_SPACE_SIZE_ENV_KEY] ?? "",
    10,
  );
  const maxOldSpaceSizeMb =
    Number.isFinite(configuredSize) && configuredSize > 0
      ? configuredSize
      : DEFAULT_DEPLOY_MAX_OLD_SPACE_SIZE_MB;

  return [...existingOptions, `--max-old-space-size=${maxOldSpaceSizeMb}`].join(
    " ",
  );
}

async function withHotUpdaterControlEnv<T>(callback: () => Promise<T>) {
  const hadControlBaseUrl = Object.prototype.hasOwnProperty.call(
    process.env,
    "HOT_UPDATER_CONTROL_BASE_URL",
  );
  const previousControlBaseUrl = process.env.HOT_UPDATER_CONTROL_BASE_URL;

  process.env.HOT_UPDATER_CONTROL_BASE_URL = getControllerReachableAppBaseUrl();

  try {
    return await callback();
  } finally {
    if (hadControlBaseUrl) {
      process.env.HOT_UPDATER_CONTROL_BASE_URL = previousControlBaseUrl;
    } else {
      delete process.env.HOT_UPDATER_CONTROL_BASE_URL;
    }
  }
}

function rewriteProxiedUpdatePath(pathname: string) {
  const proxyPrefix = "/hot-updater";
  const targetBase = new URL(getControllerReachableAppBaseUrl());
  const targetBasePath = targetBase.pathname.replace(/\/+$/, "");
  const suffix = pathname.startsWith(`${proxyPrefix}/`)
    ? pathname.slice(proxyPrefix.length + 1)
    : "";
  const segments = suffix.split("/").filter(Boolean);

  if (
    segments[0] === "release-catalogs" &&
    (segments[1] === "app-version" || segments[1] === "fingerprint") &&
    segments[3]
  ) {
    const channel = decodeChannelKey(decodeURIComponent(segments[3]));
    segments[3] = encodeChannelKey(
      !channelNamespace || channel.startsWith(`${channelNamespace}-`)
        ? channel
        : getFixtureChannel(channel),
    );
  }

  return `${targetBasePath}/${segments.join("/")}`;
}

let headlessTransfer: HeadlessTransfer | undefined;

export function prepareHeadlessTransfer(bundleId: string) {
  const pid = iosAppPid();
  if (fixtureSession.platform !== "ios" || !pid)
    throw new Error("Arm a headless transfer while the iOS app is running");
  headlessTransfer?.cancel();
  headlessTransfer = new HeadlessTransfer(bundleId, pid);
  return { nonce: headlessTransfer.nonce };
}

export function headlessDownload(
  nonce: string,
  sourcePid: string | null,
): Response {
  return (
    headlessTransfer?.download(nonce, sourcePid) ??
    new Response(null, { status: 404 })
  );
}

export async function waitForHeadlessDownload(bundleId: string) {
  const transfer = headlessTransfer;
  if (!transfer || transfer.bundleId !== bundleId)
    throw new FixtureAssertionError(
      "No background transfer was armed for the staged bundle",
    );
  const deadline = Date.now() + 45_000;
  while (!transfer.requested && Date.now() < deadline) await sleep(150);
  if (!transfer.requested)
    throw new FixtureAssertionError(
      "The foreground app never scheduled its background URLSession download",
    );
  return { nonce: transfer.nonce, originalPid: transfer.originalPid };
}

export function handleRuntimeConfig() {
  return {
    baseURL: `${getAppReachableControlBaseUrl()}/hot-updater`,
    channelNamespace,
    ...(headlessTransfer
      ? {
          headlessTransferURL: `${getAppReachableControlBaseUrl()}/e2e/headless-transfer/${headlessTransfer.nonce}`,
        }
      : {}),
    screenState: readE2eScreenStateSnapshot(),
    updateServerBaseURL: fixtureSession.appBaseUrl,
  };
}

function toAppReachableProxyUrl(
  url: string,
  metadata: Omit<RemoteAssetProxyTarget, "mintedAt" | "url">,
) {
  const targetId = randomUUID();
  remoteAssetProxyTargets.set(targetId, {
    ...metadata,
    mintedAt: Date.now(),
    url,
  });
  return `${getAppReachableControlBaseUrl()}/e2e/proxy-url/${targetId}`;
}

function rewriteRemoteAssetUrl(
  value: unknown,
  metadata: Omit<RemoteAssetProxyTarget, "mintedAt" | "url">,
): unknown {
  if (typeof value !== "string") {
    return value;
  }

  const url = resolveRemoteAssetUrl(value);
  return url === null ? value : toAppReachableProxyUrl(url, metadata);
}

/**
 * The upstream URL the proxy fetches for an asset URL an update response
 * names: an absolute URL, or a client-relative storage path on the update
 * server. Null for any other value, which the proxy passes on unchanged.
 */
function resolveRemoteAssetUrl(value: string) {
  if (/^https?:\/\//.test(value)) return value;
  if (value.startsWith("/storage/")) {
    return `${getControllerReachableAppBaseUrl()}/${value.slice(1)}`;
  }
  return null;
}

function compressionOf(file: object): { compression?: string } {
  const compression = (file as { compression?: unknown }).compression;
  return typeof compression === "string" ? { compression } : {};
}

function rewriteUpdateInfoAssetUrls(payload: unknown): unknown {
  if (!payload || typeof payload !== "object") {
    return payload;
  }

  const updateInfo = payload as {
    archiveUrl?: unknown;
    assets?: Record<string, unknown>;
    manifestUrl?: unknown;
  };

  const rewritten: typeof updateInfo = {
    ...updateInfo,
    archiveUrl: rewriteRemoteAssetUrl(updateInfo.archiveUrl, {
      kind: "archive",
    }),
    manifestUrl: rewriteRemoteAssetUrl(updateInfo.manifestUrl, {
      kind: "manifest",
    }),
  };

  if (updateInfo.assets && typeof updateInfo.assets === "object") {
    rewritten.assets = Object.fromEntries(
      Object.entries(updateInfo.assets).map(([assetPath, asset]) => {
        if (!asset || typeof asset !== "object") {
          return [assetPath, asset];
        }

        const assetInfo = asset as {
          file?: { url?: unknown };
          patch?: { patchUrl?: unknown };
        };
        const file =
          assetInfo.file && typeof assetInfo.file === "object"
            ? {
                ...assetInfo.file,
                url: rewriteRemoteAssetUrl(assetInfo.file.url, {
                  assetPath,
                  ...compressionOf(assetInfo.file),
                  kind: "file",
                }),
              }
            : assetInfo.file;
        const patch =
          assetInfo.patch && typeof assetInfo.patch === "object"
            ? {
                ...assetInfo.patch,
                patchUrl: rewriteRemoteAssetUrl(assetInfo.patch.patchUrl, {
                  assetPath,
                  kind: "patch",
                }),
              }
            : assetInfo.patch;

        return [assetPath, { ...assetInfo, file, patch }];
      }),
    );
  }
  const v2Patch = (payload as { patch?: { assetPath?: unknown } }).patch;
  if (v2Patch && typeof v2Patch === "object") {
    (rewritten as { patch?: unknown }).patch = {
      ...v2Patch,
      patchUrl: rewriteRemoteAssetUrl(
        (v2Patch as { patchUrl?: unknown }).patchUrl,
        {
          ...(typeof v2Patch.assetPath === "string"
            ? { assetPath: v2Patch.assetPath }
            : {}),
          kind: "patch",
        },
      ),
    };
  }
  const files = (payload as { files?: unknown }).files;
  if (files && typeof files === "object" && !Array.isArray(files)) {
    (rewritten as { files?: unknown }).files = Object.fromEntries(
      Object.entries(files as Record<string, unknown>).map(
        ([assetPath, file]) => [
          assetPath,
          file && typeof file === "object"
            ? {
                ...file,
                url: rewriteRemoteAssetUrl((file as { url?: unknown }).url, {
                  assetPath,
                  ...compressionOf(file),
                  kind: "file",
                }),
              }
            : file,
        ],
      ),
    );
  }
  if (!archiveAvailable) {
    delete rewritten.archiveUrl;
  }

  return rewritten;
}

function rewriteReleaseCatalogScope(
  payload: unknown,
  requestPathname: string,
): unknown {
  if (!payload || typeof payload !== "object") return payload;

  const segments = requestPathname.split("/").filter(Boolean);
  if (
    segments[0] !== "hot-updater" ||
    segments[1] !== "release-catalogs" ||
    (segments[2] !== "app-version" && segments[2] !== "fingerprint") ||
    (segments[3] !== "ios" && segments[3] !== "android") ||
    !segments[4] ||
    !segments[5]
  ) {
    return payload;
  }

  const catalogId = Reflect.get(payload, "catalogId");
  if (typeof catalogId !== "string" || catalogId.length === 0) {
    return payload;
  }

  const channelKey = decodeURIComponent(segments[4]);
  const scopeKey = createReleaseCatalogScopeKey(
    segments[2] === "app-version"
      ? {
          channelKey,
          platform: segments[3],
          strategy: "APP_VERSION",
        }
      : {
          channelKey,
          fingerprintHash: decodeURIComponent(segments[5]),
          platform: segments[3],
          strategy: "FINGERPRINT",
        },
  );

  return { ...payload, scopeKey };
}

function summarizeUpdateInfoPayload(payload: unknown) {
  if (!payload || typeof payload !== "object") {
    return { kind: typeof payload };
  }

  const updateInfo = payload as {
    archiveUrl?: unknown;
    artifactProtocolVersion?: unknown;
    assets?: Record<string, unknown> | null;
    id?: unknown;
    manifestUrl?: unknown;
    status?: unknown;
  };
  const appReachableBaseUrl = getAppReachableControlBaseUrl();
  const assetEntries =
    updateInfo.assets && typeof updateInfo.assets === "object"
      ? Object.values(updateInfo.assets)
      : [];
  const assetUrlCount = assetEntries.filter((asset) => {
    if (!asset || typeof asset !== "object") {
      return false;
    }

    const file = (asset as { file?: { url?: unknown } }).file;
    return typeof file?.url === "string";
  }).length;
  const proxiedAssetUrlCount = assetEntries.filter((asset) => {
    if (!asset || typeof asset !== "object") {
      return false;
    }

    const file = (asset as { file?: { url?: unknown } }).file;
    return (
      typeof file?.url === "string" && file.url.startsWith(appReachableBaseUrl)
    );
  }).length;

  return {
    archiveUrlPresent: typeof updateInfo.archiveUrl === "string",
    archiveUrlProxied:
      typeof updateInfo.archiveUrl === "string" &&
      updateInfo.archiveUrl.startsWith(appReachableBaseUrl),
    artifactProtocolVersion: updateInfo.artifactProtocolVersion ?? null,
    assetUrlCount,
    id: typeof updateInfo.id === "string" ? updateInfo.id : null,
    manifestUrlPresent: typeof updateInfo.manifestUrl === "string",
    manifestUrlProxied:
      typeof updateInfo.manifestUrl === "string" &&
      updateInfo.manifestUrl.startsWith(appReachableBaseUrl),
    proxiedAssetUrlCount,
    status: typeof updateInfo.status === "string" ? updateInfo.status : null,
  };
}

function captureArtifactSelection(pathname: string, payload: unknown) {
  if (!payload || typeof payload !== "object") return;
  const filesMatch = pathname.match(
    /^\/hot-updater\/artifacts\/v2\/([^/]+)\/files\/?$/,
  );
  if (filesMatch) {
    captureArtifactFiles(filesMatch[1]!, payload);
    return;
  }
  const match = pathname.match(
    /^\/hot-updater\/artifacts\/v[12]\/([^/]+)\/from\/([^/]+)\/?$/,
  );
  if (!match) {
    return;
  }

  let targetBundleId: string;
  let currentBundleId: string;
  try {
    targetBundleId = decodeURIComponent(match[1]!);
    currentBundleId = decodeURIComponent(match[2]!);
  } catch {
    return;
  }

  const artifact = payload as {
    archiveUrl?: unknown;
    artifactProtocolVersion?: unknown;
    assets?: unknown;
    manifestFileHash?: unknown;
    manifestUrl?: unknown;
    patch?: { assetPath?: unknown; patchUrl?: unknown };
  };
  const v2Patch =
    typeof artifact.patch?.assetPath === "string" &&
    typeof artifact.patch.patchUrl === "string"
      ? [
          {
            fileUrl: null,
            patchUrl: artifact.patch.patchUrl,
            path: artifact.patch.assetPath,
          },
        ]
      : [];
  const assetsPresent =
    artifact.assets !== undefined && artifact.assets !== null;
  const assetEntries =
    assetsPresent &&
    typeof artifact.assets === "object" &&
    !Array.isArray(artifact.assets)
      ? Object.values(artifact.assets as Record<string, unknown>)
      : [];

  capturedArtifactSelections.push({
    archiveUrl:
      typeof artifact.archiveUrl === "string" ? artifact.archiveUrl : null,
    assets: Object.entries(
      (artifact.assets ?? {}) as Record<
        string,
        {
          file?: { url?: unknown };
          patch?: { patchUrl?: unknown };
        }
      >,
    )
      .flatMap(([path, asset]) => {
        if (typeof asset?.file?.url !== "string") return [];
        return [
          {
            fileUrl: asset.file.url,
            patchUrl:
              typeof asset.patch?.patchUrl === "string"
                ? asset.patch.patchUrl
                : null,
            path,
          },
        ];
      })
      .concat(v2Patch),
    filesRequests: 0,
    artifactProtocolVersion:
      typeof artifact.artifactProtocolVersion === "number"
        ? artifact.artifactProtocolVersion
        : null,
    assetCount: assetEntries.length,
    assetFileCount: assetEntries.filter(
      (entry) =>
        entry !== null &&
        typeof entry === "object" &&
        Reflect.get(entry, "file") !== undefined,
    ).length,
    assetPatchCount: assetEntries.filter(
      (entry) =>
        entry !== null &&
        typeof entry === "object" &&
        Reflect.get(entry, "patch") !== undefined,
    ).length,
    assetsPresent,
    currentBundleId,
    manifestFileHashPresent: typeof artifact.manifestFileHash === "string",
    manifestUrlPresent: typeof artifact.manifestUrl === "string",
    targetBundleId,
  });
}

/** Adds a files response's URLs to the target's latest artifact selection. */
function captureArtifactFiles(encodedBundleId: string, payload: unknown) {
  let targetBundleId: string;
  try {
    targetBundleId = decodeURIComponent(encodedBundleId);
  } catch {
    return;
  }
  const index = capturedArtifactSelections.findLastIndex(
    (entry) => entry.targetBundleId === targetBundleId,
  );
  const files = (payload as { files?: unknown }).files;
  if (index < 0 || !files || typeof files !== "object") return;
  const selection = capturedArtifactSelections[index]!;
  const resolved = Object.entries(files as Record<string, { url?: unknown }>)
    .filter(([, file]) => typeof file?.url === "string")
    .map(([path, file]) => [path, file.url as string] as const);
  const resolvedPaths = new Set(resolved.map(([path]) => path));
  capturedArtifactSelections[index] = {
    ...selection,
    assets: [
      ...selection.assets.map((asset) =>
        resolvedPaths.has(asset.path)
          ? {
              ...asset,
              fileUrl: resolved.find(([path]) => path === asset.path)![1],
            }
          : asset,
      ),
      ...resolved
        .filter(
          ([path]) => !selection.assets.some((asset) => asset.path === path),
        )
        .map(([path, fileUrl]) => ({ fileUrl, patchUrl: null, path })),
    ],
    filesRequests: selection.filesRequests + 1,
  };
}

function classifyProxiedUpdatePath(pathname: string) {
  if (pathname.includes("/release-catalogs/")) return "catalog" as const;
  // Artifact protocol v2's files requests, which follow an artifact request.
  if (/\/artifacts\/v2\/[^/]+\/files\/?$/.test(pathname)) {
    return "files" as const;
  }
  if (pathname.includes("/artifacts/")) return "artifact" as const;
  return "other" as const;
}

function recordProxyRequest(
  kind: keyof typeof proxyRequestCounts,
  path: string,
) {
  proxyRequestCounts[kind] += 1;
  proxyPathCounts.set(path, (proxyPathCounts.get(path) ?? 0) + 1);
}

function capturedResponse(response: CapturedProxyResponse) {
  return new Response(response.body, {
    headers: response.headers,
    status: response.status,
    statusText: response.statusText,
  });
}

function selectCapturedCatalog(pathname: string) {
  const generations = capturedCatalogResponses.get(pathname);
  if (generations === undefined || generations.size === 0) return null;
  if (catalogProxyMode === "replay") {
    return replayCatalogGeneration === null
      ? null
      : (generations.get(replayCatalogGeneration) ?? null);
  }
  if (catalogProxyMode === "freeze") {
    return (
      [...generations.entries()].toSorted(
        ([left], [right]) => right - left,
      )[0]?.[1] ?? null
    );
  }
  return null;
}

function captureCatalogResponse(
  pathname: string,
  response: Response,
  body: string,
) {
  let generation: unknown;
  try {
    generation = (JSON.parse(body) as { generation?: unknown }).generation;
  } catch {
    return;
  }
  if (typeof generation !== "number" || !Number.isSafeInteger(generation)) {
    return;
  }
  const generations =
    capturedCatalogResponses.get(pathname) ??
    new Map<number, CapturedProxyResponse>();
  generations.set(generation, {
    body,
    headers: [...headersForApp(response.headers).entries()],
    status: response.status,
    statusText: response.statusText,
  });
  capturedCatalogResponses.set(pathname, generations);
}

/**
 * Fetches an upstream response and keeps it for the app's request. The body
 * is already decoded, so its encoding and length headers are dropped.
 */
async function prefetchUpstreamResponse(url: string, headers?: Headers) {
  const response = await fetch(url, { headers, method: "GET" });
  if (!response.ok) {
    throw createEndpointError("Upstream response to prefetch was not served", {
      status: response.status,
      target: url,
    });
  }
  const kept = new Headers(response.headers);
  kept.delete("content-encoding");
  kept.delete("content-length");
  const entry: PrefetchedResponse = {
    body: new Uint8Array(await response.arrayBuffer()),
    headers: [...kept.entries()],
    status: response.status,
    statusText: response.statusText,
  };
  prefetchedResponses.set(url, entry);
  return entry;
}

/** The prefetched response for a whole-body GET of an upstream URL, if any. */
function takePrefetchedResponse(url: string, request: Request) {
  if (request.method !== "GET" || request.headers.has("range")) return null;
  const entry = prefetchedResponses.get(url);
  if (!entry) return null;
  prefetchedResponsesServed += 1;
  logE2eFixture("served prefetched response", {
    bytes: entry.body.byteLength,
    source: new URL(request.url).pathname,
  });
  return new Response(entry.body.slice(), {
    headers: entry.headers,
    status: entry.status,
    statusText: entry.statusText,
  });
}

/**
 * Fetches the artifact response of an update from one Bundle to another, and
 * the manifest and archive it names, so the proxy serves the app's requests
 * for them from memory. iOS suspends an app soon after it leaves the
 * foreground: a download the app starts then reaches the background session,
 * and its injected failure reaches the app, before that only if no backend
 * round trip stands in the way.
 */
async function prefetchUpdateArtifact(input: {
  currentBundleId: string;
  targetBundleId: string;
}) {
  const targetUrl = new URL(getControllerReachableAppBaseUrl());
  targetUrl.pathname = rewriteProxiedUpdatePath(
    `/hot-updater/artifacts/v2/${encodeURIComponent(input.targetBundleId)}/from/${encodeURIComponent(input.currentBundleId)}`,
  );
  targetUrl.search = "";
  targetUrl.hash = "";
  const artifact = await prefetchUpstreamResponse(
    targetUrl.toString(),
    getHotUpdaterClientRequestHeaders(),
  );
  const payload = JSON.parse(new TextDecoder().decode(artifact.body)) as {
    archiveUrl?: unknown;
    manifestUrl?: unknown;
  };
  const assetUrls = [payload.manifestUrl, payload.archiveUrl].map((value) =>
    typeof value === "string" ? resolveRemoteAssetUrl(value) : null,
  );
  if (assetUrls.some((url) => url === null)) {
    throw createEndpointError(
      "The artifact response names no manifest and archive to prefetch",
      input,
    );
  }
  for (const url of assetUrls) await prefetchUpstreamResponse(url!);
  logE2eFixture("prefetched update artifact", {
    ...input,
    responses: assetUrls.length + 1,
  });
  return { prefetchedResponses: assetUrls.length + 1 };
}

export function startPrefetchUpdateArtifactJob(input: {
  currentBundleId: string;
  targetBundleId: string;
}) {
  return createJob(() => prefetchUpdateArtifact(input));
}

function summarizeArchiveInterruption(entry: ArchiveInterruption | undefined) {
  return {
    bytes: entry?.body.byteLength ?? 0,
    interruptions: entry?.interruptions ?? 0,
    resumes: entry?.resumes ?? 0,
  };
}

export function handleProxyState() {
  return {
    updateServerUnreachable,
    archiveAvailable,
    archiveFailureMode,
    archiveFailuresRemaining,
    archiveInterruptions: Object.fromEntries(
      [...archiveInterruptions].map(([pathname, entry]) => [
        pathname,
        summarizeArchiveInterruption(entry),
      ]),
    ),
    artifactFailuresRemaining,
    corruptPlatformBundle,
    capturedArtifactSelections: [...capturedArtifactSelections],
    capturedCatalogGenerations: Object.fromEntries(
      [...capturedCatalogResponses].map(([pathname, generations]) => [
        pathname,
        [...generations.keys()].toSorted((left, right) => left - right),
      ]),
    ),
    catalogProxyMode,
    delays: {
      artifactMs: artifactResponseDelayMs,
      catalogMs: catalogResponseDelayMs,
      manifestMs: manifestResponseDelayMs,
    },
    expiredLinkRequests: [...expiredLinkRequests],
    linkLifetimeMs: remoteLinkLifetimeMs,
    pathCardinality: proxyPathCounts.size,
    pathCounts: Object.fromEntries(proxyPathCounts),
    prefetched: {
      responses: prefetchedResponses.size,
      served: prefetchedResponsesServed,
    },
    requestCounts: { ...proxyRequestCounts },
    remoteTransfers: [...remoteAssetProxyTargets].map(([targetId, target]) => {
      const proxyPath = `/e2e/proxy-url/${targetId}`;
      return {
        assetPath: target.assetPath ?? null,
        kind: target.kind,
        proxyPath,
        ...(remoteAssetTransfers.get(proxyPath) ?? {
          bytes: 0,
          requests: 0,
        }),
      };
    }),
    assetTransfers: Object.fromEntries(remoteAssetTransfers),
    replayCatalogGeneration,
  };
}

export function handleConfigureProxy(input: {
  updateServerUnreachable?: boolean;
  archiveAvailable?: boolean;
  archiveFailureMode?: ArchiveFailureMode | null;
  archiveFailures?: number;
  artifactDelayMs?: number;
  artifactFailures?: number;
  catalogDelayMs?: number;
  catalogMode?: "freeze" | "live" | "replay";
  corruptPlatformBundle?: boolean;
  holdArtifacts?: boolean;
  linkLifetimeMs?: number | null;
  manifestDelayMs?: number;
  replayGeneration?: number | null;
  reset?: boolean;
}) {
  if (input.reset) {
    expiredLinkRequests.length = 0;
    manifestResponseDelayMs = 0;
    remoteLinkLifetimeMs = null;
    proxyRequestCounts.artifact = 0;
    proxyRequestCounts.catalog = 0;
    proxyRequestCounts.files = 0;
    proxyRequestCounts.other = 0;
    proxyPathCounts.clear();
    capturedArtifactSelections.length = 0;
    remoteAssetTransfers.clear();
    capturedCatalogResponses.clear();
    artifactFailuresRemaining = 0;
    corruptPlatformBundle = false;
    archiveAvailable = true;
    archiveFailureMode = null;
    archiveFailuresRemaining = 0;
    archiveInterruptions.clear();
    prefetchedResponses.clear();
    prefetchedResponsesServed = 0;
    updateServerUnreachable = false;
  }
  if (input.updateServerUnreachable !== undefined) {
    updateServerUnreachable = input.updateServerUnreachable;
  }
  if (input.catalogMode !== undefined) catalogProxyMode = input.catalogMode;
  if (input.replayGeneration !== undefined) {
    replayCatalogGeneration = input.replayGeneration;
  }
  if (input.catalogDelayMs !== undefined) {
    catalogResponseDelayMs = input.catalogDelayMs;
  }
  if (input.artifactDelayMs !== undefined) {
    artifactResponseDelayMs = input.artifactDelayMs;
  }
  if (input.manifestDelayMs !== undefined) {
    manifestResponseDelayMs = input.manifestDelayMs;
  }
  if (input.linkLifetimeMs !== undefined) {
    remoteLinkLifetimeMs = input.linkLifetimeMs;
    linkLifetimeSetAt = Date.now();
  }
  if (input.reset || input.holdArtifacts !== undefined) {
    setArtifactHold(input.holdArtifacts === true);
  }
  if (input.artifactFailures !== undefined) {
    artifactFailuresRemaining = input.artifactFailures;
  }
  if (input.corruptPlatformBundle !== undefined) {
    corruptPlatformBundle = input.corruptPlatformBundle;
  }
  if (input.archiveFailureMode !== undefined) {
    archiveFailureMode = input.archiveFailureMode;
  }
  if (input.archiveFailures !== undefined) {
    archiveFailuresRemaining = input.archiveFailures;
  }
  if (input.archiveAvailable !== undefined) {
    archiveAvailable = input.archiveAvailable;
  }
  return handleProxyState();
}

export function handleAssertBundleArtifactSelection(input: {
  currentBundleId: string;
  selection: "manifest-v2";
  targetBundleId: string;
}) {
  const observed = capturedArtifactSelections.findLast(
    (entry) =>
      entry.currentBundleId === input.currentBundleId &&
      entry.targetBundleId === input.targetBundleId,
  );
  if (!observed) {
    throw createEndpointError("Bundle artifact request was not observed", {
      expected: input,
      observed: [...capturedArtifactSelections],
    });
  }

  // Artifact protocol v2 carries no URL per file.
  const matches =
    observed.artifactProtocolVersion === 2 &&
    !observed.assetsPresent &&
    observed.manifestFileHashPresent &&
    observed.manifestUrlPresent;
  if (!matches) {
    throw createEndpointError("Unexpected Bundle artifact selection", {
      expected: input,
      observed,
    });
  }

  logE2eFixture("Bundle artifact selection verified", {
    ...observed,
    platform: fixtureSession.platform,
    selection: input.selection,
  });
  return observed;
}

/** Every file of a staged Bundle, as its manifest lists them. */
function readManifestAssetPaths(bundleId: string): string[] {
  const assets = readBundleManifestSnapshot(bundleId).value?.assets;
  return assets && typeof assets === "object" && !Array.isArray(assets)
    ? Object.keys(assets)
    : [];
}

const sameSet = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length &&
  new Set(left).size === left.length &&
  right.every((value) => left.includes(value));

/**
 * The assets whose hash differs between two installed Bundles' signed
 * manifests: what an update between them must download, whatever the server
 * selects. Both Bundles stay in the store while the target awaits
 * verification; a missing manifest fails the assertion.
 */
function readChangedManifestAssetPaths(
  currentBundleId: string | undefined,
  targetBundleId: string,
): string[] {
  if (currentBundleId === undefined) {
    throw new FixtureAssertionError(
      "changed-assets needs the current Bundle to compare manifests",
      { targetBundleId },
    );
  }
  const current = readBundleManifestSnapshot(currentBundleId);
  const target = readBundleManifestSnapshot(targetBundleId);
  if (current.value === null || target.value === null) {
    throw new FixtureAssertionError("A Bundle manifest to compare is missing", {
      current,
      target,
    });
  }
  return readManifestAssetPaths(targetBundleId).filter((assetPath) => {
    const targetHash = getManifestAssetFileHash(target, assetPath);
    return (
      targetHash === null ||
      targetHash !== getManifestAssetFileHash(current, assetPath)
    );
  });
}

function getRemoteTransfer(url: string | null) {
  if (url === null) return { bytes: 0, requests: 0 };
  const pathname = new URL(url).pathname;
  return remoteAssetTransfers.get(pathname) ?? { bytes: 0, requests: 0 };
}

export function handleAssertBundleArtifactTransfers(input: {
  archiveInterruptions?: number;
  archiveRequests: number;
  archiveResumes?: number;
  /** The Bundle the request came from; any, when omitted, as from built-in. */
  currentBundleId?: string;
  /**
   * Whole-file asset requests, or `changed-assets`: every asset whose hash
   * differs between the current and target Bundles' signed manifests, and
   * no other, was selected and downloaded once, as a file unless patched.
   * The count then follows the bundler, not the scenario: Metro and Re.Pack
   * 5.4 also emit raw/keep.xml, which changes with the asset list.
   * Or the paths of the assets downloaded as whole files: each once, and no
   * other file.
   */
  fileRequests: number | "changed-assets" | readonly string[];
  /** Artifact protocol v2 files requests; any, when omitted. */
  filesRequests?: number;
  maxRequestsPerAsset?: number;
  minNetworkAssets?: number;
  patchRequests: number;
  targetBundleId: string;
  verifyAllAssetHashes?: boolean;
}) {
  const artifact = capturedArtifactSelections.findLast(
    (entry) =>
      (input.currentBundleId === undefined ||
        entry.currentBundleId === input.currentBundleId) &&
      entry.targetBundleId === input.targetBundleId,
  );
  if (!artifact) {
    throw new FixtureAssertionError(
      "Bundle artifact request was not observed",
      {
        expected: input,
        observed: [...capturedArtifactSelections],
      },
    );
  }

  const archive = getRemoteTransfer(artifact.archiveUrl);
  const archiveInterruption = summarizeArchiveInterruption(
    artifact.archiveUrl === null
      ? undefined
      : archiveInterruptions.get(new URL(artifact.archiveUrl).pathname),
  );
  const assets = artifact.assets.map((asset) => ({
    file: getRemoteTransfer(asset.fileUrl),
    patch: getRemoteTransfer(asset.patchUrl),
    path: asset.path,
  }));
  const fileRequests = assets.reduce(
    (total, asset) => total + asset.file.requests,
    0,
  );
  const changedAssetPaths =
    input.fileRequests === "changed-assets"
      ? readChangedManifestAssetPaths(
          input.currentBundleId,
          input.targetBundleId,
        )
      : null;
  // From a built-in bundle that carries none of an update's files, a store
  // install downloads every file the target manifest lists but a patched
  // entry. One that carries them reuses all but the files the scenario names.
  const fromBuiltInWithoutUpdateFiles =
    appFixture.builtInBundleCarries === "none" &&
    input.archiveRequests === 0 &&
    input.fileRequests !== "changed-assets" &&
    input.currentBundleId?.endsWith(BUILT_IN_MIN_BUNDLE_ID_SUFFIX) === true;
  const entryPath =
    fixtureSession.platform === "ios"
      ? "index.ios.bundle"
      : "index.android.bundle";
  const expectedFilePaths = fromBuiltInWithoutUpdateFiles
    ? readManifestAssetPaths(input.targetBundleId).filter(
        (assetPath) => input.patchRequests === 0 || assetPath !== entryPath,
      )
    : typeof input.fileRequests === "object"
      ? input.fileRequests
      : null;
  const expectedFileRequests =
    expectedFilePaths !== null
      ? expectedFilePaths.length
      : typeof input.fileRequests === "number"
        ? input.fileRequests
        : changedAssetPaths!.length - input.patchRequests;
  const downloadsNamedFiles =
    expectedFilePaths === null ||
    sameSet(
      assets
        .filter((asset) => asset.file.requests > 0)
        .map((asset) => asset.path),
      expectedFilePaths,
    );
  const selectsChangedAssets =
    changedAssetPaths === null ||
    (sameSet(
      artifact.assets.map((asset) => asset.path),
      changedAssetPaths,
    ) &&
      sameSet(
        assets
          .filter((asset) => asset.file.requests + asset.patch.requests > 0)
          .map((asset) => asset.path),
        changedAssetPaths,
      ));
  const patchRequests = assets.reduce(
    (total, asset) => total + asset.patch.requests,
    0,
  );
  const networkAssets = assets.filter(
    (asset) => asset.file.requests + asset.patch.requests > 0,
  );
  const finalFiles =
    input.verifyAllAssetHashes === true
      ? readBundleAssetsStoredEvidence({
          assetPaths: readManifestAssetPaths(input.targetBundleId),
          bundleId: input.targetBundleId,
        })
      : null;
  const observed = {
    archive,
    archiveFailureMode,
    archiveFailuresRemaining,
    archiveInterruption,
    assets,
    changedAssetPaths,
    expectedFilePaths,
    expectedFileRequests,
    fileRequests,
    filesRequests: artifact.filesRequests,
    finalFiles,
    networkAssetCount: networkAssets.length,
    patchRequests,
  };
  const requestsAreBounded =
    input.maxRequestsPerAsset === undefined ||
    networkAssets.every(
      (asset) =>
        asset.file.requests + asset.patch.requests <=
        input.maxRequestsPerAsset!,
    );
  const transferBytesPresent =
    (archive.requests === 0 || archive.bytes > 0) &&
    networkAssets.every(
      (asset) =>
        (asset.file.requests === 0 || asset.file.bytes > 0) &&
        (asset.patch.requests === 0 || asset.patch.bytes > 0),
    );
  // Without a patch, such an install needs every file, and the archive holds
  // them all in one download.
  const archiveReplacesFiles =
    fromBuiltInWithoutUpdateFiles &&
    input.patchRequests === 0 &&
    archive.requests === 1 &&
    fileRequests === 0;
  const matches =
    (archiveReplacesFiles ||
      (archive.requests === input.archiveRequests &&
        fileRequests === expectedFileRequests &&
        downloadsNamedFiles)) &&
    selectsChangedAssets &&
    patchRequests === input.patchRequests &&
    (input.filesRequests === undefined ||
      artifact.filesRequests === input.filesRequests) &&
    archiveFailuresRemaining === 0 &&
    (input.archiveInterruptions === undefined ||
      archiveInterruption.interruptions === input.archiveInterruptions) &&
    (input.archiveResumes === undefined ||
      archiveInterruption.resumes === input.archiveResumes) &&
    (input.minNetworkAssets === undefined ||
      networkAssets.length >= input.minNetworkAssets) &&
    requestsAreBounded &&
    transferBytesPresent &&
    (finalFiles === null || finalFiles.ok);
  if (!matches) {
    // The evidence a failure needs, such as the file whose read failed and
    // its readError, as the success path keeps it.
    fs.writeFileSync(
      path.join(
        fixtureSession.resultsDir,
        `artifact-transfers-${input.targetBundleId}-failed.json`,
      ),
      JSON.stringify(
        {
          currentBundleId: input.currentBundleId,
          expected: input,
          observed,
          platform: fixtureSession.platform,
          targetBundleId: input.targetBundleId,
        },
        null,
        2,
      ),
    );
    throw new FixtureAssertionError("Unexpected Bundle artifact transfers", {
      expected: input,
      observed,
    });
  }

  fs.writeFileSync(
    path.join(
      fixtureSession.resultsDir,
      `artifact-transfers-${input.targetBundleId}.json`,
    ),
    JSON.stringify(
      {
        currentBundleId: input.currentBundleId,
        expected: input,
        observed,
        platform: fixtureSession.platform,
        targetBundleId: input.targetBundleId,
      },
      null,
      2,
    ),
  );
  logE2eFixture("Bundle artifact transfers verified", {
    ...observed,
    platform: fixtureSession.platform,
  });
  return observed;
}

export class FixtureAssertionError extends Error {
  readonly details: unknown;

  constructor(message: string, details?: unknown) {
    super(message);
    this.name = "FixtureAssertionError";
    this.details = details;
  }
}

/**
 * Requests for the platform bundle's own file or patch, across every update
 * response that named it.
 */
function countPlatformBundleRequests() {
  const assetPath = getPrimaryBundleAssetPath();
  let requests = 0;
  for (const [targetId, target] of remoteAssetProxyTargets) {
    if (target.assetPath !== assetPath) continue;
    if (target.kind !== "file" && target.kind !== "patch") continue;
    requests +=
      remoteAssetTransfers.get(`/e2e/proxy-url/${targetId}`)?.requests ?? 0;
  }
  return requests;
}

export function handleAssertProxy(input: {
  artifactFailuresRemaining?: number;
  artifactRequests?: number;
  catalogRequests?: number;
  platformBundleRequests?: number;
  maxPathCardinality?: number;
  minArtifactRequests?: number;
  minCatalogRequests?: number;
  minDownloadedBytes?: number;
}) {
  const downloadedBytes = [...remoteAssetTransfers.values()].reduce(
    (total, transfer) => total + transfer.bytes,
    0,
  );
  const platformBundleRequests = countPlatformBundleRequests();
  const observed = {
    artifactFailuresRemaining,
    downloadedBytes,
    platformBundleRequests,
    pathCardinality: proxyPathCounts.size,
    requestCounts: { ...proxyRequestCounts },
    requestPaths: Object.fromEntries(proxyPathCounts),
  };
  if (
    input.minCatalogRequests !== undefined &&
    proxyRequestCounts.catalog < input.minCatalogRequests
  ) {
    throw new FixtureAssertionError("Too few catalog requests", {
      expectedMinimum: input.minCatalogRequests,
      observed,
    });
  }
  if (
    input.minArtifactRequests !== undefined &&
    proxyRequestCounts.artifact < input.minArtifactRequests
  ) {
    throw new FixtureAssertionError("The app requested no artifact", {
      expectedMinimum: input.minArtifactRequests,
      observed,
    });
  }
  if (
    input.minDownloadedBytes !== undefined &&
    downloadedBytes < input.minDownloadedBytes
  ) {
    throw new FixtureAssertionError("The app downloaded no bundle file", {
      expectedMinimum: input.minDownloadedBytes,
      observed,
    });
  }
  if (
    input.artifactFailuresRemaining !== undefined &&
    artifactFailuresRemaining !== input.artifactFailuresRemaining
  ) {
    throw new FixtureAssertionError("Unexpected remaining artifact failures", {
      expected: input.artifactFailuresRemaining,
      observed,
    });
  }
  if (
    input.artifactRequests !== undefined &&
    proxyRequestCounts.artifact !== input.artifactRequests
  ) {
    throw new FixtureAssertionError("Unexpected artifact request count", {
      expected: input.artifactRequests,
      observed,
    });
  }
  if (
    input.platformBundleRequests !== undefined &&
    platformBundleRequests !== input.platformBundleRequests
  ) {
    throw new FixtureAssertionError(
      "Unexpected platform bundle request count",
      {
        expected: input.platformBundleRequests,
        observed,
      },
    );
  }
  if (
    input.catalogRequests !== undefined &&
    proxyRequestCounts.catalog !== input.catalogRequests
  ) {
    throw new FixtureAssertionError("Unexpected catalog request count", {
      expected: input.catalogRequests,
      observed,
    });
  }
  if (
    input.maxPathCardinality !== undefined &&
    proxyPathCounts.size > input.maxPathCardinality
  ) {
    throw new FixtureAssertionError("Proxy path cardinality exceeded", {
      expectedMaximum: input.maxPathCardinality,
      observed,
    });
  }
  return handleProxyState();
}

/**
 * Whether the app's update server is down. The request still counts: the log
 * shows the app tried. The route drops its connection.
 */
export function recordUnreachableUpdateRequest(request: Request): boolean {
  if (!updateServerUnreachable) return false;
  const { pathname } = new URL(request.url);
  recordProxyRequest(classifyProxiedUpdatePath(pathname), pathname);
  return true;
}

export async function handleProxyUpdateRequest(request: Request) {
  const requestUrl = new URL(request.url);
  const requestKind = classifyProxiedUpdatePath(requestUrl.pathname);
  recordProxyRequest(requestKind, requestUrl.pathname);
  if (requestKind === "catalog") {
    const replay = selectCapturedCatalog(requestUrl.pathname);
    if (replay !== null) {
      if (catalogResponseDelayMs > 0) await sleep(catalogResponseDelayMs);
      return capturedResponse(replay);
    }
  }
  const targetUrl = new URL(getControllerReachableAppBaseUrl());
  targetUrl.pathname = rewriteProxiedUpdatePath(requestUrl.pathname);
  targetUrl.search = requestUrl.search;
  targetUrl.hash = "";

  const headers = new Headers(request.headers);
  headers.delete("host");
  if (requestKind === "catalog") useFixtureCatalogEncoding(headers);
  const clientApiKey = readHotUpdaterApiKey();
  let clientApiKeyInjected = false;
  if (clientApiKey && !headers.has("x-api-key")) {
    headers.set("x-api-key", clientApiKey);
    clientApiKeyInjected = true;
  }

  const requestBody =
    request.method === "GET" || request.method === "HEAD"
      ? undefined
      : await request.arrayBuffer();

  const response =
    takePrefetchedResponse(targetUrl.toString(), request) ??
    (await fetch(targetUrl, {
      body: requestBody,
      headers,
      method: request.method,
    }));

  if (requestKind === "artifact") await waitForArtifactRelease();
  if (requestKind === "artifact" && artifactResponseDelayMs > 0) {
    await sleep(artifactResponseDelayMs);
  }

  if (requestUrl.pathname.endsWith("/events") && response.ok && requestBody) {
    try {
      const event = readObservedInsightsEvent(
        JSON.parse(new TextDecoder().decode(requestBody)),
        Date.now(),
      );
      if (event) fixtureSession.observedInsightsEvents.push(event);
    } catch (error) {
      logE2eFixture("insights event observation skipped", {
        error: formatErrorMessage(error),
      });
    }
  }

  logE2eFixture("proxied update request", {
    clientApiKeyInjected,
    method: request.method,
    source: requestUrl.pathname,
    status: response.status,
    conditionalCatalogRequest:
      requestKind === "catalog" ? headers.has("if-none-match") : undefined,
    target: targetUrl.toString(),
  });

  const headersToApp = headersForApp(response.headers);
  if (
    request.method === "HEAD" ||
    response.status === 204 ||
    response.status === 205 ||
    response.status === 304
  ) {
    return new Response(null, {
      headers: headersToApp,
      status: response.status,
      statusText: response.statusText,
    });
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (
    contentType.includes("application/json") ||
    contentType.includes("+json")
  ) {
    const body = await response.text();
    try {
      const payload = JSON.parse(body);
      const rewrittenPayload =
        requestKind === "catalog"
          ? rewriteReleaseCatalogScope(
              rewriteUpdateInfoAssetUrls(payload),
              requestUrl.pathname,
            )
          : rewriteUpdateInfoAssetUrls(payload);
      if (
        (requestKind === "artifact" || requestKind === "files") &&
        response.ok
      ) {
        captureArtifactSelection(requestUrl.pathname, rewrittenPayload);
      }
      const rewrittenBody = JSON.stringify(rewrittenPayload);
      if (requestKind === "catalog" && response.ok) {
        captureCatalogResponse(requestUrl.pathname, response, rewrittenBody);
        if (catalogResponseDelayMs > 0) await sleep(catalogResponseDelayMs);
      }
      logE2eFixture("proxied update response", {
        original: summarizeUpdateInfoPayload(payload),
        rewritten: summarizeUpdateInfoPayload(rewrittenPayload),
        status: response.status,
      });
      headersToApp.delete("content-encoding");
      headersToApp.delete("content-length");
      return new Response(rewrittenBody, {
        headers: headersToApp,
        status: response.status,
        statusText: response.statusText,
      });
    } catch {
      return new Response(body, {
        headers: headersToApp,
        status: response.status,
        statusText: response.statusText,
      });
    }
  }

  return new Response(response.body, {
    headers: headersToApp,
    status: response.status,
    statusText: response.statusText,
  });
}

export async function handleProxyRemoteAssetRequest(request: Request) {
  const requestUrl = new URL(request.url);
  const target = getRemoteAssetProxyTarget(requestUrl);

  if (!target) {
    return new Response("Unknown proxy target", { status: 400 });
  }
  const transfer = remoteAssetTransfers.get(requestUrl.pathname) ?? {
    requests: 0,
    bytes: 0,
  };
  transfer.requests += 1;
  remoteAssetTransfers.set(requestUrl.pathname, transfer);
  const linkAgeMs = Date.now() - target.mintedAt;
  if (remoteLinkLifetimeMs !== null && linkAgeMs > remoteLinkLifetimeMs) {
    // Storage checks a presigned URL's expiry when the request arrives.
    expiredLinkRequests.push({
      ageMs: linkAgeMs,
      assetPath: target.assetPath ?? null,
      kind: target.kind,
    });
    logE2eFixture("refused expired remote asset link", {
      ageMs: linkAgeMs,
      kind: target.kind,
      lifetimeMs: remoteLinkLifetimeMs,
      source: requestUrl.pathname,
    });
    return new Response(
      '<?xml version="1.0" encoding="UTF-8"?><Error><Code>ExpiredRequest</Code><Message>Request has expired</Message></Error>',
      { headers: { "content-type": "application/xml" }, status: 403 },
    );
  }
  if (target.kind === "manifest" && manifestResponseDelayMs > 0) {
    await sleep(manifestResponseDelayMs);
  }
  if (artifactFailuresRemaining > 0) {
    artifactFailuresRemaining -= 1;
    return new Response("Injected E2E artifact download failure", {
      status: 503,
    });
  }

  const targetUrl = new URL(target.url);
  if (targetUrl.protocol !== "https:" && targetUrl.protocol !== "http:") {
    return new Response("Unsupported url protocol", { status: 400 });
  }

  const headers = new Headers(request.headers);
  headers.delete("host");

  const interruption = archiveInterruptions.get(requestUrl.pathname);
  const resumed = interruption ? resumeArchive(interruption, request) : null;
  if (resumed) {
    transfer.bytes += resumed.sentBytes;
    logE2eFixture("resumed interrupted archive", {
      range: request.headers.get("range"),
      source: requestUrl.pathname,
      status: resumed.response.status,
    });
    return resumed.response;
  }

  if (
    target.kind === "archive" &&
    archiveFailureMode === "interrupt" &&
    archiveFailuresRemaining > 0
  ) {
    archiveFailuresRemaining -= 1;
    headers.delete("range");
    headers.delete("if-range");
    const prefetched = prefetchedResponses.get(target.url)?.body;
    let body = prefetched;
    if (body) {
      prefetchedResponsesServed += 1;
    } else {
      const origin = await fetch(targetUrl, { headers, method: "GET" });
      if (!origin.ok) {
        throw createEndpointError("Archive to interrupt was not served", {
          source: requestUrl.pathname,
          status: origin.status,
        });
      }
      body = new Uint8Array(await origin.arrayBuffer());
    }
    const entry = createArchiveInterruption(body.slice());
    archiveInterruptions.set(requestUrl.pathname, entry);
    const interrupted = interruptArchive(entry);
    transfer.bytes += interrupted.sentBytes;
    logE2eFixture("interrupting archive download", {
      bytes: entry.body.byteLength,
      prefetched: prefetched !== undefined,
      sentBytes: interrupted.sentBytes,
      source: requestUrl.pathname,
    });
    return interrupted.response;
  }

  let response: Response;
  if (
    corruptPlatformBundle &&
    (target.kind === "file" || target.kind === "patch") &&
    target.assetPath === getPrimaryBundleAssetPath()
  ) {
    // Whole, well-formed bytes of the wrong content: a patch that fails, or a
    // file (encoded as stored) whose hash doesn't match the manifest.
    const wrong = Buffer.from("corrupt e2e platform bundle\n");
    response = new Response(
      target.kind === "file" && target.compression === "br"
        ? brotliCompressSync(wrong)
        : wrong,
      {
        headers: { "content-type": "application/octet-stream" },
        status: 200,
      },
    );
  } else if (
    target.kind === "archive" &&
    (archiveFailureMode === "corrupt" || archiveFailureMode === "not-found") &&
    archiveFailuresRemaining > 0
  ) {
    archiveFailuresRemaining -= 1;
    response =
      archiveFailureMode === "not-found"
        ? new Response("Injected E2E archive 404", { status: 404 })
        : new Response("corrupt tar.br bytes", {
            headers: { "content-type": "application/octet-stream" },
            status: 200,
          });
  } else {
    response =
      takePrefetchedResponse(target.url, request) ??
      (await fetch(targetUrl, {
        body:
          request.method === "GET" || request.method === "HEAD"
            ? undefined
            : await request.arrayBuffer(),
        headers,
        method: request.method,
      }));
  }

  if (artifactResponseDelayMs > 0) await sleep(artifactResponseDelayMs);

  logE2eFixture("proxied remote asset request", {
    method: request.method,
    source: requestUrl.pathname,
    status: response.status,
    target: targetUrl.toString(),
  });

  const headersToApp = headersForApp(response.headers);
  headersToApp.delete("content-encoding");
  headersToApp.delete("content-length");

  const observedBody = response.body?.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        transfer.bytes += chunk.byteLength;
        controller.enqueue(chunk);
      },
    }),
  );
  return new Response(observedBody, {
    headers: headersToApp,
    status: response.status,
    statusText: response.statusText,
  });
}

function getRemoteAssetProxyTarget(requestUrl: URL) {
  const proxyPathPrefix = "/e2e/proxy-url/";
  if (!requestUrl.pathname.startsWith(proxyPathPrefix)) {
    return null;
  }
  const targetId = decodeURIComponent(
    requestUrl.pathname.slice(proxyPathPrefix.length),
  );
  return remoteAssetProxyTargets.get(targetId) ?? null;
}

function buildCatalogUrl(args: {
  catalog: Pick<ReleaseCatalogRow, "fingerprint_hash" | "strategy">;
  channel: string;
}) {
  const base = {
    baseUrl: getControllerReachableAppBaseUrl(),
    channel: args.channel,
    platform: fixtureSession.platform,
  } as const;

  if (args.catalog.strategy === "FINGERPRINT") {
    if (args.catalog.fingerprint_hash === null) {
      throw new Error("Fingerprint Release catalog is missing its hash.");
    }
    return buildReleaseCatalogUrl({
      ...base,
      fingerprintHash: args.catalog.fingerprint_hash,
      strategy: "fingerprint",
    });
  }

  return buildReleaseCatalogUrl({
    ...base,
    appVersion: E2E_APP_VERSION,
    strategy: "appVersion",
  });
}

function shouldWaitForUpdateCheckVisibility(request: DeployBundleRequest) {
  return shouldProbeUpdateCheckVisibility({
    appBaseUrl: fixtureSession.appBaseUrl,
    disabled: request.disabled,
    rollout: request.rollout,
    targetCohorts: request.targetCohorts,
  });
}

async function waitForReleaseCatalogVisibility(args: {
  bundleId: string | null;
  catalog: ReleaseCatalogRow;
  channel: string;
  expectedFileHash: string | null;
  releaseId: string;
  signal?: AbortSignal;
}) {
  const url = buildCatalogUrl({
    catalog: args.catalog,
    channel: args.channel,
  });
  let lastObserved: unknown = null;
  let lastError: string | null = null;

  for (let index = 0; index < UPDATE_CHECK_VISIBILITY_ATTEMPTS; index += 1) {
    throwIfAborted(args.signal);
    try {
      const response = await fetch(url, {
        headers: useFixtureCatalogEncoding(getHotUpdaterClientRequestHeaders()),
        signal: fetchSignal(UPDATE_CHECK_HTTP_TIMEOUT_MS, args.signal),
      });
      const body = await response.text();
      lastObserved = body;

      if (response.ok) {
        const payload = JSON.parse(body) as {
          generation?: unknown;
          releases?: readonly { bundleId?: unknown; releaseId?: unknown }[];
        };
        lastObserved = {
          generation: payload.generation,
          releases: payload.releases,
        };

        if (
          payload.releases?.some(
            (release) =>
              release.releaseId === args.releaseId &&
              release.bundleId === args.bundleId,
          )
        ) {
          logE2eFixture("Release catalog visibility ready", {
            bundleId: args.bundleId,
            channel: args.channel,
            releaseId: args.releaseId,
            url,
          });
          if (args.bundleId !== null) {
            if (args.expectedFileHash === null) {
              throw new Error("Bundle manifest hash is required");
            }
            await waitForArtifactResolution({
              bundleId: args.bundleId,
              expectedFileHash: args.expectedFileHash,
              signal: args.signal,
            });
          }
          return;
        }
      } else {
        lastError = `HTTP ${response.status}: ${truncateForLog(body)}`;
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }

    const attempt = index + 1;
    if (
      shouldLogUpdateCheckProgress(attempt, UPDATE_CHECK_VISIBILITY_ATTEMPTS)
    ) {
      logE2eFixture("update check visibility pending", {
        attempt,
        attempts: UPDATE_CHECK_VISIBILITY_ATTEMPTS,
        expectedBundleId: args.bundleId,
        expectedReleaseId: args.releaseId,
        lastError,
        lastObserved,
        platform: fixtureSession.platform,
        url,
      });
    }

    await abortableSleep(E2E_POLL_INTERVAL_MS, args.signal);
  }

  logE2eFixture("Release catalog visibility timeout", {
    expectedBundleId: args.bundleId,
    expectedReleaseId: args.releaseId,
    lastError,
    lastObserved,
    platform: fixtureSession.platform,
    url,
  });

  throw createEndpointError(
    [
      "Timed out waiting for Release catalog visibility.",
      `Expected releaseId=${args.releaseId} and bundleId=${args.bundleId}.`,
      `URL: ${url}`,
    ].join("\n"),
    {
      expected: {
        bundleId: args.bundleId,
        releaseId: args.releaseId,
      },
      lastError,
      lastObserved,
      platform: fixtureSession.platform,
      url,
    },
  );
}

async function waitForArtifactResolution(args: {
  bundleId: string;
  expectedFileHash: string;
  signal?: AbortSignal;
}) {
  const url = `${getControllerReachableAppBaseUrl()}/artifacts/v1/${encodeURIComponent(
    args.bundleId,
  )}/from/${NIL_UUID}`;
  const response = await fetch(url, {
    headers: getHotUpdaterClientRequestHeaders(),
    signal: fetchSignal(UPDATE_CHECK_HTTP_TIMEOUT_MS, args.signal),
  });
  const body = await response.text();
  if (!response.ok) {
    throw createEndpointError(
      `Artifact resolution failed with HTTP ${response.status}`,
      { body: truncateForLog(body), bundleId: args.bundleId, url },
    );
  }
  const payload: unknown = JSON.parse(body);
  const validation = validateArtifactInfoVisibility(
    payload,
    args.expectedFileHash,
  );
  if (!validation.ok) {
    throw createEndpointError(
      validation.reason === "manifest-file-hash-mismatch"
        ? "Artifact resolution returned another manifest hash"
        : "Artifact resolution returned invalid ArtifactInfo",
      {
        bundleId: args.bundleId,
        expectedFileHash: args.expectedFileHash,
        payload,
        validation,
        url,
      },
    );
  }
}

function normalizeE2ECohort(value: string) {
  const cohort = value.trim();
  return cohort.length > 0 ? cohort : null;
}

function readIosE2ECohort() {
  const cohort = captureCommand(
    "xcrun",
    [
      "simctl",
      "spawn",
      deviceId as string,
      "defaults",
      "read",
      fixtureSession.appId,
      E2E_IOS_COHORT_DEFAULTS_KEY,
    ],
    { allowFailure: true },
  );
  return normalizeE2ECohort(cohort);
}

function decodeXmlText(value: string) {
  return value
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

function readAndroidStringPreference(xml: string, key: string) {
  const pattern = new RegExp(
    `<string\\s+name="${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}">([^<]*)<\\/string>`,
  );
  const match = pattern.exec(xml);
  return match?.[1] ? decodeXmlText(match[1]) : null;
}

function encodeXmlText(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function shellSingleQuote(value: string) {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function readAndroidE2ECohort() {
  const prefsPath = `/data/data/${fixtureSession.appId}/shared_prefs/${E2E_ANDROID_COHORT_PREFS_FILE}`;
  const prefsXml = captureCommand(
    "adb",
    [
      "-s",
      deviceId as string,
      "shell",
      "run-as",
      fixtureSession.appId,
      "cat",
      prefsPath,
    ],
    { allowFailure: true },
  );
  const cohort = readAndroidStringPreference(
    prefsXml,
    E2E_ANDROID_COHORT_PREFS_KEY,
  );
  return cohort ? normalizeE2ECohort(cohort) : null;
}

function readCurrentE2ECohort() {
  return fixtureSession.platform === "ios"
    ? readIosE2ECohort()
    : readAndroidE2ECohort();
}

function writeIosE2ECohort(cohort: string) {
  captureCommand("xcrun", [
    "simctl",
    "spawn",
    deviceId as string,
    "defaults",
    "write",
    fixtureSession.appId,
    E2E_IOS_COHORT_DEFAULTS_KEY,
    "-string",
    cohort,
  ]);
}

function writeAndroidE2ECohort(cohort: string) {
  const prefsDir = `/data/data/${fixtureSession.appId}/shared_prefs`;
  const prefsPath = `${prefsDir}/${E2E_ANDROID_COHORT_PREFS_FILE}`;
  const prefsXml = [
    "<?xml version='1.0' encoding='utf-8' standalone='yes' ?>",
    "<map>",
    `    <string name="${E2E_ANDROID_COHORT_PREFS_KEY}">${encodeXmlText(cohort)}</string>`,
    "</map>",
    "",
  ].join("\n");

  captureCommand("adb", [
    "-s",
    deviceId as string,
    "shell",
    "run-as",
    fixtureSession.appId,
    "sh",
    "-c",
    shellSingleQuote(
      [
        `mkdir -p ${shellSingleQuote(prefsDir)}`,
        `printf %s ${shellSingleQuote(prefsXml)} > ${shellSingleQuote(prefsPath)}`,
      ].join(" && "),
    ),
  ]);
}

function readAndroidStringPreferences(xml: string) {
  const preferences = new Map<string, string>();
  for (const match of xml.matchAll(
    /<string\s+name="([^"]*)">([^<]*)<\/string>/g,
  )) {
    preferences.set(decodeXmlText(match[1]!), decodeXmlText(match[2]!));
  }
  return preferences;
}

/**
 * Stores one setting the brownfield host reads at launch: an iOS user default,
 * or a string in Android's HotUpdaterE2E shared preferences. The Android file
 * holds every such setting, so the others are kept. Resetting the app
 * removes them.
 */
function writeBrownfieldHostSetting(
  iosDefaultsKey: string,
  androidPreferenceKey: string,
  value: string,
) {
  if (fixtureSession.platform === "ios") {
    captureCommand("xcrun", [
      "simctl",
      "spawn",
      deviceId as string,
      "defaults",
      "write",
      fixtureSession.appId,
      iosDefaultsKey,
      "-string",
      value,
    ]);
    return;
  }
  const prefsDir = `/data/data/${fixtureSession.appId}/shared_prefs`;
  const prefsPath = `${prefsDir}/${E2E_ANDROID_NATIVE_CHECK_PREFS_FILE}`;
  const preferences = readAndroidStringPreferences(
    captureCommand(
      "adb",
      [
        "-s",
        deviceId as string,
        "shell",
        "run-as",
        fixtureSession.appId,
        "cat",
        prefsPath,
      ],
      { allowFailure: true },
    ),
  );
  preferences.set(androidPreferenceKey, value);
  const prefsXml = [
    "<?xml version='1.0' encoding='utf-8' standalone='yes' ?>",
    "<map>",
    ...[...preferences].map(
      ([key, entry]) =>
        `    <string name="${encodeXmlText(key)}">${encodeXmlText(entry)}</string>`,
    ),
    "</map>",
    "",
  ].join("\n");
  captureCommand("adb", [
    "-s",
    deviceId as string,
    "shell",
    "run-as",
    fixtureSession.appId,
    "sh",
    "-c",
    shellSingleQuote(
      [
        `mkdir -p ${shellSingleQuote(prefsDir)}`,
        `printf %s ${shellSingleQuote(prefsXml)} > ${shellSingleQuote(prefsPath)}`,
      ].join(" && "),
    ),
  ]);
}

/**
 * Turns on the brownfield host's second Hot Updater instance, `widget`, for
 * the next launches of this attempt: the host shows the widget's own React
 * Native runtime under the example, with its own embedded bundle and the
 * `widget` channel. As the brownfield guide's start does, each launch first
 * checks for the widget's update natively and posts `<nonce>:<status>` as
 * `widgetNativeCheckResult`: a required update runs in this start, any other
 * one downloads in the background for the next. Resetting the app removes it,
 * so every other scenario runs one instance.
 */
async function enableWidget(input: {
  requestTimeoutMs?: number;
  checkTimeoutMs?: number;
}): Promise<JobResult> {
  if (process.env.HOT_UPDATER_E2E_TRACK !== "brownfield") {
    throw new Error("The widget instance runs only on the brownfield track");
  }
  const nonce = randomUUID();
  const baseURL = handleRuntimeConfig().baseURL;
  writeBrownfieldHostSetting(
    E2E_IOS_WIDGET_DEFAULTS_KEY,
    E2E_ANDROID_WIDGET_PREFS_KEY,
    JSON.stringify({
      baseURL,
      updateStrategy: "appVersion",
      nonce,
      ...(input.requestTimeoutMs === undefined
        ? {}
        : { requestTimeoutMs: input.requestTimeoutMs }),
      ...(input.checkTimeoutMs === undefined
        ? {}
        : { checkTimeoutMs: input.checkTimeoutMs }),
    }),
  );
  logE2eFixture("widget instance enabled", {
    baseURL,
    nonce,
    platform: fixtureSession.platform,
  });
  return { nonce, widgetChannel: WIDGET_CHANNEL };
}

/**
 * Turns on the native update check in the brownfield host for the next launches
 * of this attempt: the host checks the control proxy for an update before
 * React Native starts and posts `<nonce>:<status>` as `nativeCheckResult`.
 * Resetting the app removes it.
 */
async function setNativeCheck(input: {
  strategy: "appVersion" | "fingerprint";
  requestTimeoutMs?: number;
  checkTimeoutMs?: number;
}): Promise<JobResult> {
  if (process.env.HOT_UPDATER_E2E_TRACK !== "brownfield") {
    throw new Error("Native check runs only on the brownfield track");
  }
  const nonce = randomUUID();
  const request = JSON.stringify({
    baseURL: handleRuntimeConfig().baseURL,
    updateStrategy: input.strategy,
    nonce,
    ...(input.requestTimeoutMs === undefined
      ? {}
      : { requestTimeoutMs: input.requestTimeoutMs }),
    ...(input.checkTimeoutMs === undefined
      ? {}
      : { checkTimeoutMs: input.checkTimeoutMs }),
  });
  writeBrownfieldHostSetting(
    E2E_IOS_NATIVE_CHECK_DEFAULTS_KEY,
    E2E_ANDROID_NATIVE_CHECK_PREFS_KEY,
    request,
  );
  logE2eFixture("native check enabled", {
    nonce,
    platform: fixtureSession.platform,
    strategy: input.strategy,
  });
  return { nonce };
}

/**
 * Waits for the host to report `status` for the request with `nonce`: main's
 * check, or the widget instance's.
 */
async function waitForNativeCheck(
  input: {
    instance?: AppInstance;
    nonce: string;
    status: "upToDate" | "ready" | "pending" | "failed";
  },
  signal: AbortSignal,
): Promise<JobResult> {
  const field =
    (input.instance ?? "main") === "main"
      ? "nativeCheckResult"
      : "widgetNativeCheckResult";
  const expected = `${input.nonce}:${input.status}`;
  const deadline = Date.now() + NATIVE_CHECK_REPORT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    if (readE2eScreenStateSnapshot()[field] === expected) {
      return { [field]: expected };
    }
    await sleep(250, undefined, { signal });
  }
  throw new Error(
    `${field} did not report ${input.status}; last report: ${
      readE2eScreenStateSnapshot()[field] || "none"
    }`,
  );
}

async function seedMissingE2ECohort() {
  const existingCohort = readCurrentE2ECohort();
  if (existingCohort) {
    logE2eFixture("e2e cohort seed preserved", {
      cohort: existingCohort,
      platform: fixtureSession.platform,
    });
    return existingCohort;
  }

  const cohort = normalizeE2ECohort(E2E_DEFAULT_COHORT);
  if (!cohort) {
    throw new Error("HOT_UPDATER_E2E_DEFAULT_COHORT must not be empty");
  }

  if (fixtureSession.platform === "ios") {
    writeIosE2ECohort(cohort);
  } else {
    writeAndroidE2ECohort(cohort);
  }

  const seededCohort = readCurrentE2ECohort();
  if (seededCohort !== cohort) {
    throw new Error(
      `Failed to seed ${fixtureSession.platform} E2E cohort: expected ${cohort}, observed ${seededCohort ?? "missing"}`,
    );
  }

  logE2eFixture("e2e cohort seeded", {
    cohort,
    platform: fixtureSession.platform,
  });
  return cohort;
}

export async function waitForReleaseCatalogExcludesRelease(args: {
  catalog: Pick<
    ReleaseCatalogRow,
    "catalog_id" | "fingerprint_hash" | "generation" | "scope_key" | "strategy"
  >;
  channel: string;
  releaseId: string;
  signal?: AbortSignal;
}) {
  const url = buildCatalogUrl({
    catalog: args.catalog,
    channel: args.channel,
  });
  let lastObserved: unknown = null;
  let lastError: string | null = null;

  for (let index = 0; index < UPDATE_CHECK_EXCLUSION_ATTEMPTS; index += 1) {
    throwIfAborted(args.signal);
    try {
      const response = await fetch(url, {
        headers: useFixtureCatalogEncoding(getHotUpdaterClientRequestHeaders()),
        signal: fetchSignal(UPDATE_CHECK_HTTP_TIMEOUT_MS, args.signal),
      });
      const body = await response.text();
      lastObserved = body;

      if (response.ok) {
        const payload = JSON.parse(body) as {
          catalogId?: unknown;
          generation?: unknown;
          releases?: unknown;
          rollbackReleases?: unknown;
          scopeKey?: unknown;
        };
        lastObserved = {
          generation: payload.generation,
          releaseCount: Array.isArray(payload.releases)
            ? payload.releases.length
            : null,
          rollbackReleaseCount: Array.isArray(payload.rollbackReleases)
            ? payload.rollbackReleases.length
            : null,
        };
        if (
          payload.catalogId === args.catalog.catalog_id &&
          payload.scopeKey === args.catalog.scope_key &&
          typeof payload.generation === "number" &&
          Number.isSafeInteger(payload.generation) &&
          payload.generation >= args.catalog.generation &&
          Array.isArray(payload.releases) &&
          Array.isArray(payload.rollbackReleases) &&
          [...payload.releases, ...payload.rollbackReleases].every(
            (release: { releaseId?: unknown } | null) =>
              typeof release?.releaseId === "string" &&
              release.releaseId !== args.releaseId,
          )
        ) {
          logE2eFixture("Release catalog exclusion ready", {
            channel: args.channel,
            expectedGeneration: args.catalog.generation,
            observed: lastObserved,
            releaseId: args.releaseId,
            url,
          });
          return;
        }
      } else {
        lastError = `HTTP ${response.status}: ${truncateForLog(body)}`;
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }

    const attempt = index + 1;
    if (
      shouldLogUpdateCheckProgress(attempt, UPDATE_CHECK_EXCLUSION_ATTEMPTS)
    ) {
      logE2eFixture("Release catalog exclusion pending", {
        attempt,
        attempts: UPDATE_CHECK_EXCLUSION_ATTEMPTS,
        excludedReleaseId: args.releaseId,
        lastError,
        lastObserved,
        platform: fixtureSession.platform,
        url,
      });
    }

    await abortableSleep(E2E_POLL_INTERVAL_MS, args.signal);
  }

  logE2eFixture("Release catalog exclusion timeout", {
    excludedReleaseId: args.releaseId,
    lastError,
    lastObserved,
    platform: fixtureSession.platform,
    url,
  });

  throw createEndpointError(
    [
      "Timed out waiting for Release catalog exclusion.",
      `Expected catalog not to return releaseId=${args.releaseId}.`,
      `URL: ${url}`,
    ].join("\n"),
    {
      expected: {
        excludedReleaseId: args.releaseId,
      },
      lastError,
      lastObserved,
      platform: fixtureSession.platform,
      url,
    },
  );
}

function createWaitForRecoveryTimeoutError(args: {
  attempts: number;
  crashedBundleId: string;
  crashHistory: JsonSnapshot;
  crashMarker: JsonSnapshot;
  launchReport: JsonSnapshot;
  metadata: JsonSnapshot;
  stableBundleId: string;
}) {
  const metadataState = getMetadataState(args.metadata.value);
  const launchReportState = getLaunchReportState(args.launchReport.value);
  const message = [
    "Timed out waiting for crash recovery state.",
    `Expected stagingBundleId=${args.stableBundleId}, verificationPending=false, launchReport.status=RECOVERED, fromBundleId=${args.crashedBundleId}, toBundleId=${args.stableBundleId}.`,
    `${formatObservedMetadataState(metadataState)}.`,
    `Observed launchReport.status=${String(launchReportState.status)}, fromBundleId=${String(launchReportState.fromBundleId)}, and toBundleId=${String(launchReportState.toBundleId)}.`,
    `Metadata path: ${args.metadata.path}`,
  ].join("\n");

  return createEndpointError(message, {
    attempts: args.attempts,
    expected: {
      crashedBundleId: args.crashedBundleId,
      stableBundleId: args.stableBundleId,
      status: "RECOVERED",
      verificationPending: false,
    },
    observed: {
      crashHistory: args.crashHistory,
      crashMarker: args.crashMarker,
      launchReport: args.launchReport,
      launchReportState,
      metadata: args.metadata,
      metadataState,
    },
    platform: fixtureSession.platform,
  });
}

function readIosRecoveryDiagnostics(instance: AppInstance = "main") {
  const storePath = ensureStorePath(instance);
  return {
    crashHistory: readOptionalJsonSnapshot(
      path.join(storePath, "crashed-history.json"),
    ),
    crashMarker: readOptionalJsonSnapshot(
      path.join(storePath, "recovery-crash-marker.json"),
    ),
    launchReport: readOptionalJsonSnapshot(
      path.join(storePath, "launch-report.json"),
    ),
    metadata: readOptionalJsonSnapshot(path.join(storePath, "metadata.json")),
  };
}

function readAndroidRecoveryDiagnostics(
  artifactNames: CrashRecoveryArtifactNames,
  instance: AppInstance = "main",
) {
  return {
    crashHistory: readAndroidStoreSnapshot(
      "crashed-history.json",
      artifactNames.crashHistory,
      instance,
    ),
    crashMarker: readAndroidStoreSnapshot(
      "recovery-crash-marker.json",
      artifactNames.crashMarker,
      instance,
    ),
    launchReport: readAndroidStoreSnapshot(
      "launch-report.json",
      artifactNames.launchReport,
      instance,
    ),
    metadata: readAndroidStoreSnapshot(
      "metadata.json",
      artifactNames.metadata,
      instance,
    ),
  };
}

function launchAndroidApp({ forceStop = true }: { forceStop?: boolean } = {}) {
  logE2eFixture("android recovery relaunch", {
    appId: fixtureSession.appId,
    coldStart: true,
    deviceId,
    forceStop,
  });
  if (forceStop) {
    captureCommand(
      "adb",
      [
        "-s",
        deviceId as string,
        "shell",
        "am",
        "force-stop",
        fixtureSession.appId,
      ],
      {
        allowFailure: true,
        cwd: REPO_DIR,
      },
    );
  }

  const launchOutput = startAndroidLauncher(
    fixtureSession.appId,
    appFixture.nativeLaunchCarriesArguments
      ? runtimeLaunchArguments("android")
      : [],
    (args) =>
      captureCommand("adb", ["-s", deviceId as string, "shell", ...args], {
        cwd: REPO_DIR,
      }),
  );
  const pid = captureCommand(
    "adb",
    ["-s", deviceId as string, "shell", "pidof", fixtureSession.appId],
    {
      allowFailure: true,
      cwd: REPO_DIR,
    },
  );
  logE2eFixture("android recovery relaunch started", {
    appId: fixtureSession.appId,
    deviceId,
    launchOutput,
    pid: pid || null,
  });
}

function launchIosApp() {
  logE2eFixture("ios metadata wait relaunch", {
    appId: fixtureSession.appId,
    deviceId,
  });
  captureCommand(
    "xcrun",
    [
      "simctl",
      "launch",
      deviceId as string,
      fixtureSession.appId,
      ...(appFixture.nativeLaunchCarriesArguments
        ? runtimeLaunchArguments("ios")
        : []),
    ],
    {
      allowFailure: true,
    },
  );
}

function parseAndroidFocusedPackage(output: string) {
  const patterns = [
    /mCurrentFocus=.*?\s([A-Za-z0-9._]+)\/[A-Za-z0-9._$]+/,
    /mFocusedApp=.*?\s([A-Za-z0-9._]+)\/[A-Za-z0-9._$]+/,
    /topResumedActivity=.*?\s([A-Za-z0-9._]+)\/[A-Za-z0-9._$]+/,
    /mResumedActivity:.*?\s([A-Za-z0-9._]+)\/[A-Za-z0-9._$]+/,
  ];

  for (const pattern of patterns) {
    const match = output.match(pattern);
    if (match?.[1]) {
      return match[1];
    }
  }

  return null;
}

function getAndroidFocusedPackage() {
  const windowOutput = getAndroidWindowOutput();
  const focusedWindowPackage = parseAndroidFocusedPackage(windowOutput);
  if (focusedWindowPackage) {
    return focusedWindowPackage;
  }

  const activityOutput = captureCommand(
    "adb",
    ["-s", deviceId as string, "shell", "dumpsys", "activity", "activities"],
    { allowFailure: true },
  );
  return parseAndroidFocusedPackage(activityOutput);
}

function getAndroidProcessId() {
  return captureCommand(
    "adb",
    ["-s", deviceId as string, "shell", "pidof", fixtureSession.appId],
    { allowFailure: true },
  );
}

function readAndroidAutomaticRestartLogs() {
  return captureCommand(
    "adb",
    [
      "-s",
      deviceId as string,
      "logcat",
      "-d",
      "-v",
      "brief",
      "HotUpdaterE2E:I",
      "HotUpdaterImpl:I",
      "HotUpdaterRecovery:I",
      ...appFixture.android.restartLogFilters,
      "*:S",
    ],
    { allowFailure: true, maxBuffer: 1024 * 1024 },
  );
}

async function waitForAndroidRestart(
  bundleId: string,
  releaseId: string,
  signal?: AbortSignal,
) {
  if (fixtureSession.platform !== "android") {
    return {};
  }

  const launchLogMarker = androidLaunchLogMarker;
  if (!launchLogMarker) {
    throw new Error("Missing Android launch log marker");
  }

  let lastFocusedPackage: string | null = null;
  let lastProcessId = "";
  let lastHasNativeRestartEvidence = false;
  let lastMetadata = readAndroidMetadataSnapshot(
    "wait-for-android-restart-metadata.json",
  );
  let lastNativeLogs = "";
  let waitState = { clearedObservations: 0 };

  for (
    let attempt = 1;
    attempt <= E2E_ANDROID_RESTART_WAIT_ATTEMPTS;
    attempt += 1
  ) {
    throwIfAborted(signal);
    lastFocusedPackage = getAndroidFocusedPackage();
    lastProcessId = getAndroidProcessId();
    lastMetadata = readAndroidMetadataSnapshot(
      "wait-for-android-restart-metadata.json",
    );
    const metadataState = getMetadataState(lastMetadata.value);
    const hasTargetStaging =
      metadataState.stagingBundleId === bundleId &&
      metadataState.stagingSelection?.releaseId === releaseId;
    lastNativeLogs = readAndroidAutomaticRestartLogs();
    lastHasNativeRestartEvidence = hasNativeRestartEvidenceAfterMarker(
      lastNativeLogs,
      launchLogMarker,
      appFixture.android.restartEvidence.reloaded,
    );
    waitState = advanceAndroidRestartWait(waitState, {
      hasNativeRestartEvidence: lastHasNativeRestartEvidence,
      hasTargetStaging,
      processReady: isAndroidRecoveryProcessReady({
        appId: fixtureSession.appId,
        focusedPackage: lastFocusedPackage,
        hasNativeRestartEvidence: lastHasNativeRestartEvidence,
        processId: lastProcessId,
      }),
    });

    // Require the current launch's restart log, target staging metadata, and
    // a stable foreground process before the driver can interact again.
    if (
      waitState.clearedObservations >= E2E_ANDROID_RESTART_STABLE_OBSERVATIONS
    ) {
      logE2eFixture("android automatic restart observed", {
        attempt,
        bundleId,
        clearedObservations: waitState.clearedObservations,
        focusedPackage: lastFocusedPackage,
        processId: lastProcessId || null,
        releaseId,
      });
      androidLaunchLogMarker = null;
      return {
        bundleId,
        focusedPackage: lastFocusedPackage,
        processId: lastProcessId || null,
        releaseId,
      };
    }

    await abortableSleep(E2E_ANDROID_FOREGROUND_POLL_MS, signal);
  }

  const nativeLogPath = writeResultDiagnosticFile(
    "wait-for-android-restart-native.log",
    lastNativeLogs,
  );
  throw createEndpointError(
    `Timed out waiting for the Android automatic restart; nativeRestart=${String(lastHasNativeRestartEvidence)}, focusedPackage=${String(lastFocusedPackage)}, processId=${lastProcessId || "none"}`,
    {
      expected: { bundleId, releaseId },
      nativeLogPath,
      observed: {
        metadata: lastMetadata,
        metadataState: getMetadataState(lastMetadata.value),
        nativeRestart: lastHasNativeRestartEvidence,
      },
    },
  );
}

function getAndroidWindowOutput() {
  return captureCommand(
    "adb",
    ["-s", deviceId as string, "shell", "dumpsys", "window", "windows"],
    { allowFailure: true },
  );
}

function getAndroidAnrPackage(windowOutput: string) {
  const match = windowOutput.match(
    /Window\{[^\n]*Application Not Responding:\s*([A-Za-z0-9._]+)/i,
  );
  return match?.[1] ?? null;
}

function androidAnrStopPackages(anrPackage: string) {
  if (anrPackage === "system" || anrPackage === "com.android.systemui") {
    return [];
  }
  return [anrPackage];
}

async function dismissAndroidAnrWindow(reason: string) {
  let anrPackage = getAndroidAnrPackage(getAndroidWindowOutput());
  if (!anrPackage) {
    return false;
  }

  logE2eFixture("android dismiss anr window", {
    anrPackage,
    reason,
  });

  for (
    let attempt = 1;
    attempt <= E2E_ANDROID_ANR_DISMISS_ATTEMPTS;
    attempt += 1
  ) {
    for (const stopPackage of androidAnrStopPackages(anrPackage)) {
      captureCommand(
        "adb",
        ["-s", deviceId as string, "shell", "am", "force-stop", stopPackage],
        { allowFailure: true },
      );
    }
    captureCommand(
      "adb",
      ["-s", deviceId as string, "shell", "input", "keyevent", "KEYCODE_ENTER"],
      { allowFailure: true },
    );

    await sleep(E2E_ANDROID_FOREGROUND_POLL_MS);
    anrPackage = getAndroidAnrPackage(getAndroidWindowOutput());
    if (!anrPackage) {
      logE2eFixture("android anr window dismissed", {
        attempt,
        reason,
      });
      return true;
    }
  }

  logE2eFixture("android anr window still visible", {
    anrPackage,
    attempts: E2E_ANDROID_ANR_DISMISS_ATTEMPTS,
    reason,
  });
  return true;
}

type WaitForMetadataOptions = {
  attempts?: number;
  instance?: AppInstance;
  releaseId?: string;
  recoveredStableBundleId?: string;
  relaunchLimit?: number;
  signal?: AbortSignal;
};

function resolveMetadataWaitOption(
  value: number | undefined,
  fallback: number,
) {
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}

async function waitForIosMetadataState(
  bundleId: string,
  verificationPending: boolean,
  options: WaitForMetadataOptions = {},
) {
  let totalAttempts = 0;
  const attempts = resolveMetadataWaitOption(
    options.attempts,
    E2E_METADATA_WAIT_ATTEMPTS_PER_LAUNCH,
  );
  const relaunchLimit = resolveMetadataWaitOption(
    options.relaunchLimit,
    E2E_METADATA_WAIT_RELAUNCH_LIMIT,
  );
  const recoveredStableBundleId = options.recoveredStableBundleId;
  const instance = options.instance ?? "main";

  for (
    let relaunchIndex = 0;
    relaunchIndex <= relaunchLimit;
    relaunchIndex += 1
  ) {
    for (let index = 0; index < attempts; index += 1) {
      throwIfAborted(options.signal);
      totalAttempts += 1;

      const metadata = readIosMetadataSnapshot(instance);
      if (metadata.value) {
        const metadataState = getMetadataState(metadata.value);

        if (
          isExpectedMetadataStateReached(
            metadataState,
            bundleId,
            verificationPending,
            options.releaseId,
          )
        ) {
          return;
        }

        if (verificationPending && recoveredStableBundleId) {
          const launchReport = readOptionalJsonSnapshot(
            path.join(ensureStorePath(instance), "launch-report.json"),
          );
          if (
            isExpectedCrashRecoveryReached(
              metadataState,
              getLaunchReportState(launchReport.value),
              bundleId,
              recoveredStableBundleId,
            )
          ) {
            return;
          }
        }
      }
      await abortableSleep(E2E_POLL_INTERVAL_MS, options.signal);
    }

    const metadata = readIosMetadataSnapshot(instance);
    const metadataState = getMetadataState(metadata.value);
    if (
      relaunchIndex === relaunchLimit ||
      metadataState.verificationPending === true
    ) {
      break;
    }

    logE2eFixture("ios metadata wait retry", {
      expectedBundleId: bundleId,
      instance,
      expectedVerificationPending: verificationPending,
      observed: metadataState,
      relaunchAttempt: relaunchIndex + 1,
      relaunchLimit,
    });
    await prepareAppLaunch();
    launchIosApp();
    await abortableSleep(E2E_IOS_LAUNCH_SETTLE_MS, options.signal);
  }

  throw createWaitForMetadataTimeoutError({
    attempts: totalAttempts,
    bundleId,
    ...readIosWaitForMetadataDiagnostics(instance),
    verificationPending,
  });
}

async function waitForAndroidMetadataState(
  bundleId: string,
  verificationPending: boolean,
  options: WaitForMetadataOptions = {},
) {
  let totalAttempts = 0;
  const attempts = resolveMetadataWaitOption(
    options.attempts,
    E2E_ANDROID_METADATA_WAIT_ATTEMPTS_PER_LAUNCH,
  );
  const relaunchLimit = resolveMetadataWaitOption(
    options.relaunchLimit,
    E2E_METADATA_WAIT_RELAUNCH_LIMIT,
  );
  const recoveredStableBundleId = options.recoveredStableBundleId;
  const instance = options.instance ?? "main";

  for (
    let relaunchIndex = 0;
    relaunchIndex <= relaunchLimit;
    relaunchIndex += 1
  ) {
    for (let index = 0; index < attempts; index += 1) {
      throwIfAborted(options.signal);
      totalAttempts += 1;

      const metadata = readAndroidMetadataSnapshot(
        "wait-for-metadata-metadata.json",
        instance,
      );
      if (metadata.value) {
        const metadataState = getMetadataState(metadata.value);
        if (
          isExpectedMetadataStateReached(
            metadataState,
            bundleId,
            verificationPending,
            options.releaseId,
          )
        ) {
          return;
        }

        if (verificationPending && recoveredStableBundleId) {
          const launchReport = readAndroidStoreSnapshot(
            "launch-report.json",
            "wait-for-metadata-launch-report.json",
            instance,
          );
          if (
            isExpectedCrashRecoveryReached(
              metadataState,
              getLaunchReportState(launchReport.value),
              bundleId,
              recoveredStableBundleId,
            )
          ) {
            return;
          }
        }
      }
      await abortableSleep(E2E_POLL_INTERVAL_MS, options.signal);
    }

    const metadata = readAndroidMetadataSnapshot(
      "wait-for-metadata-metadata.json",
      instance,
    );
    const metadataState = getMetadataState(metadata.value);
    if (
      relaunchIndex === relaunchLimit ||
      metadataState.verificationPending === true
    ) {
      break;
    }

    logE2eFixture("android metadata wait relaunch", {
      expectedBundleId: bundleId,
      instance,
      expectedVerificationPending: verificationPending,
      observed: metadataState,
      relaunchAttempt: relaunchIndex + 1,
      relaunchLimit,
    });
    await prepareAppLaunch();
    launchAndroidApp();
    await abortableSleep(E2E_ANDROID_LAUNCH_SETTLE_MS, options.signal);
  }

  throw createWaitForMetadataTimeoutError({
    attempts: totalAttempts,
    bundleId,
    ...readAndroidWaitForMetadataDiagnostics(instance),
    verificationPending,
  });
}

function iosAppPid(): string | undefined {
  const jobs = captureCommand(
    "xcrun",
    ["simctl", "spawn", deviceId as string, "launchctl", "list"],
    { allowFailure: true },
  );
  // `<pid>\t<status>\tUIKitApplication:<bundle ID>[...]`; a stopped app has
  // no pid, or no job at all.
  const line = jobs
    .split("\n")
    .find(
      (line) =>
        line.includes(`\tUIKitApplication:${fixtureSession.appId}[`) &&
        /^\d+\t/.test(line),
    );
  return line?.split("\t")[0];
}

function isIosAppRunning() {
  return iosAppPid() !== undefined;
}

function isFixtureAppRunning() {
  return fixtureSession.platform === "ios"
    ? isIosAppRunning()
    : getAndroidProcessId().trim().length > 0;
}

/**
 * An uncaught fatal, unlike main's handled ones, may leave the system's "app
 * has stopped" dialog over the relaunched app.
 */
function closeAndroidSystemDialogs() {
  captureCommand(
    "adb",
    [
      "-s",
      deviceId as string,
      "shell",
      "am",
      "broadcast",
      "-a",
      "android.intent.action.CLOSE_SYSTEM_DIALOGS",
    ],
    { allowFailure: true },
  );
}

/**
 * Starts the app again once it has stayed stopped: nothing restarts a process
 * that a named instance's fatal ended (iOS never restarts an app, and
 * Android restarts only for main), yet the instance rolls back only at its
 * next start.
 */
function createRelaunchWhenStopped(signal?: AbortSignal) {
  let polls = 0;
  let stoppedObservations = 0;
  let relaunches = 0;
  return async () => {
    // A process probe costs more than a store read, so it runs once a second.
    polls += 1;
    if (polls % E2E_POLLS_PER_PROCESS_PROBE !== 0) return;
    if (isFixtureAppRunning()) {
      stoppedObservations = 0;
      return;
    }
    stoppedObservations += 1;
    if (
      stoppedObservations < E2E_STOPPED_OBSERVATIONS_BEFORE_RELAUNCH ||
      relaunches >= E2E_NAMED_CRASH_RELAUNCH_LIMIT
    ) {
      return;
    }
    stoppedObservations = 0;
    relaunches += 1;
    logE2eFixture("named instance crash relaunch", {
      appId: fixtureSession.appId,
      platform: fixtureSession.platform,
      relaunches,
    });
    if (fixtureSession.platform === "ios") {
      launchIosApp();
      await abortableSleep(E2E_IOS_LAUNCH_SETTLE_MS, signal);
    } else {
      closeAndroidSystemDialogs();
      launchAndroidApp({ forceStop: false });
      await abortableSleep(E2E_ANDROID_LAUNCH_SETTLE_MS, signal);
    }
  };
}

function readCrashRecoveryDiagnostics(
  instance: AppInstance,
  artifactNames: CrashRecoveryArtifactNames,
) {
  return fixtureSession.platform === "ios"
    ? readIosRecoveryDiagnostics(instance)
    : readAndroidRecoveryDiagnostics(artifactNames, instance);
}

const CRASH_MARKER_WAIT_ATTEMPTS = 240;

/**
 * Waits until `instance`'s crash marker charges `bundleId`, or until its next
 * start already consumed the marker into a RECOVERED report (a process that
 * died and restarted on its own). A named instance's JavaScript fatal writes
 * the marker but need not end the process: iOS's bridgeless runtime stops
 * that runtime and keeps the app, and main, running.
 */
async function waitForCrashMarker(
  input: { bundleId: string; instance: AppInstance },
  signal?: AbortSignal,
) {
  const artifactNames = createCrashRecoveryArtifactNames({
    crashedBundleId: input.bundleId,
    stableBundleId: "marker-wait",
  });
  for (let index = 0; index < CRASH_MARKER_WAIT_ATTEMPTS; index += 1) {
    throwIfAborted(signal);
    const diagnostics = readCrashRecoveryDiagnostics(
      input.instance,
      artifactNames,
    );
    if (
      isCrashMarkerAskingRollback(diagnostics.crashMarker.value, input.bundleId)
    ) {
      return { crashMarker: diagnostics.crashMarker.value };
    }
    const report = getLaunchReportState(diagnostics.launchReport.value);
    if (
      report.status === "RECOVERED" &&
      report.fromBundleId === input.bundleId
    ) {
      return { crashMarkerConsumed: true };
    }
    await abortableSleep(E2E_POLL_INTERVAL_MS, signal);
  }
  throw createEndpointError(
    `The ${input.instance} crash marker never charged bundle ${input.bundleId}`,
    {
      ...readCrashRecoveryDiagnostics(input.instance, artifactNames),
      attempts: CRASH_MARKER_WAIT_ATTEMPTS,
      instance: input.instance,
    },
  );
}

// A process probe costs more than a store read, so the exit wait probes
// once a second.
const APP_EXIT_PROBE_INTERVAL_MS = 1_000;

/**
 * Waits until `bundleId`'s post-content fatal has ended the app: the line it
 * logs right before the fatal, from this launch, then a process that stays
 * stopped. Nothing restarts the app after a crash that main's monitoring no
 * longer watches, so the scenario starts it again itself.
 */
async function waitForAppExit(
  input: { bundleId: string },
  signal?: AbortSignal,
) {
  const ios = fixtureSession.platform === "ios";
  const launchLogMarker = ios ? null : androidLaunchLogMarker;
  if (!ios && !launchLogMarker) {
    throw new Error("Missing Android launch log marker");
  }
  // iOS reads the stream the launch started; a launch this server didn't
  // prepare gets one from now.
  if (ios && !iosLaunchLogStream) {
    iosLaunchLogStream = startIosLaunchLogStream();
  }
  const stream = ios ? iosLaunchLogStream : null;
  const readLogs = () =>
    stream
      ? stream.output
      : captureCommand(
          "adb",
          [
            "-s",
            deviceId as string,
            "logcat",
            "-d",
            "-v",
            "brief",
            "HotUpdaterE2E:I",
            `${appFixture.android.appLogTag}:I`,
            "*:S",
          ],
          { allowFailure: true, maxBuffer: 1024 * 1024 },
        );

  let state = initialAppExitWaitState;
  let logs = "";
  const deadline = Date.now() + POST_CONTENT_CRASH_EXIT_WAIT_MS;
  const logPath = `app-exit-${input.bundleId}-${Date.now()}.log`;
  try {
    while (true) {
      throwIfAborted(signal);
      if (stream?.error) throw stream.error;
      logs = readLogs();
      state = advanceAppExitWait(state, {
        crashLogged: hasPostContentCrashAfterMarker(
          logs,
          launchLogMarker,
          input.bundleId,
        ),
        running: isFixtureAppRunning(),
      });
      if (isAppExitProved(state, E2E_STOPPED_OBSERVATIONS_BEFORE_RELAUNCH)) {
        if (appFixture.postContentFatalPersistsCrashMarker) {
          const { crashMarker } = readCrashRecoveryDiagnostics(
            "main",
            createCrashRecoveryArtifactNames({
              crashedBundleId: input.bundleId,
              stableBundleId: "post-content",
            }),
          );
          if (
            crashMarker.value?.bundleId !== input.bundleId ||
            crashMarker.value.shouldRollback !== false
          ) {
            throw createEndpointError(
              "Post-content fatal did not persist a recovery marker for the running bundle.",
              { bundleId: input.bundleId, crashMarker },
            );
          }
        }
        // An uncaught fatal may leave the system's "app has stopped" dialog.
        if (!ios) closeAndroidSystemDialogs();
        logE2eFixture("post-content crash exit observed", {
          bundleId: input.bundleId,
          platform: fixtureSession.platform,
          stoppedObservations: state.stoppedObservations,
        });
        return { exitedBundleId: input.bundleId };
      }
      if (Date.now() >= deadline) break;
      await abortableSleep(APP_EXIT_PROBE_INTERVAL_MS, signal);
    }
  } finally {
    if (stream) stopIosLaunchLogStream();
    writeResultDiagnosticFile(logPath, logs);
  }
  throw createEndpointError(describeAppExitWaitFailure(state, input.bundleId), {
    ...readCrashRecoveryDiagnostics(
      "main",
      createCrashRecoveryArtifactNames({
        crashedBundleId: input.bundleId,
        stableBundleId: "app-exit",
      }),
    ),
    logPath,
    state,
    waitedMs: POST_CONTENT_CRASH_EXIT_WAIT_MS,
  });
}

/**
 * Ends the app if it still runs and starts it again: the instance whose
 * marker asks for a rollback rolls back only at its next start.
 */
async function restartFixtureApp(signal?: AbortSignal) {
  logE2eFixture("restart app for crash recovery", {
    appId: fixtureSession.appId,
    platform: fixtureSession.platform,
  });
  terminateFixtureApp();
  await abortableSleep(E2E_POLL_INTERVAL_MS, signal);
  if (fixtureSession.platform === "ios") {
    launchIosApp();
    await abortableSleep(E2E_IOS_LAUNCH_SETTLE_MS, signal);
  } else {
    closeAndroidSystemDialogs();
    launchAndroidApp({ forceStop: false });
    await abortableSleep(E2E_ANDROID_LAUNCH_SETTLE_MS, signal);
  }
}

async function waitForCrashRecovery(
  stableBundleId: string,
  crashedBundleId: string,
  options: {
    attempts?: number;
    instance?: AppInstance;
    /** Start the app again first, unless it already recovered. */
    restartApp?: boolean;
    signal?: AbortSignal;
  } = {},
) {
  const instance = options.instance ?? "main";
  // Built-in bundle IDs, unlike OTA IDs, end with the fixed suffix.
  const stableIsBuiltIn = stableBundleId.endsWith(
    BUILT_IN_MIN_BUNDLE_ID_SUFFIX,
  );
  if (options.restartApp) {
    const diagnostics = readCrashRecoveryDiagnostics(
      instance,
      createCrashRecoveryArtifactNames({ crashedBundleId, stableBundleId }),
    );
    const recovered = isCrashRecovered({
      crashedBundleId,
      launchReportState: getLaunchReportState(diagnostics.launchReport.value),
      metadataState: getMetadataState(diagnostics.metadata.value),
      stableBundleId,
      stableIsBuiltIn,
    });
    if (!recovered) await restartFixtureApp(options.signal);
  }
  const launchLogMarker = androidLaunchLogMarker;
  if (fixtureSession.platform === "android" && !launchLogMarker) {
    throw new Error("Missing Android launch log marker");
  }
  let readyObservations = 0;
  return waitForCrashRecoveryState({
    // A named instance's wait also probes the process, so it polls less to
    // fail with its own diagnostics inside the client's request timeout.
    attempts: options.attempts ?? (instance === "main" ? 360 : 240),
    // A named instance's fatal ends the process with no restart of its own.
    beforePoll:
      instance === "main"
        ? undefined
        : createRelaunchWhenStopped(options.signal),
    crashedBundleId,
    createTimeoutError: createWaitForRecoveryTimeoutError,
    getLaunchReportState,
    getMetadataState,
    isAndroidRecoveryReady: () => {
      const ready = isAndroidRecoveryProcessReady({
        appId: fixtureSession.appId,
        focusedPackage: getAndroidFocusedPackage(),
        // Main's recovery restarts the app natively; the wait above starts
        // it for a named instance.
        hasNativeRestartEvidence:
          instance !== "main" ||
          hasNativeRestartEvidenceAfterMarker(
            readAndroidAutomaticRestartLogs(),
            launchLogMarker as string,
            appFixture.android.restartEvidence.recovered,
          ),
        processId: getAndroidProcessId(),
      });
      readyObservations = ready ? readyObservations + 1 : 0;
      return readyObservations >= E2E_ANDROID_RESTART_STABLE_OBSERVATIONS;
    },
    platform: fixtureSession.platform,
    pollIntervalMs: E2E_POLL_INTERVAL_MS,
    readDiagnostics: (artifactNames) =>
      readCrashRecoveryDiagnostics(instance, artifactNames),
    signal: options.signal,
    sleepMs: abortableSleep,
    stableBundleId,
    stableIsBuiltIn,
  });
}

async function prepareAppLaunch() {
  assertConfiguredBaseUrl();
  await seedMissingE2ECohort();

  if (fixtureSession.platform === "ios") {
    captureCommand(
      "xcrun",
      ["simctl", "terminate", deviceId as string, fixtureSession.appId],
      { allowFailure: true },
    );
    await sleep(E2E_POLL_INTERVAL_MS);
    // Only this launch's lines count, as Android's launch marker bounds its.
    stopIosLaunchLogStream();
    iosLaunchLogStream = startIosLaunchLogStream();
    return prepareE2eStartupCheck();
  }

  if (fixtureSession.platform !== "android") {
    return {};
  }

  const focusedPackage = getAndroidFocusedPackage();
  const alreadyFocused = focusedPackage === fixtureSession.appId;
  logE2eFixture("android prepare app launch", {
    alreadyFocused,
    focusedPackage,
    targetAppId: fixtureSession.appId,
  });

  await dismissAndroidAnrWindow("prepare-app-launch");

  ensureAndroidReverse();
  ensureAndroidControlReverse();
  if (!alreadyFocused) {
    captureCommand(
      "adb",
      [
        "-s",
        deviceId as string,
        "shell",
        "am",
        "force-stop",
        fixtureSession.appId,
      ],
      { allowFailure: true },
    );
    await sleep(E2E_POLL_INTERVAL_MS);
  }

  androidLaunchLogMarker = `HotUpdaterE2ELaunch:${randomUUID()}`;
  captureCommand("adb", [
    "-s",
    deviceId as string,
    "shell",
    "log",
    "-t",
    "HotUpdaterE2E",
    androidLaunchLogMarker,
  ]);

  return { alreadyFocused, ...prepareE2eStartupCheck(alreadyFocused) };
}

/**
 * Backs up the inputs deploys write in the shared checkout and resets them to
 * the example's: the config, the env file, both patch surfaces, the fixture
 * assets, the app's dependencies, and the native public key.
 */
async function resetCheckoutInputs() {
  if (!fixtureSession.appBackupPath) {
    fixtureSession.appBackupPath = await backupFile(
      fixtureSession.appSourceFile,
    );
  }
  // Only a brownfield target's app has the widget runtime.
  if (
    !fixtureSession.widgetAppBackupPath &&
    currentE2eTarget().kind === "brownfield"
  ) {
    fixtureSession.widgetAppBackupPath = await backupFile(
      fixtureSession.widgetAppSourceFile,
    );
  }
  if (!fixtureSession.configBackupPath) {
    fixtureSession.configBackupPath = await backupFile(
      fixtureSession.configSourceFile,
    );
  }
  if (!fixtureSession.envBackupPath) {
    fixtureSession.envBackupPath = await backupFile(
      fixtureSession.envSourceFile,
    );
  }
  if (!fixtureSession.sizeAwareLargeAssetBackupCaptured) {
    fixtureSession.sizeAwareLargeAssetBackupPath = await backupFile(
      fixtureSession.sizeAwareLargeAssetPath,
    );
    fixtureSession.sizeAwareLargeAssetBackupCaptured = true;
  }

  await restoreFile(
    fixtureSession.sizeAwareLargeAssetBackupPath,
    fixtureSession.sizeAwareLargeAssetPath,
  );
  await restoreMultiAssetFixtures();
  await removeAssetHeavyFixtures();
  await applyAppDependencies("default");
  await restoreFile(
    fixtureSession.configBackupPath,
    fixtureSession.configSourceFile,
  );
  await patchEnvRuntimeConfigUrl();
  await exportNativePublicKeyFromSigningKey();
  await applyAppScenario({
    bundleProfile: "default",
    marker: fixtureSession.initialMarker,
    mode: "reset",
    safeBundleIds: [],
  });
  // The widget's embedded bundle shows the same marker as the example's.
  if (currentE2eTarget().kind === "brownfield") {
    await applyAppScenario({
      bundleProfile: "default",
      marker: fixtureSession.initialMarker,
      mode: "reset",
      safeBundleIds: [],
      sourceFile: fixtureSession.widgetAppSourceFile,
    });
  }
}

async function bootstrap(signal?: AbortSignal) {
  if (fixtureSession.bootstrapResult) {
    logE2eFixture("bootstrap result reused", {
      platform: fixtureSession.platform,
    });
    return fixtureSession.bootstrapResult;
  }

  fixtureSession.builtInBundleId = null;
  fixtureSession.deployedBundles = [];
  fixtureSession.observedInsightsEvents = [];
  fixtureSession.storePath = null;
  handleConfigureProxy({
    artifactDelayMs: 0,
    catalogDelayMs: 0,
    catalogMode: "live",
    holdArtifacts: false,
    replayGeneration: null,
    reset: true,
  });

  await waitForLocalProviderReady();
  await clearProviderReleasesAfterReadiness();
  // Deploy jobs of this checkout build from these inputs: they are backed
  // up and reset only while no deploy of this checkout holds them, so a
  // backup is never a deploy's input and no build reads them half reset.
  // Other shards' checkouts have locks of their own. Nothing here runs
  // inside a deploy, and nothing inside takes the lock again.
  await withCheckoutInputsLock("bootstrap", signal, resetCheckoutInputs);

  fixtureSession.bootstrapResult = {
    emptyCrashHistoryText: "No crashed bundles recorded\\.",
    initialMarker: fixtureSession.initialMarker,
  };
  return fixtureSession.bootstrapResult;
}

async function captureBuiltInBundleId() {
  const builtInBundleId = BUILT_IN_MIN_BUNDLE_ID_SUFFIX;

  fixtureSession.builtInBundleId = builtInBundleId;

  return { builtInBundleId };
}

async function deployFixtureBundle(
  request: DeployBundleRequest,
  context?: JobExecutionContext,
) {
  const signal = context?.signal;
  const bundleProfile = resolveBundleProfile(request.bundleProfile);
  const instance = request.instance ?? "main";
  // The widget's channel comes from its own Info.plist and manifest options,
  // so a widget bundle on any other channel would never reach it.
  if ((instance === "widget") !== (request.channel === WIDGET_CHANNEL)) {
    throw new Error(
      `The ${WIDGET_CHANNEL} channel carries only widget bundles, and widget bundles only that channel`,
    );
  }
  if (instance === "widget" && bundleProfile !== "default") {
    throw new Error("A widget deploy builds the default bundle profile only");
  }
  const remoteChannel = getFixtureChannel(request.channel);
  const patchEnabled =
    request.diffBaseBundleId !== undefined ||
    request.patchMaxBaseBundles !== undefined;

  const deployConfig: DeployConfigInput = {
    entryFile: instance === "widget" ? WIDGET_ENTRY_FILE : null,
    patchEnabled,
    patchMaxBaseBundles: request.patchMaxBaseBundles,
    strategy: request.strategy ?? "appVersion",
  };
  const appScenario: AppScenarioInput = {
    bundleProfile,
    marker: request.marker,
    mode: request.mode,
    safeBundleIds: request.safeBundleIds,
    sourceFile:
      instance === "widget"
        ? fixtureSession.widgetAppSourceFile
        : fixtureSession.appSourceFile,
  };

  const deployOutputPath = await fsPromises.mkdtemp(
    path.join(os.tmpdir(), "hu-e2e-deploy-"),
  );
  const args = [
    HOT_UPDATER_CLI_PATH,
    "deploy",
    "-p",
    fixtureSession.platform,
    "-t",
    request.targetAppVersion,
    "-c",
    remoteChannel,
    "-o",
    deployOutputPath,
  ];

  if (typeof request.rollout === "number") {
    args.push("-r", String(request.rollout));
  }

  if (request.forceUpdate) {
    args.push("-f");
  }

  if (request.disabled) {
    args.push("--disabled");
  }

  if (request.message) {
    args.push("-m", request.message);
  }

  const deployLogPath = path.join(
    fixtureSession.resultsDir,
    `deploy-${remoteChannel}-${request.marker}.log`,
  );
  logE2eFixture("deploy start", {
    bundleProfile,
    channel: request.channel,
    channelNamespace,
    command: `node ${args.join(" ")}`,
    instance,
    logPath: path.relative(REPO_DIR, deployLogPath),
    marker: request.marker,
    mode: request.mode,
    platform: fixtureSession.platform,
    remoteChannel,
    targetAppVersion: request.targetAppVersion,
  });
  let deployDurationMs = 0;
  // Deploy jobs of this checkout write its inputs (config, patch surface,
  // fixture assets) before their builds read them, so one deploy writes and
  // builds at a time: no build reads inputs another deploy is rewriting.
  let fixtureImageHashes: Record<string, string> = {};
  const deployOutput = await withCheckoutInputsLock(
    "deploy",
    signal,
    async () => {
      throwIfAborted(signal);
      fixtureImageHashes = await prepareDeployFixtureAssets(
        bundleProfile,
        request.marker,
      );
      throwIfAborted(signal);
      await applyDeployConfig(deployConfig);
      await applyAppScenario(appScenario);
      // The inputs stay locked while the build, in its turn among every
      // shard's builds, reads them.
      return withDeployProcessLock(signal, async () => {
        const deployStartedAt = Date.now();
        const deploy = (
          options: {
            allowFailure?: boolean;
            env?: NodeJS.ProcessEnv;
            logPath?: string;
          } = {},
        ) =>
          runLoggedCommand("node", args, {
            allowFailure: options.allowFailure,
            cwd: fixtureSession.exampleDir,
            env: { ...getHotUpdaterControlEnv(), ...options.env },
            logPath: options.logPath ?? deployLogPath,
            signal,
            onInterrupted: context?.markQuiescenceUncertain,
          });
        const output =
          request.signingKey === "foreign"
            ? await withForeignSigningKey(() => deploy())
            : request.signingKey === "secret"
              ? await withSecretSigningKey(deploy, deployLogPath)
              : await deploy();
        deployDurationMs = Date.now() - deployStartedAt;
        return output;
      });
    },
  );
  const releaseId = extractDeployReleaseId(deployOutput);
  if (!releaseId) {
    throw new Error(
      [
        "Failed to resolve deployed update ID from hot-updater deploy output.",
        `See ${deployLogPath}`,
      ].join("\n"),
    );
  }
  let deployed = await resolveDeployedRelease(releaseId, remoteChannel);
  const bundleId = deployed.release.bundle_id;
  if (bundleId === null) {
    throw new Error(`Deployed update ${releaseId} does not reference a file.`);
  }

  const deployTiming = {
    bundleProfile,
    channel: request.channel,
    durationMs: deployDurationMs,
    marker: request.marker,
    mode: request.mode,
    platform: fixtureSession.platform,
  };
  logE2eFixture("deploy timing", deployTiming);
  logE2eFixture("deploy done", {
    ...deployTiming,
    logPath: path.relative(REPO_DIR, deployLogPath),
  });
  await fsPromises.rm(deployOutputPath, { force: true, recursive: true });

  if (request.targetCohorts && request.targetCohorts.length > 0) {
    const updated = await patchProviderRelease(deployed.release.id, {
      targetCohorts: request.targetCohorts,
    });
    deployed = {
      ...deployed,
      catalog: updated.catalog,
      release: updated.release!,
    };
  }
  let bundle = await fetchProviderBundleById(bundleId);
  // A refused foreign-key bundle proves the app checks the key only when
  // the bundle carries a signature at all.
  if (
    request.signingKey !== undefined &&
    !bundle.manifestFileHash?.startsWith("sig:")
  ) {
    throw new Error(
      `The ${request.signingKey}-key deploy's bundle ${bundleId} carries no signature: its manifest hash is ${bundle.manifestFileHash}.`,
    );
  }
  if (shouldWaitForUpdateCheckVisibility(request)) {
    await waitForReleaseCatalogVisibility({
      bundleId,
      catalog: deployed.catalog,
      channel: remoteChannel,
      expectedFileHash: bundle.manifestFileHash,
      releaseId: deployed.release.id,
      signal,
    });
  }

  const diff =
    request.diffBaseBundleId !== undefined
      ? await resolveAutoPatchBundleDiff(request.diffBaseBundleId, bundleId)
      : null;
  bundle = await fetchProviderBundleById(bundleId);
  const patchBaseBundleIds = getBundlePatchBaseBundleIds(bundle);

  fixtureSession.deployedBundles.push({
    bundleId,
    bundleProfile,
    fixtureImageHashes,
    channel: remoteChannel,
    instance,
    diffBaseBundleId: diff?.baseBundleId ?? null,
    diffPatchAssetPath: diff?.patchAssetPath ?? null,
    enabled: deployed.release.enabled,
    marker: request.marker,
    mode: request.mode,
    patchBaseBundleIds,
    releaseId: deployed.release.id,
    rolloutCohortCount: deployed.release.rollout_cohort_count,
    scopeKey: deployed.release.scope_key,
    shouldForceUpdate: deployed.release.should_force_update,
    targetCohorts: [...deployed.release.target_cohorts],
  });

  return {
    catalogId: deployed.catalogId,
    bundleId,
    bundleProfile,
    channel: remoteChannel,
    diffBaseBundleId: diff?.baseBundleId,
    diffPatchAssetPath: diff?.patchAssetPath,
    enabled: deployed.release.enabled,
    generation: deployed.catalog.generation,
    instance,
    marker: request.marker,
    multiAssetPaths:
      bundleProfile === "multiAssetReplacement"
        ? MULTI_ASSET_FIXTURES.map((fixture) =>
            appFixture.imageManifestPaths === "content" ||
            fixtureSession.platform === "ios"
              ? fixture.manifestPath
              : fixture.androidManifestPath,
          )
        : undefined,
    patchBaseBundleIds,
    primaryBundleAssetPath: getPrimaryBundleAssetPath(),
    label: extractDeployReleaseLabel(deployOutput),
    releaseId: deployed.release.id,
    rolloutCohortCount: deployed.release.rollout_cohort_count,
    scopeKey: deployed.release.scope_key,
    shouldForceUpdate: deployed.release.should_force_update,
    targetCohorts: deployed.release.target_cohorts,
  };
}

async function updateFixtureRelease(
  request: PatchReleaseRequest,
  context?: JobExecutionContext,
) {
  const signal = context?.signal;
  throwIfAborted(signal);
  const result = await patchProviderRelease(request.releaseId, {
    enabled: request.enabled,
    rolloutCohortCount: request.rolloutCohortCount,
    shouldForceUpdate: request.shouldForceUpdate,
    targetCohorts: request.targetCohorts,
  });
  const release = result.release!;
  const channel = await withConfiguredDatabase(async ({ core }) =>
    (await core.listChannels()).find(
      (candidate) => candidate.id === release.channel_id,
    ),
  );
  if (channel === undefined) {
    throw new Error(`No Channel for Release ${request.releaseId}.`);
  }
  if (request.enabled === false && release.enabled === false) {
    await waitForReleaseCatalogExcludesRelease({
      catalog: result.catalog,
      channel: channel.name,
      releaseId: release.id,
      signal,
    });
  }

  updateTrackedReleaseRecord(request.releaseId, {
    enabled: release.enabled,
    rolloutCohortCount: release.rollout_cohort_count,
    shouldForceUpdate: release.should_force_update,
    targetCohorts: release.target_cohorts,
  });

  return {
    bundleId: release.bundle_id,
    channel: channel.name,
    enabled: release.enabled,
    generation: result.catalog.generation,
    releaseId: release.id,
    revision: release.revision,
    rolloutCohortCount: release.rollout_cohort_count,
    scopeKey: release.scope_key,
    shouldForceUpdate: release.should_force_update,
    targetCohorts: release.target_cohorts,
  };
}

/** A deploy's policy for a new release in the same scope as `release`. */
function deployPolicyOf(
  release: ReleaseRow,
  channel: string,
): DeployReleasePolicy {
  return {
    channel,
    enabled: release.enabled,
    fingerprintHash: release.fingerprint_hash,
    message: release.message,
    rolloutCohortCount: release.rollout_cohort_count,
    shouldForceUpdate: release.should_force_update,
    targetAppVersion: release.target_app_version,
    targetCohorts: [...release.target_cohorts],
  };
}

async function createFixtureRepublishedRelease(input: {
  sourceReleaseId: string;
  bundleId: string;
}) {
  const created = await withConfiguredDatabase(async ({ core }) => {
    const source = await core.getRelease(input.sourceReleaseId);
    if (source === null) {
      throw new Error(`Release ${input.sourceReleaseId} was not found.`);
    }
    const channel = (await core.listChannels()).find(
      (candidate) => candidate.id === source.channel_id,
    );
    if (channel === undefined) {
      throw new Error(`Channel ${source.channel_id} was not found.`);
    }
    const bundle = await core.getBundle(input.bundleId);
    if (bundle === null || bundle.bundle.platform !== source.platform) {
      throw new Error(`Bundle ${input.bundleId} was not found.`);
    }
    // A new release for the stored bundle, in the source's scope.
    const [result] = await core.deploy([
      {
        bundleId: input.bundleId,
        release: { ...deployPolicyOf(source, channel.name), enabled: true },
      },
    ]);
    if (result?.release == null) {
      throw new Error("Republish did not create a Release.");
    }
    return {
      catalogId: result.catalog.catalog_id,
      catalog: result.catalog,
      channel,
      release: result.release,
    };
  });

  await waitForReleaseCatalogVisibility({
    bundleId: created.release.bundle_id,
    catalog: created.catalog,
    channel: created.channel.name,
    expectedFileHash:
      created.release.bundle_id === null
        ? null
        : (await fetchProviderBundleById(created.release.bundle_id))
            .manifestFileHash,
    releaseId: created.release.id,
  });

  return {
    bundleId: created.release.bundle_id,
    generation: created.catalog.generation,
    kind: created.release.kind,
    releaseId: created.release.id,
    scopeKey: created.release.scope_key,
  };
}

async function seedCrashedBundleFrontier(input: {
  count: number;
  sourceReleaseId: string;
}) {
  return withConfiguredDatabase(async ({ core }) => {
    const sourceRelease = await core.getRelease(input.sourceReleaseId);
    if (sourceRelease?.bundle_id === null || sourceRelease === null) {
      throw new Error(
        `Release ${input.sourceReleaseId} must reference a Bundle.`,
      );
    }
    const source = await core.getBundle(sourceRelease.bundle_id);
    if (source === null) {
      throw new Error(`Bundle ${sourceRelease.bundle_id} was not found.`);
    }
    const channel = (await core.listChannels()).find(
      (candidate) => candidate.id === sourceRelease.channel_id,
    );
    if (channel === undefined) {
      throw new Error(`Channel ${sourceRelease.channel_id} was not found.`);
    }
    const sourceBundle = rowToBundle(source.bundle, []);

    const bundleIds: string[] = [];
    const releaseIds: string[] = [];
    let bundleIdFloor = sourceBundle.id;
    let generation: number | null = null;
    const baseTimeMs = Date.now();

    for (let index = 0; index < input.count; index += 1) {
      const bundleId = createUUIDv7After(bundleIdFloor, baseTimeMs + index);
      // A copy of the source bundle under a new id, deployed in its scope.
      const [published] = await core.deploy([
        {
          bundle: { ...sourceBundle, id: bundleId, patches: [] },
          release: deployPolicyOf(sourceRelease, channel.name),
        },
      ]);
      if (published?.release == null) {
        throw new Error("Crash-frontier republish did not create a Release.");
      }
      bundleIds.push(bundleId);
      releaseIds.push(published.release.id);
      generation = published.catalog.generation;
      bundleIdFloor = bundleId;
    }

    return {
      bundleIds,
      generation,
      releaseIds,
      safeBundleId: sourceBundle.id,
      safeReleaseId: sourceRelease.id,
    };
  });
}

async function computeRolloutSample(releaseId: string) {
  const release = await fetchProviderReleaseById(releaseId);
  const rolloutCohorts = getRolledOutNumericCohorts(
    releaseId,
    release.rollout_cohort_count,
  );

  if (rolloutCohorts.length === 0) {
    throw new Error(`Release ${releaseId} has no eligible numeric cohorts`);
  }

  const rolloutSet = new Set(rolloutCohorts);
  const excludedCohort = Array.from({ length: 1000 }, (_, index) => index + 1)
    .find((cohortValue) => !rolloutSet.has(cohortValue))
    ?.toString();

  if (!excludedCohort) {
    throw new Error(
      `Release ${releaseId} is rolled out to all numeric cohorts; no excluded sample exists`,
    );
  }

  return {
    excludedCohort,
    includedCohort: String(rolloutCohorts[0]),
    rolloutCohortCount: release.rollout_cohort_count,
  };
}

/**
 * Cohorts for a Remote Config percentage rule with `seed`: one inside
 * `[0, percent)`, one that only `[0, widenedPercent)` adds, and one outside
 * both. The rule shuffles the numeric cohorts as a rollout does.
 */
function computeRemoteConfigRolloutSample(args: {
  seed: string;
  percent: number;
  widenedPercent: number;
}) {
  const included = getRolledOutNumericCohorts(
    args.seed,
    Math.round(args.percent * 10),
  );
  const widened = getRolledOutNumericCohorts(
    args.seed,
    Math.round(args.widenedPercent * 10),
  );
  const includedSet = new Set(included);
  const widenedSet = new Set(widened);
  const widenedCohort = widened.find((cohort) => !includedSet.has(cohort));
  const excludedCohort = Array.from(
    { length: 1000 },
    (_, index) => index + 1,
  ).find((cohort) => !widenedSet.has(cohort));
  if (
    included[0] === undefined ||
    widenedCohort === undefined ||
    excludedCohort === undefined
  ) {
    throw new Error(
      `No Remote Config rollout sample for ${args.percent}% and ${args.widenedPercent}% of seed ${args.seed}`,
    );
  }
  return {
    includedCohort: String(included[0]),
    widenedCohort: String(widenedCohort),
    excludedCohort: String(excludedCohort),
  };
}

async function waitForMetadata(
  bundleId: string,
  verificationPending: boolean,
  options: WaitForMetadataOptions = {},
) {
  const releaseId =
    options.releaseId ??
    fixtureSession.deployedBundles.findLast(
      (record) => record.bundleId === bundleId,
    )?.releaseId;
  const releaseAwareOptions = { ...options, releaseId };
  throwIfAborted(options.signal);
  if (fixtureSession.platform === "ios") {
    await waitForIosMetadataState(
      bundleId,
      verificationPending,
      releaseAwareOptions,
    );
  } else {
    await waitForAndroidMetadataState(
      bundleId,
      verificationPending,
      releaseAwareOptions,
    );
  }

  return {};
}

function readBsdiffPatchLogs() {
  if (fixtureSession.platform === "ios") {
    return captureCommand(
      "xcrun",
      [
        "simctl",
        "spawn",
        deviceId as string,
        "log",
        "show",
        "--style",
        "compact",
        "--last",
        "10m",
        "--predicate",
        'eventMessage CONTAINS "HotUpdaterBsdiffPatchApplied"',
      ],
      { allowFailure: true },
    );
  }

  return captureCommand(
    "adb",
    [
      "-s",
      deviceId as string,
      "logcat",
      "-d",
      "-v",
      "time",
      "BundleStorage:D",
      "*:S",
    ],
    { allowFailure: true, maxBuffer: 8 * 1024 * 1024 },
  )
    .split("\n")
    .filter((line) => line.includes("HotUpdaterBsdiffPatchApplied"))
    .join("\n");
}

function readHotUpdaterNativeLogs() {
  if (fixtureSession.platform === "ios") {
    return captureCommand(
      "xcrun",
      [
        "simctl",
        "spawn",
        deviceId as string,
        "log",
        "show",
        "--style",
        "compact",
        "--last",
        "10m",
        "--predicate",
        [
          'eventMessage CONTAINS "BundleStorage"',
          'eventMessage CONTAINS "SignatureVerifier"',
          'eventMessage CONTAINS "HotUpdater"',
          'eventMessage CONTAINS "DecompressService"',
        ].join(" OR "),
      ],
      { allowFailure: true, maxBuffer: 8 * 1024 * 1024 },
    );
  }

  return captureCommand(
    "adb",
    [
      "-s",
      deviceId as string,
      "logcat",
      "-d",
      "-v",
      "time",
      "BundleStorage:D",
      "SignatureVerifier:D",
      "HotUpdaterRecovery:D",
      "DecompressService:D",
      `${appFixture.android.appLogTag}:E`,
      "*:S",
    ],
    { allowFailure: true, maxBuffer: 8 * 1024 * 1024 },
  );
}

function includesAllFragments(logs: string, fragments: string[]) {
  return fragments.every((fragment) => logs.includes(fragment));
}

function readBsdiffPatchStoreEvidence(args: {
  assetPath: string;
  baseBundleId: string;
}) {
  const record = fixtureSession.deployedBundles.find(
    (entry) =>
      entry.diffBaseBundleId === args.baseBundleId &&
      entry.diffPatchAssetPath === args.assetPath,
  );
  if (!record) {
    return {
      ok: false,
      reason: "tracked diff bundle not found",
    };
  }

  const diagnostics = readWaitForMetadataDiagnostics();
  const metadataState = getMetadataState(diagnostics.metadata.value);
  const bundleFile = readBundleFileSnapshot(record.bundleId);
  const manifest = readBundleManifestSnapshot(record.bundleId);
  const expectedHash = getManifestAssetFileHash(manifest, args.assetPath);
  const assetFile = readBundleAssetFileHash(record.bundleId, args.assetPath);
  const ok =
    metadataState.stableBundleId === null &&
    metadataState.stagingBundleId === record.bundleId &&
    metadataState.stagingSelection?.bundleId === record.bundleId &&
    metadataState.verificationPending === false &&
    hasManifestBackedBundleEvidence({
      assetFile,
      bundleFile,
      expectedHash,
      manifest,
    });

  return {
    assetFile,
    bundleFile,
    diagnostics,
    expectedHash,
    manifest,
    metadataState,
    ok,
    record,
    reason: ok ? null : "bundle-store state did not match patch evidence",
  };
}

function getPrimaryBundleAssetPath() {
  return fixtureSession.platform === "ios"
    ? "index.ios.bundle"
    : "index.android.bundle";
}

function isRecoverableAndroidAssetReadError(readError: string | null) {
  return (
    fixtureSession.platform === "android" &&
    readError !== null &&
    /ENOBUFS|Permission denied/i.test(readError)
  );
}

function hasManifestBackedBundleEvidence(args: {
  assetFile: ReturnType<typeof readBundleAssetFileHash>;
  bundleFile: ReturnType<typeof readBundleFileSnapshot>;
  expectedHash: string | null;
  manifest: JsonSnapshot;
}) {
  if (
    !args.bundleFile.exists ||
    !args.manifest.exists ||
    args.manifest.readError !== null ||
    args.expectedHash === null
  ) {
    return false;
  }

  if (
    args.assetFile.exists &&
    args.assetFile.readError === null &&
    args.assetFile.fileHash === args.expectedHash
  ) {
    return true;
  }

  return isRecoverableAndroidAssetReadError(args.assetFile.readError);
}

async function readManifestDiffState(args: {
  allowBsdiff?: boolean;
  bundleId: string;
  previousBundleId: string;
}) {
  const diagnostics = readWaitForMetadataDiagnostics();
  const metadataState = getMetadataState(diagnostics.metadata.value);
  const bundleFile = readBundleFileSnapshot(args.bundleId);
  const manifest = readBundleManifestSnapshot(args.bundleId);
  const assetPath = getPrimaryBundleAssetPath();
  const expectedHash = getManifestAssetFileHash(manifest, assetPath);
  const assetFile = readBundleAssetFileHash(args.bundleId, assetPath);
  const bsdiffLogs = readBsdiffPatchLogs();
  const bsdiffFragments = [
    "HotUpdaterBsdiffPatchApplied",
    `asset=${assetPath}`,
    `baseBundleId=${args.previousBundleId}`,
  ];
  const record =
    fixtureSession.deployedBundles.find(
      (entry) => entry.bundleId === args.bundleId,
    ) ?? null;
  const ok =
    metadataState.stableBundleId === null &&
    metadataState.stagingBundleId === args.bundleId &&
    metadataState.stagingSelection?.bundleId === args.bundleId &&
    metadataState.verificationPending === false &&
    hasManifestBackedBundleEvidence({
      assetFile,
      bundleFile,
      expectedHash,
      manifest,
    }) &&
    (args.allowBsdiff === true ||
      !includesAllFragments(bsdiffLogs, bsdiffFragments));

  return {
    assetFile,
    assetPath,
    bsdiffFragments,
    bsdiffLogs,
    bundleFile,
    diagnostics,
    expectedHash,
    manifest,
    metadataState,
    ok,
    record,
  };
}

async function assertBundleAssetsStored(args: {
  assetPaths: string[];
  bundleId: string;
}) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const evidence = readBundleAssetsStoredEvidence(args);
    if (evidence.ok) {
      logE2eFixture("bundle assets stored", {
        assetPaths: args.assetPaths,
        bundleId: args.bundleId,
        evidence: "manifest-and-bundle-store",
        platform: fixtureSession.platform,
      });
      return {};
    }

    await sleep(E2E_POLL_INTERVAL_MS);
  }

  throw createEndpointError(
    "Timed out waiting for bundle asset storage evidence.",
    readBundleAssetsStoredEvidence(args),
  );
}

async function assertMultipleAssetsReplaced(args: {
  assetPaths: string[];
  bundleId: string;
  previousBundleId: string;
}) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const evidence = readMultipleAssetsReplacementEvidence(args);
    if (evidence.ok) {
      logE2eFixture("multiple assets replaced", {
        assetPaths: args.assetPaths,
        bundleId: args.bundleId,
        evidence: "manifest-hash-change-and-bundle-store",
        platform: fixtureSession.platform,
        previousBundleId: args.previousBundleId,
      });
      return {};
    }

    await sleep(E2E_POLL_INTERVAL_MS);
  }

  throw createEndpointError(
    "Timed out waiting for multiple asset replacement evidence.",
    readMultipleAssetsReplacementEvidence(args),
  );
}

async function assertBsdiffPatchApplied(args: {
  assetPath: string;
  baseBundleId: string;
}) {
  const expectedFragments = [
    "HotUpdaterBsdiffPatchApplied",
    `asset=${args.assetPath}`,
    `baseBundleId=${args.baseBundleId}`,
  ];

  for (let attempt = 0; attempt < 40; attempt += 1) {
    const evidence = readBsdiffPatchStoreEvidence(args);
    const logs = readBsdiffPatchLogs();
    if (
      evidence.ok &&
      "record" in evidence &&
      includesAllFragments(logs, expectedFragments)
    ) {
      logE2eFixture("bsdiff patch applied", {
        assetPath: args.assetPath,
        baseBundleId: args.baseBundleId,
        bundleId: evidence.record.bundleId,
        evidence: "bundle-store-and-native-log",
        platform: fixtureSession.platform,
      });
      return {};
    }

    await sleep(E2E_POLL_INTERVAL_MS);
  }

  const logs = readBsdiffPatchLogs();
  const evidence = readBsdiffPatchStoreEvidence(args);
  throw createEndpointError(
    "Timed out waiting for bsdiff patch application evidence.",
    {
      assetPath: args.assetPath,
      baseBundleId: args.baseBundleId,
      expectedFragments,
      evidence,
      logsTail: logs.split("\n").slice(-20),
      platform: fixtureSession.platform,
    },
  );
}

async function assertManifestDiffApplied(args: {
  allowBsdiff?: boolean;
  bundleId: string;
  previousBundleId: string;
}) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const state = await readManifestDiffState(args);
    if (state.ok) {
      logE2eFixture("manifest diff applied without bsdiff patch", {
        bundleId: args.bundleId,
        evidence: "bundle-store-without-archive-or-bsdiff-log",
        platform: fixtureSession.platform,
        previousBundleId: args.previousBundleId,
      });
      return {};
    }

    await sleep(E2E_POLL_INTERVAL_MS);
  }

  const state = await readManifestDiffState(args);
  throw createEndpointError(
    "Timed out waiting for manifest diff install evidence.",
    {
      assetFile: state.assetFile,
      assetPath: state.assetPath,
      bsdiffLogMatched: includesAllFragments(
        state.bsdiffLogs,
        state.bsdiffFragments,
      ),
      bundleFile: state.bundleFile,
      bundleId: args.bundleId,
      diagnostics: state.diagnostics,
      expectedHash: state.expectedHash,
      manifest: state.manifest,
      metadataState: state.metadataState,
      platform: fixtureSession.platform,
      previousBundleId: args.previousBundleId,
      trackedBundleRecord: state.record,
    },
  );
}

function readFirstOtaReuseEvidence(bundleId: string) {
  const index =
    fixtureSession.platform === "ios"
      ? readOptionalJsonSnapshot(
          path.join(ensureStorePath(), "builtin-index-v1.json"),
        )
      : readAndroidStoreSnapshot(
          "builtin-index-v1.json",
          "builtin-index-v1.json",
        );
  const locators = index.value?.locators as Record<string, unknown> | undefined;
  const artifact = capturedArtifactSelections.findLast(
    (entry) => entry.targetBundleId === bundleId,
  );
  // Every file of the Bundle: in artifact protocol v2, the device asks for
  // the URLs of only the files it downloads.
  const assets = readManifestAssetPaths(bundleId).map((path) => ({
    fileUrl:
      artifact?.assets.find((asset) => asset.path === path)?.fileUrl ?? null,
    path,
  }));
  const archive = getRemoteTransfer(artifact?.archiveUrl ?? null);
  const finalFiles = readBundleAssetsStoredEvidence({
    bundleId,
    assetPaths: assets.map(({ path }) => path),
  });
  const reused = assets.filter(
    ({ path }) => typeof locators?.[path] === "string",
  );
  const evidence = assets.map(({ fileUrl, path: assetPath }) => {
    const proxyPath = fileUrl === null ? null : new URL(fileUrl).pathname;
    const transfer = (proxyPath && remoteAssetTransfers.get(proxyPath)) || {
      requests: 0,
      bytes: 0,
    };
    return {
      assetPath,
      reused: typeof locators?.[assetPath] === "string",
      // A file the device never asked a URL for was never downloaded.
      observed: proxyPath === null || proxyPath.startsWith("/e2e/proxy-url/"),
      ...transfer,
    };
  });
  const reusesEveryBuiltInFile = (required: typeof assets) =>
    index.exists &&
    index.readError === null &&
    archive.requests === 0 &&
    archive.bytes === 0 &&
    finalFiles.ok &&
    required.every(({ path }) => reused.some((asset) => asset.path === path)) &&
    evidence.every(
      (asset) =>
        asset.observed &&
        (asset.reused
          ? asset.requests === 0 && asset.bytes === 0
          : asset.requests > 0 && asset.bytes > 0),
    );

  if (appFixture.builtInBundleCarries === "none") {
    // A built-in bundle that carries none of an update's files leaves the
    // first OTA to download every file it lists, the images the binary also
    // packages included.
    const manifest = readBundleManifestSnapshot(bundleId);
    const imageHashes = [
      "builtin_reuse.png",
      "builtin_reuse_uncrunched.png",
    ].map((fileName) =>
      createHash("sha256")
        .update(fs.readFileSync(path.join(EXAMPLE_DIR, "src/test", fileName)))
        .digest("hex"),
    );
    const required = assets.filter(({ path }) =>
      imageHashes.includes(getManifestAssetFileHash(manifest, path) ?? ""),
    );
    return {
      archive,
      bundleId,
      platform: fixtureSession.platform,
      required: required.map(({ path }) => path),
      evidence,
      finalFiles,
      ok:
        imageHashes.every((hash) =>
          required.some(
            ({ path }) => getManifestAssetFileHash(manifest, path) === hash,
          ),
        ) &&
        archive.requests === 0 &&
        finalFiles.ok &&
        evidence.every(
          (asset) =>
            asset.observed &&
            !asset.reused &&
            asset.requests > 0 &&
            asset.bytes > 0,
        ),
    };
  }

  // App-local paths stay identical when E2E shards share a symlinked node_modules.
  const imageSuffix = "builtin_reuse.png";
  // Android release builds re-encode this PNG, so only its source matches.
  const crunchedImageSuffix = "builtin_reuse_uncrunched.png";
  // Android release builds compile this XML drawable to binary XML, so only a
  // download has its source.
  const compiledXmlSuffix = "builtin_reuse_vector.xml";
  // A font fixture is required too, so an empty resolver cannot satisfy this assertion.
  const required = assets.filter(
    ({ path }) =>
      path.endsWith(imageSuffix) ||
      path.endsWith(crunchedImageSuffix) ||
      path.endsWith("builtin_reuse.ttf"),
  );
  return {
    archive,
    bundleId,
    platform: fixtureSession.platform,
    required: required.map(({ path }) => path),
    evidence,
    finalFiles,
    ok:
      reusesEveryBuiltInFile(required) &&
      required.some(({ path }) => path.endsWith(imageSuffix)) &&
      required.some(({ path }) => path.endsWith(crunchedImageSuffix)) &&
      // Android's release build re-encodes it: only its recorded source matches.
      (fixtureSession.platform === "ios" ||
        finalFiles.assets.some(
          (asset) =>
            asset.assetPath.endsWith(crunchedImageSuffix) &&
            asset.builtInEquivalent,
        )) &&
      required.some(({ path }) => path.endsWith("builtin_reuse.ttf")) &&
      (fixtureSession.platform === "ios" ||
        (evidence.some(
          (asset) =>
            asset.assetPath.endsWith(compiledXmlSuffix) && !asset.reused,
        ) &&
          finalFiles.assets.some(
            (asset) =>
              asset.assetPath.endsWith(compiledXmlSuffix) &&
              asset.assetFile.fileHash === asset.expectedHash,
          ))),
  };
}

async function assertFirstOtaUsesBuiltInManifest(args: { bundleId: string }) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const state = readFirstOtaManifestState(args.bundleId);
    if (
      state.metadataState.stagingBundleId === args.bundleId &&
      state.metadataState.stagingSelection?.bundleId === args.bundleId &&
      hasManifestBackedBundleEvidence(state)
    ) {
      const reuse = readFirstOtaReuseEvidence(args.bundleId);
      if (!reuse.ok) {
        throw createEndpointError(
          appFixture.builtInBundleCarries === "none"
            ? "First OTA did not download every file it lists, including the images the binary also packages"
            : "First OTA did not reuse the built-in image and font files without downloads, or reused a compiled XML drawable instead of downloading its source",
          reuse,
        );
      }
      fs.writeFileSync(
        path.join(
          fixtureSession.resultsDir,
          `builtin-reuse-${args.bundleId}.json`,
        ),
        JSON.stringify(reuse, null, 2),
      );
      logE2eFixture("first OTA used built-in manifest", {
        assetPath: state.assetPath,
        bundleId: args.bundleId,
        bundleFilePath: state.bundleFile.path,
        evidence: "manifest-and-bundle-store",
        metadataPath: state.diagnostics.metadata.path,
        platform: fixtureSession.platform,
      });
      return {};
    }

    await sleep(E2E_POLL_INTERVAL_MS);
  }

  const state = readFirstOtaManifestState(args.bundleId);
  throw createEndpointError(
    "Timed out waiting for first OTA built-in manifest evidence.",
    {
      assetFile: state.assetFile,
      assetPath: state.assetPath,
      bundleId: args.bundleId,
      expectedHash: state.expectedHash,
      manifest: state.manifest,
      observedState: {
        bundleFile: state.bundleFile,
        metadata: state.diagnostics.metadata,
        metadataState: state.metadataState,
      },
      platform: fixtureSession.platform,
    },
  );
}

async function captureState(prefix: string) {
  const storePath = ensureStorePath();

  if (fixtureSession.platform === "ios") {
    const metadataPath = path.join(storePath, "metadata.json");
    await waitForFile(metadataPath);
    await fsPromises.copyFile(
      metadataPath,
      path.join(fixtureSession.resultsDir, `${prefix}-metadata.json`),
    );

    const launchReportPath = path.join(storePath, "launch-report.json");
    if (fs.existsSync(launchReportPath)) {
      await fsPromises.copyFile(
        launchReportPath,
        path.join(fixtureSession.resultsDir, `${prefix}-launch-report.json`),
      );
    }

    const crashHistoryPath = path.join(storePath, "crashed-history.json");
    if (fs.existsSync(crashHistoryPath)) {
      await fsPromises.copyFile(
        crashHistoryPath,
        path.join(fixtureSession.resultsDir, `${prefix}-crashed-history.json`),
      );
    } else if (prefix === "stable") {
      await fsPromises.writeFile(
        path.join(fixtureSession.resultsDir, `${prefix}-crashed-history.json`),
        JSON.stringify(EMPTY_CRASH_HISTORY, null, 2),
      );
    }

    return {};
  }

  copyAndroidFile(
    `${storePath}/metadata.json`,
    path.join(fixtureSession.resultsDir, `${prefix}-metadata.json`),
  );

  if (
    !copyAndroidFileIfExists(
      `${storePath}/crashed-history.json`,
      path.join(fixtureSession.resultsDir, `${prefix}-crashed-history.json`),
    ) &&
    prefix === "stable"
  ) {
    await fsPromises.writeFile(
      path.join(fixtureSession.resultsDir, `${prefix}-crashed-history.json`),
      JSON.stringify(EMPTY_CRASH_HISTORY, null, 2),
    );
  }

  copyAndroidFileIfExists(
    `${storePath}/launch-report.json`,
    path.join(fixtureSession.resultsDir, `${prefix}-launch-report.json`),
  );

  return {};
}

async function resetRemoteBundles() {
  remoteAssetProxyTargets.clear();
  handleConfigureProxy({
    artifactDelayMs: 0,
    catalogDelayMs: 0,
    catalogMode: "live",
    holdArtifacts: false,
    replayGeneration: null,
    reset: true,
  });
  await clearProviderReleasesAfterReadiness();

  logE2eFixture("remote Releases reset on demand", {
    platform: fixtureSession.platform,
  });

  return {};
}

/**
 * Registers the installed app binary as a native build with the real CLI,
 * `hot-updater native-build import <binary> --channel <its channel> --json`:
 * the simulator `.app` or the `.apk` the run installed. The channel is the
 * binary's own, which the scenario switches the app to at runtime, so
 * `--channel` names it; the binary keeps compiling in its default channel,
 * which the other scenarios run on. A binary an earlier run imported is
 * reported as `alreadyImported`, and the job succeeds. The MIN_BUNDLE_ID is
 * read from the binary's bytes here, apart from the CLI, and must be the
 * one the CLI registered. Its channel is the binary's own, so this deletes
 * the releases a failed earlier run left there.
 */
async function registerNativeBuildFixture(input: {
  appVersion: string;
  /** The other build goes on the channel of a run's build. */
  build?: "run" | "other";
  channel?: string;
}) {
  // Metro derives asset names from its modules' real paths in the checkout.
  if (appFixture.assetPathsFollowCheckout) {
    await assertDependenciesInCheckout({
      checkoutDir: REPO_DIR,
      projectDir: EXAMPLE_DIR,
    });
  }
  const platform = fixtureSession.platform;
  const build = input.build ?? "run";
  const artifactPath = (build === "run" ? nativeAppPath : otherNativeAppPath)(
    currentE2eTarget(),
    platform,
    REPO_DIR,
    process.env,
  );
  const minBundleId = await readArtifactMinBundleId(
    artifactPath,
    platform,
    appFixture.iosMinBundleIdIn,
  );
  const channel = input.channel ?? nativeBuildChannel(minBundleId);
  const logPath = path.join(
    fixtureSession.resultsDir,
    `native-build-import-${channel}-${build}.log`,
  );
  const output = await runLoggedCommand(
    "node",
    [
      HOT_UPDATER_CLI_PATH,
      "native-build",
      "import",
      artifactPath,
      "--channel",
      channel,
      "--json",
    ],
    {
      allowFailure: true,
      cwd: fixtureSession.exampleDir,
      env: getHotUpdaterControlEnv(),
      logPath,
    },
  );
  const result = parseNativeBuildImportOutput(output);
  const nativeBuild = result.nativeBuild;
  if (!result.ok || nativeBuild === null) {
    throw new Error(
      [
        "hot-updater native-build import refused the installed binary:",
        ...(result.problems ?? []).map(({ message }) => `- ${message}`),
        `See ${path.relative(REPO_DIR, logPath)}`,
      ].join("\n"),
    );
  }
  if (nativeBuild.min_bundle_id !== minBundleId) {
    throw new Error(
      `hot-updater native-build import registered built-in bundle ${nativeBuild.min_bundle_id}, but ${artifactPath} compiled in ${minBundleId}.`,
    );
  }
  if (nativeBuild.app_version !== input.appVersion) {
    throw new Error(
      `hot-updater native-build import registered app version ${nativeBuild.app_version}, but the scenario's build is ${input.appVersion}.`,
    );
  }
  await withConfiguredDatabase(({ core }) =>
    deleteChannelReleases({ core, channels: [channel], platform }),
  );
  // A scenario that registered a newer build on this channel, and may have
  // stopped midway, leaves it: the run's build must be the scope's only one.
  if (build === "run") {
    await clearNativeBuildScope({
      appVersion: input.appVersion,
      channel,
      keepId: nativeBuild.id,
    });
  }
  logE2eFixture("native build imported", {
    alreadyImported: result.alreadyImported === true,
    artifactPath,
    build,
    channel,
    minBundleId,
    nativeBuildId: nativeBuild.id,
    platform,
  });
  return {
    nativeBuildChannel: channel,
    nativeBuildId: nativeBuild.id,
    nativeBuildMinBundleId: minBundleId,
    nativeBuildRegistered: result.alreadyImported !== true,
  };
}

/**
 * Deletes the builds of a scope newer than the one to keep, with the real CLI
 * so their artifacts go too, and clears a mark it holds.
 */
async function clearNativeBuildScope(input: {
  appVersion: string;
  channel: string;
  keepId: string;
}) {
  const scope = {
    platform: fixtureSession.platform,
    channel: input.channel,
    fingerprintHash: null,
    appVersion: input.appVersion,
  };
  for (;;) {
    const newest = await withConfiguredDatabase(({ core }) =>
      core.findNativeBuild(scope),
    );
    if (newest === null || newest.id === input.keepId) break;
    await runLoggedCommand(
      "node",
      [
        HOT_UPDATER_CLI_PATH,
        "native-build",
        "delete",
        newest.id,
        "--yes",
        "--json",
      ],
      {
        cwd: fixtureSession.exampleDir,
        env: getHotUpdaterControlEnv(),
        logPath: path.join(
          fixtureSession.resultsDir,
          `native-build-delete-${newest.id}.log`,
        ),
      },
    );
  }
  await withConfiguredDatabase(({ core }) =>
    core.markNativeBuild(input.keepId, { storeBuild: false }),
  );
}

/** `hot-updater native-build mark <id> --json`: the store build of its scope. */
async function markNativeBuildFixture(input: { id: string }) {
  const logPath = path.join(
    fixtureSession.resultsDir,
    `native-build-mark-${input.id}.log`,
  );
  const output = await runLoggedCommand(
    "node",
    [HOT_UPDATER_CLI_PATH, "native-build", "mark", input.id, "--json"],
    {
      cwd: fixtureSession.exampleDir,
      env: getHotUpdaterControlEnv(),
      logPath,
    },
  );
  const { nativeBuild } = parseNativeBuildMarkOutput(output);
  if (nativeBuild?.id !== input.id || !nativeBuild.is_store_build) {
    throw new Error(
      `hot-updater native-build mark didn't mark ${input.id}. See ${path.relative(REPO_DIR, logPath)}`,
    );
  }
  return {};
}

/** Deletes the releases of a native build's channel. */
async function resetNativeBuildChannel(input: { channel: string }) {
  if (!input.channel.startsWith(NATIVE_BUILD_CHANNEL_PREFIX)) {
    throw new Error(`${input.channel} is no native build's channel.`);
  }
  const clearedReleaseIds = await withConfiguredDatabase(({ core }) =>
    deleteChannelReleases({
      core,
      channels: [input.channel],
      platform: fixtureSession.platform,
    }),
  );
  logE2eFixture("native build channel reset", {
    channel: input.channel,
    clearedReleaseIds,
    platform: fixtureSession.platform,
  });
  return {};
}

/**
 * Gives a bundle's patch from `baseBundleId` a base file hash no file has:
 * what a device sees when its built-in bundle is not the bytes the native
 * build registered, such as after store processing rewrote them.
 */
async function mismatchPatchBaseFileHash(input: {
  baseBundleId: string;
  bundleId: string;
}) {
  const bundle = await fetchProviderBundleById(input.bundleId);
  const patches = getBundlePatches(bundle);
  if (!patches.some((patch) => patch.baseBundleId === input.baseBundleId)) {
    throw createEndpointError("The bundle has no patch from this base", {
      ...input,
      observedBaseBundleIds: patches.map((patch) => patch.baseBundleId),
    });
  }
  await withConfiguredDatabase(({ core }) =>
    core.updateBundle(input.bundleId, {
      patches: patches.map((patch) =>
        patch.baseBundleId === input.baseBundleId
          ? { ...patch, baseFileHash: "0".repeat(64) }
          : patch,
      ),
    }),
  );
  logE2eFixture("patch base file hash mismatched", {
    ...input,
    platform: fixtureSession.platform,
  });
  return {};
}

async function resetLocalAppState() {
  headlessTransfer?.cancel();
  headlessTransfer = undefined;
  // What an earlier scenario that stopped midway left behind.
  updateServerUnreachable = false;
  if (alternateNativeBuildInstalled) installNativeBuild("run", true);
  resetE2eScreenState();
  fixtureSession.observedInsightsEvents = [];
  if (fixtureSession.platform === "ios") {
    await clearIosLocalBundleState();
  } else {
    clearAndroidLocalAppState();
  }
  await seedMissingE2ECohort();

  logE2eFixture("local app state reset on demand", {
    platform: fixtureSession.platform,
  });

  return {};
}

async function assertBundlePatchBases(args: {
  absentBaseBundleIds?: string[];
  bundleId: string;
  expectedBaseBundleIds?: string[];
}) {
  const bundle = await fetchProviderBundleById(args.bundleId);
  const observedBaseBundleIds = getBundlePatchBaseBundleIds(bundle);
  const expectedBaseBundleIds = args.expectedBaseBundleIds ?? [];
  const absentBaseBundleIds = args.absentBaseBundleIds ?? [];

  if (
    expectedBaseBundleIds.length > 0 &&
    observedBaseBundleIds.length !== expectedBaseBundleIds.length
  ) {
    throw createEndpointError(
      "Observed patch base bundle count did not match",
      {
        bundleId: args.bundleId,
        expectedBaseBundleIds,
        observedBaseBundleIds,
        platform: fixtureSession.platform,
      },
    );
  }

  if (
    expectedBaseBundleIds.some(
      (bundleId, index) => observedBaseBundleIds[index] !== bundleId,
    )
  ) {
    throw createEndpointError(
      "Observed patch base bundle order did not match",
      {
        bundleId: args.bundleId,
        expectedBaseBundleIds,
        observedBaseBundleIds,
        platform: fixtureSession.platform,
      },
    );
  }

  const unexpectedBaseBundleIds = absentBaseBundleIds.filter((bundleId) =>
    observedBaseBundleIds.includes(bundleId),
  );

  if (unexpectedBaseBundleIds.length > 0) {
    throw createEndpointError(
      "Observed unexpected patch base bundle ids on target bundle",
      {
        absentBaseBundleIds,
        bundleId: args.bundleId,
        observedBaseBundleIds,
        platform: fixtureSession.platform,
        unexpectedBaseBundleIds,
      },
    );
  }

  logE2eFixture("bundle patch bases verified", {
    bundleId: args.bundleId,
    observedBaseBundleIds,
    platform: fixtureSession.platform,
  });

  return {
    observedBaseBundleIds,
  };
}

async function assertMetadataActive(
  bundleId: string,
  {
    absentBundleIds = [],
    instance = "main",
  }: { absentBundleIds?: readonly string[]; instance?: AppInstance } = {},
) {
  const storePath = ensureStorePath(instance);
  const metadata =
    fixtureSession.platform === "ios"
      ? readJson(path.join(storePath, "metadata.json"))
      : (() => {
          const probePath = path.join(
            fixtureSession.resultsDir,
            instanceFileName(instance, "metadata-assert.json"),
          );
          copyAndroidFile(`${storePath}/metadata.json`, probePath);
          return readJson(probePath);
        })();

  const releaseId = fixtureSession.deployedBundles.findLast(
    (record) => record.bundleId === bundleId,
  )?.releaseId;
  assertMetadataState(metadata, bundleId, releaseId);
  // Bundles another instance staged never land in this one's store.
  const present = absentBundleIds.filter((absentBundleId) =>
    fixtureSession.platform === "ios"
      ? fs.existsSync(path.join(storePath, absentBundleId))
      : androidPathExists(`${storePath}/${absentBundleId}`),
  );
  if (present.length > 0) {
    throw createEndpointError(
      `The ${instance} bundle store holds bundles it never staged: ${present.join(", ")}`,
      { instance, present, storePath },
    );
  }
  return {};
}

async function assertMetadataResetState(instance: AppInstance = "main") {
  const attempts = 120;

  for (let index = 0; index < attempts; index += 1) {
    const diagnostics = readWaitForMetadataDiagnostics(instance);

    if (!diagnostics.metadata.exists) {
      return {};
    }

    if (diagnostics.metadata.value) {
      try {
        assertMetadataReset(diagnostics.metadata.value);
        return {};
      } catch (error) {
        if (!(error instanceof Error)) {
          throw error;
        }
      }
    }

    await sleep(E2E_POLL_INTERVAL_MS);
  }

  const diagnostics = readWaitForMetadataDiagnostics(instance);
  throw createWaitForMetadataResetTimeoutError({
    attempts,
    ...diagnostics,
  });
}

async function assertLaunchReportState({
  fromBundleId,
  fromReleaseId,
  instance = "main",
  optional,
  status,
  toBundleId,
  toReleaseId,
}: LaunchReportAssertion) {
  let launchReportPath =
    fixtureSession.platform === "ios"
      ? path.join(ensureStorePath(instance), "launch-report.json")
      : path.join(
          fixtureSession.resultsDir,
          instanceFileName(instance, "launch-report-assert.json"),
        );

  if (fixtureSession.platform === "android") {
    if (
      !copyAndroidFileIfExists(
        `${ensureStorePath(instance)}/launch-report.json`,
        launchReportPath,
      )
    ) {
      if (optional) {
        return {};
      }
      if (instance !== "main") {
        throw new Error(`The ${instance} launch-report.json is missing`);
      }
      const recoveryLaunchReportPath = androidRecoveryLaunchReportPath({
        crashedBundleId: fromBundleId,
        stableBundleId: toBundleId,
      });
      if (!fs.existsSync(recoveryLaunchReportPath)) {
        throw new Error("launch-report.json is missing");
      }
      launchReportPath = recoveryLaunchReportPath;
    }
  } else if (!fs.existsSync(launchReportPath)) {
    if (optional) {
      return {};
    }
    throw new Error("launch-report.json is missing");
  }

  assertLaunchReport(launchReportPath, {
    fromBundleId,
    fromReleaseId,
    status,
    toBundleId,
    toReleaseId,
  });
  return {};
}

async function assertCrashHistory(
  bundleId: string,
  awaitingRetry: boolean,
  instance: AppInstance = "main",
) {
  const crashHistoryPath =
    fixtureSession.platform === "ios"
      ? path.join(ensureStorePath(instance), "crashed-history.json")
      : path.join(
          fixtureSession.resultsDir,
          instanceFileName(instance, "crash-history-assert.json"),
        );

  if (fixtureSession.platform === "android") {
    copyAndroidFile(
      `${ensureStorePath(instance)}/crashed-history.json`,
      crashHistoryPath,
    );
  }

  if (awaitingRetry) {
    assertCrashHistoryAwaitsRetry(crashHistoryPath, bundleId);
  } else {
    assertCrashHistoryContains(crashHistoryPath, bundleId);
  }
  return {};
}

async function writeSummary({
  scenario,
  status,
}: {
  scenario: string;
  status: string;
}) {
  await fsPromises.writeFile(
    path.join(fixtureSession.resultsDir, "summary.json"),
    JSON.stringify(
      {
        binaryType: "Release",
        builtInBundleId: fixtureSession.builtInBundleId,
        deployedBundles: fixtureSession.deployedBundles,
        platform: fixtureSession.platform,
        scenario,
        status,
      },
      null,
      2,
    ),
  );

  return {};
}

/**
 * Runs a deploy whose bundle is signed with a key generated for it, which
 * the app's embedded public key does not match: the config signs with that
 * key and reads no native public key (see `withForeignSigning`). The
 * checkout's own key is untouched, and the config is restored when the
 * deploy ends.
 */
async function withForeignSigningKey(deploy: () => Promise<string>) {
  const keyDir = await fsPromises.mkdtemp(
    path.join(fixtureSession.resultsDir, "foreign-signing-key-"),
  );
  const privateKeyPath = path.join(keyDir, "private-key.pem");
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  await fsPromises.writeFile(privateKeyPath, privateKey, { mode: 0o600 });
  const configSource = await fsPromises.readFile(
    fixtureSession.configSourceFile,
    "utf8",
  );
  try {
    await fsPromises.writeFile(
      fixtureSession.configSourceFile,
      withForeignSigning(configSource, privateKeyPath),
    );
    return await deploy();
  } finally {
    await fsPromises.writeFile(fixtureSession.configSourceFile, configSource);
    await fsPromises.rm(keyDir, { force: true, recursive: true });
  }
}

/**
 * Runs a deploy that reads the project's private key as
 * `secret("bundle-signing-key")` from its variable, with the key file moved
 * away and HOT_UPDATER_HOME at an empty directory, so neither a path nor
 * localSecrets()'s store can supply it. A deploy without the variable
 * must first be refused for it,
 * and the deploy with it must sign with the key the app embeds, which the
 * CLI checks against the native files and the app checks on install. The
 * config and the key file are restored when the deploy ends.
 */
async function withSecretSigningKey(
  deploy: (options?: {
    allowFailure?: boolean;
    env?: NodeJS.ProcessEnv;
    logPath?: string;
  }) => Promise<string>,
  deployLogPath: string,
) {
  const privateKeyPath = path.join(
    fixtureSession.exampleDir,
    SIGNING_PRIVATE_KEY_RELATIVE_PATH,
  );
  const privateKey = await fsPromises.readFile(privateKeyPath, "utf8");
  const privateKeyAside = `${privateKeyPath}.e2e-secret`;
  const configSource = await fsPromises.readFile(
    fixtureSession.configSourceFile,
    "utf8",
  );
  // Each input is restored only once changed, and even when another fails
  // to restore, so no later deploy of this checkout runs without its key.
  const restores: Array<() => Promise<void>> = [];
  try {
    restores.push(() =>
      fsPromises.writeFile(fixtureSession.configSourceFile, configSource),
    );
    // No key a developer stored on this machine answers for the variable.
    const keyStoreHome = await fsPromises.mkdtemp(
      path.join(os.tmpdir(), "hot-updater-e2e-home-"),
    );
    restores.push(() =>
      fsPromises.rm(keyStoreHome, { force: true, recursive: true }),
    );
    await fsPromises.writeFile(
      fixtureSession.configSourceFile,
      withSecretSigning(configSource),
    );
    await fsPromises.rename(privateKeyPath, privateKeyAside);
    restores.push(() => fsPromises.rename(privateKeyAside, privateKeyPath));

    const refusedLogPath = deployLogPath.replace(/\.log$/u, "-no-secret.log");
    const refused = await deploy({
      allowFailure: true,
      env: {
        [PROJECT_SIGNING_KEY_VARIABLE]: "",
        HOT_UPDATER_HOME: keyStoreHome,
      },
      logPath: refusedLogPath,
    });
    if (
      !refusedForMissingSigningSecret(refused) ||
      extractDeployReleaseId(refused)
    ) {
      throw new Error(
        `A deploy without ${PROJECT_SIGNING_KEY_VARIABLE} was not refused for the missing signing secret. See ${refusedLogPath}`,
      );
    }

    return await deploy({
      env: {
        [PROJECT_SIGNING_KEY_VARIABLE]: privateKey,
        HOT_UPDATER_HOME: keyStoreHome,
      },
    });
  } finally {
    const restored = await Promise.allSettled(
      restores.map((restore) => restore()),
    );
    const failed = restored.find(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    );
    if (failed) throw failed.reason;
  }
}

async function cleanup() {
  headlessTransfer?.cancel();
  headlessTransfer = undefined;
  remoteAssetProxyTargets.clear();
  if (!fixtureSession.appBackupPath) {
    return {};
  }

  // Restores the checkout alone, as bootstrap resets it.
  await withCheckoutInputsLock("cleanup", undefined, async () => {
    if (fixtureSession.appBackupPath) {
      await restoreFile(
        fixtureSession.appBackupPath,
        fixtureSession.appSourceFile,
      );
    }
    if (fixtureSession.widgetAppBackupPath) {
      await restoreFile(
        fixtureSession.widgetAppBackupPath,
        fixtureSession.widgetAppSourceFile,
      );
    }
    if (fixtureSession.configBackupPath) {
      await restoreFile(
        fixtureSession.configBackupPath,
        fixtureSession.configSourceFile,
      );
    }
    if (fixtureSession.envBackupPath) {
      await restoreFile(
        fixtureSession.envBackupPath,
        fixtureSession.envSourceFile,
      );
    }
    await restoreHiddenFrameworkPackages();
    if (fixtureSession.manifestBackupPath) {
      await restoreFile(
        fixtureSession.manifestBackupPath,
        fixtureSession.manifestFile,
      );
    }
    await restoreFile(
      fixtureSession.sizeAwareLargeAssetBackupPath,
      fixtureSession.sizeAwareLargeAssetPath,
    );
    await restoreMultiAssetFixtures();
    await removeAssetHeavyFixtures();
  });

  fixtureSession.appBackupPath = null;
  fixtureSession.widgetAppBackupPath = null;
  fixtureSession.configBackupPath = null;
  fixtureSession.envBackupPath = null;
  fixtureSession.multiAssetBackupPaths = {};
  fixtureSession.sizeAwareLargeAssetBackupCaptured = false;
  fixtureSession.sizeAwareLargeAssetBackupPath = null;
  return {};
}

function createJob(task: (context: JobExecutionContext) => Promise<JobResult>) {
  return jobs.start(task);
}

export function startBootstrapJob(input: { deviceId?: string } = {}) {
  if (input.deviceId && input.deviceId !== deviceId) {
    throw new Error("Bootstrap device must match the configured target");
  }
  if (bootstrapJobId) {
    const job = jobs.get(bootstrapJobId);
    if (job?.status === "running" || job?.status === "succeeded") {
      return bootstrapJobId;
    }
  }

  bootstrapJobId = createJob((context) => bootstrap(context.signal));
  return bootstrapJobId;
}

export function startDeployBundleJob(request: DeployBundleRequest) {
  return createJob((context) => deployFixtureBundle(request, context));
}

export function startPatchReleaseJob(request: PatchReleaseRequest) {
  return createJob((context) => updateFixtureRelease(request, context));
}

export function startCreateRepublishedReleaseJob(input: {
  sourceReleaseId: string;
  bundleId: string;
}) {
  return createJob(() => createFixtureRepublishedRelease(input));
}

export function startSeedCrashedBundleFrontierJob(input: {
  count: number;
  sourceReleaseId: string;
}) {
  return createJob(() => seedCrashedBundleFrontier(input));
}

export function startResetRemoteBundlesJob() {
  return createJob(() => resetRemoteBundles());
}

/**
 * The two builds' MIN_BUNDLE_IDs, read from their compiled code. A device that
 * has both must see two isolation keys, or nothing here tests a key change.
 */
async function readNativeBuilds() {
  const { platform } = fixtureSession;
  const target = currentE2eTarget();
  const paths = {
    run: nativeAppPath(target, platform, REPO_DIR, process.env),
    other: otherNativeAppPath(target, platform, REPO_DIR, process.env),
  };
  const missing = Object.values(paths).filter((file) => !fs.existsSync(file));
  if (missing.length > 0) {
    throw new Error(
      `Missing native build: ${missing.join(", ")}. \`pnpm -w e2e:build\` writes both, and a binary cache must keep both.`,
    );
  }
  const run = await readArtifactMinBundleId(
    paths.run,
    platform,
    e2eTargetFixture(target).iosMinBundleIdIn,
  );
  const other = await readArtifactMinBundleId(
    paths.other,
    platform,
    e2eTargetFixture(target).iosMinBundleIdIn,
  );
  if (run === other) {
    throw new Error(`Both native builds have MIN_BUNDLE_ID ${run}`);
  }
  return {
    runBuildMinBundleId: run,
    otherBuildMinBundleId: other,
  };
}

type NativeBuildFixture =
  | "run"
  | "other"
  | "app-version-previous"
  | "app-version-upgraded";

/** Set until a verified install restores the run's baseline. */
let alternateNativeBuildInstalled = false;

/** Installs over the app, as an update does: its data stays. */
function installNativeBuild(build: NativeBuildFixture, clean = false) {
  const { platform, appId } = fixtureSession;
  const target = currentE2eTarget();
  const files: Record<NativeBuildFixture, string | undefined> = {
    run: nativeAppPath(target, platform, REPO_DIR, process.env),
    other: otherNativeAppPath(target, platform, REPO_DIR, process.env),
    "app-version-previous":
      process.env.HOT_UPDATER_E2E_APP_VERSION_PREVIOUS_PATH,
    "app-version-upgraded":
      process.env.HOT_UPDATER_E2E_APP_VERSION_UPGRADED_PATH,
  };
  const file = files[build];
  if (!file) throw new Error(`Missing native build fixture: ${build}`);
  // Set first: if the install fails, the next reset installs the run's build.
  alternateNativeBuildInstalled = true;
  if (platform === "ios") {
    // A clean installation gives the simulator app a new data container.
    fixtureSession.storePath = null;
    installIosNativeBuild(
      file,
      deviceId as string,
      appId,
      clean,
      captureCommand,
    );
  } else {
    captureCommand("adb", [
      "-s",
      deviceId as string,
      "shell",
      "am",
      "force-stop",
      appId,
    ]);
    captureCommand("adb", ["-s", deviceId as string, "install", "-r", file]);
  }
  alternateNativeBuildInstalled = build !== "run";
  return { build };
}

export function startReadNativeBuildsJob() {
  return createJob(() => readNativeBuilds());
}

export function startInstallNativeBuildJob(build: NativeBuildFixture) {
  return createJob(async () => installNativeBuild(build));
}

export function startRegisterNativeBuildJob(input: {
  appVersion: string;
  build?: "run" | "other";
  channel?: string;
}) {
  return createJob(() => registerNativeBuildFixture(input));
}

export function startMarkNativeBuildJob(input: { id: string }) {
  return createJob(() => markNativeBuildFixture(input));
}

export function startResetNativeBuildChannelJob(input: { channel: string }) {
  return createJob(() => resetNativeBuildChannel(input));
}

export function startSetNativeCheckJob(input: {
  strategy: "appVersion" | "fingerprint";
  requestTimeoutMs?: number;
  checkTimeoutMs?: number;
}) {
  return createJob(() => setNativeCheck(input));
}

export function startEnableWidgetJob(
  input: { requestTimeoutMs?: number; checkTimeoutMs?: number } = {},
) {
  return createJob(() => enableWidget(input));
}

export function startWaitForNativeCheckJob(input: {
  instance?: AppInstance;
  nonce: string;
  status: "upToDate" | "ready" | "pending" | "failed";
}) {
  return createJob((context) => waitForNativeCheck(input, context.signal));
}

export function startWaitForMetadataJob(
  bundleId: string,
  verificationPending: boolean,
  options: WaitForMetadataOptions = {},
) {
  return createJob((context) =>
    waitForMetadata(bundleId, verificationPending, {
      ...options,
      signal: context.signal,
    }),
  );
}

const ARCHIVE_RESUME_WAIT_MS = 90_000;

/**
 * Waits until the proxy has interrupted the archive download and served the
 * request that resumes it. The scenario waits here before it brings the app
 * back, so the download runs while the app is in the background.
 */
async function waitForArchiveResume(signal?: AbortSignal) {
  const deadline = Date.now() + ARCHIVE_RESUME_WAIT_MS;
  while (true) {
    throwIfAborted(signal);
    const observed = [...archiveInterruptions.values()].map(
      summarizeArchiveInterruption,
    );
    if (
      observed.some((entry) => entry.interruptions > 0 && entry.resumes > 0)
    ) {
      return { archiveInterruptions: observed };
    }
    if (Date.now() >= deadline) {
      throw new FixtureAssertionError(
        "The interrupted archive download was not resumed",
        { observed },
      );
    }
    await sleep(E2E_POLL_INTERVAL_MS, undefined, { signal });
  }
}

export function startWaitForArchiveResumeJob() {
  return createJob((context) => waitForArchiveResume(context.signal));
}

/**
 * Waits until every link the proxy handed out since the link lifetime was set
 * has outlived it, so any later request with one of them is refused as
 * expired. A link minted while waiting moves the end.
 */
async function waitForLinkExpiry(signal?: AbortSignal) {
  const lifetimeMs = remoteLinkLifetimeMs;
  if (lifetimeMs === null) {
    throw createEndpointError("No link lifetime is set on the proxy", {});
  }
  const lastMintedAt = () =>
    Math.max(
      0,
      ...[...remoteAssetProxyTargets.values()]
        .map((target) => target.mintedAt)
        .filter((mintedAt) => mintedAt >= linkLifetimeSetAt),
    );
  // The app may ask for the update's artifact after the scenario starts
  // this wait, as the update starts once the app leaves the foreground.
  const mintDeadline = Date.now() + LINK_MINT_WAIT_MS;
  while (lastMintedAt() === 0) {
    if (Date.now() >= mintDeadline) {
      throw createEndpointError("The proxy handed out no link", {
        waitedMs: LINK_MINT_WAIT_MS,
      });
    }
    throwIfAborted(signal);
    await sleep(E2E_POLL_INTERVAL_MS, undefined, { signal });
  }
  while (Date.now() <= lastMintedAt() + lifetimeMs) {
    throwIfAborted(signal);
    await sleep(E2E_POLL_INTERVAL_MS, undefined, { signal });
  }
  return {
    expiredLinkRequests: [...expiredLinkRequests],
    lifetimeMs,
  };
}

export function startWaitForLinkExpiryJob() {
  return createJob((context) => waitForLinkExpiry(context.signal));
}

export function startWaitForAndroidRestartJob(
  bundleId: string,
  releaseId: string,
) {
  return createJob((context) =>
    waitForAndroidRestart(bundleId, releaseId, context.signal),
  );
}

export function getJob(jobId: string) {
  return jobs.get(jobId) ?? null;
}

export function cancelJob(jobId: string) {
  const job = jobs.cancel(jobId);
  if (job?.status === "running") {
    logE2eFixture("control job cancel requested", { jobId });
  }
  return job;
}

export async function handleCaptureBuiltInBundleId() {
  return captureBuiltInBundleId();
}

export async function handleComputeRolloutSample(releaseId: string) {
  return computeRolloutSample(releaseId);
}

export async function handleComputeRemoteConfigRolloutSample(args: {
  seed: string;
  percent: number;
  widenedPercent: number;
}) {
  return computeRemoteConfigRolloutSample(args);
}

export async function handleWaitForMetadata(
  bundleId: string,
  verificationPending: boolean,
  options: WaitForMetadataOptions = {},
) {
  return waitForMetadata(bundleId, verificationPending, options);
}

export async function handleAssertBsdiffPatchApplied(args: {
  assetPath: string;
  baseBundleId: string;
}) {
  return assertBsdiffPatchApplied(args);
}

export async function handleAssertFirstOtaUsesBuiltInManifest(
  bundleId: string,
) {
  return assertFirstOtaUsesBuiltInManifest({ bundleId });
}

export async function handleCaptureState(prefix: string) {
  return captureState(prefix);
}

export async function handleResetRemoteBundles() {
  return resetRemoteBundles();
}

export async function handleResetLocalAppState() {
  return resetLocalAppState();
}

export async function handleMismatchPatchBaseFileHash(args: {
  baseBundleId: string;
  bundleId: string;
}) {
  return mismatchPatchBaseFileHash(args);
}

export async function handleAssertBundlePatchBases(args: {
  absentBaseBundleIds?: string[];
  bundleId: string;
  expectedBaseBundleIds?: string[];
}) {
  return assertBundlePatchBases(args);
}

export async function handleAssertManifestDiffApplied(args: {
  allowBsdiff?: boolean;
  bundleId: string;
  previousBundleId: string;
}) {
  return assertManifestDiffApplied(args);
}

export async function handleAssertBundleAssetsStored(args: {
  assetPaths: string[];
  bundleId: string;
}) {
  return assertBundleAssetsStored(args);
}

export async function handleAssertMultipleAssetsReplaced(args: {
  assetPaths: string[];
  bundleId: string;
  previousBundleId: string;
}) {
  return assertMultipleAssetsReplaced(args);
}

export async function handleAssertMetadataActive(
  bundleId: string,
  options: { absentBundleIds?: readonly string[]; instance?: AppInstance } = {},
) {
  return assertMetadataActive(bundleId, options);
}

export async function handleAssertMetadataReset(
  instance: AppInstance = "main",
) {
  return assertMetadataResetState(instance);
}

export async function handleAssertLaunchReport(
  assertion: LaunchReportAssertion,
) {
  return assertLaunchReportState(assertion);
}

export async function handleAssertCrashHistory(
  bundleId: string,
  awaitingRetry = false,
  instance: AppInstance = "main",
) {
  return assertCrashHistory(bundleId, awaitingRetry, instance);
}

export function handleSeedCrashHistory(bundleIds: readonly string[]) {
  return seedDeviceCrashHistory(bundleIds);
}

export function startWaitForCrashMarkerJob(input: {
  bundleId: string;
  instance: AppInstance;
}) {
  return createJob((context) => waitForCrashMarker(input, context.signal));
}

export function startWaitForAppExitJob(input: { bundleId: string }) {
  return createJob((context) => waitForAppExit(input, context.signal));
}

export async function handleWaitForCrashRecovery(
  stableBundleId: string,
  crashedBundleId: string,
  options: {
    instance?: AppInstance;
    restartApp?: boolean;
    signal?: AbortSignal;
  } = {},
) {
  return waitForCrashRecovery(stableBundleId, crashedBundleId, options);
}

export async function handlePrepareAppLaunch() {
  return prepareAppLaunch();
}

export async function handleTerminateApp() {
  await terminateApp({
    platform: fixtureSession.platform,
    deviceId: deviceId as string,
    appId: fixtureSession.appId,
  });
  return {};
}

// Launch natively without waiting for the deliberately blocked JS thread.
export async function handleLaunchUninstrumentedApp() {
  await prepareAppLaunch();
  if (fixtureSession.platform === "ios") {
    captureCommand("xcrun", [
      "simctl",
      "launch",
      deviceId as string,
      fixtureSession.appId,
      ...(appFixture.nativeLaunchCarriesArguments
        ? runtimeLaunchArguments("ios")
        : []),
    ]);
  } else {
    launchAndroidApp();
  }
  return {};
}

export async function handleLaunchStartupHang(bundleId: string) {
  const marker = `HotUpdaterE2EStartupHang:${bundleId}`;
  const ios = fixtureSession.platform === "ios";
  const logs = spawn(
    ios ? "xcrun" : "adb",
    ios
      ? [
          "simctl",
          "spawn",
          deviceId as string,
          "log",
          "stream",
          "--level",
          "debug",
          "--style",
          "compact",
          "--predicate",
          'eventMessage CONTAINS "HotUpdaterE2EStartupHang:"',
        ]
      : [
          "-s",
          deviceId as string,
          "logcat",
          "-v",
          "brief",
          `${appFixture.android.appLogTag}:I`,
          "*:S",
        ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  const readerClosed = new Promise<void>((resolve) =>
    logs.once("close", () => resolve()),
  );
  let output = "";
  let logError: Error | undefined;
  logs.on("error", (error) => {
    logError = error;
  });
  logs.stdout.on("data", (chunk) => {
    output += chunk.toString();
  });
  logs.stderr.on("data", (chunk) => {
    output += chunk.toString();
  });
  try {
    await handleLaunchUninstrumentedApp();
    const deadline = Date.now() + 30_000;
    while (!output.includes(marker) && Date.now() < deadline && !logError) {
      await sleep(E2E_POLL_INTERVAL_MS);
    }
    if (logError) throw logError;
    if (!output.includes(marker)) {
      throw new FixtureAssertionError(
        `Startup hang was not reached for ${bundleId}`,
      );
    }
    const diagnostics = ios
      ? readIosRecoveryDiagnostics()
      : readAndroidRecoveryDiagnostics({
          metadata: "startup-hang-metadata.json",
          launchReport: "startup-hang-launch-report.json",
          crashMarker: "startup-hang-crash-marker.json",
          crashHistory: "startup-hang-crashed-history.json",
        });
    const metadata = getMetadataState(diagnostics.metadata.value);
    if (
      metadata.stagingBundleId !== bundleId ||
      metadata.verificationPending !== true ||
      diagnostics.crashMarker.exists ||
      // A retry after an unfinished launch finds its own record there.
      crashHistoryHolds(diagnostics.crashHistory.value, bundleId) ||
      diagnostics.launchReport.exists
    ) {
      throw new FixtureAssertionError(
        "Expected an unverified startup hang without crash recovery",
        diagnostics,
      );
    }
    await captureState("startup-hang");
    return {};
  } finally {
    logs.kill();
    await readerClosed;
    await fsPromises.writeFile(
      path.join(fixtureSession.resultsDir, "startup-hang.log"),
      output,
    );
  }
}

// Run the staged bundle in a launch that never shows UI, as a background push
// does. Android runs a headless JS task through HeadlessJsTaskService while the
// app has no activity. On iOS the background URLSession daemon completes
// the held download after the app stops. The new process must render no UI.
export async function handleLaunchHeadlessTask(bundleId: string) {
  const ios = fixtureSession.platform === "ios";
  const transfer = ios ? headlessTransfer : undefined;
  const marker = `HotUpdaterE2EHeadlessTask:${bundleId}`;
  const adb = (...args: string[]) =>
    captureCommand("adb", ["-s", deviceId as string, ...args]);
  const logs = spawn(
    ios ? "xcrun" : "adb",
    ios
      ? [
          "simctl",
          "spawn",
          deviceId as string,
          "log",
          "stream",
          "--level",
          "debug",
          "--style",
          "compact",
          "--predicate",
          'eventMessage CONTAINS "HotUpdaterE2EHeadlessTask:" OR eventMessage CONTAINS "HotUpdaterE2EBackgroundTransfer:"',
        ]
      : [
          "-s",
          deviceId as string,
          "logcat",
          "-v",
          "brief",
          "HotUpdaterE2E:I",
          `${appFixture.android.appLogTag}:I`,
          "*:S",
        ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  const readerClosed = new Promise<void>((resolve) =>
    logs.once("close", () => resolve()),
  );
  let output = "";
  let logError: Error | undefined;
  logs.on("error", (error) => {
    logError = error;
  });
  logs.stdout.on("data", (chunk) => {
    output += chunk.toString();
  });
  logs.stderr.on("data", (chunk) => {
    output += chunk.toString();
  });
  const waitForOutput = async (text: () => string, deadline: number) => {
    while (!text() && Date.now() < deadline && !logError) {
      await sleep(E2E_POLL_INTERVAL_MS);
    }
    if (logError) throw logError;
  };
  // logcat replays its buffer first; only lines after this one are this run's.
  // log stream shows only entries logged after it attached.
  const startMarker = `HotUpdaterE2EHeadlessStart:${randomUUID()}`;
  const currentRun = () => {
    if (ios) return output;
    const start = output.lastIndexOf(startMarker);
    return start < 0 ? "" : output.slice(start);
  };
  try {
    if (ios) {
      await waitForOutput(
        () => (output.includes("Filtering the log data") ? output : ""),
        Date.now() + 10_000,
      );
      if (transfer) {
        if (transfer.bundleId !== bundleId || isIosAppRunning())
          throw new FixtureAssertionError(
            "The foreground app must have stopped before releasing the matching background transfer",
          );
        transfer.release();
      } else {
        const payloadPath = writeResultDiagnosticFile(
          "headless-task-push.json",
          JSON.stringify({ aps: { "content-available": 1 } }),
        );
        try {
          captureCommand("xcrun", [
            "simctl",
            "push",
            deviceId as string,
            fixtureSession.appId,
            payloadPath,
          ]);
        } catch (error) {
          // These simulator verdicts reject delivery before an app can receive
          // the notification. Other failures leave the outcome unknown.
          if (isRejectedSimulatedPush(error))
            throw new FixtureAssertionError(error.message, { bundleId });
          throw error;
        }
      }
    } else {
      ensureAndroidReverse();
      ensureAndroidControlReverse();
      adb("shell", "log", "-t", "HotUpdaterE2E", startMarker);
      // A high-priority push grants this allowlist, so its receiver can start
      // a service while the app is in the background.
      adb(
        "shell",
        "cmd",
        "deviceidle",
        "tempwhitelist",
        "-d",
        "60000",
        fixtureSession.appId,
      );
      adb(
        "shell",
        "am",
        "broadcast",
        "--include-stopped-packages",
        "-n",
        `${fixtureSession.appId}/.HeadlessTaskReceiver`,
      );
    }
    // The example reads launch arguments at module scope, and that module
    // waits up to 20 seconds for an Android activity that never starts.
    await waitForOutput(
      () => (currentRun().includes(marker) ? currentRun() : ""),
      Date.now() + 60_000,
    );
    if (transfer) {
      await waitForOutput(
        () =>
          transfer.completedInBackground(
            currentRun(),
            appFixture.headlessLaunchShowsNoUi,
          )
            ? "verified"
            : "",
        Date.now() + 30_000,
      );
      if (
        !transfer.completedInBackground(
          currentRun(),
          appFixture.headlessLaunchShowsNoUi,
        )
      )
        throw new FixtureAssertionError(
          "No cold iOS background URLSession launch verified the held payload",
        );
    }
    const run = currentRun();
    if (!run.includes(marker)) {
      throw new FixtureAssertionError(
        `Headless task did not run bundle ${bundleId}`,
      );
    }
    // The Android process that ran the task must not have started the app.
    const pid = ios
      ? null
      : new RegExp(`\\((\\s*\\d+)\\): ${marker}`).exec(run)?.[1];
    const diagnostics = ios
      ? readIosRecoveryDiagnostics()
      : readAndroidRecoveryDiagnostics({
          metadata: "headless-task-metadata.json",
          launchReport: "headless-task-launch-report.json",
          crashMarker: "headless-task-crash-marker.json",
          crashHistory: "headless-task-crashed-history.json",
        });
    const metadata = getMetadataState(diagnostics.metadata.value);
    if (
      (!ios && (!pid || run.includes(`(${pid}): Running "`))) ||
      metadata.stagingBundleId !== bundleId ||
      metadata.verificationPending !== true ||
      diagnostics.crashMarker.exists ||
      diagnostics.crashHistory.exists
    ) {
      throw new FixtureAssertionError(
        "Expected a launch without UI and without crash recovery",
        diagnostics,
      );
    }
    await captureState("headless-task");
    return {};
  } finally {
    if (transfer) {
      transfer.cancel();
      if (headlessTransfer === transfer) headlessTransfer = undefined;
    }
    logs.kill();
    await readerClosed;
    await fsPromises.writeFile(
      path.join(fixtureSession.resultsDir, "headless-task.log"),
      output,
    );
  }
}

export async function handleWriteSummary(args: {
  scenario: string;
  status: string;
}) {
  return writeSummary(args);
}

export async function handleCleanup() {
  return cleanup();
}

export async function handleVerifyConsoleInsights(args: { sinceMs: number }) {
  return verifyConfiguredConsoleInsights(args);
}

/**
 * How long a template written to the database takes to reach devices: each
 * server's 5 s template cache, then the shared cache's `s-maxage=5`.
 */
const REMOTE_CONFIG_PROPAGATION_MS = 12_000;

/**
 * Writes the server's Remote Config: in process over the config's database,
 * as the CLI and the Console write a managed server's, which serves no admin
 * routes; over standaloneRepository, through the server's admin routes. A
 * server that publishes replaces its own cached template, so only a write
 * to the database waits for the caches.
 */
async function writeRemoteConfig<T>(
  write: (writer: RemoteConfigAdminClient) => Promise<T>,
): Promise<T> {
  return withConfiguredDatabase(async ({ database, plugins }) => {
    // Remote Config alone, so the server's other plugins never gate a write.
    const api = assembleServer({
      database,
      plugins: plugins.filter(({ id }) => id === "remoteConfig"),
    }).api?.remoteConfig as RemoteConfigApi | undefined;
    if (api === undefined) {
      return write(
        createRemoteConfigAdminClient({
          baseUrl: `${getControllerReachableAppBaseUrl()}/admin`,
          headers: getHotUpdaterAdminHeaders(),
        }),
      );
    }
    const result = await write(createRemoteConfigApiWriter(api));
    await sleep(REMOTE_CONFIG_PROPAGATION_MS);
    return result;
  });
}

/**
 * Where scenarios take turns with the server's Remote Config. A template is
 * global to its server, and a managed profile's shards share one, so the
 * lock is keyed by the server's URL and seen by every control server on the
 * machine; standalone shards each have their own server, and never wait.
 */
function remoteConfigLockRoot() {
  const serverHash = createHash("sha256")
    .update(getControllerReachableAppBaseUrl())
    .digest("hex")
    .slice(0, 16);
  return path.join(
    os.tmpdir(),
    "hot-updater-e2e-remote-config-lock",
    serverHash,
  );
}

let remoteConfigLock: FairFileLock | null = null;

export function startAcquireRemoteConfigLockJob() {
  return createJob(async (context) => {
    if (remoteConfigLock !== null) return { acquired: true };
    remoteConfigLock = await acquireFairFileLock({
      capacity: 1,
      lockRoot: remoteConfigLockRoot(),
      onAbandoned: ({ ageMs, lockPath, owner, reason }) => {
        logE2eFixture("remote config lock abandoned; removing", {
          ageMs,
          lockPath,
          owner,
          reason,
        });
      },
      onWait: ({ owner, position }) => {
        logE2eFixture("remote config lock waiting", { owner, position });
      },
      ownerLabel: fixtureSession.platform,
      signal: context.signal,
    });
    logE2eFixture("remote config lock acquired", {
      lockPath: remoteConfigLock.lockPath,
    });
    return { acquired: true };
  });
}

export async function handleReleaseRemoteConfigLock() {
  const lock = remoteConfigLock;
  remoteConfigLock = null;
  await lock?.release();
  return { released: lock !== null };
}

export async function handlePublishRemoteConfig(args: {
  template: unknown;
  description?: string;
}) {
  const remoteConfigVersion = await writeRemoteConfig((writer) =>
    writer.publish(args),
  );
  logE2eFixture("remote config published", { remoteConfigVersion });
  return { remoteConfigVersion };
}

export async function handleRollbackRemoteConfig(args: { version: number }) {
  const remoteConfigVersion = await writeRemoteConfig((writer) =>
    writer.rollback(args.version),
  );
  logE2eFixture("remote config rolled back", {
    remoteConfigVersion,
    source: args.version,
  });
  return { remoteConfigVersion };
}
