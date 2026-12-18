import type { Lazy, SqlResult, SqlStatement } from "@hot-updater/plugin-core";
import Cloudflare from "cloudflare";

import {
  D1ExecutionError,
  type D1ResultLike,
  isReadOnlySqlStatement,
  toSqlResult,
} from "./d1Executor";

export interface D1RestConfig {
  readonly databaseId: string;
  readonly accountId: string;
  /**
   * An API token with D1 edit permission, or a function that returns it,
   * such as `secret("<name>")` in `hot-updater.config.ts`: called on the
   * first query, so a config loads without the token.
   */
  readonly cloudflareApiToken: Lazy<string>;
}

/** The REST API binds text: each value goes as JSON and is read back with `json_extract`. */
const encode = ({ sql, params }: SqlStatement) => ({
  // A function, since `$'` in a replacement string means "the rest of the input".
  sql: sql.replaceAll("?", () => "json_extract(?, '$')"),
  params: params.map((value) => JSON.stringify(value ?? null)),
});

/**
 * Statements on a D1 database through the Cloudflare REST API: one at a
 * time, or a batch D1 runs in one transaction.
 */
export const d1RestRunner = (config: D1RestConfig) => {
  const { cloudflareApiToken } = config;
  let client: Promise<Cloudflare> | undefined;
  const connect = () =>
    (client ??= (async () =>
      new Cloudflare({
        apiToken:
          typeof cloudflareApiToken === "function"
            ? await cloudflareApiToken()
            : cloudflareApiToken,
      }))().catch((error: unknown) => {
      client = undefined;
      throw error;
    }));
  let lastSizeBytes: number | undefined;
  const batch = async (
    statements: readonly SqlStatement[],
  ): Promise<SqlResult[]> => {
    const [first] = statements;
    if (first === undefined) return [];
    const body =
      statements.length === 1
        ? { account_id: config.accountId, ...encode(first) }
        : { account_id: config.accountId, batch: statements.map(encode) };
    const cloudflare = await connect();
    const isReadOnly = statements.every((statement) =>
      isReadOnlySqlStatement(statement.sql),
    );
    // cloudflare@4 predates the D1 REST API's parameterized batch body type.
    // Disable SDK retries on writes so a timed-out batch is never resent blindly.
    const page = await cloudflare.d1.database.query(
      config.databaseId,
      body as unknown as Parameters<typeof cloudflare.d1.database.query>[1],
      isReadOnly ? undefined : { maxRetries: 0 },
    );
    const results = [];
    for await (const resultPage of page.iterPages()) {
      for (const result of resultPage.result) {
        const d1Result = result as D1ResultLike;
        const sizeAfter = d1Result.meta?.size_after;
        if (
          typeof sizeAfter === "number" &&
          Number.isFinite(sizeAfter) &&
          sizeAfter > 0
        ) {
          lastSizeBytes = sizeAfter;
        }
        results.push(toSqlResult(d1Result));
      }
    }
    if (results.length !== statements.length) throw new D1ExecutionError();
    return results;
  };
  return {
    query: async (statement: SqlStatement) => (await batch([statement]))[0]!,
    batch,
    getLastSizeBytes: () => lastSizeBytes,
  };
};
