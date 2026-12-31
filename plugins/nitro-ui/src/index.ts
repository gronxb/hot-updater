import {
  createInstallReporting,
  NIL_UUID,
  type ClientPluginApis,
  type HotUpdaterInstallProgress,
  type HotUpdaterClientPlugin,
} from "@hot-updater/protocol";
import { NitroModules } from "nitro-core";

import type { RuntimeState } from "../specs/RuntimeState";
import type { Updater } from "../specs/Updater.nitro";
import {
  createNitroPluginHost,
  type PluginOptions,
  supportsClientPlugins,
} from "./pluginHost";
import { installedFrameworkCompatibilityKey } from "./staticFramework";
import {
  type ActiveUpdateState,
  type Manifest,
  readActiveUpdateState,
  readManifest,
} from "./updateState";
import { createWrap } from "./wrap";

export {
  insights,
  type InsightsClient,
  type InsightsOptions,
} from "@hot-updater/plugin-insights/client";
export {
  remoteConfig,
  type RemoteConfigClient,
} from "@hot-updater/plugin-remote-config/client";
export {
  defineClientPlugin,
  type HotUpdaterClientPlugin,
} from "@hot-updater/protocol";

export type {
  HotUpdaterInstallProgress,
  HotUpdaterInstallReport,
  HotUpdaterInstallTransfer,
} from "@hot-updater/protocol";

export type { RuntimeState as HotUpdaterRuntimeState } from "../specs/RuntimeState";
export type {
  ActiveUpdateSelection,
  ActiveUpdateState,
  Manifest,
  ManifestAsset,
} from "./updateState";
export type {
  HotUpdaterFallbackComponentProps,
  HotUpdaterWrapOptions,
  RunUpdateProcessResponse,
} from "./wrap";

/** Where checks go, as React Native's `HotUpdater.init` takes it. */
/** What `notifyAppReady()` reports about this launch, as in React Native. */
export type NotifyAppReadyResult =
  | { status: "UNCHANGED" }
  | {
      status: "UPDATE_APPLIED" | "RECOVERED";
      fromBundleId: string;
      toBundleId: string;
      fromReleaseId?: string;
      toReleaseId?: string;
    };

export interface UpdateServer {
  baseURL: string;
  requestHeaders?: Record<string, string>;
  /** Milliseconds each request may take. Defaults to 5000. */
  requestTimeout?: number;
}

export interface HotUpdaterInitOptions<
  TPlugins extends readonly HotUpdaterClientPlugin[],
>
  extends Partial<UpdateServer>, Partial<PluginOptions<TPlugins>> {
  /**
   * Hold OTA launch verification until `confirmLaunch()` is called instead of
   * automatically confirming after the default 500ms first-frame window.
   * @default false
   */
  manualLaunchConfirmation?: boolean;
}

export interface CheckForUpdateOptions {
  updateStrategy: "appVersion" | "fingerprint";
  channel?: string;
  /** Handle a rejected native check and return no selection. Without a handler the check rejects. */
  onError?: (error: Error) => void;
}

export interface HotUpdaterUpdate {
  readonly id: string;
  readonly releaseId?: string;
  readonly message?: string;
  readonly shouldForceUpdate: boolean;
  readonly transitionKind?: "INSTALL" | "ADOPT_RELEASE" | "USE_BUILTIN";
  readonly status: "UPDATE" | "ROLLBACK";
  updateBundle(): Promise<boolean>;
}

function getUpdater() {
  const name = "hotupdater.Updater";
  if (!NitroModules.hasHybridClass(name)) {
    throw new Error(
      "Rebuild the native app with @hot-updater/nitro-ui to use its JS SDK.",
    );
  }
  return NitroModules.getHybridClass<typeof Updater>(name);
}

let pluginHost: ReturnType<typeof createNitroPluginHost> | undefined;

/** The server `HotUpdater.init` received, which every check uses. */
let server: UpdateServer | undefined;

/** The native state the getters read, until an operation can change it. */
let snapshot: RuntimeState | undefined;

/** Whether this runtime installed an update that a reload runs. */
let isDownloaded = false;

/** The `onError` `HotUpdater.init` received, which `wrap` reports to. */
let reportError: ((error: unknown) => void) | undefined;

// fbjni puts Throwable.printStackTrace() in the JS Error's message.
// Keep that stack as the cause and expose the reason the native client gave.
function nativeError(error: unknown): Error {
  const message =
    error instanceof Error &&
    /^[\w.$]+: ([^\r\n]+)\r?\n\tat /u.exec(error.message)?.[1];
  if (message) return new Error(message, { cause: error });
  return error instanceof Error
    ? error
    : new Error(String(error), { cause: error });
}

