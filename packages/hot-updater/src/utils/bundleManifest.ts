import fs from "fs/promises";
import path from "path";

import { isManifestAssetPath } from "@hot-updater/plugin-core";
import type { ManifestArchive } from "@hot-updater/protocol";

import { getFileHashFromFile } from "./getFileHash";

const MANIFEST_HASH_CONCURRENCY = 8;

export interface Manifest {
  bundleId: string;
  entryFile?: string;
  /**
   * The native target the bundle requires, the build adapter's: a device
   * whose own native target differs can refuse the bundle before it
   * downloads its files. Bundle signing covers it with the manifest.
   */
  nativeCompatibilityKey?: string;
  assets: Record<string, ManifestAsset>;
  archive?: ManifestArchive;
}

export interface ManifestAsset {
  byteSize?: number;
  downloadByteSize?: number;
  downloadFileHash?: string;
  fileHash: string;
  signature?: string;
}

export const writeBundleManifestFile = async ({
  buildPath,
  manifest,
}: {
  buildPath: string;
  manifest: Manifest;
}) => {
  const manifestPath = path.join(buildPath, "manifest.json");

  await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  return manifestPath;
};

const mapWithConcurrency = async <T, R>(
  items: T[],
  concurrency: number,
  task: (item: T) => Promise<R>,
) => {
  let nextIndex = 0;
  const results: R[] = [];
  results.length = items.length;
  const workerCount = Math.min(concurrency, items.length);

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const itemIndex = nextIndex;
        nextIndex += 1;
        results[itemIndex] = await task(items[itemIndex]!);
      }
    }),
  );

  return results;
};

export const createBundleManifest = async ({
  bundleId,
  entryFile,
  hashConcurrency = MANIFEST_HASH_CONCURRENCY,
  nativeCompatibilityKey,
  signFileHash,
  targetFiles,
}: {
  bundleId: string;
  entryFile?: string;
  hashConcurrency?: number;
  nativeCompatibilityKey?: string;
  signFileHash?: (fileHash: string) => Promise<string>;
  targetFiles: { path: string; name: string }[];
}): Promise<Manifest> => {
  if (
    entryFile !== undefined &&
    (!isManifestAssetPath(entryFile) ||
      !targetFiles.some(({ name }) => name === entryFile))
  ) {
    throw new Error(
      `The build adapter's entry file is not a deployable output: ${entryFile}`,
    );
  }
  if (!Number.isInteger(hashConcurrency) || hashConcurrency < 1) {
    throw new Error("Manifest hash concurrency must be a positive integer");
  }

  const assets = Object.fromEntries(
    await mapWithConcurrency(
      [...targetFiles].sort((left, right) =>
        left.name.localeCompare(right.name),
      ),
      hashConcurrency,
      async (target) => {
        const fileHash = await getFileHashFromFile(target.path);
        const signature = signFileHash
          ? await signFileHash(fileHash)
          : undefined;

        return [
          target.name,
          {
            byteSize: (await fs.stat(target.path)).size,
            fileHash,
            ...(signature ? { signature } : {}),
          },
        ] as const;
      },
    ),
  );

  return {
    bundleId,
    ...(entryFile !== undefined && { entryFile }),
    ...(nativeCompatibilityKey !== undefined && { nativeCompatibilityKey }),
    assets,
  };
};

export const writeBundleManifest = async ({
  buildPath,
  bundleId,
  entryFile,
  hashConcurrency,
  signFileHash,
  targetFiles,
}: {
  buildPath: string;
  bundleId: string;
  entryFile?: string;
  hashConcurrency?: number;
  signFileHash?: (fileHash: string) => Promise<string>;
  targetFiles: { path: string; name: string }[];
}) => {
  const manifest = await createBundleManifest({
    bundleId,
    entryFile,
    hashConcurrency,
    signFileHash,
    targetFiles,
  });
  const manifestPath = await writeBundleManifestFile({ buildPath, manifest });

  return {
    manifest,
    manifestPath,
  };
};
