import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import type { DeviceProvider, DeviceRequest } from "@e2e-dev/mobile";
import { defineService } from "e2e";

import { createLocalDeviceClient, prepareDevice } from "../local/devices.ts";
import { localCommand, startLocalEnvironment } from "../local/prepare.ts";
import {
  startNitroProviderScenarios,
  startNitroSmokeEnvironment,
} from "../nitro-ui/run.ts";
import type { otaProfiles } from "../shared/catalog.ts";
import { sameVersionNativeUpgradeScenario } from "../shared/scenarios/same-version-native-upgrade.ts";
import { buildControlServerEnv } from "../shared/scripts/control-server.ts";
import { runtimeLaunchArguments } from "../shared/scripts/runtime-launch-arguments.ts";
import {
  type E2eTarget,
  nativeAppPath,
  REPOSITORY_ROOT,
  trackOf,
} from "../shared/targets.ts";
import { startOwnedAgentDeviceDaemon } from "./agent-device-daemon.ts";
import { assertAndroidPageSize } from "./android-page-size.ts";
import type { MobileContext } from "./context.ts";
import { startMobileControl } from "./control-service.ts";
import { buildAppVersionUpgrade } from "./native-upgrade.ts";
import { freePort, parseMobileOptions } from "./options.ts";

export type Combination =
  | {
      kind?: "ota";
      target: E2eTarget;
      platform: MobileContext["platform"];
      profile: (typeof otaProfiles)[number];
    }
  | {
      kind: "nitro-smoke";
      target: E2eTarget;
      platform: MobileContext["platform"];
      profile: "local-fixture";
    };

export type LeasedTarget = Combination & {
  request: DeviceRequest;
  stop: () => Promise<void>;
};

export type OtaContext = MobileContext & { launchArguments: string[] };

export type OtaTargetHandle = {
  readonly context: OtaContext;
  readonly releaseDeviceBindings?: () => Promise<void>;
  readonly stop: () => Promise<void>;
};

export type OtaMatrixDeps = {
  readonly runWorkspaceBuild?: (
    env: NodeJS.ProcessEnv,
    signal: AbortSignal,
  ) => Promise<void>;
  readonly startTarget?: (
    deviceId: string,
    lease: LeasedTarget,
    signal: AbortSignal,
  ) => Promise<OtaTargetHandle>;
  readonly leases?: Map<string, LeasedTarget>;
};

// Process-wide registry so `e2e mcp` sessions (each loading e2e.config.ts in a
// fresh module graph) share active device leases with the running `services.ota`.
const GLOBAL_LEASES_KEY = Symbol.for("hot-updater.e2e.leases");

function sharedLeasesMap(): Map<string, LeasedTarget> {
  const store = globalThis as Record<symbol, unknown>;
  let map = store[GLOBAL_LEASES_KEY] as Map<string, LeasedTarget> | undefined;
  if (!map) {
    map = new Map<string, LeasedTarget>();
    store[GLOBAL_LEASES_KEY] = map;
  }
  return map;
}

async function runStopsInReverse(
  stops: readonly (() => Promise<void>)[],
  message: string,
): Promise<void> {
  const failures: unknown[] = [];
  for (let i = stops.length - 1; i >= 0; i--) {
    try {
      await stops[i]!();
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, message);
}

/**
 * Avoids compiling two extra Release apps when a run filters them out via
 * `--grep` or runs interactively in `e2e mcp` without explicitly requesting
 * `same-version-native-upgrade`.
 */
export function shouldBuildNativeUpgrade(
  scenarios: readonly string[],
  env: NodeJS.ProcessEnv,
  argv: readonly string[] = process.argv,
): boolean {
  const name = sameVersionNativeUpgradeScenario.name;
  if (!scenarios.includes(name)) return false;
  if (env.HOT_UPDATER_E2E_SCENARIOS) return true;
  if (argv.includes("mcp")) return false;
  const grepValues: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--grep" || arg === "-g") {
      if (argv[i + 1]) grepValues.push(argv[++i]!);
    } else if (arg.startsWith("--grep=")) {
      grepValues.push(arg.slice("--grep=".length));
    }
  }
  if (grepValues.length > 0) {
    return grepValues.some((pattern) => {
      try {
        return new RegExp(pattern).test(name);
      } catch {
        return true;
      }
    });
  }
  return true;
}

