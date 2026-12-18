import {
  DatabaseAmbiguousCommitError,
  DatabaseStorageFullError,
  DatabaseTransactionError,
  isDatabaseStorageFullError,
  isDatabaseTransactionError,
} from "@hot-updater/plugin-core";
import { createHotUpdater } from "@hot-updater/server";
import { createReleaseCatalogTestStorage } from "@hot-updater/test-utils";
import Cloudflare from "cloudflare";
import { describe, expect, it, vi } from "vitest";

import { d1Database } from "./d1Database";
import { createD1Database } from "./d1Executor";
import { d1RestRunner } from "./d1Rest";

describe("d1Database's API token", () => {
  it("is read from a function on the first query, not when the config loads", async () => {
    const cloudflareApiToken = vi.fn(async () => {
      throw new Error('secret("CLOUDFLARE_API_TOKEN") has no value');
    });
    const config = {
      accountId: "account-id",
      databaseId: "database-id",
      cloudflareApiToken,
    };

    d1Database(config);
    const runner = d1RestRunner(config);
    expect(cloudflareApiToken).not.toHaveBeenCalled();

    await expect(runner.query({ sql: "select 1", params: [] })).rejects.toThrow(
      'secret("CLOUDFLARE_API_TOKEN") has no value',
    );
    expect(cloudflareApiToken).toHaveBeenCalledTimes(1);
  });
});

