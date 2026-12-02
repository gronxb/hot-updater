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

it("targets an installed Nitro module after repacking its dependencies but rejects a different native interface or entrypoint", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "nitro-packed-ota-"));
  try {
    const module = path.join(root, "module");
    await mkdir(module);
    await mkdir(path.join(root, "ios"));
    const fingerprint = async () =>
      (
        await fingerprintNitroInputs(
          root,
          { platform: "ios" },
          {
            ios: "ios",
            android: "android",
            packages: { module },
            layout: "layout",
            bun: "1.3.9",
            assets: "none",
            hermes: "hermes",
          },
        )
      ).hash;
    const nativeEntries = ["./native.js", "./fallback.js"];
    const conditions = { ios: nativeEntries, default: "./default.js" };
    const fields = {
      name: "native-module",
      dependencies: { platform: "1.0", renderer: "2.0" },
      exports: { ".": conditions },
    };
    const file = path.join(module, "package.json");
    await writeFile(file, JSON.stringify(fields));
    const embedded = await fingerprint();
    const repacked = {
      exports: fields.exports,
      dependencies: { renderer: "2.0", platform: "1.0" },
      name: fields.name,
    };
    await writeFile(file, JSON.stringify(repacked, null, 2));
    expect(await fingerprint()).toBe(embedded);
    await writeFile(
      file,
      JSON.stringify({
        ...fields,
        dependencies: { ...fields.dependencies, renderer: "3.0" },
      }),
    );
    expect(await fingerprint()).not.toBe(embedded);
    await writeFile(
      file,
      JSON.stringify({
        ...fields,
        exports: { ".": { default: conditions.default, ios: nativeEntries } },
      }),
    );
    expect(await fingerprint()).not.toBe(embedded);
    await writeFile(
      file,
      JSON.stringify({
        ...fields,
        exports: { ".": { ...conditions, ios: [...nativeEntries].reverse() } },
      }),
    );
    expect(await fingerprint()).not.toBe(embedded);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
