import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import type { DeviceProvider, DeviceRequest } from "@e2e-dev/mobile";
import { defineService } from "e2e";

import { createLocalDeviceClient, prepareDevice } from "../local/devices.ts";
import { localCommand, withLocalEnvironment } from "../local/prepare.ts";
import { runNitroProviderScenarios } from "../nitro-ui/run.ts";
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
import { freePort, parseMobileOptions } from "./run.ts";
import { acquireSimlock } from "./simlock.ts";

type Combination = {
  target: E2eTarget;
  platform: MobileContext["platform"];
  profile: (typeof otaProfiles)[number];
};

export type OtaContext = MobileContext & { launchArguments: string[] };

async function withOtaController(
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
  publish: (context: OtaContext) => Promise<void>,
): Promise<number> {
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
  if (scenarios.includes(sameVersionNativeUpgradeScenario.name)) {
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
  const prepared = {
    ...context,
    resultsDir,
    appPath,
    appId: serverEnv.HOT_UPDATER_E2E_APP_ID!,
    controlBaseUrl: `http://${serverEnv.HOT_UPDATER_E2E_SERVER_HOST}:${port}`,
    scenarioNames: scenarios,
    launchArguments: runtimeLaunchArguments(context.platform, serverEnv),
  };
  const stop = await startMobileControl(prepared, serverEnv, signal);
  try {
    await publish(prepared);
  } finally {
    await stop();
  }
  return 0;
}

export function createOtaMatrix() {
  const leases = new Map<
    string,
    Combination & { request: DeviceRequest; stop: () => Promise<void> }
  >();

  const ota = defineService({
    startupTimeout: 1_800_000,
    shutdownTimeout: 180_000,
    async *start({ signal }) {
      const local = [...leases.values()].find(
        ({ request }) => !request.env.HOT_UPDATER_E2E_PROFILE,
      );
      if (local)
        await localCommand("pnpm", ["-w", "build"], {
          cwd: REPOSITORY_ROOT,
          env: local.request.env,
          signal,
        });

      const active = new Map<
        string,
        { release: () => void; done: Promise<number> }
      >();
      async function release(deviceId: string) {
        const run = active.get(deviceId);
        if (!run) return;
        active.delete(deviceId);
        run.release();
        await run.done;
      }

      async function drain() {
        const cleanups = await Promise.allSettled(
          [...active.keys()].map(release),
        );
        const failures = cleanups.flatMap((cleanup) =>
          cleanup.status === "rejected" ? [cleanup.reason] : [],
        );
        if (failures.length)
          throw new AggregateError(failures, "OTA environment cleanup failed");
      }

      try {
        yield {
          async prepare(deviceId: string): Promise<OtaContext> {
            const lease = leases.get(deviceId);
            if (!lease) throw new Error(`No OTA device lease for ${deviceId}`);
            if (active.has(deviceId))
              throw new Error(`OTA device ${deviceId} already has a worker`);
            const { platform, target, profile, request } = lease;
            const { env } = request;
            const ready = Promise.withResolvers<OtaContext>();
            const finished = Promise.withResolvers<void>();
            const args = [
              "--platform",
              platform,
              "--device",
              deviceId,
              "--target",
              target.name,
              "--profile",
              profile,
            ];
            const workSignal = AbortSignal.any([signal, request.signal]);
            const execute = async (
              preparedArgs: readonly string[],
              preparedEnv: NodeJS.ProcessEnv = env,
            ) =>
              withOtaController(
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
                async (context) => {
                  ready.resolve(context);
                  await finished.promise;
                },
              );
            const done = env.HOT_UPDATER_E2E_PROFILE
              ? target.runtime === "nitro-ui"
                ? runNitroProviderScenarios(args, env, execute)
                : execute(args, env)
              : withLocalEnvironment({
                  argv: args,
                  root: REPOSITORY_ROOT,
                  platform,
                  env,
                  prepared: { deviceId, signal: workSignal },
                  execute: async (localArgs, localEnv) => {
                    return target.runtime === "nitro-ui"
                      ? runNitroProviderScenarios(localArgs, localEnv, execute)
                      : execute(localArgs, localEnv);
                  },
                });
            active.set(deviceId, { release: finished.resolve, done });
            void done.catch(ready.reject);
            return ready.promise;
          },
          release,
        };
      } finally {
        await drain();
      }
    },
  });

  function deviceProvider(combination: Combination): DeviceProvider {
    return {
      name: process.env.HOT_UPDATER_E2E_SIMLOCK_SESSION
        ? "Simlock"
        : "local Hot Updater devices",
      async acquire(request: DeviceRequest) {
        const { platform, profile, target } = combination;
        const { env, signal } = request;
        if (request.slots > 1)
          throw new Error(
            "OTA targets require one worker per provider and app",
          );
        if (profile !== (env.HOT_UPDATER_E2E_PROFILE ?? "standalone-kysely"))
          throw new Error(
            `Provide the prepared "${profile}" environment for this target`,
          );
        const session = env.HOT_UPDATER_E2E_SIMLOCK_SESSION;
        if (session) {
          const { binding, stop } = await acquireSimlock(request, session);
          try {
            if (platform === "android")
              await assertAndroidPageSize(target, binding.id, env);
            leases.set(binding.id, { ...combination, request, stop });
            return binding;
          } catch (error) {
            await stop();
            throw error;
          }
        }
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

  return { ota, deviceProvider };
}