describe("d1RestRunner write rejection classification", () => {
  const createSeededCore = (
    batchFailure: () => unknown,
  ): { readonly core: ReturnType<typeof createHotUpdater>["core"] } => {
    const settingsRows = [
      { key: "schema.engine", value: "1", _v: 0 },
      { key: "schema.core", value: "1.2.0", _v: 0 },
    ];
    const database = createD1Database({
      query: async ({ sql }) => {
        if (sql.includes("private_hot_updater_settings")) {
          return { rows: settingsRows, changes: 0 };
        }
        return { rows: [], changes: 0 };
      },
      batch: async () => {
        throw batchFailure();
      },
    });
    const core = createHotUpdater({
      database,
      storage: createReleaseCatalogTestStorage(),
      clientAccess: "public",
    }).core;
    return { core };
  };

  it("classifies D1 HTTP 400 code 7500 'Exceeded maximum DB size' as DatabaseStorageFullError (also a DatabaseTransactionError), never DatabaseAmbiguousCommitError", async () => {
    const error = Cloudflare.APIError.generate(
      400,
      { errors: [{ code: 7500, message: "Exceeded maximum DB size" }] },
      undefined,
      {},
    );
    const { core } = createSeededCore(() => error);

    let caught: unknown;
    try {
      await core.ensureChannel("production");
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(DatabaseStorageFullError);
    expect(caught).toBeInstanceOf(DatabaseTransactionError);
    expect(caught).not.toBeInstanceOf(DatabaseAmbiguousCommitError);
    expect(isDatabaseStorageFullError(caught)).toBe(true);
    expect(isDatabaseTransactionError(caught)).toBe(true);
  });

  it.each([
    [
      400,
      { errors: [{ code: 7500, message: "too many SQL variables" }] },
      "HTTP 400",
    ],
    [
      401,
      { errors: [{ code: 10000, message: "Authentication error" }] },
      "HTTP 401",
    ],
    [403, { errors: [{ code: 10000, message: "Forbidden" }] }, "HTTP 403"],
    [
      404,
      { errors: [{ code: 7404, message: "Database not found" }] },
      "HTTP 404",
    ],
    [
      413,
      { errors: [{ code: 7413, message: "Payload too large" }] },
      "HTTP 413",
    ],
    [
      422,
      { errors: [{ code: 7422, message: "Unprocessable entity" }] },
      "HTTP 422",
    ],
  ])(
    "throws DatabaseTransactionError (never DatabaseAmbiguousCommitError) for definite D1 REST %i (%s)",
    async (status, body) => {
      const error = Cloudflare.APIError.generate(status, body, undefined, {});
      const { core } = createSeededCore(() => error);

      let caught: unknown;
      try {
        await core.ensureChannel("production");
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(DatabaseTransactionError);
      expect(caught).not.toBeInstanceOf(DatabaseStorageFullError);
      expect(caught).not.toBeInstanceOf(DatabaseAmbiguousCommitError);
      expect(isDatabaseTransactionError(caught)).toBe(true);
    },
  );

  it.each([
    [
      "HTTP 408 Request Timeout",
      () =>
        Cloudflare.APIError.generate(
          408,
          { errors: [{ code: 7408, message: "Request Timeout" }] },
          undefined,
          {},
        ),
    ],
    [
      "HTTP 429 Too Many Requests",
      () =>
        Cloudflare.APIError.generate(
          429,
          { errors: [{ code: 7429, message: "Too Many Requests" }] },
          undefined,
          {},
        ),
    ],
    [
      "HTTP 499 Client Closed Request",
      () =>
        Cloudflare.APIError.generate(
          499,
          { errors: [{ code: 7499, message: "Client Closed Request" }] },
          undefined,
          {},
        ),
    ],
    [
      "HTTP 500 Internal Server Error",
      () =>
        Cloudflare.APIError.generate(
          500,
          { errors: [{ code: 7500, message: "Internal error" }] },
          undefined,
          {},
        ),
    ],
    [
      "HTTP 503 Service Unavailable",
      () =>
        Cloudflare.APIError.generate(
          503,
          { errors: [{ code: 7503, message: "Service unavailable" }] },
          undefined,
          {},
        ),
    ],
    [
      "HTTP 400 containing a transient D1 error",
      () =>
        Cloudflare.APIError.generate(
          400,
          { errors: [{ code: 7500, message: "Network connection lost." }] },
          undefined,
          {},
        ),
    ],
    [
      "HTTP 400 containing D1 overload code 7429",
      () =>
        Cloudflare.APIError.generate(
          400,
          {
            errors: [
              {
                code: 7429,
                message: "D1 DB is overloaded. Requests queued for too long.",
              },
            ],
          },
          undefined,
          {},
        ),
    ],
    [
      "HTTP 400 containing D1 storage timeout",
      () =>
        Cloudflare.APIError.generate(
          400,
          { errors: [{ code: 7500, message: "D1 DB storage timeout" }] },
          undefined,
          {},
        ),
    ],
    [
      "HTTP 500 with D1_EXEC_ERROR body",
      () =>
        Cloudflare.APIError.generate(
          500,
          {
            errors: [{ code: 7500, message: "D1_EXEC_ERROR: internal error" }],
          },
          undefined,
          {},
        ),
    ],
    [
      "HTTP 503 with SQLITE_ABORT body",
      () =>
        Cloudflare.APIError.generate(
          503,
          { errors: [{ code: 7500, message: "SQLITE_ABORT: aborted" }] },
          undefined,
          {},
        ),
    ],
    [
      "APIConnectionTimeoutError",
      () => new Cloudflare.APIConnectionTimeoutError(),
    ],
    [
      "APIConnectionError",
      () => new Cloudflare.APIConnectionError({ message: "ECONNRESET" }),
    ],
  ])("keeps %s as DatabaseAmbiguousCommitError", async (_label, makeError) => {
    const { core } = createSeededCore(makeError);

    await expect(core.ensureChannel("production")).rejects.toBeInstanceOf(
      DatabaseAmbiguousCommitError,
    );
  });

  it("disables Cloudflare SDK automatic retries on write batches while preserving retries on SELECT reads", async () => {
    const dbProto = Object.getPrototypeOf(
      new Cloudflare({ apiToken: "probe" }).d1.database,
    ) as { query: (...args: unknown[]) => unknown };
    const querySpy = vi.spyOn(dbProto, "query").mockImplementation((() => ({
      iterPages: async function* () {
        yield {
          result: [{ results: [], success: true, meta: { changes: 0 } }],
        };
      },
    })) as never);
    try {
      const runner = d1RestRunner({
        accountId: "account-id",
        databaseId: "database-id",
        cloudflareApiToken: "token",
      });
      await runner.query({ sql: "SELECT 1", params: [] });
      await runner.batch([
        { sql: "INSERT INTO t (id) VALUES (?)", params: ["1"] },
      ]);

      expect(querySpy).toHaveBeenCalledTimes(2);
      expect(querySpy.mock.calls[0]?.[2]).toBeUndefined();
      expect(querySpy.mock.calls[1]?.[2]).toEqual({ maxRetries: 0 });
    } finally {
      querySpy.mockRestore();
    }
  });
});
