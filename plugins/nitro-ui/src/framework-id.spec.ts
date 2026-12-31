import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { expect, it } from "vitest";

it("passes the app's Release plugin configuration to Nitro UI 0.8's buildFullSurfaceFramework API", async () => {
  const app = await realpath(
    await mkdtemp(path.join(tmpdir(), "nitro-framework-config-")),
  );
  const cli = path.join(app, "node_modules/nitro-ui-cli");
  const bundler = path.join(app, "node_modules/nitro-ui-bundler");
  const plugins = [["./aliases.ts", { source: "release" }]];
  try {
    await Promise.all([
      mkdir(cli, { recursive: true }),
      mkdir(bundler, { recursive: true }),
    ]);
    await Promise.all([
      writeFile(path.join(cli, "package.json"), "{}"),
      writeFile(
        path.join(bundler, "package.json"),
        JSON.stringify({ exports: { "./release": "./release.mjs" } }),
      ),
      writeFile(
        path.join(bundler, "release.mjs"),
        "export const buildFullSurfaceFramework = (...args) => ({ frameworkId: JSON.stringify(args) });",
      ),
      writeFile(
        path.join(app, "app.json"),
        JSON.stringify({
          entry: "src/app.tsx",
          reactCompiler: false,
          bundler: { plugins },
        }),
      ),
    ]);

    const script = new URL("../scripts/framework-id.mjs", import.meta.url);
    const stdout = execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { readFile } from "node:fs/promises";
        globalThis.Bun = {
          file: (name) => ({ json: async () => JSON.parse(await readFile(name, "utf8")) }),
        };
        const [script, platform] = process.argv.slice(1);
        process.argv = ["node", script, platform];
        await import(script);`,
        script.href,
        "android",
      ],
      { cwd: app, encoding: "utf8" },
    );

    expect(JSON.parse(stdout)).toEqual([
      path.join(app, "src/app.tsx"),
      {
        mode: "production",
        platform: "android",
        reactCompiler: false,
        appPlugins: { root: app, entries: plugins },
      },
    ]);
  } finally {
    await rm(app, { recursive: true, force: true });
  }
});
