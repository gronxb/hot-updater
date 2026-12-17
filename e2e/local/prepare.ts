import { spawn, type ChildProcess } from "node:child_process";
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { createNativeBuildPlan } from "../mobile/build.ts";
import { runMobile } from "../mobile/run.ts";
import { publishedBin } from "../shared/published.ts";
import { loadE2eTarget, resolveE2eTargetName } from "../shared/targets.ts";
import { bootLocalDevice } from "./devices.ts";
import { localMutableFiles, preserveFiles } from "./files.ts";
import {
  createLocalProfile,
  localAppConfig,
  localEnvFile,
  siloImage,
  type LocalPlatform,
  type LocalProfile,
} from "./profile.ts";
import { startLocalS3Server } from "./s3-server.ts";

function stopGroup(child: ChildProcess, signal: NodeJS.Signals) {
  if (!child.pid) return;
  try {
    process.kill(-child.pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

export async function localCommand(
  command: string,
  args: readonly string[],
  options: {
    cwd: string;
    env: NodeJS.ProcessEnv;
    signal?: AbortSignal;
    capture?: boolean;
  },
): Promise<string> {
  options.signal?.throwIfAborted();
  const child = spawn(command, args, {
    cwd: options.cwd,
    env: options.env,
    detached: true,
    stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
  });
  let output = "";
  let diagnostic = "";
  child.stdout?.on("data", (chunk) => {
    output += String(chunk);
  });
  child.stderr?.on("data", (chunk) => {
    diagnostic = (diagnostic + String(chunk)).slice(-8_192);
  });
  let killTimer: ReturnType<typeof setTimeout> | undefined;
  const abort = () => {
    stopGroup(child, "SIGTERM");
    killTimer = setTimeout(() => stopGroup(child, "SIGKILL"), 5_000);
  };
  options.signal?.addEventListener("abort", abort, { once: true });
  if (options.signal?.aborted) abort();
  try {
    await new Promise<void>((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code, signal) => {
        if (options.signal?.aborted) reject(options.signal.reason);
        else if (code === 0) resolve();
        else
          reject(
            new Error(
              `${command} failed (${code ?? signal}). ${diagnostic.trim()}`,
            ),
          );
      });
    });
    return output;
  } finally {
    options.signal?.removeEventListener("abort", abort);
    clearTimeout(killTimer);
    if (options.signal?.aborted) stopGroup(child, "SIGKILL");
  }
}

async function reservePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = (server.address() as net.AddressInfo).port;
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return port;
}

async function waitForHttp(
  url: string,
  signal: AbortSignal,
  headers?: Record<string, string>,
) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    try {
      const response = await fetch(url, {
        headers,
        signal: AbortSignal.any([signal, AbortSignal.timeout(2_000)]),
      });
      if (response.ok) return;
    } catch {
      signal.throwIfAborted();
    }
    await sleep(250, undefined, { signal });
  }
  throw new Error(`Local E2E service did not become ready: ${url}`);
}

async function createBucket(profile: LocalProfile, signal: AbortSignal) {
  const appRequire = createRequire(path.join(profile.appDir, "package.json"));
  const awsRequire = createRequire(
    appRequire.resolve("@hot-updater/aws/package.json"),
  );
  // Use the same installed SDK as the real storage adapter; no AWS CLI or
  // cloud account is needed to create this run's local bucket.
  const { S3Client, CreateBucketCommand } = awsRequire("@aws-sdk/client-s3");
  const client = new S3Client({
    endpoint: profile.env.AWS_S3_ENDPOINT,
    region: profile.env.AWS_REGION,
    credentials: {
      accessKeyId: profile.env.AWS_ACCESS_KEY_ID!,
      secretAccessKey: profile.env.AWS_SECRET_ACCESS_KEY!,
    },
    forcePathStyle: true,
  });
  try {
    await client.send(
      new CreateBucketCommand({ Bucket: profile.env.AWS_S3_METADATA_BUCKET }),
      { abortSignal: signal },
    );
  } finally {
    client.destroy();
  }
}

async function startProvider(profile: LocalProfile, signal: AbortSignal) {
  const readiness = new AbortController();
  const log = await fs.open(
    path.join(profile.runDir, "provider.log"),
    "w",
    0o600,
  );
  const server = spawn("pnpm", ["exec", "tsx", "src/index.ts"], {
    cwd: profile.serverDir,
    env: profile.env,
    detached: true,
    stdio: ["ignore", log.fd, log.fd],
  });
  const exited = new Promise<void>((resolve) => {
    server.once("error", () => resolve());
    server.once("exit", () => resolve());
  });
  const stop = async () => {
    stopGroup(server, "SIGTERM");
    const timer = setTimeout(() => stopGroup(server, "SIGKILL"), 5_000);
    try {
      await exited;
    } finally {
      clearTimeout(timer);
      stopGroup(server, "SIGKILL");
      await log.close();
    }
  };
  try {
    await Promise.race([
      waitForHttp(
        `http://127.0.0.1:${profile.providerPort}/hot-updater/admin/version`,
        AbortSignal.any([signal, readiness.signal]),
        {
          Authorization: `Bearer ${profile.env.HOT_UPDATER_ADMIN_TOKEN!}`,
        },
      ),
      exited.then(() => {
        throw new Error(
          `Local provider exited; see ${path.join(profile.runDir, "provider.log")}`,
        );
      }),
    ]);
    return stop;
  } catch (error) {
    await stop();
    throw error;
  } finally {
    readiness.abort();
  }
}

