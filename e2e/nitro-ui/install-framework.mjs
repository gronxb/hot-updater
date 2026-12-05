import { execFileSync } from "node:child_process";
import { copyFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

const frameworkPackages = [
  "nitro-ui-cli",
  "nitro-ui-core",
  "nitro-ui-renderer",
];

const isReleasePackage = (name) =>
  /^nitro-(ui-[a-z0-9-]+|ffigen|hermes|mmkv|networking)$/u.test(name);

const requiredArchives = [
  ...frameworkPackages,
  "nitro-ui-bundler",
  "nitro-ui-runtime",
  "nitro-ui-navigation",
];

const isFrameworkPatch = (key) =>
  requiredArchives.some((name) => key.startsWith(`${name}@`));

async function localPackages(directory) {
  const packages = {};
  const versions = new Set();
  const required = new Set(requiredArchives);
  for (const file of await readdir(directory)) {
    if (!file.endsWith(".tgz")) continue;
    const archive = path.join(directory, file);
    const { name, version, dependencies } = JSON.parse(
      execFileSync("tar", ["-xOzf", archive, "package/package.json"], {
        encoding: "utf8",
      }),
    );
    if (!isReleasePackage(name)) continue;
    if (Object.hasOwn(packages, name))
      throw new Error(`Duplicate Nitro UI archive for ${name}.`);
    packages[name] = `file:${archive}`;
    versions.add(version);
    for (const dependency of Object.keys(dependencies ?? {})) {
      if (isReleasePackage(dependency)) required.add(dependency);
    }
  }
  const missing = [...required].filter((name) => !packages[name]);
  if (missing.length || versions.size !== 1) {
    throw new Error(
      `Use one complete Nitro UI release archive set. Missing: ${missing.join(", ") || "none"}. Versions: ${[...versions].join(", ")}.`,
    );
  }
  return { packages, version: [...versions][0] };
}

export async function installFramework({
  manifest,
  repo,
  packs,
  bun,
  release,
}) {
  const patches = Object.entries(manifest.patchedDependencies ?? {});
  if (!release) {
    for (const [key, patch] of patches) {
      if (!isFrameworkPatch(key)) continue;
      const file = path.basename(patch);
      await copyFile(
        path.join(repo, "plugins/nitro-ui/patches", file),
        path.join(packs, file),
      );
    }
  } else {
    const local = path.isAbsolute(release);
    if (!local && !/^\d+\.\d+\.\d+(?:-[\da-z.-]+)?$/iu.test(release))
      throw new Error(
        "HOT_UPDATER_E2E_NITRO_UI_RELEASE needs an exact version or an absolute release archive directory.",
      );
    const { packages, version } = local
      ? await localPackages(release)
      : { packages: { "nitro-ui-navigation": release }, version: release };
    for (const name of frameworkPackages)
      manifest.dependencies[name] = packages[name] ?? version;
    manifest.overrides = { ...manifest.overrides, ...packages };
    const appPatches = patches.filter(([key]) => !isFrameworkPatch(key));
    if (appPatches.length > 0)
      manifest.patchedDependencies = Object.fromEntries(appPatches);
    else delete manifest.patchedDependencies;
    await writeFile("package.json", `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(`Nitro UI release QA: ${version} without SDK patches`);
  }

  execFileSync(
    bun,
    ["install", ...(release ? [] : ["--frozen-lockfile"]), "--ignore-scripts"],
    { stdio: "inherit" },
  );
}
