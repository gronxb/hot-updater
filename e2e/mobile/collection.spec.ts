import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

import { listScenarioNames } from "../shared/scenarios.ts";
import { nitroSmokeTargetName, otaTargetName } from "./context.ts";
import { resolveE2eCli } from "./options.ts";

const repoDir = fileURLToPath(new URL("../..", import.meta.url));

// The installed SDK collects the unified root e2e.config.ts without a device:
// a fixture or test it refuses fails here before touching a simulator/emulator.
describe("mobile suite collection", () => {
  it.each(["ios", "android"] as const)(
    "collects every default scenario for %s on root e2e.config.ts",
    async (platform) => {
      const scenarioNames = listScenarioNames();
      const targetName = otaTargetName(
        "v0.85.0",
        "standalone-kysely",
        platform,
      );
      const { stdout } = await promisify(execFile)(
        process.execPath,
        [resolveE2eCli(), "list", "--target", targetName, "--reporter", "json"],
        {
          cwd: repoDir,
          encoding: "utf8",
          timeout: 60_000,
        },
      );
      const { pairs } = JSON.parse(stdout) as {
        pairs: { title: string; target: string; disposition: string }[];
      };
      const titles = pairs.map((pair) => pair.title);
      for (const name of scenarioNames) {
        expect(titles).toContain(name);
      }
      expect(
        pairs.every(
          (pair) => pair.target === targetName && pair.disposition === "run",
        ),
      ).toBe(true);
    },
    60_000,
  );

  it("collects OTA scenarios across named targets and Nitro UI smoke targets", async () => {
    const targets = [
      "v0.85.0-standalone-kysely-ios",
      "nitro-ui-cloudflare-android",
    ];
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [
        resolveE2eCli(),
        "list",
        "--target",
        targets.join(","),
        "--grep",
        "release-ota-recovery",
      ],
      { cwd: repoDir, encoding: "utf8" },
    );
    for (const target of targets)
      expect(stdout).toContain(`release-ota-recovery [${target}]`);

    const smokeTarget = nitroSmokeTargetName("ios");
    const { stdout: smokeOut } = await promisify(execFile)(
      process.execPath,
      [
        resolveE2eCli(),
        "list",
        "--target",
        smokeTarget,
        "--grep",
        "^nitro-ui-next-launch$",
      ],
      { cwd: repoDir, encoding: "utf8" },
    );
    expect(smokeOut).toContain(`nitro-ui-next-launch [${smokeTarget}]`);
  });
});
