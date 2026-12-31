/**
 * Bundles a Nitro UI v0.8+ OTA update for the app in the working directory
 * against its full-surface static framework contract (`ota.enabled: true`).
 * Writes Hermes bytecode to `<output>` and any retained bitmaps/fonts to
 * `<assetsDir>`, then prints `{ "frameworkId": "..." }` on the last stdout line.
 */
import { existsSync } from "node:fs";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [platform, outputPath, assetsDir, ...extraFlags] = process.argv.slice(2);
if (!platform || !outputPath || !assetsDir) {
  throw new Error(
    "Usage: bun bundle-ota.mjs <ios|android> <output-bytecode> <assets-dir> [--sourcemap]",
  );
}
const emitSourceMap = extraFlags.includes("--sourcemap");

const root = process.cwd();
const config = await Bun.file(path.join(root, "app.json")).json();
if (config.ota?.enabled !== true) {
  throw new Error(
    'Enable OTA in app.json ("ota": { "enabled": true }) and rebuild the native binary so it compiles the full-surface static framework.',
  );
}

const entry = path.resolve(root, config.entry ?? "src/index.tsx");
const cli = createRequire(path.join(root, "package.json")).resolve(
  "nitro-ui-cli/package.json",
);
const cliRequire = createRequire(cli);
const releasePath = cliRequire.resolve("nitro-ui-bundler/release");
const hermesPath = cliRequire.resolve("nitro-hermes");
const release = await import(pathToFileURL(releasePath).href);
const { hermescPath } = await import(pathToFileURL(hermesPath).href);

const {
  buildFullSurfaceFramework,
  bundleAppForStaticFramework,
  composeHermesSourceMap,
  validateOTAAssetsAgainstEmbedded,
  compilerFlags = ["-O", "-g0", "-Xes6-block-scoping", "-Xasync-generators"],
} = release;

if (
  typeof buildFullSurfaceFramework !== "function" ||
  typeof bundleAppForStaticFramework !== "function"
) {
  throw new Error(
    "Nitro UI 0.8.0 or newer is required for OTA bundling (missing buildFullSurfaceFramework / bundleAppForStaticFramework).",
  );
}

const envFile = process.env.NITRO_ENV_FILE || undefined;
const sharedOptions = {
  mode: "production",
  platform,
  reactCompiler: config.reactCompiler ?? true,
  appPlugins: { root, entries: config.bundler?.plugins ?? [] },
  ...(envFile ? { envFile } : {}),
};

const framework = await buildFullSurfaceFramework(entry, sharedOptions);
const collectedAssets = [];
const appResult = await bundleAppForStaticFramework(
  entry,
  { ...sharedOptions, otaAssets: collectedAssets },
  { frameworkId: framework.frameworkId, specifiers: framework.specifiers },
  emitSourceMap,
);

const embeddedManifestPath = process.env.HOT_UPDATER_NITRO_EMBEDDED_MANIFEST;
if (
  embeddedManifestPath &&
  typeof validateOTAAssetsAgainstEmbedded === "function"
) {
  const embeddedManifest = JSON.parse(
    await readFile(path.resolve(root, embeddedManifestPath), "utf8"),
  );
  validateOTAAssetsAgainstEmbedded(collectedAssets, embeddedManifest);
} else {
  const vectors = collectedAssets.filter((asset) => asset.kind === "vector");
  if (vectors.length > 0) {
    console.warn(
      `[hot-updater/nitro-ui] Bundle references ${vectors.length} SVG asset(s); SVGs are compiled at native build time and must already be embedded in the target binary.`,
    );
  }
}

if (!existsSync(hermescPath)) {
  throw new Error(
    `${hermescPath} does not exist. Reinstall nitro-hermes to restore the matching compiler.`,
  );
}

const resolvedOutput = path.resolve(outputPath);
const resolvedAssetsDir = path.resolve(assetsDir);
await mkdir(path.dirname(resolvedOutput), { recursive: true });

const workDir = await mkdtemp(path.join(tmpdir(), "hot-updater-nitro-ota-"));
try {
  const sourcePath = path.join(workDir, "main.js");
  const rawBytecodePath = path.join(workDir, "main.hbc");
  await writeFile(sourcePath, appResult.app);
  const mapFlags = emitSourceMap ? ["-output-source-map"] : [];
  const proc = Bun.spawnSync(
    [
      hermescPath,
      ...compilerFlags,
      "-emit-binary",
      ...mapFlags,
      "-out",
      rawBytecodePath,
      sourcePath,
    ],
    { cwd: workDir, stdout: "inherit", stderr: "inherit" },
  );
  if (proc.exitCode !== 0) {
    throw new Error(`hermesc exited with status ${proc.exitCode}`);
  }
  await copyFile(rawBytecodePath, resolvedOutput);
  if (emitSourceMap) {
    if (typeof composeHermesSourceMap !== "function") {
      throw new Error(
        "Nitro UI 0.8.0 or newer is required for OTA source map composition (missing composeHermesSourceMap).",
      );
    }
    await composeHermesSourceMap(
      `${rawBytecodePath}.map`,
      appResult.appMaps,
      `${resolvedOutput}.map`,
      path.basename(resolvedOutput),
    );
  }
} finally {
  await rm(workDir, { recursive: true, force: true });
}

let wroteAssets = false;
for (const asset of collectedAssets) {
  if (asset.kind === "bitmap") {
    if (!wroteAssets) {
      await mkdir(resolvedAssetsDir, { recursive: true });
      wroteAssets = true;
    }
    for (const variant of asset.variants) {
      const fileName = `${asset.name}@${variant.scale}x.${asset.format}`;
      await writeFile(path.join(resolvedAssetsDir, fileName), variant.data);
    }
  } else if (asset.kind === "font") {
    if (!wroteAssets) {
      await mkdir(resolvedAssetsDir, { recursive: true });
      wroteAssets = true;
    }
    const fileName = `${asset.name}.${asset.format}`;
    await writeFile(path.join(resolvedAssetsDir, fileName), asset.data);
  }
}

console.log(JSON.stringify({ frameworkId: framework.frameworkId }));
