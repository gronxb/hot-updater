import {
  DatabaseAdapterInputError,
  definePlugin,
  HotUpdaterConfigError,
  isDatabaseBusyError,
  type HotUpdaterDatabase,
  type PluginEndpoint,
  type PluginPruneHandle,
} from "@hot-updater/plugin-core";

import { backfillReleaseRefs } from "./backfill";
import {
  InsightsBadRequestError,
  InsightsPruneUnsupportedError,
} from "./errors";
import {
  DEFAULT_INSIGHTS_HTTP_RESPONSE,
  type InsightsHttpResponsePolicy,
} from "./eventInput";
import type { BundleEventRow } from "./eventRow";
import { createInsightsModel } from "./model";
import type {
  InsightsCountEventsInput,
  InsightsCountEventSeriesInput,
  InsightsCountLatestEventsInput,
  InsightsCountReleaseInstallationsInput,
  InsightsFindLatestEventsInput,
  InsightsGetAppUsageInput,
  InsightsGetReleaseActivityInput,
  InsightsListEventsInput,
} from "./modelTypes";
import { markOfficial } from "./official";
import { createInsightsProvider } from "./provider";
import {
  countEvents,
  countEventSeries,
  countLatestEvents,
  countReleaseInstallations,
  findLatestEvents,
  getAppUsage,
  getReleaseActivity,
  getUpdateFailures,
  type InsightsUpdateFailuresInput,
  listEvents,
} from "./reads";
import { recordEvent } from "./recordEvent";
import {
  createInsightsRouteHandlers,
  INSIGHTS_DROPPED_HEADER,
  INSIGHTS_ROUTES,
} from "./routes";
import {
  createInsightsSchema,
  DAILY_RETENTION_DAYS,
  DAY_MS,
  INSIGHTS_DAILY_TABLES,
  INSIGHTS_RAW_TABLES,
  type InsightsRetention,
  type InsightsSchema,
  RAW_RETENTION_DAYS,
} from "./schema";

export type { ReleaseRefBackfill } from "./backfill";
export {
  createInsightsAdminReads,
  createInsightsReads,
  type InsightsAdminReadsOptions,
  type InsightsReads,
} from "./adminReads";
export type * from "./domain";
export {
  DEFAULT_INSIGHTS_HTTP_RESPONSE,
  type InsightsHttpResponsePolicy,
} from "./eventInput";
export type {
  BundleEventFailure,
  BundleEventFailureReason,
  BundleEventFailureStage,
  BundleEventRow,
  BundleEventRowBase,
  DatabaseBundleEventMetadata,
} from "./eventRow";
export type {
  InsightsFailureBreakdown,
  InsightsUpdateFailures,
  InsightsUpdateFailuresInput,
} from "./reads";
export {
  InsightsBadRequestError,
  InsightsPruneUnsupportedError,
} from "./errors";
export { createInsightsModel } from "./model";
export type * from "./modelTypes";
export {
  createInsightsProvider,
  type InsightsProviderOptions,
} from "./provider";
export { insightsIdentity, type InsightsIdentityParts } from "./recordEvent";
export { INSIGHTS_DROPPED_HEADER } from "./routes";
export {
  createInsightsSchema,
  DEFAULT_INSIGHTS_RETENTION,
  INSIGHTS_DAILY_TABLES,
  INSIGHTS_RAW_TABLES,
  insightsSchema,
  type InsightsRetention,
  type InsightsSchema,
} from "./schema";
export type * from "./types";
export { toWireOverview, type WireReportingOverview } from "./wire";

const DEFAULT_PRUNE_LIMIT = 500;
const MAX_PRUNE_LIMIT = 5_000;
/** Upper bound on retention days (~100 years) so `days * DAY_MS` stays safe. */
const MAX_RETENTION_DAYS = 36_500;

const EXPIRING_INSIGHTS_TABLES = new Set<string>([
  ...INSIGHTS_RAW_TABLES,
  ...INSIGHTS_DAILY_TABLES,
]);

export interface InsightsPruneInput {
  /** Override raw-table retention days for this prune pass (whole days 1..36500). */
  readonly rawDays?: number;
  /** Override daily-table retention days for this prune pass (whole days >= rawDays, <= 36500). */
  readonly dailyDays?: number;
  /** Maximum rows deleted per table in one pass (1..5000, default 500). */
  readonly limit?: number;
  /** Optional subset of expiring Insights tables to prune in this pass. */
  readonly tables?: readonly string[];
  /** When true, returns the resolved retention cutoffs without deleting rows. */
  readonly dryRun?: boolean;
}

