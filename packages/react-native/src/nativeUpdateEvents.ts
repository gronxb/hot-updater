import { replayNativeUpdateEvents as replay } from "@hot-updater/protocol";

import type { LaunchReporter } from "./appReady";
import { takeNativeUpdateEvents } from "./native";

export const replayNativeUpdateEvents = (emit: LaunchReporter["emit"]) => {
  let events: string | null;
  try {
    events = takeNativeUpdateEvents();
  } catch {
    return;
  }
  replay(events, emit);
};