async function observeUpdate<T>(
  operation: () => Promise<T>,
  handleFailure?: (error: Error) => T,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (handleFailure) return handleFailure(nativeError(error));
    throw nativeError(error);
  } finally {
    snapshot = undefined;
    pluginHost?.afterNativeOperation();
  }
}

function state(): RuntimeState {
  snapshot ??= getUpdater().getRuntimeState();
  return snapshot;
}

interface LaunchReport {
  status: string;
  fromBundleId?: string;
  fromReleaseId?: string;
  toBundleId?: string;
  toReleaseId?: string;
}

const installReporting = createInstallReporting(getUpdater);

const core = {
  getLastInstallReport: installReporting.getLastInstallReport,
  addListener(
    eventName: "onInstallProgress",
    listener: (progress: HotUpdaterInstallProgress) => void,
  ) {
    if (eventName !== "onInstallProgress")
      throw new Error(`Unknown event: ${eventName}`);
    return installReporting.subscribe(listener);
  },
  /** Reads the native state the getters below return, in one snapshot. */
  getRuntimeState(): RuntimeState {
    snapshot = getUpdater().getRuntimeState();
    return { ...snapshot, crashHistory: [...snapshot.crashHistory] };
  },

  /**
   * The selected update's ID, as the Console shows it. A staged update
   * changes it before the app reloads.
   */
  getBundleId: (): string => state().activeReleaseId ?? state().bundleId,

  /** The built-in bundle's ID, from the native build. */
  getMinBundleId: (): string => state().minBundleId,

  /** The running release's label, shown `v<label>`. Null for the built-in bundle. */
  getReleaseLabel: (): number | null => state().releaseLabel ?? null,

  getAppVersion: (): string | null => state().appVersion ?? null,

  getFingerprintHash: (): string | null => state().fingerprintHash ?? null,

  /** The channel checks use: a switched channel, or the build's default. */
  getChannel: (): string => state().channel,

  /** The channel the native build embeds. */
  getDefaultChannel: (): string => state().defaultChannel,

  /** Whether a runtime channel replaces the build's default. */
  isChannelSwitched: (): boolean => state().channel !== state().defaultChannel,

  getCohort: (): string => state().cohort,

  /** The bundles this device refuses to install. */
  getCrashHistory: (): string[] => [...state().crashHistory],

  getInstallId: (): string => state().installId,

  /** Whether an update installed in this runtime waits for a reload. */
  isUpdateDownloaded: (): boolean => isDownloaded,

  /**
   * The running bundle's manifest: its artifact ID and each file's hash. A
   * bundle without a manifest has no assets.
   */
  getManifest: (): Manifest =>
    readManifest(getUpdater().getManifest(), state().bundleId),

  /** Reads the active and stable Release/Bundle state. */
  getActiveUpdateState: async (): Promise<ActiveUpdateState> =>
    readActiveUpdateState(getUpdater().getActiveUpdateState()),

  /**
   * Persists the cohort for later checks. Read `getCohort()` first to restore
   * the device's original cohort later.
   */
  setCohort(value: string): void {
    try {
      getUpdater().setCohort(value);
    } catch (error) {
      throw nativeError(error);
    } finally {
      snapshot = undefined;
    }
  },

  /** Clears the crash history, so those bundles can install again. */
  clearCrashHistory(): boolean {
    try {
      return getUpdater().clearCrashHistory();
    } finally {
      snapshot = undefined;
    }
  },

  /** Restores the build's channel and the bundle it selects. */
  async resetChannel(): Promise<boolean> {
    try {
      const ok = await getUpdater().resetChannel();
      if (ok) isDownloaded = false;
      return ok;
    } finally {
      snapshot = undefined;
    }
  },

  /** What this launch applied or recovered, once its window showed. */
  notifyAppReady(): NotifyAppReadyResult {
    const { launch, minBundleId } = JSON.parse(
      getUpdater().getPluginContext(),
    ) as { launch: LaunchReport; minBundleId: string };
    const { status, fromBundleId, toBundleId } = launch;
    if (
      (status !== "UPDATE_APPLIED" && status !== "RECOVERED") ||
      !fromBundleId ||
      !toBundleId
    )
      return { status: "UNCHANGED" };
    const artifact = (id: string) => (id === NIL_UUID ? minBundleId : id);
    return {
      status,
      fromBundleId: artifact(fromBundleId),
      toBundleId: artifact(toBundleId),
      ...(launch.fromReleaseId ? { fromReleaseId: launch.fromReleaseId } : {}),
      ...(launch.toReleaseId ? { toReleaseId: launch.toReleaseId } : {}),
    };
  },

  /**
   * Starts a new JavaScript runtime in this process, which runs the installed
   * update.
   */
  async reload(): Promise<void> {
    getUpdater().reload();
  },

  /**
   * Explicitly marks the running OTA bundle as healthy and verified.
   * Pair with `HotUpdater.init({ manualLaunchConfirmation: true })` (or native
   * `HotUpdater.manualLaunchConfirmation = true`) to keep rollback protection
   * armed until your app finishes its own startup checks.
   */
  confirmLaunch(): void {
    const native = getUpdater();
    if (typeof native.confirmLaunch !== "function") {
      return;
    }
    try {
      native.confirmLaunch();
    } catch (error) {
      throw nativeError(error);
    } finally {
      snapshot = undefined;
    }
  },

  async checkForUpdate({
    updateStrategy,
    channel,
    onError,
  }: CheckForUpdateOptions): Promise<HotUpdaterUpdate | null> {
    // A missing native binding or invalid call fails before a check starts.
    const request = getUpdater().checkForUpdate(
      updateStrategy,
      installedFrameworkCompatibilityKey(),
      channel,
      server?.baseURL,
      server && JSON.stringify(server.requestHeaders ?? {}),
      server && (server.requestTimeout ?? 5000),
    );
    const update = await observeUpdate(
      () => request,
      onError
        ? (error) => {
            onError(error);
            return undefined;
          }
        : undefined,
    );
    if (!update) return null;
    const kind = update.transitionKind;
    return {
      id: update.id,
      releaseId: update.releaseId,
      message: update.message,
      shouldForceUpdate: update.shouldForceUpdate,
      status: update.status,
      transitionKind:
        kind === "INSTALL" || kind === "ADOPT_RELEASE" || kind === "USE_BUILTIN"
          ? kind
          : undefined,
      updateBundle: () =>
        observeUpdate(async () => {
          const installed = await update.updateBundle();
          // As in React Native, only an install downloads an update.
          if (installed && kind === "INSTALL") isDownloaded = true;
          return installed;
        }),
    };
  },
};