export interface InsightsPruneResult {
  readonly dryRun: boolean;
  readonly rawDays: number;
  readonly dailyDays: number;
  readonly cutoffs: Readonly<Record<string, number>>;
  readonly deleted: Readonly<Record<string, number>>;
  readonly total: number;
  readonly more: boolean;
  /** Tables that hit their batch limit in this pass and may still have expired rows. */
  readonly moreTables?: readonly string[];
}

const HTTP_RESPONSE_POLICIES = new Set<InsightsHttpResponsePolicy>([
  "errors",
  "all",
  "none",
]);

const isWholeDays = (days: unknown): days is number =>
  typeof days === "number" &&
  Number.isSafeInteger(days) &&
  days >= 1 &&
  days <= MAX_RETENTION_DAYS;

const resolvePruneInput = (
  input: InsightsPruneInput | undefined,
  retention: InsightsRetention,
) => {
  const rawDays =
    input?.rawDays !== undefined ? input.rawDays : retention.rawDays;
  const dailyDays =
    input?.dailyDays !== undefined
      ? input.dailyDays
      : Math.max(
          retention.dailyDays,
          typeof rawDays === "number" ? rawDays : retention.rawDays,
        );
  const limit = input?.limit !== undefined ? input.limit : DEFAULT_PRUNE_LIMIT;
  const dryRun = input?.dryRun === true;
  if (!isWholeDays(rawDays) || !isWholeDays(dailyDays) || dailyDays < rawDays) {
    throw new InsightsBadRequestError(
      `Insights prune requires whole days between 1 and ${MAX_RETENTION_DAYS}, with dailyDays at least rawDays; got rawDays ${String(rawDays)} and dailyDays ${String(dailyDays)}.`,
    );
  }
  if (
    typeof limit !== "number" ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_PRUNE_LIMIT
  ) {
    throw new InsightsBadRequestError(
      `Insights prune limit must be a whole number between 1 and ${MAX_PRUNE_LIMIT}; got ${String(limit)}.`,
    );
  }
  let tables: Set<string> | undefined;
  if (input?.tables !== undefined) {
    if (!Array.isArray(input.tables)) {
      throw new InsightsBadRequestError("Invalid prune field: tables.");
    }
    tables = new Set<string>();
    for (const table of input.tables) {
      if (typeof table !== "string" || !EXPIRING_INSIGHTS_TABLES.has(table)) {
        throw new InsightsBadRequestError(
          `Unknown expiring Insights table: ${String(table)}.`,
        );
      }
      tables.add(table);
    }
  }
  return { rawDays, dailyDays, limit, dryRun, tables };
};

const createInsightsApi = (
  db: HotUpdaterDatabase<InsightsSchema>,
  now: () => number,
  retention: InsightsRetention,
  httpResponse: InsightsHttpResponsePolicy,
  pruneHandle?: PluginPruneHandle,
) => ({
  /** How long this plugin keeps its rows. */
  retention,
  /** Which events persist `metadata.http_response` snapshots. */
  httpResponse,
  /** Records one validated event row; a repeated id changes nothing. */
  recordEvent: (event: BundleEventRow) => recordEvent(db, event),
  listEvents: (input: InsightsListEventsInput) => listEvents(db, input),
  findLatestEvents: (input: InsightsFindLatestEventsInput) =>
    findLatestEvents(db, input),
  countLatestEvents: (input: InsightsCountLatestEventsInput) =>
    countLatestEvents(db, input),
  countReleaseInstallations: (input: InsightsCountReleaseInstallationsInput) =>
    countReleaseInstallations(db, input),
  countEvents: (input: InsightsCountEventsInput) => countEvents(db, input),
  countEventSeries: (input: InsightsCountEventSeriesInput) =>
    countEventSeries(db, input),
  getReleaseActivity: (input: InsightsGetReleaseActivityInput) =>
    getReleaseActivity(db, input, now),
  getAppUsage: (input: InsightsGetAppUsageInput) =>
    getAppUsage(db, input, now, retention),
  /** A release's or a channel's update failures, and their breakdown over a time range. */
  getUpdateFailures: (input: InsightsUpdateFailuresInput) =>
    getUpdateFailures(db, input, now, retention),
  /**
   * Moves the stored events a 1.1 server keyed by artifact, and their
   * outcome counts, to their release, reading every stored event of the
   * raw period: `hot-updater db migrate` and `hot-updater init` run it once
   * a database, and an interrupted run can run again.
   */
  backfillReleaseRefs: (options?: { readonly dryRun?: boolean }) =>
    backfillReleaseRefs(db, now, retention, options),
  /**
   * Deletes one bounded batch of expired rows per expiring Insights table on
   * SQL backends. Repeat while `more` is `true` to drain a backlog.
   */
  prune: async (input?: InsightsPruneInput): Promise<InsightsPruneResult> => {
    const { rawDays, dailyDays, limit, dryRun, tables } = resolvePruneInput(
      input,
      retention,
    );
    if (!pruneHandle?.supported) {
      throw new InsightsPruneUnsupportedError();
    }
    const at = now();
    const rawCutoff = at - rawDays * DAY_MS;
    const dailyCutoff = at - dailyDays * DAY_MS;
    const cutoffs: Record<string, number> = {};
    for (const table of INSIGHTS_RAW_TABLES) {
      if (tables === undefined || tables.has(table)) cutoffs[table] = rawCutoff;
    }
    for (const table of INSIGHTS_DAILY_TABLES) {
      if (tables === undefined || tables.has(table)) {
        cutoffs[table] = dailyCutoff;
      }
    }
    if (dryRun) {
      return {
        dryRun: true,
        rawDays,
        dailyDays,
        cutoffs,
        deleted: {},
        total: 0,
        more: false,
        moreTables: [],
      };
    }
    const result = await pruneHandle.pass({ cutoffs, limit });
    return {
      dryRun: false,
      rawDays,
      dailyDays,
      cutoffs,
      ...result,
    };
  },
});

