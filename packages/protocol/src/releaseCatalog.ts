import {
  isCohortEligibleForUpdate,
  isCustomCohort,
  normalizeCohortValue,
  normalizeRolloutCohortCount,
  NUMERIC_COHORT_SIZE,
} from "./rollout";

export const RELEASE_CATALOG_SCHEMA_VERSION = 1 as const;
export const RELEASE_CATALOG_FALLBACK_POLICY =
  "BUILTIN_IF_ACTIVE_INELIGIBLE" as const;
export const MAX_CRASHED_BUNDLES = 10;
export const MAX_TARGET_COHORTS_PER_RELEASE = 100;
export const MAX_DISTINCT_TARGET_COHORTS_PER_SCOPE = 512;
export const MAX_COMPILED_CATALOG_BYTES = 256 * 1024;

export type ReleaseKind = "BUNDLE";
export type ReleaseStrategy = "APP_VERSION" | "FINGERPRINT";
export type ReleaseOperation = "DEPLOY" | "PROMOTE" | "ROLLBACK";
export type SelectionKind = ReleaseKind | "BUILTIN";

/**
 * The wire format of an opaque native compatibility key: 1 to 128 ASCII
 * letters, digits, `.`, `_`, `:`, or `-`. The adapter and SDK own the key's
 * derivation. The protocol validates its shape but does not interpret it.
 * A malformed descriptor key invalidates the catalog, and the server
 * refuses a release that specifies one.
 */
export const NATIVE_COMPATIBILITY_KEY_PATTERN = /^[0-9A-Za-z._:-]{1,128}$/;

/** Whether `value` is a native target in `NATIVE_COMPATIBILITY_KEY_PATTERN`'s form. */
export const isNativeCompatibilityKey = (value: unknown): value is string =>
  typeof value === "string" && NATIVE_COMPATIBILITY_KEY_PATTERN.test(value);

/**
 * Compare the release's requirement with the running binary's key. An absent
 * requirement adds no restriction. Otherwise the keys must match exactly,
 * including case. A missing device key cannot satisfy a requirement.
 */
export const isNativeCompatibilityKeyRunnable = (
  releaseNativeCompatibilityKey: string | null | undefined,
  deviceNativeCompatibilityKey: string | null | undefined,
): boolean =>
  releaseNativeCompatibilityKey === undefined ||
  releaseNativeCompatibilityKey === null ||
  releaseNativeCompatibilityKey === deviceNativeCompatibilityKey;

export interface Release {
  readonly id: string;
  readonly revision: number;
  readonly channelId: string;
  readonly platform: "ios" | "android";
  readonly kind: ReleaseKind;
  readonly bundleId: string | null;
  readonly strategy: ReleaseStrategy;
  readonly targetAppVersion: string | null;
  readonly fingerprintHash: string | null;
  readonly enabled: boolean;
  readonly shouldForceUpdate: boolean;
  readonly message: string | null;
  readonly rolloutCohortCount: number;
  readonly targetCohorts: readonly string[];
  readonly operation: ReleaseOperation;
  readonly sourceReleaseId: string | null;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
  /**
   * The release's label, `v<label>` in the CLI and the Console: sequential
   * per channel and platform, never changed or reused. Null or left out
   * until the database assigns one.
   */
  readonly label?: number | null;
  /**
   * The opaque native compatibility key required by this release's bundle.
   * Null or absent adds no restriction within the existing release scope.
   */
  readonly nativeCompatibilityKey?: string | null;
}

export interface ReleaseCatalogDescriptor {
  readonly releaseId: string;
  readonly kind: ReleaseKind;
  readonly bundleId: string | null;
  readonly rolloutCohortCount: number;
  readonly targetCohorts: readonly string[];
  readonly shouldForceUpdate: boolean;
  readonly message: string | null;
  /**
   * The release's label, when it has one. Optional on the wire: a server
   * before labels, or a catalog too large to carry them, leaves it out, and
   * clients read a missing or malformed one as none.
   */
  readonly label?: number;
  /**
   * The native target the release requires, in `NATIVE_COMPATIBILITY_KEY_PATTERN`'s
   * form: present only when the release has one. A device selects the
   * release only when its own native target is the same, and a device
   * without one never selects it.
   */
  readonly nativeCompatibilityKey?: string;
}

export interface ReleaseCatalog {
  readonly schemaVersion: typeof RELEASE_CATALOG_SCHEMA_VERSION;
  readonly catalogId: string;
  readonly scopeKey: string;
  readonly generation: number;
  readonly catalogHash: string;
  readonly fallbackPolicy: typeof RELEASE_CATALOG_FALLBACK_POLICY;
  /** Release descriptors ordered newest first. */
  readonly releases: readonly ReleaseCatalogDescriptor[];
  /**
   * Enabled compatible Releases ordered newest first, where a device keeps its
   * active Release or rolls back to the newest Release before it that its
   * cohort is eligible for.
   */
  readonly rollbackReleases: readonly ReleaseCatalogDescriptor[];
}

