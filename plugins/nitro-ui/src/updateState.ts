import type { PersistedSelectionReceipt } from "@hot-updater/protocol";

export interface ManifestAsset {
  fileHash: string;
  signature?: string;
}

/** The running bundle's manifest.json: its artifact ID and each file's hash. */
export interface Manifest {
  bundleId: string;
  assets: Record<string, ManifestAsset>;
}

export type ActiveUpdateSelection = Pick<
  PersistedSelectionReceipt,
  "kind" | "releaseId" | "bundleId" | "channel"
>;

/** The release the next launch runs, the last stable one, and whether the next launch awaits verification. */
export interface ActiveUpdateState {
  readonly activeSelection: ActiveUpdateSelection | null;
  readonly stableSelection: ActiveUpdateSelection | null;
  readonly verificationPending: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function parse(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function readAssets(value: unknown): Manifest["assets"] {
  if (!isRecord(value)) return {};
  const assets: Manifest["assets"] = {};
  for (const [key, entry] of Object.entries(value)) {
    const path = key.trim();
    if (!path || !isRecord(entry)) continue;
    const { fileHash, signature } = entry;
    if (typeof fileHash !== "string" || !fileHash.trim()) continue;
    assets[path] = {
      fileHash: fileHash.trim(),
      ...(typeof signature === "string" && signature.trim()
        ? { signature: signature.trim() }
        : {}),
    };
  }
  return assets;
}

/**
 * Reads native's manifest JSON as React Native does: a missing or invalid
 * manifest has no assets and the running artifact's ID.
 */
export function readManifest(json: string, runningBundleId: string): Manifest {
  const value = parse(json);
  if (!isRecord(value)) return { bundleId: runningBundleId, assets: {} };
  const { bundleId } = value;
  return {
    bundleId:
      typeof bundleId === "string" && bundleId.trim()
        ? bundleId.trim()
        : runningBundleId,
    assets: readAssets(value.assets),
  };
}

function readSelection(value: unknown): ActiveUpdateSelection | null {
  if (!isRecord(value)) return null;
  const { kind, releaseId, bundleId, channel } = value;
  if (
    (kind !== "BUNDLE" && kind !== "BUILTIN") ||
    typeof bundleId !== "string" ||
    typeof channel !== "string"
  )
    return null;
  return {
    kind,
    releaseId: typeof releaseId === "string" ? releaseId : null,
    bundleId,
    channel,
  };
}

/** Reads native's state JSON into the selections React Native reports. */
export function readActiveUpdateState(json: string): ActiveUpdateState {
  const value = parse(json);
  const state = isRecord(value) ? value : {};
  return {
    activeSelection: readSelection(state.activeSelection),
    stableSelection: readSelection(state.stableSelection),
    verificationPending: state.verificationPending === true,
  };
}
