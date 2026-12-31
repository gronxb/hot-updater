import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

const packageRoot = resolve(import.meta.dirname, "..");
const minBundleIdScript = join(
  packageRoot,
  "ios/scripts/generate-min-bundle-id.zsh",
);
const fingerprintScript = join(
  packageRoot,
  "ios/scripts/generate-fingerprint-hash.zsh",
);
const zsh = "/bin/zsh";

const MIN_BUNDLE_ID_CODE_MARKER = "HOT_UPDATER_MIN_BUNDLE_ID:";
const FINGERPRINT_CODE_MARKER = "HOT_UPDATER_FINGERPRINT:";

const directories: string[] = [];

const readPackageFile = (filePath: string) =>
  readFileSync(join(packageRoot, filePath), "utf8");

const makeDirectory = () => {
  const directory = mkdtempSync(join(tmpdir(), "nitro-ui-build-plugin-"));
  directories.push(directory);
  return directory;
};

const runMinBundleId = (env: Record<string, string> = {}) => {
  const outputDirectory = makeDirectory();
  const { HOT_UPDATER_MIN_BUNDLE_ID: _, ...inherited } = process.env;
  execFileSync(zsh, [minBundleIdScript, "--swift", outputDirectory], {
    env: { ...inherited, ...env },
    stdio: "pipe",
  });
  const source = readFileSync(
    join(outputDirectory, "HotUpdaterBuildMinBundleId.swift"),
    "utf8",
  );
  expect(source).toContain('@_cdecl("HotUpdaterBuildMinBundleId")');
  expect(source).toContain(
    `return embedded.substring(from: ${MIN_BUNDLE_ID_CODE_MARKER.length}) as NSString`,
  );
  const embedded = /^ {4}let embedded: NSString = "([^"]+)"$/m.exec(
    source,
  )?.[1];
  expect(embedded?.startsWith(MIN_BUNDLE_ID_CODE_MARKER)).toBe(true);
  return embedded?.slice(MIN_BUNDLE_ID_CODE_MARKER.length);
};

const runFingerprint = (appRoot: string, env: Record<string, string> = {}) => {
  const outputDirectory = makeDirectory();
  const {
    HOT_UPDATER_FINGERPRINT_HASH: _,
    HOT_UPDATER_APP_ROOT: __,
    CONFIGURATION: ___,
    ...inherited
  } = process.env;
  execFileSync(zsh, [fingerprintScript, "--swift", outputDirectory, appRoot], {
    env: { ...inherited, ...env },
    stdio: "pipe",
  });
  const source = readFileSync(
    join(outputDirectory, "HotUpdaterBuildFingerprintHash.swift"),
    "utf8",
  );
  expect(source).toContain('@_cdecl("HotUpdaterBuildFingerprintHash")');
  expect(source).toContain(
    `return embedded.substring(from: ${FINGERPRINT_CODE_MARKER.length}) as NSString`,
  );
  const embedded = /^ {4}let embedded: NSString = "([^"]*)"$/m.exec(
    source,
  )?.[1];
  expect(embedded?.startsWith(FINGERPRINT_CODE_MARKER)).toBe(true);
  return embedded?.slice(FINGERPRINT_CODE_MARKER.length);
};

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

