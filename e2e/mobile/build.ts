#!/usr/bin/env node

import { spawn } from "node:child_process";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { createE2eMinBundleId } from "../shared/built-in-bundle-id.ts";
import {
  type E2eTarget,
  iosDerivedDataDir,
  loadE2eTarget,
  nativeAppPath,
  otherNativeAppPath,
  resolveE2eTargetName,
} from "../shared/targets.ts";

export type NativeBuildOptions = {
  platform: "ios" | "android";
  target: E2eTarget;
  deviceId?: string;
  dryRun: boolean;
  appVersionRoot?: string;
};

export type NativeBuildCommand = {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  /** Output of a known flaky crash that reruns this step once. */
  retryOn?: string;
};

/**
 * CocoaPods crashes at random with this error while it generates the Pods
 * project of pods that pnpm symlinks (CocoaPods/CocoaPods#12798, #12866).
 */
export const COCOAPODS_NULL_BYTE_CRASH = "pathname contains null byte";

/** Whether a failed step reruns: only its own known crash, and only once. */
export function shouldRetryNativeBuildStep(
  command: NativeBuildCommand,
  exitCode: number,
  output: string,
  attempt: number,
): boolean {
  return (
    exitCode !== 0 &&
    attempt === 1 &&
    command.retryOn !== undefined &&
    output.includes(command.retryOn)
  );
}

export function parseNativeBuildArgs(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): NativeBuildOptions {
  let platform: NativeBuildOptions["platform"] | undefined;
  let target: string | undefined;
  let track: string | undefined;
  let deviceId: string | undefined;
  let dryRun = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--") continue;
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (
      arg === "--platform" ||
      arg === "--device" ||
      arg === "--target" ||
      arg === "--track"
    ) {
      const value = argv[++index];
      if (!value || value.startsWith("--")) {
        throw new Error(`Missing value for ${arg}`);
      }
      if (arg === "--device") {
        deviceId = value;
      } else if (arg === "--target") {
        target = value;
      } else if (arg === "--track") {
        track = value;
      } else if (value === "ios" || value === "android") {
        platform = value;
      } else {
        throw new Error(`Unsupported platform: ${value}`);
      }
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!platform) throw new Error("--platform ios|android is required");
  return {
    platform,
    target: loadE2eTarget(resolveE2eTargetName({ target, track }, env)),
    deviceId,
    dryRun,
  };
}

