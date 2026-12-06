import {
  bundleToPatchRows,
  bundleToRow,
  createUUIDv7After,
  DatabaseBundleNotFoundError,
  isUUIDv7,
  ReleaseCatalogMutationError,
  ReleaseManagementError,
  rowToBundle,
  type ChannelRow,
  type Deployment,
  type HotUpdaterCoreApi,
  type ReleaseCatalogMutationResult,
  type ReleaseCatalogScope,
  type ReleasePolicyPatch,
  type ReleaseRow,
  type ReleaseTarget,
  DatabaseConstraintError,
  DatabaseRowReferencedError,
} from "@hot-updater/plugin-core";
import {
  createReleaseCatalogScopeKey,
  decodeChannelKey,
  encodeChannelKey,
  isNativeCompatibilityKey,
} from "@hot-updater/protocol";

import {
  fillLabels,
  pendingLabelPairs,
  probeLabelSchema,
  writeWithLabels,
} from "./labels";
import { isBuiltInBundle, refuseSandboxPatchBase } from "./nativeBuilds";
import {
  toBundleRow,
  toCatalogRow,
  toReleaseRow,
  type CoreDatabase,
} from "./reads";
import {
  changeRelease,
  changeReleases,
  catalogRowScope,
  preflightRebuild,
  readCatalog,
  rebuildScope,
  type ReleaseChangeResult,
} from "./releases";
import {
  deleteBundle,
  deleteChannel,
  insertChannel,
  replaceBundlePatches,
  updateBundle,
  type CoreTransaction,
} from "./writes";

type CoreOperations = Pick<
  HotUpdaterCoreApi,
  | "deploy"
  | "updateReleasePolicy"
  | "preflightReleasePolicy"
  | "deleteRelease"
  | "promoteRelease"
  | "rebuildReleaseCatalog"
  | "fillReleaseLabels"
  | "preflightReleaseCatalogRebuild"
  | "ensureChannel"
  | "deleteChannel"
  | "updateBundle"
  | "deleteBundles"
>;

const CATALOG_PAGE = 100;

/** Carries a preflight's result out of the transaction it stops, so nothing is written. */
class Preflight<T> extends Error {
  constructor(readonly result: T) {
    super("preflight");
  }
}

const dryRun = async <T>(
  db: CoreDatabase,
  read: (tx: CoreTransaction) => Promise<T>,
): Promise<T> => {
  try {
    await db.transaction(async (tx) => {
      throw new Preflight(await read(tx));
    });
  } catch (error) {
    if (error instanceof Preflight) return error.result as T;
    throw error;
  }
  throw new Error("A preflight transaction returned without its result.");
};

/** A channel's catalog scope for a platform, and a fingerprint when it has one. */
const scopeOf = (
  channel: ChannelRow,
  platform: "ios" | "android",
  fingerprintHash: string | null,
): ReleaseCatalogScope => {
  const channelKey = encodeChannelKey(channel.name);
  return fingerprintHash === null
    ? {
        channelId: channel.id,
        channelName: channel.name,
        fingerprintHash,
        platform,
        scopeKey: createReleaseCatalogScopeKey({
          channelKey,
          platform,
          strategy: "APP_VERSION",
        }),
        strategy: "APP_VERSION",
      }
    : {
        channelId: channel.id,
        channelName: channel.name,
        fingerprintHash,
        platform,
        scopeKey: createReleaseCatalogScopeKey({
          channelKey,
          fingerprintHash,
          platform,
          strategy: "FINGERPRINT",
        }),
        strategy: "FINGERPRINT",
      };
};

