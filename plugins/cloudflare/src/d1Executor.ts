import {
  createEngineDatabase,
  createSqlAdapter,
  DatabaseTransactionError,
  type SqlExecutor,
  type SqlResult,
  type SqlStatement,
  type StorageHealthController,
  type ToolingDatabase,
} from "@hot-updater/plugin-core";

/** A D1 result, from the binding or the REST API. */
export interface D1ResultLike {
  readonly results?: readonly unknown[];
  readonly success?: boolean;
  readonly error?: string;
  readonly meta?: {
    readonly changes?: number;
    readonly size_after?: number;
  };
}

export class D1ExecutionError extends Error {
  readonly name = "D1ExecutionError";
  /**
   * True when D1 returned an explicit `success: false` result (meaning the
   * atomic batch rolled back), false for truncated/mismatched response counts
   * whose commit outcome is ambiguous.
   */
  readonly explicit: boolean;
  constructor(message?: string, options?: { readonly explicit?: boolean }) {
    super(
      message && message.trim().length > 0
        ? message
        : "D1 did not successfully execute every requested statement",
    );
    this.explicit = options?.explicit ?? false;
  }
}

export const toSqlResult = (result: D1ResultLike): SqlResult => {
  if (result.success === false) {
    throw new D1ExecutionError(result.error, { explicit: true });
  }
  return {
    rows: (result.results ?? []) as Record<string, unknown>[],
    changes: result.meta?.changes ?? 0,
  };
};

/** Collects messages across `error`, its `cause` chain, and Cloudflare SDK `errors`. */
const d1MessagesOf = (error: unknown, depth = 0): string[] => {
  if (depth > 8 || error === null || error === undefined) return [];
  if (typeof error !== "object") return [String(error)];
  const record = error as Record<string, unknown>;
  const messages: string[] = [];
  if (typeof record.message === "string") messages.push(record.message);
  if (Array.isArray(record.errors)) {
    for (const item of record.errors) {
      if (
        typeof item === "object" &&
        item !== null &&
        typeof (item as Record<string, unknown>).message === "string"
      ) {
        messages.push((item as Record<string, unknown>).message as string);
      }
    }
  }
  if (record.cause !== undefined) {
    messages.push(...d1MessagesOf(record.cause, depth + 1));
  }
  return messages;
};

/** D1 reports SQLite errors in the message; the SQL core classifies codes. */
const withSqliteCode = (error: unknown): unknown => {
  const messages = d1MessagesOf(error);
  const combined = messages.join("\n");
  const message =
    error instanceof Error ? error.message : (messages[0] ?? String(error));
  const code =
    /Exceeded maximum DB size|SQLITE_FULL|database or disk is full/iu.test(
      combined,
    )
      ? "SQLITE_FULL"
      : /UNIQUE constraint failed|constraint failed: .*PRIMARY/iu.test(combined)
        ? "SQLITE_CONSTRAINT_UNIQUE"
        : /SQLITE_BUSY|database is locked/iu.test(combined)
          ? "SQLITE_BUSY"
          : undefined;
  return code === undefined
    ? error
    : Object.assign(new Error(message, { cause: error }), { code });
};

/**
 * HTTP 4xx statuses from the Cloudflare D1 REST API that guarantee the atomic
 * batch was rejected without committing (unless the payload reports an
 * overload, timeout, reset, or transient failure). Excludes 408 (Request
 * Timeout), 409 (Conflict / lock timeout), 429 (Too Many Requests), and 499
 * (Client Closed Request).
 */
const DEFINITE_D1_HTTP_STATUSES = new Set([
  400, 401, 403, 404, 405, 413, 414, 415, 422,
]);

/** Cloudflare D1 REST error codes whose write outcome is ambiguous or overloaded. */
const AMBIGUOUS_D1_ERROR_CODES = new Set([7429]);