export type InsightsApi = ReturnType<typeof createInsightsApi>;

/** `GET /failures`'s query: a scope, an optional release, and a time range or none. */
const readFailuresQuery = (url: URL): InsightsUpdateFailuresInput => {
  const query = url.searchParams;
  const time = (name: string) => {
    const value = query.get(name);
    return value === null ? undefined : Number(value);
  };
  const [start, end] = [time("start"), time("end")];
  const platform = query.get("platform");
  const releaseId = query.get("releaseId");
  if (
    (platform !== "ios" && platform !== "android") ||
    (start === undefined) !== (end === undefined)
  ) {
    throw new DatabaseAdapterInputError("invalid-query");
  }
  return {
    platform,
    channel: query.get("channel") ?? "",
    ...(releaseId === null ? {} : { releaseId }),
    ...(start === undefined ? {} : { timeRange: { start, end: end! } }),
  };
};

/**
 * The admin route of the update failures read: a release's (`releaseId`)
 * since its first report, or over `start`–`end`, or a channel's over a range,
 * which covers at most 30 days.
 */
const failuresEndpoint = (api: InsightsApi): PluginEndpoint => ({
  access: "admin",
  method: "GET",
  path: "/failures",
  handler: async (request) => {
    try {
      return Response.json(
        await api.getUpdateFailures(readFailuresQuery(new URL(request.url))),
        { headers: { "cache-control": "private, no-store" } },
      );
    } catch (error) {
      if (error instanceof DatabaseAdapterInputError) {
        return Response.json(
          {
            error:
              "Send platform and channel, and releaseId or start and end in epoch milliseconds, at most 30 days apart.",
          },
          { status: 400 },
        );
      }
      if (!isDatabaseBusyError(error)) throw error;
      return Response.json(
        { error: "Service unavailable" },
        { status: 503, headers: { "retry-after": "5" } },
      );
    }
  },
});

const parsePruneRequest = async (
  request: Request,
): Promise<InsightsPruneInput> => {
  const text = (await request.text()).trim();
  if (text.length === 0) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new InsightsBadRequestError("Invalid JSON body.");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new InsightsBadRequestError("Request body must be a JSON object.");
  }
  const record = parsed as Record<string, unknown>;
  if (record.rawDays !== undefined && typeof record.rawDays !== "number") {
    throw new InsightsBadRequestError("Invalid prune field: rawDays.");
  }
  if (record.dailyDays !== undefined && typeof record.dailyDays !== "number") {
    throw new InsightsBadRequestError("Invalid prune field: dailyDays.");
  }
  if (record.limit !== undefined && typeof record.limit !== "number") {
    throw new InsightsBadRequestError("Invalid prune field: limit.");
  }
  if (record.dryRun !== undefined && typeof record.dryRun !== "boolean") {
    throw new InsightsBadRequestError("Invalid prune field: dryRun.");
  }
  if (record.tables !== undefined && !Array.isArray(record.tables)) {
    throw new InsightsBadRequestError("Invalid prune field: tables.");
  }
  return {
    ...(record.rawDays === undefined ? {} : { rawDays: record.rawDays }),
    ...(record.dailyDays === undefined ? {} : { dailyDays: record.dailyDays }),
    ...(record.limit === undefined ? {} : { limit: record.limit }),
    ...(record.dryRun === undefined ? {} : { dryRun: record.dryRun }),
    ...(record.tables === undefined
      ? {}
      : { tables: record.tables as readonly string[] }),
  };
};

