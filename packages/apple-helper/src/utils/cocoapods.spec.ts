import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let root: string;

vi.mock("@hot-updater/cli-tools", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@hot-updater/cli-tools")>()),
  getCwd: () => root,
  p: {
    log: { info: vi.fn() },
    spinner: () => ({ start: vi.fn(), stop: vi.fn(), error: vi.fn() }),
  },
}));
vi.mock("execa", async (importOriginal) => ({
  ...(await importOriginal<typeof import("execa")>()),
  execa: vi.fn(async () => ({})),
}));

import { execa } from "execa";

import { installPodsIfNeeded } from "./cocoapods";

describe("installPodsIfNeeded", () => {
  let sourceDir: string;

  beforeEach(async () => {
    root = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), "apple-helper-pods-")),
    );
    // pod install's log lands in the project's .hot-updater/log.
    await fs.writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ dependencies: { "react-native": "*" } }),
    );
    vi.spyOn(process, "cwd").mockReturnValue(root);
    vi.spyOn(process.stdout, "write").mockReturnValue(true);
    sourceDir = path.join(root, "ios");
    await fs.mkdir(sourceDir);
    await fs.writeFile(path.join(sourceDir, "Podfile"), "");
    vi.mocked(execa).mockClear();
    vi.stubEnv("RCT_IGNORE_PODS_DEPRECATION", undefined);
    vi.stubEnv("RCT_SKIP_CODEGEN", undefined);
    vi.stubEnv("RCT_USE_RN_DEP", undefined);
    vi.stubEnv("RCT_USE_PREBUILT_RNCORE", undefined);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await fs.rm(root, { recursive: true, force: true });
  });

  const writeReactNative = async (
    version: { major: number; minor: number },
    folder?: string,
  ) => {
    const module = path.join(root, "node_modules", "react-native");
    const target = folder ? path.join(root, folder) : module;
    await fs.mkdir(target, { recursive: true });
    await fs.writeFile(
      path.join(target, "package.json"),
      JSON.stringify({
        name: "react-native",
        version: `${version.major}.${version.minor}.0`,
      }),
    );
    if (folder) {
      await fs.mkdir(path.dirname(module), { recursive: true });
      await fs.symlink(target, module, "dir");
    }
    return target;
  };

  it("installs plain CocoaPods dependencies for a Nitro UI app in a workspace containing React Native", async () => {
    await writeReactNative({ major: 0, minor: 85 });
    const hostOutput = path.join(
      sourceDir,
      "build",
      "generated",
      "ios",
      "Nitro.swift",
    );
    await fs.mkdir(path.dirname(hostOutput), { recursive: true });
    await fs.writeFile(hostOutput, "// Host codegen");

    await expect(
      installPodsIfNeeded(sourceDir, { prepare: null }),
    ).resolves.toEqual({ codegen: false, pods: true });
    expect(vi.mocked(execa).mock.calls).toEqual([
      [
        "pod",
        ["install"],
        { cwd: sourceDir, env: {}, all: true, buffer: false },
      ],
    ]);
    expect(await fs.readFile(hostOutput, "utf8")).toBe("// Host codegen");
  });

  it("runs only the supplied adapter preparation before installing pods", async () => {
    const prepare = vi.fn(async () => ({
      env: { HOST_GENERATED: "1" },
      codegen: true,
    }));
    await expect(installPodsIfNeeded(sourceDir, { prepare })).resolves.toEqual({
      codegen: true,
      pods: true,
    });
    expect(prepare).toHaveBeenCalledExactlyOnceWith({
      cwd: root,
      sourceDir,
      run: expect.any(Function),
    });
    expect(vi.mocked(execa).mock.calls).toEqual([
      [
        "pod",
        ["install"],
        {
          cwd: sourceDir,
          env: { HOST_GENERATED: "1" },
          all: true,
          buffer: false,
        },
      ],
    ]);
  });

  it("regenerates codegen output before pod install skips codegen", async () => {
    await writeReactNative({ major: 0, minor: 85 });
    const stale = path.join(sourceDir, "build", "generated", "ios", "stale");
    await fs.mkdir(stale, { recursive: true });
    const derived = path.join(sourceDir, "build", "derived");
    await fs.mkdir(derived, { recursive: true });

    await installPodsIfNeeded(sourceDir);

    expect(vi.mocked(execa).mock.calls).toEqual([
      [
        "node",
        [
          path.join(
            root,
            "node_modules",
            "react-native",
            "scripts",
            "generate-codegen-artifacts.js",
          ),
          "-p",
          root,
          "-o",
          sourceDir,
          "-t",
          "ios",
        ],
        { cwd: root, all: true },
      ],
      [
        "pod",
        ["install"],
        {
          cwd: sourceDir,
          env: expect.objectContaining({ RCT_IGNORE_PODS_DEPRECATION: "1" }),
          all: true,
          buffer: false,
        },
      ],
    ]);
    await expect(fs.stat(stale)).rejects.toThrow();
    await expect(fs.stat(derived)).resolves.toBeTruthy();
  });

  it("leaves codegen to pod install before React Native 0.79", async () => {
    await writeReactNative({ major: 0, minor: 74 });

    await installPodsIfNeeded(sourceDir);

    expect(vi.mocked(execa).mock.calls).toEqual([
      [
        "pod",
        ["install"],
        {
          cwd: sourceDir,
          env: { RCT_USE_RN_DEP: "0", RCT_USE_PREBUILT_RNCORE: "0" },
          all: true,
          buffer: false,
        },
      ],
    ]);
  });

  it("reports a failed codegen run instead of running pod install", async () => {
    await writeReactNative({ major: 0, minor: 88 });
    vi.mocked(execa).mockRejectedValueOnce(
      Object.assign(new Error("Command failed with exit code 1"), {
        exitCode: 1,
        all: "codegen exploded",
      }),
    );

    await expect(installPodsIfNeeded(sourceDir)).rejects.toThrow(
      [
        "React Native codegen exited with code 1.",
        "codegen exploded",
        "Run it for its full output:",
        // One line, which pastes as one command.
        "node node_modules/react-native/scripts/generate-codegen-artifacts.js -p . -o ios -t ios",
      ].join("\n"),
    );
    expect(vi.mocked(execa)).toHaveBeenCalledTimes(1);
  });

  it("runs spm update instead of pod install in a project built with Swift Package Manager", async () => {
    await writeReactNative({ major: 0, minor: 89 });
    const project = path.join(sourceDir, "App.xcodeproj");
    await fs.mkdir(project);
    // `spm add` keeps the template's Podfile, which beforeEach wrote.
    await fs.writeFile(
      path.join(project, "project.pbxproj"),
      '/* XCLocalSwiftPackageReference "build/generated/autolinking" */',
    );
    const prepare = vi.fn(async () => ({}));

    await expect(installPodsIfNeeded(sourceDir, { prepare })).resolves.toEqual({
      codegen: false,
      pods: false,
      swiftPackages: true,
    });
    expect(prepare).not.toHaveBeenCalled();
    expect(vi.mocked(execa).mock.calls).toEqual([
      [
        "node",
        [
          path.join(
            root,
            "node_modules/react-native/scripts/setup-apple-spm.js",
          ),
          "update",
          "--yes",
        ],
        { cwd: root, all: true },
      ],
    ]);
  });

  it("quotes a codegen path with a space in the command to rerun", async () => {
    await writeReactNative({ major: 0, minor: 88 }, "deps/react native");
    vi.mocked(execa).mockRejectedValueOnce(
      Object.assign(new Error("Command failed with exit code 1"), {
        exitCode: 1,
        all: "codegen exploded",
      }),
    );

    const error = await installPodsIfNeeded(sourceDir).catch(
      (reason: Error) => reason,
    );
    expect(
      String((error as Error).message)
        .split("\n")
        .at(-1),
    ).toBe(
      "node 'deps/react native/scripts/generate-codegen-artifacts.js' -p . -o ios -t ios",
    );
  });
});
