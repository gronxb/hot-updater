import type {
  DatabaseAdapter,
  PhysicalRetention,
  PhysicalTable,
  StoredRow,
  WriteOp,
} from "../../database/adapter";
import type { PluginPruneResult } from "../../serverPlugin/definePlugin";
import type { ModelShape, SchemaShape } from "./definitions";
import { isDatabaseStorageFullError } from "./errors";

const SECOND_MS = 1_000;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** Shorter cooldown while at least one table still had a full batch of expired rows. */
const BACKLOG_MS = 10 * SECOND_MS;
/** Per-isolate jittered cooldown for lease-free emergency prunes on a full database. */
const EMERGENCY_MIN_MS = 15 * SECOND_MS;
const EMERGENCY_JITTER_MS = 15 * SECOND_MS;

/** A model's retention as its physical table carries it, which each adapter maps natively. */
export const physicalRetention = ({
  retention,
}: ModelShape): { readonly retention?: PhysicalRetention } =>
  retention === undefined
    ? {}
    : { retention: { column: retention.field, ms: retention.days * DAY_MS } };

/** Models in a reference or a rooted index, which an expired row's delete would break. */
const linkedModels = (schema: SchemaShape) =>
  Object.entries(schema).flatMap(([name, { fields, indexes }]) =>
    [
      ...Object.values(fields).map(({ references }) => references),
      ...Object.values(indexes).map(({ root }) => root),
    ].flatMap((link) => (link ? [name, link.model] : [])),
  );

/**
 * What is wrong with a model's retention: it counts from an integer field,
 * over whole days, and expired rows are deleted without cascades, counter
 * moves, or root bumps, so the model is in no reference or rooted index.
 */
export const retentionProblems = (
  schema: SchemaShape,
  model: string,
): string[] => {
  const definition = schema[model]!;
  if (definition.retention === undefined) return [];
  const { field, days } = definition.retention;
  const declared =
    definition.fields[field] ??
    (definition.kind === "table" ? definition.derived[field] : undefined);
  return [
    ...(declared?.type !== "integer" ||
    ("multi" in declared && declared.multi === true)
      ? [`retention field "${field}" is not an integer field`]
      : []),
    ...(Number.isSafeInteger(days) && days >= 1
      ? []
      : ["retention days must be a whole number of at least 1"]),
    ...(linkedModels(schema).includes(model)
      ? ["a model with retention is in no reference or rooted index"]
      : []),
  ];
};

/**
 * Rows a pass deletes from each table: one statement or two a table, so a
 * pass stays well inside D1's 50 queries an invocation.
 */
const PASS_LIMIT = 500;
/** Smaller batch tried when a 500-row DELETE hits temp-space storage limits. */
const EMERGENCY_FALLBACK_LIMIT = 50;
/** The lease row: when the next pass is due, in epoch ms. */
const LEASE_KEY = "retention.nextPassAt";

export interface RetentionController {
  /** The adapter wrapped with leased inline pruning during writes. */
  readonly adapter: DatabaseAdapter;
  /** Whether the underlying adapter supports explicit pruning. */
  readonly supported: boolean;
  /**
   * Rate-limited, lease-free emergency prune of one expiring table from
   * `subset` (defaults to all expiring tables). Safe to await inline when a
   * full database cannot write the retention lease row.
   */
  emergencyPrune(subset?: readonly PhysicalTable[]): Promise<number>;
  /**
   * Runs one bounded prune pass over `entries`, using explicit cutoff
   * timestamps per logical model name.
   */
  prunePass(
    entries: readonly {
      readonly model: string;
      readonly table: PhysicalTable;
    }[],
    options: {
      readonly cutoffs: Readonly<Record<string, number>>;
      readonly limit: number;
    },
  ): Promise<PluginPruneResult>;
}

/**
 * Wraps `adapter` with leased inline pruning during writes AND exposes
 * rate-limited lease-free emergency pruning plus bounded manual prune passes.
 *
 * The lease row (`retention.nextPassAt`) keeps its plain epoch-ms string value
 * for rolling-upgrade compatibility with older servers and CLIs. Per-table
 * backlog filtering stays in memory per isolate so 10-second backlog sweeps
 * only touch tables that actually hit `PASS_LIMIT`.
 */