const pruneEndpoint = (api: InsightsApi): PluginEndpoint => ({
  access: "admin",
  method: "POST",
  path: "/prune",
  handler: async (request) => {
    try {
      const input = await parsePruneRequest(request);
      return Response.json(await api.prune(input), {
        headers: { "cache-control": "private, no-store" },
      });
    } catch (error) {
      if (
        error instanceof InsightsBadRequestError ||
        error instanceof InsightsPruneUnsupportedError
      ) {
        return Response.json({ error: error.message }, { status: 400 });
      }
      if (!isDatabaseBusyError(error)) throw error;
      return Response.json(
        { error: "Service unavailable" },
        { status: 503, headers: { "retry-after": "5" } },
      );
    }
  },
});

export interface InsightsOptions {
  /**
   * How long to keep rows, in whole days: `rawDays` (30 by default) for raw
   * events and hourly rollups, `dailyDays` (400 by default) for daily
   * rollups and each installation's latest event. Each is at least 1, and
   * `dailyDays` at least `rawDays`.
   */
  readonly retention?: Partial<InsightsRetention>;
  /**
   * Which events persist `metadata.http_response` snapshots:
   * - `"errors"` (default): persist only on `UPDATE_FAILED` reports.
   * - `"all"`: persist on every report carrying `httpResponse`.
   * - `"none"`: never persist `http_response`.
   */
  readonly httpResponse?: InsightsHttpResponsePolicy;
}

const retentionOf = ({ retention }: InsightsOptions): InsightsRetention => {
  const rawDays = retention?.rawDays ?? RAW_RETENTION_DAYS;
  const dailyDays = retention?.dailyDays ?? DAILY_RETENTION_DAYS;
  if (!isWholeDays(rawDays) || !isWholeDays(dailyDays) || dailyDays < rawDays) {
    throw new HotUpdaterConfigError(
      `insights({ retention }) takes whole days of at least 1, with dailyDays at least rawDays; got rawDays ${rawDays} and dailyDays ${dailyDays}.`,
    );
  }
  return { rawDays, dailyDays };
};

const httpResponseOf = ({
  httpResponse,
}: InsightsOptions): InsightsHttpResponsePolicy => {
  if (httpResponse === undefined) return DEFAULT_INSIGHTS_HTTP_RESPONSE;
  if (!HTTP_RESPONSE_POLICIES.has(httpResponse)) {
    throw new HotUpdaterConfigError(
      `insights({ httpResponse }) must be "errors", "all", or "none"; got ${JSON.stringify(httpResponse)}.`,
    );
  }
  return httpResponse;
};

/**
 * Insights: bundle lifecycle events and update failures, each
 * installation's latest event, and the counters, gauges, and sketches its
 * reads come from, each kept for its retention. It serves `POST /events` to
 * clients, and the Insights reads, update failures, pruning, and retention to admins.
 */
export const insights = (options: InsightsOptions = {}) => {
  const retention = retentionOf(options);
  const httpResponse = httpResponseOf(options);
  const plugin = definePlugin({
    id: "insights",
    // Keeps its tables' names: bundle_events, bundle_event_heads, insights_*.
    namespace: false,
    schemaVersion: "1.0.0",
    schema: createInsightsSchema(retention),
    init: ({ db, now, prune, storageHealth }) => {
      const api = createInsightsApi(db, now, retention, httpResponse, prune);
      const routes = createInsightsRouteHandlers(
        createInsightsProvider(createInsightsModel(api), { httpResponse }),
        {
          now,
          storageHealth,
          ...(prune?.supported
            ? { onStorageShed: () => prune.emergency() }
            : {}),
        },
      );
      // Declared, so the plugin's type names no runtime's Response.
      const endpoints: PluginEndpoint[] = [
        ...INSIGHTS_ROUTES.map(({ access, method, path, handler }) => ({
          access,
          method,
          path,
          handler: (
            request: Request,
            params: Readonly<Record<string, string>>,
          ) => routes[handler](params, request),
        })),
        failuresEndpoint(api),
        {
          access: "admin",
          method: "GET",
          path: "/retention",
          handler: async () => Response.json(retention),
        },
        pruneEndpoint(api),
      ];
      return { api, endpoints };
    },
    // Apps report their events through the SDK's Insights client plugin.
    cli: {
      clientPlugin: {
        module: "@hot-updater/plugin-insights/client",
        name: "insights",
      },
    },
  });
  // Only this factory may take the id; tooling and the console tell it by the mark.
  return markOfficial(plugin);
};

