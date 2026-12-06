import { execFileSync } from "node:child_process";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { expect, it } from "vitest";

it.each(["hoisted", "isolated"])(
  "resolves the SDK's native core with a %s install",
  async (layout) => {
    const root = await mkdtemp(path.join(tmpdir(), "nitro-core-path-"));
    try {
      const appModules = path.join(root, "node_modules");
      const sdkModules =
        layout === "isolated"
          ? path.join(appModules, ".bun", "nitro-sdk", "node_modules")
          : appModules;
      const sdk = path.join(sdkModules, "@hot-updater", "nitro-ui");
      const appSdk = path.join(appModules, "@hot-updater", "nitro-ui");
      const core = path.join(sdkModules, "@hot-updater", "native-core");
      await mkdir(sdk, { recursive: true });
      await mkdir(core, { recursive: true });
      await writeFile(
        path.join(root, "package.json"),
        JSON.stringify({ dependencies: { "@hot-updater/nitro-ui": "1.0.0" } }),
      );
      await writeFile(
        path.join(core, "package.json"),
        JSON.stringify({ name: "@hot-updater/native-core", version: "1.0.0" }),
      );
      await copyFile(
        new URL("../package.json", import.meta.url),
        path.join(sdk, "package.json"),
      );
      if (layout === "isolated") {
        await mkdir(path.dirname(appSdk), { recursive: true });
        await symlink(sdk, appSdk, "junction");
        // An unrelated copy at the app level must not replace the SDK's core.
        const unrelated = path.join(appModules, "@hot-updater", "native-core");
        await mkdir(unrelated, { recursive: true });
        await writeFile(path.join(unrelated, "package.json"), "{}");
      }

      const settings = await readFile(
        new URL("../android/nitro-ui.settings.gradle", import.meta.url),
        "utf8",
      );
      const expression = settings.match(
        /commandLine "bun", "-p", "([^"]+)"/u,
      )?.[1];
      if (!expression)
        throw new Error("The Gradle settings need a core resolver");
      const resolved = execFileSync(process.execPath, ["-p", expression], {
        cwd: root,
        encoding: "utf8",
      }).trim();
      expect(path.dirname(resolved)).toBe(await realpath(core));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
