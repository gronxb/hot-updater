import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { installIosNativeBuild } from "./ios-native-build.ts";

describe("iOS native fixture installation", () => {
  let root: string;
  let app: string;
  let installed: string;
  let commands: string[];
  const capture = (command: string, args: string[]) => {
    if (command === "plutil") return "Example";
    const operation = args[1]!;
    commands.push(operation);
    if (operation === "get_app_container")
      return existsSync(installed) ? installed : "";
    if (operation === "uninstall") rmSync(installed, { recursive: true });
    // A same-version delta install succeeds but can reuse the old executable.
    if (operation === "install" && !existsSync(installed))
      cpSync(app, installed, { recursive: true });
    return "";
  };
  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), "ios-fixture-install-"));
    app = path.join(root, "Example.app");
    installed = path.join(root, "installed.app");
    commands = [];
    mkdirSync(app);
    mkdirSync(installed);
    writeFileSync(path.join(app, "Example"), "fingerprint build");
    writeFileSync(path.join(installed, "Example"), "app-version build");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("rejects a silent same-version delta miss without erasing data within a scenario", () => {
    expect(() =>
      installIosNativeBuild(app, "device", "app-id", false, capture),
    ).toThrow(/different Example executable/);
    expect(commands).not.toContain("uninstall");
  });

  it("replaces the variant before the next fingerprint scenario", () => {
    installIosNativeBuild(app, "device", "app-id", true, capture);
    expect(commands).toEqual([
      "terminate",
      "get_app_container",
      "uninstall",
      "install",
      "get_app_container",
    ]);
  });

  it("can retry a reset that stopped after removing the alternate binary", () => {
    rmSync(installed, { recursive: true });
    installIosNativeBuild(app, "device", "app-id", true, capture);
    expect(commands).not.toContain("uninstall");
  });
});
