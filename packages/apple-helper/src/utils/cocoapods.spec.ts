import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let root: string;

vi.mock("@hot-updater/cli-tools", () => ({
  getCwd: () => root,
  getReactNativeMetadatas: () => ({
    packagePath: path.join(root, "node_modules/react-native"),
    version: { major: 0, minor: 89 },
  }),
  p: {
    log: { info: vi.fn() },
    spinner: () => ({ start: vi.fn(), stop: vi.fn(), error: vi.fn() }),
  },
}));
vi.mock("execa", () => ({ execa: vi.fn(async () => ({})) }));

import { execa } from "execa";

import { installPodsIfNeeded } from "./cocoapods";

describe("installPodsIfNeeded", () => {
  let sourceDir: string;

  const writeProject = async (contents: string) => {
    await fs.mkdir(path.join(sourceDir, "App.xcodeproj"));
    await fs.writeFile(
      path.join(sourceDir, "App.xcodeproj/project.pbxproj"),
      contents,
    );
  };

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "apple-helper-pods-"));
    sourceDir = path.join(root, "ios");
    await fs.mkdir(sourceDir);
    // `spm add` keeps the template's Podfile.
    await fs.writeFile(path.join(sourceDir, "Podfile"), "");
    vi.mocked(execa).mockClear();
  });

  afterEach(() => fs.rm(root, { recursive: true, force: true }));

  it("runs spm update instead of pod install in a project built with Swift Package Manager", async () => {
    await writeProject(
      '/* XCLocalSwiftPackageReference "build/generated/autolinking" */',
    );

    await installPodsIfNeeded(sourceDir);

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
        { cwd: root },
      ],
    ]);
  });

  it("fails when spm update fails", async () => {
    await writeProject(
      '/* XCLocalSwiftPackageReference "build/generated/autolinking" */',
    );
    vi.mocked(execa).mockRejectedValueOnce(new Error("no artifacts"));

    await expect(installPodsIfNeeded(sourceDir)).rejects.toThrow(
      "react-native spm update failed: Error: no artifacts",
    );
  });

  it("runs pod install in a CocoaPods project", async () => {
    await writeProject("Pods-App.release.xcconfig");

    await installPodsIfNeeded(sourceDir);

    expect(vi.mocked(execa).mock.calls).toEqual([
      ["pod", ["install"], { cwd: sourceDir, env: expect.any(Object) }],
    ]);
  });
});
