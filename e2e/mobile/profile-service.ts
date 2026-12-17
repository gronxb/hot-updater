import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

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

export const profileServiceCleanupReceipt = "profile-service-cleanup";

export function defaultProfileShell(
  platform: NodeJS.Platform = process.platform,
): string {
  return platform === "darwin" ? "/bin/zsh" : "/bin/bash";
}

export function profileService(
  descriptorPath: string,
  resultsDir: string,
  runId: string,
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
      const cleanup = async () => {
        if (!cleanupCommand) return;
        try {
          await exec(shell, ["-lc", cleanupCommand], {
            cwd,
            timeout: 30_000,
          });
        } catch {
          throw new Error("Profile service cleanup command failed");
        }
      };
      if (cleanupCommand) {
        const env = envPath ? await fs.readFile(envPath) : undefined;
        try {
          await cleanup();
        } catch {
          console.warn("Profile cleanup before startup failed");
        } finally {
          if (env && envPath) await fs.writeFile(envPath, env, { mode: 0o600 });
        }
      }
      signal.throwIfAborted();

      // The profile lives in the SDK's process group so the launcher can
      // terminate it even if the SDK is killed before running its teardown.
      const child = spawn(shell, ["-lc", command], {
        cwd,
        stdio: "inherit",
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
        child.kill("SIGTERM");
        const timeout = AbortSignal.timeout(5000);
        const stopped = await Promise.race([
          exited.then(() => true),
          sleep(5000, undefined, { signal: timeout, ref: false }).then(
            () => false,
            () => false,
          ),
        ]);
        if (!stopped) child.kill("SIGKILL");
        await cleanup();
        if (started && stopped && !earlyExit)
          await fs.writeFile(
            path.join(resultsDir, profileServiceCleanupReceipt),
            JSON.stringify(runId),
          );
      }
    },
  });
}