export function createNativeBuildPlan(
  options: NativeBuildOptions,
  repositoryRoot: string,
  env: NodeJS.ProcessEnv = process.env,
  minBundleId: string = createE2eMinBundleId(Date.now()),
  // A second earlier: each build has its own, and bundles deploy after both.
  otherMinBundleId: string = createE2eMinBundleId(Date.now() - 1000),
): NativeBuildCommand[] {
  const { appVersionRoot, target } = options;
  const appDir = path.join(repositoryRoot, target.appDir);
  const bundleEnv = { NODE_ENV: "production", BABEL_ENV: "production" };
  if (options.platform === "android") {
    const architectures =
      env.HOT_UPDATER_E2E_ANDROID_ARCHITECTURES || "arm64-v8a,x86_64";
    const projectDir = path.join(repositoryRoot, target.android.projectDir);
    if (target.brownfield) {
      const libraryDir = path.join(
        repositoryRoot,
        target.brownfield.libraryAndroidDir,
      );
      return [
        // The library reuses an earlier JavaScript bundle from its build
        // directory, so package from a clean one.
        {
          command: "rm",
          args: ["-rf", target.brownfield.android.libraryBuildDir],
          cwd: libraryDir,
          env: {},
        },
        {
          command: "./gradlew",
          args: [
            "--no-daemon",
            target.brownfield.android.libraryTask,
            "-Pkotlin.compiler.execution.strategy=in-process",
            `-PreactNativeArchitectures=${architectures}`,
            `-PMIN_BUNDLE_ID=${minBundleId}`,
          ],
          cwd: libraryDir,
          env: bundleEnv,
        },
        {
          command: "./gradlew",
          args: [
            "--no-daemon",
            ":app:assembleRelease",
            "-Pkotlin.compiler.execution.strategy=in-process",
            "-PHOT_UPDATER_E2E_DEBUGGABLE=true",
          ],
          cwd: projectDir,
          env: {},
        },
      ];
    }
    const assemble = (buildMinBundleId: string): NativeBuildCommand => ({
      command: "./gradlew",
      args: [
        "--no-daemon",
        ":app:assembleRelease",
        "-Pkotlin.compiler.execution.strategy=in-process",
        `-PreactNativeArchitectures=${architectures}`,
        "-PHOT_UPDATER_E2E_DEBUGGABLE=true",
        `-PMIN_BUNDLE_ID=${buildMinBundleId}`,
        ...(appVersionRoot ? [`-PHOT_UPDATER_APP_ROOT=${appVersionRoot}`] : []),
      ],
      cwd: projectDir,
      env: bundleEnv,
    });
    const otherApk = otherNativeAppPath(target, "android", repositoryRoot, env);
    // The other build first, so the run's build is what the output path holds.
    return [
      assemble(otherMinBundleId),
      {
        command: "mkdir",
        args: ["-p", path.dirname(otherApk)],
        cwd: repositoryRoot,
        env: {},
      },
      {
        command: "cp",
        args: [path.join(repositoryRoot, target.android.apk), otherApk],
        cwd: repositoryRoot,
        env: {},
      },
      assemble(minBundleId),
    ];
  }

  const deviceId = options.deviceId || env.HOT_UPDATER_E2E_DEVICE_ID;
  if (
    deviceId &&
    !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(deviceId)
  ) {
    throw new Error("iOS --device must be a simulator UDID");
  }
  const podsDir = path.join(repositoryRoot, target.ios.podsDir);
  const projectDir = path.join(repositoryRoot, target.ios.projectDir);
  const bundlerEnv = {
    BUNDLE_GEMFILE: path.join(appDir, "Gemfile"),
    BUNDLE_PATH: path.join(appDir, "vendor/bundle"),
    BUNDLE_FROZEN: "1",
  };
  const destination = deviceId
    ? `id=${deviceId}`
    : "generic/platform=iOS Simulator";
  const dependencies: NativeBuildCommand[] = [
    {
      command: "bundle",
      args: ["install"],
      cwd: podsDir,
      env: bundlerEnv,
    },
    {
      command: "bundle",
      args: ["exec", "pod", "install"],
      cwd: podsDir,
      env: { ...bundlerEnv, ...target.ios.podEnv },
      retryOn: COCOAPODS_NULL_BYTE_CRASH,
    },
  ];
  if (target.brownfield) {
    const derivedData = iosDerivedDataDir(target, repositoryRoot, env);
    return [
      ...dependencies,
      // Writes the XCFrameworks to the app's ios/.brownfield/package/build,
      // where the host project links them.
      {
        command: path.join(appDir, "node_modules/.bin/brownfield"),
        args: [
          "package:ios",
          "--scheme",
          target.brownfield.ios.frameworkScheme,
          "--configuration",
          "Release",
          // Device and simulator, as the guide packages: the CLI merges both.
          "--no-install-pods",
          "--build-folder",
          path.join(derivedData, "framework"),
          "--extra-params",
          `HOT_UPDATER_MIN_BUNDLE_ID=${minBundleId}`,
        ],
        cwd: appDir,
        env: bundleEnv,
      },
      {
        command: "xcodebuild",
        args: [
          "-project",
          target.brownfield.ios.hostProject,
          "-scheme",
          target.brownfield.ios.hostScheme,
          "-configuration",
          "Release",
          "-sdk",
          "iphonesimulator",
          "-destination",
          destination,
          "-derivedDataPath",
          derivedData,
          "-quiet",
        ],
        cwd: projectDir,
        env: {},
      },
    ];
  }
  const xcodebuild = (buildMinBundleId: string): NativeBuildCommand => ({
    command: "xcodebuild",
    args: [
      "-workspace",
      target.ios.workspace,
      "-scheme",
      target.ios.scheme,
      "-configuration",
      "Release",
      "-sdk",
      "iphonesimulator",
      "-destination",
      destination,
      "-derivedDataPath",
      env.HOT_UPDATER_E2E_IOS_DERIVED_DATA_PATH || "build",
      "-quiet",
      `HOT_UPDATER_MIN_BUNDLE_ID=${buildMinBundleId}`,
      ...(appVersionRoot ? [`HOT_UPDATER_APP_ROOT=${appVersionRoot}`] : []),
    ],
    cwd: projectDir,
    env: bundleEnv,
  });
  const otherApp = otherNativeAppPath(target, "ios", repositoryRoot, env);
  // The other build first, so the run's build is what the output path holds.
  return [
    ...dependencies,
    xcodebuild(otherMinBundleId),
    {
      command: "rm",
      args: ["-rf", otherApp],
      cwd: projectDir,
      env: {},
    },
    {
      command: "mkdir",
      args: ["-p", path.dirname(otherApp)],
      cwd: projectDir,
      env: {},
    },
    {
      command: "cp",
      args: [
        "-R",
        nativeAppPath(target, "ios", repositoryRoot, {
          ...env,
          HOT_UPDATER_E2E_IOS_BINARY_PATH: undefined,
        }),
        otherApp,
      ],
      cwd: projectDir,
      env: {},
    },
    xcodebuild(minBundleId),
  ];
}