export const createRetentionController = (
  adapter: DatabaseAdapter,
  tables: readonly PhysicalTable[],
  { leaseTable: table, now }: { leaseTable: PhysicalTable; now: () => number },
): RetentionController => {
  const expiring = tables.filter(({ retention }) => retention !== undefined);
  const supported = adapter.prune !== undefined;
  const warn = (error: unknown) =>
    console.warn("[hot-updater] Pruning expired rows failed.", error);

  let emergencyPruneAt = 0;
  let emergencyCursor = 0;
  const emergencyPrune = async (
    subset: readonly PhysicalTable[] = expiring,
  ): Promise<number> => {
    if (!supported) return 0;
    const candidates = subset.filter(
      ({ retention }) => retention !== undefined,
    );
    if (candidates.length === 0) return 0;
    const at = now();
    if (at < emergencyPruneAt) return 0;
    emergencyPruneAt =
      at + EMERGENCY_MIN_MS + Math.floor(Math.random() * EMERGENCY_JITTER_MS);
    const index = emergencyCursor % candidates.length;
    const target = candidates[index]!;
    const cutoff = at - target.retention!.ms;
    let deleted = 0;
    try {
      deleted = await adapter.prune!(target, cutoff, PASS_LIMIT);
    } catch (error) {
      if (!isDatabaseStorageFullError(error)) {
        emergencyCursor = (index + 1) % candidates.length;
        warn(error);
        return 0;
      }
      try {
        deleted = await adapter.prune!(
          target,
          cutoff,
          EMERGENCY_FALLBACK_LIMIT,
        );
      } catch (fallbackError) {
        emergencyCursor = (index + 1) % candidates.length;
        warn(fallbackError);
        return 0;
      }
    }
    if (deleted === 0) {
      emergencyCursor = (index + 1) % candidates.length;
    }
    return deleted;
  };

  const prunePass: RetentionController["prunePass"] = async (
    entries,
    { cutoffs, limit },
  ) => {
    if (!supported) {
      return { deleted: {}, total: 0, more: false, moreTables: [] };
    }
    const deleted: Record<string, number> = {};
    const moreTables: string[] = [];
    let total = 0;
    let more = false;
    for (const { model, table: physical } of entries) {
      if (physical.retention === undefined) continue;
      const before = cutoffs[model];
      if (before === undefined) continue;
      let effectiveLimit = limit;
      let removed: number;
      try {
        removed = await adapter.prune!(physical, before, limit);
      } catch (error) {
        if (
          !isDatabaseStorageFullError(error) ||
          limit <= EMERGENCY_FALLBACK_LIMIT
        ) {
          throw error;
        }
        effectiveLimit = EMERGENCY_FALLBACK_LIMIT;
        removed = await adapter.prune!(
          physical,
          before,
          EMERGENCY_FALLBACK_LIMIT,
        );
      }
      deleted[model] = removed;
      total += removed;
      if (removed >= effectiveLimit) {
        more = true;
        moreTables.push(model);
      }
    }
    return { deleted, total, more, moreTables };
  };

  if (!supported || expiring.length === 0) {
    return { adapter, supported, emergencyPrune, prunePass };
  }

  const key = [LEASE_KEY];
  let checkAt = 0;
  let fullSweepAt = 0;
  let backlogTables: Set<string> | null = null;
  // Moves the lease to `due` from `row`: the row it wrote, or null when
  // another writer moved the lease first.
  const lease = async (row: StoredRow | null, due: number) => {
    const value = String(due);
    const guard = { v: row === null ? -1 : Number(row._v) };
    const next = { key: LEASE_KEY, value, _v: guard.v + 1 };
    const op: WriteOp =
      row === null
        ? { type: "insert", table, row: next }
        : { type: "patch", table, key, set: { value }, guard, previous: row };
    return (await adapter.write([op])).ok ? next : null;
  };
  const pass = async () => {
    const at = now();
    if (at < checkAt) return;
    checkAt = at + MINUTE_MS;
    const [row = null] = await adapter.get(table, [key]);
    // Due, or missing: this process reads it again if another takes it first.
    checkAt = row === null ? at : Number(row.value);
    if (checkAt > at) return;
    let held: StoredRow | null;
    try {
      held = await lease(row, at + HOUR_MS);
    } catch (error) {
      if (isDatabaseStorageFullError(error)) {
        const freed = await emergencyPrune(expiring);
        checkAt = at + (freed > 0 ? BACKLOG_MS : MINUTE_MS);
        return;
      }
      throw error;
    }
    if (held === null) return;
    checkAt = at + HOUR_MS;
    // Periodically sweep every expiring table (at least hourly) even during a
    // sustained single-table backlog so smaller expiring tables never starve.
    const fullSweep = backlogTables === null || at >= fullSweepAt;
    const targets = fullSweep
      ? expiring
      : expiring.filter((t) => backlogTables!.has(t.name));
    const full = new Set<string>();
    try {
      for (const t of targets) {
        const removed = await adapter.prune!(
          t,
          at - t.retention!.ms,
          PASS_LIMIT,
        );
        if (removed >= PASS_LIMIT) full.add(t.name);
      }
    } catch (error) {
      // Hands the pass back, due now, so the next writer whose credentials
      // can delete, such as the server, runs it rather than skipping it for
      // an hour. This process tries again in a minute.
      backlogTables = null;
      checkAt = at + MINUTE_MS;
      await lease(held, at).catch(() => null);
      throw error;
    }
    if (fullSweep) fullSweepAt = at + HOUR_MS;
    if (full.size > 0) {
      backlogTables = full;
      checkAt = at + BACKLOG_MS;
      try {
        await lease(held, at + BACKLOG_MS);
      } catch (error) {
        warn(error);
      }
    } else {
      backlogTables = null;
    }
  };
  // Inherits every other member, so it reads the adapter as it is at each
  // call, a proxy's included.
  const wrapped = Object.assign(Object.create(adapter) as DatabaseAdapter, {
    // Before the write, so a pass never deletes what that write stores:
    // rows written already expired go at the next pass.
    async write(ops: readonly WriteOp[]) {
      await pass().catch(warn);
      try {
        return await adapter.write(ops);
      } catch (error) {
        if (isDatabaseStorageFullError(error)) {
          await emergencyPrune(expiring).catch(warn);
        }
        throw error;
      }
    },
  });
  return { adapter: wrapped, supported, emergencyPrune, prunePass };
};

/**
 * The adapter, pruning during its writes with no scheduler: once the lease
 * row in `leaseTable` is due, the write that takes it first runs one bounded
 * pass over the tables with retention, and other writers skip. The next pass
 * is due in an hour, or in 10 seconds (narrowed to backlogged tables) while a
 * pass still found a full batch of expired rows; a pass that fails is due
 * again at once. A backend that expires rows natively, or a schema without
 * retention, gets its adapter back.
 */
export const pruneDuringWrites = (
  adapter: DatabaseAdapter,
  tables: readonly PhysicalTable[],
  options: { leaseTable: PhysicalTable; now: () => number },
): DatabaseAdapter =>
  createRetentionController(adapter, tables, options).adapter;
