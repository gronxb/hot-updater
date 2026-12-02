import { HotUpdater } from "@hot-updater/nitro-ui";
import { registerApp } from "nitro-ui-renderer";

import { App } from "./App";
import {
  loadE2EDeployBundleAssets,
  maybeCrashForE2E,
} from "./e2eApp/patchSurface";

const runningBundleId = HotUpdater.getRunningBundleId();
if (runningBundleId) maybeCrashForE2E(runningBundleId);
loadE2EDeployBundleAssets();
registerApp(App);
