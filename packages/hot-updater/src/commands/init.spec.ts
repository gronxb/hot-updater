import { InitError } from "@hot-updater/cli-tools";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  appendToProjectRootGitignore: vi.fn(() => false),
  ensureInstallPackages: vi.fn(),
  group: vi.fn(),
  select: vi.fn(),
  isProjectFileTracked: vi.fn(() => false),
  loadTeamSecrets: vi.fn(),
  logError: vi.fn(),
  logMessage: vi.fn(),
  logSuccess: vi.fn(),
  makeEnv: vi.fn(),
  prepareInitFingerprint: vi.fn(),
  readHotUpdaterInitEnv: vi.fn(),
  runAwsInit: vi.fn(),
  runSupabaseInit: vi.fn(),
}));

vi.mock("@hot-updater/cli-tools", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@hot-updater/cli-tools")>();
  return {
    ...actual,
    getHotUpdaterEnvValue: (
      env: Readonly<Record<string, string>>,
      key: string,
    ) => env[key],
    loadTeamSecrets: mocks.loadTeamSecrets,
    makeEnv: mocks.makeEnv,
    p: {
      ...actual.p,
      group: mocks.group,
      select: mocks.select,
      log: {
        ...actual.p.log,
        error: mocks.logError,
        info: vi.fn(),
        message: mocks.logMessage,
        success: mocks.logSuccess,
      },
    },
    readHotUpdaterInitEnv: mocks.readHotUpdaterInitEnv,
  };
});

vi.mock("@/utils/ensureInstallPackages", () => ({
  ensureInstallPackages: mocks.ensureInstallPackages,
}));

vi.mock("@/utils/git", () => ({
  appendToProjectRootGitignore: mocks.appendToProjectRootGitignore,
  isProjectFileTracked: mocks.isProjectFileTracked,
}));

vi.mock("./initFingerprint", () => ({
  prepareInitFingerprint: mocks.prepareInitFingerprint,
}));

vi.mock("@/utils/printBanner", () => ({
  printBanner: vi.fn(),
}));

// Each provider's ./init, with its definition and a stand-in for its init.
vi.mock("@hot-updater/aws/init", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@hot-updater/aws/init")>()),
  runInit: mocks.runAwsInit,
}));

vi.mock("@hot-updater/supabase/init", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@hot-updater/supabase/init")>()),
  runInit: mocks.runSupabaseInit,
}));

import { packageJsonData } from "../packageJson";
import { init } from "./init";
import {
  INIT_PROVIDER_PACKAGES,
  type InitProviderModule,
} from "./initProviders";

const { version } = packageJsonData;

