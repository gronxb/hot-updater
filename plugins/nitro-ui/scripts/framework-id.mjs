/**
 * Prints the ID a static framework Release build gives the native framework
 * of the Nitro UI app in the working directory, from the bundler of its
 * nitro-ui CLI. Runs in Bun, as the bundler does.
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
const { staticFrameworkId } = await import(pathToFileURL(release).href);
console.log(
  await staticFrameworkId(entry, platform, config.reactCompiler ?? true, {
    root,
    entries: config.bundler?.plugins ?? [],
  }),
);