export type InsightsEnvSource =
  | Readonly<Record<string, unknown>>
  | ((name: string) => string | undefined);

const readEnvRaw = (
  source: InsightsEnvSource | undefined,
  name: string,
): unknown => {
  if (source === undefined) return undefined;
  return typeof source === "function" ? source(name) : source[name];
};

const readEnvString = (
  source: InsightsEnvSource | undefined,
  name: string,
): string | undefined => {
  const raw = readEnvRaw(source, name);
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return trimmed.length === 0 ? undefined : trimmed;
};

const parseWholeDaysEnv = (
  source: InsightsEnvSource | undefined,
  name: string,
): number | undefined => {
  const raw = readEnvRaw(source, name);
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === "number") {
    if (!isWholeDays(raw)) {
      console.error(
        `[hot-updater] Ignoring invalid ${name}=${JSON.stringify(raw)}; expected a whole number of days between 1 and ${MAX_RETENTION_DAYS}.`,
      );
      return undefined;
    }
    return raw;
  }
  if (typeof raw !== "string") {
    console.error(
      `[hot-updater] Ignoring invalid ${name}=${JSON.stringify(raw)}; expected a whole number of days between 1 and ${MAX_RETENTION_DAYS}.`,
    );
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  if (!/^\d+$/u.test(trimmed)) {
    console.error(
      `[hot-updater] Ignoring invalid ${name}=${JSON.stringify(raw)}; expected a whole number of days between 1 and ${MAX_RETENTION_DAYS}.`,
    );
    return undefined;
  }
  const value = Number(trimmed);
  if (!isWholeDays(value)) {
    console.error(
      `[hot-updater] Ignoring invalid ${name}=${JSON.stringify(raw)}; expected a whole number of days between 1 and ${MAX_RETENTION_DAYS}.`,
    );
    return undefined;
  }
  return value;
};

/**
 * Parses optional `HOT_UPDATER_INSIGHTS_*` settings from an environment object
 * or getter without ever throwing on malformed values, so a typo in an
 * optional retention variable never crashes OTA server startup.
 */
export const parseInsightsEnvOptions = (
  source?: InsightsEnvSource,
): InsightsOptions => {
  const parsedRawDays = parseWholeDaysEnv(
    source,
    "HOT_UPDATER_INSIGHTS_RAW_DAYS",
  );
  const parsedDailyDays = parseWholeDaysEnv(
    source,
    "HOT_UPDATER_INSIGHTS_DAILY_DAYS",
  );
  const rawDays = parsedRawDays ?? RAW_RETENTION_DAYS;
  let dailyDays = parsedDailyDays ?? Math.max(DAILY_RETENTION_DAYS, rawDays);
  if (dailyDays < rawDays) {
    console.error(
      `[hot-updater] HOT_UPDATER_INSIGHTS_DAILY_DAYS (${dailyDays}) is less than HOT_UPDATER_INSIGHTS_RAW_DAYS (${rawDays}); clamping dailyDays to ${rawDays}.`,
    );
    dailyDays = rawDays;
  }
  const rawPolicy = readEnvString(source, "HOT_UPDATER_INSIGHTS_HTTP_RESPONSE");
  let httpResponse: InsightsHttpResponsePolicy | undefined;
  if (rawPolicy !== undefined) {
    const normalized = rawPolicy.toLowerCase() as InsightsHttpResponsePolicy;
    if (HTTP_RESPONSE_POLICIES.has(normalized)) {
      httpResponse = normalized;
    } else {
      console.error(
        `[hot-updater] Ignoring invalid HOT_UPDATER_INSIGHTS_HTTP_RESPONSE=${JSON.stringify(rawPolicy)}; expected "errors", "all", or "none".`,
      );
    }
  }
  return {
    ...(parsedRawDays === undefined && parsedDailyDays === undefined
      ? {}
      : { retention: { rawDays, dailyDays } }),
    ...(httpResponse === undefined ? {} : { httpResponse }),
  };
};

/**
 * Builds the official `insights()` plugin from environment variables
 * (`HOT_UPDATER_INSIGHTS_RAW_DAYS`, `HOT_UPDATER_INSIGHTS_DAILY_DAYS`,
 * `HOT_UPDATER_INSIGHTS_HTTP_RESPONSE`), falling back safely on invalid values.
 */
export const insightsFromEnv = (source?: InsightsEnvSource) =>
  insights(parseInsightsEnvOptions(source));
