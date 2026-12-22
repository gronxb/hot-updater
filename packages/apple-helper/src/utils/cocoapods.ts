import fs from "fs";
import path from "path";

import { legacyPodPreparation } from "@hot-updater-internal/react-native-tools/pods";
import { usesSwiftPackageManager } from "@hot-updater-internal/react-native-tools/sandbox";
import { prepareReactNativeSwiftPackages } from "@hot-updater-internal/react-native-tools/swift-packages";
import {
  BuildFailedError,
  BuildLogger,
  commandFailedError,
  getCwd,
  p,
  shellCommandLine,
} from "@hot-updater/cli-tools";
import type { PreparePods } from "@hot-updater/plugin-core";
import { ExecaError, execa } from "execa";

import { formatCommand } from "./formatCommand";

/** What `installPodsIfNeeded` ran. */
export interface PodInstallSteps {
  /** The adapter generated sources before `pod install`. */
  readonly codegen: boolean;
  /** `pod install`, which a project without a Podfile skips. */
  readonly pods: boolean;
  /** React Native's `spm update`, which replaces `pod install` in its SwiftPM projects. */
  readonly swiftPackages?: boolean;
}

/**
 * A failed command's error, as `native-build` prints a refusal: why, from its
 * output without stack frames, then `rerun`, the command to run in the
 * project, on one line, as the one next step.
 */
const commandFailure = (
  command: string,
  error: unknown,
  rerun: string,
): BuildFailedError => {
  const { message } = commandFailedError(command, error, rerun);
  return new BuildFailedError(message, {
    logPath: null,
    summary: [],
    hint: message,
    cause: error,
  });
};

/**
 * A line of the progress meter curl prints on stderr for each pod it
 * downloads.
 */
const DOWNLOAD_PROGRESS = [
  /^% Total +% Received/,
  /^Dload +Upload/,
  /^\d{1,3} +[\d.]+[kMGT]? +\d{1,3} +[\d.]+[kMGT]? /,
];

/**
 * `pod install`'s output: its live line shows the pod it installs, its log
 * keeps the whole output, and a failure prints CocoaPods' `[!]` errors and a
 * crash's `SomeError - …` line with its last lines, without the download
 * progress CocoaPods' curl prints on stderr.
 */
const createPodInstallLogger = () =>
  new BuildLogger({
    logPrefix: "pod-install",
    createPhaseReader: () => (line) => {
      const installing = /^Installing (\S+)/.exec(line);
      if (installing) return `Installing ${installing[1]}`;
      return /^(Analyzing dependencies|Downloading dependencies|Generating Pods project|Integrating client project)$/.test(
        line,
      )
        ? line
        : undefined;
    },
    failureSummary: {
      // A crash's exception, which CocoaPods prints in its issue template.
      lines: [/^[A-Z]\w*(::\w+)*Error - /],
      // An error and the lines that explain it, such as the pods whose
      // versions conflict.
      blocks: [{ start: /^\[!\] /, end: /^$/, includeEnd: false }],
      ignore: DOWNLOAD_PROGRESS,
      tail: 4,
      // A crash's report ends here; links to CocoaPods' issues follow.
      stopAfter: /^\[!\] Oh no, an error occurred\.$/,
      maxWidth: 76,
    },
  });

/**
 * Runs `pod install` as a step whose failure prints CocoaPods' errors and
 * the log's path, then throws a `BuildFailedError`.
 */
const runPodInstall = async ({
  command,
  env,
  sourceDir,
}: {
  command: string[];
  env: Record<string, string>;
  sourceDir: string;
}): Promise<void> => {
  const logger = createPodInstallLogger();
  const failureMessage = `${command.join(" ")} failed`;
  await logger.start({
    title: "Installing CocoaPods dependencies",
    header: [
      `$ ${formatCommand([
        ...Object.entries(env).map(([name, value]) => `${name}=${value}`),
        ...command,
      ])}`,
      "",
    ],
  });
  try {
    const podProcess = execa(command[0]!, command.slice(1), {
      cwd: sourceDir,
      env,
      all: true,
      // The output streams to the log file; buffered, it would fill the
      // error's message.
      buffer: false,
    });
    const logging = podProcess.all
      ? logger.processStream(podProcess.all)
      : Promise.resolve();
    // Settled together: pod exits before the log finishes reading its
    // output, and its failure must wait for it.
    const [podResult, loggingResult] = await Promise.allSettled([
      podProcess,
      logging,
    ]);
    if (podResult.status === "rejected") throw podResult.reason;
    if (loggingResult.status === "rejected") throw loggingResult.reason;
    logger.stop("CocoaPods dependencies installed");
  } catch (error) {
    logger.writeError(error);
    const reason =
      error instanceof ExecaError && error.exitCode !== undefined
        ? `exited with code ${error.exitCode}`
        : error instanceof Error
          ? error.message
          : String(error);
    logger.stop(`${failureMessage} · ${reason}`, false);
    throw new BuildFailedError(`${failureMessage}: ${reason}`, {
      logPath: logger.logPath,
      summary: logger.failureSummary,
      cause: error,
    });
  } finally {
    await logger.close();
  }
};

