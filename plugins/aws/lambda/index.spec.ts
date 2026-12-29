import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import { transformEnv } from "@hot-updater/cli-tools";
import type { CloudFrontRequest, CloudFrontRequestEvent } from "aws-lambda";
import { beforeEach, describe, expect, it, vi } from "vitest";

const DISTRIBUTION_HOST = "d111111abcdef8.cloudfront.net";
const ORIGIN_HOST = "hot-updater-test.s3.us-east-1.amazonaws.com";

const databaseMocks = vi.hoisted(() => ({
  dynamoDB: vi.fn(() => ({ name: "dynamoDB" })),
}));
const serverMocks = vi.hoisted(() => ({
  createHotUpdater: vi.fn(),
  fakeHotUpdaterHandler: vi.fn(
    async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
  ),
}));
const { fakeHotUpdaterHandler } = serverMocks;

vi.mock("../src/dynamoDB", () => ({
  dynamoDB: databaseMocks.dynamoDB,
}));

vi.mock("../src/s3Storage", () => ({
  s3Storage: vi.fn(() => ({ name: "mockStorage", protocol: "s3" })),
}));

vi.mock("../src/cloudFrontDownloadUrl", () => ({
  cloudFrontDownloadUrl: vi.fn(() => vi.fn()),
}));

vi.mock("@hot-updater/server", async () => {
  const actual = await vi.importActual<typeof import("@hot-updater/server")>(
    "@hot-updater/server",
  );

  return {
    ...actual,
    createHotUpdater: serverMocks.createHotUpdater.mockReturnValue({
      handlers: {
        admin: vi.fn(),
        client: serverMocks.fakeHotUpdaterHandler,
      },
    }),
  };
});

const createCloudFrontRequest = (uri: string): CloudFrontRequestEvent => ({
  Records: [
    {
      cf: {
        config: {
          distributionDomainName: DISTRIBUTION_HOST,
          distributionId: "dist-id",
          eventType: "origin-request",
          requestId: "request-id",
        },
        request: {
          clientIp: "127.0.0.1",
          headers: {
            host: [
              {
                key: "host",
                value: ORIGIN_HOST,
              },
            ],
          },
          method: "GET",
          origin: {
            custom: {
              customHeaders: {},
              domainName: ORIGIN_HOST,
              keepaliveTimeout: 5,
              path: "",
              port: 443,
              protocol: "https",
              readTimeout: 30,
              sslProtocols: ["TLSv1.2"],
            },
          },
          querystring: "",
          uri,
        } satisfies CloudFrontRequest,
      },
    },
  ],
});

const parseResponseBody = (
  body:
    | string
    | {
        data: string;
        encoding: "base64" | "text";
      }
    | undefined,
) => {
  if (!body) {
    return null;
  }

  if (typeof body === "string") {
    return JSON.parse(body);
  }

  const responseBody =
    body.encoding === "base64"
      ? Buffer.from(body.data, "base64").toString("utf8")
      : body.data;

  return JSON.parse(responseBody);
};

