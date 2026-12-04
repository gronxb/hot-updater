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

/** Answers each `bun run nitro-ui <command>` as `answers` says. */
const answer = (
  answers: Record<string, { stdout: string } | { error: Error }>,
) => {
  execFile.mockImplementation(
    (
      _file: string,
      args: readonly string[],
      _options: unknown,
      callback: (error: Error | null, result?: unknown) => void,
    ) => {
      const result = answers[args[2]!];
      if (result === undefined) throw new Error(`unexpected ${args[2]}`);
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

  it("bundles app bytecode for the framework these sources compile, and returns its ID as the native target", async () => {
    answer({
      "framework-id": {
        stdout: `${JSON.stringify({ platform: "ios", id: frameworkId }, null, 2)}\n`,
      },
      bundle: { stdout: "bundled\n" },
    });

    const result = await nitroUI()({ cwd }).build({ platform: "ios" });

    const buildPath = path.resolve(
      cwd,
      ".hot-updater/nitro-ui",
      "ios",
      result.bundleId,
    );
    expect(result).toEqual({
      buildPath,
      bundleId: expect.any(String),
      stdout: "bundled\n",
      nativeTarget: frameworkId,
    });
    expect(commands()).toEqual([
      ["bun", "run", "nitro-ui", "framework-id", "--platform", "ios", "--json"],
      [
        "bun",
        "run",
        "nitro-ui",
        "bundle",
        "--release",
        "--platform",
        "ios",
        "--output",
        path.join(buildPath, "index.ios.bundle"),
        "--bundle-assets-dir",
        path.join(buildPath, "assets"),
        "--static-framework-id",
        frameworkId,
      ],
    ]);
  });

  it("fails the deploy, naming the SDK's patches, when the Nitro UI CLI has no framework-id", async () => {
    answer({
      "framework-id": {
        error: Object.assign(new Error("exit 1"), {
          stderr: "error: unknown command 'framework-id'",
        }),
      },
    });

    const build = nitroUI()({ cwd }).build({ platform: "android" });

    await expect(build).rejects.toThrow(/Nitro UI patches/);
    await expect(build).rejects.toThrow(/unknown command 'framework-id'/);
    expect(commands()).toHaveLength(1);
  });

  it.each([
    ["plain text", `${frameworkId}\n`],
    ["no id", JSON.stringify({ platform: "ios" })],
    ["an id outside the native target form", JSON.stringify({ id: "a b" })],
    ["a number for the id", JSON.stringify({ id: 7 })],
    ["null", "null"],
  ])(
    "fails the deploy, never bundling standalone, when framework-id prints %s",
    async (_, stdout) => {
      answer({ "framework-id": { stdout } });

      await expect(
        nitroUI()({ cwd }).build({ platform: "ios" }),
      ).rejects.toThrow(/printed no framework ID/);
      expect(commands()).toHaveLength(1);
    },
  );

  it("removes the build directory when bundling fails", async () => {
    answer({
      "framework-id": { stdout: JSON.stringify({ id: frameworkId }) },
      bundle: { error: new Error("compile error") },
    });

    await expect(nitroUI()({ cwd }).build({ platform: "ios" })).rejects.toThrow(
      "compile error",
    );
    expect(rm).toHaveBeenCalledWith(
      expect.stringContaining(path.join(".hot-updater/nitro-ui", "ios")),
      { recursive: true, force: true },
    );
  });
});
