import type {
  EngineDatabase,
  StorageHealthController,
} from "@hot-updater/plugin-core";

import {
  createD1Database,
  D1ExecutionError,
  type D1ResultLike,
  toSqlResult,
} from "../d1Executor";

type D1BoundStatement = {
  all: () => Promise<D1ResultLike>;
};

type D1PreparedStatement = {
  bind: (...values: readonly unknown[]) => D1BoundStatement;
};

export type D1Like = {
  prepare(sql: string): D1PreparedStatement;
  batch(statements: D1BoundStatement[]): Promise<readonly D1ResultLike[]>;
};

/** Workers Paid D1 per-database size limit (10 GB). */
export const D1_DEFAULT_MAX_BYTES = 10_000_000_000;
/** Soft headroom fraction at which optional analytics writes start shedding. */
const D1_HEADROOM_RATIO = 0.92;
/** Cooldown before admitting one half-open probe write while constrained. */
const D1_HEADROOM_COOLDOWN_MS = 60_000;
/** Back off after consecutive no-op probes (e.g., duplicate/same-day UNCHANGED). */
const D1_MAX_NOOP_PROBES = 5;

/** Only page-allocating writes test SQLite freelist reuse; DELETE/SELECT never do. */
const ALLOCATING_WRITE_SQL = /^\s*(?:INSERT|UPDATE|REPLACE)\b/iu;

export interface D1WorkerDatabaseOptions {
  /**
   * Maximum D1 database size in bytes for proactive headroom protection
   * (default 10 GB for Workers Paid; set `500000000` for the 500 MB Free cap).
   */
  readonly maxBytes?: number;
  /** Clock for tests; defaults to `Date.now`. */
  readonly now?: () => number;
}

/**
 * Tracks D1's passive `meta.size_after` bytes with zero extra queries.
 *
 * When `size_after` exceeds `92%` of `maxBytes`, optional writes shed for a
 * cooldown, then admit a single half-open probe write (`probeInFlight`).
 * Because SQLite DELETE moves freed pages onto the internal freelist without
 * immediately shrinking `size_after`, a real probe write (`writeSeq` advanced)
 * whose `size_after` did NOT grow exits constrained state until the DB file
 * actually grows again — preventing permanent freelist lockout.
 */
const createD1StorageHealth = ({
  maxBytes = D1_DEFAULT_MAX_BYTES,
  now = Date.now,
}: D1WorkerDatabaseOptions = {}) => {
  const validMax =
    Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : D1_DEFAULT_MAX_BYTES;
  const softCap = Math.floor(validMax * D1_HEADROOM_RATIO);
  let lastSizeAfter = 0;
  let baseline = 0;
  let writeSeq = 0;
  let constrainedUntil = 0;
  let probeInFlight = false;
  let noopProbes = 0;

  const observe = (result: D1ResultLike, isWrite: boolean) => {
    if (isWrite) writeSeq += 1;
    const size = result.meta?.size_after;
    if (typeof size !== "number" || !Number.isFinite(size) || size <= 0) return;
    lastSizeAfter = size;
    if (size < softCap) {
      baseline = size;
      constrainedUntil = 0;
      noopProbes = 0;
      return;
    }
    // Only enter constrained state when size actually crossed above the last
    // accepted freelist baseline (and not while a probe is deciding).
    if (!probeInFlight && size > baseline && constrainedUntil === 0) {
      constrainedUntil = now() + D1_HEADROOM_COOLDOWN_MS;
      noopProbes = 0;
    }
  };

  const controller: StorageHealthController = {
    checkWrite() {
      if (lastSizeAfter < softCap || constrainedUntil === 0) {
        return { action: "allow" };
      }
      const at = now();
      if (at < constrainedUntil || probeInFlight) {
        return { action: "shed", reason: "storage-headroom" };
      }
      probeInFlight = true;
      const beforeSize = lastSizeAfter;
      const beforeWriteSeq = writeSeq;
      let finished = false;
      return {
        action: "probe",
        finish: (outcome = "ok") => {
          if (finished) return;
          finished = true;
          probeInFlight = false;
          if (outcome === "storage-full") {
            constrainedUntil = now() + D1_HEADROOM_COOLDOWN_MS;
            noopProbes = 0;
            return;
          }
          if (outcome === "error") {
            return;
          }
          if (lastSizeAfter < softCap) {
            baseline = lastSizeAfter;
            constrainedUntil = 0;
            noopProbes = 0;
            return;
          }
          if (writeSeq === beforeWriteSeq) {
            noopProbes += 1;
            if (noopProbes >= D1_MAX_NOOP_PROBES) {
              constrainedUntil = now() + D1_HEADROOM_COOLDOWN_MS;
              noopProbes = 0;
            }
            return;
          }
          noopProbes = 0;
          if (lastSizeAfter <= beforeSize) {
            // Write succeeded by reusing SQLite freelist pages without growth.
            baseline = lastSizeAfter;
            constrainedUntil = 0;
            return;
          }
          baseline = lastSizeAfter;
          constrainedUntil = now() + D1_HEADROOM_COOLDOWN_MS;
        },
      };
    },
  };

  return { observe, controller };
};

/** Hot Updater's database on a D1 binding, inside a Worker. */
export const d1Database = (
  database: D1Like,
  options?: D1WorkerDatabaseOptions,
): EngineDatabase => {
  const health = createD1StorageHealth(options);
  return createD1Database(
    {
      query: async ({ sql, params }) => {
        const result = await database
          .prepare(sql)
          .bind(...params)
          .all();
        const sqlResult = toSqlResult(result);
        health.observe(result, ALLOCATING_WRITE_SQL.test(sql));
        return sqlResult;
      },
      async batch(statements) {
        const results = await database.batch(
          statements.map(({ sql, params }) =>
            database.prepare(sql).bind(...params),
          ),
        );
        if (results.length !== statements.length) throw new D1ExecutionError();
        const isWrite = statements.some(({ sql }) =>
          ALLOCATING_WRITE_SQL.test(sql),
        );
        const mapped = results.map(toSqlResult);
        const last = results.at(-1);
        if (last !== undefined) health.observe(last, isWrite);
        return mapped;
      },
    },
    { storageHealth: health.controller },
  );
};
