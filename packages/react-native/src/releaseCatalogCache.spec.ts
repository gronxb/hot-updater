import {
  createReleaseCatalogScopeKey,
  encodeChannelKey,
  MAX_COMPILED_CATALOG_BYTES,
  MAX_RELEASE_CATALOG_WIRE_BYTES,
  type ReleaseCatalog,
} from "@hot-updater/protocol";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createReleaseCatalogCachePartition,
  fetchReleaseCatalogWithCache,
  MAX_RELEASE_CATALOG_CACHE_ENTRY_BYTES,
} from "./releaseCatalogCache";

// These requests go through fetch, which the spec stubs.
vi.mock("react-native", () => ({
  AppState: {
    addEventListener: () => ({ remove() {} }),
    currentState: "active",
  },
  Platform: { OS: "ios" },
}));

const cache = vi.hoisted(() => new Map<string, string>());
const nativeMocks = vi.hoisted(() => ({
  read: vi.fn(async (partition: string) => cache.get(partition) ?? null),
  remove: vi.fn(async (partition: string) => {
    cache.delete(partition);
  }),
  write: vi.fn(async (partition: string, payload: string) => {
    cache.set(partition, payload);
    return true;
  }),
}));

vi.mock("./catalogCacheNative", () => ({
  readNativeReleaseCatalogCache: nativeMocks.read,
  removeNativeReleaseCatalogCache: nativeMocks.remove,
  writeNativeReleaseCatalogCache: nativeMocks.write,
}));

const CATALOG_ID = "project-a";
const CHANNEL_KEY = encodeChannelKey("production");
const SCOPE_KEY = createReleaseCatalogScopeKey({
  channelKey: CHANNEL_KEY,
  platform: "ios",
  strategy: "APP_VERSION",
});
const URL = `https://updates.example.com/release-catalogs/app-version/ios/${CHANNEL_KEY}/1.0.0`;
const EXPECTED_SCOPE = {
  channelKey: CHANNEL_KEY,
  platform: "ios",
  strategy: "APP_VERSION",
} as const;

const catalog: ReleaseCatalog = {
  catalogId: CATALOG_ID,
  catalogHash: `sha256:${"a".repeat(64)}`,
  fallbackPolicy: "BUILTIN_IF_ACTIVE_INELIGIBLE",
  generation: 1,
  releases: [
    {
      bundleId: "00000000-0000-7000-8000-000000000002",
      kind: "BUNDLE",
      message: null,
      releaseId: "00000000-0000-7000-8000-000000000001",
      rolloutCohortCount: 1000,
      shouldForceUpdate: false,
      targetCohorts: [],
    },
  ],
  rollbackReleases: [],
  schemaVersion: 1,
  scopeKey: SCOPE_KEY,
};

const input = (
  overrides: Partial<Parameters<typeof fetchReleaseCatalogWithCache>[0]> = {},
) => ({
  baseURL: "https://updates.example.com",
  expectedScope: EXPECTED_SCOPE,
  requestHeaders: { "X-API-Key": "api-key-a" },
  url: URL,
  ...overrides,
});

const response = (status: number, body?: string, etag?: string) =>
  new Response(body, {
    headers: etag === undefined ? undefined : { ETag: etag },
    status,
    statusText: status === 200 ? "OK" : "Request failed",
  });

const requestHeadersAt = (
  fetchMock: ReturnType<typeof vi.fn>,
  index: number,
) => {
  const request = fetchMock.mock.calls[index]?.[1] as RequestInit | undefined;
  return new Headers(request?.headers);
};

