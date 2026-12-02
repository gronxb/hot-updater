import { test } from "@e2e-dev/mobile";
import { expect } from "e2e";

import { writeAttemptRecord } from "../mobile/attempt.ts";
import { readMobileContext } from "../mobile/context.ts";

const context = readMobileContext();
const appId = context.appId;
const scenarioName = "nitro-ui-next-launch";
let verifiedRelease: string | undefined;

test.afterEach(async ({ device }) => {
  await device.uninstallApp(appId);
  writeAttemptRecord(context.resultsDir, "cleanup-evidence.json", {
    schemaVersion: 1,
    attempts: [{ name: scenarioName, cleanupCompleted: true }],
  });
  if (verifiedRelease) {
    writeAttemptRecord(context.resultsDir, "scenario-evidence.json", {
      schemaVersion: 1,
      scenarios: [
        {
          name: scenarioName,
          bodyCompleted: true,
          stagedReleaseId: verifiedRelease,
          cleanupCompleted: true,
          expectedLaunchFailures: 0,
        },
      ],
    });
  }
});

test(scenarioName, async ({ device, screen }) => {
  const { NITRO_RELEASE_ID } = process.env;
  if (!NITRO_RELEASE_ID)
    throw new Error("Missing deployed Nitro UI release ID");
  const text = (value: string) => screen.getByText(value, { exact: true });
  const embedded = text("Edit src/App.tsx to get started.");
  const updated = text("Installed from Hot Updater OTA.");

  await device.uninstallApp(appId);
  await device.installApp(context.appPath);
  await device.openApp(appId, { relaunch: true });
  await expect(embedded).toBeVisible();
  await text("Check for updates").tap();
  await expect(text("Up to date")).toBeVisible();
  await text("Check preview").tap();
  await expect(text(`JS staged ${NITRO_RELEASE_ID}`)).toBeVisible();
  await expect(embedded).toBeVisible();

  await device.openApp(appId, { relaunch: true });
  await expect(updated).toBeVisible();
  await text("Check for updates").tap();
  await expect(text("Up to date")).toBeVisible();
  await text("Reset channel").tap();
  await expect(text("Channel reset")).toBeVisible();
  await expect(updated).toBeVisible();

  await device.openApp(appId, { relaunch: true });
  await expect(embedded).toBeVisible();
  await text("Check for updates").tap();
  await expect(text("Up to date")).toBeVisible();
  verifiedRelease = NITRO_RELEASE_ID;
});
