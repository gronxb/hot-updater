import { HotUpdater } from "@hot-updater/nitro-ui";
import { registerApp } from "nitro-ui-renderer";

import { App } from "./App";
import { maybeCrashForE2E } from "./e2eApp/patchSurface";

maybeCrashForE2E(HotUpdater.getRuntimeState().bundleId);
registerApp(App);