describe("Nitro UI iOS SwiftPM build tool plugins", () => {
  it("registers both build tool plugins in Package.swift", () => {
    const manifest = readPackageFile("Package.swift");
    const minPlugin = readPackageFile(
      "ios/Plugins/HotUpdaterMinBundleIdPlugin/HotUpdaterMinBundleIdPlugin.swift",
    );
    const fpPlugin = readPackageFile(
      "ios/Plugins/HotUpdaterFingerprintPlugin/HotUpdaterFingerprintPlugin.swift",
    );

    expect(manifest).toContain('.plugin(name: "HotUpdaterMinBundleIdPlugin")');
    expect(manifest).toContain('.plugin(name: "HotUpdaterFingerprintPlugin")');
    expect(manifest).toContain(
      'path: "ios/Plugins/HotUpdaterMinBundleIdPlugin"',
    );
    expect(manifest).toContain(
      'path: "ios/Plugins/HotUpdaterFingerprintPlugin"',
    );
    expect(minPlugin).toContain(".prebuildCommand(");
    expect(minPlugin).toContain('"ios/scripts/generate-min-bundle-id.zsh"');
    expect(fpPlugin).toContain(".prebuildCommand(");
    expect(fpPlugin).toContain('"ios/scripts/generate-fingerprint-hash.zsh"');
    expect(fpPlugin).toContain('"TMPDIR"');
  });

  it.skipIf(!existsSync(zsh))(
    "generates the build time as a UUIDv7 with zeroed random bits",
    () => {
      const before = Date.now();
      const id = runMinBundleId();
      const after = Date.now();

      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7000-8000-000000000000$/);
      const timestamp = Number.parseInt(
        id!.replaceAll("-", "").slice(0, 12),
        16,
      );
      expect(timestamp).toBeGreaterThanOrEqual(before);
      expect(timestamp).toBeLessThanOrEqual(after);
    },
  );

  it.skipIf(!existsSync(zsh))(
    "uses HOT_UPDATER_MIN_BUNDLE_ID from the environment when provided",
    () => {
      expect(
        runMinBundleId({
          HOT_UPDATER_MIN_BUNDLE_ID: "019A2B3C-4D5E-7000-8000-000000000000",
        }),
      ).toBe("019a2b3c-4d5e-7000-8000-000000000000");
    },
  );

  it.skipIf(!existsSync(zsh))(
    "fails the build when HOT_UPDATER_MIN_BUNDLE_ID is not a UUIDv7",
    () => {
      expect(() =>
        runMinBundleId({ HOT_UPDATER_MIN_BUNDLE_ID: "not-a-uuid" }),
      ).toThrow();
    },
  );

  it.skipIf(!existsSync(zsh))(
    "emits an empty fingerprint when fingerprint.json is absent",
    () => {
      expect(runFingerprint(makeDirectory())).toBe("");
    },
  );

  it.skipIf(!existsSync(zsh))(
    "reads recorded ios.hash in Debug and honors HOT_UPDATER_FINGERPRINT_HASH override",
    () => {
      const appRoot = makeDirectory();
      writeFileSync(
        join(appRoot, "fingerprint.json"),
        JSON.stringify({ ios: { hash: "a".repeat(64) } }),
      );
      expect(runFingerprint(appRoot, { CONFIGURATION: "Debug" })).toBe(
        "a".repeat(64),
      );
      expect(
        runFingerprint(appRoot, { HOT_UPDATER_FINGERPRINT_HASH: "" }),
      ).toBe("");
      expect(
        runFingerprint(appRoot, {
          HOT_UPDATER_FINGERPRINT_HASH: "b".repeat(64),
        }),
      ).toBe("b".repeat(64));

      // Works under `set -eu` even when HOME and PATH are unset (Xcode plugin env).
      const outputDirectory = makeDirectory();
      execFileSync(
        zsh,
        [fingerprintScript, "--swift", outputDirectory, appRoot],
        {
          env: {
            CONFIGURATION: "Debug",
            NODE_BINARY: process.execPath,
          },
          stdio: "pipe",
        },
      );
      expect(
        readFileSync(
          join(outputDirectory, "HotUpdaterBuildFingerprintHash.swift"),
          "utf8",
        ),
      ).toContain(`"HOT_UPDATER_FINGERPRINT:${"a".repeat(64)}"`);
    },
  );
});

describe("Nitro UI Android zero-config auto-linking", () => {
  it("packages nitro-ui.cmake and falls back to embedding native-core in nitro-ui.gradle", () => {
    const manifest = JSON.parse(readPackageFile("package.json")) as {
      files: string[];
    };
    const gradle = readPackageFile("android/nitro-ui.gradle");
    const cmake = readPackageFile("android/nitro-ui.cmake");

    expect(manifest.files).toContain("android/nitro-ui.cmake");
    expect(manifest.files).toContain("android/nitro-ui.gradle");
    expect(gradle).toContain('findProject(":hot-updater-core")');
    expect(gradle).toContain("hot-updater-min-bundle-id.gradle");
    expect(gradle).toContain("hot-updater-fingerprint.gradle");
    expect(gradle).toContain("HOT_UPDATER_CORE_DIR");
    expect(cmake).toContain("HOT_UPDATER_CORE_DIR");
    expect(cmake).toContain("hotupdater_runtime_recovery");
  });
});
