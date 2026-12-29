import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createHotUpdater } from "@hot-updater/server";
import {
  apiKeys,
  insightsFromEnv,
  remoteConfig,
} from "@hot-updater/server/plugins";
import { supabaseDatabase, supabaseStorage } from "@hot-updater/supabase/edge";
import { Hono } from "hono";
import { mount } from "hono/mount";

declare global {
  var HotUpdater: {
    BUCKET_NAME: string;
    FUNCTION_NAME: string;
  };
}

const functionName = HotUpdater.FUNCTION_NAME;
const bucketName = HotUpdater.BUCKET_NAME;
const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const supabaseServiceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const functionBasePath = `/${functionName}`;
const hotUpdaterBasePath = "/";

const hotUpdater = createHotUpdater({
  database: supabaseDatabase({
    supabaseUrl,
    supabaseServiceRoleKey,
  }),
  plugins: [
    insightsFromEnv((name) => Deno.env.get(name)),
    apiKeys(),
    remoteConfig(),
  ],
  storage: supabaseStorage({
    supabaseUrl,
    supabaseServiceRoleKey,
    bucketName,
  }),
});

const app = new Hono().basePath(functionBasePath);

app.get("/ping", (c) => c.text("pong"));
app.all(
  `${hotUpdaterBasePath.replace(/\/$/, "")}/*`,
  mount(hotUpdater.handlers.client),
);

Deno.serve(app.fetch);
