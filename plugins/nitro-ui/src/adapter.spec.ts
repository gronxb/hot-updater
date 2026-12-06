import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

const { execFile, mkdtemp, rm } = vi.hoisted(() => ({
  execFile: vi.fn(),
  mkdtemp: vi.fn(async () => "/tmp/native"),
  rm: vi.fn(async () => undefined),
}));

vi.mock("node:child_process", () => ({ execFile }));
vi.mock("node:fs/promises", () => ({ mkdtemp, rm }));
vi.mock("./fingerprint", () => ({
  nitroUIFingerprint: vi.fn(),
  resolveNitroSwiftPackages: vi.fn(),
}));

import { nitroUI } from "./adapter";

const cwd = "/app";
const frameworkId = "a".repeat(64);

type Answer = { stdout: string } | { error: Error };

/** Answers `bun run nitro-ui bundle` and the framework ID script. */
const answer = ({
  bundle,
  frameworkId,
}: {
  bundle: Answer;
  frameworkId?: Answer;
}) => {
  execFile.mockImplementation(
    (
      _file: string,
      args: readonly string[],
      _options: unknown,
      callback: (error: Error | null, result?: unknown) => void,
    ) => {
      const result = args[2] === "bundle" ? bundle : frameworkId;
      if (result === undefined) throw new Error(`unexpected ${args.join(" ")}`);
      if ("error" in result) callback(result.error);
      else callback(null, { stdout: result.stdout, stderr: "" });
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
    [
      "ios",
      "index.ios.bundle",
      ["--asset-catalog", "/tmp/native/Images.xcassets"],
    ],
    [
      "android",
      "index.android.bundle",
      ["--android-assets-dir", "/tmp/native/res"],
    ],
  ] as const)(
    "bundles %s app bytecode and returns the namespaced framework compatibility key",
    async (platform, entry, nativeAssets) => {
      answer({
        bundle: { stdout: "bundled\n" },
        frameworkId: { stdout: `Bundler plugin log\n${frameworkId}\n` },
      });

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
        stdout: "bundled\n",
        nativeCompatibilityKey: `nitro-ui.static-framework.v1:${frameworkId}`,
      });
      const [bundle, readId] = commands();
      expect(bundle).toEqual([
        "bun",
        "run",
        "nitro-ui",
        "bundle",
        "--release",
        "--platform",
        platform,
        "--output",
        bytecode,
        ...nativeAssets,
        "--static-framework-output",
        "/tmp/native/framework.c",
        "--bundle-assets-dir",
        path.join(buildPath, "assets"),
      ]);
      expect(readId?.[0]).toBe("bun");
      expect(readId?.[1]).toMatch(/scripts\/framework-id\.mjs$/);
      expect(readId?.slice(2)).toEqual([platform]);
      expect(rm).toHaveBeenCalledWith("/tmp/native", {
        recursive: true,
        force: true,
      });
    },
  );

  it.each([
    ["no output", ""],
    ["an id outside the native target form", "a b\n"],
  ])(
    "fails the deploy, naming the SDK's patches, when the bundler returns %s",
    async (_, stdout) => {
      answer({ bundle: { stdout: "" }, frameworkId: { stdout } });

      await expect(
        nitroUI()({ cwd }).build({ platform: "ios" }),
      ).rejects.toThrow(/returned no static framework ID.*Nitro UI patches/s);
      expect(rm).toHaveBeenCalledWith(
        expect.stringContaining(path.join(".hot-updater/nitro-ui", "ios")),
        { recursive: true, force: true },
      );
    },
  );

  it("fails the deploy, naming the SDK's patches, when the bundler has no staticFrameworkId", async () => {
    answer({
      bundle: { stdout: "" },
      frameworkId: {
        error: new Error("staticFrameworkId is not a function"),
      },
    });

    await expect(nitroUI()({ cwd }).build({ platform: "ios" })).rejects.toThrow(
      /couldn't compute the static framework ID.*Nitro UI patches/s,
    );
  });

  it("removes the build and native output directories when bundling fails", async () => {
    answer({ bundle: { error: new Error("compile error") } });

    await expect(nitroUI()({ cwd }).build({ platform: "ios" })).rejects.toThrow(
      "compile error",
    );
    expect(commands()).toHaveLength(1);
    expect(rm).toHaveBeenCalledWith(
      expect.stringContaining(path.join(".hot-updater/nitro-ui", "ios")),
      { recursive: true, force: true },
    );
    expect(rm).toHaveBeenCalledWith("/tmp/native", {
      recursive: true,
      force: true,
    });
  });
});
