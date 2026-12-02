import { HotUpdater } from "@hot-updater/nitro-ui";
import { registerApp } from "nitro-ui-renderer";

import { QAHost } from "../Modules/QAHost/src";
import { App } from "./App";
import {
  loadE2EDeployBundleAssets,
  maybeCrashForE2E,
} from "./e2eApp/patchSurface";

const runningBundleId = HotUpdater.getRunningBundleId();
if (runningBundleId) maybeCrashForE2E(runningBundleId);
loadE2EDeployBundleAssets();
if (QAHost.isHeadless() && runningBundleId)
  QAHost.reportHeadlessTask(runningBundleId);
registerApp(QAHost.isHeadless() ? () => null : App);