type CommandResult = { code: number; output: string; interrupted: boolean };

async function runCommand(
  command: NativeBuildCommand,
  env: NodeJS.ProcessEnv,
  signal?: AbortSignal,
): Promise<CommandResult> {
  signal?.throwIfAborted();
  // A step with a known crash keeps its output to match it, still printing it.
  const capture = command.retryOn !== undefined;
  const child = spawn(command.command, command.args, {
    cwd: command.cwd,
    env: { ...env, ...command.env },
    detached: true,
    stdio: capture ? ["ignore", "pipe", "pipe"] : ["ignore", 2, 2],
  });
  const chunks: Buffer[] = [];
  child.stdout?.on("data", (chunk: Buffer) => {
    chunks.push(chunk);
    process.stderr.write(chunk);
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    chunks.push(chunk);
    process.stderr.write(chunk);
  });
  let interruptedExitCode: number | undefined;
  let killTimer: ReturnType<typeof setTimeout> | undefined;
  const stopGroup = (signal: NodeJS.Signals) => {
    if (!child.pid) return;
    try {
      process.kill(-child.pid, signal);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
  };
  const cancel = (signal: "SIGINT" | "SIGTERM") => {
    if (interruptedExitCode !== undefined) return;
    interruptedExitCode = signal === "SIGINT" ? 130 : 143;
    stopGroup(signal);
    killTimer = setTimeout(() => stopGroup("SIGKILL"), 5_000);
  };
  const interrupt = () => {
    cancel("SIGINT");
  };
  const terminate = () => {
    cancel("SIGTERM");
  };
  if (!signal) {
    process.on("SIGINT", interrupt);
    process.on("SIGTERM", terminate);
  }
  signal?.addEventListener("abort", terminate, { once: true });
  if (signal?.aborted) terminate();
  try {
    const code = await new Promise<number>((resolve, reject) => {
      child.once("error", reject);
      // With pipes, "close" follows the last output chunk.
      child.once(capture ? "close" : "exit", (exitCode) =>
        resolve(interruptedExitCode ?? exitCode ?? 1),
      );
    });
    return {
      code,
      output: Buffer.concat(chunks).toString("utf8"),
      interrupted: interruptedExitCode !== undefined,
    };
  } finally {
    clearTimeout(killTimer);
    // Bundler, Gradle and Xcode can leave compiler children after their wrapper exits.
    if (interruptedExitCode !== undefined) stopGroup("SIGKILL");
    if (!signal) {
      process.off("SIGINT", interrupt);
      process.off("SIGTERM", terminate);
    }
    signal?.removeEventListener("abort", terminate);
  }
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(
      "Usage: pnpm -w e2e:build -- --platform ios|android [--target <example>] [--device <UDID>] [--dry-run]",
    );
    return 0;
  }
  const options = parseNativeBuildArgs(argv);
  const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
  if (options.target.runtime === "nitro-ui") {
    const { buildNitro } = await import("../nitro-ui/build.ts");
    return buildNitro(options, repositoryRoot);
  }
  const plan = createNativeBuildPlan(options, repositoryRoot);
  if (options.dryRun) {
    console.log(JSON.stringify(plan, null, 2));
    return 0;
  }
  for (const command of plan) {
    const code = await runStep(
      command,
      path.join(repositoryRoot, "e2e/results/native-build"),
    );
    if (code !== 0) return code;
  }
  return 0;
}

export async function runStep(
  command: NativeBuildCommand,
  logDir: string,
  env = process.env,
  signal?: AbortSignal,
): Promise<number> {
  const first = await runCommand(command, env, signal);
  if (
    first.interrupted ||
    !shouldRetryNativeBuildStep(command, first.code, first.output, 1)
  ) {
    return first.code;
  }
  // The job log has the first attempt too; this file keeps it on its own.
  mkdirSync(logDir, { recursive: true });
  const log = path.join(
    logDir,
    `${path.basename(command.command)}-${command.args.join("-")}-attempt1.log`,
  );
  writeFileSync(log, first.output);
  console.error(
    `${command.command} ${command.args.join(" ")} hit "${command.retryOn}"; retrying once. First attempt: ${log}`,
  );
  return (await runCommand(command, env, signal)).code;
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === realpathSync(process.argv[1])
) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    },
  );
}
