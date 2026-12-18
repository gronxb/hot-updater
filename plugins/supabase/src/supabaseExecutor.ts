import {
  DatabaseStorageFullError,
  DatabaseTransactionError,
  type SqlExecutor,
  type SqlResult,
  type SqlStatement,
} from "@hot-updater/plugin-core";
import type { SupabaseClient } from "@supabase/supabase-js";

import { SUPABASE_APPLY_FUNCTION } from "./supabaseInfrastructureNames";

/**
 * The apply RPC binds one jsonb array, so each placeholder becomes a typed
 * read of it, `($1->>k)::bigint`, and a null becomes `NULL`. No value is
 * ever written into the SQL.
 */
export const toApplyStatement = ({ sql, params }: SqlStatement) => {
  const values: unknown[] = [];
  const text = sql.replace(/\$(\d+)/gu, (_, position: string) => {
    const value = params[Number(position) - 1];
    if (value === null || value === undefined) return "NULL";
    values.push(value);
    const read = `($1->>${values.length - 1})`;
    if (typeof value === "boolean") return `${read}::boolean`;
    if (typeof value === "number") {
      return `${read}::${Number.isInteger(value) ? "bigint" : "double precision"}`;
    }
    return read;
  });
  return { sql: text, params: values };
};

const DEFINITE_POSTGREST_REJECTION_CODES = new Set([
  "PGRST100",
  "PGRST101",
  "PGRST102",
  "PGRST103",
  "PGRST105",
  "PGRST106",
  "PGRST107",
  "PGRST108",
  "PGRST109",
  "PGRST110",
  "PGRST111",
  "PGRST114",
  "PGRST115",
  "PGRST116",
  "PGRST117",
  "PGRST118",
  "PGRST119",
  "PGRST120",
  "PGRST122",
  "PGRST123",
  "PGRST124",
  "PGRST125",
  "PGRST126",
  "PGRST127",
  "PGRST200",
  "PGRST201",
  "PGRST202",
  "PGRST203",
  "PGRST204",
  "PGRST205",
  "PGRST300",
  "PGRST301",
  "PGRST302",
  "PGRST303",
]);

/** PostgREST's code for a missing function or table reads as a missing table. */
const withCode = (
  error: { code?: string; message: string },
  { isWriteBatch = false } = {},
) => {
  if (error.code === "25006") {
    return new DatabaseStorageFullError(
      "Supabase database is in read-only mode (often caused by exceeding disk quota). Temporarily lift read-only mode in the Supabase Dashboard, then lower Insights retention and run `hot-updater insights prune` to free space.",
      { cause: error },
    );
  }
  const normalizedCode =
    error.code === "PGRST202" || error.code === "PGRST205"
      ? "42P01"
      : error.code;
  const wrapped = Object.assign(new Error(error.message, { cause: error }), {
    code: normalizedCode,
  });
  if (
    isWriteBatch &&
    typeof error.code === "string" &&
    DEFINITE_POSTGREST_REJECTION_CODES.has(error.code)
  ) {
    return new DatabaseTransactionError(error.message, { cause: wrapped });
  }
  return wrapped;
};

/**
 * The SQL core's executor over Supabase: every statement goes through the
 * apply RPC, and a write is one RPC call, so one transaction.
 */
export const supabaseExecutor = (client: SupabaseClient): SqlExecutor => {
  const apply = async (
    statements: readonly SqlStatement[],
    isWriteBatch: boolean,
  ) => {
    const { data, error } = await client.rpc(SUPABASE_APPLY_FUNCTION, {
      p_statements: statements.map(toApplyStatement),
    });
    if (error) throw withCode(error, { isWriteBatch });
    return data as SqlResult[];
  };
  return {
    dialect: "postgresql",
    execute: async (statement) => (await apply([statement], false))[0]!,
    batch: (statements) => apply(statements, true),
    transaction: () => {
      throw new Error("Supabase writes are batches through the apply RPC.");
    },
  };
};