async function startOtaController(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
  context: Omit<
    OtaContext,
    | "appId"
    | "appPath"
    | "controlBaseUrl"
    | "launchArguments"
    | "scenarioNames"
    | "resultsDir"
  >,
): Promise<OtaTargetHandle> {
  if (env.CONTROL_URL || env.HOT_UPDATER_E2E_CONTROL_BASE_URL)
    throw new Error("OTA targets require an owned control server");
  const { target, scenarios, values } = parseMobileOptions(args, env);
  const port = env.HOT_UPDATER_E2E_CONTROL_PORT ?? (await freePort());
  const resultsDir =
    values["results-dir"] ??
    path.join(
      REPOSITORY_ROOT,
      "e2e/results/mobile",
      context.runId,
      randomUUID(),
    );
  const serverEnv = buildControlServerEnv(context.platform, {
    ...env,
    HOT_UPDATER_E2E_TARGET: target.name,
    HOT_UPDATER_E2E_TRACK: context.track,
    HOT_UPDATER_E2E_DEVICE_ID: context.deviceId,
    HOT_UPDATER_E2E_CONTROL_PORT: port,
    HOT_UPDATER_E2E_RESULTS_DIR: resultsDir,
    HOT_UPDATER_E2E_CHANNEL_NAMESPACE:
      env.HOT_UPDATER_E2E_CHANNEL_NAMESPACE ?? `mobile-${randomUUID()}`,
  });
  const appPath = nativeAppPath(target, context.platform, REPOSITORY_ROOT, env);
  await fs.access(appPath);
  if (shouldBuildNativeUpgrade(scenarios, env)) {
    const builds = await buildAppVersionUpgrade(
      {
        platform: context.platform,
        deviceId: context.deviceId,
        target,
        dryRun: false,
      },
      REPOSITORY_ROOT,
      env,
      path.join(resultsDir, "native-upgrade"),
      signal,
    );
    serverEnv.HOT_UPDATER_E2E_APP_VERSION_PREVIOUS_PATH = builds.previous;
    serverEnv.HOT_UPDATER_E2E_APP_VERSION_UPGRADED_PATH = builds.upgraded;
    if (context.platform === "ios")
      serverEnv.HOT_UPDATER_E2E_IOS_BINARY_PATH = appPath;
  }
  const prepared: OtaContext = {
    ...context,
    resultsDir,
    appPath,
    appId: serverEnv.HOT_UPDATER_E2E_APP_ID!,
    controlBaseUrl: `http://${serverEnv.HOT_UPDATER_E2E_SERVER_HOST}:${port}`,
    scenarioNames: scenarios,
    launchArguments: runtimeLaunchArguments(context.platform, serverEnv),
  };
  const control = await startMobileControl(prepared, serverEnv, signal);
  return {
    context: prepared,
    releaseDeviceBindings: control.releaseDeviceBindings,
    stop: control.stop,
  };
}

