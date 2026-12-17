import { expect } from "e2e";

import { test } from "../mobile/fixtures.ts";
import { smokeScenario } from "./provider.ts";

async function gatePayload(baseUrl: string, action: "hold" | "release") {
  const response = await fetch(`${baseUrl}/qa/${action}-payload`, {
    method: "POST",
    signal: AbortSignal.timeout(5_000),
  });
  expect(response.status).toBe(204);
}

test(smokeScenario, async ({ device, screen, otaWorker: context }) => {
  test.skip(
    !context.nitroSmoke,
    "Nitro UI cold-launch smoke runs only on nitro-ui-smoke targets",
  );
  const { releaseId } = context.nitroSmoke!;
  const appId = context.appId;
  const openOptions = {
    relaunch: true,
    launchArguments: context.launchArguments,
  };
  const text = (value: string) => screen.getByText(value, { exact: true });
  const embedded = text("Edit src/App.tsx to get started.");
  const updated = text("Installed from Hot Updater OTA.");
  const report = text(`Last install staged · ${releaseId}`);

  try {
    await device.uninstallApp(appId);
    await device.installApp(context.appPath);
    await device.openApp(appId, openOptions);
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
    if (before) {
      await gatePayload(context.controlBaseUrl, "hold");
      try {
        await text("Check preview").tap();
        await expect(
          screen.getByText(/^downloading(?: · \d+ bytes)?$/),
        ).toBeVisible();
      } finally {
        await gatePayload(context.controlBaseUrl, "release");
      }
    } else {
      await text("Check preview").tap();
    }
    await expect(text(`JS staged ${releaseId}`)).toBeVisible();
    await expect(report).toBeVisible();
    const transferSummary =
      /^Received ([1-9]\d*) bytes · ([1-9]\d*) transfers?$/;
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

    await device.openApp(appId, openOptions);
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

    await device.openApp(appId, openOptions);
    await expect(embedded).toBeVisible();
    await text("Check for updates").tap();
    await expect(text("Up to date")).toBeVisible();
  } finally {
    try {
      if (context.profile === "local-fixture") {
        await gatePayload(context.controlBaseUrl, "release").catch(() => {});
      }
    } finally {
      await device.uninstallApp(appId);
    }
  }
});
