import { createHash } from "node:crypto";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

import type { Platform } from "@hot-updater/plugin-core";
import fg from "fast-glob";

/** A project-relative glob, or one file under an explicit manifest path. */
export type NitroUIAsset = string | { from: string; to: string };
export type NitroUIAssets =
  | readonly NitroUIAsset[]
  | Partial<Record<Platform, readonly NitroUIAsset[]>>;

function validPath(value: string) {
  return (
    value.length > 0 &&
    !value.includes("\\") &&
    !value.includes("\0") &&
    !/^[a-z]:/iu.test(value) &&
    value
      .split("/")
      .every((part) => part !== "" && part !== "." && part !== "..")
  );
}
const keepFile = "hot_updater_nitro_resource_keep.xml";
const resource =
  /^(?:drawable(?:-[a-z0-9-]+)?|font|raw)\/[a-z0-9_]+(?:\.9)?\.[a-z0-9]+$/u;

async function assetFiles(
  cwd: string,
  platform: Platform,
  assets: NitroUIAssets,
): Promise<Map<string, string>> {
  const list: readonly NitroUIAsset[] = Array.isArray(assets)
    ? assets
    : ((assets as Partial<Record<Platform, readonly NitroUIAsset[]>>)[
        platform
      ] ?? []);
  const root = await realpath(cwd);
  const files = new Map<string, string>();
  async function add(from: string, to: string) {
    if (
      !validPath(from) ||
      !validPath(to) ||
      to === `raw/${keepFile}` ||
      !(
        to.startsWith("assets/") ||
        (platform === "android" && resource.test(to))
      )
    ) {
      throw new Error(
        `Invalid Nitro UI asset mapping: ${from} → ${to}. Use a project file and an assets/ or Android resource path.`,
      );
    }
    const source = await realpath(path.resolve(cwd, from));
    if (!source.startsWith(root + path.sep))
      throw new Error(`Nitro UI asset is outside the project: ${from}`);
    if (files.has(to) && files.get(to) !== source)
      throw new Error(`Several files map to Nitro UI asset ${to}.`);
    files.set(to, source);
  }
  for (const item of list) {
    if (typeof item !== "string") await add(item.from, item.to);
    else {
      for (const file of await fg(item, {
        cwd,
        dot: true,
        onlyFiles: true,
        ignore: [
          "**/node_modules/**",
          "**/.nitro/**",
          "**/.git/**",
          "**/.hot-updater/**",
        ],
      }))
        await add(file, `assets/${file}`);
    }
  }
  return files;
}

export async function copyNitroUIAssets(
  cwd: string,
  platform: Platform,
  assets: NitroUIAssets,
  output: string,
  embedded = false,
) {
  const files = await assetFiles(cwd, platform, assets);
  const hashes: Record<string, string> = {};
  const keep = new Set<string>();
  for (const [name, source] of files) {
    const isResource = platform === "android" && resource.test(name);
    if (embedded && isResource) {
      const [directory, filename] = name.split("/") as [string, string];
      keep.add(`@${directory.split("-")[0]}/${filename.split(".")[0]}`);
    }
    const dir = embedded
      ? platform === "ios"
        ? "resources"
        : isResource
          ? "res"
          : "assets"
      : "";
    const destination = path.join(output, dir, name);
    await mkdir(path.dirname(destination), { recursive: true });
    await copyFile(source, destination);
    // AAPT2 can losslessly crunch a PNG. Record its source so the runtime
    // can reuse the packaged bytes. Compiled XML and nine-patches change representation.
    if (
      embedded &&
      isResource &&
      name.endsWith(".png") &&
      !name.endsWith(".9.png")
    ) {
      hashes[name] = createHash("sha256")
        .update(await readFile(source))
        .digest("hex");
    }
  }
  if (embedded && platform === "android") {
    if (keep.size) {
      const raw = path.join(output, "res/raw");
      await mkdir(raw, { recursive: true });
      await writeFile(
        path.join(raw, keepFile),
        `<resources xmlns:tools="http://schemas.android.com/tools" tools:keep="${[...keep].sort().join(",")}" />\n`,
      );
    }
    await mkdir(path.join(output, "assets"), { recursive: true });
    await writeFile(
      path.join(output, "assets/hot-updater-builtin-assets.json"),
      JSON.stringify({ schemaVersion: 1, assets: hashes }),
    );
  }
}

/** Prepare the native target's inputs under .nitro/hot-updater/<platform>. */
export async function prepareNitroUIAssets(
  cwd: string,
  platform: Platform,
  assets: NitroUIAssets,
) {
  const parent = path.join(cwd, ".nitro", "hot-updater");
  await mkdir(parent, { recursive: true });
  const temp = await mkdtemp(path.join(parent, platform + "-"));
  try {
    if (platform === "ios")
      await mkdir(path.join(temp, "resources/assets"), { recursive: true });
    await copyNitroUIAssets(cwd, platform, assets, temp, true);
    const output = path.join(parent, platform);
    await rm(output, { recursive: true, force: true });
    await rename(temp, output);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
