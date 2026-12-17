import { readFileSync } from "node:fs";

import { expect, it } from "vitest";

import { runnerCatalog } from "./catalog.ts";
import { resolveSuiteScenarioNames } from "./scenarios.ts";

it("publishes the current target matrix, build paths and ordered runner suites", () => {
  const catalog = runnerCatalog();
  expect(
    JSON.parse(
      readFileSync(new URL("./catalog.json", import.meta.url), "utf8"),
    ),
    "Run pnpm e2e:catalog --write",
  ).toEqual(JSON.parse(JSON.stringify(catalog)));
  for (const target of catalog.targets) {
    expect(catalog.suites[target.suite]).toEqual(
      resolveSuiteScenarioNames(target.suite),
    );
    expect(target.build.artifacts).toHaveLength(target.brownfield ? 2 : 4);
  }
});
