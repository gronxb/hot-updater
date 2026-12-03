import {
  createPluginHost,
  NIL_UUID,
  type AppReadyResult,
  type ClientPluginApis,
  type HotUpdaterClientPlugin,
  type PluginHost,
  replayNativeUpdateEvents,
} from "@hot-updater/protocol";

import { version } from "../package.json";
import type { Updater } from "../specs/Updater.nitro";

type NativePluginBridge = Pick<
  typeof Updater,
  | "getPluginContext"
  | "takePluginEvents"
  | "getPluginStorageItem"
  | "setPluginStorageItem"
>;

export interface PluginOptions<
  TPlugins extends readonly HotUpdaterClientPlugin[],
> {
  plugins: TPlugins;
  onError?: (error: unknown) => void;
}

interface NativePluginContext {
  platform: "ios" | "android";
  baseURL: string;
  requestHeaders: Record<string, string>;
  requestTimeout: number;
  isDebugBuild: boolean;
  installId: string;
  appVersion?: string;
  minBundleId: string;
  bundleId: string;
  releaseId?: string;
  activeReleaseId?: string;
  channel: string;
  cohort: string;
  fingerprintHash?: string;
  launch: {
    status: "PENDING" | AppReadyResult["status"];
    fromBundleId?: string;
    fromReleaseId?: string;
    toBundleId?: string;
    toReleaseId?: string;
    updateStrategy?: "appVersion" | "fingerprint";
  };
}

export const supportsClientPlugins = (native: NativePluginBridge) =>
  typeof native.getPluginContext === "function" &&
  typeof native.takePluginEvents === "function" &&
  typeof native.getPluginStorageItem === "function" &&
  typeof native.setPluginStorageItem === "function";

const appReadyResult = (state: NativePluginContext): AppReadyResult | null => {
  const { launch, channel } = state;
  if (launch.status === "UNCHANGED") {
    return {
      status: launch.status,
      channel,
      bundleId: state.bundleId,
      releaseId: state.releaseId ?? null,
    };
  }
  if (
    (launch.status === "UPDATE_APPLIED" || launch.status === "RECOVERED") &&
    launch.fromBundleId &&
    launch.toBundleId &&
    launch.updateStrategy
  ) {
    return {
      status: launch.status,
      channel,
      fromBundleId:
        launch.fromBundleId === NIL_UUID
          ? state.minBundleId
          : launch.fromBundleId,
      fromReleaseId: launch.fromReleaseId ?? null,
      toBundleId:
        launch.toBundleId === NIL_UUID ? state.minBundleId : launch.toBundleId,
      toReleaseId: launch.toReleaseId ?? null,
      updateStrategy: launch.updateStrategy,
    };
  }
  return null;
};

export function createNitroPluginHost(native: NativePluginBridge) {
  const read = (): NativePluginContext => JSON.parse(native.getPluginContext());
  const initial = read();
  const host = createPluginHost({
    fetch: (url, init) => fetch(url, init),
    platform: initial.platform,
    isDebugBuild: initial.isDebugBuild,
    sdkVersion: version,
    getInstallId: () => initial.installId,
    getAppVersion: () => initial.appVersion ?? null,
    getMinBundleId: () => initial.minBundleId,
    getBundleId: () => {
      const state = read();
      return state.activeReleaseId ?? state.bundleId;
    },
    getChannel: () => read().channel,
    getCohort: () => read().cohort,
    getFingerprintHash: () => initial.fingerprintHash ?? null,
    getStorageItem: (key) => native.getPluginStorageItem(key) ?? null,
    setStorageItem: (key, value) =>
      native.setPluginStorageItem(key, value ?? undefined),
    now: Date.now,
  });
  let launch: Promise<void> | undefined;
  let onError: ((error: unknown) => void) | undefined;
  const report = (error: unknown) => {
    try {
      if (onError) onError(error);
      else
        console.warn(
          "[HotUpdater] Could not report native plugin events",
          error,
        );
    } catch {
      /* Observers cannot change an update result. */
    }
  };
  const drain = (emit: PluginHost["emitPluginHook"]) => {
    try {
      replayNativeUpdateEvents(native.takePluginEvents() ?? null, emit);
    } catch (error) {
      report(error);
    }
  };
  const reportLaunch = async () => {
    let state = read();
    while (state.launch.status === "PENDING") {
      await new Promise<void>((resolve) => setTimeout(resolve, 16));
      state = read();
    }
    host.emitPluginHook("onAppReady", () => appReadyResult(state));
  };
  return {
    configure<TPlugins extends readonly HotUpdaterClientPlugin[]>(
      options: PluginOptions<TPlugins>,
      server?: {
        baseURL: string;
        requestHeaders?: Record<string, string>;
        requestTimeout?: number;
      },
    ): ClientPluginApis<TPlugins> {
      onError = options.onError;
      // The server JavaScript passed to init, over a native client's.
      const apis = host.configurePlugins(options.plugins, {
        baseURL: server?.baseURL ?? initial.baseURL,
        requestHeaders: server
          ? (server.requestHeaders ?? {})
          : initial.requestHeaders,
        requestTimeout: server?.requestTimeout ?? initial.requestTimeout,
        onError,
      });
      if (launch === undefined && options.plugins.length > 0) {
        // Native checks may have finished before this JS runtime started.
        launch = Promise.resolve()
          .then(async () => {
            drain(host.emitPluginHook);
            await reportLaunch();
          })
          .catch(report);
      }
      return apis as ClientPluginApis<TPlugins>;
    },
    afterNativeOperation() {
      void launch?.then(() => drain(host.emitPluginHook));
    },
  };
}
