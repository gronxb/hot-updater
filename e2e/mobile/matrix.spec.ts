import { deserialize, serialize } from "node:v8";

import type { DeviceRequest } from "@e2e-dev/mobile";
import { describe, expect, it, vi } from "vitest";

import { loadE2eTarget } from "../shared/targets.ts";
import { createOtaMatrix, type OtaContext } from "./matrix.ts";

function fakeRequest(env: NodeJS.ProcessEnv = {}): DeviceRequest {
  return {
    platform: "ios",
    targetName: "v0.85.0-standalone-kysely-ios",
    agentDeviceVersion: "0.21.44",
    slot: 0,
    slots: 1,
    runId: "run-1",
    projectRoot: "/tmp",
    env,
    signal: new AbortController().signal,
    log: () => {},
  };
}

function fakeContext(deviceId: string): OtaContext {
  return {
    platform: "ios",
    target: "v0.85.0",
    track: "greenfield",
    profile: "standalone-kysely",
    deviceId,
    session: "run-1",
    runId: "run-1",
    headSha: "a".repeat(40),
    resultsDir: `/tmp/${deviceId}`,
    appPath: `/tmp/${deviceId}/App.app`,
    appId: "org.reactjs.native.example.HotUpdaterExample",
    scenarioNames: ["release-ota-recovery"],
    controlBaseUrl: "http://127.0.0.1:4100",
    launchArguments: [],
    testTimeoutMs: 60_000,
    cleanupTimeoutMs: 30_000,
  };
}

describe("createOtaMatrix defineService lifecycle", () => {
  it("starts all leased targets before yield, yields v8-serializable contexts, and tears down in reverse order", async () => {
    const events: string[] = [];
    const runWorkspaceBuild = vi.fn(async () => {
      events.push("build");
    });
    const matrix = createOtaMatrix({
      runWorkspaceBuild,
      startTarget: async (deviceId) => {
        events.push(`start:${deviceId}`);
        return {
          context: fakeContext(deviceId),
          stop: async () => {
            events.push(`stop:${deviceId}`);
          },
        };
      },
    });
    const target = loadE2eTarget("v0.85.0");
    matrix.leases.set("dev-1", {
      target,
      platform: "ios",
      profile: "standalone-kysely",
      request: fakeRequest({}),
      stop: async () => {},
    });
    matrix.leases.set("dev-2", {
      target,
      platform: "ios",
      profile: "standalone-kysely",
      request: fakeRequest({}),
      stop: async () => {},
    });

    const gen = matrix.ota.start({ signal: new AbortController().signal });
    const first = await gen.next();
    expect(first.done).toBe(false);
    expect(runWorkspaceBuild).toHaveBeenCalledOnce();
    expect(events).toEqual(["build", "start:dev-1", "start:dev-2"]);

    // Verify yielded contexts are plain v8-serializable data.
    expect(first.value && typeof first.value.ensureContext).toBe("function");
    const roundTripped = deserialize(serialize(first.value?.contexts));
    expect(roundTripped).toEqual({
      "dev-1": fakeContext("dev-1"),
      "dev-2": fakeContext("dev-2"),
    });

    // ensureContext is idempotent for already-started devices.
    expect(await first.value?.ensureContext("dev-1")).toEqual(
      fakeContext("dev-1"),
    );
    expect(events).toEqual(["build", "start:dev-1", "start:dev-2"]);

    await gen.return();
    expect(events).toEqual([
      "build",
      "start:dev-1",
      "start:dev-2",
      "stop:dev-2",
      "stop:dev-1",
    ]);
  });

  it("supports e2e mcp ordering where a device lease arrives after services.start", async () => {
    const events: string[] = [];
    const runWorkspaceBuild = vi.fn(async () => {
      events.push("build");
    });
    const matrix = createOtaMatrix({
      runWorkspaceBuild,
      startTarget: async (deviceId) => {
        events.push(`start:${deviceId}`);
        return {
          context: fakeContext(deviceId),
          stop: async () => {
            events.push(`stop:${deviceId}`);
          },
        };
      },
    });

    const gen = matrix.ota.start({ signal: new AbortController().signal });
    const first = await gen.next();
    expect(first.done).toBe(false);
    expect(first.value?.contexts).toEqual({});
    expect(runWorkspaceBuild).not.toHaveBeenCalled();

    matrix.leases.set("mcp-dev-1", {
      target: loadE2eTarget("v0.85.0"),
      platform: "ios",
      profile: "standalone-kysely",
      request: fakeRequest({}),
      stop: async () => {},
    });

    const ctx = await first.value?.ensureContext("mcp-dev-1");
    expect(ctx).toEqual(fakeContext("mcp-dev-1"));
    expect(await first.value?.ensureContext("mcp-dev-1")).toEqual(ctx);
    expect(runWorkspaceBuild).toHaveBeenCalledOnce();
    expect(events).toEqual(["build", "start:mcp-dev-1"]);

    await gen.return();
    expect(events).toEqual(["build", "start:mcp-dev-1", "stop:mcp-dev-1"]);
  });

  it("skips workspace build when HOT_UPDATER_E2E_SKIP_WORKSPACE_BUILD=1", async () => {
    const runWorkspaceBuild = vi.fn(async () => {});
    const matrix = createOtaMatrix({
      runWorkspaceBuild,
      startTarget: async (deviceId) => ({
        context: fakeContext(deviceId),
        stop: async () => {},
      }),
    });
    matrix.leases.set("dev-1", {
      target: loadE2eTarget("v0.85.0"),
      platform: "ios",
      profile: "standalone-kysely",
      request: fakeRequest({ HOT_UPDATER_E2E_SKIP_WORKSPACE_BUILD: "1" }),
      stop: async () => {},
    });

    const gen = matrix.ota.start({ signal: new AbortController().signal });
    await gen.next();
    expect(runWorkspaceBuild).not.toHaveBeenCalled();
    await gen.return();
  });

  it("rolls back already-started targets in reverse order when a later target fails to start", async () => {
    const events: string[] = [];
    const matrix = createOtaMatrix({
      runWorkspaceBuild: async () => {},
      startTarget: async (deviceId) => {
        events.push(`start:${deviceId}`);
        if (deviceId === "dev-2") {
          throw new Error("dev-2 boom");
        }
        return {
          context: fakeContext(deviceId),
          stop: async () => {
            events.push(`stop:${deviceId}`);
          },
        };
      },
    });
    const target = loadE2eTarget("v0.85.0");
    matrix.leases.set("dev-1", {
      target,
      platform: "ios",
      profile: "standalone-kysely",
      request: fakeRequest({ HOT_UPDATER_E2E_SKIP_WORKSPACE_BUILD: "1" }),
      stop: async () => {},
    });
    matrix.leases.set("dev-2", {
      target,
      platform: "ios",
      profile: "standalone-kysely",
      request: fakeRequest({ HOT_UPDATER_E2E_SKIP_WORKSPACE_BUILD: "1" }),
      stop: async () => {},
    });

    const gen = matrix.ota.start({ signal: new AbortController().signal });
    await expect(gen.next()).rejects.toThrow("dev-2 boom");
    expect(events).toEqual(["start:dev-1", "start:dev-2", "stop:dev-1"]);
  });
});
