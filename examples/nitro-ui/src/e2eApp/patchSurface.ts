import { HotUpdater } from "@hot-updater/nitro-ui";

import { QAHost } from "../../Modules/QAHost/src";

export const E2E_SCENARIO_MARKER = "targeted-qa-detox";

export function maybeCrashForE2E(runningBundleId: string): void {
  void runningBundleId;
  /* E2E_CRASH_GUARD_START */
  /* E2E_CRASH_GUARD_END */
}

export function loadE2EDeployBundleAssets(): void {
  /* E2E_DEPLOY_ASSET_GUARD_START */
  /* E2E_DEPLOY_ASSET_GUARD_END */
}

/** Only a deployed post-content crash fixture invokes this. The native launch check remains operational. */
export function crashAfterContent(runningBundleId: string, delayMs: number) {
  HotUpdater.checkForUpdate = async () => {
    throw new Error("hot-updater e2e broken update check");
  };
  setTimeout(() => QAHost.postContentFatal(runningBundleId), delayMs);
}
