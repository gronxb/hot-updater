import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

type Capture = (
  command: string,
  args: string[],
  options?: { allowFailure?: boolean },
) => string;

/** Install an iOS fixture and check the Mach-O that CoreSimulator will launch. */
export function installIosNativeBuild(
  file: string,
  deviceId: string,
  appId: string,
  clean: boolean,
  capture: Capture,
) {
  capture("xcrun", ["simctl", "terminate", deviceId, appId], {
    allowFailure: true,
  });
  const container = ["simctl", "get_app_container", deviceId, appId, "app"];
  if (clean && capture("xcrun", container, { allowFailure: true })) {
    // A same-version delta install can keep the old executable when size and
    // modification time match. The scenario boundary is already a data reset.
    capture("xcrun", ["simctl", "uninstall", deviceId, appId]);
  }
  capture("xcrun", ["simctl", "install", deviceId, file]);
  const installed = capture("xcrun", container);
  const executable = capture("plutil", [
    "-extract",
    "CFBundleExecutable",
    "raw",
    "-o",
    "-",
    path.join(file, "Info.plist"),
  ]);
  const digest = (app: string) =>
    createHash("sha256")
      .update(readFileSync(path.join(app, executable)))
      .digest("hex");
  const expected = digest(file);
  const actual = digest(installed);
  if (actual !== expected) {
    throw new Error(
      `CoreSimulator installed a different ${executable} executable on ${deviceId}. Expected SHA-256 ${expected}, found ${actual}.`,
    );
  }
}
