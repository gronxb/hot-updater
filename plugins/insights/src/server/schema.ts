import { defineAggregate, defineTable } from "@hot-updater/plugin-core";

export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;

/** How long Insights keeps its rows, in whole days. Lifetime counters are kept. */
export interface InsightsRetention {
  /** Raw events and hourly rollups. */
  readonly rawDays: number;
  /** Daily rollups, and each installation's latest event and the gauges that count it. */
  readonly dailyDays: number;
}

/**
 * The default periods: 30 days for raw events and hourly rollups (matching
 * Console's 30-day charts), and 13 months as 400 days for daily rollups and
 * latest installation heads so the same month a year ago stays whole.
 */
export const RAW_RETENTION_DAYS = 30;
export const DAILY_RETENTION_DAYS = 400;
export const DEFAULT_INSIGHTS_RETENTION: InsightsRetention = {
  rawDays: RAW_RETENTION_DAYS,
  dailyDays: DAILY_RETENTION_DAYS,
};

/** Logical Insights tables that expire after `rawDays`. */
export const INSIGHTS_RAW_TABLES = [
  "bundle_events",
  "insights_overview",
  "insights_sketches",
  "insights_outcomes",
  "insights_failures",
] as const;

/** Logical Insights tables that expire after `dailyDays`. */
export const INSIGHTS_DAILY_TABLES = [
  "bundle_event_heads",
  "insights_overview_daily",
  "insights_sketches_daily",
  "insights_distribution",
  "insights_builtin_distribution",
  "insights_latest_by_bundle",
] as const;

/** Rows keyed by a bucket that expire `days` after it starts. */
interface BucketRetention {
  readonly field: "bucket_start_ms";
  readonly days: number;
}
const bucketRetention = (days: number): BucketRetention => ({
  field: "bucket_start_ms",
  days,
});

/** Every kind of row the table keeps belongs in installation history. */
const MOVEMENTS = new Set([
  "UPDATE_DOWNLOADED",
  "UPDATE_APPLIED",
  "RECOVERED",
  "UPDATE_FAILED",
  "UNCHANGED",
]);

/** A failed update check: it names no target bundle, so no bundle list shows it. */
export const isFailedCheck = (row: {
  readonly type: string;
  readonly metadata: unknown;
}): boolean =>
  row.type === "UPDATE_FAILED" &&
  (row.metadata as { failure?: { stage?: unknown } } | null)?.failure?.stage ===
    "check";

type StoredRow = {
  readonly type: string;
  readonly from_release_id: string | null;
  readonly from_bundle_id: string | null;
  readonly to_release_id: string | null;
  readonly to_bundle_id: string;
  readonly metadata: unknown;
};

const metadataOf = (row: { readonly metadata: unknown }) =>
  (row.metadata ?? {}) as {
    readonly change?: { readonly kinds?: readonly string[] };
    readonly late?: true;
    readonly implied_download?: true;
  };

/** A download or apply that arrived after its target ran: it counts nothing. */
export const isLateEvent = (row: { readonly metadata: unknown }): boolean =>
  metadataOf(row).late === true;

/**
 * Whether a stored row launched its installation into a bundle release: an
 * apply, or a kept UNCHANGED row that moved the installation to another
 * bundle of a release, as when the apply report never arrived or a rollback
 * to the built-in bundle took it there. A first report, a release change of
 * the bundle already running, and a late row launch nothing.
 */
export const isLaunch = (row: StoredRow): boolean => {
  if (isLateEvent(row)) return false;
  if (row.type === "UPDATE_APPLIED") return true;
  if (row.type !== "UNCHANGED") return false;
  const kinds = metadataOf(row).change?.kinds ?? [];
  return (
    kinds.includes("bundle") &&
    !kinds.includes("first_seen") &&
    row.to_release_id !== null
  );
};

/**
 * What a ref names a bundle by. `release`: its release ID, so two releases
 * of one artifact in one channel and platform, as a promote back into the
 * channel makes them, count apart; a row without one, such as a report from
 * the built-in bundle, is named by the bundle ID it reports. `artifact`: the
 * artifact ID, as 1.1 servers wrote refs, which only the backfill of their
 * rows (`backfillReleaseRefs`) still reads.
 */
