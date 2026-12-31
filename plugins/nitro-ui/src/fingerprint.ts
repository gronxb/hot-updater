import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import type {
  NativeFingerprint,
  NativeFingerprintOptions,
  NativeFingerprintSource,
} from "@hot-updater/plugin-core";
import fg from "fast-glob";

const run = promisify(execFile);
const engine = "hot-updater/nitro-ui@1";
const helper = fileURLToPath(
  new URL("../scripts/fingerprint-inputs.mjs", import.meta.url),
);
const hash = (bytes: string | Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

interface NitroInputs {
  packages: Record<string, string>;
  ios: string;
  android: string;
  layout: string;
  bun: string;
  assets: string;
  hermes: string;
}

const skipDirs = new Set([
  ".git",
  ".hot-updater",
  ".cxx",
  ".gradle",
  ".kotlin",
  ".build",
  ".swiftpm",
  ".nitro",
  "build",
  "Pods",
  "DerivedData",
  "xcuserdata",
  "node_modules",
  "test",
  "tests",
  "Tests",
  "androidTest",
  "__tests__",
]);
const nativeFile =
  /\.(?:swift|h|hh|hpp|hxx|inc|inl|tpp|m|mm|c|cpp|cc|cxx|s|kt|kts|java|gradle|cmake|a|so|jar|aar|pbxproj|xcconfig|entitlements|plist|properties|xml|modulemap|metal|xcprivacy|xcworkspacedata|xcscheme|xcfilelist|storyboard|xib|xcassets|toml|pro)$/iu;
const buildFiles = new Set([
  "CMakeLists.txt",
  "Package.resolved",
  "nitro.json",
  "package.json",
]);

const dependencyMaps = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
  "peerDependenciesMeta",
] as const;

function byKey(record: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.keys(record)
      .sort()
      .map((key) => [key, record[key]]),
  );
}

function packageManifestHash(data: Buffer) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data.toString("utf8"));
  } catch {
    // A vendored native directory can also contain raw test fixtures.
    return hash(data);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    return hash(data);
  const manifest = byKey(parsed as Record<string, unknown>);
  // pnpm pack can resolve workspace dependencies in a different order on
  // each run. Preserve nested export/import conditions and fallback arrays:
  // their order can change the entrypoint Node runs.
  for (const key of dependencyMaps) {
    const map = manifest[key];
    if (map && typeof map === "object" && !Array.isArray(map)) {
      manifest[key] = byKey(map as Record<string, unknown>);
    }
  }
  return hash(JSON.stringify(manifest));
}

