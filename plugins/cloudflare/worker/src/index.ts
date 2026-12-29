import { createHotUpdater } from "@hot-updater/server";
import {
  apiKeys,
  insightsFromEnv,
  remoteConfig,
} from "@hot-updater/server/plugins";
import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { mount } from "hono/mount";

import { d1Database, r2Storage } from "../../src/worker";

export type CloudflareWorkerEnv = {
  DB: {
    batch: D1Database["batch"];
    prepare: D1Database["prepare"];
  };
  BUCKET: R2Bucket;
  BUCKET_NAME: string;
  ACCOUNT_ID: string;
  R2_ACCESS_KEY_ID: string;
  R2_SECRET_ACCESS_KEY: string;
  HOT_UPDATER_INSIGHTS_RAW_DAYS?: string | number;
  HOT_UPDATER_INSIGHTS_DAILY_DAYS?: string | number;
  HOT_UPDATER_INSIGHTS_HTTP_RESPONSE?: string;
  HOT_UPDATER_D1_MAX_BYTES?: string | number;
};

export const HOT_UPDATER_BASE_PATH = "/";

const parsePositiveBytes = (raw: unknown): number | undefined => {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === "number") {
    if (!Number.isSafeInteger(raw) || raw < 1) {
      console.error(
        `[hot-updater] Ignoring invalid HOT_UPDATER_D1_MAX_BYTES=${JSON.stringify(raw)}; expected a positive integer byte count.`,
      );
      return undefined;
    }
    return raw;
  }
  if (typeof raw !== "string") {
    console.error(
      `[hot-updater] Ignoring invalid HOT_UPDATER_D1_MAX_BYTES=${JSON.stringify(raw)}; expected a positive integer byte count.`,
    );
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  if (!/^\d+$/u.test(trimmed)) {
    console.error(
      `[hot-updater] Ignoring invalid HOT_UPDATER_D1_MAX_BYTES=${JSON.stringify(raw)}; expected a positive integer byte count.`,
    );
    return undefined;
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < 1) {
    console.error(
      `[hot-updater] Ignoring invalid HOT_UPDATER_D1_MAX_BYTES=${JSON.stringify(raw)}; expected a positive integer byte count.`,
    );
    return undefined;
  }
  return value;
};

const workerEnv = env as unknown as CloudflareWorkerEnv;

const hotUpdater = createHotUpdater({
  database: d1Database(workerEnv.DB, {
    maxBytes: parsePositiveBytes(workerEnv.HOT_UPDATER_D1_MAX_BYTES),
  }),
  plugins: [insightsFromEnv(workerEnv), apiKeys(), remoteConfig()],
  storage: r2Storage({
    bucket: workerEnv.BUCKET,
    bucketName: workerEnv.BUCKET_NAME,
    // Presign download URLs, so devices download from R2.
    accountId: workerEnv.ACCOUNT_ID,
    credentials: {
      accessKeyId: workerEnv.R2_ACCESS_KEY_ID,
      secretAccessKey: workerEnv.R2_SECRET_ACCESS_KEY,
    },
  }),
});

const app = new Hono<{ Bindings: CloudflareWorkerEnv }>();

app.all(
  `${HOT_UPDATER_BASE_PATH.replace(/\/$/, "")}/*`,
  mount((request: Request) => hotUpdater.handlers.client(request)),
);

export default app;