export type BundleRefKey = "release" | "artifact";

const sideRef = (
  key: BundleRefKey,
  releaseId: string | null,
  bundleId: string,
): string => (key === "release" ? (releaseId ?? bundleId) : bundleId);

/**
 * The bundle a stored row's bundle filter matches: `from:<bundle>` for a
 * recovery; `to:<bundle>` for a download, an apply, and an update failure;
 * `on:<bundle>` for an UNCHANGED row that launched a bundle (`isLaunch`), a
 * key no other row uses. None for a failed check, which targets no bundle, a
 * late row, or any other UNCHANGED row. Each names its bundle by `key`.
 */
export const bundleRefsOf = (
  row: StoredRow,
  key: BundleRefKey = "release",
): string[] => {
  if (isFailedCheck(row) || isLateEvent(row)) return [];
  if (row.type === "RECOVERED") {
    return [`from:${sideRef(key, row.from_release_id, row.from_bundle_id!)}`];
  }
  if (row.type === "UNCHANGED") {
    return isLaunch(row)
      ? [`on:${sideRef(key, row.to_release_id, row.to_bundle_id)}`]
      : [];
  }
  return [`to:${sideRef(key, row.to_release_id, row.to_bundle_id)}`];
};

/**
 * The hourly outcome rows a stored row counts in, as `[type, bundle ref]`:
 * its bundle filter's (`bundleRefsOf`), and a download that a launch or
 * crash implied, in its bundle's download hour, so the download series
 * covers what the release's downloads count.
 */
export const outcomeRefsOf = (
  row: StoredRow,
  key: BundleRefKey = "release",
): (readonly [type: string, ref: string])[] => [
  ...bundleRefsOf(row, key).map((ref) => [row.type, ref] as const),
  ...(metadataOf(row).implied_download === true
    ? [
        [
          "UPDATE_DOWNLOADED",
          row.type === "RECOVERED"
            ? `to:${sideRef(key, row.from_release_id, row.from_bundle_id!)}`
            : `to:${sideRef(key, row.to_release_id, row.to_bundle_id)}`,
        ] as const,
      ]
    : []),
];

/** The key a bundle filter reads, as `bundleRefsOf` writes it. */
export const bundleRefOfFilter = (filter: {
  readonly type: string;
  readonly fromReleaseId?: string;
  readonly toReleaseId?: string;
}): string =>
  filter.type === "RECOVERED"
    ? `from:${filter.fromReleaseId}`
    : filter.type === "UNCHANGED"
      ? `on:${filter.toReleaseId}`
      : `to:${filter.toReleaseId}`;

/**
 * Downloads, applies, recoveries, update failures, and the UNCHANGED
 * reports that changed what their installation runs, whole. An UNCHANGED
 * report that changes nothing counts as a launch and moves its
 * installation's head, but no row keeps it.
 */
const bundleEvents = (days: number) =>
  defineTable(
    {
      id: { type: "string", maxLength: 36 },
      type: { type: "string", maxLength: 32 },
      install_id: { type: "string", maxLength: 255 },
      user_id: { type: "string", maxLength: 255, required: false },
      from_release_id: { type: "string", maxLength: 36, required: false },
      from_bundle_id: { type: "string", maxLength: 36, required: false },
      to_release_id: { type: "string", maxLength: 36, required: false },
      to_bundle_id: { type: "string", maxLength: 36 },
      platform: { type: "string", maxLength: 16 },
      app_version: { type: "string" },
      channel: { type: "string" },
      metadata: { type: "json" },
      received_at_ms: { type: "integer" },
    },
    {
      key: ["id"],
      derived: {
        /** The UTC day the event was received in. */
        day: {
          type: "integer",
          compute: (row) => row.received_at_ms - (row.received_at_ms % DAY_MS),
        },
        /** Every stored event belongs in installation history. */
        movement_install_id: {
          type: "string",
          compute: (row) => (MOVEMENTS.has(row.type) ? row.install_id : null),
        },
        /**
         * The bundle a bundle filter matches (`bundleRefsOf`), by release.
         * Rows a 1.1 server wrote name the artifact until
         * `backfillReleaseRefs` rewrites them.
         */
        bundle_ref: {
          type: "string",
          multi: true,
          compute: (row) => bundleRefsOf(row),
        },
      },
      indexes: {
        movementsByInstall: {
          eq: ["movement_install_id"],
          sort: ["received_at_ms"],
        },
        byBundle: {
          eq: ["platform", "channel", "type", "bundle_ref", "day"],
          sort: ["received_at_ms"],
        },
        /** Events of every scope by day, for the console's unfiltered event list. */
        byDay: { eq: ["day"], sort: ["received_at_ms"] },
      },
      // A day's events go together, oldest days first, walking `byDay`.
      retention: { field: "day", days },
    },
  );

