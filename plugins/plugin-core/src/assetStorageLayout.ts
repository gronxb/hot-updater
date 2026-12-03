import {
  getContentAddressedAssetStoragePath,
  isContentAddressedAssetFileHash,
} from "./contentAddressedAssets";
import { createStorageKeyBuilder } from "./createStorageKeyBuilder";
import { createStorageUri, parseStorageUri } from "./parseStorageUri";

/** An adapter's entry must name a file inside the OTA asset tree. */
export const isManifestAssetPath = (value: unknown): value is string => {
  if (
    typeof value !== "string" ||
    /^(?:manifest\.json|bundle\.tar\.br)$/iu.test(value)
  ) {
    return false;
  }
  // Portable relative paths also exclude Windows device names and alternate data streams.
  return value
    .split("/")
    .every(
      (part) =>
        part.length > 0 &&
        !/[ .]$/u.test(part) &&
        !/[<>:"\\|?*\p{Cc}]/u.test(part) &&
        !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(part),
    );
};

/** Earlier manifests identify their patch entry by one unambiguous .bundle file. */
export const resolveManifestEntryFile = (manifest: {
  entryFile?: unknown;
  assets: Readonly<Record<string, unknown>>;
}): string | null => {
  if (Object.hasOwn(manifest, "entryFile")) {
    const entry = manifest.entryFile;
    return isManifestAssetPath(entry) && Object.hasOwn(manifest.assets, entry)
      ? entry
      : null;
  }
  const entries = Object.keys(manifest.assets).filter((name) =>
    name.endsWith(".bundle"),
  );
  return entries.length === 1 && isManifestAssetPath(entries[0])
    ? entries[0]
    : null;
};

export const isBrotliManifestAssetPath = (assetPath: string) =>
  /(^|\/)index\.[^/]+\.bundle$/.test(assetPath.replace(/\\/g, "/"));

export const getManifestAssetDownloadPath = (assetPath: string) =>
  isBrotliManifestAssetPath(assetPath) ? `${assetPath}.br` : assetPath;

export const createStorageUriWithRelativePath = ({
  baseStorageUri,
  relativePath,
}: {
  baseStorageUri: string;
  relativePath: string;
}) => {
  const protocol = new URL(baseStorageUri).protocol.replace(":", "");
  const parsed = parseStorageUri(baseStorageUri, protocol);
  const childKey = createStorageKeyBuilder(undefined)(relativePath);
  if (!childKey) {
    throw new Error("Relative storage key must not be empty.");
  }
  return createStorageUri({
    protocol: parsed.protocol,
    bucket: parsed.bucket,
    key: createStorageKeyBuilder(parsed.key)(childKey),
  });
};

export const replaceStorageUriKeySuffix = ({
  storageUri,
  keySuffix,
  replacement,
}: {
  storageUri: string;
  keySuffix: string;
  replacement: string;
}) => {
  const protocol = new URL(storageUri).protocol.replace(":", "");
  const parsed = parseStorageUri(storageUri, protocol);
  const normalizedSuffix = createStorageKeyBuilder(undefined)(keySuffix);
  const normalizedReplacement = createStorageKeyBuilder(undefined)(replacement);
  if (!normalizedSuffix || !normalizedReplacement) {
    throw new Error(
      "Storage URI key suffix and replacement must not be empty.",
    );
  }
  const keySegments = parsed.key.split("/");
  const suffixSegments = normalizedSuffix.split("/");
  const suffixOffset = keySegments.length - suffixSegments.length;
  if (
    suffixOffset < 0 ||
    suffixSegments.some(
      (segment, index) => keySegments[suffixOffset + index] !== segment,
    )
  ) {
    throw new Error("Storage URI key does not end with the expected suffix.");
  }
  const prefix = keySegments.slice(0, suffixOffset).join("/");
  return createStorageUri({
    protocol: parsed.protocol,
    bucket: parsed.bucket,
    key: createStorageKeyBuilder(prefix)(normalizedReplacement),
  });
};

export const resolveManifestAssetStorageFileHash = ({
  downloadFileHash,
  fileHash,
}: {
  downloadFileHash?: unknown;
  fileHash: string;
}) =>
  isContentAddressedAssetFileHash(downloadFileHash)
    ? downloadFileHash
    : fileHash;

export const getManifestAssetStoragePath = ({
  assetPath,
  downloadFileHash,
  fileHash,
}: {
  assetPath: string;
  downloadFileHash?: unknown;
  fileHash: string;
}) =>
  getContentAddressedAssetStoragePath({
    assetPath,
    fileHash: resolveManifestAssetStorageFileHash({
      downloadFileHash,
      fileHash,
    }),
  });

export const resolveManifestAssetStorageUri = ({
  assetBaseStorageUri,
  assetPath,
  downloadFileHash,
  fileHash,
}: {
  assetBaseStorageUri: string;
  assetPath: string;
  downloadFileHash?: unknown;
  fileHash: string;
}) =>
  createStorageUriWithRelativePath({
    baseStorageUri: assetBaseStorageUri,
    relativePath: getManifestAssetStoragePath({
      assetPath,
      downloadFileHash,
      fileHash,
    }),
  });
