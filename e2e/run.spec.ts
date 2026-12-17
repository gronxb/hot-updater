import { describe, expect, it, vi } from "vitest";

import { runE2e } from "./run.ts";

describe("unified pnpm e2e entrypoint", () => {
  it("routes local standalone-kysely runs directly to root e2e.config.ts", async () => {
    const runSdk = vi.fn().mockResolvedValue(0);
    await expect(
      runE2e(
        [
          "--platform",
          "ios",
          "--scenario",
          "release-ota-recovery",
          "--device",
          "12345678-1234-1234-1234-1234567890AB",
        ],
        {},
        runSdk,
      ),
    ).resolves.toBe(0);
    expect(runSdk).toHaveBeenCalledWith(
      expect.arrayContaining([
        "run",
        "--target",
        "v0.85.0-standalone-kysely-ios",
        "--grep",
        "^(release-ota-recovery)$",
      ]),
      expect.objectContaining({
        E2E_IOS_DEVICE: "12345678-1234-1234-1234-1234567890AB",
        HOT_UPDATER_E2E_SCENARIOS: "release-ota-recovery",
      }),
    );
  });

  it("forwards prepared profile runs with HOT_UPDATER_E2E_PROFILE without local preparation", async () => {
    const runSdk = vi.fn().mockResolvedValue(17);
    const env = {
      HOT_UPDATER_E2E_SCENARIOS: "release-ota-recovery",
      HOT_UPDATER_E2E_PROFILE: "aws",
    };
    const args = [
      "--platform",
      "android",
      "--prepared",
      "--device",
      "emulator-5554",
      "--run-id",
      "ci-job",
    ];
    await expect(runE2e(args, env, runSdk)).resolves.toBe(17);
    expect(runSdk).toHaveBeenCalledWith(
      expect.arrayContaining([
        "run",
        "--target",
        "v0.85.0-aws-android",
        "--grep",
        "^(release-ota-recovery)$",
      ]),
      expect.objectContaining({
        E2E_ANDROID_DEVICE: "emulator-5554",
        HOT_UPDATER_E2E_PROFILE: "aws",
      }),
    );
  });

  it("routes Nitro UI cold-launch smoke to nitro-ui-smoke targets", async () => {
    const runSdk = vi.fn().mockResolvedValue(0);
    await expect(
      runE2e(
        [
          "--target",
          "nitro-ui",
          "--platform",
          "android",
          "--device",
          "emulator-5556",
          "--scenario",
          "nitro-ui-next-launch",
        ],
        {},
        runSdk,
      ),
    ).resolves.toBe(0);
    expect(runSdk).toHaveBeenCalledWith(
      expect.arrayContaining([
        "run",
        "--target",
        "nitro-ui-smoke-android",
        "--grep",
        "^(nitro-ui-next-launch)$",
      ]),
      expect.objectContaining({
        E2E_ANDROID_DEVICE: "emulator-5556",
        HOT_UPDATER_E2E_SCENARIOS: "nitro-ui-next-launch",
      }),
    );
  });

  it("selects the same greenfield suite for every infrastructure and either app", async () => {
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await runE2e(["--list", "--target", "v0.85.0"], {});
      const greenfield = output.mock.calls[0]![0];
      expect(greenfield.split("\n")).toContain("release-ota-recovery");
      expect(greenfield.split("\n")).not.toContain("nitro-ui-next-launch");
      const expectedByTarget = {
        "v0.85.0": greenfield,
        "nitro-ui": [greenfield, "other-native-target-release-skipped"].join(
          "\n",
        ),
      };
      for (const profile of [
        "standalone-kysely",
        "standalone-drizzle",
        "standalone-prisma",
        "standalone-mongodb",
        "standalone-dynamodb",
        "aws",
        "azure",
        "cloudflare",
        "firebase",
        "supabase",
        "vercel",
      ]) {
        for (const [target, expected] of Object.entries(expectedByTarget)) {
          await runE2e(
            ["--list", "--profile", profile, "--target", target],
            {},
          );
          expect(output.mock.calls.at(-1)?.[0]).toBe(expected);
        }
      }
    } finally {
      output.mockRestore();
    }
  });

  it("validates a typo in a scenario before invoking e2e", async () => {
    const runSdk = vi.fn();
    await expect(
      runE2e(["--platform", "ios", "--scenario", "does-not-exist"], {}, runSdk),
    ).rejects.toThrow("Unknown scenario");
    expect(runSdk).not.toHaveBeenCalled();
  });

  it("prints a local plan without invoking e2e on --dry-run", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const runSdk = vi.fn();
    try {
      await expect(
        runE2e(
          [
            "--platform",
            "android",
            "--scenario",
            "release-ota-recovery",
            "--dry-run",
          ],
          {},
          runSdk,
        ),
      ).resolves.toBe(0);
      expect(JSON.parse(log.mock.calls[0]![0] as string)).toMatchObject({
        platform: "android",
        profile: "standalone-kysely",
        sdkTarget: "v0.85.0-standalone-kysely-android",
        scenarios: ["release-ota-recovery"],
      });
      expect(runSdk).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

  it("rejects cloud profiles in local mode without --prepared", async () => {
    const runSdk = vi.fn();
    await expect(
      runE2e(["--platform", "android", "--profile", "aws"], {}, runSdk),
    ).rejects.toThrow("standalone-kysely");
    expect(runSdk).not.toHaveBeenCalled();
  });
});