/**
 * Each installation's latest event, whole, so reading it is one point read.
 * Its gauges count it in the UTC day of that event. An update failure moves
 * nothing, so no head holds one.
 */
const bundleEventHeads = (days: number) =>
  defineTable(
    {
      install_id: { type: "string", maxLength: 255 },
      id: { type: "string", maxLength: 36 },
      type: { type: "string", maxLength: 32 },
      user_id: { type: "string", maxLength: 255, required: false },
      from_release_id: { type: "string", maxLength: 36, required: false },
      from_bundle_id: { type: "string", maxLength: 36, required: false },
      to_release_id: { type: "string", maxLength: 36, required: false },
      to_bundle_id: { type: "string", maxLength: 36 },
      platform: { type: "string", maxLength: 16 },
      app_version: { type: "string" },
      channel: { type: "string" },
      metadata: { type: "json" },
      received_at_ms: { type: "integer" },
    },
    {
      key: ["install_id"],
      indexes: { byUser: { eq: ["user_id"], sort: ["install_id"] } },
      // An installation unseen for the daily period is gone, with its gauges' day.
      retention: { field: "received_at_ms", days },
    },
  );

/**
 * Shards are keyed by install id. Counters are blind increments and never
 * conflict, so they keep 8. Gauges and sketches are read, merged, and written
 * back. B3's rollout gate on PostgreSQL retried 2.4% of transactions at 8
 * shards and 1.3% at 16. DynamoDB's transactions take longer, so D8's gate
 * on DynamoDB Local retried 2–24% at 16, almost all on gauge rows, and 1–5%
 * with gauges at 32. Sketches stay at 16: each shard row carries 2 KB of
 * registers that every read merges.
 *
 * Every Insights aggregate is `batched`: on DynamoDB and Firestore, which
 * bill each write, an event's changes apply after it commits, merged with
 * other events' into one write per row, on one shard per writer.
 */
const COUNTER_SHARDS = 8;
const GAUGE_SHARDS = 32;
const SKETCH_SHARDS = 16;

/** Rows keyed by a hashed identity (scope and period) and a bucket. */
const identityFields = {
  identity: { type: "string", maxLength: 32 },
  bucket_start_ms: { type: "integer" },
} as const;
const window = { eq: ["identity"], sort: ["bucket_start_ms"] } as const;

/** What a release or channel row counts in every period kind. */
const WINDOW_COUNTERS = [
  "downloads",
  "failed_launches",
  "patch_downloads",
  "patch_fallbacks",
] as const;

/**
 * Hourly or daily counters: a release or channel row counts downloads,
 * launches that crashed and recovered (`failed_launches`), and downloads a
 * patch delivered and those that fell back from one.
 */
const counters = (retention: BucketRetention) =>
  defineAggregate(identityFields, {
    key: ["identity", "bucket_start_ms"],
    counters: WINDOW_COUNTERS,
    shards: COUNTER_SHARDS,
    batched: true,
    indexes: { window },
    retention,
  });

/**
 * A release's counters since its first report, at bucket 0: the windowed
 * counters, its applies, which the bundle list reads, and its failed updates
 * (`failed_updates`), since no breakdown row outlives the raw period; windowed
 * reads sum `insights_failures` instead.
 */
