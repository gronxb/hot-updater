import fs from "node:fs/promises";
import { createRequire, isBuiltin } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { fitText, getCwd } from "@hot-updater/cli-tools";
import type {
  NativeFingerprint,
  NativeFingerprintOptions,
  Platform,
} from "@hot-updater/plugin-core";
import { createJiti } from "jiti";

import { declaredAppDependencies } from "../appRuntime";
import { type FingerprintInputs } from "./common";
import {
  canComputeDefaultReactNativeRecord,
  computeDefaultReactNativeFingerprint,
  defaultReactNativeFingerprintId,
  fingerprintModulesForAdapter,
} from "./fallback";

interface FingerprintEntry {
  packageName: string;
  exportName: string;
  root?: string;
}

/** Read metadata from the package root without importing a module or following an escaping symlink. */
async function readFingerprintDeclaration(root: string) {
  try {
    const metadata = await fs.realpath(path.join(root, "metadata.json"));
    if (
      !metadata.startsWith(root + path.sep) ||
      path.extname(metadata) !== ".json"
    ) {
      return null;
    }
    return JSON.parse(await fs.readFile(metadata, "utf8"))?.fingerprint;
  } catch {
    return null;
  }
}

/** A recorded package can select only a Node public entry it explicitly owns. */
async function declaredFingerprintEntry(
  cwd: string,
  owner: string,
): Promise<FingerprintEntry | null> {
  if (
    typeof owner !== "string" ||
    !/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/u.test(owner) ||
    isBuiltin(owner) ||
    !Object.hasOwn(declaredAppDependencies(cwd), owner)
  )
    return null;
  // Follow the target app's node_modules ancestry, including workspace symlinks, never NODE_PATH.
  for (let dir = path.resolve(cwd); ; dir = path.dirname(dir)) {
    const root = path.join(dir, "node_modules", owner);
    const contents = await fs
      .readFile(path.join(root, "package.json"), "utf8")
      .catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
        throw error;
      });
    if (contents !== null) {
      const manifest = JSON.parse(contents);
      if (manifest.name !== owner) return null;
      const realRoot = await fs.realpath(root);
      const declaration = await readFingerprintDeclaration(realRoot);
      if (
        !declaration ||
        typeof declaration.entry !== "string" ||
        !(
          declaration.entry === "." ||
          /^\.(?:\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*)+$/u.test(declaration.entry)
        ) ||
        typeof declaration.export !== "string" ||
        !/^[$_A-Za-z][$_A-Za-z0-9]*$/u.test(declaration.export)
      )
        return null;
      return {
        packageName: owner + declaration.entry.slice(1),
        exportName: declaration.export,
        root: realRoot,
      };
    }
    if (dir === path.dirname(dir)) return null;
  }
}

type AdapterFingerprint = (
  cwd: string,
  options: NativeFingerprintOptions,
) => Promise<NativeFingerprint>;

const loadAdapterFingerprint = async (
  cwd: string,
  { packageName, exportName, root }: FingerprintEntry,
): Promise<AdapterFingerprint | "missing" | null> => {
  let entry: string;
  try {
    const parent = path.join(cwd, "package.json");
    // A named package can expose an ESM-only Node entry. Adapter-name fallbacks
    // keep resolving with the require condition used by earlier native builds.
    const esm = root
      ? createJiti(parent).esmResolve(packageName, { try: true })
      : undefined;
    entry = esm
      ? fileURLToPath(esm)
      : createRequire(parent).resolve(packageName);
  } catch {
    return "missing";
  }
  if (root && !(await fs.realpath(entry)).startsWith(root + path.sep))
    return "missing";
  const module = (await import(pathToFileURL(entry).href)) as Record<
    string,
    unknown
  > & { default?: Record<string, unknown> };
  const own = (namespace: Record<string, unknown> | undefined) =>
    namespace && Object.hasOwn(namespace, exportName)
      ? namespace[exportName]
      : undefined;
  const fingerprint = own(module) ?? own(module.default);
  return typeof fingerprint === "function"
    ? (fingerprint as AdapterFingerprint)
    : null;
};

/**
 * The fingerprint a native build of `platform` embeds, computed from the
 * inputs fingerprint.json records instead of hot-updater.config.ts, whose
 * storage and database need deploy secrets a build machine may not have.
 * `recorded` is the hash fingerprint.json holds for the platform.
 */
export const computeRecordedFingerprintHash = async (
  platform: Platform,
): Promise<{ hash: string; recorded: string | null }> => {
  const cwd = getCwd();
  let file: {
    ios?: { hash?: string };
    android?: { hash?: string };
    inputs?: FingerprintInputs;
  };
  try {
    file = JSON.parse(
      await fs.readFile(path.join(cwd, "fingerprint.json"), "utf8"),
    );
  } catch {
    throw new Error(
      "fingerprint.json was not found. Run `npx hot-updater fingerprint create`.",
    );
  }
  const recorded = file[platform]?.hash ?? null;
  const embedRecorded = (reason: string) => {
    if (recorded === null) {
      throw new Error(
        `fingerprint.json has no ${platform} fingerprint. Run \`npx hot-updater fingerprint create\`.`,
      );
    }
    console.error(fitText(`warning: ${reason} The build embeds ${recorded}.`));
    return { hash: recorded, recorded };
  };

  const inputs = file.inputs;
  if (!inputs) {
    return embedRecorded(
      "fingerprint.json records no inputs to compute the fingerprint from. Run `npx hot-updater fingerprint create`.",
    );
  }
  const options: NativeFingerprintOptions = {
    platform,
    ...(inputs.extraSources === undefined
      ? {}
      : { extraSources: inputs.extraSources }),
    ...(inputs.ignorePaths === undefined
      ? {}
      : { ignorePaths: inputs.ignorePaths }),
    ...(inputs.nativeVersion === undefined
      ? {}
      : { nativeVersion: inputs.nativeVersion }),
  };
  const declared =
    inputs.fingerprintPackage === undefined
      ? null
      : await declaredFingerprintEntry(cwd, inputs.fingerprintPackage);
  if (inputs.fingerprintPackage !== undefined && !declared) {
    return embedRecorded(
      "The app does not declare a fingerprint package with the recorded provider. Run `npx hot-updater fingerprint create`.",
    );
  }
  const entries: readonly FingerprintEntry[] = declared
    ? [declared]
    : fingerprintModulesForAdapter(inputs.adapter);
  const [first] = entries;
  if (first) {
    let entry = first;
    let fingerprint: Awaited<ReturnType<typeof loadAdapterFingerprint>> =
      "missing";
    for (const candidate of entries) {
      entry = candidate;
      fingerprint = await loadAdapterFingerprint(cwd, candidate);
      if (fingerprint !== "missing") break;
    }
    if (fingerprint === "missing") {
      return embedRecorded(
        `fingerprint.json records the ${inputs.adapter} build adapter, but ${first.packageName} is not installed. Run \`npx hot-updater fingerprint create\`.`,
      );
    }
    if (!fingerprint) {
      return embedRecorded(
        `The installed ${entry.packageName} does not export ${entry.exportName}; update it to compute the fingerprint at build time.`,
      );
    }
    return { hash: (await fingerprint(cwd, options)).hash, recorded };
  }
  if (
    inputs.adapter === defaultReactNativeFingerprintId &&
    canComputeDefaultReactNativeRecord(cwd)
  ) {
    return {
      hash: (await computeDefaultReactNativeFingerprint(cwd, options)).hash,
      recorded,
    };
  }
  return embedRecorded(
    `The "${inputs.adapter}" build adapter's fingerprint needs hot-updater.config.ts.`,
  );
};