const sdk = {
  ...core,
  /**
   * Wraps the app's root: when it mounts, it checks for an update with the
   * configuration of `HotUpdater.init`, downloads one, and reloads for a
   * forced update. A `fallbackComponent` replaces the root until the check
   * and a forced update finish.
   *
   * @example
   * ```tsx
   * export default HotUpdater.wrap({
   *   updateStrategy: "appVersion",
   *   fallbackComponent: ({ progress }) => <Splash progress={progress} />,
   * })(App);
   * ```
   */
  wrap: createWrap({
    checkForUpdate: (options) => core.checkForUpdate(options),
    reload: () => core.reload(),
    getBundleId: () => core.getBundleId(),
    subscribe: installReporting.subscribe,
    onError: (error) => reportError?.(error),
  }),
};

export const HotUpdater = {
  ...sdk,
  /**
   * Sets the update server and the client plugins. Call it once, before the
   * first check, as in React Native.
   */
  init<const TPlugins extends readonly HotUpdaterClientPlugin[] = []>(
    options: HotUpdaterInitOptions<TPlugins>,
  ): typeof sdk & ClientPluginApis<TPlugins> {
    const {
      baseURL,
      requestHeaders,
      requestTimeout,
      manualLaunchConfirmation,
      onError,
    } = options;
    reportError = onError;
    const plugins = options.plugins ?? ([] as unknown as TPlugins);
    if (baseURL !== undefined) {
      if (!/^https?:\/\//iu.test(baseURL))
        throw new Error("HotUpdater.init needs an http(s) baseURL.");
      server = { baseURL, requestHeaders, requestTimeout };
    }
    const native = getUpdater();
    if (manualLaunchConfirmation !== undefined) {
      if (typeof native.setManualLaunchConfirmation === "function") {
        native.setManualLaunchConfirmation(manualLaunchConfirmation);
      } else if (manualLaunchConfirmation) {
        throw new Error(
          "Rebuild the native app with @hot-updater/nitro-ui to use manualLaunchConfirmation.",
        );
      }
    }
    if (!supportsClientPlugins(native)) {
      if (plugins.length === 0)
        return { ...sdk } as typeof sdk & ClientPluginApis<TPlugins>;
      throw new Error(
        "Rebuild the native app with client plugin support before configuring plugins.",
      );
    }
    for (const plugin of plugins) {
      if (Object.prototype.hasOwnProperty.call(sdk, plugin.id)) {
        throw new Error(
          `[HotUpdater] Plugin id "${plugin.id}" conflicts with an SDK method.`,
        );
      }
    }
    pluginHost ??= createNitroPluginHost(native);
    return { ...sdk, ...pluginHost.configure({ plugins, onError }, server) };
  },
};
