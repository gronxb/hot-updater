import { test } from "@e2e-dev/mobile";
import { expect } from "e2e";

const appId = "com.example.nitrohotupdateqa";

test("JS switches channels, stages an update and resets to the embedded app across cold launches", async ({
  device,
  screen,
}) => {
  const { NITRO_DEVICE, NITRO_RELEASE_ID, NITRO_APP_PATH } = process.env;
  if (!NITRO_DEVICE || !NITRO_RELEASE_ID || !NITRO_APP_PATH) {
    throw new Error(
      "Set NITRO_DEVICE, NITRO_RELEASE_ID and NITRO_APP_PATH for the QA app.",
    );
  }
  const text = (value: string) => screen.getByText(value, { exact: true });
  const embedded = text("Edit src/App.tsx to get started.");
  const updated = text("Installed from Hot Updater OTA.");

  await device.uninstallApp(appId);
  await device.installApp(NITRO_APP_PATH);
  await device.openApp(appId);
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
});
