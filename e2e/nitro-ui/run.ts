import { execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { localCommand } from "../local/prepare.ts";
import { acquireAndroidReverses } from "../mobile/android-reverse.ts";
import type { MobileContext } from "../mobile/context.ts";
import { publishedBin } from "../shared/published.ts";
import {
  type E2eTarget,
  nativeAppPath,
  REPOSITORY_ROOT,
} from "../shared/targets.ts";
import { buildNitro, prepareNitroExample } from "./build.ts";
import {
  nitroRunChannels,
  prepareNitroProvider,
  readNitroProvider,
  smokeScenario,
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
    stdio: ["ignore", 2, 2],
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
  if (!signal) {
    process.on("SIGINT", interrupt);
    process.on("SIGTERM", interrupt);
  }
  const combinedSignal = signal ?? cancellation.signal;
  let example: Awaited<ReturnType<typeof prepareNitroExample>> | undefined;
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    try {
      await example?.stop();
    } finally {
      if (!signal) {
        process.off("SIGINT", interrupt);
        process.off("SIGTERM", interrupt);
      }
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

export type NitroSmokeHandle = {
  readonly context: MobileContext & { launchArguments: string[] };
  readonly releaseDeviceBindings: () => Promise<void>;
  readonly stop: () => Promise<void>;
};

/** Prepares the Nitro UI cold-launch smoke fixture server, native build, and preview release. */
export async function startNitroSmokeEnvironment(options: {
  target: E2eTarget;
  platform: MobileContext["platform"];
  deviceId: string;
  runId: string;
  env: NodeJS.ProcessEnv;
  signal: AbortSignal;
}): Promise<NitroSmokeHandle> {
  const { target, platform, deviceId, runId, env, signal } = options;
  const prepared = Boolean(env.HOT_UPDATER_E2E_PROFILE);
  const headSha = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: REPOSITORY_ROOT,
    encoding: "utf8",
  }).trim();
  const resultsDir = path.join(
    REPOSITORY_ROOT,
    "e2e/results/mobile",
    runId,
    randomUUID(),
  );
  await fs.mkdir(resultsDir, { recursive: true });

  const appPath = nativeAppPath(
    target,
    platform,
    REPOSITORY_ROOT,
    prepared
      ? env
      : {
          HOT_UPDATER_E2E_IOS_DERIVED_DATA_PATH:
            env.HOT_UPDATER_E2E_IOS_DERIVED_DATA_PATH,
        },
  );

  const stops: (() => Promise<void>)[] = [];
  let reverseRelease: (() => Promise<void>) | undefined;
  let bindingsReleased = false;
  const releaseDeviceBindings = async () => {
    if (bindingsReleased) return;
    bindingsReleased = true;
    await reverseRelease?.();
  };

  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    const failures: unknown[] = [];
    try {
      await releaseDeviceBindings();
    } catch (error) {
      failures.push(error);
    }
    for (let i = stops.length - 1; i >= 0; i--) {
      try {
        await stops[i]!();
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1)
      throw new AggregateError(failures, "Nitro UI smoke cleanup failed");
  };

  try {
    if (!prepared) {
      await buildNitro(
        { target, platform, deviceId, dryRun: false },
        REPOSITORY_ROOT,
        env,
        signal,
      );
    }
    await fs.access(appPath);
    const provider = prepared ? await readNitroProvider(env) : undefined;
    const example = await prepareNitroExample(
      REPOSITORY_ROOT,
      provider?.env ?? env,
      signal,
    );
    stops.push(example.stop);
    const app = example.app;

    const deployEnv: NodeJS.ProcessEnv = provider
      ? await prepareNitroProvider(app, provider, signal)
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
      stops.push(server.stop);
      deployEnv.NITRO_QA_PORT = server.port;
    }
    const baseUrl = provider?.baseUrl ?? `http://127.0.0.1:${server!.port}`;
    const { channel, preview } = provider
      ? nitroRunChannels()
      : { channel: "nitro-qa", preview: "nitro-qa-preview" };
    if (provider) {
      stops.push(async () => {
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
          throw new Error("Provider did not delete the owned preview channel");
      });
    }
    if (server) {
      await localCommand(
        process.execPath,
        [
          publishedBin("hot-updater", "hot-updater", app),
          "native-build",
          "import",
          appPath,
          "--channel",
          preview,
        ],
        { cwd: app, env: deployEnv, signal },
      );
      await fs.writeFile(
        path.join(app, "src/test/builtin_reuse.png"),
        Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGN4ZJAKAANvAXjGVbyPAAAAAElFTkSuQmCC",
          "base64",
        ),
      );
    }
    const releaseId = await deploy(app, platform, preview, deployEnv, signal);
    const baseContext: MobileContext = {
      platform,
      deviceId,
      headSha,
      runId,
      resultsDir,
      target: target.name,
      track: "greenfield",
      profile: env.HOT_UPDATER_E2E_PROFILE ?? "local-fixture",
      session: runId,
      appId: "com.example.nitrohotupdateqa",
      appPath,
      scenarioNames: [smokeScenario],
      controlBaseUrl: baseUrl,
      nitroSmoke: { releaseId },
      testTimeoutMs: 180_000,
      cleanupTimeoutMs: 120_000,
    };
    reverseRelease = await acquireAndroidReverses(
      baseContext,
      {
        ...deployEnv,
        HOT_UPDATER_E2E_APP_BASE_URL: baseUrl,
        HOT_UPDATER_E2E_ANDROID_REVERSE_HOST_PORT:
          server?.port ?? deployEnv.HOT_UPDATER_E2E_ANDROID_REVERSE_HOST_PORT,
      },
      undefined,
      false,
    );

    const launchPairs: [string, string | undefined][] = [
      [
        "NITRO_QA_CLIENT_KEY",
        provider
          ? provider.env.HOT_UPDATER_API_KEY
          : deployEnv.NITRO_QA_CLIENT_KEY,
      ],
      ["NITRO_QA_BASE_URL", baseUrl],
      ["NITRO_QA_DEFAULT_CHANNEL", channel],
      ["NITRO_QA_PUBLIC_KEY", provider?.publicKey],
    ];
    const launchArguments = launchPairs.flatMap(([key, value]) => {
      if (!value) return [];
      return platform === "ios" ? [`-${key}`, value] : ["--es", key, value];
    });

    return {
      context: { ...baseContext, launchArguments },
      releaseDeviceBindings,
      stop,
    };
  } catch (error) {
    await stop().catch(() => {});
    throw error;
  }
}