export interface CatalogHighWater {
  readonly generation: number;
  readonly catalogHash: string;
}

export interface PersistedSelectionReceipt {
  readonly kind: SelectionKind;
  readonly releaseId: string | null;
  readonly bundleId: string;
  readonly catalogId: string | null;
  readonly scopeKey: string | null;
  readonly generation: number | null;
  readonly catalogHash: string | null;
  readonly channel: string;
  readonly selectionContextHash: string | null;
  /**
   * The selected release's label, which native keeps with the receipt so the
   * app reads it after a restart and offline. Left out or null for the
   * built-in bundle, a release without one, and native built from an SDK
   * before labels, which drops it.
   */
  readonly label?: number | null;
}

export interface ReleaseSelectionInput {
  readonly builtInBundleId: string;
  readonly currentBundleId: string;
  readonly activeReleaseId?: string | null;
  /**
   * The Release of the bundle the app is running, which differs from
   * `activeReleaseId` while a newer bundle is staged for the next launch.
   * Defaults to `activeReleaseId`; null compares by `currentBundleId`.
   */
  readonly runningReleaseId?: string | null;
  /**
   * The selection floor: the built-in bundle's ID (MIN_BUNDLE_ID), or the
   * nil UUID when bundles older than it may be selected.
   */
  readonly minBundleId: string;
  readonly cohort: string | null | undefined;
  readonly crashedBundleIds: readonly string[];
  /**
   * The native target of the running binary, or null (the default) when it
   * has none: only releases without a native target, or with this one, are
   * candidates, for an update, the active release, a rollback, and the
   * forced releases an update passes.
   */
  readonly nativeCompatibilityKey?: string | null;
}

export interface ReleaseSelectionContextInput {
  readonly activeBundleId?: string | null;
  readonly activeReleaseId?: string | null;
  readonly cohort: string | null | undefined;
  /**
   * The selection floor: the built-in bundle's ID (MIN_BUNDLE_ID), or the
   * nil UUID when bundles older than it may be selected.
   */
  readonly minBundleId: string;
  readonly strategy: ReleaseStrategy;
  readonly strategyValue: string;
  readonly crashedBundleIds: readonly string[];
}

const hashSelectionContext = (value: string): string => {
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;

  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193);
    second = Math.imul(second ^ code, 0x85ebca6b);
  }

  return `v1:${(first >>> 0).toString(16).padStart(8, "0")}${(second >>> 0)
    .toString(16)
    .padStart(8, "0")}`;
};

export function createReleaseSelectionContextHash(
  input: ReleaseSelectionContextInput,
): string {
  const crashedBundleIds = [...new Set(input.crashedBundleIds)]
    .sort()
    .slice(0, MAX_CRASHED_BUNDLES);
  const canonical = JSON.stringify({
    activeBundleId: input.activeBundleId ?? null,
    activeReleaseId: input.activeReleaseId ?? null,
    cohort: normalizeCohortValue(input.cohort ?? ""),
    crashedBundleIds,
    // The key predates the rename: receipts keep this hash, and JavaScript
    // and native from other patches hash the same JSON.
    // oxlint-disable-next-line hot-updater/id-naming -- frozen hash key
    minimumReleaseId: input.minBundleId,
    selectorSchemaVersion: RELEASE_CATALOG_SCHEMA_VERSION,
    strategy: input.strategy,
    strategyValue: input.strategyValue,
  });
  return hashSelectionContext(canonical);
}

export type DesiredRelease = {
  readonly kind: SelectionKind;
  readonly releaseId: string | null;
  readonly bundleId: string;
  readonly release: ReleaseCatalogDescriptor | null;
  readonly status: "UPDATE" | "ROLLBACK";
  /**
   * Whether the device must apply this transition immediately: every rollback,
   * and an update when a forced Release the device's cohort was eligible for
   * lies after the running bundle's Release, up to and including the selected
   * Release. Skipping past a forced Release, or staging a newer one before
   * it was forced, does not drop its requirement.
   */
  readonly shouldForceUpdate: boolean;
};

export function isReleaseEligibleForCohort(
  release: Pick<
    ReleaseCatalogDescriptor,
    "releaseId" | "rolloutCohortCount" | "targetCohorts"
  >,
  cohort: string | null | undefined,
): boolean {
  if (
    isCohortEligibleForUpdate(
      release.releaseId,
      cohort,
      release.rolloutCohortCount,
      release.targetCohorts,
    )
  ) {
    return true;
  }

  return (
    cohort !== null &&
    cohort !== undefined &&
    isCustomCohort(normalizeCohortValue(cohort)) &&
    normalizeRolloutCohortCount(release.rolloutCohortCount) ===
      NUMERIC_COHORT_SIZE
  );
}

