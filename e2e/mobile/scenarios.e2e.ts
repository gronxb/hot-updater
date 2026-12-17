import {
  getScenarioDefinition,
  listScenarioNames,
  listSuiteNames,
} from "../shared/scenarios.ts";
import { e2eTargetFixture } from "../shared/target-fixtures.ts";
import { loadE2eTarget } from "../shared/targets.ts";
import type { MobileContext } from "./context.ts";
import { MobileAppDriver } from "./driver.ts";
import {
  type HotUpdaterAttempt,
  preparedMobileContext,
  test,
} from "./fixtures.ts";
import { createIosAlertReader } from "./ios-alert.ts";

const names = preparedMobileContext?.scenarioNames ?? [
  ...new Set(listSuiteNames().flatMap((suite) => listScenarioNames(suite))),
];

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

for (const scenarioName of names) {
  const scenario = getScenarioDefinition(scenarioName);
  test(
    scenarioName,
    async ({ device, screen, hotUpdater, otaWorker: context }) => {
      test.skip(
        !context.scenarioNames.includes(scenarioName),
        "Scenario is outside the selected app's suite",
      );
      hotUpdater.name = scenarioName;
      await resetAttempt(context, hotUpdater);
      const fixture = e2eTargetFixture(loadE2eTarget(context.target));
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
        ui: fixture.ui,
        signal: hotUpdater.signal,
      });
      const insightsStartedAtMs = Date.now() - 5_000;
      await scenario.run(app);
      await fixture.afterScenario[scenario.name]?.(app);
      hotUpdater.consoleInsights =
        await app.verifyConsoleInsights(insightsStartedAtMs);
      hotUpdater.expectedLaunchFailures = app.expectedLaunchFailures;
      hotUpdater.expectedLinkTimeouts = app.expectedLinkTimeouts;
    },
  );
}
