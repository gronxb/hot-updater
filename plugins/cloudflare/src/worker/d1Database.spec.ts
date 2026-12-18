import { DatabaseSync } from "node:sqlite";

import {
  DatabaseAmbiguousCommitError,
  DatabaseTransactionError,
  isDatabaseStorageFullError,
  isDatabaseTransactionError,
} from "@hot-updater/plugin-core";
import { createHotUpdater } from "@hot-updater/server";
import {
  createBundleFixture,
  createBundleRowFixture,
  createReleaseCatalogTestStorage,
} from "@hot-updater/test-utils";
import { createD1TestDatabase } from "@hot-updater/test-utils/node";
import { expect, it } from "vitest";

import { d1SchemaStatements } from "../d1Schema";
import { d1Database, type D1Like } from "./d1Database";

it("reads through the binding's statements and writes each change as one batch", async () => {
  const database = createD1TestDatabase(
    new DatabaseSync(":memory:"),
    d1SchemaStatements(),
  );
  const calls = { all: 0, batch: 0 };
  const core = createHotUpdater({
    database: d1Database({
      prepare: (sql) => ({
        bind: (...params) => ({
          sql,
          params,
          all: async () => {
            calls.all += 1;
            return database.run(sql, params);
          },
        }),
      }),
      batch: async (statements) => {
        calls.batch += 1;
        return database.batch(
          statements as unknown as {
            sql: string;
            params: readonly unknown[];
          }[],
        );
      },
    }),
    storage: createReleaseCatalogTestStorage(),
    clientAccess: "public",
  }).core;
  const bundle = createBundleFixture("1");
  await core.ensureChannel("production");
  await core.deploy([
    {
      bundle,
      release: {
        channel: "production",
        enabled: true,
        fingerprintHash: null,
        message: null,
        shouldForceUpdate: false,
        targetAppVersion: "1.0.0",
      },
    },
  ]);
  await expect(core.getBundle(bundle.id)).resolves.toEqual({
    bundle: createBundleRowFixture("1"),
    patches: [],
    childCount: 0,
  });
  expect(calls.batch).toBe(2);
  expect(calls.all).toBeGreaterThan(0);
});

it("classifies D1 'Exceeded maximum DB size' as DatabaseStorageFullError, not generic code 7500", async () => {
  const database = createD1TestDatabase(
    new DatabaseSync(":memory:"),
    d1SchemaStatements(),
  );
  const failures: Error[] = [];
  const binding: D1Like = {
    prepare: (sql) => ({
      bind: (...params) => ({
        sql,
        params,
        all: async () => database.run(sql, params),
      }),
    }),
    batch: async (statements) => {
      const failure = failures.shift();
      if (failure) throw failure;
      return database.batch(
        statements as unknown as {
          sql: string;
          params: readonly unknown[];
        }[],
      );
    },
  };
  const core = createHotUpdater({
    database: d1Database(binding),
    storage: createReleaseCatalogTestStorage(),
    clientAccess: "public",
  }).core;
  await core.ensureChannel("production");

  failures.push(
    new Error("D1_ERROR", {
      cause: new Error(
        '400 {"errors":[{"code":7500,"message":"Exceeded maximum DB size"}]}',
      ),
    }),
  );
  await expect(core.ensureChannel("full-channel")).rejects.toSatisfy(
    isDatabaseStorageFullError,
  );

  failures.push(
    new Error(
      "D1_ERROR: cannot VACUUM from within a transaction: SQLITE_ERROR [code: 7500]",
    ),
  );
  await expect(core.ensureChannel("other-7500")).rejects.toSatisfy(
    (error: unknown) =>
      !isDatabaseStorageFullError(error) &&
      isDatabaseTransactionError(error) &&
      !(error instanceof DatabaseAmbiguousCommitError),
  );

  failures.push(new Error("D1_ERROR: string or blob too big: SQLITE_TOOBIG"));
  await expect(core.ensureChannel("too-big")).rejects.toBeInstanceOf(
    DatabaseTransactionError,
  );

  failures.push(new Error("D1_ERROR: Network connection lost."));
  await expect(core.ensureChannel("lost-conn")).rejects.toBeInstanceOf(
    DatabaseAmbiguousCommitError,
  );

  // Truncated response array (length mismatch) stays ambiguous.
  const truncatedDb = createD1TestDatabase(
    new DatabaseSync(":memory:"),
    d1SchemaStatements(),
  );
  const truncatedCore = createHotUpdater({
    database: d1Database({
      prepare: (sql) => ({
        bind: (...params) => ({
          sql,
          params,
          all: async () => truncatedDb.run(sql, params),
        }),
      }),
      batch: async () => [],
    }),
    storage: createReleaseCatalogTestStorage(),
    clientAccess: "public",
  }).core;
  await expect(truncatedCore.ensureChannel("truncated")).rejects.toBeInstanceOf(
    DatabaseAmbiguousCommitError,
  );
});

it("sheds via passive meta.size_after at 92% and recovers when a real probe write reuses freelist pages", async () => {
  const sqlite = createD1TestDatabase(
    new DatabaseSync(":memory:"),
    d1SchemaStatements(),
  );
  let sizeAfter = 800;
  let now = 1_000_000;
  const withSize = <T extends { meta?: { changes?: number } }>(result: T) => ({
    ...result,
    meta: { ...result.meta, size_after: sizeAfter },
  });
  const binding: D1Like = {
    prepare: (sql) => ({
      bind: (...params) => ({
        sql,
        params,
        all: async () => withSize(sqlite.run(sql, params)),
      }),
    }),
    batch: async (statements) =>
      sqlite
        .batch(
          statements as unknown as {
            sql: string;
            params: readonly unknown[];
          }[],
        )
        .map(withSize),
  };
  const db = d1Database(binding, { maxBytes: 1_000, now: () => now });
  const core = createHotUpdater({
    database: db,
    storage: createReleaseCatalogTestStorage(),
    clientAccess: "public",
  }).core;

  await core.ensureChannel("production");
  expect(db.storageHealth!.checkWrite()).toEqual({ action: "allow" });

  sizeAfter = 950;
  await core.ensureChannel("staging");
  expect(db.storageHealth!.checkWrite()).toEqual({
    action: "shed",
    reason: "storage-headroom",
  });

  now += 61_000;
  const probe = db.storageHealth!.checkWrite();
  expect(probe.action).toBe("probe");
  expect(db.storageHealth!.checkWrite()).toEqual({
    action: "shed",
    reason: "storage-headroom",
  });

  if (probe.action === "probe") probe.finish();
  const realProbe = db.storageHealth!.checkWrite();
  expect(realProbe.action).toBe("probe");

  await core.ensureChannel("beta");
  if (realProbe.action === "probe") realProbe.finish();
  expect(db.storageHealth!.checkWrite()).toEqual({ action: "allow" });

  sizeAfter = 960;
  await core.ensureChannel("canary");
  expect(db.storageHealth!.checkWrite()).toEqual({
    action: "shed",
    reason: "storage-headroom",
  });

  now += 61_000;
  const deleteProbe = db.storageHealth!.checkWrite();
  expect(deleteProbe.action).toBe("probe");
  await binding
    .prepare("DELETE FROM channels WHERE name = ?")
    .bind("nonexistent")
    .all();
  if (deleteProbe.action === "probe") deleteProbe.finish("storage-full");
  expect(db.storageHealth!.checkWrite()).toEqual({
    action: "shed",
    reason: "storage-headroom",
  });
});
