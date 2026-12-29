import {
  type Callback,
  type CloudFrontRequest,
  handle,
} from "@hono/lambda-edge";
import { createHotUpdater } from "@hot-updater/server";
import {
  apiKeys,
  insightsFromEnv,
  remoteConfig,
} from "@hot-updater/server/plugins";
import type { CloudFrontRequestHandler } from "aws-lambda";
import { Hono } from "hono";
import { mount } from "hono/mount";

import { cloudFrontDownloadUrl } from "../src/cloudFrontDownloadUrl";
import { dynamoDB } from "../src/dynamoDB";
import { s3Storage } from "../src/s3Storage";

declare global {
  var HotUpdater: {
    CLOUDFRONT_KEY_PAIR_ID: string;
    DYNAMODB_REGION: string;
    DYNAMODB_TABLE_NAME: string;
    SSM_PARAMETER_NAME: string;
    SSM_REGION: string;
    S3_BUCKET_NAME: string;
    INSIGHTS_RAW_DAYS?: string;
    INSIGHTS_DAILY_DAYS?: string;
    INSIGHTS_HTTP_RESPONSE?: string;
  };
}

export const HOT_UPDATER_BASE_PATH = "/";

const readOptionalDefine = (
  read: () => string | undefined,
): string | undefined => {
  try {
    return read();
  } catch {
    return undefined;
  }
};

const CLOUDFRONT_KEY_PAIR_ID = HotUpdater.CLOUDFRONT_KEY_PAIR_ID;
const DYNAMODB_REGION = HotUpdater.DYNAMODB_REGION;
const DYNAMODB_TABLE_NAME = HotUpdater.DYNAMODB_TABLE_NAME;
const SSM_PARAMETER_NAME = HotUpdater.SSM_PARAMETER_NAME;
const SSM_REGION = HotUpdater.SSM_REGION;
const S3_BUCKET_NAME = HotUpdater.S3_BUCKET_NAME;
const INSIGHTS_ENV = {
  HOT_UPDATER_INSIGHTS_RAW_DAYS: readOptionalDefine(
    () => HotUpdater.INSIGHTS_RAW_DAYS,
  ),
  HOT_UPDATER_INSIGHTS_DAILY_DAYS: readOptionalDefine(
    () => HotUpdater.INSIGHTS_DAILY_DAYS,
  ),
  HOT_UPDATER_INSIGHTS_HTTP_RESPONSE: readOptionalDefine(
    () => HotUpdater.INSIGHTS_HTTP_RESPONSE,
  ),
} as const;

type Bindings = {
  callback: Callback;
  request: CloudFrontRequest;
  config: {
    distributionDomainName: string;
  };
};

const database = dynamoDB({
  region: DYNAMODB_REGION,
  tableName: DYNAMODB_TABLE_NAME,
});

const hotUpdaterByDistribution = new Map<
  string,
  ReturnType<typeof createHotUpdater>
>();

const getHotUpdater = (distributionDomainName: string) => {
  const cached = hotUpdaterByDistribution.get(distributionDomainName);
  if (cached) return cached;

  const hotUpdater = createHotUpdater({
    database,
    plugins: [insightsFromEnv(INSIGHTS_ENV), apiKeys(), remoteConfig()],
    storage: s3Storage({
      bucketName: S3_BUCKET_NAME,
      region: SSM_REGION,
      getDownloadUrl: cloudFrontDownloadUrl({
        keyPairId: CLOUDFRONT_KEY_PAIR_ID,
        ssmRegion: SSM_REGION,
        ssmParameterName: SSM_PARAMETER_NAME,
        publicBaseUrl: `https://${distributionDomainName}`,
      }),
    }),
  });
  hotUpdaterByDistribution.set(distributionDomainName, hotUpdater);
  return hotUpdater;
};

const app = new Hono<{ Bindings: Bindings }>();

app.all(
  `${HOT_UPDATER_BASE_PATH.replace(/\/$/, "")}/*`,
  mount(
    async (request: Request, distributionDomainName: string) => {
      return getHotUpdater(distributionDomainName).handlers.client(request);
    },
    {
      optionHandler: (c) => [c.env.config.distributionDomainName],
    },
  ),
);

export const handler = handle(app) as CloudFrontRequestHandler;
