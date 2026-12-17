import { isDatabaseStorageFullError } from "@hot-updater/plugin-core";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { supabaseExecutor } from "./supabaseExecutor";

describe("supabaseExecutor", () => {
  it("classifies PostgreSQL 25006 read-only transactions as DatabaseStorageFullError", async () => {
    const client = {
      rpc: vi.fn(async () => ({
        data: null,
        error: {
          code: "25006",
          message: "cannot execute INSERT in a read-only transaction",
        },
      })),
    } as unknown as SupabaseClient;

    const executor = supabaseExecutor(client);
    await expect(
      executor.execute({ sql: "INSERT INTO t VALUES ($1)", params: [1] }),
    ).rejects.toSatisfy(isDatabaseStorageFullError);
  });

  it("maps PostgREST PGRST202/PGRST205 to 42P01 without misclassifying as storage full", async () => {
    const client = {
      rpc: vi.fn(async () => ({
        data: null,
        error: { code: "PGRST202", message: "function not found" },
      })),
    } as unknown as SupabaseClient;

    const executor = supabaseExecutor(client);
    await expect(
      executor.execute({ sql: "SELECT 1", params: [] }),
    ).rejects.toSatisfy(
      (error: unknown) =>
        !isDatabaseStorageFullError(error) &&
        (error as { code?: string }).code === "42P01",
    );
  });
});
