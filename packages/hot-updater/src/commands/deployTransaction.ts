import {
  type BundleDeployment,
  DatabaseConflictError,
  DatabaseConstraintError,
  type HotUpdaterCoreApi,
  HotUpdaterSchemaMigrationRequiredError,
  isDatabaseAmbiguousCommitError,
  isDatabaseStorageFullError,
  isDatabaseTransactionError,
  ReleaseCatalogCompilationError,
  ReleaseCatalogMutationError,
  type ReleaseCatalogMutationResult,
  type StorageAdapter,
} from "@hot-updater/plugin-core";

/** A new bundle and the release that publishes it, as core deploys them. */
export type DeploymentWrite = BundleDeployment;
export type { DeployReleasePolicy } from "@hot-updater/plugin-core";

export interface FailedBundleObjectDeletion {
  readonly storageUri: string;
  readonly error: string;
}

export interface BundleObjectCleanupResult {
  readonly deleted: readonly string[];
  readonly remaining: readonly FailedBundleObjectDeletion[];
}

/**
 * Whether `error` proves the database commit did NOT apply (zero rows written),
 * making it safe to delete newly uploaded per-bundle objects. Returns `false`
 * for `DatabaseAmbiguousCommitError` and unknown errors whose outcome may have
 * committed.
 */
export const isDefiniteCommitRejection = (error: unknown): boolean => {
  if (isDatabaseAmbiguousCommitError(error)) return false;
  return (
    isDatabaseStorageFullError(error) ||
    isDatabaseTransactionError(error) ||
    error instanceof DatabaseConstraintError ||
    error instanceof DatabaseConflictError ||
    error instanceof ReleaseCatalogMutationError ||
    error instanceof ReleaseCatalogCompilationError ||
    error instanceof HotUpdaterSchemaMigrationRequiredError
  );
};

/**
 * Deletes per-bundle storage objects (archive and manifest) after a deploy
 * fails before committing or is definitely rejected by the database. Shared
 * content-addressed `/assets/*` objects must never be passed here.
 */
export const deleteUploadedBundleObjects = async (
  storageAdapter: Pick<StorageAdapter, "delete">,
  storageUris: readonly string[],
): Promise<BundleObjectCleanupResult> => {
  const unique = [...new Set(storageUris.filter(Boolean))];
  if (unique.length === 0) {
    return { deleted: [], remaining: [] };
  }
  if (typeof storageAdapter.delete !== "function") {
    return {
      deleted: [],
      remaining: unique.map((storageUri) => ({
        storageUri,
        error: "storage adapter does not support delete",
      })),
    };
  }
  const deleted: string[] = [];
  const remaining: FailedBundleObjectDeletion[] = [];
  for (const storageUri of unique) {
    try {
      await storageAdapter.delete({ storageUri });
      deleted.push(storageUri);
    } catch (error) {
      remaining.push({
        storageUri,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { deleted, remaining };
};

/**
 * Deploys bundles through core: each bundle, its patches, and its release,
 * with the next catalog of each scope, in one transaction. The release id is
 * assigned after the scope's newest one, so concurrent deploys retry inside
 * core instead of here.
 */
export const commitDeployments = ({
  core,
  deployments,
}: {
  readonly core: HotUpdaterCoreApi;
  readonly deployments: readonly DeploymentWrite[];
}): Promise<readonly ReleaseCatalogMutationResult[]> =>
  core.deploy(deployments);

export const commitDeployment = async ({
  core,
  ...deployment
}: DeploymentWrite & {
  readonly core: HotUpdaterCoreApi;
}): Promise<ReleaseCatalogMutationResult> => {
  const [result] = await core.deploy([deployment]);
  return result!;
};

/** Prepares every deployment (builds and uploads), then deploys them together. */
export const prepareAndCommitBundles = async <TResult>({
  core,
  onBeforeCommit,
  prepare,
}: {
  readonly core: HotUpdaterCoreApi;
  readonly onBeforeCommit?: () => void;
  readonly prepare: (
    persistDeployment: (input: DeploymentWrite) => Promise<void>,
  ) => Promise<readonly TResult[]>;
}): Promise<{
  readonly commitResults: readonly ReleaseCatalogMutationResult[];
  readonly results: readonly TResult[];
}> => {
  const prepared: DeploymentWrite[] = [];
  const results = await prepare(async (input) => {
    prepared.push(input);
  });

  // Uploaded content-addressed objects intentionally remain reusable when
  // the database transaction fails; shared assets must not be deleted.
  onBeforeCommit?.();
  const commitResults = await core.deploy(prepared);

  return { commitResults, results };
};
