import {
  coreSchema,
  createMemoryAdapter,
  DatabaseStorageFullError,
  toolingTargetOf,
  type StorageHealthController,
} from "@hot-updater/plugin-core";
import {
  createPluginTestHarness,
  createReleaseCatalogTestStorage,
} from "@hot-updater/test-utils";
import { describe, expect, it, vi } from "vitest";

import { HotUpdaterConfigError } from "../../assembly/configError";
import { createHotUpdater } from "../../index";
import {
  insights,
  INSIGHTS_DROPPED_HEADER,
  insightsFromEnv,
  parseInsightsEnvOptions,
} from "./index";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const T = Date.UTC(2026, 8, 23, 10);

/** The plugin's physical tables, without core's. */
const tablesOf = (plugin: ReturnType<typeof insights>) =>
  toolingTargetOf([plugin]).schema.tables.filter(
    ({ name }) => !coreSchema.tables.some((core) => core.name === name),
  );

/** Each Insights table's retention in days, or null where rows are kept. */
const periods = (plugin: ReturnType<typeof insights>) =>
  Object.fromEntries(
    tablesOf(plugin).map((table) => [
      table.name,
      table.retention ? table.retention.ms / DAY : null,
    ]),
  );

describe("insights retention", () => {
  it("keeps raw events and hourly rows 30 days, daily rows and heads 400, lifetime rows always", () => {
    expect(periods(insights())).toEqual({
      bundle_events: 30,
      bundle_event_heads: 400,
      insights_overview: 30,
      insights_sketches: 30,
      insights_overview_daily: 400,
      insights_sketches_daily: 400,
      insights_overview_lifetime: null,
      insights_sketches_lifetime: null,
      insights_distribution: 400,
      insights_builtin_distribution: 400,
      insights_latest_by_bundle: 400,
      insights_outcomes: 30,
      insights_failures: 30,
    });
  });

  it("takes other periods, whose tables are the same", () => {
    const plugin = insights({ retention: { rawDays: 30, dailyDays: 60 } });

    expect(periods(plugin)).toMatchObject({
      bundle_events: 30,
      bundle_event_heads: 60,
      insights_overview: 30,
      insights_overview_daily: 60,
      insights_overview_lifetime: null,
      insights_distribution: 60,
      insights_builtin_distribution: 60,
      insights_outcomes: 30,
    });
    const tables = (value: ReturnType<typeof insights>) =>
      tablesOf(value).map(({ retention: _retention, ...table }) => table);
    expect(tables(plugin)).toEqual(tables(insights()));
    expect(periods(insights({ retention: { rawDays: 7 } }))).toMatchObject({
      bundle_events: 7,
      bundle_event_heads: 400,
    });
  });

  it("refuses periods under a day, fractions, or a daily period under the raw one", () => {
    for (const retention of [
      { rawDays: 0 },
      { dailyDays: 0 },
      { rawDays: 1.5 },
      { rawDays: 30, dailyDays: 10 },
      { rawDays: 500 },
    ]) {
      expect(() => insights({ retention })).toThrow(HotUpdaterConfigError);
    }
  });

  it("reports its periods through its API and its admin route", async () => {
    const hotUpdater = createHotUpdater({
      clientAccess: "public",
      database: { name: "memory", adapter: createMemoryAdapter() },
      storage: createReleaseCatalogTestStorage(),
      plugins: [insights({ retention: { rawDays: 30, dailyDays: 60 } })],
    });

    expect(hotUpdater.api.insights.retention).toEqual({
      rawDays: 30,
      dailyDays: 60,
    });
    const response = await hotUpdater.handlers.admin(
      new Request("https://admin.example.com/retention"),
    );
    await expect(response.json()).resolves.toEqual({
      rawDays: 30,
      dailyDays: 60,
    });
  });

  it("reads hourly rows only within the raw period", async () => {
    const harness = await createPluginTestHarness(
      insights({ retention: { rawDays: 30, dailyDays: 60 } }),
      { adapter: createMemoryAdapter() },
    );
    harness.setNow(() => T);

    const usage = await harness.api.getAppUsage({
      channel: "production",
      platform: "ios",
      timeRange: { start: T - 40 * DAY, end: T },
      intervalMs: HOUR,
    });

    expect(usage.coverage).toEqual({ kind: "partial", sinceMs: T - 30 * DAY });
  });

  it("parses insightsFromEnv safely without crashing on malformed optional values", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(parseInsightsEnvOptions({})).toEqual({});
    expect(
      parseInsightsEnvOptions({
        HOT_UPDATER_INSIGHTS_RAW_DAYS: "14",
        HOT_UPDATER_INSIGHTS_DAILY_DAYS: "90",
        HOT_UPDATER_INSIGHTS_HTTP_RESPONSE: "all",
      }),
    ).toEqual({
      retention: { rawDays: 14, dailyDays: 90 },
      httpResponse: "all",
    });
    // dailyDays < rawDays clamps cleanly instead of throwing at server boot.
    expect(
      parseInsightsEnvOptions({
        HOT_UPDATER_INSIGHTS_RAW_DAYS: "60",
        HOT_UPDATER_INSIGHTS_DAILY_DAYS: "30",
      }),
    ).toEqual({ retention: { rawDays: 60, dailyDays: 60 } });
    // rawDays > default 400 auto-expands dailyDays.
    expect(
      parseInsightsEnvOptions({
        HOT_UPDATER_INSIGHTS_RAW_DAYS: "500",
      }),
    ).toEqual({ retention: { rawDays: 500, dailyDays: 500 } });
    // Cloudflare wrangler.json numeric vars are accepted, and > 36500 days is rejected.
    expect(
      parseInsightsEnvOptions({
        HOT_UPDATER_INSIGHTS_RAW_DAYS: 14,
        HOT_UPDATER_INSIGHTS_DAILY_DAYS: 90,
      }),
    ).toEqual({ retention: { rawDays: 14, dailyDays: 90 } });
    expect(
      parseInsightsEnvOptions({
        HOT_UPDATER_INSIGHTS_RAW_DAYS: 100_000,
        HOT_UPDATER_INSIGHTS_DAILY_DAYS: 0,
      }),
    ).toEqual({});
    // Malformed strings fall back safely.
    expect(
      parseInsightsEnvOptions({
        HOT_UPDATER_INSIGHTS_RAW_DAYS: "30d",
        HOT_UPDATER_INSIGHTS_HTTP_RESPONSE: "bogus",
      }),
    ).toEqual({});
    // Official plugin brand is preserved.
    const plugin = insightsFromEnv((key) =>
      key === "HOT_UPDATER_INSIGHTS_RAW_DAYS" ? "7" : undefined,
    );
    expect(periods(plugin)).toMatchObject({ bundle_events: 7 });
    expect(
      Reflect.get(plugin, Symbol.for("@hot-updater/server/official-plugin")),
    ).toBe(true);
    error.mockRestore();
  });

  it("filters stored http_response according to httpResponse policy ('errors' | 'all' | 'none')", async () => {
    const httpResponse = {
      resource: "catalog" as const,
      path: "/release-catalogs/app-version/ios/production/1.0.0",
      status: 200,
      body: '{"releases":[]}',
      bodyTruncated: false,
      receivedAtMs: T - 1_000,
    };
    const send = async (
      policy: "errors" | "all" | "none" | undefined,
      type: "UPDATE_APPLIED" | "UPDATE_FAILED",
    ) => {
      const hotUpdater = createHotUpdater({
        clientAccess: "public",
        database: { name: "memory", adapter: createMemoryAdapter() },
        storage: createReleaseCatalogTestStorage(),
        plugins: [insights(policy ? { httpResponse: policy } : undefined)],
      });
      const res = await hotUpdater.handlers.client(
        new Request("https://updates.example.com/events", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            eventId: "01929f4e-2b7c-7a51-9d3e-5c1f0a6b8e21",
            type,
            installId: "install-1",
            platform: "ios",
            appVersion: "1.0.0",
            channel: "production",
            cohort: "1",
            fingerprintHash: null,
            sdkVersion: "1.0.0",
            fromBundleId: "00000000-0000-7000-8000-000000000001",
            toBundleId: "00000000-0000-7000-8000-000000000002",
            fromReleaseId: null,
            toReleaseId: null,
            updateStrategy: "appVersion",
            metadata: {
              httpResponse,
              ...(type === "UPDATE_FAILED"
                ? { failure: { stage: "check", reason: "invalid_response" } }
                : {}),
            },
          }),
        }),
      );
      expect(res.status).toBe(204);
      const history = await hotUpdater.handlers.admin(
        new Request(
          `https://admin.example.com/installations/install-1/events?beforeReceivedAtMs=${Date.now() + 60_000}`,
        ),
      );
      const rows = (
        (await history.json()) as { data: Record<string, unknown>[] }
      ).data;
      expect(rows).toHaveLength(1);
      return rows[0]?.httpResponse;
    };

    expect(await send(undefined, "UPDATE_APPLIED")).toBeUndefined();
    expect(await send(undefined, "UPDATE_FAILED")).toEqual(httpResponse);
    expect(await send("all", "UPDATE_APPLIED")).toEqual(httpResponse);
    expect(await send("none", "UPDATE_FAILED")).toBeUndefined();
  });

  it("sheds POST /events with 204 + dropped header on storage-full and storage-headroom while admin routes return 507", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const random = vi.spyOn(Math, "random").mockReturnValue(0);
    try {
      let full = true;
      const base = createMemoryAdapter();
      const pruneCalls: number[] = [];
      const adapter = {
        ...base,
        write: async (ops: Parameters<typeof base.write>[0]) => {
          if (full) throw new DatabaseStorageFullError();
          return base.write(ops);
        },
        prune: async (
          table: Parameters<NonNullable<typeof base.prune>>[0],
          before: number,
          limit: number,
        ) => {
          pruneCalls.push(limit);
          return base.prune!(table, before, limit);
        },
      };
      const hotUpdater = createHotUpdater({
        clientAccess: "public",
        database: { name: "memory", adapter },
        storage: createReleaseCatalogTestStorage(),
        plugins: [insights()],
      });
      const postEvent = (id: string) =>
        hotUpdater.handlers.client(
          new Request("https://updates.example.com/events", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              eventId: id,
              type: "UNCHANGED",
              installId: `install-${id}`,
              platform: "ios",
              appVersion: "1.0.0",
              channel: "production",
              cohort: "1",
              fingerprintHash: null,
              sdkVersion: "1.0.0",
              fromBundleId: null,
              toBundleId: "00000000-0000-7000-8000-000000000001",
              fromReleaseId: null,
              toReleaseId: null,
              updateStrategy: null,
            }),
          }),
        );

      // 1. Storage-full opens breaker, sheds with 204 + header, triggers inline emergency prune.
      const first = await postEvent("01929f4e-2b7c-7a51-9d3e-5c1f0a6b8e01");
      expect(first.status).toBe(204);
      expect(first.headers.get(INSIGHTS_DROPPED_HEADER)).toBe("storage-full");
      expect(pruneCalls.length).toBeGreaterThanOrEqual(1);
      expect(warn).toHaveBeenCalledTimes(1);

      // 2. While breaker is open, second event sheds without extra warnings.
      const second = await postEvent("01929f4e-2b7c-7a51-9d3e-5c1f0a6b8e02");
      expect(second.status).toBe(204);
      expect(second.headers.get(INSIGHTS_DROPPED_HEADER)).toBe("storage-full");
      expect(warn).toHaveBeenCalledTimes(1);

      // 3. Admin write still surfaces 507 DATABASE_STORAGE_FULL (never swallowed).
      const adminCreate = await hotUpdater.handlers.admin(
        new Request("https://admin.example.com/channels", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "staging" }),
        }),
      );
      expect(adminCreate.status).toBe(507);
      await expect(adminCreate.json()).resolves.toMatchObject({
        code: "DATABASE_STORAGE_FULL",
      });

      // 4. Once space returns and breaker cooldown passes, half-open probe succeeds and closes breaker.
      full = false;
      vi.setSystemTime(T + 20_000);
      const recovered = await postEvent("01929f4e-2b7c-7a51-9d3e-5c1f0a6b8e03");
      expect(recovered.status).toBe(204);
      expect(recovered.headers.get(INSIGHTS_DROPPED_HEADER)).toBeNull();

      // 5. Proactive storageHealth shedding returns 204 + storage-headroom without writing.
      const storageHealth: StorageHealthController = {
        checkWrite: () => ({ action: "shed", reason: "storage-headroom" }),
      };
      const guarded = createHotUpdater({
        clientAccess: "public",
        database: {
          name: "memory",
          adapter: createMemoryAdapter(),
          storageHealth,
        },
        storage: createReleaseCatalogTestStorage(),
        plugins: [insights()],
      });
      const shedRes = await guarded.handlers.client(
        new Request("https://updates.example.com/events", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            eventId: "01929f4e-2b7c-7a51-9d3e-5c1f0a6b8e04",
            type: "UNCHANGED",
            installId: "install-headroom",
            platform: "ios",
            appVersion: "1.0.0",
            channel: "production",
            cohort: "1",
            fingerprintHash: null,
            sdkVersion: "1.0.0",
            fromBundleId: null,
            toBundleId: "00000000-0000-7000-8000-000000000001",
            fromReleaseId: null,
            toReleaseId: null,
            updateStrategy: null,
          }),
        }),
      );
      expect(shedRes.status).toBe(204);
      expect(shedRes.headers.get(INSIGHTS_DROPPED_HEADER)).toBe(
        "storage-headroom",
      );
    } finally {
      warn.mockRestore();
      random.mockRestore();
      vi.useRealTimers();
    }
  });

  it("prunes expired Insights rows via api.insights.prune and POST /prune, and refuses TTL-only adapters", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T);
    try {
      const hotUpdater = createHotUpdater({
        clientAccess: "public",
        database: { name: "memory", adapter: createMemoryAdapter() },
        storage: createReleaseCatalogTestStorage(),
        plugins: [insights()],
      });
      // Record an event at T, then advance 20 days.
      await hotUpdater.api.insights.recordEvent({
        id: "01929f4e-2b7c-7a51-9d3e-5c1f0a6b8e99",
        type: "UPDATE_APPLIED",
        install_id: "install-prune",
        user_id: null,
        from_release_id: null,
        from_bundle_id: "00000000-0000-7000-8000-000000000001",
        to_release_id: null,
        to_bundle_id: "00000000-0000-7000-8000-000000000002",
        platform: "ios",
        app_version: "1.0.0",
        channel: "production",
        received_at_ms: T,
        metadata: {
          cohort: "1",
          fingerprint_hash: null,
          sdk_version: "1.0.0",
          update_strategy: "appVersion",
        },
      });
      vi.setSystemTime(T + 20 * DAY);

      const dry = await hotUpdater.handlers.admin(
        new Request("https://admin.example.com/prune", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ rawDays: 14, dryRun: true }),
        }),
      );
      expect(dry.status).toBe(200);
      await expect(dry.json()).resolves.toMatchObject({
        dryRun: true,
        rawDays: 14,
        dailyDays: 400,
        total: 0,
      });

      const pruned = await hotUpdater.handlers.admin(
        new Request("https://admin.example.com/prune", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ rawDays: 14, limit: 500 }),
        }),
      );
      expect(pruned.status).toBe(200);
      const body = (await pruned.json()) as {
        total: number;
        deleted: Record<string, number>;
      };
      expect(body.deleted.bundle_events).toBe(1);
      expect(body.total).toBeGreaterThanOrEqual(1);

      // Invalid prune payloads (null fields, >36500 days, unknown tables) return 400.
      for (const badBody of [
        { rawDays: null },
        { dailyDays: null },
        { limit: null },
        { rawDays: 100_000_000_000 },
        { tables: ["bundles"] },
        { tables: "bundle_events" },
      ]) {
        const bad = await hotUpdater.handlers.admin(
          new Request("https://admin.example.com/prune", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(badBody),
          }),
        );
        expect(bad.status).toBe(400);
      }

      // TTL-only adapter (no `prune` method) answers 400 with a clear message.
      const { prune: _noPrune, ...ttlAdapter } = createMemoryAdapter();
      const ttlServer = createHotUpdater({
        clientAccess: "public",
        database: { name: "ttl", adapter: ttlAdapter },
        storage: createReleaseCatalogTestStorage(),
        plugins: [insights()],
      });
      const refused = await ttlServer.handlers.admin(
        new Request("https://admin.example.com/prune", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({}),
        }),
      );
      expect(refused.status).toBe(400);
      await expect(refused.json()).resolves.toMatchObject({
        error: expect.stringContaining("native TTL"),
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