/** Runs an adapter's preparation step in `cwd`, with progress and a diagnostic on failure. */
const createStepRunner =
  (cwd: string): Parameters<PreparePods>[0]["run"] =>
  async (title, executable, args) => {
    const spinner = p.spinner();
    spinner.start(`Running ${title}`);
    try {
      await execa(executable, args, { cwd, all: true });
    } catch (error) {
      spinner.error(`${title} failed`);
      throw commandFailure(
        title,
        error,
        shellCommandLine(cwd, [executable, ...args]),
      );
    }
    spinner.stop(`${title} done`);
  };

/**
 * Installs the iOS project's native dependencies: `pod install`, or, for a
 * project React Native builds with Swift Package Manager, `spm update`. Such a
 * project keeps its template's Podfile, and `pod install` would integrate
 * CocoaPods into it again.
 */
export const installPodsIfNeeded = async (
  sourceDir: string,
  options: {
    prepare?: PreparePods | null;
    /** Legacy: rc.65 callers selected React Native preparation by flag. */ reactNative?: boolean;
  } = {},
): Promise<PodInstallSteps> => {
  const cwd = getCwd();
  if (usesSwiftPackageManager(sourceDir)) {
    await prepareReactNativeSwiftPackages({ cwd, run: createStepRunner(cwd) });
    return { codegen: false, pods: false, swiftPackages: true };
  }

  const podfilePath = path.join(sourceDir, "Podfile");

  // Check if Podfile exists
  const fileExist = fs.existsSync(podfilePath);

  if (!fileExist) {
    p.log.info("No Podfile found, skipping CocoaPods installation");
    return { codegen: false, pods: false };
  }

  const gemfilePaths = [
    path.join(sourceDir, "Gemfile"),
    path.join(getCwd(), "Gemfile"),
  ];
  const shouldUseBundler = (
    await Promise.all(gemfilePaths.map(checkShouldUseBundler))
  ).some(Boolean);

  // Legacy callers selected React Native preparation by default. New CLI
  // callers pass their adapter hook or null for plain CocoaPods.
  const prepare =
    options.prepare === undefined
      ? legacyPodPreparation(getCwd(), options.reactNative)
      : options.prepare;
  const plan = await prepare?.({
    cwd,
    sourceDir,
    run: createStepRunner(cwd),
  });

  if (shouldUseBundler) {
    const bundleSpinner = p.spinner();
    bundleSpinner.start("Installing Ruby gems");
    try {
      await execa("bundle", ["install"], { cwd: sourceDir, all: true });
    } catch (error) {
      bundleSpinner.error("bundle install failed");
      throw commandFailure(
        "bundle install",
        error,
        sourceDir === getCwd()
          ? "bundle install"
          : `${shellCommandLine(getCwd(), ["cd", sourceDir])} && bundle install`,
      );
    }
    bundleSpinner.stop("Ruby gems installed");
  }

  const podCommand = shouldUseBundler
    ? ["bundle", "exec", "pod", "install"]
    : ["pod", "install"];
  await runPodInstall({ command: podCommand, env: plan?.env ?? {}, sourceDir });
  return { codegen: plan?.codegen ?? false, pods: true };
};

const checkShouldUseBundler = async (gemfilePath: string): Promise<boolean> => {
  try {
    if (!fs.existsSync(gemfilePath)) {
      return false;
    }

    const gemfileContent = await fs.promises.readFile(gemfilePath, "utf-8");
    return gemfileContent.includes("cocoapods");
  } catch {
    return false;
  }
};
