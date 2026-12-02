// Run from a freshly generated NitroHotUpdateQA app after building this repo.
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readFile, realpath, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const app = process.cwd();
const manifest = JSON.parse(await readFile("package.json", "utf8"));
if (manifest.name !== "nitrohotupdateqa") {
  throw new Error("Run in the disposable app created by create-nitro-ui NitroHotUpdateQA.");
}
const packs = ".qa-packages";
await mkdir(packs, { recursive: true });

// Bun needs an override to resolve the SDK's matching native-core dependency
// from the local archive, even when both archives are direct app dependencies.
for (const directory of ["packages/native-core", "plugins/nitro-ui"]) {
  const parent = path.join(repo, directory);
  const { name, version } = JSON.parse(await readFile(path.join(parent, "package.json"), "utf8"));
  execFileSync("pnpm", ["--dir", parent, "pack", "--pack-destination", path.join(app, packs)], { stdio: "inherit" });
  const filename = `${name.slice(1).replace("/", "-")}-${version}.tgz`;
  manifest.dependencies[name] = `file:./${packs}/${filename}`;
}
manifest.overrides = { ...manifest.overrides, "@hot-updater/native-core": manifest.dependencies["@hot-updater/native-core"] };
const patch = "patches/nitro-ui-runtime-0.2.1.patch";
await mkdir("patches", { recursive: true });
await copyFile(path.join(repo, "plugins/nitro-ui", patch), patch);
manifest.patchedDependencies = { ...manifest.patchedDependencies, "nitro-ui-runtime@0.2.1": patch };
await writeFile("package.json", JSON.stringify(manifest, null, 2) + "\n");
execFileSync("bun", ["install"], { stdio: "inherit" });

// Server and CLI fixtures execute this checkout's compiled packages. These
// links belong to the temporary app and are unnecessary for a release install.
for (const directory of ["packages/hot-updater", "packages/server", "plugins/plugin-core", "plugins/standalone"]) {
  const source = path.join(repo, directory);
  const { name } = JSON.parse(await readFile(path.join(source, "package.json"), "utf8"));
  const destination = path.join(app, "node_modules", name);
  await mkdir(path.dirname(destination), { recursive: true });
  try {
    await symlink(source, destination, "dir");
  } catch (error) {
    if (error.code !== "EEXIST" || await realpath(destination) !== await realpath(source)) throw error;
  }
}
