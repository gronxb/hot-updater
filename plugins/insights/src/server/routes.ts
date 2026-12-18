import {
  isDatabaseBusyError,
  isDatabaseStorageFullError,
  type StorageHealthController,
} from "@hot-updater/plugin-core";

import {
  InsightsBadRequestError,
  InsightsPayloadTooLargeError,
} from "./errors";
import { parseBundleEventRequest } from "./eventInput";
import {
  parseReportingOverviewInput,
  parseEventPageInput,
  parseUserInstallationPageInput,
} from "./queryInput";
import type { InsightsProvider } from "./types";
import { toWireOverview } from "./wire";

/** Seconds a client waits before it resends a request the busy database refused. */
const RETRY_AFTER_SECONDS = 5;
/** Per-isolate jittered cooldown while shedding events after storage exhaustion. */
const STORAGE_BREAKER_MIN_MS = 15_000;
const STORAGE_BREAKER_JITTER_MS = 15_000;
/** Rate limit for server-side shedding warnings per isolate. */
const STORAGE_WARN_INTERVAL_MS = 60_000;

export const INSIGHTS_DROPPED_HEADER = "x-hot-updater-insights-dropped";

export interface InsightsRouteHandlersOptions {
  readonly now?: () => number;
  readonly storageHealth?: StorageHealthController;
  readonly onStorageShed?: () => Promise<unknown>;
}

const json = (
  body: unknown,
  status: number,
  headers: Readonly<Record<string, string>> = {},
): Response =>
  Response.json(body, {
    headers: { "cache-control": "private, no-store", ...headers },
    status,
  });

const requireParam = (
  params: Readonly<Record<string, string>>,
  key: string,
): string => {
  const value = params[key];
  if (value === undefined || value.length === 0) {
    throw new InsightsBadRequestError(`Missing route parameter: ${key}`);
  }
  try {
    return decodeURIComponent(value);
  } catch {
    throw new InsightsBadRequestError(`Invalid route parameter: ${key}`);
  }
};

const run = async (operation: () => Promise<Response>): Promise<Response> => {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof InsightsBadRequestError) {
      return json({ error: error.message }, 400);
    }
    if (error instanceof InsightsPayloadTooLargeError) {
      return json({ error: error.message }, 413);
    }
    // Back-pressure: a busy database has not failed the request, so the
    // client may send it again after Retry-After. A 500 would read as a fault.
    // The warning keeps the overload visible to whoever runs the server.
    if (isDatabaseBusyError(error)) {
      console.warn(
        "[hot-updater] Insights answered 503: the database is busy.",
        error,
      );
      return json({ error: "Service unavailable" }, 503, {
        "retry-after": String(RETRY_AFTER_SECONDS),
      });
    }
    throw error;
  }
};

const query = (operation: () => Promise<unknown>): Promise<Response> =>
  run(async () => json(await operation(), 200));

/** Every Insights route: where it mounts, and the handler it runs. */
export const INSIGHTS_ROUTES = [
  {
    access: "client",
    method: "POST",
    path: "/events",
    handler: "appendBundleEvent",
  },
  { access: "admin", method: "GET", path: "/events", handler: "listEvents" },
  {
    access: "admin",
    method: "GET",
    path: "/overview",
    handler: "getReportingOverview",
  },
  {
    access: "admin",
    method: "GET",
    path: "/installations",
    handler: "pageInstallationsByCurrentUserId",
  },
  {
    access: "admin",
    method: "GET",
    path: "/installations/:installId/events",
    handler: "listInstallationEvents",
  },
  {
    access: "admin",
    method: "GET",
    path: "/installations/:installId",
    handler: "getInstallation",
  },
] as const;

export type InsightsRouteName = (typeof INSIGHTS_ROUTES)[number]["handler"];

export type InsightsRouteHandler = (
  params: Readonly<Record<string, string>>,
  request: Request,
) => Promise<Response>;

