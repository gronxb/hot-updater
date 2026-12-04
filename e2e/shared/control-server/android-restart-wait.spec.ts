import { describe, expect, it } from "vitest";

import { nitroUiFixture, reactNativeFixture } from "../target-fixtures.ts";
import {
  advanceAndroidRestartWait,
  hasNativeRestartEvidenceAfterMarker,
  isAndroidRecoveryProcessReady,
} from "./android-restart-wait.ts";

const nitroUi = nitroUiFixture.android.restartEvidence;
const reactNative = reactNativeFixture.android.restartEvidence;

describe("Android automatic restart wait", () => {
  it.each([
    {},
    { processId: "" },
    { focusedPackage: "launcher" },
    { hasNativeRestartEvidence: false },
  ])("requires a live foreground app after native restart: %j", (overrides) => {
    expect(
      isAndroidRecoveryProcessReady({
        appId: "app.example",
        focusedPackage: "app.example",
        hasNativeRestartEvidence: true,
        processId: "1234",
        ...overrides,
      }),
    ).toBe(Object.keys(overrides).length === 0);
  });

  it("distinguishes a Nitro UI fallback from an ordinary reload of the current launch", () => {
    const recovered = "Started fallback Nitro UI runtime after failed bundle";
    const reloaded = "Reloaded Nitro UI release runtime";
    const logs = `${reloaded}\ncurrent-launch-marker\n${recovered}`;
    expect(
      hasNativeRestartEvidenceAfterMarker(
        logs,
        "current-launch-marker",
        nitroUi.recovered,
      ),
    ).toBe(true);
    expect(
      hasNativeRestartEvidenceAfterMarker(
        logs,
        "current-launch-marker",
        nitroUi.reloaded,
      ),
    ).toBe(false);
    expect(
      hasNativeRestartEvidenceAfterMarker(
        logs,
        "current-launch-marker",
        reactNative.reloaded,
      ),
    ).toBe(false);
  });

  it("accepts a native watchdog restart only after the current launch marker", () => {
    const message = "Recovery watchdog detected crash marker, relaunching app";
    expect(
      hasNativeRestartEvidenceAfterMarker(
        `${message}\ncurrent-launch-marker`,
        "current-launch-marker",
        reactNative.recovered,
      ),
    ).toBe(false);
    expect(
      hasNativeRestartEvidenceAfterMarker(
        `current-launch-marker\n${message}`,
        "current-launch-marker",
        reactNative.recovered,
      ),
    ).toBe(true);
  });

  it("rejects stale restart logs from an earlier launch", () => {
    const logs = [
      "I/HotUpdaterImpl: Started restart trampoline to apply update bundle",
      "I/HotUpdaterE2E: current-launch-marker",
    ].join("\n");

    expect(
      hasNativeRestartEvidenceAfterMarker(
        logs,
        "current-launch-marker",
        reactNative.reloaded,
      ),
    ).toBe(false);
  });

  it("completes only after current native evidence, target staging, and a stable live foreground process", () => {
    const currentLogs = [
      "I/HotUpdaterE2E: current-launch-marker",
      "I/HotUpdaterImpl: Started restart trampoline to apply update bundle",
    ].join("\n");
    let state = { clearedObservations: 0 };

    state = advanceAndroidRestartWait(state, {
      hasNativeRestartEvidence: true,
      hasTargetStaging: true,
      processReady: true,
    });
    expect(state).toEqual({ clearedObservations: 1 });

    state = advanceAndroidRestartWait(state, {
      hasNativeRestartEvidence: true,
      hasTargetStaging: true,
      processReady: false,
    });
    expect(state).toEqual({ clearedObservations: 0 });

    for (let observation = 1; observation <= 3; observation += 1) {
      state = advanceAndroidRestartWait(state, {
        hasNativeRestartEvidence: hasNativeRestartEvidenceAfterMarker(
          currentLogs,
          "current-launch-marker",
          reactNative.reloaded,
        ),
        hasTargetStaging: true,
        processReady: true,
      });
      expect(state.clearedObservations).toBe(observation);
    }
  });

  it("does not count the process before target staging exists", () => {
    const state = advanceAndroidRestartWait(
      { clearedObservations: 2 },
      {
        hasNativeRestartEvidence: true,
        hasTargetStaging: false,
        processReady: true,
      },
    );

    expect(state).toEqual({ clearedObservations: 0 });
  });
});
