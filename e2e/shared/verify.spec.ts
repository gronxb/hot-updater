import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { expect, it, vi } from "vitest";

import { acquireSimlock, requireLocalLease } from "../mobile/simlock.ts";
import {
  assertReport,
  dispatchArgs,
  parseVerify,
  planVerify,
} from "./verify.ts";

it("expands the same matrix and rejects partial scenario coverage before launch", () => {
  const all = planVerify(
    parseVerify(["-target", "all", "-profile", "aws,standalone-kysely"]),
  );
  expect(all).toHaveLength(20);
  expect(
    all
      .filter((c) => c.target.startsWith("nitro-ui-"))
      .every((c) =>
        c.scenarios.includes("other-native-target-release-skipped"),
      ),
  ).toBe(true);
  expect(() =>
    planVerify(
      parseVerify([
        "-target",
        "all",
        "-scenario",
        "other-native-target-release-skipped",
      ]),
    ),
  ).toThrow("Unknown provider scenario");
  expect(() =>
    planVerify(parseVerify(["-scenario", "a", "-scenario", "a"])),
  ).toThrow("distinct");
  expect(() =>
    planVerify(
      parseVerify([
        "-target",
        "nitro-ui",
        "-env-target",
        "examples/v0.85.0/.env.hotupdater",
      ]),
    ),
  ).toThrow("Environment");
  expect(
    planVerify(parseVerify(["-track", "brownfield", "-platform", "ios"]))[0]
      ?.target,
  ).toBe("brownfield-host-standalone-kysely-ios");
});

it("requires the lease on the native controller host", () => {
  expect(() =>
    requireLocalLease({ leases: [{ id: "other" }] }, "requested"),
  ).toThrow("different worker");
  requireLocalLease({ leases: [{ id: "requested" }] }, "requested");
});

it("checks the pinned head, completed cleanup and every requested result", () => {
  const cell = planVerify(
    parseVerify(["-scenario", "release-ota-recovery"]),
  )[0]!;
  const row = {
    targetId: cell.target,
    selected: true,
    status: "passed",
    titlePath: cell.scenarios,
    attempts: [{ cleanup: "complete" }],
  };
  const run = {
    status: "passed",
    vcs: { commit: "abc" },
    targets: [{ id: "unused" }, { id: cell.target }],
    usage: { modelTokens: 0 },
    results: [{ status: "skipped", selected: false, attempts: [] }, row],
  };
  assertReport({ run }, cell, "abc");
  expect(() => assertReport({ run }, cell, "stale")).toThrow();
  for (const results of [
    [],
    [row, row],
    [{ ...row, targetId: "another" }],
    [{ ...row, selected: false }],
    [{ ...row, status: "skipped" }],
    [{ ...row, attempts: [{ cleanup: "failed" }] }],
  ])
    expect(() =>
      assertReport({ run: { ...run, results } }, cell, "abc"),
    ).toThrow();
});

it("dispatches the exact PR SHA and watches only the returned run without the Bot API", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "verify-actions-"));
  const sha = "a".repeat(40);
  try {
    writeFileSync(
      path.join(dir, "gh"),
      `#!/bin/sh
case "$1 $2" in
 "pr view") echo '{"number":42,"headRefOid":"${sha}","url":"https://github.com/gronxb/hot-updater/pull/42","isCrossRepository":false,"state":"OPEN"}';;
 "api --method") cat > "$INPUT"; echo '{"workflow_run_id":123,"html_url":"https://example.test/run"}';;
 "run watch") test "$3" = 123 && test "$6" = --exit-status;;
 "api repos/gronxb/hot-updater/pulls/42") echo '{"head":{"sha":"${sha}"}}';;
 *) exit 1;;
esac
`,
      { mode: 0o700 },
    );
    const input = path.join(dir, "input");
    const selection = ["-platform", "ios", "-target", "nitro-ui"];
    execFileSync(
      "./scripts/hot-updater-agent",
      ["verify", "-pr", "42", ...selection],
      {
        env: {
          ...process.env,
          PATH: dir + ":" + process.env.PATH,
          INPUT: input,
        },
      },
    );
    expect(JSON.parse(readFileSync(input, "utf8"))).toEqual(
      dispatchArgs(selection, 42, sha),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("routes status, wait, reason, log, and cancel to GitHub Actions e2e.yml via gh", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "verify-workflow-cmds-"));
  try {
    writeFileSync(
      path.join(dir, "gh"),
      `#!/bin/sh
echo "$*" >> "$LOG"
case "$1 $2" in
 "run list") echo '[{"databaseId":777,"displayTitle":"E2E","event":"issue_comment","status":"completed","conclusion":"success","headBranch":"main","headSha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:05:00Z","url":"https://github.com/gronxb/hot-updater/actions/runs/777"}]';;
 "run watch") exit 0;;
 "run view") printf "line1\\nline2\\nline3\\n";;
 "run cancel") exit 0;;
 *) exit 1;;
esac
`,
      { mode: 0o700 },
    );
    const log = path.join(dir, "calls");
    const env = {
      ...process.env,
      PATH: dir + ":" + process.env.PATH,
      LOG: log,
    };
    const statusJson = execFileSync(
      "./scripts/hot-updater-agent",
      ["-json", "status", "-limit", "5"],
      { env, encoding: "utf8" },
    );
    expect(JSON.parse(statusJson)).toHaveLength(1);
    execFileSync("./scripts/hot-updater-agent", ["wait", "777"], { env });
    const reasonOut = execFileSync(
      "./scripts/hot-updater-agent",
      ["reason", "777", "-tail", "2"],
      { env, encoding: "utf8" },
    );
    expect(reasonOut.trim().split("\n")).toEqual(["line2", "line3"]);
    execFileSync("./scripts/hot-updater-agent", ["log", "777"], { env });
    execFileSync("./scripts/hot-updater-agent", ["cancel", "777"], { env });
    const calls = readFileSync(log, "utf8").trim().split("\n");
    expect(calls[0]).toContain(
      "run list --repo gronxb/hot-updater --workflow e2e.yml --limit 5",
    );
    expect(calls[1]).toBe(
      "run watch 777 --repo gronxb/hot-updater --exit-status",
    );
    expect(calls[2]).toBe(
      "run view 777 --repo gronxb/hot-updater --log-failed",
    );
    expect(calls[3]).toBe("run view 777 --repo gronxb/hot-updater --log");
    expect(calls[4]).toBe("run cancel 777 --repo gronxb/hot-updater");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("disconnects after a failed lease and reports the original open error", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "verify-cleanup-"));
  try {
    const log = path.join(dir, "calls");
    writeFileSync(
      path.join(dir, "simlock"),
      `#!/bin/sh
echo '{"platforms":[{"platform":"android","defaultRuntime":"36","runtimes":["36"]}]}'
`,
      { mode: 0o700 },
    );
    writeFileSync(
      path.join(dir, "agent-device"),
      `#!/bin/sh
echo "$1" >> "$CALLS"
case "$1" in
open) exit 2;;
close) exit 3;;
esac
`,
      { mode: 0o700 },
    );
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await expect(
        acquireSimlock(
          {
            slot: 0,
            platform: "android",
            env: { PATH: dir, CALLS: log },
            signal: new AbortController().signal,
          },
          "test",
        ),
      ).rejects.toThrow("Simlock open failed (2)");
      expect(readFileSync(log, "utf8").trim().split("\n")).toEqual([
        "connect",
        "open",
        "close",
        "disconnect",
      ]);
      expect(warning).toHaveBeenCalledWith(
        expect.stringContaining("close failed"),
      );
    } finally {
      warning.mockRestore();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
