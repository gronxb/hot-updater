import type { BuildType, RunInitOptions } from "@hot-updater/cli-tools";
import {
  runtimePackages,
  getHotUpdaterEnvValue,
  getMissingInitInputs,
  getMissingInitProviderInputs,
  HotUpdateDirUtil,
  InitError,
  makeEnv,
  type RunInitResult,
  MissingInitInputsError,
  p,
  readHotUpdaterInitEnv,
  resolveInitProviderInputs,
} from "@hot-updater/cli-tools";
import { ExecaError } from "execa";

import { ensureInstallPackages } from "@/utils/ensureInstallPackages";
import {
  appendToProjectRootGitignore,
  isProjectFileTracked,
} from "@/utils/git";
import { printBanner } from "@/utils/printBanner";

import { ensureNoConflicts } from "../utils/conflictDetection";
import {
  buildAdapterChoices,
  buildFlag,
  buildFlags,
  initAdapters,
  parseBuildFlag,
} from "./buildAdapterChoices";
import { prepareInitFingerprint } from "./initFingerprint";
import {
  assertInstalledInitProvider,
  INIT_BUILD_ENV_KEY,
  INIT_PROVIDER_ENV_KEY,
  INIT_PROVIDER_NAMES,
  INIT_PROVIDER_PACKAGES,
  type InitProvider,
  isInitProvider,
  loadInitProvider,
} from "./initProviders";
import { openInitTeamSecrets, storeInitTeamSecrets } from "./initSecrets";

export interface InitOptions {
  readonly build?: BuildType;
  readonly envFile?: string;
  readonly provider?: InitProvider;
}

const collectInitChoices = async (
  options: InitOptions,
): Promise<{
  build: BuildType;
  env: Readonly<Record<string, string>>;
  /** `.env.hotupdater` as saved, which interactive init reads its inputs from. */
  managedEnv: Readonly<Record<string, string>>;
  provider: InitProvider;
}> => {
  const { env: existingEnv, managedEnv } = await readHotUpdaterInitEnv(
    process.cwd(),
    options.envFile,
  );
  const savedBuild = getHotUpdaterEnvValue(existingEnv, INIT_BUILD_ENV_KEY);
  const savedProvider = getHotUpdaterEnvValue(
    existingEnv,
    INIT_PROVIDER_ENV_KEY,
  );
  const build = options.build ?? parseBuildFlag(savedBuild);
  if (!build && savedBuild && options.envFile !== undefined) {
    throw new InitError(
      `Unsupported ${INIT_BUILD_ENV_KEY}: ${savedBuild}. Choose ${buildFlags.join(", ")}.`,
    );
  }
  const provider =
    options.provider ?? (isInitProvider(savedProvider) ? savedProvider : null);

  // The provider's own inputs are checked once its package is installed.
  if (options.envFile !== undefined) {
    const missingInputs = getMissingInitInputs({
      [INIT_BUILD_ENV_KEY]: build ?? undefined,
      [INIT_PROVIDER_ENV_KEY]: provider ?? undefined,
    });
    if (missingInputs.length > 0) {
      throw new MissingInitInputsError(missingInputs);
    }
  }

  if (build && provider) {
    return { build, env: existingEnv, managedEnv, provider };
  }

  const choices = await p.group(
    {
      build: () =>
        build
          ? Promise.resolve(build)
          : p.select<BuildType>({
              message: "Select a build adapter",
              options: buildAdapterChoices,
            }),
      provider: () =>
        provider
          ? Promise.resolve(provider)
          : p.select<InitProvider>({
              message: "Select a provider",
              options: INIT_PROVIDER_NAMES.map((value) => ({
                value,
                label: INIT_PROVIDER_PACKAGES[value].label,
              })),
            }),
    },
    {
      onCancel: () => process.exit(0),
    },
  );

  return { ...choices, env: existingEnv, managedEnv };
};

const handleInitError = (error: unknown): boolean => {
  if (!(error instanceof InitError)) {
    return false;
  }

  p.log.error(error.message);
  process.exitCode = 1;
  return true;
};

