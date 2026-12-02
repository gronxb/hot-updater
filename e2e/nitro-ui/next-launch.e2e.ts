import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";

import { test } from "@e2e-dev/mobile";
import { expect } from "e2e";

const run = promisify(execFile);
const appId = "com.example.nitrohotupdateqa";

async function waitForInstall(device: string, releaseId: string) {
  const ios = process.env.NITRO_PLATFORM === "ios";
  const container = ios
    ? (
        await run("xcrun", [
          "simctl",
          "get_app_container",
          device,
          appId,
          "data",
        ])
      ).stdout.trim()
    : undefined;
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    if (container) {
      const metadata = await readFile(
        path.join(container, "Documents/bundle-store/metadata.json"),
        "utf8",
      ).catch((error) => {
        if (error.code !== "ENOENT") throw error;
        return "{}";
      });
      if (JSON.parse(metadata).staging_selection?.releaseId === releaseId)
        return;
    } else {
      const { stdout: pid } = await run("adb", [
        "-s",
        device,
        "shell",
        "pidof",
        appId,
      ]);
      const { stdout } = await run("adb", [
        "-s",
        device,
        "logcat",
        "-d",
        "--pid",
        pid.trim(),
        "-s",
        "NitroQA:I",
      ]);
      if (stdout.includes(`staged ${releaseId}`)) return;
    }
    await setTimeout(250);
  }
  throw new Error(`The app did not stage release ${releaseId}.`);
}

test("installs OTA while running the embedded app and loads it on the next launch", async ({
  device,
  screen,
}) => {
  const { NITRO_DEVICE, NITRO_RELEASE_ID, NITRO_APP_PATH } = process.env;
  if (!NITRO_DEVICE || !NITRO_RELEASE_ID || !NITRO_APP_PATH) {
    throw new Error(
      "Set NITRO_DEVICE, NITRO_RELEASE_ID and NITRO_APP_PATH for the QA app.",
    );
  }
  await device.uninstallApp(appId);
  await device.installApp(NITRO_APP_PATH);
  await device.openApp(appId);
  const embedded = screen.getByText("Edit src/App.tsx to get started.", {
    exact: true,
  });
  await expect(embedded).toBeVisible();
  await waitForInstall(NITRO_DEVICE, NITRO_RELEASE_ID);
  await expect(embedded).toBeVisible();
  await device.openApp(appId, { relaunch: true });
  const updated = screen.getByText("Installed from Hot Updater OTA.", {
    exact: true,
  });
  await expect(updated).toBeVisible();
});
