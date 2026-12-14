import {
  canonicalizeAppVersion,
  type ReleaseCatalogRequest,
} from "@hot-updater/plugin-core";
import {
  ARTIFACT_FILES_REQUEST_LIMIT,
  createReleaseCatalogScopeKey,
  type ReleaseCatalog,
  type ReleaseCatalogScopeKeyInput,
} from "@hot-updater/protocol";

import {
  type ParsedReleaseCatalogRow,
  parseReleaseCatalogRow,
  projectParsedReleaseCatalogRow,
  releaseCatalogScopeKeyOf,
} from "./db/releaseCatalog";
import { requirePlatformParam, requireRouteParam } from "./handlerParameters";
import type { HandlerAPI, RouteHandler } from "./handlerTypes";

const CATALOG_CONTENT_TYPE =
  "application/vnd.hot-updater.release-catalog+json; version=1";
const ARTIFACT_CONTENT_TYPE =
  "application/vnd.hot-updater.artifact+json; version=1";
const ARTIFACT_V2_CONTENT_TYPE =
  "application/vnd.hot-updater.artifact+json; version=2";
const ORIGIN_CACHE_TTL_MS = 5_000;
const ORIGIN_CACHE_MAX_ENTRIES = 128;
/** Marks the 404 of a scope that has no catalog. */
const NO_CATALOG_HEADER = "x-hot-updater-catalog";
/** A shared cache keeps a catalog, or a scope's lack of one, five seconds. */
const CATALOG_CACHE_CONTROL = "public, max-age=0, s-maxage=5";
/**
 * The same five seconds for a CDN that reads `CDN-Cache-Control` (RFC 9213),
 * such as Cloudflare's Workers Cache, which then ignores `Cache-Control`.
 * `s-maxage` forbids serving stale, so there an expired catalog held requests
 * at that location until the origin answered. Here, for five more seconds,
 * the CDN answers with the expired copy while it revalidates in the
 * background. `stale-if-error=0` keeps origin errors visible: without it,
 * Cloudflare serves a stale copy on error indefinitely.
 *
 * A device can see a catalog, or a scope's lack of one, up to 15 seconds
 * after a deploy or a Roll back replaced it: the origin's 5-second catalog
 * memo, then 5 seconds fresh and 5 stale at the CDN. A revoked API key can read a cached catalog up to
 * 10 seconds. Devices and caches that don't read the header keep
 * `Cache-Control`.
 */
const CATALOG_CDN_CACHE_CONTROL =
  "public, max-age=5, stale-while-revalidate=5, stale-if-error=0";

/** The paths of an artifact files request, or null when malformed. */
const readArtifactFilePaths = async (
  request: Request,
): Promise<string[] | null> => {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return null;
  }
  const paths = (body as { paths?: unknown } | null)?.paths;
  if (
    !Array.isArray(paths) ||
    paths.length === 0 ||
    paths.length > ARTIFACT_FILES_REQUEST_LIMIT ||
    !paths.every((path) => typeof path === "string" && path.length > 0) ||
    new Set(paths).size !== paths.length
  ) {
    return null;
  }
  return paths as string[];
};

const privateNotFound = (): Response =>
  Response.json(
    { error: "Not found" },
    {
      status: 404,
      headers: { "cache-control": "private, no-store" },
    },
  );

const badRequest = (error: string): Response =>
  Response.json(
    { error },
    {
      status: 400,
      headers: { "cache-control": "private, no-store" },
    },
  );

/**
 * A 400 for a catalog path whose scope is malformed, such as a channel name
 * where its base64url key belongs; null for a well-formed scope.
 */
const invalidScope = (input: ReleaseCatalogScopeKeyInput): Response | null => {
  try {
    createReleaseCatalogScopeKey(input);
    return null;
  } catch (error) {
    return badRequest(
      error instanceof Error ? error.message : "Invalid Release Catalog scope",
    );
  }
};

