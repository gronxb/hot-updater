// Run from examples/nitro-ui or from a copy of it in a job's working directory.
import { execFileSync } from "node:child_process";
import {
  copyFile,
  mkdir,
  readFile,
  realpath,
  rm,
  symlink,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../", import.meta.url));
// Fingerprints include the Bun version. Direct node invocations and pnpm
// scripts must generate bindings with the same workspace toolchain.
const bin = path.join(repo, "node_modules", ".bin");
const bun = path.join(bin, "bun");
process.env.PATH = [bin, process.env.PATH].filter(Boolean).join(path.delimiter);
const app = process.cwd();
const manifest = JSON.parse(await readFile("package.json", "utf8"));
if (manifest.name !== "nitrohotupdateqa") {
  throw new Error("Run from the Nitro UI example app.");
}

// Install exactly the files that the SDK and native core publish. Each
// example owns its copy because Nitro codegen writes into the SDK directory.
const packs = path.join(app, ".qa-packages");
await mkdir(packs, { recursive: true });
const libraries = [
  "packages/native-core",
  "packages/protocol",
  "plugins/insights",
  "plugins/remote-config",
  "plugins/nitro-ui",
];
const archives = [];
for (const directory of libraries) {
  const source = path.join(repo, directory);
  const { name } = JSON.parse(
    await readFile(path.join(source, "package.json"), "utf8"),
  );
  const archive = path.join(packs, name.split("/")[1] + ".tgz");
  execFileSync("pnpm", ["pack", "--out", archive], {
    cwd: source,
    stdio: ["ignore", "ignore", "inherit"],
  });
  archives.push({ name, archive });
}
for (const patch of [
  "nitro-ui-bundler-0.3.0.patch",
  "nitro-ui-cli-0.3.0.patch",
  "nitro-ui-renderer-0.3.0.patch",
  "nitro-ui-runtime-0.3.0.patch",
]) {
  await copyFile(
    path.join(repo, "plugins/nitro-ui/patches", patch),
    path.join(packs, patch),
  );
}
execFileSync(bun, ["install", "--frozen-lockfile", "--ignore-scripts"], {
  stdio: "inherit",
});

// Bun caches a local tarball by its path even if its bytes have changed.
// Always pass the contents of this checkout to Nitro codegen and the compiler.
for (const { name, archive } of archives) {
  const destination = path.join(app, "node_modules", name);
  await rm(destination, { recursive: true, force: true });
  await mkdir(destination, { recursive: true });
  execFileSync("tar", [
    "-xzmf",
    archive,
    "--strip-components=1",
    "-C",
    destination,
  ]);
}
execFileSync(bun, ["run", "nitro-ui", "prepare"], { stdio: "inherit" });

// The local server and CLI use this checkout's compiled packages.
for (const directory of [
  "packages/hot-updater",
  "packages/server",
  "plugins/plugin-core",
  "plugins/standalone",
]) {
  const source = path.join(repo, directory);
  const { name } = JSON.parse(
    await readFile(path.join(source, "package.json"), "utf8"),
  );
  const destination = path.join(app, "node_modules", name);
  await mkdir(path.dirname(destination), { recursive: true });
  try {
    await symlink(source, destination, "dir");
  } catch (error) {
    if (
      error.code !== "EEXIST" ||
      (await realpath(destination)) !== (await realpath(source))
    )
      throw error;
  }
}
