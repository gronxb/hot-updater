// Resolve the same framework, layout provider and bare modules as the installed
// nitro-ui CLI. Its app config, module discovery and package resolver run in Bun.
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const resolve = (name, from) =>
  path.dirname(
    createRequire(path.join(from, "package.json")).resolve(
      name + "/package.json",
    ),
  );
const cli = resolve("nitro-ui-cli", root);
const load = (file) =>
  import(pathToFileURL(path.join(cli, "src", file + ".ts")).href);
const [{ readAppConfig }, { discoverModules }, { nativePackages }] =
  await Promise.all([
    load("appConfig"),
    load("nativeModules"),
    load("nativePackages"),
  ]);
const config = await readAppConfig(root);
const workspace = config.ios.project.endsWith(".xcodeproj")
  ? path.join(config.ios.project, "project.xcworkspace")
  : config.ios.project;
const resolved = path.join(workspace, "xcshareddata/swiftpm/Package.resolved");
if (process.argv[2] === "--resolve-ios") {
  // Xcode can update even an existing lock when a native module changes its
  // Swift dependencies. Resolve before recording the fingerprint for this build.
  const result = Bun.spawnSync(
    [
      "xcodebuild",
      "-resolvePackageDependencies",
      config.ios.project.endsWith(".xcodeproj") ? "-project" : "-workspace",
      config.ios.project,
      "-scheme",
      config.ios.scheme,
    ],
    { stdio: ["ignore", "inherit", "inherit"] },
  );
  process.exit(result.exitCode);
}
if (
  process.argv[2] === "ios" &&
  !(await Bun.file(path.resolve(root, resolved)).exists())
) {
  throw new Error(
    `The Nitro UI iOS fingerprint needs ${resolved} to identify Swift package revisions. Resolve packages in Xcode and commit this file before fingerprinting or deploying.`,
  );
}
const compiler = createRequire(path.join(cli, "package.json")).resolve(
  "nitro-hermes",
);
const { hermescPath } = await import(pathToFileURL(compiler).href);
const version = Bun.spawnSync([hermescPath, "-version"]);
if (!version.success)
  throw new Error(
    "Unable to read the installed Hermes bytecode compiler version.",
  );

const modules = await discoverModules(root, config.modules);
const packages = Object.fromEntries([
  ...nativePackages.map(({ name }) => [name, resolve(name, cli)]),
  ...["nitro-core", "nitrogen", "nitro-ui-bundler"].map((name) => [
    name,
    resolve(name, cli),
  ]),
  ["nitro-ui-cli", cli],
  [
    "layout-provider",
    resolve(
      config.layoutEngine ?? "nitro-ui-layout-starlight",
      config.layoutEngine ? root : cli,
    ),
  ],
  ...modules.map((module) => ["module:" + module.name, module.directory]),
  [
    "@hot-updater/native-core",
    resolve("@hot-updater/native-core", resolve("@hot-updater/nitro-ui", root)),
  ],
]);
// Hash exactly the fonts and SVGs the bundler retains, independent of the
// resulting JavaScript: an update can't replace them. Bitmaps are packaged too,
// but each update carries its own, named after their contents, so a changed
// image never needs a new binary.
const scratch = await mkdtemp(path.join(tmpdir(), "nitro-fingerprint-"));
const assetRoot = path.join(scratch, "resources");
let assets;
try {
  const entry = createRequire(path.join(cli, "package.json")).resolve(
    "nitro-ui-bundler",
  );
  const { bundle } = await import(pathToFileURL(entry).href);
  await bundle(path.resolve(root, config.entry), path.join(scratch, "app.js"), {
    mode: "production",
    platform: process.argv[2],
    reactCompiler: config.reactCompiler,
    appPlugins: { root, entries: config.bundler?.plugins ?? [] },
    androidAssetsDirectory: assetRoot,
  });
  const digest = createHash("sha256");
  const names = (await readdir(assetRoot, { recursive: true }))
    .filter((name) => /^(?:font|svg)[/\\]/u.test(name))
    .sort();
  for (const name of names) {
    const file = Bun.file(path.join(assetRoot, name));
    if (await file.exists())
      digest
        .update(name)
        .update("\0")
        .update(
          createHash("sha256")
            .update(await readFile(file.name))
            .digest(),
        );
  }
  assets = digest.digest("hex");
} finally {
  await rm(scratch, { recursive: true, force: true });
}
console.log(
  JSON.stringify({
    packages,
    ios: path.dirname(config.ios.project),
    android: config.android.project,
    layout: config.layoutEngine ?? "nitro-ui-layout-starlight",
    bun: Bun.version,
    hermes: version.stdout.toString().trim(),
    assets,
  }),
);
