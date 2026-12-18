export type ConstraintReason =
  | "exists"
  | "unique"
  | "not_found"
  | "referenced"
  | "too_large";

export class DatabaseConstraintError extends Error {
  readonly name = "DatabaseConstraintError";
  constructor(
    readonly reason: ConstraintReason,
    readonly model: string,
  ) {
    super(`${model}: ${reason}`);
  }
}

/** The retry budget ran out; ingestion answers 503 with Retry-After. */
export class DatabaseConflictError extends Error {
  readonly name = "DatabaseConflictError";
}

const DATABASE_AMBIGUOUS_COMMIT = Symbol.for(
  "@hot-updater/plugin-core/database-ambiguous-commit",
);

/** The write may or may not have committed; it is reported, never rerun. */
export class DatabaseAmbiguousCommitError extends Error {
  override readonly name = "DatabaseAmbiguousCommitError";
  readonly [DATABASE_AMBIGUOUS_COMMIT] = true;
  constructor(message?: string, options?: ErrorOptions) {
    super(message, options);
  }
}

const isAmbiguousCommitNode = (error: unknown): boolean => {
  if (typeof error !== "object" || error === null) return false;
  const record = error as Record<PropertyKey, unknown>;
  return (
    error instanceof DatabaseAmbiguousCommitError ||
    record[DATABASE_AMBIGUOUS_COMMIT] === true ||
    record.name === "DatabaseAmbiguousCommitError"
  );
};

/**
 * Whether `error` (or a cause within its chain) is a
 * {@link DatabaseAmbiguousCommitError}, safe across separate copies of
 * `@hot-updater/plugin-core`.
 */
export const isDatabaseAmbiguousCommitError = (
  error: unknown,
  depth = 0,
): boolean => {
  if (typeof error !== "object" || error === null || depth > 8) return false;
  if (isAmbiguousCommitNode(error)) return true;
  return isDatabaseAmbiguousCommitError(
    (error as Record<PropertyKey, unknown>).cause,
    depth + 1,
  );
};

const DATABASE_TRANSACTION = Symbol.for(
  "@hot-updater/plugin-core/database-transaction",
);

const DATABASE_STORAGE_FULL = Symbol.for(
  "@hot-updater/plugin-core/database-storage-full",
);

export const DEFAULT_DATABASE_STORAGE_FULL_MESSAGE =
  "Database storage limit reached. Lower Insights retention or run `hot-updater insights prune` to free space.";

/**
 * The database definitely rejected a write (nothing committed), or the
 * transaction handle was used invalidly. Unlike
 * {@link DatabaseAmbiguousCommitError}, the outcome is known: nothing wrote.
 */
export class DatabaseTransactionError extends Error {
  override readonly name: string = "DatabaseTransactionError";
  readonly [DATABASE_TRANSACTION] = true;
  constructor(message?: string, options?: ErrorOptions) {
    super(message, options);
  }
}

/**
 * The database rejected a write because its storage quota or disk capacity is
 * full. Unlike {@link DatabaseAmbiguousCommitError}, the write did not commit.
 */
export class DatabaseStorageFullError extends DatabaseTransactionError {
  override readonly name = "DatabaseStorageFullError";
  readonly [DATABASE_STORAGE_FULL] = true;
  constructor(
    message = DEFAULT_DATABASE_STORAGE_FULL_MESSAGE,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/**
 * Whether `error` (or a cause within its chain) is a
 * {@link DatabaseStorageFullError}, safe across separate copies of
 * `@hot-updater/plugin-core`. Stops at {@link DatabaseAmbiguousCommitError} so
 * an ambiguous commit is never misclassified as a definite storage-full refusal.
 */
export const isDatabaseStorageFullError = (
  error: unknown,
  depth = 0,
): boolean => {
  if (typeof error !== "object" || error === null || depth > 8) return false;
  if (isAmbiguousCommitNode(error)) return false;
  const record = error as Record<PropertyKey, unknown>;
  if (
    error instanceof DatabaseStorageFullError ||
    record[DATABASE_STORAGE_FULL] === true ||
    record.name === "DatabaseStorageFullError"
  ) {
    return true;
  }
  return isDatabaseStorageFullError(record.cause, depth + 1);
};

/**
 * Whether `error` (or a cause within its chain) is a
 * {@link DatabaseTransactionError} (including {@link DatabaseStorageFullError}),
 * safe across separate copies of `@hot-updater/plugin-core`. Stops at
 * {@link DatabaseAmbiguousCommitError} so an ambiguous commit is never
 * misclassified as a definite rejection.
 */
export const isDatabaseTransactionError = (
  error: unknown,
  depth = 0,
): boolean => {
  if (typeof error !== "object" || error === null || depth > 8) return false;
  if (isAmbiguousCommitNode(error)) return false;
  const record = error as Record<PropertyKey, unknown>;
  if (
    error instanceof DatabaseTransactionError ||
    record[DATABASE_TRANSACTION] === true ||
    record.name === "DatabaseTransactionError" ||
    record[DATABASE_STORAGE_FULL] === true ||
    record.name === "DatabaseStorageFullError"
  ) {
    return true;
  }
  return isDatabaseTransactionError(record.cause, depth + 1);
};

/** A read that does not fit its model, such as an unknown index, a missing `where` field, or an out-of-range limit. */
export class DatabaseQueryError extends Error {
  readonly name = "DatabaseQueryError";
}

/** A malformed cursor, or one from a read with another model, index, filter, order, or range. */
export class DatabaseCursorError extends Error {
  readonly name = "DatabaseCursorError";
}