export type LocalEnvironmentHandle = {
  readonly args: string[];
  readonly env: NodeJS.ProcessEnv;
  readonly stop: () => Promise<void>;
};

export async function startLocalEnvironment({
  argv,
  root,
  platform,
  requestedDevice,
  env,
  prepared,
}: {
  argv: readonly string[];
  root: string;
  platform: LocalPlatform;
  requestedDevice?: string;
  env: NodeJS.ProcessEnv;
  /** A worker whose e2e run already booted its device and built the workspace. */
  prepared?: { deviceId: string; signal: AbortSignal };
}): Promise<LocalEnvironmentHandle> {
  const flag = (name: string) => {
    const index = argv.indexOf(name);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  const target = loadE2eTarget(
    resolveE2eTargetName(
      { target: flag("--target"), track: flag("--track") },
      env,
      root,
    ),
    root,
  );
  const nitro = target.runtime === "nitro-ui";
  const cancellation = new AbortController();
  const interrupt = () =>
    cancellation.abort(new Error("Local E2E interrupted"));
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  const signal = prepared
    ? AbortSignal.any([cancellation.signal, prepared.signal])
    : cancellation.signal;
  const command = (
    name: string,
    args: readonly string[],
    cwd = root,
    commandEnv = env,
    capture = false,
  ) => localCommand(name, args, { cwd, env: commandEnv, signal, capture });
  const runRoot = path.join(root, "e2e/results/local");
  let releaseLock: (() => Promise<void>) | undefined;
  let restoreFiles: (() => Promise<void>) | undefined;
  let stopProvider: (() => Promise<void>) | undefined;
  let stopLocalS3: (() => Promise<void>) | undefined;
  let useDockerS3 = env.HOT_UPDATER_E2E_LOCAL_S3 !== "node";
  let profile: LocalProfile | undefined;
  let id: string | undefined;
  let stopped = false;

  const stop = async () => {
    if (stopped) return;
    stopped = true;
    const cleanupErrors: unknown[] = [];
    try {
      if (stopProvider)
        await stopProvider().catch((error: unknown) =>
          cleanupErrors.push(error),
        );
      if (stopLocalS3)
        await stopLocalS3().catch((error: unknown) =>
          cleanupErrors.push(error),
        );
      if (useDockerS3 && profile && id) {
        const cleanup = (args: string[]) =>
          localCommand("docker", args, {
            cwd: root,
            env,
            capture: true,
            signal: AbortSignal.timeout(30_000),
          });
        try {
          const owner = await cleanup([
            "inspect",
            "--format",
            '{{index .Config.Labels "hot-updater-e2e-run"}}',
            profile.containerName,
          ]);
          if (owner.trim() === id)
            await cleanup(["rm", "--force", profile.containerName]);
        } catch (error) {
          // A failure before docker run has no container to clean up.
          if (
            !(error instanceof Error) ||
            !/No such (object|container)/i.test(error.message)
          )
            cleanupErrors.push(error);
        }
      }
      if (restoreFiles)
        await restoreFiles().catch((error: unknown) =>
          cleanupErrors.push(error),
        );
      if (releaseLock && cleanupErrors.length === 0)
        await releaseLock().catch((error: unknown) =>
          cleanupErrors.push(error),
        );
    } finally {
      process.off("SIGINT", interrupt);
      process.off("SIGTERM", interrupt);
    }
    if (cleanupErrors.length) {
      throw new AggregateError(
        cleanupErrors,
        [
          "Local E2E cleanup failed; the checkout lease is retained.",
          ...cleanupErrors.map((error) =>
            error instanceof Error ? error.message : String(error),
          ),
        ].join("\n"),
      );
    }
  };

  try {
    if (useDockerS3) {
      try {
        await command(
          "docker",
          ["info", "--format", "{{.ServerVersion}}"],
          root,
          env,
          true,
        );
      } catch {
        if (env.HOT_UPDATER_E2E_LOCAL_S3 === "docker")
          throw new Error(
            "Docker is required when HOT_UPDATER_E2E_LOCAL_S3=docker",
          );
        useDockerS3 = false;
      }
    }
    if (platform === "ios") {
      await command("xcodebuild", ["-version"], root, env, true);
      if (!nitro) await command("bundle", ["--version"], root, env, true);
    } else await command("java", ["-version"], root, env, true);

    await fs.mkdir(runRoot, { recursive: true });
    const lock = path.join(runRoot, "checkout.lock");
    try {
      await fs.mkdir(lock);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      throw new Error(
        `Another local E2E run owns this checkout (${lock}). Wait for it to finish; inspect a stale lock before removing it.`,
      );
    }
    releaseLock = () => fs.rm(lock, { recursive: true });
    const device =
      prepared?.deviceId ??
      (await bootLocalDevice(platform, requestedDevice, env, signal));

    id = randomUUID().replaceAll("-", "");
    const runDir = path.join(runRoot, id);
    await fs.writeFile(
      path.join(lock, "owner.json"),
      JSON.stringify({ pid: process.pid, device, runDir }),
    );
    await fs.mkdir(runDir, { mode: 0o700 });
    const ports = new Set<number>();
    while (ports.size < 3) ports.add(await reservePort());
    const [providerPort, controlPort, storagePort] = [...ports] as [
      number,
      number,
      number,
    ];
    profile = createLocalProfile({
      root,
      target,
      platform,
      runDir,
      id,
      providerPort,
      controlPort,
      storagePort,
      token: randomBytes(24).toString("hex"),
      storagePassword: randomBytes(24).toString("hex"),
      env,
    });
    console.log(`Local E2E: ${platform} ${device}; results: ${runDir}`);
    if (!prepared && env.HOT_UPDATER_E2E_SKIP_WORKSPACE_BUILD !== "1") {
      await command("pnpm", ["-w", "build"]);
    }
    if (nitro) {
      // The Bun example is built in disposable copies. Only the local profile
      // config, env and signing pair need a directory for those copies to read.
      profile.appDir = path.join(runDir, "provider-app");
      await fs.mkdir(profile.appDir, { mode: 0o700 });
      profile.env.HOT_UPDATER_E2E_ENV_TARGET_PATH = path.join(
        profile.appDir,
        ".env.hotupdater",
      );
      profile.env.HOT_UPDATER_E2E_PROFILE = "standalone-kysely";
    }
    const cli = nitro
      ? path.join(root, "packages/hot-updater/dist/index.mjs")
      : publishedBin("hot-updater", "hot-updater", profile.appDir);
    restoreFiles = await preserveFiles(
      profile.appDir,
      localMutableFiles,
      path.join(runDir, "originals"),
    );
    await fs.rm(path.join(profile.appDir, ".env.hotupdater"), { force: true });
    await fs.writeFile(
      path.join(profile.appDir, ".env.hotupdater"),
      localEnvFile(profile.env),
      { mode: 0o600 },
    );
    await fs.chmod(path.join(profile.appDir, ".env.hotupdater"), 0o600);
    const config = path.join(profile.appDir, "hot-updater.config.ts");
    await fs.writeFile(config, localAppConfig("fingerprint", target));
    const cliCommand = (args: string[], cwd = profile!.appDir) =>
      command(process.execPath, [cli, ...args], cwd, profile!.env);
    // A new signing key pair each run, which the config reads with 1.1's
    // privateKeyPath (localAppConfig) and the app embeds.
    const keyPair = generateKeyPairSync("rsa", {
      modulusLength: 4096,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    await fs.mkdir(path.join(profile.appDir, "keys"), { recursive: true });
    for (const [key, contents, mode] of [
      ["private-key.pem", keyPair.privateKey, 0o600],
      ["public-key.pem", keyPair.publicKey, 0o644],
    ] as const) {
      const file = path.join(profile.appDir, "keys", key);
      await fs.rm(file, { force: true });
      await fs.writeFile(file, contents, { mode });
    }
    if (nitro) {
      await fs.writeFile(config, localAppConfig("appVersion", target));
      const { buildNitro } = await import("../nitro-ui/build.ts");
      await buildNitro(
        { platform, deviceId: device, target, dryRun: false },
        root,
        profile.env,
        signal,
      );
    } else {
      await cliCommand(["keys", "export-public", "--yes"]);
      const builds = createNativeBuildPlan(
        {
          platform,
          target,
          deviceId: device,
          dryRun: false,
        },
        root,
        profile.env,
      );
      const runBuild = (build: (typeof builds)[number]) =>
        command(build.command, build.args, build.cwd, {
          ...profile!.env,
          ...build.env,
        });
      // Pods update native inputs. Fingerprint only after dependencies and the
      // signing key have reached their final state, before compiling the binary.
      for (const build of builds.filter((build) => build.command === "bundle"))
        await runBuild(build);
      await cliCommand(["fingerprint", "create"]);
      await fs.writeFile(config, localAppConfig("appVersion", target));
      for (const build of builds.filter((build) => build.command !== "bundle"))
        await runBuild(build);
    }

    if (useDockerS3) {
      const image = siloImage(
        await fs.readFile(
          path.join(root, "examples-server/hono-dynamodb/docker-compose.yml"),
          "utf8",
        ),
      );
      await command(
        "docker",
        [
          "run",
          "--detach",
          "--name",
          profile.containerName,
          "--label",
          `hot-updater-e2e-run=${id}`,
          "--publish",
          `127.0.0.1:${storagePort}:9000`,
          "--env",
          "MINIO_ROOT_USER",
          "--env",
          "MINIO_ROOT_PASSWORD",
          image,
          "server",
          "/data",
        ],
        root,
        {
          ...profile.env,
          MINIO_ROOT_USER: profile.env.AWS_ACCESS_KEY_ID,
          MINIO_ROOT_PASSWORD: profile.env.AWS_SECRET_ACCESS_KEY,
        },
        true,
      );
      await waitForHttp(
        `http://127.0.0.1:${storagePort}/minio/health/ready`,
        signal,
      );
    } else {
      const s3 = await startLocalS3Server({
        port: storagePort,
        dataDir: path.join(runDir, "s3"),
      });
      stopLocalS3 = s3.stop;
    }
    await createBucket(profile, signal);
    await cliCommand(
      ["db", "migrate", "src/db.ts", "--yes"],
      profile.serverDir,
    );
    stopProvider = await startProvider(profile, signal);
    signal.throwIfAborted();
    const mobileArgs = [...argv];
    const deviceFlag = mobileArgs.indexOf("--device");
    if (deviceFlag < 0) mobileArgs.push("--device", device);
    else mobileArgs[deviceFlag + 1] = device;
    if (!mobileArgs.includes("--profile"))
      mobileArgs.push("--profile", "standalone-kysely");
    if (!mobileArgs.includes("--results-dir"))
      mobileArgs.push("--results-dir", path.join(runDir, "results"));
    return { args: mobileArgs, env: profile.env, stop };
  } catch (error) {
    try {
      await stop();
    } catch (cleanupError) {
      const errors =
        cleanupError instanceof AggregateError
          ? [error, ...cleanupError.errors]
          : [error, cleanupError];
      throw new AggregateError(
        errors,
        [
          "Local E2E cleanup failed; the checkout lease is retained.",
          ...errors.map((entry) =>
            entry instanceof Error ? entry.message : String(entry),
          ),
        ].join("\n"),
      );
    }
    throw error;
  }
}

export async function withLocalEnvironment({
  argv,
  root,
  platform,
  requestedDevice,
  env,
  execute,
  prepared,
}: {
  argv: readonly string[];
  root: string;
  platform: LocalPlatform;
  requestedDevice?: string;
  env: NodeJS.ProcessEnv;
  execute: (args: string[], env: NodeJS.ProcessEnv) => Promise<number>;
  /** A worker whose e2e run already booted its device and built the workspace. */
  prepared?: { deviceId: string; signal: AbortSignal };
}): Promise<number> {
  const local = await startLocalEnvironment({
    argv,
    root,
    platform,
    requestedDevice,
    env,
    prepared,
  });
  let failure: unknown;
  let result = 1;
  try {
    result = await execute(local.args, local.env);
  } catch (error) {
    failure = error;
  }
  try {
    await local.stop();
  } catch (cleanupError) {
    if (failure === undefined) throw cleanupError;
    const errors =
      cleanupError instanceof AggregateError
        ? [failure, ...cleanupError.errors]
        : [failure, cleanupError];
    throw new AggregateError(
      errors,
      [
        "Local E2E cleanup failed; the checkout lease is retained.",
        ...errors.map((entry) =>
          entry instanceof Error ? entry.message : String(entry),
        ),
      ].join("\n"),
    );
  }
  if (failure !== undefined) throw failure;
  return result;
}

export function runLocal(
  argv: readonly string[],
  root: string,
  platform: LocalPlatform,
  requestedDevice: string | undefined,
  env: NodeJS.ProcessEnv,
): Promise<number> {
  return withLocalEnvironment({
    argv,
    root,
    platform,
    requestedDevice,
    env,
    execute: async (args, preparedEnv) => {
      const { parseMobileOptions } = await import("../mobile/run.ts");
      const selected = parseMobileOptions(args, preparedEnv);
      if (selected.target.runtime !== "nitro-ui")
        return runMobile(args, preparedEnv);
      const { runNitroProviderScenarios, runNitro } =
        await import("../nitro-ui/run.ts");
      return selected.scenarios.includes("nitro-ui-next-launch")
        ? runNitro(selected, true, preparedEnv)
        : runNitroProviderScenarios(args, preparedEnv, runMobile);
    },
  });
}