async function defaultStartTarget(
  deviceId: string,
  lease: LeasedTarget,
  signal: AbortSignal,
): Promise<OtaTargetHandle> {
  const { platform, target, profile, request } = lease;
  const { env } = request;
  const workSignal = AbortSignal.any([signal, request.signal]);

  if (lease.kind === "nitro-smoke") {
    return startNitroSmokeEnvironment({
      target,
      platform,
      deviceId,
      runId: request.runId,
      env,
      signal: workSignal,
    });
  }

  const baseArgs = [
    "--platform",
    platform,
    "--device",
    deviceId,
    "--target",
    target.name,
    "--profile",
    profile,
  ];
  const stops: (() => Promise<void>)[] = [];
  try {
    let preparedArgs: readonly string[] = baseArgs;
    let preparedEnv: NodeJS.ProcessEnv = env;

    if (!env.HOT_UPDATER_E2E_PROFILE) {
      const local = await startLocalEnvironment({
        argv: baseArgs,
        root: REPOSITORY_ROOT,
        platform,
        env,
        prepared: { deviceId, signal: workSignal },
      });
      stops.push(local.stop);
      preparedArgs = local.args;
      preparedEnv = local.env;
    }

    if (target.runtime === "nitro-ui") {
      const nitro = await startNitroProviderScenarios(preparedEnv, workSignal);
      stops.push(nitro.stop);
      preparedEnv = nitro.env;
    }

    const controller = await startOtaController(
      preparedArgs,
      preparedEnv,
      workSignal,
      {
        platform,
        target: target.name,
        track: trackOf(target),
        profile,
        deviceId,
        session: request.runId,
        runId: request.runId,
        headSha: execFileSync("git", ["rev-parse", "HEAD"], {
          cwd: REPOSITORY_ROOT,
          encoding: "utf8",
        }).trim(),
        testTimeoutMs: 3_600_000,
        cleanupTimeoutMs: 120_000,
      },
    );
    stops.push(controller.stop);

    return {
      context: controller.context,
      releaseDeviceBindings: controller.releaseDeviceBindings,
      stop: () =>
        runStopsInReverse(stops, `OTA target cleanup failed for ${deviceId}`),
    };
  } catch (error) {
    try {
      await runStopsInReverse(
        stops,
        `OTA target startup rollback failed for ${deviceId}`,
      );
    } catch (cleanupError) {
      const errors =
        cleanupError instanceof AggregateError
          ? [error, ...cleanupError.errors]
          : [error, cleanupError];
      throw new AggregateError(
        errors,
        `OTA target startup and cleanup failed for ${deviceId}`,
      );
    }
    throw error;
  }
}

