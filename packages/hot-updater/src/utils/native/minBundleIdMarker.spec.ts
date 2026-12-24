import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { MIN_BUNDLE_ID_CODE_MARKER } from "@hot-updater/protocol/native-artifact";
import { describe, expect, it } from "vitest";

const packageRoot = resolve(import.meta.dirname, "../../../../react-native");
const read = (path: string) => readFileSync(join(packageRoot, path), "utf8");

// `native-build import` tells the app's MIN_BUNDLE_ID from its libraries'
// UUIDv7 strings by a marker, so every place that writes or drops the marker
// has to agree with the reader.
describe("the embedded MIN_BUNDLE_ID's marker", () => {
  it("is what the Android build writes before MIN_BUNDLE_ID", () => {
    const gradle = read(
      "../native-core/android/hot-updater-min-bundle-id.gradle",
    );
    expect(gradle).toContain(
      `def embedded = "${MIN_BUNDLE_ID_CODE_MARKER}\${minBundleId}"`,
    );
    expect(gradle).toContain('return "${embedded}";');
  });

  it("is what the Android SDK drops at runtime", () => {
    const source = read(
      "../native-core/android/src/main/java/com/hotupdater/NativeBuildValues.kt",
    );
    expect(source).toContain(
      `MIN_BUNDLE_ID_CODE_MARKER = "${MIN_BUNDLE_ID_CODE_MARKER}"`,
    );
    expect(source).toContain(
      "return minBundleIdOf(HotUpdaterMinBundleId.get())",
    );
  });

  it("survives R8, which would inline the literal and fold its marker away", () => {
    expect(read("../native-core/android/consumer-rules.pro")).toContain(
      "-keep class com.hotupdater.HotUpdaterMinBundleId { *; }",
    );
  });

  it("is joined to MIN_BUNDLE_ID in one literal on iOS, and dropped at runtime", () => {
    const source = read("ios/HotUpdater/Internal/HotUpdaterMinBundleId.m");
    expect(source).toContain(
      `#define HOT_UPDATER_MIN_BUNDLE_ID_CODE_MARKER "${MIN_BUNDLE_ID_CODE_MARKER}"`,
    );
    expect(source).toContain(
      "@HOT_UPDATER_MIN_BUNDLE_ID_CODE_MARKER HOT_UPDATER_BUILD_MIN_BUNDLE_ID;",
    );
    expect(source).toContain(
      "substringFromIndex:sizeof(HOT_UPDATER_MIN_BUNDLE_ID_CODE_MARKER) - 1",
    );
  });

  it("is joined to MIN_BUNDLE_ID in one literal in a Swift Package Manager build", () => {
    // What it generates is checked in react-native's minBundleIdScript.spec.ts.
    expect(read("ios/scripts/generate-min-bundle-id.zsh")).toContain(
      `marker="${MIN_BUNDLE_ID_CODE_MARKER}"`,
    );
  });
});