/**
 * Runtime/overload/timeout/reset messages that Cloudflare D1 may surface even
 * inside an HTTP 400 envelope; a write that fails with any of these must stay
 * ambiguous (`DatabaseAmbiguousCommitError`).
 */
const AMBIGUOUS_D1_WRITE_MESSAGE =
  /\b(?:SQLITE_INTERRUPT|D1_RESET)\b|overloaded|requests queued for too long|storage timeout|timed out|exceeded (?:CPU|memory)|internal error/iu;

/**
 * Deterministic SQLite / D1 rejection messages from an atomic D1 batch
 * (used only for workerd bindings that throw without an HTTP status; never
 * allowed to override a non-definite HTTP 408/409/429/499/5xx status).
 */
const DEFINITE_D1_REJECTION_MESSAGE =
  /\b(?:SQLITE_ERROR|SQLITE_TOOBIG|SQLITE_READONLY|SQLITE_MISMATCH|SQLITE_ABORT|SQLITE_AUTH|SQLITE_CONSTRAINT(?:_[A-Z]+)?|D1_TYPE_ERROR|D1_COLUMN_NOTFOUND)\b|too many SQL variables|statement too long|no such (?:table|column)/iu;

const d1ErrorCodesOf = (error: unknown, depth = 0): number[] => {
  if (typeof error !== "object" || error === null || depth > 8) return [];
  const record = error as Record<string, unknown>;
  const codes: number[] = [];
  if (typeof record.code === "number" && Number.isInteger(record.code)) {
    codes.push(record.code);
  }
  if (Array.isArray(record.errors)) {
    for (const item of record.errors) {
      if (typeof item === "object" && item !== null) {
        const code = (item as Record<string, unknown>).code;
        if (typeof code === "number" && Number.isInteger(code)) {
          codes.push(code);
        }
      }
    }
  }
  if (record.cause !== undefined) {
    codes.push(...d1ErrorCodesOf(record.cause, depth + 1));
  }
  return codes;
};

const httpStatusOf = (error: unknown, depth = 0): number | undefined => {
  if (typeof error !== "object" || error === null || depth > 8) {
    return undefined;
  }
  const record = error as Record<string, unknown>;
  for (const field of ["status", "statusCode"] as const) {
    const value = record[field];
    if (
      typeof value === "number" &&
      Number.isInteger(value) &&
      value >= 100 &&
      value <= 599
    ) {
      return value;
    }
  }
  return httpStatusOf(record.cause, depth + 1);
};

/**
 * The D1 errors Cloudflare's D1 guide says to retry ("Retry the operation"):
 * a dropped connection, a reset or restarted database object, a transient
 * failure to reach its node, and a replica cut off from its primary.
 */
const TRANSIENT_D1_ERROR =
  /Network connection lost|storage caused object to be reset|reset because its code was updated|Cannot resolve D1 DB due to transient issue|Replica disconnected from primary/iu;

/** The SQL core's reads, the only statements a retry can't apply twice. */
const READ_ONLY_STATEMENT = /^\s*SELECT\b/iu;

export const isReadOnlySqlStatement = (sql: string): boolean =>
  READ_ONLY_STATEMENT.test(sql);

/** Attempts of a read in all, the first included. */
const READ_ATTEMPTS = 3;
/** The longest wait before the second attempt, doubling after it, with full jitter. */
const READ_RETRY_BASE_MS = 25;

const isTransient = (error: unknown) =>
  TRANSIENT_D1_ERROR.test(d1MessagesOf(error).join("\n"));

/**
 * Classifies a failure from an atomic D1 `batch` write.
 * - Storage full, unique/PK constraints, and SQLITE_BUSY keep their SQLite
 *   codes so `sqlAdapter` maps them to `DatabaseStorageFullError`,
 *   `DatabaseConstraintError`, or retry.
 * - Transient D1 errors, overload/timeout/reset/internal envelopes (including
 *   D1 code 7429), HTTP 408/409/429/499/5xx, network errors, and truncated
 *   responses stay unclassified so the engine reports
 *   `DatabaseAmbiguousCommitError`.
 * - Definite client-side 4xx rejections (when HTTP status is present) and
 *   deterministic SQLite/D1 binding errors (when no HTTP status is present)
 *   are wrapped in `DatabaseTransactionError` because the atomic batch rolled
 *   back.
 */
