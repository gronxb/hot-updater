// oxlint-disable-next-line no-unused-vars -- Nitrogen reads the base class of this ambient declaration.
import { Android, type HybridObject, iOS } from "nitro-core";

import type { RuntimeState } from "./RuntimeState";
import type { Update } from "./Update.nitro";

export * from "#nitro/Updater";

export type UpdateStrategy = "appVersion" | "fingerprint";

@iOS({ language: "swift", implementation: { className: "HybridUpdater" } })
@Android({ language: "kotlin", implementation: { className: "HybridUpdater" } })
export declare class Updater extends HybridObject {
  static readAsset(path: string): Promise<ArrayBuffer>;
  static getInstallProgress(): string | undefined;
  static getLastInstallReport(): string | undefined;
  static getPluginContext(): string;
  static getPluginStorageItem(key: string): string | undefined;
  static setPluginStorageItem(key: string, value?: string): void;
  static takePluginEvents(): string | undefined;
  static getRuntimeState(): RuntimeState;
  static setCohort(value: string): void;
  static clearCrashHistory(): boolean;
  static resetChannel(): Promise<boolean>;
  /** Starts a new Nitro UI runtime in this process, which selects its bundle again. */
  static reload(): void;

  static checkForUpdate(
    strategy: UpdateStrategy,
    channel?: string,
  ): Promise<Update | undefined>;

  /** Checks the server JavaScript passed to `HotUpdater.init`. `requestHeaders` is a JSON object; `requestTimeout` is in milliseconds. */
  static checkForUpdateFrom(
    baseURL: string,
    requestHeaders: string,
    requestTimeout: number,
    strategy: UpdateStrategy,
    channel?: string,
  ): Promise<Update | undefined>;
}
