import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ensureNoConflicts, hasExpoUpdates } from "./conflictDetection";

let root: string;
let app: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "hot-updater-conflict-"));
  app = path.join(root, "apps", "mobile");
  await mkdir(app, { recursive: true });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

it("ignores another app's hoisted copy of expo-updates", async () => {
  const hoisted = path.join(root, "node_modules", "expo-updates");
  await mkdir(hoisted, { recursive: true });
  await writeFile(
    path.join(hoisted, "package.json"),
    '{"name":"expo-updates"}',
  );
  await writeFile(
    path.join(app, "package.json"),
    '{"dependencies":{"react-native":"0.85.0"}}',
  );
  expect(hasExpoUpdates(app)).toBe(false);
  ensureNoConflicts("react-native-cli", app);
});

it.each(["dependencies", "devDependencies", "optionalDependencies"])(
  "blocks competing RN update loaders declared in %s",
  async (section) => {
    await writeFile(
      path.join(app, "package.json"),
      JSON.stringify({ [section]: { "expo-updates": "1.0.0" } }),
    );
    expect(hasExpoUpdates(app)).toBe(true);
    const exit = vi.spyOn(process, "exit").mockImplementation(() => {
      throw new Error("exit");
    });
    expect(() => ensureNoConflicts("expo", app)).toThrow("exit");
    expect(exit).toHaveBeenCalledWith(1);
    expect(() => ensureNoConflicts("nitro-ui", app)).not.toThrow();
    expect(() => ensureNoConflicts("custom-native", app)).not.toThrow();
  },
);
