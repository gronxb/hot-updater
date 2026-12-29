import { createAgentDeviceClient, type AgentDeviceDevice } from "agent-device";

import { startOwnedAgentDeviceDaemon } from "../mobile/agent-device-daemon.ts";
import { executeAdb } from "../mobile/android-reverse.ts";
import type { LocalPlatform } from "./profile.ts";

type LocalDevice = Pick<
  AgentDeviceDevice,
  "id" | "name" | "booted" | "claimedBy" | "kind" | "target"
> & { avd?: string };

async function withDeviceClient<T>(
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
  use: (client: ReturnType<typeof createAgentDeviceClient>) => Promise<T>,
): Promise<T> {
  const daemon = await startOwnedAgentDeviceDaemon(env, signal);
  try {
    return await use(createLocalDeviceClient(daemon));
  } finally {
    await daemon.stop();
  }
}

export function createLocalDeviceClient(
  daemon: Awaited<ReturnType<typeof startOwnedAgentDeviceDaemon>>,
) {
  return createAgentDeviceClient(
    {
      daemonBaseUrl: daemon.baseUrl,
      daemonAuthToken: daemon.env.AGENT_DEVICE_DAEMON_AUTH_TOKEN,
      daemonTransport: "http",
    },
    { host: { env: daemon.env, cwd: process.cwd() } },
  );
}

async function readDevices(
  client: ReturnType<typeof createAgentDeviceClient>,
  platform: LocalPlatform,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<LocalDevice[]> {
  const devices = await client.devices.list({ platform, signal });
  if (platform === "ios") return devices;
  return Promise.all(
    devices.map(async (device) => {
      if (!device.booted || device.kind !== "emulator") return device;
      // agent-device lists a stopped emulator by AVD name and a running one
      // by display name. Keep the AVD name usable across both states.
      const output = await executeAdb(
        ["-s", device.id, "emu", "avd", "name"],
        env,
      ).catch(() => "");
      return { ...device, avd: output.split(/\r?\n/, 1)[0] || undefined };
    }),
  );
}

export async function listLocalDevices(env: NodeJS.ProcessEnv) {
  const signal = AbortSignal.timeout(30_000);
  await withDeviceClient(env, signal, async (client) => {
    for (const platform of ["ios", "android"] as const) {
      const devices = await readDevices(client, platform, env, signal);
      console.log(platform);
      for (const device of devices) {
        const state = device.claimedBy
          ? `held by ${device.claimedBy.session}`
          : device.booted
            ? "booted"
            : "stopped";
        console.log(
          `  ${device.id}\t${device.avd ?? device.name}\t${device.kind}\t${state}`,
        );
      }
      if (devices.length === 0) console.log("  No devices found");
    }
  });
}

export function selectLocalDevice(
  platform: LocalPlatform,
  devices: readonly LocalDevice[],
  requested?: string,
): LocalDevice {
  const eligible = devices.filter(
    (device) =>
      device.target === "mobile" &&
      device.kind === (platform === "ios" ? "simulator" : "emulator"),
  );
  const free = eligible.filter((device) => !device.claimedBy);
  const booted = free.filter((device) => device.booted);
  const named = eligible.filter(
    (device) => device.name === requested || device.avd === requested,
  );
  const byId = eligible.find((device) => device.id === requested);
  const candidates = booted.length > 0 ? booted : free;
  const matches = requested ? (byId ? [byId] : named) : candidates;
  if (matches.length === 1 && matches[0] && !matches[0].claimedBy)
    return matches[0];
  throw new Error(
    `Select one available ${platform} device with --device. Run pnpm -w e2e -- --devices to see IDs and device status.`,
  );
}

export async function bootLocalDevice(
  platform: LocalPlatform,
  requested: string | undefined,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<string> {
  return withDeviceClient(
    env,
    signal,
    async (client) =>
      (await prepareDevice(client, platform, requested, env, signal)).id,
  );
}

export async function prepareDevice(
  client: ReturnType<typeof createAgentDeviceClient>,
  platform: LocalPlatform,
  requested: string | undefined,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
  excluded: ReadonlySet<string> = new Set(),
) {
  const inventory = await readDevices(
    client,
    platform,
    env,
    AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
  );
  const device = selectLocalDevice(
    platform,
    inventory.filter((entry) => !excluded.has(entry.id)),
    requested,
  );
  return client.devices.boot({
    platform,
    ...(platform === "ios"
      ? { udid: device.id }
      : device.booted
        ? { serial: device.id }
        : { device: device.name }),
    timeoutMs: 120_000,
    signal,
  });
}