describe("init choices", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.exitCode = undefined;
    mocks.ensureInstallPackages.mockResolvedValue(undefined);
    mocks.isProjectFileTracked.mockReturnValue(false);
    mocks.makeEnv.mockResolvedValue("");
    mocks.runAwsInit.mockResolvedValue({ nextSteps: [] });
    mocks.runSupabaseInit.mockResolvedValue({ nextSteps: [] });
    mocks.loadTeamSecrets.mockResolvedValue(undefined);
    mocks.prepareInitFingerprint.mockResolvedValue([]);
  });

  afterEach(() => {
    process.exitCode = undefined;
    vi.restoreAllMocks();
  });

  it("prompts instead of reusing managed build and provider", async () => {
    // Given
    mocks.readHotUpdaterInitEnv.mockResolvedValue({
      env: {},
      managedEnv: {
        HOT_UPDATER_INIT_BUILD: "expo",
        HOT_UPDATER_INIT_PROVIDER: "aws",
      },
    });
    mocks.group.mockResolvedValue({
      build: "bare",
      provider: "aws",
    });

    // When
    await init();

    // Then
    expect(mocks.ensureInstallPackages).toHaveBeenCalledWith({
      dependencies: ["@hot-updater/react-native"],
      devDependencies: expect.arrayContaining(["@hot-updater/aws"]),
    });
    // The config init writes imports the provider package only.
    expect(
      mocks.ensureInstallPackages.mock.calls[0]?.[0].devDependencies,
    ).not.toContain("@hot-updater/server");
    expect(
      mocks.ensureInstallPackages.mock.calls[0]?.[0].devDependencies,
    ).not.toContain("dotenv");
    expect(mocks.group).toHaveBeenCalledOnce();
    expect(mocks.makeEnv).toHaveBeenCalledWith({
      HOT_UPDATER_INIT_BUILD: "react-native-cli",
      HOT_UPDATER_INIT_PROVIDER: "aws",
    });
    expect(
      mocks.appendToProjectRootGitignore.mock.invocationCallOrder[0],
    ).toBeLessThan(mocks.makeEnv.mock.invocationCallOrder[0] ?? Infinity);
    expect(mocks.makeEnv.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.ensureInstallPackages.mock.invocationCallOrder[0] ?? Infinity,
    );
    expect(mocks.runAwsInit).toHaveBeenCalledWith({
      build: "bare",
      envFile: undefined,
    });
    // Once the provider wrote the config, a fingerprint project gets its
    // fingerprint.json.
    expect(mocks.prepareInitFingerprint).toHaveBeenCalledOnce();
    expect(mocks.runAwsInit.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.prepareInitFingerprint.mock.invocationCallOrder[0] ?? -Infinity,
    );
  });

  it("installs the Nitro runtime packages and checks the resulting config for fingerprint setup", async () => {
    mocks.readHotUpdaterInitEnv.mockResolvedValue({ env: {} });
    await init({ build: "nitro-ui", provider: "aws" });
    expect(mocks.ensureInstallPackages).toHaveBeenCalledWith({
      dependencies: ["@hot-updater/nitro-ui", "@hot-updater/native-core"],
      devDependencies: expect.arrayContaining(["@hot-updater/aws"]),
    });
    expect(mocks.runAwsInit).toHaveBeenCalledWith({
      build: "nitro-ui",
      envFile: undefined,
    });
    expect(mocks.prepareInitFingerprint).toHaveBeenCalledOnce();
  });

  it("offers four runtime-labelled adapters in the build prompt", async () => {
    mocks.readHotUpdaterInitEnv.mockResolvedValue({ env: {} });
    mocks.select.mockResolvedValue("bare");
    mocks.group.mockImplementationOnce(async (prompts) => ({
      build: await prompts.build(),
      provider: "aws",
    }));
    await init();
    expect(mocks.select).toHaveBeenCalledWith({
      message: "Select a build adapter",
      options: [
        { value: "bare", label: "React Native CLI" },
        { value: "expo", label: "Expo (React Native)" },
        { value: "nitro-ui", label: "Nitro UI" },
        { value: "rock", label: "Rock (React Native)" },
      ],
    });
  });

  it("rejects a deferred adapter in an env replay before writing files", async () => {
    mocks.readHotUpdaterInitEnv.mockResolvedValue({
      env: { HOT_UPDATER_INIT_BUILD: "one" },
    });
    await init({ provider: "aws", envFile: "init.env" });
    expect(mocks.logError).toHaveBeenCalledWith(
      expect.stringContaining("Unsupported HOT_UPDATER_INIT_BUILD: one"),
    );
    expect(mocks.ensureInstallPackages).not.toHaveBeenCalled();
    expect(mocks.makeEnv).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  it("collects missing build and provider in one prompt group", async () => {
    // Given
    mocks.readHotUpdaterInitEnv.mockResolvedValue({
      env: {},
    });
    mocks.group.mockResolvedValue({
      build: "bare",
      provider: "aws",
    });

    // When
    await init();

    // Then
    expect(mocks.group).toHaveBeenCalledOnce();
    expect(mocks.makeEnv).toHaveBeenCalledWith({
      HOT_UPDATER_INIT_BUILD: "react-native-cli",
      HOT_UPDATER_INIT_PROVIDER: "aws",
    });
    expect(mocks.runAwsInit).toHaveBeenCalledWith({
      build: "bare",
      envFile: undefined,
    });
  });

  it("stops before prompting or installing when the init env file has no build", async () => {
    // Given
    mocks.readHotUpdaterInitEnv.mockResolvedValue({
      env: {},
    });

    // When
    await init({ envFile: "init.env", provider: "aws" });

    // Then
    expect(mocks.group).not.toHaveBeenCalled();
    expect(mocks.appendToProjectRootGitignore).not.toHaveBeenCalled();
    expect(mocks.isProjectFileTracked).not.toHaveBeenCalled();
    expect(mocks.makeEnv).not.toHaveBeenCalled();
    expect(mocks.ensureInstallPackages).not.toHaveBeenCalled();
    expect(mocks.runAwsInit).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
    // The provider's inputs are checked once its package is installed.
    expect(mocks.logError).toHaveBeenCalledWith(
      ["Init is missing required inputs:", "- HOT_UPDATER_INIT_BUILD"].join(
        "\n",
      ),
    );
  });

  it("reports every missing provider input once the provider package is installed, before its init runs", async () => {
    // Given
    mocks.readHotUpdaterInitEnv.mockResolvedValue({
      env: { HOT_UPDATER_INIT_BUILD: "bare" },
    });

    // When
    await init({ envFile: "init.env", provider: "aws" });

    // Then
    expect(mocks.group).not.toHaveBeenCalled();
    expect(mocks.ensureInstallPackages).toHaveBeenCalledWith({
      dependencies: ["@hot-updater/react-native"],
      devDependencies: expect.arrayContaining(["@hot-updater/aws"]),
    });
    expect(mocks.runAwsInit).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
    expect(mocks.logError).toHaveBeenCalledWith(
      [
        "Init is missing required inputs:",
        "- HOT_UPDATER_DYNAMODB_TABLE_NAME",
        "- HOT_UPDATER_AWS_AUTH_MODE",
        "- HOT_UPDATER_S3_BUCKET_NAME",
        "- HOT_UPDATER_S3_REGION",
        "- HOT_UPDATER_AWS_LAMBDA_NAME",
      ].join("\n"),
    );
  });

  it.each(["bare", "react-native-cli"])(
    "replays %s and lets Supabase validate CLI authentication when the access token is omitted",
    async (build) => {
      mocks.readHotUpdaterInitEnv.mockResolvedValue({
        env: {
          HOT_UPDATER_INIT_BUILD: build,
          HOT_UPDATER_SUPABASE_BUCKET_NAME: "updates",
          HOT_UPDATER_SUPABASE_FUNCTION_NAME: "update-server",
          HOT_UPDATER_SUPABASE_PROJECT_ID: "project-ref",
        },
      });

      await init({ envFile: "init.env", provider: "supabase" });

      expect(process.exitCode).toBeUndefined();
      expect(mocks.runSupabaseInit).toHaveBeenCalledWith({
        build: "bare",
        envFile: "init.env",
      });
    },
  );

  it("refuses to write credentials to a tracked managed env file", async () => {
    mocks.readHotUpdaterInitEnv.mockResolvedValue({
      env: {
        HOT_UPDATER_INIT_BUILD: "expo",
        HOT_UPDATER_INIT_PROVIDER: "aws",
      },
    });
    mocks.isProjectFileTracked.mockReturnValue(true);

    await init();

    expect(mocks.makeEnv).not.toHaveBeenCalled();
    expect(mocks.ensureInstallPackages).not.toHaveBeenCalled();
    expect(mocks.runAwsInit).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
    expect(mocks.isProjectFileTracked).toHaveBeenCalledWith({
      cwd: process.cwd(),
      filePath: ".env.hotupdater",
    });
    expect(mocks.logError).toHaveBeenCalledWith(
      expect.stringContaining(".env.hotupdater is tracked by Git"),
    );
  });

  it("passes .env.hotupdater to the selected provider for replay", async () => {
    // Given
    mocks.readHotUpdaterInitEnv.mockResolvedValue({
      env: {
        HOT_UPDATER_INIT_BUILD: "expo",
        HOT_UPDATER_INIT_PROVIDER: "aws",
        HOT_UPDATER_AWS_AUTH_MODE: "local-session",
        HOT_UPDATER_AWS_LAMBDA_NAME: "hot-updater-edge",
        HOT_UPDATER_DYNAMODB_TABLE_NAME: "hot-updater",
        HOT_UPDATER_S3_BUCKET_NAME: "hot-updater-storage",
        HOT_UPDATER_S3_REGION: "us-east-1",
      },
    });

    // When
    await init({ envFile: ".env.hotupdater", provider: "aws" });

    // Then
    expect(mocks.group).not.toHaveBeenCalled();
    expect(mocks.runAwsInit).toHaveBeenCalledWith({
      build: "expo",
      envFile: ".env.hotupdater",
    });
  });

  it("reads from a team store only the credentials the saved .env.hotupdater lacks, interactive or not", async () => {
    // Given: interactive init, whose saved file holds every AWS credential
    // and the API key, and a store it can't read
    const get = vi.fn(async () => {
      throw new Error("store unreachable");
    });
    mocks.loadTeamSecrets.mockResolvedValue({
      name: "teamStore",
      get,
      set: vi.fn(),
    });
    mocks.readHotUpdaterInitEnv.mockResolvedValue({
      env: {},
      managedEnv: {
        HOT_UPDATER_INIT_BUILD: "expo",
        HOT_UPDATER_INIT_PROVIDER: "aws",
        HOT_UPDATER_S3_ACCESS_KEY_ID: "saved-key-id",
        HOT_UPDATER_S3_SECRET_ACCESS_KEY: "saved-secret",
        HOT_UPDATER_API_KEY: "saved-app-key",
      },
    });

    // When
    await init({ build: "expo", provider: "aws" });

    // Then: init runs on the saved values, without asking the store
    expect(get).not.toHaveBeenCalled();
    expect(mocks.logError).not.toHaveBeenCalled();
    expect(mocks.runAwsInit).toHaveBeenCalledWith({
      build: "expo",
      secretsEnv: {},
    });
  });

  it("stops before editing any file when the installed provider package has no init for this CLI, naming the version to install", async () => {
    // Given: a provider package whose ./init has the provider's definition
    // but no runInit.
    mocks.readHotUpdaterInitEnv.mockResolvedValue({ env: {}, managedEnv: {} });
    const { initProvider } = await import("@hot-updater/aws/init");
    vi.spyOn(INIT_PROVIDER_PACKAGES.aws, "load").mockResolvedValue({
      initProvider,
    } as unknown as InitProviderModule);

    // When
    await init({ build: "bare", provider: "aws" });

    // Then
    expect(mocks.appendToProjectRootGitignore).not.toHaveBeenCalled();
    expect(mocks.makeEnv).not.toHaveBeenCalled();
    expect(mocks.ensureInstallPackages).not.toHaveBeenCalled();
    expect(mocks.runAwsInit).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
    expect(mocks.logError).toHaveBeenCalledWith(
      expect.stringContaining(
        `has no init for hot-updater ${version}: its ./init exports no runInit.\nInstall @hot-updater/aws@${version} to match hot-updater ${version}, and run init again.`,
      ),
    );
  });

  it("stops before any resource when the provider package still fails to load once installed, naming the version to install", async () => {
    // Given: a provider package whose peer is missing, which installing
    // init's packages does not add.
    mocks.readHotUpdaterInitEnv.mockResolvedValue({ env: {}, managedEnv: {} });
    vi.spyOn(INIT_PROVIDER_PACKAGES.aws, "load").mockRejectedValue(
      new Error("Cannot find package '@aws-sdk/client-s3'"),
    );

    // When
    await init({ build: "bare", provider: "aws" });

    // Then: init installed its packages first, which may have added the peer.
    expect(mocks.ensureInstallPackages).toHaveBeenCalled();
    expect(mocks.runAwsInit).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
    expect(mocks.logError).toHaveBeenCalledWith(
      `@hot-updater/aws failed to load: Cannot find package '@aws-sdk/client-s3'\nInstall @hot-updater/aws@${version} to match hot-updater ${version}, and run init again.`,
    );
  });

  it("prints actionable provider init errors without rethrowing", async () => {
    // Given
    const providerError = new InitError("actionable provider error");
    mocks.readHotUpdaterInitEnv.mockResolvedValue({
      env: {},
      managedEnv: {},
    });
    mocks.runAwsInit.mockRejectedValue(providerError);

    // When
    await expect(
      init({ build: "bare", provider: "aws" }),
    ).resolves.toBeUndefined();

    // Then
    expect(mocks.logError).toHaveBeenCalledWith(providerError.message);
    expect(process.exitCode).toBe(1);
    expect(mocks.prepareInitFingerprint).not.toHaveBeenCalled();
    expect(mocks.logSuccess).not.toHaveBeenCalledWith("Done! 🎉");
  });

  it("closes once every step printed: the provider's, fingerprint.json, then the next steps and Done", async () => {
    // Given
    mocks.readHotUpdaterInitEnv.mockResolvedValue({ env: {}, managedEnv: {} });
    const output: string[] = [];
    mocks.runAwsInit.mockImplementation(async () => {
      output.push("provider steps");
      return { nextSteps: ["https://hot-updater.dev/docs/managed/aws"] };
    });
    mocks.prepareInitFingerprint.mockImplementation(async () => {
      output.push("fingerprint.json");
      return ["npx hot-updater fingerprint create"];
    });
    mocks.logMessage.mockImplementation((message: string) => {
      output.push(message);
    });
    mocks.logSuccess.mockImplementation((message: string) => {
      output.push(message);
    });

    // When
    await init({ build: "bare", provider: "aws" });

    // Then
    expect(output).toEqual([
      "provider steps",
      "fingerprint.json",
      "Next step: https://hot-updater.dev/docs/managed/aws",
      "Next step: npx hot-updater fingerprint create",
      "Done! 🎉",
    ]);
  });

  it("still writes fingerprint.json after a provider on the previous contract, which closed itself", async () => {
    // Given: a provider package from before init's shared closing, which
    // printed its own next step and Done and returns nothing
    mocks.readHotUpdaterInitEnv.mockResolvedValue({ env: {}, managedEnv: {} });
    mocks.runAwsInit.mockResolvedValue(undefined);
    mocks.prepareInitFingerprint.mockResolvedValue([
      "npx hot-updater fingerprint create",
    ]);

    // When
    await expect(
      init({ build: "bare", provider: "aws" }),
    ).resolves.toBeUndefined();

    // Then: the step the fingerprint left, and no second Done
    expect(mocks.prepareInitFingerprint).toHaveBeenCalledOnce();
    expect(mocks.logMessage.mock.calls).toEqual([
      ["Next step: npx hot-updater fingerprint create"],
    ]);
    expect(mocks.logSuccess).not.toHaveBeenCalledWith("Done! 🎉");
    expect(process.exitCode).toBeUndefined();
  });

  it("closes nothing when the provider stopped before setting the project up", async () => {
    // Given: Firebase stops once it creates a project
    mocks.readHotUpdaterInitEnv.mockResolvedValue({ env: {}, managedEnv: {} });
    mocks.runAwsInit.mockResolvedValue(null);

    // When
    await init({ build: "bare", provider: "aws" });

    // Then
    expect(mocks.prepareInitFingerprint).not.toHaveBeenCalled();
    expect(mocks.logMessage).not.toHaveBeenCalled();
    expect(mocks.logSuccess).not.toHaveBeenCalledWith("Done! 🎉");
    expect(process.exitCode).toBeUndefined();
  });
});