// Channel selection is a deployment scope, independent of native compatibility.
// The preview action sets these metadata entries in the project before looking up its build.
function nativeFileHash(name: string, data: Buffer, host: boolean) {
  if (name === "package.json") return packageManifestHash(data);
  if (name === "Package.resolved") {
    const resolved = JSON.parse(data.toString("utf8")) as {
      pins?: { identity: string }[];
      object?: { pins?: { identity?: string; package?: string }[] };
    };
    const pins = resolved.pins ?? resolved.object?.pins ?? [];
    return hash(
      JSON.stringify(
        [...pins].sort((a, b) =>
          JSON.stringify(a).localeCompare(JSON.stringify(b), "en"),
        ),
      ),
    );
  }
  if (
    host &&
    name === "Info.plist" &&
    !data.subarray(0, 6).equals(Buffer.from("bplist"))
  ) {
    return hash(
      data
        .toString("utf8")
        .replace(
          /<key>HOT_UPDATER_CHANNEL<\/key>\s*<string>[^<]*<\/string>/gu,
          "",
        )
        .replace(/>\s+</gu, "><")
        .trim(),
    );
  }
  if (host && name === "AndroidManifest.xml") {
    return hash(
      data
        .toString("utf8")
        .replace(
          /<meta-data\b(?=[^>]*\bandroid:name=["']com\.hotupdater\.CHANNEL["'])[^>]*\/\s*>/gu,
          "",
        )
        .replace(/>\s+</gu, "><")
        .trim(),
    );
  }
  return hash(data);
}

/** Hash native inputs using stable package-relative names, including local modules and patched SDKs. */
export async function fingerprintNitroInputs(
  cwd: string,
  options: NativeFingerprintOptions,
  inputs: NitroInputs,
): Promise<NativeFingerprint> {
  const { platform } = options;
  const otherPlatform =
    platform === "ios" ? /^android$/u : /^(?:ios(?:-.*)?|apple|macos)$/u;
  const sources: NativeFingerprintSource[] = [];
  const contents = (id: string, value: string) =>
    sources.push({
      type: "contents",
      id,
      contents: value,
      hash: hash(value),
      reasons: ["native-runtime"],
    });
  contents("platform", platform);
  contents("layout-provider", inputs.layout);
  contents("bun", inputs.bun);
  contents("hermes-compiler", inputs.hermes);
  contents("embedded-assets", inputs.assets);
  if (options.nativeVersion !== undefined)
    contents("nativeVersion", String(options.nativeVersion));
  const ignored = (relative: string) =>
    options.ignorePaths?.some((pattern) =>
      path.matchesGlob(relative, pattern),
    ) ?? false;

  async function tree(root: string, host: boolean): Promise<string> {
    const digest = createHash("sha256");
    const active = new Set<string>();
    async function walk(relative: string) {
      const directory = await realpath(path.join(root, relative));
      if (active.has(directory)) return;
      active.add(directory);
      const entries = await readdir(path.join(root, relative), {
        withFileTypes: true,
      });
      for (const entry of entries.sort((a, b) =>
        a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
      )) {
        const name = path.posix.join(relative, entry.name);
        const file = path.join(root, name);
        if (host && ignored(path.relative(cwd, file))) continue;
        if (skipDirs.has(entry.name) || otherPlatform.test(entry.name))
          continue;
        const type = entry.isSymbolicLink() ? await stat(file) : entry;
        if (type.isDirectory()) {
          await walk(name);
        } else if (type.isFile()) {
          if (
            entry.name === "local.properties" ||
            (!nativeFile.test(name) &&
              !buildFiles.has(entry.name) &&
              !name.endsWith(".nitro.ts"))
          )
            continue;
          digest
            .update(name)
            .update("\0")
            .update(nativeFileHash(entry.name, await readFile(file), host))
            .update("\0");
        }
      }
      active.delete(directory);
    }
    await walk("");
    return digest.digest("hex");
  }

  contents(
    "native-project",
    await tree(path.resolve(cwd, inputs[platform]), true),
  );
  for (const [name, root] of Object.entries(inputs.packages).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    contents(name, await tree(root, false));
  }
  const patterns = Array.isArray(options.extraSources)
    ? options.extraSources
    : (options.extraSources?.[platform] ?? []);
  const extra = await fg(
    patterns.flatMap((pattern) => [pattern, path.posix.join(pattern, "**/*")]),
    {
      cwd,
      dot: true,
      ignore: [...skipDirs]
        .map((name) => `**/${name}/**`)
        .concat(options.ignorePaths ?? []),
    },
  );
  for (const filePath of [...extra].sort()) {
    sources.push({
      type: "file",
      filePath,
      hash: hash(await readFile(path.join(cwd, filePath))),
      reasons: ["extra-source"],
    });
  }
  const digest = createHash("sha256").update(engine);
  for (const s of sources)
    digest
      .update("\0")
      .update(s.type === "contents" ? s.id : s.filePath)
      .update("\0")
      .update(s.hash!);
  return { engine, hash: digest.digest("hex"), sources };
}

export async function resolveNitroSwiftPackages(cwd: string) {
  await run("bun", [helper, "--resolve-ios"], { cwd });
}

export async function nitroUIFingerprint(
  cwd: string,
  options: NativeFingerprintOptions,
): Promise<NativeFingerprint> {
  const { stdout } = await run("bun", [helper, options.platform], { cwd });
  return fingerprintNitroInputs(
    cwd,
    options,
    JSON.parse(stdout.trim().split("\n").at(-1)!) as NitroInputs,
  );
}