/**
 * A scope with no catalog yet, such as a store version before its first
 * OTA release: cached like a catalog, so its update checks don't all reach
 * the origin, and it holds nothing an API key protects. The header tells it
 * apart from a 404 for a wrong URL: clients read it as "no update", and
 * doctor as a live catalog route.
 */
const missingCatalog = (): Response =>
  Response.json(
    { error: "Not found" },
    {
      status: 404,
      headers: {
        "cache-control": CATALOG_CACHE_CONTROL,
        "cdn-cache-control": CATALOG_CDN_CACHE_CONTROL,
        vary: "Accept-Encoding",
        [NO_CATALOG_HEADER]: "none",
      },
    },
  );

const responseHash = async (body: string): Promise<string> => {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(body),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
};

const catalogResponse = async (
  catalog: ReleaseCatalog | null,
  request: Request,
): Promise<Response> => {
  if (catalog === null) return missingCatalog();
  const body = JSON.stringify(catalog);
  const etag = `"sha256:${await responseHash(body)}"`;
  const headers = {
    "cache-control": CATALOG_CACHE_CONTROL,
    "cdn-cache-control": CATALOG_CDN_CACHE_CONTROL,
    "content-type": CATALOG_CONTENT_TYPE,
    etag,
    vary: "Accept-Encoding",
  };
  if (request.headers.get("if-none-match") === etag) {
    return new Response(null, { headers, status: 304 });
  }
  return new Response(body, { headers, status: 200 });
};

export const createReleaseCatalogRouteHandlers = (): Record<
  string,
  RouteHandler
