import {
  createInstallReporting,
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

/** Where checks go, as React Native's `HotUpdater.init` takes it. */
export interface UpdateServer {
  baseURL: string;
  requestHeaders?: Record<string, string>;
  /** Milliseconds each request may take. Defaults to 5000. */
  requestTimeout?: number;
}

export interface HotUpdaterInitOptions<
  TPlugins extends readonly HotUpdaterClientPlugin[],
>
  extends Partial<UpdateServer>, Partial<PluginOptions<TPlugins>> {}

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

async function observeUpdate<T>(
  operation: () => Promise<T>,
  handleFailure?: (error: Error) => T,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    // fbjni puts Throwable.printStackTrace() in the JS Error's message.
    // Keep that stack as the cause and expose the reason the native client gave.
    const message =
      error instanceof Error &&
      /^[\w.$]+: ([^\r\n]+)\r?\n\tat /u.exec(error.message)?.[1];
    const reason = message ? new Error(message, { cause: error }) : error;
    if (handleFailure) {
      return handleFailure(
        reason instanceof Error
          ? reason
          : new Error(String(reason), { cause: reason }),
      );
    }
    throw reason;
  } finally {
    pluginHost?.afterNativeOperation();
  }
}

const installReporting = createInstallReporting(getUpdater);

const sdk = {
  getLastInstallReport: installReporting.getLastInstallReport,
  addListener(
    eventName: "onInstallProgress",
    listener: (progress: HotUpdaterInstallProgress) => void,
  ) {
    if (eventName !== "onInstallProgress")
      throw new Error(`Unknown event: ${eventName}`);
    return installReporting.subscribe(listener);
  },
  async readAsset(path: string): Promise<ArrayBuffer> {
    const updater = getUpdater();
    if (typeof updater.readAsset !== "function")
      throw new Error(
        "The installed native SDK cannot read OTA assets. Rebuild the app to use readAsset().",
      );
    return updater.readAsset(path);
  },
  getRunningBundleId(): string | null {
    const updater = getUpdater();
    if (typeof updater.getPluginContext !== "function") return null;
    const { bundleId } = JSON.parse(updater.getPluginContext()) as {
      bundleId: string;
    };
    return bundleId;
  },

  async getRuntimeState(): Promise<RuntimeState | null> {
    const updater = getUpdater();
    return typeof updater.getRuntimeState === "function"
      ? updater.getRuntimeState()
      : null;
  },

  async setCohort(value: string): Promise<boolean> {
    const updater = getUpdater();
    if (typeof updater.setCohort !== "function") return false;
    await updater.setCohort(value);
    return true;
  },

  async resetChannel(): Promise<boolean> {
    const updater = getUpdater();
    if (typeof updater.resetChannel !== "function") return false;
    return updater.resetChannel();
  },

  async checkForUpdate({
    updateStrategy,
    channel,
    onError,
  }: CheckForUpdateOptions): Promise<HotUpdaterUpdate | null> {
    // A missing native binding or invalid call fails before a check starts.
    const updater = getUpdater();
    const request =
      server && typeof updater.checkForUpdateFrom === "function"
        ? updater.checkForUpdateFrom(
            server.baseURL,
            JSON.stringify(server.requestHeaders ?? {}),
            server.requestTimeout ?? 5000,
            updateStrategy,
            channel,
          )
        : // Legacy: a binary whose native client holds the server.
          updater.checkForUpdate(updateStrategy, channel);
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
      updateBundle: () => observeUpdate(() => update.updateBundle()),
    };
  },
};

export const HotUpdater = {
  ...sdk,
  supportsClientPlugins: () => supportsClientPlugins(getUpdater()),
  /**
   * Sets the update server and the client plugins. Call it once, before the
   * first check, as in React Native.
   */
  init<const TPlugins extends readonly HotUpdaterClientPlugin[] = []>(
    options: HotUpdaterInitOptions<TPlugins>,
  ): typeof sdk & ClientPluginApis<TPlugins> {
    const { baseURL, requestHeaders, requestTimeout, onError } = options;
    const plugins = options.plugins ?? ([] as unknown as TPlugins);
    if (baseURL !== undefined) {
      if (!/^https?:\/\//iu.test(baseURL))
        throw new Error("HotUpdater.init needs an http(s) baseURL.");
      server = { baseURL, requestHeaders, requestTimeout };
    }
    const native = getUpdater();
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