export function selectDesiredRelease(
  catalog: ReleaseCatalog,
  input: ReleaseSelectionInput,
): DesiredRelease | null {
  const crashedBundleIds = new Set(input.crashedBundleIds);
  const activeReleaseId = input.activeReleaseId ?? null;
  const hasActiveBundle = input.currentBundleId !== input.builtInBundleId;
  const deviceNativeCompatibilityKey = input.nativeCompatibilityKey ?? null;

  // A release this binary can't run is no candidate anywhere: selection
  // goes on exactly as if the catalog didn't hold it.
  const isRunnable = (release: ReleaseCatalogDescriptor): boolean =>
    isNativeCompatibilityKeyRunnable(
      release.nativeCompatibilityKey,
      deviceNativeCompatibilityKey,
    );

  const isSafeBundleRelease = (
    release: ReleaseCatalogDescriptor,
  ): release is ReleaseCatalogDescriptor & { readonly bundleId: string } =>
    release.bundleId !== null &&
    !crashedBundleIds.has(release.bundleId) &&
    release.bundleId >= input.minBundleId &&
    isRunnable(release);

  // When migrating a bare bundle (`activeReleaseId === null`), resolve its
  // Release from the runnable spine so a newer Release that reuses an older
  // bundleId is not skipped on the first check and selected on the next.
  const effectiveActiveReleaseId =
    activeReleaseId ??
    (hasActiveBundle
      ? (catalog.rollbackReleases.find(
          (release) =>
            release.bundleId === input.currentBundleId &&
            isSafeBundleRelease(release) &&
            isReleaseEligibleForCohort(release, input.cohort),
        )?.releaseId ??
        catalog.rollbackReleases.find(
          (release) =>
            release.bundleId === input.currentBundleId && isRunnable(release),
        )?.releaseId ??
        null)
      : null);

  const runningReleaseId =
    input.runningReleaseId === undefined
      ? activeReleaseId
      : input.runningReleaseId;
  const effectiveRunningReleaseId =
    input.runningReleaseId === undefined
      ? effectiveActiveReleaseId
      : input.runningReleaseId;
  const isNewerThanRunning = (release: ReleaseCatalogDescriptor): boolean =>
    effectiveRunningReleaseId !== null
      ? release.releaseId > effectiveRunningReleaseId
      : release.bundleId !== null && release.bundleId > input.currentBundleId;
  // `releases` keeps only the newest few Bundles, so the forced Releases an
  // update carries the device past are read from the complete spine. A forced
  // Release of the running bundle is already satisfied, and one below the
  // native floor is older than what the binary ships.
  const passesForcedRelease = (selected: ReleaseCatalogDescriptor): boolean =>
    [selected, ...catalog.rollbackReleases].some(
      (passed) =>
        passed.shouldForceUpdate &&
        isRunnable(passed) &&
        passed.bundleId !== null &&
        passed.bundleId >= input.minBundleId &&
        passed.bundleId !== input.currentBundleId &&
        passed.releaseId <= selected.releaseId &&
        isNewerThanRunning(passed) &&
        isReleaseEligibleForCohort(passed, input.cohort),
    );

  const desiredBundle = (
    release: ReleaseCatalogDescriptor & { readonly bundleId: string },
    status: "UPDATE" | "ROLLBACK",
  ): DesiredRelease => ({
    bundleId: release.bundleId,
    kind: "BUNDLE",
    release,
    releaseId: release.releaseId,
    shouldForceUpdate: status === "ROLLBACK" || passesForcedRelease(release),
    status,
  });

  for (const release of catalog.releases) {
    if (
      !isReleaseEligibleForCohort(release, input.cohort) ||
      !isSafeBundleRelease(release)
    ) {
      continue;
    }

    if (
      (effectiveActiveReleaseId !== null &&
        release.releaseId <= effectiveActiveReleaseId) ||
      (effectiveActiveReleaseId === null &&
        hasActiveBundle &&
        release.bundleId <= input.currentBundleId)
    ) {
      // Never skip past the newest safe, eligible frontier Release to pick an
      // older Release: the next check would immediately advance to this one.
      break;
    }

    return desiredBundle(release, "UPDATE");
  }

  if (activeReleaseId !== null || hasActiveBundle) {
    const { rollbackReleases } = catalog;
    // Match only a safe, cohort-eligible Release for `current`: when
    // `activeReleaseId` is null, a newer ineligible Release of the same bundle
    // must not shadow an eligible one and force a rollback-then-update cycle.
    const current =
      effectiveActiveReleaseId === null
        ? undefined
        : rollbackReleases.find(
            (release) =>
              release.releaseId === effectiveActiveReleaseId &&
              isSafeBundleRelease(release) &&
              isReleaseEligibleForCohort(release, input.cohort),
          );
    if (current !== undefined && isSafeBundleRelease(current)) {
      return desiredBundle(current, "UPDATE");
    }

    // Only a Release the device's cohort is eligible for: an ineligible one
    // would stop being `current` on the next check and roll back again.
    const rollback = rollbackReleases.find(
      (release) =>
        isSafeBundleRelease(release) &&
        isReleaseEligibleForCohort(release, input.cohort) &&
        (effectiveActiveReleaseId !== null
          ? release.releaseId < effectiveActiveReleaseId
          : release.bundleId < input.currentBundleId),
    );
    if (rollback !== undefined && isSafeBundleRelease(rollback)) {
      return desiredBundle(rollback, "ROLLBACK");
    }

    const hasStagedRelease =
      activeReleaseId !== null && runningReleaseId !== activeReleaseId;
    if (input.currentBundleId <= input.minBundleId && !hasStagedRelease) {
      return null;
    }
  }

  if (catalog.fallbackPolicy !== RELEASE_CATALOG_FALLBACK_POLICY) {
    return null;
  }

  return {
    bundleId: input.builtInBundleId,
    kind: "BUILTIN",
    release: null,
    releaseId: null,
    shouldForceUpdate: true,
    status: "ROLLBACK",
  };
}

