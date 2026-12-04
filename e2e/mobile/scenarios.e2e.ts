import { randomUUID } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { test as mobileTest } from "@e2e-dev/mobile";

import type matrixConfig from "../../e2e.config.ts";
import { createControlClient } from "../shared/control-client.ts";
import type { ControlClient, JsonObject } from "../shared/control-client.ts";
import {
  getScenarioDefinition,
  listScenarioNames,
} from "../shared/scenarios.ts";
import { recordAttempt, recordQuarantine } from "./attempt.ts";
import { type MobileContext, readMobileContext } from "./context.ts";
import { MobileAppDriver } from "./driver.ts";
import { createIosAlertReader } from "./ios-alert.ts";

const prepared = process.env.HOT_UPDATER_E2E_MOBILE_CONTEXT
  ? readMobileContext()
  : undefined;
const names = prepared?.scenarioNames ?? [
  ...new Set([...listScenarioNames(), ...listScenarioNames("brownfield")]),
];

type OtaWorker = MobileContext & { launchArguments?: string[] };

interface HotUpdaterAttempt {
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

const test = mobileTest.extend<
  { hotUpdater: HotUpdaterAttempt },
  { otaWorker: OtaWorker },
  typeof matrixConfig
>({
  otaWorker: [
    async ({ device, services }, use) => {
      const { deviceId } = device.unstable_raw;
      const context = prepared ?? (await services.ota.prepare(deviceId));
      try {
        if (deviceId !== context.deviceId)
          throw new Error(
            `OTA controller expects device ${context.deviceId}, got ${deviceId}`,
          );
        await device.installApp(context.appPath, {
          app: context.appId,
          reinstall: context.platform === "ios",
        });
        await use(context);
      } finally {
        if (!prepared) await services.ota.release(deviceId);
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
          console.log(`[e2e-stage:timing] ${JSON.stringify(timing)}`),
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

async function resetAttempt(
  context: MobileContext,
  hotUpdater: HotUpdaterAttempt,
) {
  hotUpdater.bootstrap = await hotUpdater.client.runJob(
    "bootstrap",
    "/e2e/jobs/bootstrap",
    { deviceId: context.deviceId },
  );
  await hotUpdater.client.runJob(
    "reset remote bundles",
    "/e2e/jobs/reset-remote-bundles",
    {},
  );
  await hotUpdater.client.postJson(
    "reset local app state",
    "/e2e/reset-local-app-state",
    {},
  );
}

// Nitro UI's store build embeds app-only bytecode, so a patch from it costs as
// much as the update and the server offers none. These run once an update can
// compile against the store build (margelo/nitro-ui#1027).
const needsNitroUIStoreBuildPatchBase = new Set([
  "store-install-patches-from-built-in",
  "store-install-built-in-mismatch-downloads",
  "store-install-patches-from-marked-build",
]);

for (const scenarioName of names) {
  const scenario = getScenarioDefinition(scenarioName);
  test(
    scenarioName,
    async ({ device, screen, hotUpdater, otaWorker: context }) => {
      test.skip(
        !context.scenarioNames.includes(scenarioName),
        "Scenario is outside the selected app's suite",
      );
      test.skip(
        context.target === "nitro-ui" &&
          needsNitroUIStoreBuildPatchBase.has(scenarioName),
        "Nitro UI can't patch from its store build yet",
      );
      hotUpdater.name = scenarioName;
      await resetAttempt(context, hotUpdater);
      const app = new MobileAppDriver({
        appId: context.appId,
        client: hotUpdater.client,
        device,
        iosAlert: createIosAlertReader(
          context,
          hotUpdater.signal,
          device.unstable_raw.client,
        ),
        launchArguments: context.launchArguments,
        initialValues: hotUpdater.bootstrap,
        platform: context.platform,
        screen,
        nitroScreen: context.target === "nitro-ui" ? screen : undefined,
        signal: hotUpdater.signal,
      });
      const insightsStartedAtMs = Date.now() - 5_000;
      await scenario.run(app);
      if (
        context.target === "nitro-ui" &&
        scenario.name === "multi-asset-replacement"
      ) {
        await app.assertText(
          "decode the replaced OTA image in Nitro UI",
          "runtime-ota-image",
          "64x64",
          { exactText: true },
        );
      }
      if (
        context.target === "nitro-ui" &&
        scenario.name === "store-install-patches-from-built-in"
      ) {
        await app.assertText(
          "decode an OTA image the binary also packages in Nitro UI",
          "runtime-ota-image",
          "64x64",
          { exactText: true },
        );
      }
      hotUpdater.consoleInsights =
        await app.verifyConsoleInsights(insightsStartedAtMs);
      hotUpdater.expectedLaunchFailures = app.expectedLaunchFailures;
      hotUpdater.expectedLinkTimeouts = app.expectedLinkTimeouts;
    },
  );
}
