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
import { type D1Like, d1Database } from "./d1Database";

it("reads through the binding's statements on the primary, and writes each change as one batch", async () => {
  const database = createD1TestDatabase(
    new DatabaseSync(":memory:"),
    d1SchemaStatements(),
  );
  const calls = { all: 0, batch: 0, withSession: 0 };
  // D1's Sessions API reads from replicas; the binding is never asked for
  // a session, so every read runs on the primary and sees every write.
  const binding: D1Like & { withSession(): never } = {
    withSession: () => {
      calls.withSession += 1;
      throw new Error("withSession reads from read replicas.");
    },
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
  };
  const core = createHotUpdater({
    database: d1Database(binding),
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
  expect(calls.withSession).toBe(0);
});

/**
 * A binding over SQLite whose next statements fail with `failures`, in
 * order: a read's `all()` when `on` is "read", a write's `batch()` when
 * "write".
 */
const failingBinding = (on: "read" | "write", failures: Error[]) => {
  const database = createD1TestDatabase(
    new DatabaseSync(":memory:"),
    d1SchemaStatements(),
  );
  const calls = { reads: 0, batches: 0 };
  const binding: D1Like = {
    prepare: (sql) => ({
      bind: (...params) => ({
        sql,
        params,
        all: async () => {
          calls.reads += 1;
          const failure = on === "read" ? failures.shift() : undefined;
          if (failure) throw failure;
          return database.run(sql, params);
        },
      }),
    }),
    batch: async (statements) => {
      calls.batches += 1;
      const failure = on === "write" ? failures.shift() : undefined;
      if (failure) throw failure;
      return database.batch(
        statements as unknown as {
          sql: string;
          params: readonly unknown[];
        }[],
      );
    },
  };
  return { binding, calls };
};

const deployedCore = async (binding: D1Like) => {
  const core = createHotUpdater({
    database: d1Database(binding),
    storage: createReleaseCatalogTestStorage(),
    clientAccess: "public",
  }).core;
  await core.ensureChannel("production");
  await core.deploy([
    {
      bundle: createBundleFixture("1"),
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
  return core;
};

// What workerd's binding throws when D1 answers a statement with an error.
const d1Error = (message: string) => new Error(`D1_ERROR: ${message}`);

// The errors Cloudflare's D1 guide says to retry ("Retry the operation").
it.each([
  "Network connection lost.",
  "Internal error in D1 DB storage caused object to be reset.",
  "Internal error while starting up D1 DB storage caused object to be reset.",
  "D1 DB reset because its code was updated.",
  "Cannot resolve D1 DB due to transient issue on remote node.",
  "Replica disconnected from primary.",
])("retries a read that D1 failed with %j", async (message) => {
  const failures: Error[] = [];
  const { binding, calls } = failingBinding("read", failures);
  const core = await deployedCore(binding);
  const before = calls.reads;
  failures.push(d1Error(message), d1Error(message));

  await expect(core.getBundle(createBundleFixture("1").id)).resolves.toEqual(
    expect.objectContaining({ bundle: createBundleRowFixture("1") }),
  );
  expect(failures).toEqual([]);
  expect(calls.reads - before).toBeGreaterThanOrEqual(3);
});

it("gives up on a read after three attempts and throws D1's error", async () => {
  const failures: Error[] = [];
  const { binding, calls } = failingBinding("read", failures);
  const core = await deployedCore(binding);
  const before = calls.reads;
  const errors = Array.from({ length: 4 }, () =>
    d1Error("Network connection lost."),
  );
  failures.push(...errors);

  await expect(core.getBundle(createBundleFixture("1").id)).rejects.toBe(
    errors[2],
  );
  expect(calls.reads - before).toBe(3);
});

it("doesn't retry a read that failed for another reason", async () => {
  const failures: Error[] = [];
  const { binding, calls } = failingBinding("read", failures);
  const core = await deployedCore(binding);
  const before = calls.reads;
  const error = d1Error("no such column: nope: SQLITE_ERROR");
  failures.push(error);

  await expect(core.getBundle(createBundleFixture("1").id)).rejects.toBe(error);
  expect(calls.reads - before).toBe(1);
});

it("doesn't retry a write, which may have committed", async () => {
  const failures: Error[] = [];
  const { binding, calls } = failingBinding("write", failures);
  const core = await deployedCore(binding);
  const before = calls.batches;
  failures.push(d1Error("Network connection lost."));

  // The engine reports a write whose batch failed as of unknown outcome.
  await expect(core.ensureChannel("beta")).rejects.toThrow();
  expect(calls.batches - before).toBe(1);
});

it("classifies D1 'Exceeded maximum DB size' as DatabaseStorageFullError, not generic code 7500", async () => {
  const failures: Error[] = [];
  const { binding } = failingBinding("write", failures);
  const core = await deployedCore(binding);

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
    d1Error(
      "cannot VACUUM from within a transaction: SQLITE_ERROR [code: 7500]",
    ),
  );
  await expect(core.ensureChannel("other-7500")).rejects.toSatisfy(
    (error: unknown) =>
      !isDatabaseStorageFullError(error) &&
      isDatabaseTransactionError(error) &&
      !(error instanceof DatabaseAmbiguousCommitError),
  );
});

it("classifies definite D1 binding batch rejections as DatabaseTransactionError while keeping transient and truncated batch errors ambiguous", async () => {
  const failures: Error[] = [];
  const { binding } = failingBinding("write", failures);
  const core = await deployedCore(binding);

  failures.push(d1Error("string or blob too big: SQLITE_TOOBIG"));
  let caught: unknown;
  try {
    await core.ensureChannel("too-big");
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(DatabaseTransactionError);
  expect(caught).not.toBeInstanceOf(DatabaseAmbiguousCommitError);

  failures.push(d1Error("Network connection lost."));
  await expect(core.ensureChannel("lost-conn")).rejects.toBeInstanceOf(
    DatabaseAmbiguousCommitError,
  );

  // Truncated response array (length mismatch) has an unknown outcome.
  const sqlite = createD1TestDatabase(
    new DatabaseSync(":memory:"),
    d1SchemaStatements(),
  );
  const truncatedBinding: D1Like = {
    prepare: (sql) => ({
      bind: (...params) => ({
        sql,
        params,
        all: async () => sqlite.run(sql, params),
      }),
    }),
    batch: async () => [],
  };
  const truncatedCore = createHotUpdater({
    database: d1Database(truncatedBinding),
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

  // Below 92% (800 / 1000) -> allow.
  await core.ensureChannel("production");
  expect(db.storageHealth!.checkWrite()).toEqual({ action: "allow" });

  // Crosses 92% (950 / 1000) -> enters constrained shedding state.
  sizeAfter = 950;
  await core.ensureChannel("staging");
  expect(db.storageHealth!.checkWrite()).toEqual({
    action: "shed",
    reason: "storage-headroom",
  });

  // After 60s cooldown, admits 1 half-open probe while concurrent calls keep shedding.
  now += 61_000;
  const probe = db.storageHealth!.checkWrite();
  expect(probe.action).toBe("probe");
  expect(db.storageHealth!.checkWrite()).toEqual({
    action: "shed",
    reason: "storage-headroom",
  });

  // No-op probe (0 writes) does NOT exit constrained state.
  if (probe.action === "probe") probe.finish();
  const realProbe = db.storageHealth!.checkWrite();
  expect(realProbe.action).toBe("probe");

  // Real write runs while sizeAfter stays 950 (SQLite reused freelist pages) -> exits constrained!
  await core.ensureChannel("beta");
  if (realProbe.action === "probe") realProbe.finish();
  expect(db.storageHealth!.checkWrite()).toEqual({ action: "allow" });

  // Once DB file size actually ticks up past baseline (960 > 950), sheds again.
  sizeAfter = 960;
  await core.ensureChannel("canary");
  expect(db.storageHealth!.checkWrite()).toEqual({
    action: "shed",
    reason: "storage-headroom",
  });

  // A DELETE during a probe does NOT count as an allocating write, and
  // finish("storage-full") re-arms cooldown rather than clearing protection.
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