/** A release and its scope, checked against the revision the caller saw. */
const loadTarget = async (
  tx: CoreTransaction,
  { releaseId, expectedRevision }: ReleaseTarget,
) => {
  const row = await tx.findOne("releases", { id: releaseId });
  if (row === null) {
    throw new ReleaseManagementError(
      "RELEASE_NOT_FOUND",
      `Release "${releaseId}" was not found.`,
    );
  }
  const release = toReleaseRow(row);
  if (expectedRevision !== undefined && expectedRevision !== release.revision) {
    throw new ReleaseManagementError(
      "VERSION_CONFLICT",
      `Release "${release.id}" is revision ${release.revision}; expected ${expectedRevision}.`,
    );
  }
  const catalog = await tx.findOne("release_catalogs", {
    scope_key: release.scope_key,
  });
  if (catalog === null) {
    throw new ReleaseCatalogMutationError(
      "INVALID_SCOPE",
      `Release "${release.id}" has no catalog projection.`,
    );
  }
  const scope: ReleaseCatalogScope = {
    channelId: release.channel_id,
    channelName: decodeChannelKey(catalog.channel_key),
    fingerprintHash: release.fingerprint_hash,
    platform: release.platform,
    scopeKey: release.scope_key,
    strategy: release.strategy,
  };
  return { release, scope };
};

const policyUpdate = (
  release: ReleaseRow,
  patch: ReleasePolicyPatch,
  updatedAtMs: number,
) => {
  if (
    patch.fingerprintHash !== undefined &&
    patch.fingerprintHash !== release.fingerprint_hash
  ) {
    throw new ReleaseManagementError(
      "SCOPE_MOVE_UNSUPPORTED",
      "Changing a fingerprint target requires an atomic Release scope move.",
    );
  }
  return {
    ...(patch.enabled === undefined ? {} : { enabled: patch.enabled }),
    ...(patch.message === undefined ? {} : { message: patch.message }),
    ...(patch.rolloutCohortCount === undefined
      ? {}
      : { rollout_cohort_count: patch.rolloutCohortCount }),
    ...(patch.shouldForceUpdate === undefined
      ? {}
      : { should_force_update: patch.shouldForceUpdate }),
    ...(patch.targetAppVersion === undefined
      ? {}
      : { target_app_version: patch.targetAppVersion }),
    ...(patch.targetCohorts === undefined
      ? {}
      : { target_cohorts: [...patch.targetCohorts] }),
    updated_at_ms: updatedAtMs,
  };
};

const mutationResult = ({
  catalog,
  release,
}: ReleaseChangeResult): ReleaseCatalogMutationResult => ({
  attempts: 1,
  catalog,
  release,
});

/** The scope a catalog row names, for a rebuild. */
const catalogScope = async (tx: CoreTransaction, scopeKey: string) => {
  const row = await tx.findOne("release_catalogs", { scope_key: scopeKey });
  if (row === null) {
    throw new Error(`Release catalog "${scopeKey}" was not found.`);
  }
  return catalogRowScope(toCatalogRow(row));
};

/**
 * Core's typed writes: each runs in one engine transaction rooted at the
 * catalogs it changes, so a concurrent change reruns it instead of
 * publishing a stale catalog.
 */
