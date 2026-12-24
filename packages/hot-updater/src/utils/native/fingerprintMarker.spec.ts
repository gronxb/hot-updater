import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { FINGERPRINT_CODE_MARKER } from "@hot-updater/protocol/native-artifact";
import { describe, expect, it } from "vitest";

const packageRoot = resolve(import.meta.dirname, "../../../../react-native");
const read = (path: string) => readFileSync(join(packageRoot, path), "utf8");

// `native-build import` tells the app's fingerprint from its libraries'
// SHA-256 strings by a marker, so every place that writes or drops the marker
// has to agree with the reader (#2158).
describe("the embedded fingerprint's marker", () => {
  it("is what the Android build writes before the fingerprint", () => {
    const gradle = read(
      "../native-core/android/hot-updater-fingerprint.gradle",
    );
    expect(gradle).toContain(
      `fingerprintHash ? "${FINGERPRINT_CODE_MARKER}\${fingerprintHash}" : ""`,
    );
    expect(gradle).toContain('return "${embedded}";');
  });

  it("is what the Android SDK drops at runtime", () => {
    expect(
      read(
        "../native-core/android/src/main/java/com/hotupdater/NativeRuntimeDefaults.kt",
      ),
    ).toContain(`FINGERPRINT_CODE_MARKER = "${FINGERPRINT_CODE_MARKER}"`);
  });

  it("survives R8, which would inline the literal and fold its marker away", () => {
    expect(read("../native-core/android/consumer-rules.pro")).toContain(
      "-keep class com.hotupdater.HotUpdaterBuildFingerprintHash { *; }",
    );
    expect(read("android/build.gradle")).toMatch(
      /consumerProguardFiles .*'core\/consumer-rules\.pro'/,
    );
  });

  it("is joined to the fingerprint in one literal on iOS, and dropped at runtime", () => {
    const source = read("ios/HotUpdater/Internal/HotUpdaterFingerprintHash.m");
    expect(source).toContain(
      `#define HOT_UPDATER_FINGERPRINT_CODE_MARKER "${FINGERPRINT_CODE_MARKER}"`,
    );
    expect(source).toContain(
      "@HOT_UPDATER_FINGERPRINT_CODE_MARKER HOT_UPDATER_BUILD_FINGERPRINT_HASH;",
    );
    expect(source).toContain(
      "substringFromIndex:sizeof(HOT_UPDATER_FINGERPRINT_CODE_MARKER) - 1",
    );
  });

  it("is joined to the fingerprint in one literal in a Swift Package Manager build", () => {
    // What it generates is checked in react-native's fingerprintHashScript.spec.ts.
    expect(read("ios/scripts/generate-fingerprint-hash.zsh")).toContain(
      `marker="${FINGERPRINT_CODE_MARKER}"`,
    );
  });
});
