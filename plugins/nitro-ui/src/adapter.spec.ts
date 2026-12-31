import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

const { execFile, rm } = vi.hoisted(() => ({
  execFile: vi.fn(),
  rm: vi.fn(async () => undefined),
}));

vi.mock("node:child_process", () => ({ execFile }));
vi.mock("node:fs/promises", () => ({ rm }));
vi.mock("./fingerprint", () => ({
  nitroUIFingerprint: vi.fn(),
  resolveNitroSwiftPackages: vi.fn(),
}));

import { nitroUI } from "./adapter";

const cwd = "/app";
const frameworkId = "a".repeat(64);

type Answer = { stdout: string; stderr?: string } | { error: Error };

const answer = (result: Answer) => {
  execFile.mockImplementation(
    (
      _file: string,
      _args: readonly string[],
      _options: unknown,
      callback: (error: Error | null, result?: unknown) => void,
    ) => {
      if ("error" in result) callback(result.error);
      else
        callback(null, { stdout: result.stdout, stderr: result.stderr ?? "" });
    },
  );
};

const commands = () =>
  execFile.mock.calls.map(([file, args]) => [file, ...(args as string[])]);

describe("nitroUI build", () => {
  beforeEach(() => {
    execFile.mockReset();
    rm.mockClear();
  });

  it.each([
    ["ios", "index.ios.bundle"],
    ["android", "index.android.bundle"],
  ] as const)(
    "bundles %s app bytecode and returns the namespaced framework compatibility key",
    async (platform, entry) => {
      const stdout = `Bundler log\n${JSON.stringify({ frameworkId })}\n`;
      answer({ stdout });

      const result = await nitroUI()({ cwd }).build({ platform });

      const buildPath = path.resolve(
        cwd,
        ".hot-updater/nitro-ui",
        platform,
        result.bundleId,
      );
      const bytecode = path.join(buildPath, entry);
      expect(result).toEqual({
        buildPath,
        bundleId: expect.any(String),
        stdout,
        nativeCompatibilityKey: `nitro-ui.static-framework.v1:${frameworkId}`,
      });
      const [bundle] = commands();
      expect(bundle?.[0]).toBe("bun");
      expect(bundle?.[1]).toMatch(/scripts\/bundle-ota\.mjs$/);
      expect(bundle?.slice(2)).toEqual([
        platform,
        bytecode,
        path.join(buildPath, "assets"),
      ]);
      expect(rm).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["no output", ""],
    ["non-JSON output", "not json\n"],
    [
      "an id outside the native target form",
      `${JSON.stringify({ frameworkId: "a b" })}\n`,
    ],
  ])(
    "fails the deploy, naming Nitro UI 0.8.0 and ota.enabled, when the bundler returns %s",
    async (_, stdout) => {
      answer({ stdout });

      await expect(
        nitroUI()({ cwd }).build({ platform: "ios" }),
      ).rejects.toThrow(/returned no static framework ID.*Nitro UI 0\.8\.0/s);
      expect(rm).toHaveBeenCalledWith(
        expect.stringContaining(path.join(".hot-updater/nitro-ui", "ios")),
        { recursive: true, force: true },
      );
    },
  );

  it("passes --sourcemap when sourcemap is enabled and excludes .map files from the device archive", async () => {
    const stdout = `${JSON.stringify({ frameworkId })}\n`;
    answer({ stdout });

    const adapter = nitroUI({ sourcemap: true })({ cwd });
    const result = await adapter.build({ platform: "ios" });
    const [bundle] = commands();
    expect(bundle?.slice(2)).toEqual([
      "ios",
      path.join(result.buildPath, "index.ios.bundle"),
      path.join(result.buildPath, "assets"),
      "--sourcemap",
    ]);
    expect(
      adapter.archiveFiles?.([
        "index.ios.bundle",
        "index.ios.bundle.map",
        "assets/logo@2x.png",
      ]),
    ).toEqual([
      { source: "index.ios.bundle", name: "index.ios.bundle" },
      { source: "assets/logo@2x.png", name: "assets/logo@2x.png" },
    ]);
  });

  it("passes --embedded-manifest for string or platform-scoped config", async () => {
    const stdout = `${JSON.stringify({ frameworkId })}\n`;
    answer({ stdout });

    const single = await nitroUI({
      embeddedManifest: "artifacts/embedded-manifest.json",
    })({ cwd }).build({ platform: "ios" });
    expect(commands()[0]?.slice(2)).toEqual([
      "ios",
      path.join(single.buildPath, "index.ios.bundle"),
      path.join(single.buildPath, "assets"),
      "--embedded-manifest",
      "artifacts/embedded-manifest.json",
    ]);

    execFile.mockReset();
    answer({ stdout });
    const perPlatform = await nitroUI({
      embeddedManifest: {
        ios: "artifacts/ios-manifest.json",
        android: "artifacts/android-manifest.json",
      },
    })({ cwd }).build({ platform: "android" });
    expect(commands()[0]?.slice(2)).toEqual([
      "android",
      path.join(perPlatform.buildPath, "index.android.bundle"),
      path.join(perPlatform.buildPath, "assets"),
      "--embedded-manifest",
      "artifacts/android-manifest.json",
    ]);
  });

  it("forwards bundler stderr warnings on a successful deploy", async () => {
    const stdout = `${JSON.stringify({ frameworkId })}\n`;
    const warning = "[hot-updater/nitro-ui] Bundle references 1 SVG asset(s)\n";
    answer({ stdout, stderr: warning });
    const writeSpy = vi
      .spyOn(process.stderr, "write")
      .mockImplementation(() => true);
    try {
      await nitroUI()({ cwd }).build({ platform: "ios" });
      expect(writeSpy).toHaveBeenCalledWith(warning);
    } finally {
      writeSpy.mockRestore();
    }
  });

  it("removes the build directory and includes stderr details when bundling fails", async () => {
    const error = Object.assign(new Error("compile error"), {
      stderr:
        "Error: OTA updates cannot add or modify SVG assets (hero). SVGs are compiled at native build time; ship a new native binary.\n",
    });
    answer({ error });

    await expect(nitroUI()({ cwd }).build({ platform: "ios" })).rejects.toThrow(
      /couldn't build the OTA bundle.*OTA updates cannot add or modify SVG assets \(hero\)/s,
    );
    expect(commands()).toHaveLength(1);
    expect(rm).toHaveBeenCalledWith(
      expect.stringContaining(path.join(".hot-updater/nitro-ui", "ios")),
      { recursive: true, force: true },
    );
  });
});
