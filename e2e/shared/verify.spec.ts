import { expect, it } from "vitest";

import { assertReport, parseVerify, planVerify } from "./verify.ts";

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