export const createInsightsRouteHandlers = (
  provider: InsightsProvider,
  options: InsightsRouteHandlersOptions = {},
): Record<InsightsRouteName, InsightsRouteHandler> => {
  const now = options.now ?? Date.now;
  let breakerUntil = 0;
  let breakerProbeInFlight = false;
  let lastWarnAt = Number.NEGATIVE_INFINITY;
  let droppedSinceWarn = 0;

  const shed = async (
    reason: "storage-full" | "storage-headroom",
    error?: unknown,
  ): Promise<Response> => {
    droppedSinceWarn += 1;
    const at = now();
    if (at - lastWarnAt >= STORAGE_WARN_INTERVAL_MS) {
      const count = droppedSinceWarn;
      droppedSinceWarn = 0;
      lastWarnAt = at;
      const detail =
        reason === "storage-headroom"
          ? "database approaching storage limit"
          : "database storage limit reached";
      console.warn(
        `[hot-updater] Insights dropped ${count} event${count === 1 ? "" : "s"} (${detail}). Lower Insights retention or run \`hot-updater insights prune\` to free space.`,
        ...(error === undefined ? [] : [error]),
      );
    }
    await options.onStorageShed?.().catch(() => undefined);
    // 204 prevents retry storms and preserves same-day dedup on already-shipped
    // SDKs; the header exposes shedding to server logs, proxies, and tests.
    return new Response(null, {
      status: 204,
      headers: { [INSIGHTS_DROPPED_HEADER]: reason },
    });
  };

  return {
    appendBundleEvent: async (_params, request) =>
      run(async () => {
        const event = await parseBundleEventRequest(request);
        let tookBreakerProbe = false;
        if (breakerUntil > 0) {
          if (now() < breakerUntil || breakerProbeInFlight) {
            return shed("storage-full");
          }
          breakerProbeInFlight = true;
          tookBreakerProbe = true;
        }
        const health = options.storageHealth?.checkWrite();
        if (health?.action === "shed") {
          if (tookBreakerProbe) breakerProbeInFlight = false;
          return shed(
            health.reason === "storage-full"
              ? "storage-full"
              : "storage-headroom",
          );
        }
        let healthFinished = false;
        const releaseProbes = (outcome: "ok" | "storage-full" | "error") => {
          if (tookBreakerProbe) {
            breakerProbeInFlight = false;
            tookBreakerProbe = false;
          }
          if (health?.action === "probe" && !healthFinished) {
            healthFinished = true;
            health.finish(outcome);
          }
        };
        try {
          await provider.appendBundleEvent(event);
          breakerUntil = 0;
          releaseProbes("ok");
          return new Response(null, { status: 204 });
        } catch (error) {
          if (isDatabaseStorageFullError(error)) {
            breakerUntil =
              now() +
              STORAGE_BREAKER_MIN_MS +
              Math.floor(Math.random() * STORAGE_BREAKER_JITTER_MS);
            // Finish probes BEFORE awaiting shed() so emergency DELETE prunes
            // never pollute probe state or falsely clear headroom protection.
            releaseProbes("storage-full");
            return shed("storage-full", error);
          }
          throw error;
        } finally {
          releaseProbes("error");
        }
      }),
    getReportingOverview: (_params, request) =>
      query(async () =>
        toWireOverview(
          await provider.getReportingOverview(
            parseReportingOverviewInput(request),
          ),
        ),
      ),
    getInstallation: (params) =>
      run(async () => {
        const installation = await provider.getInstallation({
          installId: requireParam(params, "installId"),
        });
        return installation === null
          ? json({ error: "Installation not found" }, 404)
          : json(installation, 200);
      }),
    listEvents: (_params, request) =>
      query(() => provider.listEvents(parseEventPageInput(request))),
    listInstallationEvents: (params, request) =>
      query(() =>
        provider.listInstallationEvents({
          ...parseEventPageInput(request),
          installId: requireParam(params, "installId"),
        }),
      ),
    pageInstallationsByCurrentUserId: (_params, request) =>
      query(() =>
        provider.pageInstallationsByCurrentUserId(
          parseUserInstallationPageInput(request),
        ),
      ),
  };
};
