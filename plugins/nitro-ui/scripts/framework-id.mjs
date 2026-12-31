/**
 * Prints the full-surface static framework ID for the Nitro UI app in the
 * working directory, using Nitro UI 0.8+'s `buildFullSurfaceFramework`.
 * Runs in Bun, as the bundler does.
 */
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [platform] = process.argv.slice(2);
const root = process.cwd();
const config = await Bun.file(path.join(root, "app.json")).json();
const entry = path.resolve(root, config.entry ?? "src/index.tsx");
const cli = createRequire(path.join(root, "package.json")).resolve(
  "nitro-ui-cli/package.json",
);
const release = createRequire(cli).resolve("nitro-ui-bundler/release");
const { buildFullSurfaceFramework } = await import(pathToFileURL(release).href);
const { frameworkId } = await buildFullSurfaceFramework(entry, {
  mode: "production",
  platform,
  reactCompiler: config.reactCompiler ?? true,
  appPlugins: { root, entries: config.bundler?.plugins ?? [] },
});
console.log(frameworkId);
