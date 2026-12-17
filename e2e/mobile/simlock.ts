import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import type { DeviceLease, DeviceRequest } from "@e2e-dev/mobile";

const exec = promisify(execFile);

export function requireLocalLease(
  status: { leases: { id: string }[] },
  id: string,
) {
  if (!id || !status.leases.some((lease) => lease.id === id))
    throw Error(
      "The Simlock lease is on a different worker. OTA recovery requires simctl or adb and the controller on the device host.",
    );
}

// The SDK appends its worker slot to the session configured on mobile().
// Connect that exact session before the SDK's first boot request.
export async function acquireSimlock(
  request: Pick<DeviceRequest, "env" | "platform" | "signal" | "slot">,
  prefix: string,
) {
  const { platform, env, signal } = request;
  const session = prefix + "-" + request.slot;
  const configPath = path.join(homedir(), ".simlock", "agent-device-farm.json");
  const command = async (args: string[], cancel?: AbortSignal) => {
    try {
      const result = await exec(
        "agent-device",
        [...args, "--session", session, "--json"],
        { env, signal: cancel, timeout: args[0] === "open" ? 360000 : 30000 },
      );
      return result.stdout;
    } catch (error) {
      cancel?.throwIfAborted();
      const failure = error as NodeJS.ErrnoException & { killed?: boolean };
      const reason = failure.killed ? "timed out" : `failed (${failure.code})`;
      throw new Error(`Simlock ${args[0]} ${reason} for ${session}`);
    }
  };
  const localLeases = async (
    cancel?: AbortSignal,
  ): Promise<{ leases: { id: string }[] }> => {
    const status = await exec("simlock", ["status", "--json"], {
      env,
      signal: cancel,
      timeout: 15000,
    });
    return JSON.parse(status.stdout);
  };
  let ownedLease: string | undefined;
  const stop = async () => {
    try {
      await command(["close"]);
    } catch (error) {
      // The SDK closes its session before releasing the provider. Only
      // accept an already closed session after checking the same worker.
      if (
        !ownedLease ||
        (await localLeases()).leases.some((l) => l.id === ownedLease)
      )
        throw error;
    } finally {
      await command(["disconnect"]);
    }
  };
  const catalog = await exec("simlock", ["catalog", "--json"], {
    env,
    signal,
    timeout: 15000,
  });
  const local = JSON.parse(catalog.stdout).platforms.find(
    (entry: { platform: string }) => entry.platform === platform,
  );
  const runtime =
    env[platform === "ios" ? "E2E_IOS_RUNTIME" : "E2E_ANDROID_RUNTIME"] ??
    local?.defaultRuntime;
  if (!runtime || !local?.runtimes.includes(runtime))
    throw Error("No Simlock runtime on this host for " + platform);
  try {
    await command(["connect", "--remote-config", configPath], signal);
    const opened = JSON.parse(
      await command(["open", "--platform", platform, "--os", runtime], signal),
    );
    const deviceId = opened.data?.id;
    if (typeof deviceId !== "string" || !deviceId)
      throw Error("Simlock returned no device");
    const state = JSON.parse(
      await readFile(
        path.join(
          homedir(),
          ".agent-device",
          "remote-connections",
          session + ".json",
        ),
        "utf8",
      ),
    );
    requireLocalLease(await localLeases(signal), state.leaseId);
    ownedLease = state.leaseId;
    const config = JSON.parse(await readFile(configPath, "utf8"));
    const binding: DeviceLease = {
      id: deviceId,
      daemon: {
        baseUrl: config.daemonBaseUrl,
        authToken: config.daemonAuthToken,
      },
      client: {
        tenant: state.tenant,
        runId: state.runId,
        leaseProvider: config.leaseProvider,
        clientId: state.clientId,
        deviceKey: state.deviceKey,
        sessionIsolation: config.sessionIsolation,
        leaseId: state.leaseId,
        leaseBackend: state.leaseBackend,
      },
    };
    return { binding, stop };
  } catch (error) {
    await stop().catch((cleanup: unknown) => {
      console.warn(
        cleanup instanceof Error ? cleanup.message : "Simlock cleanup failed",
      );
    });
    throw error;
  }
}
