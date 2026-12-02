import { NitroModules } from "nitro-core";

import type { Updater } from "../specs/Updater.nitro";

export interface CheckForUpdateOptions {
  updateStrategy: "appVersion" | "fingerprint";
  channel?: string;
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

export const HotUpdater = {
  async resetChannel(): Promise<boolean> {
    const updater = getUpdater();
    if (typeof updater.resetChannel !== "function") return false;
    return updater.resetChannel();
  },

  async checkForUpdate({
    updateStrategy,
    channel,
  }: CheckForUpdateOptions): Promise<HotUpdaterUpdate | null> {
    const update = await getUpdater().checkForUpdate(updateStrategy, channel);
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
      updateBundle: () => update.updateBundle(),
    };
  },
};