describe("aws lambda entrypoint", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    globalThis.HotUpdater = {
      CLOUDFRONT_KEY_PAIR_ID: "KTEST",
      DYNAMODB_REGION: "us-east-1",
      DYNAMODB_TABLE_NAME: "hot-updater-metadata",
      SSM_PARAMETER_NAME: "/hot-updater/test",
      SSM_REGION: "us-east-1",
      S3_BUCKET_NAME: "hot-updater-test",
    };
  });

  it("uses DynamoDB metadata with built-in Insights, API keys, and Remote Config", async () => {
    const { handler } = await import("./index");
    await handler(
      createCloudFrontRequest(
        "/release-catalogs/app-version/ios/cHJvZHVjdGlvbg/1.0.0",
      ),
      {} as never,
      () => undefined,
    );

    expect(databaseMocks.dynamoDB).toHaveBeenCalledWith({
      region: "us-east-1",
      tableName: "hot-updater-metadata",
    });
    expect(serverMocks.createHotUpdater).toHaveBeenCalledWith(
      expect.objectContaining({
        plugins: [
          expect.objectContaining({ id: "insights" }),
          expect.objectContaining({ id: "apiKeys" }),
          expect.objectContaining({ id: "remoteConfig" }),
        ],
      }),
    );
    expect(serverMocks.createHotUpdater.mock.lastCall?.[0]).not.toHaveProperty(
      "clientAccess",
    );
  });

  it("serves unversioned Release Catalog routes for origin-request events", async () => {
    const { handler } = await import("./index");

    const response = await handler(
      createCloudFrontRequest(
        "/release-catalogs/app-version/ios/cHJvZHVjdGlvbg/1.0.0",
      ),
      {} as never,
      () => undefined,
    );

    expect(fakeHotUpdaterHandler).toHaveBeenCalledTimes(1);
    expect(response).toMatchObject({
      status: "200",
    });
    expect(parseResponseBody(response?.body)).toEqual({ ok: true });
  });

  it("loads after transformEnv when optional INSIGHTS_* defines are omitted and HotUpdater global is absent", async () => {
    const lambdaEntry = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "index.ts",
    );
    const runTransformed = async (env: Record<string, string>) => {
      const transformed = transformEnv(lambdaEntry, env)
        .replace(/^import[\s\S]*?from\s+["'][^"']+["'];?\s*$/gmu, "")
        .replace(/^export\s+const\s+/gmu, "const ");
      const insightsFromEnvSpy = vi.fn((source: Record<string, unknown>) => ({
        id: "insights",
        source,
      }));
      let mountedHandler:
        | ((request: Request, distributionDomainName: string) => unknown)
        | undefined;
      class FakeHono {
        all(
          _path: string,
          fn: (request: Request, distributionDomainName: string) => unknown,
        ) {
          mountedHandler = fn;
        }
      }
      const context = vm.createContext({
        Map,
        createHotUpdater: () => ({
          handlers: { client: fakeHotUpdaterHandler },
        }),
        insightsFromEnv: insightsFromEnvSpy,
        apiKeys: () => ({ id: "apiKeys" }),
        remoteConfig: () => ({ id: "remoteConfig" }),
        Hono: FakeHono,
        mount: (
          fn: (request: Request, distributionDomainName: string) => unknown,
        ) => fn,
        handle: () => vi.fn(),
        cloudFrontDownloadUrl: () => vi.fn(),
        dynamoDB: () => ({ name: "dynamoDB" }),
        s3Storage: () => ({ name: "s3Storage", protocol: "s3" }),
      });
      vm.runInContext(transformed, context);
      await mountedHandler?.(
        new Request(`https://${DISTRIBUTION_HOST}/`),
        DISTRIBUTION_HOST,
      );
      return insightsFromEnvSpy.mock.lastCall?.[0];
    };

    const baseDefines = {
      CLOUDFRONT_KEY_PAIR_ID: "KTEST",
      DYNAMODB_REGION: "us-east-1",
      DYNAMODB_TABLE_NAME: "hot-updater-metadata",
      SSM_PARAMETER_NAME: "/hot-updater/test",
      SSM_REGION: "us-east-1",
      S3_BUCKET_NAME: "hot-updater-test",
    };

    await expect(runTransformed(baseDefines)).resolves.toEqual({
      HOT_UPDATER_INSIGHTS_RAW_DAYS: undefined,
      HOT_UPDATER_INSIGHTS_DAILY_DAYS: undefined,
      HOT_UPDATER_INSIGHTS_HTTP_RESPONSE: undefined,
    });

    await expect(
      runTransformed({
        ...baseDefines,
        INSIGHTS_RAW_DAYS: "14",
        INSIGHTS_DAILY_DAYS: "90",
        INSIGHTS_HTTP_RESPONSE: "none",
      }),
    ).resolves.toEqual({
      HOT_UPDATER_INSIGHTS_RAW_DAYS: "14",
      HOT_UPDATER_INSIGHTS_DAILY_DAYS: "90",
      HOT_UPDATER_INSIGHTS_HTTP_RESPONSE: "none",
    });
  });
});
