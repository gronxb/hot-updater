import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { expect, it } from "vitest";

import { fingerprintNitroInputs } from "./fingerprint";

it("keeps a JavaScript OTA eligible and isolates changes to native hosts, linked modules and native resources", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "nitro-ota-scope-"));
  try {
    for (const dir of ["ios", "android", "module", "src"])
      await mkdir(path.join(root, dir));
    const inputs = {
      ios: "ios",
      android: "android",
      packages: { custom: path.join(root, "module") },
      layout: "engine",
      bun: "1.3.9",
      hermes: "HBC bytecode version: 100",
      assets: "images",
    };
    const fingerprint = async (platform: "ios" | "android") =>
      (await fingerprintNitroInputs(root, { platform }, inputs)).hash;
    await writeFile(
      path.join(root, "module", "Example.nitro.ts"),
      "export interface Example {}",
    );
    const plist = (channel: string) =>
      `<plist><dict><key>HOT_UPDATER_CHANNEL</key><string>${channel}</string></dict></plist>`;
    const manifest = (channel: string) =>
      `<manifest><application><meta-data android:name="com.hotupdater.CHANNEL" android:value="${channel}" /></application></manifest>`;
    await writeFile(path.join(root, "ios/Info.plist"), plist("production"));
    await writeFile(
      path.join(root, "android/AndroidManifest.xml"),
      manifest("production"),
    );
    const swiftLock = (originHash: string, revision: string) =>
      writeFile(
        path.join(root, "ios/Package.resolved"),
        JSON.stringify({
          version: 3,
          originHash,
          pins: [{ identity: "native-module", state: { revision } }],
        }),
      );
    await swiftLock("checkout-one", "native-commit");
    const embedded = await fingerprint("ios");
    await swiftLock("another-checkout", "native-commit");
    expect(await fingerprint("ios")).toBe(embedded);
    await swiftLock("another-checkout", "changed-native-commit");
    expect(await fingerprint("ios")).not.toBe(embedded);
    await swiftLock("another-checkout", "native-commit");
    const android = await fingerprint("android");
    await writeFile(path.join(root, "ios/Info.plist"), plist("pr-42"));
    await writeFile(
      path.join(root, "android/AndroidManifest.xml"),
      manifest("pr-42"),
    );
    expect(await fingerprint("ios")).toBe(embedded);
    expect(await fingerprint("android")).toBe(android);
    await writeFile(
      path.join(root, "src", "App.tsx"),
      "export const title = 'OTA';",
    );
    expect(await fingerprint("ios")).toBe(embedded);
    await writeFile(path.join(root, "ios", "Host.swift"), "import UIKit");
    expect(await fingerprint("ios")).not.toBe(embedded);
    expect(await fingerprint("android")).toBe(android);
    await writeFile(
      path.join(root, "module", "Example.nitro.ts"),
      "export interface Example { launch(): void }",
    );
    const linked = await fingerprint("android");
    expect(linked).not.toBe(android);
    inputs.assets = "new native font";
    expect(await fingerprint("android")).not.toBe(linked);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