> => {
  // Keyed by the scope's catalog key, the row an update check reads: every
  // app version of a scope shares one read and one parse, and each check
  // projects its own version from the parsed row. A scope without a catalog
  // is remembered as null for the same five seconds, since a store without a
  // CDN in front would otherwise read it on every check. Past the limit,
  // expired entries go first, then the oldest miss; a miss never evicts a
  // live catalog, so a new miss with only live catalogs ahead of it goes
  // itself.
  const cache = new Map<
    string,
    {
      readonly row: ParsedReleaseCatalogRow | null;
      readonly expiresAt: number;
    }
  >();
  const evict = (insertedHit: boolean) => {
    const now = Date.now();
    let oldestMiss: string | undefined;
    let oldest: string | undefined;
    for (const [key, entry] of cache) {
      if (entry.expiresAt <= now) cache.delete(key);
      else {
        if (entry.row === null) oldestMiss ??= key;
        oldest ??= key;
      }
    }
    if (cache.size <= ORIGIN_CACHE_MAX_ENTRIES) return;
    const victim = oldestMiss ?? (insertedHit ? oldest : undefined);
    if (victim !== undefined) cache.delete(victim);
  };
  const inFlight = new Map<string, Promise<ParsedReleaseCatalogRow | null>>();
  const loadRow = async (
    scopeKey: string,
    load: () => Promise<ParsedReleaseCatalogRow | null>,
  ): Promise<ParsedReleaseCatalogRow | null> => {
    const cached = cache.get(scopeKey);
    if (cached !== undefined && cached.expiresAt > Date.now()) {
      cache.delete(scopeKey);
      cache.set(scopeKey, cached);
      return cached.row;
    }
    if (cached !== undefined) cache.delete(scopeKey);
    const pending = inFlight.get(scopeKey);
    if (pending === undefined) return startLoad(scopeKey, load);
    return pending.catch(() => {
      // Cloudflare Workers rejects a promise awaited outside the request
      // that created it once that request ends, as when its client
      // disconnects, and that request never reaches its `finally`. Read once
      // more, sharing the read another waiting request may already have
      // started.
      if (inFlight.get(scopeKey) === pending) inFlight.delete(scopeKey);
      return inFlight.get(scopeKey) ?? startLoad(scopeKey, load);
    });
  };
  const startLoad = (
    scopeKey: string,
    load: () => Promise<ParsedReleaseCatalogRow | null>,
  ): Promise<ParsedReleaseCatalogRow | null> => {
    const next: Promise<ParsedReleaseCatalogRow | null> = load()
      .then((row) => {
        cache.set(scopeKey, {
          row,
          expiresAt: Date.now() + ORIGIN_CACHE_TTL_MS,
        });
        if (cache.size > ORIGIN_CACHE_MAX_ENTRIES) evict(row !== null);
        return row;
      })
      .finally(() => {
        if (inFlight.get(scopeKey) === next) inFlight.delete(scopeKey);
      });
    inFlight.set(scopeKey, next);
    return next;
  };
  const loadCatalog = async (
    core: HandlerAPI["core"],
    input: ReleaseCatalogRequest,
  ): Promise<ReleaseCatalog | null> => {
    const scopeKey = releaseCatalogScopeKeyOf(input);
    const parsed = await loadRow(scopeKey, async () => {
      const row = await core.getReleaseCatalogRow(scopeKey);
      return row === null ? null : parseReleaseCatalogRow(row);
    });
    return projectParsedReleaseCatalogRow(parsed, input, scopeKey);
  };

  return {
    appVersionReleaseCatalog: async (params, request, { core }) => {
      const rawAppVersion = requireRouteParam(params, "appVersion");
      const appVersion = canonicalizeAppVersion(rawAppVersion);
      if (appVersion === null || appVersion !== rawAppVersion) {
        return badRequest("Invalid app version");
      }
      const input = {
        appVersion,
        channelKey: requireRouteParam(params, "channelKey"),
        platform: requirePlatformParam(params),
        strategy: "APP_VERSION",
      } as const;
      const invalid = invalidScope(input);
      if (invalid) return invalid;
      return catalogResponse(await loadCatalog(core, input), request);
    },

    fingerprintReleaseCatalog: async (params, request, { core }) => {
      const input = {
        channelKey: requireRouteParam(params, "channelKey"),
        fingerprintHash: requireRouteParam(params, "fingerprintHash"),
        platform: requirePlatformParam(params),
        strategy: "FINGERPRINT",
      } as const;
      const invalid = invalidScope(input);
      if (invalid) return invalid;
      return catalogResponse(await loadCatalog(core, input), request);
    },

    artifactV2: async (params, _request, { core }) => {
      const info = await core.getArtifactInfo(
        requireRouteParam(params, "targetBundleId"),
        requireRouteParam(params, "currentBundleId"),
        2,
      );
      if (info === null) return privateNotFound();
      return new Response(JSON.stringify(info), {
        status: 200,
        headers: {
          "cache-control": "private, no-store",
          "content-type": ARTIFACT_V2_CONTENT_TYPE,
        },
      });
    },

    artifactFilesV2: async (params, request, { core }) => {
      const paths = await readArtifactFilePaths(request);
      if (paths === null) {
        return badRequest(
          `paths must be 1 to ${ARTIFACT_FILES_REQUEST_LIMIT} unique strings`,
        );
      }
      const files = await core.getArtifactFiles(
        requireRouteParam(params, "targetBundleId"),
        paths,
      );
      if (files === null) return privateNotFound();
      return new Response(JSON.stringify(files), {
        status: 200,
        headers: {
          "cache-control": "private, no-store",
          "content-type": ARTIFACT_V2_CONTENT_TYPE,
        },
      });
    },

    // Legacy: artifact protocol v1, for apps whose SDK predates v2; remove with it.
    artifactV1: async (params, _request, { core }) => {
      const info = await core.getArtifactInfo(
        requireRouteParam(params, "targetBundleId"),
        requireRouteParam(params, "currentBundleId"),
        1,
      );
      if (info === null) return privateNotFound();
      return new Response(JSON.stringify(info), {
        status: 200,
        headers: {
          "cache-control": "private, no-store",
          "content-type": ARTIFACT_CONTENT_TYPE,
        },
      });
    },
  };
};