export const init = async (options: InitOptions = {}) => {
  printBanner();

  let choices: Awaited<ReturnType<typeof collectInitChoices>>;
  try {
    choices = await collectInitChoices(options);
    ensureNoConflicts(choices.build, process.cwd());
    // A provider package the project already has must match this CLI.
    await assertInstalledInitProvider(choices.provider);
  } catch (error) {
    if (handleInitError(error)) {
      return;
    }
    throw error;
  }

  if (
    isProjectFileTracked({
      cwd: process.cwd(),
      filePath: ".env.hotupdater",
    })
  ) {
    p.log.error(
      "Refusing to save init credentials because .env.hotupdater is tracked by Git. Untrack it before running init.",
    );
    process.exitCode = 1;
    return;
  }

  if (
    appendToProjectRootGitignore({
      globLines: [
        ".env.hotupdater",
        HotUpdateDirUtil.outputGitignorePath,
        HotUpdateDirUtil.logGitignorePath,
      ],
    })
  ) {
    p.log.info(".gitignore has been modified to include hot-updater entries");
  }

  const provider = choices.provider;
  const providerPackage = INIT_PROVIDER_PACKAGES[provider];

  await makeEnv({
    [INIT_BUILD_ENV_KEY]: buildFlag(choices.build),
    [INIT_PROVIDER_ENV_KEY]: provider,
  });

  try {
    await ensureInstallPackages({
      dependencies: runtimePackages(choices.build),
      devDependencies: [
        ...initAdapters[choices.build].devDependencies,
        ...providerPackage.devDependencies,
        providerPackage.packageName,
      ],
    });
  } catch (e) {
    if (e instanceof ExecaError) {
      p.log.error(e.stderr ?? e.message);
    } else if (e instanceof Error) {
      p.log.error(e.message);
    }

    process.exit(1);
  }

  let result: RunInitResult | undefined;
  try {
    const { initProvider, runInit } = await loadInitProvider(provider);
    const cwd = process.cwd();
    // A team secrets store holds the credentials a teammate's init saved.
    // Read from the store only what neither init's env files nor the
    // environment set, as the provider's inputs resolve.
    const team = await openInitTeamSecrets({
      provider: initProvider,
      env: { ...choices.managedEnv, ...choices.env },
      cwd,
    });
    if (options.envFile !== undefined) {
      // Before any cloud resource changes, every missing input at once.
      const missingInputs = getMissingInitProviderInputs({
        inputs: resolveInitProviderInputs(
          { ...team?.secretsEnv, ...choices.env },
          initProvider,
        ),
        preflightOnly: true,
        provider: initProvider,
      });
      if (missingInputs.length > 0) {
        throw new MissingInitInputsError([...new Set(missingInputs)]);
      }
    }
    result = await runInit({
      build: choices.build,
      envFile: options.envFile,
      ...(team === undefined ? {} : { secretsEnv: team.secretsEnv }),
    } satisfies RunInitOptions);
    if (team !== undefined) await storeInitTeamSecrets(team, cwd);
  } catch (error) {
    if (handleInitError(error)) {
      return;
    }
    throw error;
  }

  if (result !== null) await closeInit(result);
};

/**
 * Init's closing, once the provider's init set the project up: the
 * fingerprint.json step, then every next step, the provider's first, then
 * "Done! 🎉", so nothing prints after it. `undefined` is a provider package
 * from before this closing, which printed its own next steps and Done: the
 * fingerprint.json step still runs and prints the step it leaves, without a
 * second Done.
 */
export const closeInit = async (
  result: NonNullable<RunInitResult> | undefined,
): Promise<void> => {
  const fingerprintSteps = await prepareInitFingerprint();
  const steps = [...(result?.nextSteps ?? []), ...fingerprintSteps];
  for (const step of steps) {
    p.log.message(`Next step: ${step}`);
  }
  if (result !== undefined) p.log.success("Done! 🎉");
};