export function createOtaMatrix(deps: OtaMatrixDeps = {}) {
  // Use an isolated map when tests inject deps, otherwise the process-wide
  // registry so `e2e mcp` sessions share device leases with `services.ota`.
  const hasCustomDeps =
    deps.runWorkspaceBuild !== undefined ||
    deps.startTarget !== undefined ||
    deps.leases !== undefined;
  const leases =
    deps.leases ??
    (hasCustomDeps ? new Map<string, LeasedTarget>() : sharedLeasesMap());
  const runWorkspaceBuild =
    deps.runWorkspaceBuild ??
    (async (env: NodeJS.ProcessEnv, signal: AbortSignal) => {
      await localCommand("pnpm", ["-w", "build"], {
        cwd: REPOSITORY_ROOT,
        env,
        signal,
      });
    });
  const startTarget = deps.startTarget ?? defaultStartTarget;

  // In `e2e run`, engine provisioning (`DeviceProvider.acquire`) runs before
  // `services.start`, so every leased target starts eagerly before `yield`.
  // In `e2e mcp`, `services.start` runs before `open_session` acquires a
  // device, so sessions call `ensureContext(deviceId)` on demand and share the
  // same reverse-order teardown in `finally`.
  const ota = defineService({
    // Cold RN 0.74 iOS builds compile React Native C++ from source across
    // multiple Release variants on CI macOS runners, needing >45m.
    startupTimeout: 3_600_000,
    shutdownTimeout: 180_000,
    async *start({ signal }) {
      const contexts: Record<string, OtaContext> = {};
      const deviceReleasers = new Map<string, () => Promise<void>>();
      const pending = new Map<string, Promise<OtaContext>>();
      const stops: (() => Promise<void>)[] = [];
      const stopController = new AbortController();
      const serviceSignal = AbortSignal.any([signal, stopController.signal]);
      let workspaceBuildPromise: Promise<void> | undefined;
      let shuttingDown = false;

      async function ensureWorkspaceBuild(env: NodeJS.ProcessEnv) {
        if (
          env.HOT_UPDATER_E2E_PROFILE ||
          env.HOT_UPDATER_E2E_SKIP_WORKSPACE_BUILD === "1"
        ) {
          return;
        }
        if (!workspaceBuildPromise) {
          workspaceBuildPromise = runWorkspaceBuild(env, serviceSignal).catch(
            (error) => {
              workspaceBuildPromise = undefined;
              throw error;
            },
          );
        }
        await workspaceBuildPromise;
      }

      async function ensureContext(deviceId: string): Promise<OtaContext> {
        if (shuttingDown) {
          throw new Error("OTA service is shutting down");
        }
        const existing = contexts[deviceId];
        if (existing) return existing;
        const inflight = pending.get(deviceId);
        if (inflight) return inflight;
        const lease = leases.get(deviceId);
        if (!lease) throw new Error(`No OTA device lease for ${deviceId}`);
        const work = (async () => {
          serviceSignal.throwIfAborted();
          await ensureWorkspaceBuild(lease.request.env);
          const started = await startTarget(deviceId, lease, serviceSignal);
          if (shuttingDown) {
            await started.stop();
            throw new Error("OTA service stopped during target startup");
          }
          stops.push(started.stop);
          if (started.releaseDeviceBindings) {
            deviceReleasers.set(deviceId, started.releaseDeviceBindings);
          }
          contexts[deviceId] = started.context;
          return started.context;
        })();
        pending.set(deviceId, work);
        try {
          return await work;
        } finally {
          pending.delete(deviceId);
        }
      }

      async function releaseDeviceBindings(deviceId: string): Promise<void> {
        const releaser = deviceReleasers.get(deviceId);
        if (!releaser) return;
        deviceReleasers.delete(deviceId);
        await releaser();
      }

      try {
        for (const deviceId of leases.keys()) {
          await ensureContext(deviceId);
        }
        yield { contexts, ensureContext, releaseDeviceBindings };
      } finally {
        shuttingDown = true;
        stopController.abort(new Error("OTA service shutting down"));
        if (pending.size > 0) {
          await Promise.allSettled(pending.values());
        }
        await runStopsInReverse(stops, "OTA environment cleanup failed");
      }
    },
  });

  function deviceProvider(combination: Combination): DeviceProvider {
    return {
      name: "local Hot Updater devices",
      async acquire(request: DeviceRequest) {
        const { platform, profile, target } = combination;
        const { env, signal } = request;
        if (request.slots > 1)
          throw new Error(
            "OTA targets require one worker per provider and app",
          );
        if (
          combination.kind !== "nitro-smoke" &&
          profile !== (env.HOT_UPDATER_E2E_PROFILE ?? "standalone-kysely")
        )
          throw new Error(
            `Provide the prepared "${profile}" environment for this target`,
          );
        const daemon = await startOwnedAgentDeviceDaemon(env, signal);
        try {
          const requested =
            env[platform === "ios" ? "E2E_IOS_DEVICE" : "E2E_ANDROID_DEVICE"];
          const device = await prepareDevice(
            createLocalDeviceClient(daemon),
            platform,
            requested,
            env,
            signal,
            new Set(leases.keys()),
          );
          if (platform === "android")
            await assertAndroidPageSize(target, device.id, env);
          leases.set(device.id, { ...combination, request, stop: daemon.stop });
          request.log(`${device.device} (${device.id})`);
          return {
            id: device.id,
            deviceId: device.id,
            daemon: {
              baseUrl: daemon.baseUrl,
              authToken: daemon.env.AGENT_DEVICE_DAEMON_AUTH_TOKEN,
            },
          };
        } catch (error) {
          await daemon.stop();
          throw error;
        }
      },
      async release(lease: { id: string }) {
        const entry = leases.get(lease.id);
        leases.delete(lease.id);
        await entry?.stop();
      },
    };
  }

  return { ota, deviceProvider, leases };
}
