import { test } from "@e2e-dev/mobile";
import { expect } from "e2e";

import { writeAttemptRecord } from "../mobile/attempt.ts";
import { readMobileContext } from "../mobile/context.ts";

const context = readMobileContext();
const appId = context.appId;
const scenarioName = "nitro-ui-next-launch";
let verifiedInstall:
  | { releaseId: string; downloadedBytes: number; transferCount: number }
  | undefined;

test.afterEach(async ({ device }) => {
  await device.uninstallApp(appId);
  writeAttemptRecord(context.resultsDir, "cleanup-evidence.json", {
    schemaVersion: 1,
    attempts: [{ name: scenarioName, cleanupCompleted: true }],
  });
  if (verifiedInstall) {
    writeAttemptRecord(context.resultsDir, "scenario-evidence.json", {
      schemaVersion: 1,
      scenarios: [
        {
          name: scenarioName,
          bodyCompleted: true,
          stagedReleaseId: verifiedInstall.releaseId,
          installReport: verifiedInstall,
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
  const report = text(`Last install staged · ${NITRO_RELEASE_ID}`);

  await device.uninstallApp(appId);
  await device.installApp(context.appPath);
  await device.openApp(appId, { relaunch: true });
  await expect(embedded).toBeVisible();
  await text("Check for updates").tap();
  await expect(text("Up to date")).toBeVisible();
  await expect(text("No install recorded")).toBeVisible();
  const localPayloads = () =>
    fetch(`${context.controlBaseUrl}/qa/served-payloads`).then(
      (response) =>
        response.json() as Promise<{ bytes: number; count: number }>,
    );
  const before =
    context.profile === "local-fixture" ? await localPayloads() : null;
  await text("Check preview").tap();
  await expect(text(`JS staged ${NITRO_RELEASE_ID}`)).toBeVisible();
  await expect(report).toBeVisible();
  const transferSummary = /^Received ([1-9]\d*) bytes · ([1-9]\d*) transfers?$/;
  const transferred = screen.getByText(transferSummary);
  await expect(transferred).toBeVisible();
  const receipt = await transferred.textContent();
  const counts = receipt?.match(transferSummary);
  if (!receipt || !counts)
    throw new Error("Missing installed bundle transfer summary.");
  if (before) {
    const served = await localPayloads();
    expect(Number(counts[1])).toBe(served.bytes - before.bytes);
    expect(Number(counts[2])).toBe(served.count - before.count);
  }
  await expect(embedded).toBeVisible();

  await device.openApp(appId, { relaunch: true });
  await expect(updated).toBeVisible();
  await expect(report).toBeVisible();
  await expect(text(receipt)).toBeVisible();
  if (context.profile === "local-fixture") {
    await expect(screen.getByText(/BSDiff patch/)).toBeVisible();
    await expect(screen.getByText(/Full file/)).toBeVisible();
  }
  await text("Check for updates").tap();
  await expect(text("Up to date")).toBeVisible();
  await expect(report).toBeVisible();
  await expect(text(receipt)).toBeVisible();
  await text("Reset channel").tap();
  await expect(text("Channel reset")).toBeVisible();
  await expect(updated).toBeVisible();

  await device.openApp(appId, { relaunch: true });
  await expect(embedded).toBeVisible();
  await text("Check for updates").tap();
  await expect(text("Up to date")).toBeVisible();
  verifiedInstall = {
    releaseId: NITRO_RELEASE_ID,
    downloadedBytes: Number(counts[1]),
    transferCount: Number(counts[2]),
  };
});
