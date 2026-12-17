import { lstatSync } from "node:fs";
import path from "node:path";

import { startControlServer } from "../shared/scripts/control-server.ts";
import { acquireAndroidReverses } from "./android-reverse.ts";
import type { MobileContext } from "./context.ts";

export type MobileControlHandle = {
  /** Releases device-bound bindings (e.g. `adb reverse`) before device lease disposal. */
  readonly releaseDeviceBindings: () => Promise<void>;
  /** Runs final control-plane cleanup and stops the control server. */
  readonly stop: () => Promise<void>;
};

export async function startMobileControl(
  context: MobileContext,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<MobileControlHandle> {
  const server = await startControlServer(context.platform, env, {
    detached: true,
    verifyProcess: true,
    signal,
  });
  let releaseReverse: () => Promise<void>;
  try {
    releaseReverse = await acquireAndroidReverses(context, env);
  } catch (error) {
    await server.stop({ cleanup: false });
    throw error;
  }

  let bindingsReleased = false;
  const releaseDeviceBindings = async () => {
    if (bindingsReleased) return;
    bindingsReleased = true;
    await releaseReverse();
  };

  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    try {
      const active = path.join(context.resultsDir, ".active-device-attempt");
      const attempt = lstatSync(active, { throwIfNoEntry: false });
      if (attempt) throw new Error("The OTA attempt did not finish cleanup");
      const cleanupSignal = signal.aborted
        ? AbortSignal.timeout(10_000)
        : AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
      const response = await fetch(`${server.baseUrl}/e2e/cleanup`, {
        method: "POST",
        signal: cleanupSignal,
      });
      if (!response.ok)
        throw new Error(`Control cleanup failed: HTTP ${response.status}`);
    } finally {
      try {
        await releaseDeviceBindings();
      } finally {
        await server.stop({ cleanup: false });
      }
    }
  };

  return { releaseDeviceBindings, stop };
}
