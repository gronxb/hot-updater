import { Image } from "react-native";

// The E2E control server rewrites this file for each widget deploy, as it
// rewrites src/e2eApp/patchSurface.ts for the example's.
export const E2E_SCENARIO_MARKER = "targeted-qa-detox";

void Image;

// The guard reads the runtime only when its mode asks for the running bundle,
// so a `crash-at-load` guard throws before the runtime's HotUpdater module is
// created.
const hotUpdater = {
  getManifest: () =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require("./runtime") as typeof import("./runtime")).hotUpdater.getManifest(),
};

void hotUpdater;

export function maybeCrashForE2E(): void {
  /* E2E_CRASH_GUARD_START */
  /* E2E_CRASH_GUARD_END */
}

export function loadE2EDeployBundleAssets(): void {
  /* E2E_DEPLOY_ASSET_GUARD_START */
  /* E2E_DEPLOY_ASSET_GUARD_END */
}
