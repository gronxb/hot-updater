import { execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { localCommand } from "../local/prepare.ts";
import { startOwnedAgentDeviceDaemon } from "../mobile/agent-device-daemon.ts";
import { acquireAndroidReverses } from "../mobile/android-reverse.ts";
import type { MobileContext } from "../mobile/context.ts";
import { normalizeMobileResult, writeMobileResult } from "../mobile/result.ts";
import {
  type parseMobileOptions,
  readOptionalJson,
  resolveE2eCli,
  runSdkChild,
} from "../mobile/run.ts";
import { publishedBin } from "../shared/published.ts";
import { nativeAppPath, REPOSITORY_ROOT } from "../shared/targets.ts";
import { buildNitro, withNitroExample } from "./build.ts";

/** Port zero makes the OS allocate an exclusive loopback listener for this device run. */
async function startServer(
  app: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
) {
  const readyFile = path.join(app, "server.port");
  const script = "server.mjs";
  await fs.copyFile(
    path.join(REPOSITORY_ROOT, "e2e/nitro-ui/fixtures", script),
    path.join(app, script),
  );
  const child = spawn("bun", [script], {
    cwd: app,
    env: { ...env, NITRO_QA_PORT: "0", NITRO_QA_READY_FILE: readyFile },
    stdio: "inherit",
  });
  let ended = false;
  const exited = new Promise<void>((resolve) => {
    const done = () => {
      ended = true;
      resolve();
    };
    child.once("error", done);
    child.once("exit", done);
  });
  async function stop() {
    if (!ended) child.kill();
    await exited;
  }
  try {
    const readySignal = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
    for (;;) {
      readySignal.throwIfAborted();
      if (ended)
        throw new Error(
          "Nitro UI fixture server exited before binding its port",
        );
      const port = await fs
        .readFile(readyFile, "utf8")
        .catch((error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return "";
          throw error;
        });
      if (/^\d+$/.test(port) && Number(port) > 0 && Number(port) <= 65535)
        return { port, stop };
      await sleep(100, undefined, { signal: readySignal });
    }
  } catch (error) {
    await stop();
    throw error;
  }
}

async function deploy(
  app: string,
  platform: MobileContext["platform"],
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<string> {
  const file = path.join(app, "src/App.tsx");
  const source = await fs.readFile(file, "utf8");
  const baseline = '"Edit src/App.tsx to get started."';
  if (source.split(baseline).length !== 2)
    throw new Error("Expected one embedded Nitro UI app label");
  await fs.writeFile(
    file,
    source.replace(baseline, '"Installed from Hot Updater OTA."'),
  );
  await localCommand(
    process.execPath,
    [
      publishedBin("hot-updater", "hot-updater", app),
      "deploy",
      "-p",
      platform,
      "-c",
      "nitro-qa-preview",
      "-t",
      "1.0.0",
      "-m",
      "Nitro UI cold-launch QA",
    ],
    { cwd: app, env, signal },
  );
  const response = await fetch(
    `http://127.0.0.1:${env.NITRO_QA_PORT}/admin/releases`,
    {
      headers: { authorization: `Bearer ${env.NITRO_QA_ADMIN_TOKEN}` },
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    },
  );
  if (!response.ok)
    throw new Error(
      `Reading deployed Nitro UI release failed (HTTP ${response.status})`,
    );
  const { data } = (await response.json()) as { data?: { id?: string }[] };
  if (data?.length !== 1 || !data[0]?.id)
    throw new Error("Expected one newly deployed preview release");
  return data[0].id;
}

export async function runNitro(
  options: ReturnType<typeof parseMobileOptions>,
  prepared: boolean,
  env: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  const platform = options.values.platform as MobileContext["platform"];
  const deviceId = options.values.device!;
  const headSha = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: REPOSITORY_ROOT,
    encoding: "utf8",
  }).trim();
  if (options.values["head-sha"] && options.values["head-sha"] !== headSha)
    throw new Error("Requested head SHA differs from the checked-out revision");
  const runId = options.values["run-id"] ?? randomUUID();
  const internal = path.join(
    REPOSITORY_ROOT,
    "e2e/nitro-ui/.e2e",
    randomUUID(),
  );
  const resultsDir = path.resolve(options.values["results-dir"] ?? internal);
  await fs.mkdir(resultsDir, { recursive: true });
  await fs.writeFile(path.join(resultsDir, ".mobile-run"), runId, {
    flag: "wx",
  });
  await fs.mkdir(internal, { recursive: true });
  const context: MobileContext = {
    platform,
    deviceId,
    headSha,
    runId,
    resultsDir,
    target: options.target.name,
    track: "greenfield",
    profile: options.values.profile ?? "nitro-ui",
    session: options.values.session ?? `nitro-ui-${randomUUID()}`,
    appId: "com.example.nitrohotupdateqa",
    appPath: nativeAppPath(
      options.target,
      platform,
      REPOSITORY_ROOT,
      prepared
        ? env
        : {
            HOT_UPDATER_E2E_IOS_DERIVED_DATA_PATH:
              env.HOT_UPDATER_E2E_IOS_DERIVED_DATA_PATH,
          },
    ),
    scenarioNames: options.scenarios,
    controlBaseUrl: "",
    testTimeoutMs: 180_000,
    cleanupTimeoutMs: 120_000,
  };
  const cancellation = new AbortController();
  const interrupt = () =>
    cancellation.abort(new Error("Nitro UI E2E cancelled"));
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  let releaseId: string | undefined;
  let code: number | null = null;
  let cleanupStatus: "passed" | "failed" = "passed";
  const errors: string[] = [];
  const sdkOutput = path.join(internal, "runner");
  try {
    const signal = cancellation.signal;
    if (!prepared)
      await buildNitro(
        { target: options.target, platform, deviceId, dryRun: false },
        REPOSITORY_ROOT,
        env,
        signal,
      );
    await fs.access(context.appPath);
    await withNitroExample(REPOSITORY_ROOT, env, signal, async (app) => {
      const serverEnv = {
        ...env,
        HOT_UPDATER_HOME: path.join(app, "cli-home"),
        NITRO_QA_CLIENT_KEY: randomBytes(32).toString("base64url"),
        NITRO_QA_ADMIN_TOKEN: randomBytes(32).toString("hex"),
      };
      const server = await startServer(app, serverEnv, signal);
      const teardown: (() => Promise<void>)[] = [server.stop];
      try {
        const baseUrl = `http://127.0.0.1:${server.port}`;
        const deployEnv = { ...serverEnv, NITRO_QA_PORT: server.port };
        releaseId = await deploy(app, platform, deployEnv, signal);
        // Both client and downloaded file URLs use the same listener.
        teardown.push(
          await acquireAndroidReverses(context, {
            ...env,
            AWS_S3_ENDPOINT: undefined,
            HOT_UPDATER_E2E_APP_BASE_URL: baseUrl,
            HOT_UPDATER_E2E_ANDROID_REVERSE_HOST_PORT: server.port,
            HOT_UPDATER_E2E_ANDROID_CONTROL_DEVICE_PORT: server.port,
            PORT: server.port,
          }),
        );
        const daemon = await startOwnedAgentDeviceDaemon(env, signal);
        teardown.push(daemon.stop);
        const contextFile = path.join(internal, "context.json");
        await fs.writeFile(
          contextFile,
          JSON.stringify({ ...context, controlBaseUrl: baseUrl }),
        );
        code = await runSdkChild(
          process.execPath,
          [
            resolveE2eCli(),
            "run",
            "--config",
            "e2e/nitro-ui/e2e.config.ts",
            "--output",
            sdkOutput,
          ],
          {
            ...daemon.env,
            HOT_UPDATER_E2E_MOBILE_CONTEXT: contextFile,
            NITRO_QA_CLIENT_KEY: serverEnv.NITRO_QA_CLIENT_KEY,
            NITRO_QA_PORT: server.port,
            NITRO_RELEASE_ID: releaseId,
          },
          signal,
        );
      } finally {
        for (const stop of teardown.reverse()) {
          try {
            await stop();
          } catch (error) {
            errors.push(String(error));
            cleanupStatus = "failed";
          }
        }
      }
    });
  } catch (error) {
    errors.push(String(error));
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
  }
  const report = await readOptionalJson(path.join(sdkOutput, "report.json"));
  if (report)
    await fs.writeFile(
      path.join(resultsDir, "runner-report.json"),
      JSON.stringify(report),
    );
  const result = normalizeMobileResult(context, {
    report,
    receipt: await readOptionalJson(path.join(resultsDir, "sdk-report.json")),
    evidence: await readOptionalJson(
      path.join(resultsDir, "scenario-evidence.json"),
    ),
    cleanupEvidence: await readOptionalJson(
      path.join(resultsDir, "cleanup-evidence.json"),
    ),
    nitroReleaseId: releaseId,
    exitCode: code,
    cancelled: cancellation.signal.aborted,
    cleanupStatus,
    errors,
  });
  await writeMobileResult(context, result);
  console.log(
    `Nitro UI result: ${path.join(resultsDir, "hot-updater-result.json")}`,
  );
  if (result.errors.length) console.error(result.errors.join("\n"));
  return result.status === "passed" ? 0 : cancellation.signal.aborted ? 130 : 1;
}
