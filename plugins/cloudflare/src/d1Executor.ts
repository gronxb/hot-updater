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
  readonly explicit: boolean;
  constructor(message?: string, options?: { readonly explicit?: boolean }) {
    super(
      message && message.length > 0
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

/** Collects messages from a D1 error, its `.cause` chain, and Cloudflare SDK `errors`. */
const d1MessagesOf = (error: unknown, depth = 0): string[] => {
  if (error === null || error === undefined || depth > 8) return [];
  if (typeof error === "string") return [error];
  if (typeof error !== "object") return [];
  const record = error as {
    message?: unknown;
    cause?: unknown;
    errors?: unknown;
  };
  const own = typeof record.message === "string" ? [record.message] : [];
  const nested = Array.isArray(record.errors)
    ? record.errors.flatMap((entry) => d1MessagesOf(entry, depth + 1))
    : [];
  return [...own, ...nested, ...d1MessagesOf(record.cause, depth + 1)];
};

/** D1 reports SQLite errors in the message; the SQL core classifies codes. */
const withSqliteCode = (error: unknown): unknown => {
  const messages = d1MessagesOf(error);
  const message =
    messages[0] ?? (error instanceof Error ? error.message : String(error));
  const combined = messages.join("\n");
  // Cloudflare D1 reports storage exhaustion as `"Exceeded maximum DB size"`
  // (often under generic D1_ERROR code 7500) or `"SQLITE_FULL"` /
  // `"database or disk is full"`. Never match bare code 7500 because D1 uses
  // 7500 for unrelated SQLite errors too.
  const code =
    /exceeded maximum db size|database or disk is full|\bSQLITE_FULL\b/iu.test(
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

const DEFINITE_D1_HTTP_STATUSES = new Set([
  400, 401, 403, 404, 405, 413, 414, 415, 422,
]);

const AMBIGUOUS_D1_ERROR_CODES = new Set([7429]);

const AMBIGUOUS_D1_WRITE_MESSAGE =
  /\b(?:SQLITE_INTERRUPT|D1_RESET)\b|overloaded|requests queued for too long|storage timeout|timed out|exceeded (?:CPU|memory)|internal error/iu;

const DEFINITE_D1_REJECTION_MESSAGE =
  /\b(?:SQLITE_ERROR|SQLITE_TOOBIG|SQLITE_READONLY|SQLITE_MISMATCH|SQLITE_ABORT|SQLITE_AUTH|SQLITE_CONSTRAINT(?:_[A-Z]+)?|D1_TYPE_ERROR|D1_COLUMN_NOTFOUND)\b|too many SQL variables|statement too long|no such (?:table|column)/iu;

const TRANSIENT_D1_ERROR =
  /Network connection lost|storage caused object to be reset|reset because its code was updated|Cannot resolve D1 DB due to transient issue|Replica disconnected from primary/iu;

const READ_ONLY_STATEMENT = /^\s*SELECT\b/iu;

export const isReadOnlySqlStatement = (sql: string): boolean =>
  READ_ONLY_STATEMENT.test(sql);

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
 * The most ops one write sends. Each statement of a batch is one query, a
 * Worker invocation allows 1,000 queries on the paid plan, and an op takes at
 * most two statements besides the batch's three.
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
  const executor: SqlExecutor = {
    dialect: "sqlite",
    execute: (statement) =>
      runner.query(statement).catch((error: unknown) => {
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
