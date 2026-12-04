import { describe, expect, it, vi } from "vitest";

import { runE2e } from "./run.ts";

describe("shared contributor and bot entry", () => {
  it("forwards prepared bot arguments and environment without local preparation", async () => {
    const mobile = vi.fn().mockResolvedValue(17);
    const local = vi.fn();
    const env = {
      HOT_UPDATER_E2E_SCENARIOS: "release-ota-recovery",
      BOT_OWNED: "yes",
    };
    const args = [
      "--platform",
      "android",
      "--prepared",
      "--device",
      "emulator-5554",
      "--run-id",
      "bot-job",
    ];
    await expect(runE2e(args, env, { mobile, local })).resolves.toBe(17);
    expect(mobile).toHaveBeenCalledWith(
      args.filter((arg) => arg !== "--prepared"),
      env,
    );
    expect(local).not.toHaveBeenCalled();
  });

  it("runs the explicitly selected Nitro UI cold-launch smoke", async () => {
    const nitro = vi.fn().mockResolvedValue(0);
    const mobile = vi.fn();
    const env = {
      HOT_UPDATER_E2E_ENV_TARGET_RELATIVE_DIR: "examples/nitro-ui",
    };
    await expect(
      runE2e(
        [
          "--prepared",
          "--platform",
          "android",
          "--device",
          "emulator-5556",
          "--scenario",
          "nitro-ui-next-launch",
        ],
        env,
        { nitro, mobile, local: vi.fn() },
      ),
    ).resolves.toBe(0);
    expect(nitro).toHaveBeenCalledWith(
      expect.objectContaining({
        scenarios: ["nitro-ui-next-launch"],
        values: expect.objectContaining({
          device: "emulator-5556",
        }),
      }),
      true,
      env,
    );
    expect(mobile).not.toHaveBeenCalled();
    const local = vi.fn().mockResolvedValue(0);
    await expect(
      runE2e(
        [
          "--target",
          "nitro-ui",
          "--platform",
          "ios",
          "--scenario",
          "release-ota-recovery",
        ],
        {},
        { mobile, nitro, local },
      ),
    ).resolves.toBe(0);
    expect(local).toHaveBeenCalledOnce();
  });

  it("routes a real provider's Nitro UI target to the shared scenario suite", async () => {
    const nitroProvider = vi.fn().mockResolvedValue(0);
    const env = { HOT_UPDATER_E2E_SCENARIOS: "catalog-only-no-update" };
    const args = [
      "--prepared",
      "--platform",
      "android",
      "--device",
      "emulator-5556",
      "--target",
      "nitro-ui",
      "--profile",
      "standalone-kysely",
    ];
    const mobile = vi.fn();
    await expect(
      runE2e(args, env, { mobile, nitroProvider, local: vi.fn() }),
    ).resolves.toBe(0);
    expect(nitroProvider).toHaveBeenCalledWith(args.slice(1), env, mobile);
    const local = vi.fn().mockResolvedValue(7);
    await expect(
      runE2e(args.slice(1), env, { mobile, nitroProvider, local }),
    ).resolves.toBe(7);
    expect(local).toHaveBeenCalledOnce();
  });

  it("selects the same greenfield suite for every infrastructure and either app", async () => {
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await runE2e(["--list", "--target", "v0.85.0"], {});
      const greenfield = output.mock.calls[0]![0];
      expect(greenfield.split("\n")).toContain("release-ota-recovery");
      expect(greenfield.split("\n")).not.toContain("nitro-ui-next-launch");
      // Nitro UI's updates name the static framework they run on.
      const expectedByTarget = {
        "v0.85.0": greenfield,
        "nitro-ui": [
          greenfield,
          "other-native-target-release-skipped",
        ].join("\n"),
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
        // A user may give an infrastructure profile the same name as an app.
        "nitro-ui",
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

  it("validates a typo in a scenario before any local service starts", async () => {
    const mobile = vi.fn();
    const local = vi.fn();
    await expect(
      runE2e(
        ["--platform", "ios", "--scenario", "does-not-exist"],
        {},
        { mobile, local },
      ),
    ).rejects.toThrow("Unknown scenario");
    expect(local).not.toHaveBeenCalled();
    expect(mobile).not.toHaveBeenCalled();
  });

  it("prints a local plan without selecting or booting any device", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const mobile = vi.fn();
    const local = vi.fn();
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
          { mobile, local },
        ),
      ).resolves.toBe(0);
      expect(JSON.parse(log.mock.calls[0]![0] as string)).toMatchObject({
        platform: "android",
        profile: "standalone-kysely",
        scenarios: ["release-ota-recovery"],
      });
      expect(local).not.toHaveBeenCalled();
      expect(mobile).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

  it("rejects cloud profiles in local mode instead of touching caller resources", async () => {
    const mobile = vi.fn();
    const local = vi.fn();
    await expect(
      runE2e(
        ["--platform", "android", "--profile", "aws"],
        {},
        { mobile, local },
      ),
    ).rejects.toThrow("Use --prepared");
    expect(local).not.toHaveBeenCalled();
  });

  it("delegates a valid local selection once with the explicit device", async () => {
    const mobile = vi.fn();
    const local = vi.fn().mockResolvedValue(0);
    const args = [
      "--platform",
      "android",
      "--device",
      "emulator-5554",
      "--scenario",
      "release-ota-recovery",
    ];
    await expect(runE2e(args, {}, { mobile, local })).resolves.toBe(0);
    expect(local).toHaveBeenCalledWith(
      args,
      expect.any(String),
      "android",
      "emulator-5554",
      {},
    );
    expect(mobile).not.toHaveBeenCalled();
  });
});