export const createCoreOperations = (
  db: CoreDatabase,
  { now = Date.now }: { readonly now?: () => number } = {},
): CoreOperations => {
  const ensureChannel = async (name: string): Promise<ChannelRow> =>
    (
      await insertChannel(db, {
        id: `channel:${encodeChannelKey(name)}`,
        name,
      })
    ).row;

  /**
   * Runs a write that ensured its channels first. A channel deleted between
   * that and the write refuses the write, so it runs again and ensures it anew.
   */
  const withChannels = async <T>(write: () => Promise<T>): Promise<T> => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await write();
      } catch (error) {
        if (
          attempt < 3 &&
          error instanceof DatabaseConstraintError &&
          error.reason === "not_found" &&
          error.model === "channels"
        ) {
          continue;
        }
        throw error;
      }
    }
  };

  const deployOnce = async (
    deployments: readonly Deployment[],
  ): Promise<ReleaseCatalogMutationResult[]> => {
    const channels = new Map<string, ChannelRow>();
    for (const { release } of deployments) {
      if (!channels.has(release.channel)) {
        channels.set(release.channel, await ensureChannel(release.channel));
      }
    }
    for (const { release } of deployments) {
      if (
        release.nativeCompatibilityKey !== undefined &&
        release.nativeCompatibilityKey !== null &&
        !isNativeCompatibilityKey(release.nativeCompatibilityKey)
      ) {
        throw new ReleaseManagementError(
          "TARGET_RELEASE_INVALID",
          "A native target is 1 to 128 ASCII letters, digits, '.', '_', ':', or '-'.",
        );
      }
    }
    // A stored bundle's platform comes from its row: one point read each.
    const platforms = new Map<string, ReleaseRow["platform"]>();
    // A stored bundle's code requires what its releases' does, so a
    // release of it that names no native target takes theirs: one release
    // read each.
    const bundleNativeCompatibilityKeys = new Map<string, string | null>();
    for (const deployment of deployments) {
      // A new bundle's patches are new, so each base is checked as
      // `updateBundle` checks one: none, and no read, without patches.
      if (!("bundleId" in deployment)) {
        for (const { baseBundleId } of deployment.bundle.patches ?? []) {
          await refuseSandboxPatchBase(db, baseBundleId);
        }
        continue;
      }
      if (platforms.has(deployment.bundleId)) continue;
      const row = await db.findOne("bundles", { id: deployment.bundleId });
      if (row === null) {
        throw new DatabaseBundleNotFoundError(deployment.bundleId);
      }
      // A built-in bundle's manifest holds only its JavaScript bundle file,
      // so a release of it would drop every asset the app ships.
      if (await isBuiltInBundle(db, deployment.bundleId)) {
        throw new ReleaseManagementError(
          "TARGET_RELEASE_INVALID",
          `Bundle "${deployment.bundleId}" is a native build's built-in bundle, which no release publishes.`,
        );
      }
      platforms.set(deployment.bundleId, toBundleRow(row).platform);
    }
    for (const deployment of deployments) {
      if (
        !("bundleId" in deployment) ||
        deployment.release.nativeCompatibilityKey != null ||
        bundleNativeCompatibilityKeys.has(deployment.bundleId)
      ) {
        continue;
      }
      const { rows } = await db.findMany("releases", {
        index: "byBundle",
        where: { bundle_id: deployment.bundleId },
        order: "desc",
        limit: 1,
      });
      bundleNativeCompatibilityKeys.set(
        deployment.bundleId,
        rows[0] === undefined
          ? null
          : toReleaseRow(rows[0]).native_compatibility_key,
      );
    }
    const updatedAtMs = now();
    const results = await changeReleases(
      db,
      deployments.map((deployment) => {
        const { release: policy } = deployment;
        const stored = "bundleId" in deployment;
        const bundleId = stored ? deployment.bundleId : deployment.bundle.id;
        const platform = stored
          ? platforms.get(deployment.bundleId)!
          : deployment.bundle.platform;
        const scope = scopeOf(
          channels.get(policy.channel)!,
          platform,
          policy.fingerprintHash,
        );
        return {
          scope,
          ...(stored
            ? {}
            : {
                bundle: {
                  row: bundleToRow(deployment.bundle),
                  patches: bundleToPatchRows(deployment.bundle),
                },
              }),
          change: {
            operation: "insert" as const,
            row: {
              bundle_id: bundleId,
              channel_id: scope.channelId,
              created_at_ms: updatedAtMs,
              enabled: policy.enabled,
              fingerprint_hash: policy.fingerprintHash,
              kind: "BUNDLE" as const,
              message: policy.message,
              operation: "DEPLOY" as const,
              platform,
              revision: 1,
              rollout_cohort_count: policy.rolloutCohortCount ?? 1_000,
              scope_key: scope.scopeKey,
              should_force_update: policy.shouldForceUpdate,
              source_release_id: null,
              strategy: scope.strategy,
              target_app_version: policy.targetAppVersion,
              target_cohorts: policy.targetCohorts ?? [],
              updated_at_ms: updatedAtMs,
              native_compatibility_key:
                policy.nativeCompatibilityKey ??
                (stored ? bundleNativeCompatibilityKeys.get(bundleId) : null) ??
                null,
            },
          },
          updatedAtMs,
        };
      }),
    );
    return results.map(mutationResult);
  };

  return {
    deploy: (deployments) => withChannels(() => deployOnce(deployments)),

    updateReleasePolicy: (input) => {
      const updatedAtMs = now();
      return db.transaction(async (tx) => {
        const { release, scope } = await loadTarget(tx, input);
        return mutationResult(
          await changeRelease(tx, {
            scope,
            change: {
              operation: "update",
              id: release.id,
              update: policyUpdate(release, input.patch, updatedAtMs),
            },
            updatedAtMs,
          }),
        );
      });
    },

    preflightReleasePolicy: (input) => {
      const updatedAtMs = now();
      return dryRun(db, async (tx) => {
        const { release, scope } = await loadTarget(tx, input);
        const stored = await readCatalog(tx, scope.scopeKey);
        const changed = await changeRelease(tx, {
          scope,
          change: {
            operation: "update",
            id: release.id,
            update: policyUpdate(release, input.patch, updatedAtMs),
          },
          updatedAtMs,
        });
        return {
          catalog: changed.catalog,
          currentCatalog: stored.catalog,
          diagnostics: changed.diagnostics,
          expectedReleaseRevision: release.revision,
          release: changed.release,
        };
      });
    },

    deleteRelease: (input) =>
      db.transaction(async (tx) => {
        const { release, scope } = await loadTarget(tx, input);
        if (release.enabled) {
          throw new ReleaseManagementError(
            "ENABLED_RELEASE",
            `Disable Release "${release.id}" before hard deletion.`,
          );
        }
        // Read before the delete: the counter then still includes this release.
        const bundle =
          release.bundle_id === null
            ? null
            : await tx.findOne("bundles", { id: release.bundle_id });
        const result = mutationResult(
          await changeRelease(tx, {
            scope,
            change: { operation: "delete", id: release.id },
            updatedAtMs: now(),
          }),
        );
        // The artifact goes with the last release on it, and the patches built
        // on it go with it. Its stored files stay until `storage prune`.
        if (bundle !== null && (bundle._refs_releases_bundle_id ?? 0) <= 1) {
          await deleteBundle(tx, bundle);
        }
        return result;
      }),

    promoteRelease: (input) =>
      withChannels(async () => {
        const checkSource = (source: ReleaseRow) => {
          if (source.bundle_id === null) {
            throw new ReleaseManagementError(
              "TARGET_RELEASE_INVALID",
              "Only a Bundle Release can be promoted.",
            );
          }
        };
        // Check the source before the target channel is created.
        checkSource(
          (await db.transaction((tx) => loadTarget(tx, input))).release,
        );
        const targetChannel = input.targetChannel.trim();
        if (targetChannel.length === 0) {
          throw new ReleaseManagementError(
            "TARGET_RELEASE_INVALID",
            "Promotion requires a target channel.",
          );
        }
        const channel = await ensureChannel(targetChannel);
        const updatedAtMs = now();
        return writeWithLabels(db, async (tx, labels) => {
          const { release: source, scope: sourceScope } = await loadTarget(
            tx,
            input,
          );
          checkSource(source);
          const targetScope = scopeOf(
            channel,
            source.platform,
            source.fingerprint_hash,
          );
          if (targetScope.scopeKey === sourceScope.scopeKey) {
            throw new ReleaseManagementError(
              "TARGET_RELEASE_INVALID",
              "Source and target Release scopes are the same.",
            );
          }
          const { rows } = await tx.findMany("releases", {
            index: "byScope",
            where: { scope_key: targetScope.scopeKey },
            order: "desc",
            limit: 1,
          });
          const floor = [rows[0]?.id ?? null, source.id, source.bundle_id]
            .filter((id): id is string => id !== null && isUUIDv7(id))
            .sort()
            .at(-1);
          const moved =
            input.action === "move"
              ? await changeRelease(tx, {
                  scope: sourceScope,
                  change: {
                    operation: "update",
                    id: source.id,
                    update: { enabled: false, updated_at_ms: updatedAtMs },
                  },
                  updatedAtMs,
                })
              : null;
          const { label: _label, ...copied } = source;
          const target = await changeRelease(
            tx,
            {
              scope: targetScope,
              change: {
                operation: "insert",
                row: {
                  ...copied,
                  id: createUUIDv7After(floor ?? null, updatedAtMs),
                  revision: 1,
                  scope_key: targetScope.scopeKey,
                  channel_id: targetScope.channelId,
                  enabled: true,
                  rollout_cohort_count: 1_000,
                  target_cohorts: [],
                  operation: "PROMOTE",
                  source_release_id: source.id,
                  created_at_ms: updatedAtMs,
                  updated_at_ms: updatedAtMs,
                },
              },
              updatedAtMs,
            },
            labels,
          );
          return {
            source: moved === null ? null : mutationResult(moved),
            target: mutationResult(target),
          };
        });
      }),

    rebuildReleaseCatalog: (scopeKey) => {
      const updatedAtMs = now();
      return db.transaction(async (tx) => {
        const { current: _current, ...rebuilt } = await rebuildScope(
          tx,
          await catalogScope(tx, scopeKey),
          updatedAtMs,
        );
        return { attempts: 1, ...rebuilt };
      });
    },

    preflightReleaseCatalogRebuild: (scopeKey) =>
      preflightRebuild(db, scopeKey, now()),

    fillReleaseLabels: async ({ dryRun = false, catalogs = true } = {}) => {
      let releases = 0;
      const pairs = await pendingLabelPairs(db);
      // A dry run writes nothing, so without this read a database missing
      // the label column or counters would count its releases as unlabeled.
      if (dryRun && pairs[0] !== undefined) {
        await probeLabelSchema(db, pairs[0]);
      }
      for (const pair of pairs) {
        releases += await fillLabels(db, pair, { dryRun });
      }
      let rebuilt = 0;
      if (catalogs) {
        // Each catalog compiled before its releases had labels, rebuilt in
        // its own transaction; one core can't compile is doctor's to report.
        let cursor: string | undefined;
        do {
          const page = await db.findMany("release_catalogs", {
            index: "all",
            where: {},
            limit: CATALOG_PAGE,
            ...(cursor === undefined ? {} : { cursor }),
          });
          for (const row of page.rows) {
            if (row.is_tombstone) continue;
            const preflight = await preflightRebuild(
              db,
              row.scope_key,
              now(),
            ).catch(() => null);
            if (preflight === null || !preflight.labelsOnly) continue;
            rebuilt += 1;
            if (dryRun) continue;
            const updatedAtMs = now();
            await db.transaction((tx) =>
              rebuildScope(tx, catalogRowScope(toCatalogRow(row)), updatedAtMs),
            );
          }
          cursor = page.next;
        } while (cursor !== undefined);
      }
      return { releases, catalogs: rebuilt };
    },

    ensureChannel,

    deleteChannel: (id) => deleteChannel(db, id),

    updateBundle: (id, update) =>
      db.transaction(async (tx) => {
        const current = await tx.findOne("bundles", { id });
        if (current === null) throw new DatabaseBundleNotFoundError(id);
        const { patches, ...fields } = update;
        const next = { ...rowToBundle(toBundleRow(current)), ...fields, id };
        const { id: _id, ...set } = bundleToRow(next);
        // Only a platform change moves totals, and a built-in bundle has none.
        const counted =
          set.platform === current.platform || !(await isBuiltInBundle(tx, id));
        updateBundle(tx, current, set, { counted });
        if (patches !== undefined) {
          // Only a new patch is checked, so one stored before a sandbox
          // build's bundle was refused as a base stays through updates.
          await replaceBundlePatches(
            tx,
            current,
            bundleToPatchRows({ ...next, patches }),
            (row) => refuseSandboxPatchBase(tx, row.base_bundle_id),
          );
        }
      }),

    deleteBundles: async (ids) => {
      try {
        await db.transaction(async (tx) => {
          for (const id of new Set(ids)) {
            const current = await tx.findOne("bundles", { id });
            if (current === null) continue;
            // A native build's built-in bundle stays as long as its build.
            if (await isBuiltInBundle(tx, id)) {
              throw new DatabaseRowReferencedError();
            }
            await deleteBundle(tx, current);
          }
        });
      } catch (error) {
        if (
          error instanceof DatabaseConstraintError &&
          error.reason === "referenced"
        ) {
          throw new DatabaseRowReferencedError();
        }
        throw error;
      }
    },
  };
};