const lifetimeCounters = () =>
  defineAggregate(identityFields, {
    key: ["identity", "bucket_start_ms"],
    counters: [...WINDOW_COUNTERS, "applies", "failed_updates"],
    shards: COUNTER_SHARDS,
    batched: true,
    indexes: { window },
  });

/**
 * Unique-installation sketches of one period kind: a usage row's active
 * installations (`activity_users`), and a `failure` or `check` row's
 * installations whose update or update check failed (`failed_users`).
 */
const sketches = (retention: BucketRetention) =>
  defineAggregate(identityFields, {
    key: ["identity", "bucket_start_ms"],
    distinct: ["activity_users", "failed_users"],
    shards: SKETCH_SHARDS,
    batched: true,
    indexes: { window },
    retention,
  });

/** Installations whose update to a release failed, since its first failure: kept, at bucket 0. */
const lifetimeSketches = () =>
  defineAggregate(identityFields, {
    key: ["identity", "bucket_start_ms"],
    distinct: ["failed_users"],
    shards: SKETCH_SHARDS,
    batched: true,
    indexes: { window },
  });

/**
 * Update failures by what failed, a row an hour. `release_id` is the failed
 * update's target release, or empty for a failed check or an unknown target.
 * `stage` and `reason` say where and why it failed, and `detail` what else
 * the client knew, as the JSON array `[resource, httpStatus, originCode,
 * transport]`. Every index is in key order, so its counters stay blind
 * increments.
 */
const insightsFailures = (retention: BucketRetention) =>
  defineAggregate(
    {
      platform: { type: "string", maxLength: 16 },
      channel: { type: "string" },
      bucket_start_ms: { type: "integer" },
      release_id: { type: "string", maxLength: 36 },
      stage: { type: "string", maxLength: 16 },
      reason: { type: "string", maxLength: 64 },
      detail: { type: "string", maxLength: 160 },
    },
    {
      key: [
        "platform",
        "channel",
        "bucket_start_ms",
        "release_id",
        "stage",
        "reason",
        "detail",
      ],
      counters: ["events"],
      shards: COUNTER_SHARDS,
      batched: true,
      indexes: {
        byScope: { eq: ["platform", "channel"], sort: ["bucket_start_ms"] },
      },
      retention,
    },
  );

/** Installations counted in the UTC day of their latest event, so reads sum whole UTC days. */
const insightsDistribution = (retention: BucketRetention) =>
  defineAggregate(
    {
      channel: { type: "string" },
      platform: { type: "string", maxLength: 16 },
      app_version: { type: "string" },
      release_id: { type: "string", maxLength: 36 },
      bucket_start_ms: { type: "integer" },
    },
    {
      key: [
        "channel",
        "platform",
        "app_version",
        "release_id",
        "bucket_start_ms",
      ],
      gauges: ["latest_installations"],
      shards: GAUGE_SHARDS,
      batched: true,
      indexes: {
        byScope: { eq: ["channel", "platform"], sort: ["bucket_start_ms"] },
        byVersion: {
          eq: ["channel", "platform", "app_version"],
          sort: ["bucket_start_ms"],
        },
      },
      retention,
    },
  );

/**
 * The installations of `insights_distribution` that run their native build's
 * built-in bundle, by its ID (`builtin_bundle_id`), within the same rows:
 * reads move them out of the row of their release, or of no release.
 */
const insightsBuiltinDistribution = (retention: BucketRetention) =>
  defineAggregate(
    {
      channel: { type: "string" },
      platform: { type: "string", maxLength: 16 },
      app_version: { type: "string" },
      release_id: { type: "string", maxLength: 36 },
      builtin_bundle_id: { type: "string", maxLength: 36 },
      bucket_start_ms: { type: "integer" },
    },
    {
      key: [
        "channel",
        "platform",
        "app_version",
        "release_id",
        "builtin_bundle_id",
        "bucket_start_ms",
      ],
      gauges: ["latest_installations"],
      shards: GAUGE_SHARDS,
      batched: true,
      indexes: {
        byScope: { eq: ["channel", "platform"], sort: ["bucket_start_ms"] },
        byVersion: {
          eq: ["channel", "platform", "app_version"],
          sort: ["bucket_start_ms"],
        },
      },
      retention,
    },
  );

