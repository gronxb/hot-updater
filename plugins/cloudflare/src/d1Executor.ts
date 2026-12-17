import {
  createEngineDatabase,
  createSqlAdapter,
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
  constructor(message?: string) {
    super(
      message && message.length > 0
        ? message
        : "D1 did not successfully execute every requested statement",
    );
  }
}

export const toSqlResult = (result: D1ResultLike): SqlResult => {
  if (result.success === false) throw new D1ExecutionError(result.error);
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
        throw withSqliteCode(error);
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
