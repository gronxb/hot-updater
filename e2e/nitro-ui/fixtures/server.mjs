import { writeFile } from "node:fs/promises";

import { createMemoryAdapter, createStorageUri } from "@hot-updater/plugin-core";
import { createHotUpdater } from "@hot-updater/server";
import { apiKeys } from "@hot-updater/server/plugins";

const clientKey = process.env.NITRO_QA_CLIENT_KEY;
const adminToken = process.env.NITRO_QA_ADMIN_TOKEN;
if (!clientKey || !adminToken || clientKey === adminToken) {
  throw new Error("Provide separate disposable NITRO_QA_CLIENT_KEY and NITRO_QA_ADMIN_TOKEN values.");
}

const port = Number(process.env.NITRO_QA_PORT || 49628);

const objects = new Map();
const servedPayloads = { count: 0, bytes: 0 };
let heldPayload;
const missing = () => new Response(null, { status: 404 });

function readObject(storageUri) {
  const file = objects.get(storageUri);
  return file ? new Response(file, { headers: { "content-length": String(file.size) } }) : null;
}

function releasePayload() {
  if (!heldPayload) return;
  clearTimeout(heldPayload.timer);
  heldPayload.resolve();
  heldPayload = undefined;
}

const hotUpdater = createHotUpdater({
  database: { name: "memory", adapter: createMemoryAdapter() },
  storage: {
    name: "qa",
    protocol: "qa",
    async get({ storageUri }) { return { response: readObject(storageUri) }; },
    async getDownloadUrl({ storageUri }) {
      const url = new URL("/download", baseUrl);
      url.searchParams.set("object", storageUri);
      return { url: url.href };
    },
  },
  plugins: [apiKeys()],
});
await hotUpdater.api.apiKeys.register({ apiKey: clientKey, name: "Nitro UI QA" });

// The CLI uses the standard standalone storage and repository adapters. Devices
// reach the real client handler and the downloadable object URLs it returns.
const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/qa/served-payloads" && request.method === "GET") {
      return Response.json(servedPayloads);
    }
    if (url.pathname === "/qa/hold-payload" && request.method === "POST") {
      if (heldPayload) return new Response(null, { status: 409 });
      heldPayload = Promise.withResolvers();
      heldPayload.timer = setTimeout(releasePayload, 60_000);
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/qa/release-payload" && request.method === "POST") {
      releasePayload();
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/download" && request.method === "GET") {
      const uri = url.searchParams.get("object");
      const response = readObject(uri);
      if (response && !uri.endsWith("/manifest.json")) {
        if (heldPayload) {
          server.timeout(request, 65);
          const gate = heldPayload;
          request.signal.addEventListener("abort", releasePayload, { once: true });
          try {
            if (request.signal.aborted) releasePayload();
            await gate.promise;
          } finally {
            request.signal.removeEventListener("abort", releasePayload);
          }
          if (request.signal.aborted) return new Response(null, { status: 499 });
        }
        servedPayloads.count++;
        servedPayloads.bytes += Number(response.headers.get("content-length"));
      }
      return response ?? missing();
    }
    if (url.pathname.startsWith("/admin/") || url.pathname.startsWith("/storage/")) {
      if (request.headers.get("authorization") !== `Bearer ${adminToken}`) {
        return new Response(null, { status: 401 });
      }
      if (url.pathname.startsWith("/admin/")) {
        url.pathname = url.pathname.slice("/admin".length);
        return hotUpdater.handlers.admin(new Request(url, request));
      }
      if (url.pathname === "/storage/upload" && request.method === "POST") {
        const form = await request.formData();
        const file = form.get("file");
        const key = form.get("key");
        if (!(file instanceof Blob) || typeof key !== "string" || !key) {
          return new Response(null, { status: 400 });
        }
        const storageUri = createStorageUri({ protocol: "qa", bucket: "nitro-qa", key });
        objects.set(storageUri, file);
        return Response.json({ storageUri });
      }
      if (url.pathname === "/storage/get" && request.method === "POST") {
        const { storageUri } = await request.json();
        return readObject(storageUri) ?? missing();
      }
      if (url.pathname === "/storage/exists" && request.method === "POST") {
        const { storageUri } = await request.json();
        return Response.json({ exists: objects.has(storageUri) });
      }
      if (url.pathname === "/storage/delete" && request.method === "DELETE") {
        const { storageUri } = await request.json();
        return Response.json({ deleted: objects.delete(storageUri) });
      }
      return missing();
    }
    return hotUpdater.handlers.client(request);
  },
});
const baseUrl = `http://127.0.0.1:${server.port}`;
if (process.env.NITRO_QA_READY_FILE) {
  await writeFile(process.env.NITRO_QA_READY_FILE, String(server.port), { flag: "wx" });
}
console.log(`Nitro UI QA server listening on ${baseUrl}. Configure x-api-key from NITRO_QA_CLIENT_KEY.`);
