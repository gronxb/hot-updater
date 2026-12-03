import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createInstallReporting,
  type HotUpdaterInstallReport,
} from "./installReporting";

const report: HotUpdaterInstallReport = {
  bundleId: "artifact",
  releaseId: "release",
  durationMs: 200,
  downloadedBytes: 36,
  patchFallback: true,
  outcome: "staged",
  transfers: [
    {
      path: "entry.bundle",
      method: "bsdiff",
      outcome: "failed",
      downloadedBytes: 4,
      totalBytes: 4,
    },
    {
      path: "entry.bundle",
      method: "file",
      outcome: "applied",
      downloadedBytes: 32,
      totalBytes: 32,
    },
  ],
};

describe("native install reporting", () => {
  afterEach(() => vi.useRealTimers());

  it("subscribes once per runtime, replays current progress to a late subscriber, and stops after the last unsubscribe", () => {
    vi.useFakeTimers();
    const snapshot = {
      bundleId: "artifact",
      releaseId: "release",
      phase: "downloading",
      downloadedBytes: 4,
      totalBytes: null,
      transfers: [
        {
          path: "entry.bundle",
          method: "bsdiff",
          outcome: "downloading",
          downloadedBytes: 4,
          totalBytes: null,
        },
      ],
    };
    const native = {
      getInstallProgress: vi.fn<() => string | null>(() =>
        JSON.stringify(snapshot),
      ),
    };
    const api = createInstallReporting(() => native);
    const first = vi.fn();
    const late = vi.fn();
    const off = api.subscribe(first);
    vi.advanceTimersByTime(500);
    expect(first.mock.calls).toEqual([[snapshot]]);
    const offLate = api.subscribe(late);
    vi.advanceTimersByTime(250);
    expect(late.mock.calls).toEqual([[snapshot]]);
    expect(first).toHaveBeenCalledTimes(1);
    expect(native.getInstallProgress).toHaveBeenCalledTimes(3);
    off();
    native.getInstallProgress.mockReturnValue(null);
    vi.advanceTimersByTime(250);
    const staging = { ...snapshot, phase: "staging" };
    native.getInstallProgress.mockReturnValue(JSON.stringify(staging));
    vi.advanceTimersByTime(250);
    expect(late.mock.calls).toEqual([[snapshot], [staging]]);
    expect(first).toHaveBeenCalledTimes(1);
    offLate();
    vi.advanceTimersByTime(1000);
    expect(native.getInstallProgress).toHaveBeenCalledTimes(5);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reads the native report after reload, including a failed patch followed by a successful full download", async () => {
    const native = { getLastInstallReport: () => JSON.stringify(report) };
    for (let launch = 0; launch < 2; launch++) {
      await expect(
        createInstallReporting(() => native).getLastInstallReport(),
      ).resolves.toEqual(report);
    }
    const failed = {
      ...report,
      outcome: "failed",
      error: { phase: "verifying", code: "FUTURE_ERROR" },
    };
    await expect(
      createInstallReporting(() => ({
        getLastInstallReport: () => JSON.stringify(failed),
      })).getLastInstallReport(),
    ).resolves.toEqual(failed);
  });

  it("returns null for missing, malformed and incomplete reports on older or interrupted storage", async () => {
    for (const raw of [
      null,
      "invalid",
      "{}",
      JSON.stringify({ ...report, transfers: [null] }),
      JSON.stringify({ ...report, outcome: "failed" }),
    ]) {
      await expect(
        createInstallReporting(() => ({
          getLastInstallReport: () => raw,
        })).getLastInstallReport(),
      ).resolves.toBeNull();
    }
  });
});
