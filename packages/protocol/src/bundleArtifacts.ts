import {
  DEFAULT_PATCH_ALGORITHM,
  SUPPORTED_PATCH_ALGORITHMS,
  type Bundle,
  type BundlePatchArtifact,
  type PatchAlgorithm,
} from "./types";

const BROTLI_PATCH_URI_SUFFIX = ".bsdiff.br";

export const getManifestStorageUri = (
  bundle: Pick<Bundle, "manifestStorageUri">,
) => bundle.manifestStorageUri;

export const getManifestFileHash = (bundle: Pick<Bundle, "manifestFileHash">) =>
  bundle.manifestFileHash;

export const getAssetBaseStorageUri = (
  bundle: Pick<Bundle, "assetBaseStorageUri">,
) => bundle.assetBaseStorageUri;

export const isPatchAlgorithm = (value: unknown): value is PatchAlgorithm =>
  typeof value === "string" &&
  (SUPPORTED_PATCH_ALGORITHMS as readonly string[]).includes(value);

/**
 * Infers the patch algorithm from a storage URI when no explicit algorithm is
 * stored on the row: `*.bsdiff.br` is Brotli (`bsdiff-brotli`), everything else
 * is legacy bzip2 (`bsdiff`).
 */
export const inferPatchAlgorithmFromUri = (
  patchStorageUri: string,
): PatchAlgorithm => {
  let pathname = patchStorageUri;
  try {
    pathname = new URL(patchStorageUri).pathname;
  } catch {
    pathname = patchStorageUri.split(/[?#]/, 1)[0] ?? patchStorageUri;
  }
  return pathname.toLowerCase().endsWith(BROTLI_PATCH_URI_SUFFIX)
    ? "bsdiff-brotli"
    : DEFAULT_PATCH_ALGORITHM;
};

export const getPatchAlgorithm = (
  patch: Pick<BundlePatchArtifact, "algorithm" | "patchStorageUri">,
): PatchAlgorithm =>
  isPatchAlgorithm(patch.algorithm)
    ? patch.algorithm
    : inferPatchAlgorithmFromUri(patch.patchStorageUri);

const isBundlePatchArtifact = (
  value: unknown,
): value is BundlePatchArtifact => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  const candidate = value as Record<string, unknown>;

  return (
    (candidate.algorithm === undefined ||
      isPatchAlgorithm(candidate.algorithm)) &&
    typeof candidate.baseBundleId === "string" &&
    typeof candidate.baseFileHash === "string" &&
    typeof candidate.patchFileHash === "string" &&
    typeof candidate.patchStorageUri === "string"
  );
};

const readBundlePatchArray = (
  patches: Bundle["patches"] | null | undefined,
): BundlePatchArtifact[] => {
  if (!Array.isArray(patches)) {
    return [];
  }

  return patches.filter(isBundlePatchArtifact);
};

export const getBundlePatches = (
  bundle: Pick<Bundle, "patches">,
): BundlePatchArtifact[] => {
  const patches = readBundlePatchArray(bundle.patches);

  const seenBaseBundleIds = new Set<string>();

  return patches.filter((patch) => {
    if (seenBaseBundleIds.has(patch.baseBundleId)) {
      return false;
    }

    seenBaseBundleIds.add(patch.baseBundleId);
    return true;
  });
};

export const getBundlePatch = (
  bundle: Pick<Bundle, "patches">,
  baseBundleId: string,
) => {
  return (
    getBundlePatches(bundle).find(
      (patch) => patch.baseBundleId === baseBundleId,
    ) ?? null
  );
};

const getPrimaryPatch = (bundle: Pick<Bundle, "patches">) => {
  return getBundlePatches(bundle)[0] ?? null;
};

export const getPatchBaseBundleId = (bundle: Pick<Bundle, "patches">) =>
  getPrimaryPatch(bundle)?.baseBundleId ?? null;

export const getPatchBaseFileHash = (bundle: Pick<Bundle, "patches">) =>
  getPrimaryPatch(bundle)?.baseFileHash ?? null;

export const getPatchFileHash = (bundle: Pick<Bundle, "patches">) =>
  getPrimaryPatch(bundle)?.patchFileHash ?? null;

export const getPatchStorageUri = (bundle: Pick<Bundle, "patches">) =>
  getPrimaryPatch(bundle)?.patchStorageUri ?? null;
