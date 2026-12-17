import { execFile, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const pinnedVersion = "0.21.44";
const startupTimeoutMs = 60_000;
// The pinned CLI grants its daemon 75s for graceful teardown before escalation.
// Preserve that window in addition to our existing launch/validation overhead.
const shutdownTimeoutMs = 75_000 + 15_000;
const require = createRequire(import.meta.url);

type Registration = {
  pid: number;
  processStartTime: string;
  httpPort: number;
  token: string;
  version: string;
  transport: "http";
  stateDir: string;
};

export function validateDaemonRegistration(
  value: unknown,
  owner: { pid: number; stateDir: string; processStartTime: string },
): Registration {
  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      // Native JSON parse errors can quote the input, which contains a token.
      throw new Error("Owned daemon registration contains invalid JSON");
    }
  }
  const data = parsed as Partial<Registration> | null;
  if (
    !data ||
    data.pid !== owner.pid ||
    data.stateDir !== owner.stateDir ||
    data.processStartTime !== owner.processStartTime ||
    !owner.processStartTime ||
    data.version !== pinnedVersion ||
    data.transport !== "http" ||
    !Number.isInteger(data.httpPort) ||
    data.httpPort! < 1 ||
    data.httpPort! > 65535 ||
    typeof data.token !== "string" ||
    !/^[a-f0-9]{48}$/.test(data.token)
  ) {
    throw new Error(
      "Owned agent-device daemon registration did not match its process and pinned version",
    );
  }
  return data as Registration;
}

export function validateDaemonShutdown(value: unknown): void {
  const response = value as {
    success?: boolean;
    data?: Record<string, unknown>;
  } | null;
  const data = response?.data;
  const releases = data?.providerReleases as
    | { status?: string; pending?: unknown[] }
    | undefined;
  if (
    response?.success !== true ||
    data?.stopped !== true ||
    data.mode !== "graceful" ||
    data.cleanupConfidence !== "known" ||
    data.clean !== true ||
    releases?.status !== "completed" ||
    !Array.isArray(releases.pending) ||
    releases.pending.length !== 0 ||
    !Array.isArray(data.claimsOrphaned) ||
    data.claimsOrphaned.length !== 0 ||
    !Array.isArray(data.claimsUnattributable) ||
    data.claimsUnattributable.length !== 0
  ) {
    throw new Error(
      "Owned agent-device daemon shutdown did not prove complete cleanup",
    );
  }
}

export function privateDaemonEnvironment(
  env: NodeJS.ProcessEnv,
  stateDir: string,
): NodeJS.ProcessEnv {
  return {
    ...Object.fromEntries(
      Object.entries(env).filter(([key]) => !key.startsWith("AGENT_DEVICE_")),
    ),
    AGENT_DEVICE_STATE_DIR: stateDir,
    AGENT_DEVICE_DAEMON_SERVER_MODE: "http",
    AGENT_DEVICE_DAEMON_IDLE_TIMEOUT_MS: "0",
    AGENT_DEVICE_IOS_RUNNER_DETACH: "0",
  };
}