export type CatalogAcceptance =
  | {
      readonly accepted: true;
      readonly shouldAdvanceHighWater: boolean;
    }
  | {
      readonly accepted: false;
      readonly reason: "STALE_GENERATION" | "GENERATION_HASH_MISMATCH";
    };

export function assessCatalogAcceptance(
  incoming: CatalogHighWater,
  highestSeen: CatalogHighWater | null,
): CatalogAcceptance {
  if (highestSeen === null) {
    return { accepted: true, shouldAdvanceHighWater: true };
  }

  if (incoming.generation < highestSeen.generation) {
    return { accepted: false, reason: "STALE_GENERATION" };
  }

  if (
    incoming.generation === highestSeen.generation &&
    incoming.catalogHash !== highestSeen.catalogHash
  ) {
    return { accepted: false, reason: "GENERATION_HASH_MISMATCH" };
  }

  return {
    accepted: true,
    shouldAdvanceHighWater: incoming.generation > highestSeen.generation,
  };
}

export type ReleaseTransitionAuthorization =
  | {
      readonly authorized: true;
      readonly reason:
        | "FIRST_AUTHENTICATED_SELECTION"
        | "NEWER_POLICY"
        | "CONTEXT_RESELECTION"
        | "EXPLICIT_SCOPE_SWITCH";
    }
  | {
      readonly authorized: false;
      readonly reason:
        | "BACKWARD_NOT_AUTHORIZED"
        | "EMPTY_TARGET_SCOPE"
        | "STALE_GENERATION"
        | "UNSOLICITED_SCOPE";
    };

export function authorizeReleaseTransition(input: {
  readonly active: PersistedSelectionReceipt | null;
  readonly desired: PersistedSelectionReceipt;
  readonly explicitScopeSwitch: boolean;
}): ReleaseTransitionAuthorization {
  const { active, desired, explicitScopeSwitch } = input;

  if (
    active === null ||
    active.scopeKey === null ||
    active.generation === null
  ) {
    if (
      explicitScopeSwitch &&
      (desired.releaseId === null || desired.kind === "BUILTIN")
    ) {
      return { authorized: false, reason: "EMPTY_TARGET_SCOPE" };
    }
    return { authorized: true, reason: "FIRST_AUTHENTICATED_SELECTION" };
  }

  if (
    desired.catalogId !== active.catalogId ||
    desired.scopeKey !== active.scopeKey
  ) {
    if (!explicitScopeSwitch) {
      return { authorized: false, reason: "UNSOLICITED_SCOPE" };
    }
    if (desired.releaseId === null || desired.kind === "BUILTIN") {
      return { authorized: false, reason: "EMPTY_TARGET_SCOPE" };
    }
    return { authorized: true, reason: "EXPLICIT_SCOPE_SWITCH" };
  }

  if (desired.generation === null || desired.generation < active.generation) {
    return { authorized: false, reason: "STALE_GENERATION" };
  }

  if (desired.generation > active.generation) {
    return { authorized: true, reason: "NEWER_POLICY" };
  }

  if (desired.selectionContextHash !== active.selectionContextHash) {
    return { authorized: true, reason: "CONTEXT_RESELECTION" };
  }

  return { authorized: false, reason: "BACKWARD_NOT_AUTHORIZED" };
}