/**
 * Latest events by the artifact they came from or went to, bucketed like
 * the distribution, as 1.1 servers wrote them. Nothing writes or reads it
 * since a bundle's installations come from `insights_distribution`, which
 * names the release; it stays declared so retention still empties the rows
 * a 1.1 server wrote.
 */
const insightsLatestByBundle = (retention: BucketRetention) =>
  defineAggregate(
    {
      platform: { type: "string", maxLength: 16 },
      channel: { type: "string" },
      bundle_field: { type: "string", maxLength: 16 },
      bundle_id: { type: "string", maxLength: 36 },
      type: { type: "string", maxLength: 32 },
      bucket_start_ms: { type: "integer" },
    },
    {
      key: [
        "platform",
        "channel",
        "bundle_field",
        "bundle_id",
        "type",
        "bucket_start_ms",
      ],
      gauges: ["installations"],
      shards: GAUGE_SHARDS,
      batched: true,
      indexes: {
        byBundle: {
          eq: ["platform", "channel", "bundle_field", "bundle_id", "type"],
          sort: ["bucket_start_ms"],
        },
      },
      retention,
    },
  );

/**
 * Stored events by outcome and the bundle a bundle filter matches, a row an
 * hour, which a failed check has none of; and every stored event, a row a UTC
 * day (`DAILY_EVENTS`). Bundle counts sum the hourly rows, and event lists
 * read either to skip days without events. `bundle_ref` names the release
 * (`outcomeRefsOf`); a 1.1 server's rows name the artifact until
 * `backfillReleaseRefs` moves their counts.
 */
const insightsOutcomes = (retention: BucketRetention) =>
  defineAggregate(
    {
      platform: { type: "string", maxLength: 16 },
      channel: { type: "string" },
      type: { type: "string", maxLength: 32 },
      bundle_ref: { type: "string", maxLength: 41 },
      bucket_start_ms: { type: "integer" },
    },
    {
      key: ["platform", "channel", "type", "bundle_ref", "bucket_start_ms"],
      counters: ["events"],
      shards: COUNTER_SHARDS,
      batched: true,
      indexes: {
        byRef: {
          eq: ["platform", "channel", "type", "bundle_ref"],
          sort: ["bucket_start_ms"],
        },
      },
      // The per-day rows too: they count raw events, which keep the raw period.
      retention,
    },
  );

/**
 * The `insights_outcomes` identity that counts every stored event, for the
 * global event list. Its bucket is a UTC day, not an hour. Every event's
 * platform is ios or android, so no outcome row of a bundle filter shares it.
 */
export const DAILY_EVENTS = {
  platform: "*",
  channel: "",
  type: "",
  bundle_ref: "",
} as const;

/**
 * Insights' tables, each expiring after its period. The periods are values
 * the engine applies at runtime; the tables and indexes are the same for
 * any periods.
 */
export const createInsightsSchema = ({
  rawDays,
  dailyDays,
}: InsightsRetention = DEFAULT_INSIGHTS_RETENTION) => {
  const hourly = bucketRetention(rawDays);
  const daily = bucketRetention(dailyDays);
  return {
    bundle_events: bundleEvents(rawDays),
    bundle_event_heads: bundleEventHeads(dailyDays),
    /** Hourly counters and sketches: the raw period. */
    insights_overview: counters(hourly),
    insights_sketches: sketches(hourly),
    /** Daily counters and sketches: the daily period. */
    insights_overview_daily: counters(daily),
    insights_sketches_daily: sketches(daily),
    /** A release's counters since its first event, and its failed installations: kept. */
    insights_overview_lifetime: lifetimeCounters(),
    insights_sketches_lifetime: lifetimeSketches(),
    insights_distribution: insightsDistribution(daily),
    insights_builtin_distribution: insightsBuiltinDistribution(daily),
    insights_latest_by_bundle: insightsLatestByBundle(daily),
    insights_outcomes: insightsOutcomes(hourly),
    insights_failures: insightsFailures(hourly),
  } as const;
};

export const insightsSchema = createInsightsSchema();

export type InsightsSchema = typeof insightsSchema;
