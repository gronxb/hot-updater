import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ControlEndpointError,
  createControlClient,
} from "../control-client.ts";

// No provider or device is needed to exercise the HTTP assertion boundary.
vi.mock("../published.ts", () => ({
  importPublished: async () => ({
    canonicalizeAppVersion: (version: string) => version,
    createReleaseCatalogScopeKey: () => "fixture-scope",
    decodeChannelKey: (key: string) => Buffer.from(key, "base64url").toString(),
    encodeChannelKey: (channel: string) =>
      Buffer.from(channel).toString("base64url"),
  }),
  publishedBin: () => "/unused/hot-updater",
}));

beforeEach(() => {
  vi.stubEnv("HOT_UPDATER_E2E_PLATFORM", "ios");
  vi.stubEnv("HOT_UPDATER_E2E_APP_ID", "app.example");
  vi.stubEnv("HOT_UPDATER_E2E_DEVICE_ID", "leased-device");
  vi.stubEnv("HOT_UPDATER_E2E_RESULTS_DIR", "/unused/results");
  vi.stubEnv("HOT_UPDATER_E2E_APP_BASE_URL", "http://provider/hot-updater");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("proxy assertion HTTP completion", () => {
  it("does not revalidate against a stale CloudFront encoding variant", async () => {
    const cachedCatalogs = new Map([
      ["gzip", { etag: '"disabled"', body: { generation: 57, releases: [] } }],
      [
        "br,gzip",
        {
          etag: '"enabled"',
          body: { generation: 56, releases: [{ releaseId: "now-disabled" }] },
        },
      ],
    ]);
    const provider = vi.fn(async (_url: URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const catalog = cachedCatalogs.get(headers.get("accept-encoding")!);
      if (catalog === undefined) throw new Error("Unexpected CDN variant");
      if (headers.get("if-none-match") === catalog.etag) {
        return new Response(null, { status: 304 });
      }
      return Response.json(catalog.body, { headers: { etag: catalog.etag } });
    });
    vi.stubGlobal("fetch", provider);
    const app = (await import("./routes.ts")).default;

    const response = await app.request(
      "/hot-updater/release-catalogs/app-version/ios/cHJvZHVjdGlvbg/1.0.0",
      {
        headers: { "accept-encoding": "br,gzip", "if-none-match": '"enabled"' },
      },
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      generation: 57,
      releases: [],
    });
    const headers = new Headers(provider.mock.calls[0]?.[1]?.headers);
    expect(headers.get("if-none-match")).toBe('"enabled"');
  });

  it("waits for the new generation and both release lists on the app's upstream variant", async () => {
    vi.stubEnv("HOT_UPDATER_E2E_POLL_INTERVAL_MS", "1");
    const excluded = "now-disabled";
    const catalog = {
      catalogId: "fixture-id",
      scopeKey: "fixture-scope",
      generation: 57,
      releases: [],
      rollbackReleases: [],
    };
    const upstreamStates = [
      { ...catalog, generation: 55 },
      { ...catalog, rollbackReleases: [{ releaseId: excluded }] },
      catalog,
    ];
    const provider = vi.fn(async (_url: URL, _init?: RequestInit) =>
      Response.json(upstreamStates.shift() ?? catalog),
    );
    vi.stubGlobal("fetch", provider);
    const { waitForReleaseCatalogExcludesRelease } =
      await import("./controller.ts");

    await waitForReleaseCatalogExcludesRelease({
      catalog: {
        catalog_id: catalog.catalogId,
        fingerprint_hash: null,
        generation: catalog.generation,
        scope_key: catalog.scopeKey,
        strategy: "APP_VERSION",
      },
      channel: "production",
      releaseId: excluded,
    });

    expect(provider).toHaveBeenCalledTimes(3);
    const app = (await import("./routes.ts")).default;
    const path = new URL(provider.mock.calls[0]![0]).pathname;
    const response = await app.request(path, {
      headers: { "accept-encoding": "br,gzip" },
    });
    expect(response.status).toBe(200);
    const routes = provider.mock.calls.map(([url, init]) => [
      new URL(url).pathname,
      new Headers(init?.headers).get("accept-encoding"),
    ]);
    expect(routes).toEqual(Array.from({ length: 4 }, () => [path, "gzip"]));
  });

  it("reports the extra catalog request while allowing a failed attempt to drain", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 204 })),
    );
    const app = (await import("./routes.ts")).default;
    for (const kind of [
      "catalog",
      "catalog",
      "artifact",
      "catalog",
      "artifact",
    ]) {
      const path = kind === "catalog" ? "release-catalogs" : "artifacts";
      expect((await app.request(`/hot-updater/${path}/fixture`)).status).toBe(
        204,
      );
    }
    const client = createControlClient({
      baseUrl: "http://control",
      fetch: (url, init) => app.request(url, init),
    });

    const failure = await client
      .postJson("assert retry transport", "/e2e/assert-proxy", {
        artifactFailuresRemaining: 0,
        artifactRequests: 2,
        catalogRequests: 2,
      })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ControlEndpointError);
    expect(failure).toMatchObject({ status: 422 });
    expect(JSON.parse((failure as ControlEndpointError).body)).toEqual({
      error: "Unexpected catalog request count",
      details: {
        expected: 2,
        observed: {
          artifactFailuresRemaining: 0,
          downloadedBytes: 0,
          pathCardinality: 2,
          platformBundleRequests: 0,
          requestCounts: { artifact: 2, catalog: 3, files: 0, other: 0 },
          requestPaths: {
            "/hot-updater/artifacts/fixture": 2,
            "/hot-updater/release-catalogs/fixture": 3,
          },
        },
      },
    });
    await expect(client.cancelAndDrain()).resolves.toBeUndefined();
  });

  it.each([
    [{ minCatalogRequests: 2 }, "Too few catalog requests"],
    [{ minArtifactRequests: 1 }, "The app requested no artifact"],
    [{ minDownloadedBytes: 1 }, "The app downloaded no bundle file"],
  ])("fails a log without what %j asks for", async (assertion, message) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 204 })),
    );
    const app = (await import("./routes.ts")).default;
    await app.request("/hot-updater/release-catalogs/fixture");
    const client = createControlClient({
      baseUrl: "http://control",
      fetch: (url, init) => app.request(url, init),
    });

    const failure = await client
      .postJson("assert the log", "/e2e/assert-proxy", assertion)
      .catch((error: unknown) => error);

    expect(failure).toMatchObject({ status: 422 });
    expect(JSON.parse((failure as ControlEndpointError).body).error).toBe(
      message,
    );
  });

  it("counts a request to a server that is down, and never reaches the provider", async () => {
    const provider = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", provider);
    const app = (await import("./routes.ts")).default;
    const client = createControlClient({
      baseUrl: "http://control",
      fetch: (url, init) => app.request(url, init),
    });
    await client.postJson("server down", "/e2e/proxy-control", {
      reset: true,
      updateServerUnreachable: true,
    });

    const down = await app.request("/hot-updater/release-catalogs/fixture");

    expect(down.status).toBe(503);
    expect(provider).not.toHaveBeenCalled();
    await expect(
      client.postJson("logged", "/e2e/assert-proxy", {
        artifactRequests: 0,
        catalogRequests: 1,
      }),
    ).resolves.toBeDefined();

    await client.postJson("server back", "/e2e/proxy-control", {
      updateServerUnreachable: false,
    });
    expect(
      (await app.request("/hot-updater/release-catalogs/fixture")).status,
    ).toBe(204);
    expect(provider).toHaveBeenCalledOnce();
  });

  it("still quarantines an unexpected server failure", async () => {
    const controller = await import("./controller.ts");
    vi.spyOn(controller, "handleAssertProxy").mockImplementation(() => {
      throw new Error("unexpected server failure");
    });
    const app = (await import("./routes.ts")).default;
    const client = createControlClient({
      baseUrl: "http://control",
      fetch: (url, init) => app.request(url, init),
    });

    await expect(
      client.postJson("assert proxy", "/e2e/assert-proxy", {}),
    ).rejects.toMatchObject({ status: 500 });
    await expect(client.cancelAndDrain()).rejects.toMatchObject({
      quarantineRequired: true,
      message: expect.stringContaining("unexpected server failure"),
    });
  });
});