describe("Release Catalog persistent cache", () => {
  beforeEach(() => {
    cache.clear();
    vi.clearAllMocks();
  });

  it("persists a validated 200 and reuses it across resolver instances on 304", async () => {
    const onResponse = vi.fn();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response(200, JSON.stringify(catalog), '"v1"'))
      .mockResolvedValueOnce(response(304));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      fetchReleaseCatalogWithCache(input({ onResponse })),
    ).resolves.toEqual(catalog);
    expect(nativeMocks.write).toHaveBeenCalledOnce();

    const parseSpy = vi.spyOn(JSON, "parse");
    await expect(
      fetchReleaseCatalogWithCache(input({ onResponse })),
    ).resolves.toEqual(catalog);
    expect(requestHeadersAt(fetchMock, 1).get("if-none-match")).toBe('"v1"');
    expect(parseSpy).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(onResponse.mock.calls.map(([response]) => response.status)).toEqual([
      200, 304,
    ]);
    expect(onResponse.mock.calls[1]?.[0].body).toBe("");
  });

  it("repairs an invalid cache after an unsatisfiable 304 with one unconditional request", async () => {
    const partition = createReleaseCatalogCachePartition(input());
    cache.set(partition, "invalid-envelope");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response(304))
      .mockResolvedValueOnce(response(200, JSON.stringify(catalog), '"v2"'));
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchReleaseCatalogWithCache(input())).resolves.toEqual(
      catalog,
    );

    expect(nativeMocks.remove).toHaveBeenCalledWith(partition);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(requestHeadersAt(fetchMock, 0).has("if-none-match")).toBe(false);
    expect(requestHeadersAt(fetchMock, 1).has("if-none-match")).toBe(false);
    expect(cache.get(partition)).toContain('"v2"');
  });

  it("isolates base URL, scope, and case-insensitive API-key partitions", async () => {
    const betaScope = createReleaseCatalogScopeKey({
      channelKey: encodeChannelKey("beta"),
      platform: "ios",
      strategy: "APP_VERSION",
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response(200, JSON.stringify(catalog), '"v1"'))
      .mockResolvedValueOnce(response(304))
      .mockResolvedValueOnce(response(200, JSON.stringify(catalog), '"key-b"'))
      .mockResolvedValueOnce(
        response(
          200,
          JSON.stringify({ ...catalog, scopeKey: betaScope }),
          '"beta"',
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    await fetchReleaseCatalogWithCache(input());
    await fetchReleaseCatalogWithCache(
      input({ requestHeaders: { "x-api-key": "api-key-a" } }),
    );
    await fetchReleaseCatalogWithCache(
      input({ requestHeaders: { "x-api-key": "api-key-b" } }),
    );
    await fetchReleaseCatalogWithCache(
      input({
        baseURL: "https://other.example.com",
        expectedScope: {
          channelKey: encodeChannelKey("beta"),
          platform: "ios",
          strategy: "APP_VERSION",
        },
        url: "https://other.example.com/release-catalogs/app-version/ios/YmV0YQ/1.0.0",
      }),
    );

    expect(requestHeadersAt(fetchMock, 1).get("if-none-match")).toBe('"v1"');
    expect(requestHeadersAt(fetchMock, 2).has("if-none-match")).toBe(false);
    expect(requestHeadersAt(fetchMock, 3).has("if-none-match")).toBe(false);
    expect(cache.size).toBe(3);
  });

  it.each([401, 403, 500])(
    "does not use or repair cached data after HTTP %s",
    async (status) => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(response(200, JSON.stringify(catalog), '"v1"'))
        .mockResolvedValueOnce(response(status));
      vi.stubGlobal("fetch", fetchMock);
      await fetchReleaseCatalogWithCache(input());

      await expect(fetchReleaseCatalogWithCache(input())).rejects.toThrow(
        "Request failed",
      );
      expect(fetchMock).toHaveBeenCalledTimes(2);
    },
  );

  it("reads a 404 the server marks x-hot-updater-catalog: none as no catalog", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(null, {
        headers: { "x-hot-updater-catalog": "none" },
        status: 404,
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchReleaseCatalogWithCache(input())).resolves.toBeNull();
    expect(nativeMocks.write).not.toHaveBeenCalled();
  });

  it("clears a previously cached catalog when the server answers 404 x-hot-updater-catalog: none", async () => {
    const partition = createReleaseCatalogCachePartition(input());
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response(200, JSON.stringify(catalog), '"v1"'))
      .mockResolvedValueOnce(
        new Response(null, {
          headers: { "x-hot-updater-catalog": "none" },
          status: 404,
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchReleaseCatalogWithCache(input())).resolves.toEqual(
      catalog,
    );
    expect(cache.has(partition)).toBe(true);

    await expect(fetchReleaseCatalogWithCache(input())).resolves.toBeNull();
    expect(nativeMocks.remove).toHaveBeenCalledWith(partition);
    expect(cache.has(partition)).toBe(false);
  });

  it("never overwrites a newer cached generation when an older concurrent response settles late", async () => {
    const partition = createReleaseCatalogCachePartition(input());
    const catalogGen2: ReleaseCatalog = {
      ...catalog,
      catalogHash: `sha256:${"b".repeat(64)}`,
      generation: 2,
    };
    let resolveFirst!: (value: Response) => void;
    let resolveSecond!: (value: Response) => void;
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveSecond = resolve;
          }),
      )
      .mockResolvedValueOnce(response(304));
    vi.stubGlobal("fetch", fetchMock);

    const first = fetchReleaseCatalogWithCache(input());
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const second = fetchReleaseCatalogWithCache(input());
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    // Newer generation settles and persists first; older generation settles later.
    resolveSecond(response(200, JSON.stringify(catalogGen2), '"v2"'));
    await expect(second).resolves.toEqual(catalogGen2);

    resolveFirst(response(200, JSON.stringify(catalog), '"v1"'));
    await expect(first).resolves.toEqual(catalog);

    // Persistent cache must still hold generation 2 and ETag "v2".
    expect(cache.get(partition)).toContain('"v2"');
    await expect(fetchReleaseCatalogWithCache(input())).resolves.toEqual(
      catalogGen2,
    );
    expect(requestHeadersAt(fetchMock, 2).get("if-none-match")).toBe('"v2"');
  });

  it("throws the HTTP status of any other 404", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(response(404)));

    await expect(fetchReleaseCatalogWithCache(input())).rejects.toMatchObject({
      name: "UpdateHttpError",
      status: 404,
    });
  });

  it("does not use cached data as a fallback on network failure", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response(200, JSON.stringify(catalog), '"v1"'))
      .mockRejectedValueOnce(new Error("offline"));
    vi.stubGlobal("fetch", fetchMock);
    await fetchReleaseCatalogWithCache(input());

    await expect(fetchReleaseCatalogWithCache(input())).rejects.toThrow(
      "offline",
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rejects and never persists a catalog with the wrong canonical scope", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        response(
          200,
          JSON.stringify({ ...catalog, scopeKey: "wrong-scope" }),
          '"wrong"',
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchReleaseCatalogWithCache(input())).rejects.toThrow(
      "invalid Release catalog",
    );
    expect(nativeMocks.write).not.toHaveBeenCalled();
  });

  it("rejects a catalog with no persisted identity", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        response(
          200,
          JSON.stringify({ ...catalog, catalogId: "" }),
          '"missing-identity"',
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchReleaseCatalogWithCache(input())).rejects.toThrow(
      "invalid Release catalog",
    );
    expect(nativeMocks.write).not.toHaveBeenCalled();
  });

  it("accepts a legal compiled-boundary catalog plus its wire envelope", async () => {
    const template = {
      ...catalog,
      releases: [{ ...catalog.releases[0]!, message: "" }],
    };
    const templateBody = JSON.stringify(template);
    const padding = "x".repeat(
      MAX_COMPILED_CATALOG_BYTES + 1 - templateBody.length,
    );
    const body = JSON.stringify({
      ...template,
      releases: [{ ...template.releases[0]!, message: padding }],
    });
    expect(body.length).toBe(MAX_COMPILED_CATALOG_BYTES + 1);
    expect(body.length).toBeLessThanOrEqual(MAX_RELEASE_CATALOG_WIRE_BYTES);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response(200, body, '"boundary"'));
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchReleaseCatalogWithCache(input())).resolves.toEqual(
      JSON.parse(body),
    );

    const persisted = nativeMocks.write.mock.calls[0]?.[1];
    expect(persisted).toBeDefined();
    expect(new TextEncoder().encode(persisted).byteLength).toBeLessThanOrEqual(
      MAX_RELEASE_CATALOG_CACHE_ENTRY_BYTES,
    );
  });
});