const classifyD1WriteError = (error: unknown): unknown => {
  const coded = withSqliteCode(error);
  if (coded !== error) return coded;
  const messages = d1MessagesOf(error);
  const combined = messages.join("\n");
  if (
    TRANSIENT_D1_ERROR.test(combined) ||
    AMBIGUOUS_D1_WRITE_MESSAGE.test(combined) ||
    d1ErrorCodesOf(error).some((code) => AMBIGUOUS_D1_ERROR_CODES.has(code))
  ) {
    return error;
  }
  const status = httpStatusOf(error);
  const definite =
    status !== undefined
      ? DEFINITE_D1_HTTP_STATUSES.has(status)
      : (error instanceof D1ExecutionError && error.explicit) ||
        DEFINITE_D1_REJECTION_MESSAGE.test(combined);
  if (!definite) return error;
  const message =
    error instanceof Error && error.message.trim().length > 0
      ? error.message
      : (messages[0] ?? String(error));
  return new DatabaseTransactionError(message, { cause: error });
};

/**
 * Runs a read again when D1 failed it with a transient error, at most
 * {@link READ_ATTEMPTS} times, and throws the last error. D1 retries a
 * read-only query twice on its own; an error that outlasts those retries
 * still answers a request with 500, where one more attempt after a short
 * wait usually reads. A write may have committed when it fails, so it never
 * runs again.
 */
export const retryingReads =
  (query: (statement: SqlStatement) => Promise<SqlResult>) =>
  async (statement: SqlStatement): Promise<SqlResult> => {
    if (!READ_ONLY_STATEMENT.test(statement.sql)) return query(statement);
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await query(statement);
      } catch (error) {
        if (attempt >= READ_ATTEMPTS || !isTransient(error)) throw error;
        const wait = Math.random() * READ_RETRY_BASE_MS * 2 ** (attempt - 1);
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    }
  };

/**
 * The most ops one write sends: one `batch` of at most two statements an op
 * besides its three own, so at most 903 statements. A Worker counts a batch
 * as one query against its invocation's queries, whatever statements it
 * holds (D1's limits), so this bounds one batch, not an invocation.
 */
export const D1_MAX_OPS = 450;

/**
 * Hot Updater's database on D1: the storage engine through the shared SQL
 * core, fenced by the schema settings. D1 has no interactive transactions,
 * so each write is one atomic batch that evaluates its guards first
 * (`_hu_write`).
 */
export const createD1Database = (
  runner: {
    query(statement: SqlStatement): Promise<SqlResult>;
    batch(statements: readonly SqlStatement[]): Promise<readonly SqlResult[]>;
  },
  options?: { readonly storageHealth?: StorageHealthController },
): ToolingDatabase => {
  const query = retryingReads((statement) => runner.query(statement));
  const executor: SqlExecutor = {
    dialect: "sqlite",
    execute: (statement) =>
      query(statement).catch((error: unknown) => {
        throw withSqliteCode(error);
      }),
    batch: (statements) =>
      runner.batch(statements).catch((error: unknown) => {
        throw classifyD1WriteError(error);
      }),
    transaction: () => {
      throw new Error(
        "D1 has no interactive transactions; writes are batches.",
      );
    },
  };
  return createEngineDatabase({
    name: "d1Database",
    adapter: createSqlAdapter({ executor, maxOps: D1_MAX_OPS, maxParams: 100 }),
    ...(options?.storageHealth === undefined
      ? {}
      : { storageHealth: options.storageHealth }),
  });
};
