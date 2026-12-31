export function inferPatchAssetPathFromStorageUri({
  baseBundleId,
  patchFileHash,
  patchStorageUri,
}: {
  baseBundleId: string;
  patchFileHash: string;
  patchStorageUri: string;
}) {
  let pathname: string;
  try {
    pathname = new URL(patchStorageUri).pathname;
  } catch {
    return null;
  }

  const segments = pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    });
  const patchesIndex = segments.findIndex(
    (segment, index) =>
      segment === "patches" && segments[index + 1] === baseBundleId,
  );
  if (patchesIndex === -1) {
    return null;
  }

  // patches/<baseBundleId>/<patchFileHash>/<asset path>.bsdiff[.br]
  if (segments[patchesIndex + 2] !== patchFileHash) {
    return null;
  }
  const patchPath = segments.slice(patchesIndex + 3).join("/");
  if (patchPath.endsWith(".bsdiff.br")) {
    return patchPath.slice(0, -".bsdiff.br".length);
  }
  return patchPath.endsWith(".bsdiff")
    ? patchPath.slice(0, -".bsdiff".length)
    : null;
}
