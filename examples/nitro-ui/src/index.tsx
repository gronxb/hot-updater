import { HotUpdater } from "@hot-updater/nitro-ui";

import { QAHost } from "../Modules/QAHost/src";

// Nitro UI registers its root synchronously. Importing the renderer also
// initializes Appearance, which needs an attached Activity on Android.
declare const require: (path: "./foreground") => unknown;

if (QAHost.isHeadless()) {
  const runningBundleId = HotUpdater.getRunningBundleId();
  if (!runningBundleId) throw new Error("No native runtime bundle ID");
  QAHost.reportHeadlessTask(runningBundleId);
} else {
  require("./foreground");
}
