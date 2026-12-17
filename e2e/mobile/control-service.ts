import { lstatSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

import { defineService } from "e2e";

import { startControlServer } from "../shared/scripts/control-server.ts";
import { acquireAndroidReverses } from "./android-reverse.ts";
import type { MobileContext } from "./context.ts";

const cleanupReceipt = "controller-cleanup.json";

export async function startMobileControl(
  context: MobileContext,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
) {
  const server = await startControlServer(context.platform, env, {
    detached: true,
    verifyProcess: true,
    signal,
  });
  let releaseReverse: () => Promise<void>;
  try {
    releaseReverse = await acquireAndroidReverses(context, env);
  } catch (error) {
    await server.stop({ cleanup: false });
    throw error;
  }

  return async () => {
    try {
      const active = path.join(context.resultsDir, ".active-device-attempt");
      const attempt = lstatSync(active, { throwIfNoEntry: false });
      if (attempt) throw new Error("The OTA attempt did not finish cleanup");
      const response = await fetch(`${server.baseUrl}/e2e/cleanup`, {
        method: "POST",
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok)
        throw new Error(`Control cleanup failed: HTTP ${response.status}`);
    } finally {
      try {
        await releaseReverse();
      } finally {
        await server.stop({ cleanup: false });
      }
    }
  };
}

export function controllerCleanupPath(context: MobileContext) {
  return path.join(context.resultsDir, cleanupReceipt);
}

export function otaController(context: MobileContext, env = process.env) {
  return defineService({
    startupTimeout: 120_000,
    shutdownTimeout: 40_000,
    async *start({ signal }) {
      const stop = await startMobileControl(context, env, signal);
      try {
        yield { url: context.controlBaseUrl };
      } finally {
        await stop();
        await fs.writeFile(
          controllerCleanupPath(context),
          JSON.stringify(context.runId),
        );
      }
    },
  });
}
