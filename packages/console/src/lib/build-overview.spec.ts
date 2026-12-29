import type { NativeBuildRow } from "@hot-updater/plugin-core";
import { describe, expect, it } from "vitest";

import {
  buildActivity,
  overviewBuild,
  type OverviewBuild,
} from "./build-overview";
import { channelIdOf } from "./native-builds";

const nowMs = Date.parse("2026-03-10T12:00Z");
const row: OverviewBuild = {
  id: "a",
  platform: "ios",
  artifact: "IPA",
  channel: "beta",
  version: "1.0.0 (1)",
  byteSize: 100,
  createdAtMs: Date.parse("2026-03-04T00:00Z"),
  submittedTo: "testflight",
  submittedAtMs: nowMs,
  fingerprintHash: null,
  buildKey: null,
};

describe("buildActivity", () => {
  it("counts a late submission on its own day, with zeroes for quiet days", () => {
    const result = buildActivity(
      [row, { ...row, id: "b", createdAtMs: row.createdAtMs - 1 }],
      { period: "7d", platform: "all", nowMs },
    );
    expect(result.daily.map((day) => day.builds)).toEqual([
      1, 0, 0, 0, 0, 0, 0,
    ]);
    expect(result.daily.map((day) => day.submissions)).toEqual([
      0, 0, 0, 0, 0, 0, 2,
    ]);
    expect(result.daily[0]?.startMs).toBe(row.createdAtMs);
    expect(result.builds.map(({ id }) => id)).toEqual(["a"]);
    expect(result.submissions).toHaveLength(2);
  });

  it("leaves out a submission with no recorded time, a future event and the other platform", () => {
    const result = buildActivity(
      [
        { ...row, submittedAtMs: null },
        { ...row, platform: "android" },
        { ...row, createdAtMs: nowMs + 1, submittedAtMs: nowMs + 1 },
      ],
      { period: "14d", platform: "ios", nowMs },
    );
    expect(result.builds).toHaveLength(1);
    expect(result.submissions).toEqual([]);
  });

  it("lists the newest first", () => {
    const result = buildActivity(
      [row, { ...row, id: "newer", createdAtMs: nowMs }],
      { period: "30d", platform: "all", nowMs },
    );
    expect(result.builds.map(({ id }) => id)).toEqual(["newer", "a"]);
  });
});

describe("overviewBuild", () => {
  it("dates a build by its ID and sends neither its storage URI nor its commit", () => {
    const build = overviewBuild({
      id: "019cb633-7800-7000-8000-000000000001",
      platform: "android",
      artifact_kind: "aab",
      artifact_storage_uri: "storage://my-app/app.aab",
      git_commit_hash: "abc1234",
      channel_id: channelIdOf("production"),
      app_version: "1.2.0",
      build_number: null,
      submitted_version: null,
      byte_size: 100,
      submitted_to: null,
      submitted_at_ms: null,
      fingerprint_hash: null,
      build_key: null,
      created_at_ms: 0,
    } as NativeBuildRow);
    expect(build).toEqual({
      id: "019cb633-7800-7000-8000-000000000001",
      platform: "android",
      artifact: "AAB",
      channel: "production",
      version: "1.2.0",
      byteSize: 100,
      createdAtMs: 0x019cb6337800,
      submittedTo: null,
      submittedAtMs: null,
      fingerprintHash: null,
      buildKey: null,
    });
  });
});
