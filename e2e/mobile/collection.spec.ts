import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

import { listScenarioNames } from "../shared/scenarios.ts";
import { otaTargetName, type MobileContext } from "./context.ts";
import { resolveE2eCli } from "./run.ts";

const repoDir = fileURLToPath(new URL("../..", import.meta.url));

// The installed SDK collects the suite without a device: a fixture or test it
// refuses fails here, not as every scenario not run on a leased device.
describe("mobile suite collection", () => {
  it.each(["ios", "android"] as const)(
    "collects every default scenario for %s",
    async (platform) => {
      const dir = await mkdtemp(path.join(os.tmpdir(), "hot-updater-list-"));
      try {
        const scenarioNames = listScenarioNames();
        const targetName = otaTargetName("v0.85.0", "local", platform);
        const context: MobileContext = {
          platform,
          sdkTargetName: targetName,
          target: "v0.85.0",
          track: "greenfield",
          deviceId: platform === "ios" ? "UDID" : "emulator-5554",
          session: "collection",
          runId: "collection",
          headSha: "0".repeat(40),
          profile: "local",
          resultsDir: path.join(dir, "results"),
          appPath: path.join(dir, "missing-app"),
          appId: "com.hotupdaterexample",
          scenarioNames: [...scenarioNames],
          controlBaseUrl: "http://127.0.0.1:1",
          testTimeoutMs: 60_000,
          cleanupTimeoutMs: 120_000,
        };
        const contextPath = path.join(dir, "context.json");
        await writeFile(contextPath, JSON.stringify(context));
        const { stdout } = await promisify(execFile)(
          process.execPath,
          [
            resolveE2eCli(),
            "list",
            "--config",
            "e2e.mobile.config.ts",
            "--target",
            targetName,
            "--reporter",
            "json",
          ],
          {
            cwd: repoDir,
            encoding: "utf8",
            env: {
              ...process.env,
              HOT_UPDATER_E2E_MOBILE_CONTEXT: contextPath,
            },
            timeout: 60_000,
          },
        );
        const { pairs } = JSON.parse(stdout) as {
          pairs: { title: string; target: string; disposition: string }[];
        };
        expect(pairs.map((pair) => pair.title)).toEqual(scenarioNames);
        expect(
          pairs.every(
            (pair) => pair.target === targetName && pair.disposition === "run",
          ),
        ).toBe(true);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    60_000,
  );

  it("collects the same OTA scenario for two named app and profile combinations", async () => {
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
  });
});
