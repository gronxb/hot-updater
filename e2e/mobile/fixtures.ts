import { randomUUID } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { test as mobileTest } from "@e2e-dev/mobile";

import type matrixConfig from "../../e2e.config.ts";
import { createControlClient } from "../shared/control-client.ts";
import type { ControlClient, JsonObject } from "../shared/control-client.ts";
import { recordAttempt, recordQuarantine } from "./attempt.ts";
import type { MobileContext } from "./context.ts";

export type OtaWorker = MobileContext & { launchArguments?: string[] };

export interface HotUpdaterAttempt {
  readonly client: ControlClient;
  readonly signal: AbortSignal;
  name?: string;
  bootstrap: JsonObject;
  consoleInsights?: JsonObject;
  expectedLaunchFailures?: number;
  expectedLinkTimeouts?: number;
}

async function finishAttempt(
  context: MobileContext,
  attempt: HotUpdaterAttempt,
) {
  const key = attempt.name ?? randomUUID();
  try {
    // Leave room inside the SDK teardown budget for device/session shutdown.
    await attempt.client.cancelAndDrain({
      timeoutMs: Math.floor(context.cleanupTimeoutMs / 2),
    });
    // The attempt client is fenced after draining. Terminate through the
    // owned controller's explicit device; SDK disposal closes its session.
    await createControlClient({
      baseUrl: context.controlBaseUrl,
      httpTimeoutMs: Math.floor(context.cleanupTimeoutMs / 2),
    }).postJson("terminate app after attempt", "/e2e/terminate-app", {});
  } catch (error) {
    recordQuarantine(context.resultsDir, key, {
      schemaVersion: 1,
      scenarioName: attempt.name ?? null,
      reason: String(error),
      quarantineRequired: true,
    });
    throw error;
  }
  recordAttempt(context.resultsDir, key, {
    schemaVersion: 1,
    name: attempt.name ?? null,
    cleanupCompleted: true,
    ...(attempt.consoleInsights
      ? {
          consoleInsights: attempt.consoleInsights,
          expectedLaunchFailures: attempt.expectedLaunchFailures ?? 0,
          expectedLinkTimeouts: attempt.expectedLinkTimeouts ?? 0,
        }
      : {}),
  });
}

// Worker fixtures must live in a module imported by test files, never in a
// test file itself: e2e reloads a test file after a failed test, and any
// worker fixture declared inside it would be instantiated a second time.
export const test = mobileTest.extend<
  { hotUpdater: HotUpdaterAttempt },
  { otaWorker: OtaWorker },
  typeof matrixConfig
>({
  otaWorker: [
    async ({ device, services }, use) => {
      const { deviceId } = device.unstable_raw;
      const context =
        services.ota.contexts[deviceId] ??
        (await services.ota.ensureContext(deviceId));
      if (!context) {
        throw new Error(`No prepared OTA context for device ${deviceId}`);
      }
      if (deviceId !== context.deviceId) {
        throw new Error(
          `OTA controller expects device ${context.deviceId}, got ${deviceId}`,
        );
      }
      if (!context.nitroSmoke) {
        await device.installApp(context.appPath, {
          app: context.appId,
          reinstall: context.platform === "ios",
        });
      }
      try {
        await use(context);
      } finally {
        // Release device-bound mappings (e.g. `adb reverse`) here while the
        // device lease is still active — before `engines.finish()` runs.
        await services.ota.releaseDeviceBindings(deviceId);
      }
    },
    { scope: "worker", auto: true },
  ],
  hotUpdater: async ({ otaWorker: context }, use) => {
    // A timeout abandons the body; its next SDK step fails as CANCELLED, and
    // aborting here once it is torn down fences its control-plane calls.
    // A later scenario may reuse this device only after the previous attempt
    // drained its controller and terminated its app. The file survives an
    // SDK worker crash or timeout during teardown.
    const active = path.join(context.resultsDir, ".active-device-attempt");
    try {
      writeFileSync(active, "", { flag: "wx" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") {
        throw new Error("The previous device attempt did not finish cleanup.");
      }
      throw error;
    }
    const controller = new AbortController();
    const attempt: HotUpdaterAttempt = {
      client: createControlClient({
        baseUrl: context.controlBaseUrl,
        signal: controller.signal,
        onStageTiming: (timing) =>
          console.error(`[e2e-stage:timing] ${JSON.stringify(timing)}`),
      }),
      signal: controller.signal,
      bootstrap: {},
    };
    await use(attempt);
    // Runs after the hooks and the body, whether or not they failed.
    controller.abort(new Error("Scenario attempt finished"));
    if (attempt.name) await finishAttempt(context, attempt);
    rmSync(active);
  },
});
