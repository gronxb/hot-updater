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
  type runMobile,
  readOptionalJson,
  checkMobileReadiness,
  resolveE2eCli,
  runSdkChild,
} from "../mobile/run.ts";
import { publishedBin } from "../shared/published.ts";
import { nativeAppPath, REPOSITORY_ROOT } from "../shared/targets.ts";
import { buildNitro, prepareNitroExample, withNitroExample } from "./build.ts";
import {
  prepareNitroProvider,
  nitroRunChannels,
  readNitroProvider,
} from "./provider.ts";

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
  channel: string,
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
      channel,
      "-t",
      "1.0.x",
      "-m",
      "Nitro UI cold-launch QA",
    ],
    { cwd: app, env, signal },
  );
  // Query the same profile's database adapter. Some providers expose their
  // admin API only through that adapter; the client API is what devices use.
  const output = await localCommand(
    process.execPath,
    [
      publishedBin("hot-updater", "hot-updater", app),
      "bundle",
      "list",
      "-c",
      channel,
      "-p",
      platform,
      "--limit",
      "2",
      "--json",
    ],
    { cwd: app, env, signal, capture: true },
  );
  const rows = JSON.parse(output.trim()) as { id: string }[];
  if (rows.length !== 1 || !rows[0]?.id)
    throw new Error("Expected one release in the run's preview channel");
  return rows[0].id;
}

/** Prepares a disposable Nitro UI app copy with provider credentials for shared OTA scenarios. */
export async function startNitroProviderScenarios(
  env: NodeJS.ProcessEnv,
  signal?: AbortSignal,
): Promise<{ env: NodeJS.ProcessEnv; stop: () => Promise<void> }> {
  const provider = await readNitroProvider(env);
  const cancellation = new AbortController();
  const interrupt = () =>
    cancellation.abort(new Error("Nitro UI provider preparation cancelled"));
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  const combinedSignal = signal
    ? AbortSignal.any([cancellation.signal, signal])
    : cancellation.signal;
  let example: Awaited<ReturnType<typeof prepareNitroExample>> | undefined;
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    try {
      await example?.stop();
    } finally {
      process.off("SIGINT", interrupt);
      process.off("SIGTERM", interrupt);
    }
  };
  try {
    example = await prepareNitroExample(
      REPOSITORY_ROOT,
      provider.env,
      combinedSignal,
    );
    const childEnv = await prepareNitroProvider(
      example.app,
      provider,
      combinedSignal,
    );
    combinedSignal.throwIfAborted();
    return {
      env: {
        ...childEnv,
        HOT_UPDATER_E2E_APP_ID: "com.example.nitrohotupdateqa",
        HOT_UPDATER_E2E_CHANNEL_NAMESPACE:
          childEnv.HOT_UPDATER_E2E_CHANNEL_NAMESPACE ||
          nitroRunChannels().channel,
        NITRO_QA_CLIENT_KEY: provider.env.HOT_UPDATER_API_KEY,
        NITRO_QA_PUBLIC_KEY: provider.publicKey,
      },
      stop,
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

/** The bot owns the provider lifecycle. Each scenario shard gets a writable app copy. */
export async function runNitroProviderScenarios(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  mobile: typeof runMobile,
): Promise<number> {
  const prepared = await startNitroProviderScenarios(env);
  try {
    return await mobile(argv, prepared.env);
  } finally {
    await prepared.stop();
  }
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
    profile: options.values.profile ?? "local-fixture",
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
    const provider = options.values.profile
      ? await readNitroProvider(env)
      : undefined;
    await withNitroExample(
      REPOSITORY_ROOT,
      provider?.env ?? env,
      signal,
      async (app) => {
        const teardown: (() => Promise<void>)[] = [];
        try {
          const deployEnv: NodeJS.ProcessEnv = provider
            ? await prepareNitroProvider(app, provider, cancellation.signal)
            : {
                ...env,
                HOT_UPDATER_HOME: path.join(app, "cli-home"),
                NITRO_QA_CLIENT_KEY: randomBytes(32).toString("base64url"),
                NITRO_QA_ADMIN_TOKEN: randomBytes(32).toString("hex"),
              };
          const server = provider
            ? undefined
            : await startServer(app, deployEnv, signal);
          if (server) {
            teardown.push(server.stop);
            deployEnv.NITRO_QA_PORT = server.port;
          }
          const baseUrl =
            provider?.baseUrl ?? `http://127.0.0.1:${server!.port}`;
          const { channel, preview } = provider
            ? nitroRunChannels()
            : { channel: "nitro-qa", preview: "nitro-qa-preview" };
          if (provider) {
            // Registered before deploy so errors after a partial write are also cleaned.
            teardown.push(async () => {
              const output = await localCommand(
                process.execPath,
                [
                  publishedBin("hot-updater", "hot-updater", app),
                  "channel",
                  "delete",
                  preview,
                  "--yes",
                  "--json",
                ],
                {
                  cwd: app,
                  env: deployEnv,
                  capture: true,
                  signal: AbortSignal.timeout(90_000),
                },
              );
              const result = JSON.parse(output) as {
                deleted?: boolean;
                reason?: string;
              };
              if (!result.deleted && result.reason !== "not_found")
                throw new Error(
                  "Provider did not delete the owned preview channel",
                );
            });
          }
          if (server) {
            // The disposable store needs this binary as its first patch base.
            await localCommand(
              process.execPath,
              [
                publishedBin("hot-updater", "hot-updater", app),
                "native-build",
                "import",
                context.appPath,
                "--channel",
                preview,
              ],
              { cwd: app, env: deployEnv, signal },
            );
            // Change an image the binary packages: the update downloads it whole.
            await fs.writeFile(
              path.join(app, "src/test/builtin_reuse.png"),
              Buffer.from(
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGN4ZJAKAANvAXjGVbyPAAAAAElFTkSuQmCC",
                "base64",
              ),
            );
          }
          releaseId = await deploy(app, platform, preview, deployEnv, signal);
          teardown.push(
            await acquireAndroidReverses(
              context,
              {
                ...deployEnv,
                HOT_UPDATER_E2E_APP_BASE_URL: baseUrl,
                HOT_UPDATER_E2E_ANDROID_REVERSE_HOST_PORT:
                  server?.port ??
                  deployEnv.HOT_UPDATER_E2E_ANDROID_REVERSE_HOST_PORT,
              },
              undefined,
              false,
            ),
          );
          const daemon = await startOwnedAgentDeviceDaemon(env, signal);
          teardown.push(daemon.stop);
          const contextFile = path.join(internal, "context.json");
          await fs.writeFile(
            contextFile,
            JSON.stringify({ ...context, controlBaseUrl: baseUrl }),
          );
          const config = "e2e/nitro-ui/e2e.config.ts";
          const sdkEnv = {
            ...daemon.env,
            HOT_UPDATER_E2E_MOBILE_CONTEXT: contextFile,
            NITRO_QA_BASE_URL: baseUrl,
            NITRO_QA_DEFAULT_CHANNEL: channel,
            NITRO_QA_PUBLIC_KEY: provider?.publicKey,
            NITRO_QA_CLIENT_KEY: provider
              ? provider.env.HOT_UPDATER_API_KEY
              : deployEnv.NITRO_QA_CLIENT_KEY,
            NITRO_RELEASE_ID: releaseId,
          };
          await checkMobileReadiness(config, sdkEnv, signal);
          code = await runSdkChild(
            process.execPath,
            [resolveE2eCli(), "run", "--config", config, "--output", sdkOutput],
            sdkEnv,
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
      },
    );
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
