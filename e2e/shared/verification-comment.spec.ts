import { describe, expect, it } from "vitest";

import { verificationComment } from "./verification-comment.ts";

describe("verificationComment", () => {
  it("renders traffic lights for queued, running, failed, and passed states while preserving sibling rows", () => {
    const cell = {
      example: "v0.85.0",
      profile: "standalone-kysely",
      platform: "ios" as const,
      scenarios: ["release-ota-recovery"],
      provider: "Passed",
      device: "Failed",
    };
    const previous = verificationComment("abc", "", [
      cell,
      { ...cell, platform: "android", device: "Passed" },
      { ...cell, profile: "azure", device: "Passed" },
    ]);
    expect(previous).toContain(
      "### 🔴 HotUpdater E2E failed: 2 passed, 1 failed.",
    );

    const running = verificationComment("abc", previous, [
      { ...cell, device: "Running" },
    ]);
    expect(running).toContain(
      "### 🟡 HotUpdater E2E is running: 2 passed, 1 running.",
    );
    expect(running).toContain(
      "android | standalone-kysely | release-ota-recovery | 🟢 Passed | 🟢 Passed",
    );
    expect(running).toContain(
      "ios | standalone-kysely | release-ota-recovery | 🟢 Passed | 🟡 Running",
    );

    const passed = verificationComment("abc", running, [
      { ...cell, device: "Passed" },
    ]);
    expect(passed).toContain("### 🟢 HotUpdater E2E passed: 3 passed.");
    expect(verificationComment("def", running, [cell])).not.toContain(
      "android",
    );
  });

  it("imports legacy rows without copying arbitrary markdown or mentions", () => {
    const old =
      "<!-- hot-updater-sdk:abc -->\n| demo | ios | aws | 1 | Provider preflight failed | Blocked |\n| other | ios | aws | 1 | Passed | @someone |";
    const next = verificationComment("abc", old, [], {
      runUrl: "https://github.com/gronxb/hot-updater/actions/runs/12345",
    });
    expect(next).toContain("### 🔴 HotUpdater E2E failed: 1 failed.");
    expect(next).toContain("🔴 Provider preflight failed | 🔴 Blocked");
    expect(next).toContain(
      "- Workflow run: https://github.com/gronxb/hot-updater/actions/runs/12345",
    );
    expect(next).not.toContain("@someone");
  });
});