export async function resolvePinnedAgentDevice() {
  const sdkRequire = createRequire(require.resolve("@e2e-dev/mobile"));
  let packageFile: string | undefined;
  // The dependency exposes import-only entry points, so resolve its package
  // through the SDK's standard node_modules search path instead of globals.
  for (const directory of sdkRequire.resolve.paths("agent-device") ?? []) {
    if (path.basename(directory) !== "node_modules") continue;
    const candidate = path.join(directory, "agent-device/package.json");
    try {
      await fs.access(candidate);
      packageFile = candidate;
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  if (!packageFile) {
    throw new Error(
      "The mobile SDK's pinned agent-device dependency is missing",
    );
  }
  const info = JSON.parse(await fs.readFile(packageFile, "utf8"));
  if (info.name !== "agent-device" || info.version !== pinnedVersion) {
    throw new Error(`The mobile runner requires agent-device ${pinnedVersion}`);
  }
  const root = path.dirname(await fs.realpath(packageFile));
  // This is the exact launch entry used by the pinned SDK's local client.
  // Upgrades must revalidate this internal entry and the HTTP/shutdown contract.
  const launcher = path.join(root, "dist/src/internal/daemon.js");
  const cli = path.join(root, "bin/agent-device.mjs");
  await Promise.all([fs.access(launcher), fs.access(cli)]);
  return { launcher, cli };
}

async function guardLegacyXCTestState(env: NodeJS.ProcessEnv) {
  if (process.platform !== "darwin") return;
  const sharedPath = path.join(
    env.HOME ?? os.homedir(),
    "Library/Developer/XCTestDevices",
  );
  const inspect = (file: string) =>
    fs.lstat(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
  const [current, backup] = await Promise.all([
    inspect(sharedPath),
    inspect(`${sharedPath}.agent-device-backup`),
  ]);
  if (current?.isSymbolicLink() || backup) {
    throw new Error(
      "Shared legacy XCTestDevices state requires reconciliation before starting a private daemon",
    );
  }
}

function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

async function waitForExit(
  child: ChildProcess,
  timeoutMs: number,
): Promise<boolean> {
  if (hasExited(child)) return true;
  return new Promise((resolve) => {
    const done = (exited: boolean) => {
      clearTimeout(timer);
      child.off("exit", onExit);
      resolve(exited);
    };
    const onExit = () => done(true);
    const timer = setTimeout(() => done(false), timeoutMs);
    child.once("exit", onExit);
  });
}

// Startup failures never expose the daemon to a client. Only its own process
// group can be stopped here; registration data is never used as a kill target.
async function stopOwnedProcess(
  child: ChildProcess,
  timeoutMs = 2000,
): Promise<void> {
  if (hasExited(child) || !child.pid) return;
  child.kill("SIGTERM");
  if (await waitForExit(child, Math.floor(timeoutMs / 2))) return;
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
  if (!(await waitForExit(child, Math.ceil(timeoutMs / 2))))
    throw new Error("Owned agent-device daemon did not exit");
}

const lstartPattern =
  /^[A-Za-z]{3} ([A-Za-z]{3}) +(\d{1,2}) (\d{2}):(\d{2}):(\d{2}) (\d{4})$/;
const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

// The start time in the form the pinned agent-device writes to daemon.json:
// on Linux the boot ID and /proc start ticks, elsewhere `ps` lstart read in
// UTC as epoch milliseconds.
export async function processStartTime(pid: number): Promise<string> {
  if (process.platform === "linux") {
    const [bootId, stat] = await Promise.all([
      fs.readFile("/proc/sys/kernel/random/boot_id", "utf8"),
      fs.readFile(`/proc/${pid}/stat`, "utf8"),
    ]);
    const ticks = stat
      .slice(stat.lastIndexOf(")") + 1)
      .trim()
      .split(/\s+/)[19];
    if (!bootId.trim() || !ticks || !/^\d+$/.test(ticks))
      throw new Error(`Could not read the start time of process ${pid}`);
    return `linux:${bootId.trim()}:${ticks}`;
  }
  const { stdout } = await execFileAsync(
    "ps",
    ["-p", String(pid), "-o", "lstart="],
    {
      encoding: "utf8",
      env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
      timeout: 1000,
    },
  );
  const match = lstartPattern.exec(stdout.trim());
  const month = match ? months.indexOf(match[1]!) : -1;
  if (!match || month < 0)
    throw new Error(`Could not read the start time of process ${pid}`);
  const [day, hours, minutes, seconds, year] = match.slice(2).map(Number);
  return `posix:${Date.UTC(year!, month, day!, hours!, minutes!, seconds!)}`;
}

async function isSafePosixStateRoot(dir: string): Promise<boolean> {
  if (process.platform === "win32") return true;
  const uid = process.getuid?.();
  if (uid === undefined) return true;
  try {
    const resolved = await fs.realpath(dir);
    let current = resolved;
    for (;;) {
      const stat = await fs.lstat(current);
      if (!stat.isDirectory()) return false;
      if (stat.uid !== 0 && stat.uid !== uid) return false;
      const groupOrWorldWritable = (stat.mode & 0o022) !== 0;
      const sticky = (stat.mode & 0o1000) !== 0;
      if (groupOrWorldWritable && !sticky) return false;
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
    return true;
  } catch {
    return false;
  }
}

export async function resolveDaemonStateRoot(
  env: NodeJS.ProcessEnv,
): Promise<string> {
  if (process.platform === "win32") return os.tmpdir();
  const candidates = [env.TMPDIR, os.tmpdir(), "/tmp"].filter(
    (value): value is string => Boolean(value?.trim()),
  );
  for (const candidate of candidates) {
    if (await isSafePosixStateRoot(candidate)) {
      return await fs.realpath(candidate);
    }
  }
  const home = env.HOME?.trim() || os.homedir();
  const fallback = path.join(home, ".hot-updater-agent-device");
  await fs.mkdir(fallback, { recursive: true, mode: 0o700 });
  await fs.chmod(fallback, 0o700);
  return await fs.realpath(fallback);
}

export async function startOwnedAgentDeviceDaemon(
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const installation = await resolvePinnedAgentDevice();
  await guardLegacyXCTestState(env);
  signal.throwIfAborted();
  const stateRoot = await resolveDaemonStateRoot(env);
  const stateDir = await fs.mkdtemp(
    path.join(stateRoot, "hot-updater-agent-device-"),
  );
  await fs.chmod(stateDir, 0o700);
  const daemonEnv = privateDaemonEnvironment(env, stateDir);
  const startupStderrPath = path.join(stateDir, "startup.stderr");
  const stderrHandle = await fs.open(startupStderrPath, "w", 0o600);
  let child: ChildProcess;
  try {
    child = spawn(process.execPath, [installation.launcher], {
      env: daemonEnv,
      detached: true,
      stdio: ["ignore", "ignore", stderrHandle.fd],
    });
  } finally {
    await stderrHandle.close();
  }
  let spawnError: Error | undefined;
  child.on("error", (error) => {
    spawnError = error;
  });
  const registrationPath = path.join(stateDir, "daemon.json");
  let registration: Registration;
  try {
    const deadline = Date.now() + startupTimeoutMs;
    for (;;) {
      signal.throwIfAborted();
      if (spawnError || hasExited(child) || !child.pid) {
        const stderrText = await fs
          .readFile(startupStderrPath, "utf8")
          .then((text) => text.trim())
          .catch(() => "");
        const details = [
          spawnError ? `spawnError=${spawnError.message}` : null,
          child.exitCode !== null ? `exitCode=${child.exitCode}` : null,
          child.signalCode ? `signal=${child.signalCode}` : null,
          stderrText ? `stderr=${stderrText.slice(0, 1000)}` : null,
        ]
          .filter(Boolean)
          .join(", ");
        throw new Error(
          details
            ? `Owned agent-device daemon exited during startup (${details})`
            : "Owned agent-device daemon exited during startup",
        );
      }
      let raw: string | undefined;
      try {
        raw = await fs.readFile(registrationPath, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      if (raw !== undefined) {
        const mode = (await fs.lstat(registrationPath)).mode & 0o777;
        if (mode !== 0o600)
          throw new Error("Owned daemon registration must be private");
        registration = validateDaemonRegistration(raw, {
          pid: child.pid,
          stateDir,
          processStartTime: await processStartTime(child.pid),
        });
        const response = await fetch(
          `http://127.0.0.1:${registration.httpPort}/health`,
          {
            signal: AbortSignal.any([signal, AbortSignal.timeout(1000)]),
          },
        );
        const health = (await response.json()) as Record<string, unknown>;
        if (
          !response.ok ||
          health.service !== "agent-device-daemon" ||
          health.version !== pinnedVersion ||
          health.rpcProtocolVersion !== 3 ||
          typeof health.instanceId !== "string" ||
          !health.instanceId
        ) {
          throw new Error(
            "Owned agent-device daemon health protocol is incompatible",
          );
        }
        signal.throwIfAborted();
        break;
      }
      if (Date.now() >= deadline) {
        const stderrText = await fs
          .readFile(startupStderrPath, "utf8")
          .then((text) => text.trim())
          .catch(() => "");
        throw new Error(
          stderrText
            ? `Owned agent-device daemon startup timed out (stderr=${stderrText.slice(0, 1000)})`
            : "Owned agent-device daemon startup timed out",
        );
      }
      await sleep(50, undefined, { signal });
    }
  } catch (error) {
    await stopOwnedProcess(child);
    await fs.rm(stateDir, { force: true, recursive: true });
    throw error;
  }
  const baseUrl = `http://127.0.0.1:${registration.httpPort}`;
  let stopPromise: Promise<void> | undefined;
  const stop = () =>
    (stopPromise ??= (async () => {
      const deadline = Date.now() + shutdownTimeoutMs;
      let phase = "registration verification";
      try {
        if (hasExited(child))
          throw new Error("Owned daemon exited before cleanup was verified");
        validateDaemonRegistration(
          await fs.readFile(registrationPath, "utf8"),
          {
            pid: child.pid!,
            stateDir,
            processStartTime: await processStartTime(child.pid!),
          },
        );
        // This public local lifecycle command does not use RPC timeout recovery.
        // --clean releases retained runners only for this daemon's PID/start time.
        phase = "graceful stop command";
        const response = await execFileAsync(
          process.execPath,
          [
            installation.cli,
            "daemon",
            "stop",
            "--state-dir",
            stateDir,
            "--clean",
            "--json",
          ],
          {
            env: daemonEnv,
            encoding: "utf8",
            timeout: Math.max(1, deadline - Date.now() - 2000),
            killSignal: "SIGKILL",
          },
        );
        phase = "cleanup receipt verification";
        validateDaemonShutdown(JSON.parse(response.stdout));
        phase = "child exit verification";
        if (!(await waitForExit(child, 1000)))
          throw new Error("Owned daemon remained alive after stop");
        phase = "private state removal";
        await fs.rm(stateDir, { recursive: true, force: true });
      } catch (error) {
        await stopOwnedProcess(child, Math.max(1, deadline - Date.now()));
        // CLI output and registration parse errors can contain its auth token.
        const timedOut =
          phase === "graceful stop command" &&
          typeof error === "object" &&
          error !== null &&
          "killed" in error &&
          error.killed === true;
        throw new Error(
          `Owned agent-device daemon cleanup is uncertain during ${phase}${timedOut ? " (timed out)" : ""}; private state retained at ${stateDir}`,
        );
      }
    })());
  return {
    pid: child.pid!,
    stateDir,
    baseUrl,
    stop,
    // Only the SDK child receives this credential; never persist it as evidence.
    env: {
      ...daemonEnv,
      AGENT_DEVICE_DAEMON_BASE_URL: baseUrl,
      AGENT_DEVICE_DAEMON_AUTH_TOKEN: registration.token,
    },
  };
}
