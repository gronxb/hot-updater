// oxlint-disable-next-line no-unused-vars -- Nitrogen reads the base class of this ambient declaration.
import { Android, type HybridObject, iOS } from "nitro-core";

import type { Update } from "./Update.nitro";

export * from "#nitro/Updater";

export type UpdateStrategy = "appVersion" | "fingerprint";

@iOS({ language: "swift", implementation: { className: "HybridUpdater" } })
@Android({ language: "kotlin", implementation: { className: "HybridUpdater" } })
export declare class Updater extends HybridObject {
  static resetChannel(): Promise<boolean>;

  static checkForUpdate(
    strategy: UpdateStrategy,
    channel?: string,
  ): Promise<Update | undefined>;
}
