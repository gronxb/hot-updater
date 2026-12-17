import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseEnv, promisify } from "node:util";

import { defineService } from "e2e";

const exec = promisify(execFile);

function parseProfileService(value: unknown) {
  if (
    !value ||
    typeof value !== "object" ||
    !("cwd" in value) ||
    typeof value.cwd !== "string" ||
    !("command" in value) ||
    typeof value.command !== "string" ||
    ("cleanupCommand" in value && typeof value.cleanupCommand !== "string") ||
    ("envPath" in value && typeof value.envPath !== "string") ||
    ("readyUrl" in value && typeof value.readyUrl !== "string")
  )
    throw new Error("Invalid prepared profile service descriptor");

  return {
    cwd: value.cwd,
    command: value.command,
    cleanupCommand:
      "cleanupCommand" in value && typeof value.cleanupCommand === "string"
        ? value.cleanupCommand
        : undefined,
    envPath:
      "envPath" in value && typeof value.envPath === "string"
        ? value.envPath
        : undefined,
    readyUrl:
      "readyUrl" in value && typeof value.readyUrl === "string"
        ? value.readyUrl
        : undefined,
  };
}

function killGroup(pid: number | undefined, sig: NodeJS.Signals) {
  if (!pid) return;
  try {
    process.kill(-pid, sig);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

export const profileServiceCleanupReceipt = "profile-service-cleanup";

export function defaultProfileShell(
  platform: NodeJS.Platform = process.platform,
): string {
  return platform === "darwin" ? "/bin/zsh" : "/bin/bash";
}

export function profileService(
  descriptorPath: string,
  resultsDir?: string,
  runId?: string,
  shell = defaultProfileShell(),
) {
  return defineService({
    startupTimeout: 180_000,
    shutdownTimeout: 45_000,
    async *start({ signal }) {
      const { cwd, command, cleanupCommand, envPath, readyUrl } =
        parseProfileService(
          JSON.parse(await fs.readFile(descriptorPath, "utf8")),
        );
      const cleanup = async (cleanupSignal?: AbortSignal) => {
        if (!cleanupCommand) return;
        try {
          await exec(shell, ["-lc", cleanupCommand], {
            cwd,
            timeout: 30_000,
            signal: cleanupSignal,
          });
        } catch (error) {
          const detail =
            error instanceof Error && "stderr" in error && error.stderr
              ? `: ${String(error.stderr).trim()}`
              : error instanceof Error
                ? `: ${error.message}`
                : "";
          throw new Error(`Profile service cleanup command failed${detail}`);
        }
      };

      let serviceEnvRaw: Buffer | undefined;
      if (envPath) {
        serviceEnvRaw = await fs.readFile(envPath);
      }

      if (cleanupCommand) {
        try {
          await cleanup(signal);
        } catch {
          console.warn("Profile cleanup before startup failed");
        } finally {
          if (serviceEnvRaw && envPath) {
            await fs.writeFile(envPath, serviceEnvRaw, { mode: 0o600 });
          }
        }
      }
      signal.throwIfAborted();

      const parsedServiceEnv = serviceEnvRaw
        ? parseEnv(serviceEnvRaw.toString("utf8"))
        : {};
      const childEnv: NodeJS.ProcessEnv = {
        ...process.env,
        ...parsedServiceEnv,
      };

      // Detached so SIGTERM/SIGKILL cleanly reaches grandchildren, and stdout
      // routed to stderr (fd 2) so `e2e mcp` JSON-RPC framing is never broken.
      const child = spawn(shell, ["-lc", command], {
        cwd,
        env: childEnv,
        detached: true,
        stdio: ["ignore", 2, 2],
      });
      const exited = new Promise<unknown>((resolve) => {
        child.once("error", resolve);
        child.once("exit", (code, exitSignal) => resolve(code ?? exitSignal));
      });
      const unexpectedExit = exited.then((reason) => {
        throw new Error(`Profile service exited early (${String(reason)})`);
      });
      void unexpectedExit.catch(() => {});
      const stopping = new AbortController();
      const readinessSignal = AbortSignal.any([signal, stopping.signal]);
      const ready = async () => {
        if (!readyUrl) {
          await sleep(2000, undefined, { signal: readinessSignal });
          return;
        }
        while (!readinessSignal.aborted) {
          try {
            const response = await fetch(readyUrl, {
              signal: AbortSignal.any([
                readinessSignal,
                AbortSignal.timeout(1500),
              ]),
            });
            await response.body?.cancel();
            if (
              response.status >= 200 &&
              response.status < 500 &&
              response.status !== 404
            )
              return;
          } catch {
            readinessSignal.throwIfAborted();
          }
          await sleep(1000, undefined, { signal: readinessSignal });
        }
        readinessSignal.throwIfAborted();
      };
      let started = false;
      try {
        await Promise.race([ready(), unexpectedExit]);
        started = true;
        yield { readyUrl };
      } finally {
        stopping.abort();
        const earlyExit = child.exitCode !== null || child.signalCode !== null;
        killGroup(child.pid, "SIGTERM");
        const stopped = await Promise.race([
          exited.then(() => true),
          sleep(5000, undefined, { ref: false }).then(() => false),
        ]);
        if (!stopped) {
          killGroup(child.pid, "SIGKILL");
          await Promise.race([exited, sleep(2000, undefined, { ref: false })]);
        }
        await cleanup(signal.aborted ? undefined : signal);
        if (started && stopped && !earlyExit && resultsDir && runId) {
          await fs.writeFile(
            path.join(resultsDir, profileServiceCleanupReceipt),
            JSON.stringify(runId),
          );
        }
      }
    },
  });
}
