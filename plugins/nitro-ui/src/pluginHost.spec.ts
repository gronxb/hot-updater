import { insights } from "@hot-updater/plugin-insights/client";
import { remoteConfig } from "@hot-updater/plugin-remote-config/client";
import { afterEach, expect, it, vi } from "vitest";

import { createNitroPluginHost, supportsClientPlugins } from "./pluginHost";

const state = {
  baseURL: "https://updates.example/app",
  requestHeaders: { "x-api-key": "client" },
  requestTimeout: 5000,
  platform: "android",
  installId: "install",
  minBundleId: "embedded",
  bundleId: "embedded",
  appVersion: "1.2.3",
  channel: "preview",
  cohort: "42",
  isDebugBuild: false,
  launch: { status: "UNCHANGED" },
};

function bridge() {
  const storage = new Map<string, string>();
  const takePluginEvents = vi.fn<() => string | undefined>(() => undefined);
  return {
    getPluginContext: () => JSON.stringify(state),
    takePluginEvents,
    getPluginStorageItem: (key: string) => storage.get(key),
    setPluginStorageItem: (key: string, value?: string) => {
      if (value === undefined) storage.delete(key);
      else storage.set(key, value);
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

it("reports the native launch and the delivery the native checker queued", async () => {
  const native = bridge();
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(url).toBe("https://updates.example/app/events");
    expect(new Headers(init.headers).get("x-api-key")).toBe("client");
    bodies.push(JSON.parse(String(init.body)));
    return new Response(null, { status: 204 });
  });
  const host = createNitroPluginHost(native);
  const plugins = [insights()] as const;
  host.configure({ plugins }).insights.setUser({ userId: "qa" });
  await vi.waitFor(() =>
    expect(bodies[0]).toMatchObject({
      type: "UNCHANGED",
      userId: "qa",
      toBundleId: "embedded",
      installId: "install",
    }),
  );
  native.takePluginEvents.mockReturnValueOnce(
    JSON.stringify([
      {
        name: "onBundleDownloaded",
        payload: {
          channel: "preview",
          fromBundleId: "embedded",
          fromReleaseId: null,
          toBundleId: "artifact",
          toReleaseId: "release",
          updateStrategy: "appVersion",
          delivery: "patch",
          patchFallback: false,
        },
      },
    ]),
  );
  host.afterNativeOperation();
  await vi.waitFor(() =>
    expect(bodies[1]).toMatchObject({
      type: "UPDATE_DOWNLOADED",
      fromBundleId: "embedded",
      toReleaseId: "release",
      metadata: { delivery: "patch" },
    }),
  );
  host.configure({ plugins });
  host.afterNativeOperation();
  expect(bodies).toHaveLength(2);
});

it("authenticates Remote Config and reads activated values after a new runtime", async () => {
  const native = bridge();
  const fetchConfig = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toContain("/remote-config?");
    expect(new Headers(init.headers).get("x-api-key")).toBe("client");
    return Response.json({ version: 1, values: { title: "updated" } });
  });
  vi.stubGlobal("fetch", fetchConfig);
  const options = {
    plugins: [remoteConfig({ defaults: { title: "embedded" } })] as const,
  };
  const { remoteConfig: config } =
    createNitroPluginHost(native).configure(options);
  expect(config.getString("title")).toBe("embedded");
  await expect(config.fetchAndActivate()).resolves.toBe(true);
  expect(
    createNitroPluginHost(native)
      .configure(options)
      .remoteConfig.getString("title"),
  ).toBe("updated");
  expect(fetchConfig).toHaveBeenCalledOnce();
  expect(supportsClientPlugins(native)).toBe(true);
});

it("waits for native first content before reporting an applied release", async () => {
  const native = bridge();
  let launch: object = { status: "PENDING" };
  native.getPluginContext = () => JSON.stringify({ ...state, launch });
  const onAppReady = vi.fn();
  createNitroPluginHost(native).configure({
    plugins: [{ id: "observer", setup: () => ({ hooks: { onAppReady } }) }],
  });
  await Promise.resolve();
  expect(onAppReady).not.toHaveBeenCalled();
  launch = {
    status: "UPDATE_APPLIED",
    fromBundleId: "00000000-0000-0000-0000-000000000000",
    toBundleId: "artifact",
    toReleaseId: "release",
    updateStrategy: "fingerprint",
  };
  await vi.waitFor(() =>
    expect(onAppReady).toHaveBeenCalledWith({
      status: "UPDATE_APPLIED",
      channel: "preview",
      fromBundleId: "embedded",
      fromReleaseId: null,
      toBundleId: "artifact",
      toReleaseId: "release",
      updateStrategy: "fingerprint",
    }),
  );
});
