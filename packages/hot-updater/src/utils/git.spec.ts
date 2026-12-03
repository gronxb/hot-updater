import fs from "fs";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "path";

import { HotUpdateDirUtil } from "@hot-updater/cli-tools";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { appendToProjectRootGitignore, isProjectFileTracked } from "./git";

describe("appendToProjectRootGitignore", () => {
  let rootDir: string;
  const gitIgnorePath = () => path.join(rootDir, ".gitignore");

  beforeEach(async () => {
    rootDir = await fs.promises.mkdtemp(
      path.join(os.tmpdir(), "hot-updater-git-"),
    );
    await fs.promises.writeFile(gitIgnorePath(), "node_modules/\n");
  });

  afterEach(() => fs.promises.rm(rootDir, { recursive: true, force: true }));

  it(".gitignore won't be generated if globLines is empty", () => {
    fs.rmSync(gitIgnorePath());

    appendToProjectRootGitignore({
      cwd: rootDir,
      globLines: [],
    });

    expect(fs.existsSync(gitIgnorePath())).toBe(false);
  });

  it(".gitignore is generated if doesn't exist", () => {
    fs.rmSync(gitIgnorePath());

    appendToProjectRootGitignore({
      cwd: rootDir,
      globLines: [HotUpdateDirUtil.outputGitignorePath],
    });

    expect(fs.readFileSync(gitIgnorePath(), { encoding: "utf8" })).toBe(
      `# hot-updater
${HotUpdateDirUtil.outputGitignorePath}
`,
    );
  });

  it("don't add duplicated lines", () => {
    const line = "hello world!";
    expect(
      appendToProjectRootGitignore({
        cwd: rootDir,
        globLines: [line],
      }),
    ).toBe(true);

    expect(
      appendToProjectRootGitignore({
        cwd: rootDir,
        globLines: [line],
      }),
    ).toBe(false);
  });

  it("detects a managed env file already tracked by Git", () => {
    spawnSync("git", ["init"], { cwd: rootDir });
    fs.writeFileSync(path.join(rootDir, ".env.hotupdater"), "TOKEN=secret");
    spawnSync("git", ["add", "-f", ".env.hotupdater"], { cwd: rootDir });

    expect(
      isProjectFileTracked({
        cwd: rootDir,
        filePath: ".env.hotupdater",
      }),
    ).toBe(true);
  });
});
