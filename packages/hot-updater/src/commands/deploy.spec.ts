import { pipeline } from "stream/promises";

import { secret } from "@hot-updater/cli-tools";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockBuildAdapter, mockCli, mockServer, mockStorageAdapter } =
  vi.hoisted(() => {
    const mockBuildAdapter = {
      build: vi.fn(),
      name: "mock-build",
      nativeBuild: undefined as
        | {
            getBundleSigningPublicKey?: ReturnType<typeof vi.fn>;
            getFingerprintExtraSources?: ReturnType<typeof vi.fn>;
            allowDefaultFingerprint?: boolean;
            fingerprint?: ReturnType<typeof vi.fn>;
          }
        | undefined,
    };
    const mockStorageAdapter = {
      delete: vi.fn(),
      exists: vi.fn(),
      get: vi.fn(),
      name: "mock-storage",
      protocol: "s3",
      put: vi.fn(),
    };
    const mockServer = {
      createBundleDiff: vi.fn(),
    };
    const mockCli = {
      createTarBrTargetFiles: vi.fn(),
      appendToProjectRootGitignore: vi.fn(),
      getCwd: vi.fn(),
      getStorageFileByteSize: vi.fn(),
      loadConfig: vi.fn(),
      p: {
        confirm: vi.fn(),
        isCancel: vi.fn(),
        log: {
          error: vi.fn(),
          info: vi.fn(),
          message: vi.fn(),
          step: vi.fn(),
          success: vi.fn(),
          warn: vi.fn(),
        },
        note: vi.fn(),
        outro: vi.fn(),
        spinner: vi.fn(),
        tasks: vi.fn(),
        text: vi.fn(),
      },
      prepareBundleSigning: vi.fn(),
      toolOutput: { note: vi.fn() },
    };

    return {
      mockBuildAdapter,
      mockCli,
      mockServer,
      mockStorageAdapter,
    };
  });
const { mockLoadServer } = vi.hoisted(() => ({ mockLoadServer: vi.fn() }));

vi.mock("@hot-updater/cli-tools", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@hot-updater/cli-tools")>();

  return {
    ...actual,
    createTarBrTargetFiles: mockCli.createTarBrTargetFiles,
    HotUpdateDirUtil: {
      getDefaultOutputPath: vi.fn(() => ".hot-updater/output"),
      outputGitignorePath: ".hot-updater/output",
    },
    colors: {
      blue: (value: string) => value,
      blueBright: (value: string) => value,
      bold: (value: string) => value,
      cyan: (value: string) => value,
      dim: (value: string) => value,
      green: (value: string) => value,
      magenta: (value: string) => value,
      red: (value: string) => value,
      underline: (value: string) => value,
      yellow: (value: string) => value,
    },
    getCwd: mockCli.getCwd,
    getStorageFileByteSize: mockCli.getStorageFileByteSize,
    loadConfig: mockCli.loadConfig,
    // The command loads the config once for its platforms; each platform's
    // config comes from the loadConfig mock.
    loadPlatformConfigs: async (
      platforms: readonly string[],
      { channel }: { channel: string },
    ) =>
      Promise.all(
        platforms.map(async (platform) => ({
          platform,
          config: await mockCli.loadConfig({ channel, platform }),
        })),
      ),
    p: mockCli.p,
    toolOutput: mockCli.toolOutput,
    prepareBundleSigning: mockCli.prepareBundleSigning,
    putStorageFile: async (
      storage: typeof mockStorageAdapter,
      key: string,
      filePath: string,
    ) => {
      const result = await storage.put({
        key: [key, filePath.split("/").at(-1)!].filter(Boolean).join("/"),
        body: new Response("file").body!,
        contentLength: 4,
        contentType: "application/octet-stream",
      });
      return { ...result, byteSize: 4 };
    },
  };
});

vi.mock("@/utils/createBundleDiff", async () => ({
  ...(await vi.importActual<typeof import("../utils/createBundleDiff")>(
    "../utils/createBundleDiff",
  )),
  createBundleDiff: mockServer.createBundleDiff,
}));

vi.mock("fs", async () => {
  const actual = await vi.importActual<typeof import("fs")>("fs");
  return {
    ...actual,
    default: {
      ...actual,
      createReadStream: vi.fn(),
      createWriteStream: vi.fn(),
      existsSync: vi.fn(),
      promises: {
        ...actual.promises,
        copyFile: vi.fn(),
        mkdir: vi.fn(),
        readFile: vi.fn(),
        readdir: vi.fn(),
        rm: vi.fn(),
        writeFile: vi.fn(),
      },
      statSync: vi.fn(),
    },
    createReadStream: vi.fn(),
    createWriteStream: vi.fn(),
    existsSync: vi.fn(),
    promises: {
      ...actual.promises,
      copyFile: vi.fn(),
      mkdir: vi.fn(),
      readFile: vi.fn(),
      readdir: vi.fn(),
      rm: vi.fn(),
      writeFile: vi.fn(),
    },
    statSync: vi.fn(),
  };
});

vi.mock("is-port-reachable", () => ({
  default: vi.fn(),
}));

import { createDatabaseHarness } from "./database.testFixtures";

const databaseHarness = createDatabaseHarness();
const harnessDatabase = databaseHarness.database;

vi.mock("open", () => ({
  default: vi.fn(),
}));

vi.mock("stream/promises", () => ({
  pipeline: vi.fn(async () => {}),
}));

vi.mock("@/prompts/getPlatform", () => ({
  getPlatform: vi.fn(),
}));

vi.mock("@/signedHashUtils", () => ({
  createSignedFileHash: vi.fn((value: string) => `sig:${value}`),
}));

vi.mock("@/utils/bundleManifest", () => ({
  createBundleManifest: vi.fn(),
  writeBundleManifestFile: vi.fn(),
}));

vi.mock("@/utils/fingerprint", async () => ({
  getFingerprintProvider: (await import("../utils/fingerprint/common"))
    .getFingerprintProvider,
  appendFingerprintExtraSources: vi.fn((extraSources, additions) =>
    additions.length > 0
      ? [...(Array.isArray(extraSources) ? extraSources : []), ...additions]
      : extraSources,
  ),
  assertNativeSdkEmbedsFingerprint: vi.fn(),
  isFingerprintEquals: vi.fn(),
  nativeFingerprint: vi.fn(),
  readLocalFingerprint: vi.fn(),
}));

vi.mock("@/utils/fingerprint/diff", () => ({
  getFingerprintDiff: vi.fn(),
  showFingerprintDiff: vi.fn(),
}));

vi.mock("@/utils/fingerprint/reach", () => ({
  describeFingerprintReach: vi.fn(() => null),
  findOtherServedFingerprints: vi.fn(async () => []),
}));

vi.mock("@/utils/getBundleZipTargets", () => ({
  getBundleZipTargets: vi.fn(),
}));

vi.mock("@/utils/getFileHash", () => ({
  getFileHashFromFile: vi.fn(),
}));

// The upload helpers deploy shares import it by relative path: the same mock.
vi.mock("../utils/getFileHash", () => import("@/utils/getFileHash"));

vi.mock("@/utils/git", () => ({
  appendToProjectRootGitignore: mockCli.appendToProjectRootGitignore,
  getLatestGitCommit: vi.fn(),
}));

vi.mock("@/utils/loadServer", async () => ({
  ...(await vi.importActual<typeof import("../utils/loadServer")>(
    "../utils/loadServer",
  )),
  loadServer: mockLoadServer,
}));

vi.mock("@/utils/printBanner", () => ({
  printBanner: vi.fn(),
}));

vi.mock("@/utils/signing/validateSigningConfig", () => ({
  validateSigningConfig: vi.fn(),
}));

vi.mock("@/utils/version/getDefaultTargetAppVersion", () => ({
  getDefaultTargetAppVersion: vi.fn(),
}));

vi.mock("@/utils/version/getNativeAppVersion", () => ({
  getNativeAppVersion: vi.fn(),
}));

vi.mock("./console", async (importOriginal) => ({
  // The link it opens the console with stays real.
  withConsoleSession: (await importOriginal<typeof import("./console")>())
    .withConsoleSession,
  getConsolePort: vi.fn(),
  openConsole: vi.fn(),
}));

import fs from "fs";

import type {
  Bundle,
  Deployment,
  EngineDatabase,
  HotUpdaterCoreApi,
  Platform,
} from "@hot-updater/plugin-core";
import {
  createMemoryAdapter,
  createStorageUri,
  DatabaseAmbiguousCommitError,
  DatabaseStorageFullError,
  DatabaseTransactionError,
  ReleaseCatalogCompilationError,
  ReleaseCatalogMutationError,
} from "@hot-updater/plugin-core";
import isPortReachable from "is-port-reachable";
import open from "open";

import {
  createBundleManifest,
  writeBundleManifestFile,
} from "@/utils/bundleManifest";
import {
  assertNativeSdkEmbedsFingerprint,
  isFingerprintEquals,
  nativeFingerprint,
  readLocalFingerprint,
} from "@/utils/fingerprint";
import { getBundleZipTargets } from "@/utils/getBundleZipTargets";
import { getFileHashFromFile } from "@/utils/getFileHash";
import { getLatestGitCommit } from "@/utils/git";
import { printBanner } from "@/utils/printBanner";
import { validateSigningConfig } from "@/utils/signing/validateSigningConfig";
import { getDefaultTargetAppVersion } from "@/utils/version/getDefaultTargetAppVersion";
import { getNativeAppVersion } from "@/utils/version/getNativeAppVersion";

import { testServer } from "../utils/testServer";
import { getConsolePort, openConsole } from "./console";
import {
  deploy,
  getRolloutCohortCountFromPercentage,
  normalizePatchMaxBaseBundles,
  normalizeRolloutPercentage,
} from "./deploy";
import type { DeployReleasePolicy } from "./deployTransaction";

interface DeploymentFixture {
  readonly bundle: Pick<Bundle, "id"> & Partial<Bundle>;
  readonly release?: Partial<DeployReleasePolicy>;
}

const fixtureBundleId = (sequence: number): string =>
  `01900000-0000-7000-8000-${String(sequence).padStart(12, "0")}`;
const DEPLOY_BUNDLE_ID = fixtureBundleId(123);
const LOGICAL_FILE_HASH = "a".repeat(64);
const TRANSFER_FILE_HASH = "b".repeat(64);
/** 1.1's file-based signing; prepareBundleSigning, mocked, reads no key. */
const mockSigning = {
  enabled: true,
  privateKeyPath: "./keys/private-key.pem",
} as const;

const mockGetBundlesWithFixtures = (fixtures: DeploymentFixture[]) => {
  mockBuildAdapter.build.mockResolvedValue({
    buildPath: "/mock/build",
    bundleId: DEPLOY_BUNDLE_ID,
    stdout: null,
  });
  mockServer.createBundleDiff.mockResolvedValue({ id: DEPLOY_BUNDLE_ID });
  return databaseHarness.seedDeployments(
    fixtures.map((fixture) => ({
      bundle: {
        assetBaseStorageUri: "storage://assets",
        gitCommitHash: null,
        manifestFileHash: "fixture-manifest-hash",
        manifestStorageUri: `storage://artifacts/${fixture.bundle.id}/manifest.json`,
        platform: "ios",
        ...fixture.bundle,
      },
      release: {
        channel: "production",
        enabled: true,
        fingerprintHash: null,
        message: null,
        rolloutCohortCount: 1000,
        shouldForceUpdate: false,
        targetAppVersion: null,
        ...fixture.release,
      },
    })),
  );
};

describe("normalizeRolloutPercentage", () => {
  it("defaults to 100 when rollout is omitted", () => {
    expect(normalizeRolloutPercentage(undefined)).toBe(100);
  });

  it("accepts string and number inputs between 0 and 100", () => {
    expect(normalizeRolloutPercentage("0")).toBe(0);
    expect(normalizeRolloutPercentage(55)).toBe(55);
    expect(normalizeRolloutPercentage("100")).toBe(100);
  });

  it("rejects rollout values outside the allowed range", () => {
    expect(() => normalizeRolloutPercentage("-1")).toThrow(
      "Rollout percentage must be an integer between 0 and 100",
    );
    expect(() => normalizeRolloutPercentage("101")).toThrow(
      "Rollout percentage must be an integer between 0 and 100",
    );
    expect(() => normalizeRolloutPercentage("12.5")).toThrow(
      "Rollout percentage must be an integer between 0 and 100",
    );
  });
});

describe("getRolloutCohortCountFromPercentage", () => {
  it("maps rollout percentages to 1..1000 cohort counts", () => {
    expect(getRolloutCohortCountFromPercentage(0)).toBe(0);
    expect(getRolloutCohortCountFromPercentage(55)).toBe(550);
    expect(getRolloutCohortCountFromPercentage(100)).toBe(1000);
  });
});

describe("normalizePatchMaxBaseBundles", () => {
  it("defaults to 3 when maxBaseBundles is omitted", () => {
    expect(normalizePatchMaxBaseBundles(undefined)).toBe(3);
  });

  it("accepts positive integer values", () => {
    expect(normalizePatchMaxBaseBundles(1)).toBe(1);
    expect(normalizePatchMaxBaseBundles(5)).toBe(5);
    expect(normalizePatchMaxBaseBundles(6)).toBe(6);
  });

  it("rejects non-positive or non-integer values", () => {
    expect(() => normalizePatchMaxBaseBundles(0)).toThrow(
      "Patch maxBaseBundles must be a positive integer",
    );
    expect(() => normalizePatchMaxBaseBundles(2.5)).toThrow(
      "Patch maxBaseBundles must be a positive integer",
    );
  });
});

describe("deploy rollout wiring", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    databaseHarness.reset();
    vi.mocked(open).mockReset();
    vi.mocked(openConsole).mockReset();
    vi.mocked(isPortReachable).mockResolvedValue(false);
    mockCli.p.confirm.mockResolvedValue(false);

    mockCli.getCwd.mockReturnValue("/mock/cwd");
    mockCli.appendToProjectRootGitignore.mockReturnValue(false);
    mockCli.p.isCancel.mockReturnValue(false);
    mockCli.p.spinner.mockReturnValue({
      error: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    });
    mockCli.p.tasks.mockImplementation(async (tasks) => {
      for (const task of tasks) {
        await task.task();
      }
    });

    mockBuildAdapter.build.mockResolvedValue({
      buildPath: "/mock/build",
      bundleId: "bundle-123",
      stdout: null,
    });
    mockBuildAdapter.nativeBuild = { fingerprint: vi.fn() };
    mockStorageAdapter.put.mockImplementation(async ({ key }) => ({
      storageUri: `s3://bundles/${key}`,
    }));
    mockStorageAdapter.exists.mockResolvedValue({ exists: false });
    mockServer.createBundleDiff.mockResolvedValue({
      id: "bundle-123",
    });
    mockCli.prepareBundleSigning.mockResolvedValue(null);
    mockCli.createTarBrTargetFiles.mockReset().mockResolvedValue({
      downloadFileHash: "d".repeat(64),
      downloadByteSize: 100,
      tarByteSize: 2048,
    });

    mockCli.loadConfig.mockResolvedValue({
      build: async () => mockBuildAdapter,
      database: harnessDatabase,
      fingerprint: {},
      patch: {
        enabled: true,
        maxBaseBundles: 3,
      },
      storage: mockStorageAdapter,
      updateStrategy: "appVersion",
    });
    mockLoadServer.mockResolvedValue(
      testServer({ database: harnessDatabase, storage: mockStorageAdapter }),
    );

    vi.mocked(validateSigningConfig).mockResolvedValue({
      isValid: true,
      issues: [],
      nativePublicKeys: {
        android: { exists: false, paths: [] },
        ios: { exists: false, paths: [] },
      },
      signingEnabled: false,
    });
    vi.mocked(getLatestGitCommit).mockResolvedValue({
      id: () => "git-hash",
      summary: () => "git summary",
    } as Awaited<ReturnType<typeof getLatestGitCommit>>);
    vi.mocked(getDefaultTargetAppVersion).mockResolvedValue({
      version: null,
      candidates: [],
    });
    vi.mocked(getNativeAppVersion).mockResolvedValue("1.0");
    mockCli.getStorageFileByteSize.mockResolvedValue(4);
    vi.mocked(createBundleManifest).mockImplementation(
      async ({ bundleId, targetFiles }) => ({
        assets: Object.fromEntries(
          targetFiles.map((targetFile) => [
            targetFile.name,
            {
              fileHash: LOGICAL_FILE_HASH,
            },
          ]),
        ),
        bundleId,
      }),
    );
    vi.mocked(writeBundleManifestFile).mockResolvedValue(
      "/mock/build/manifest.json",
    );
    vi.mocked(getBundleZipTargets).mockResolvedValue([
      {
        name: "index.bundle",
        path: "/mock/build/index.bundle",
      },
    ]);
    vi.mocked(getFileHashFromFile).mockResolvedValue(TRANSFER_FILE_HASH);

    vi.mocked(fs.existsSync).mockReturnValue(true);
    vi.mocked(fs.promises.mkdir).mockResolvedValue(undefined);
    vi.mocked(fs.promises.copyFile).mockResolvedValue(undefined);
    vi.mocked(fs.promises.readFile).mockResolvedValue(Buffer.from("bundle"));
    vi.mocked(fs.promises.readdir).mockResolvedValue([
      "index.bundle",
    ] as unknown as Awaited<ReturnType<typeof fs.promises.readdir>>);
    vi.mocked(fs.promises.rm).mockResolvedValue(undefined);
    vi.mocked(fs.promises.writeFile).mockResolvedValue(undefined);
    vi.mocked(fs.statSync).mockReturnValue({
      isDirectory: () => false,
    } as ReturnType<typeof fs.statSync>);
  });

  it("stores rolloutCohortCount=1000 when deploy options omit rollout", async () => {
    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.0.x",
    });

    expect((await databaseHarness.releases())[0]).toMatchObject({
      rollout_cohort_count: 1000,
    });
  });

  it("stores an explicit rolloutCohortCount on the created bundle", async () => {
    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      rollout: 0,
      targetAppVersion: "1.0.x",
    });

    expect((await databaseHarness.releases())[0]).toMatchObject({
      rollout_cohort_count: 0,
    });
  });

  it("converts rollout percentages to rollout cohort counts before storing", async () => {
    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      rollout: 55,
      targetAppVersion: "1.0.x",
    });

    expect((await databaseHarness.releases())[0]).toMatchObject({
      rollout_cohort_count: 550,
    });
  });

  it("prints the committed update ID, matching the console and runtime, and its label", async () => {
    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.0.x",
    });

    expect(mockCli.p.note).toHaveBeenCalledWith(
      "Platform: iOS\nChannel: production\nRollout: 100%\nTarget app version: >=1.0.0 <1.1.0-0",
      "Deployment",
    );
    const release = (await databaseHarness.releases())[0]!;
    const catalog = await databaseHarness.core.getReleaseCatalogRow(
      release.scope_key,
    );
    const summary = mockCli.p.outro.mock.calls[0]?.[0];
    expect(release.id).not.toBe(release.bundle_id);
    expect(summary).toContain("Deployment successful");
    expect(summary).toMatch(/^ID {2,}/mu);
    expect(summary).toMatch(/^Label {2,}v1$/mu);
    expect(summary).toContain(release.id);
    expect(summary).not.toContain("Release ID");
    expect(summary).not.toContain("Bundle ID");
    expect(summary).not.toContain("bundle-123");
    expect(summary).not.toContain(catalog!.catalog_id);
    expect(summary).not.toContain(release.scope_key);
    expect(summary).not.toContain("Generation");
    expect(summary.match(new RegExp(release.id, "g"))).toHaveLength(1);
    expect(mockCli.p.log.message).not.toHaveBeenCalled();
    expect(mockCli.p.outro).toHaveBeenCalledWith(
      `Deployment successful\nID     ${release.id}\nLabel  v1`,
    );
  });

  it.each([true, false])(
    "opens the committed update in the console (already running: %s)",
    async (alreadyRunning) => {
      vi.mocked(getConsolePort).mockResolvedValue(3000);
      vi.mocked(isPortReachable).mockResolvedValue(alreadyRunning);
      mockCli.p.confirm.mockResolvedValue(true);
      vi.mocked(openConsole).mockImplementation(async (port, onListening) => {
        onListening?.({ port, session: "run-session" });
      });
      vi.mocked(open).mockResolvedValue({} as Awaited<ReturnType<typeof open>>);

      await deploy({
        channel: "production",
        forceUpdate: false,
        interactive: true,
        platform: "ios",
        targetAppVersion: "1.0.x",
      });

      const release = (await databaseHarness.releases())[0]!;
      expect(open).toHaveBeenCalledOnce();
      expect(databaseHarness.deploy.mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(open).mock.invocationCallOrder[0]!,
      );
      const url = new URL(vi.mocked(open).mock.calls[0]![0]);
      expect(url.origin).toBe("http://localhost:3000");
      // A console it starts opens with that run's session; one already
      // running opens with the session the browser holds.
      expect(Object.fromEntries(url.searchParams)).toEqual({
        platform: "ios",
        releaseId: release.id,
        ...(alreadyRunning ? {} : { "hot-updater-session": "run-session" }),
      });
      expect(mockCli.p.note).toHaveBeenCalledWith(
        "Console: http://localhost:3000",
      );
      const userOutput = [
        ...mockCli.p.note.mock.calls.flat(),
        ...mockCli.p.log.message.mock.calls.flat(),
        ...mockCli.p.outro.mock.calls.flat(),
      ].join("\n");
      expect(userOutput.match(new RegExp(release.id, "g"))).toHaveLength(1);
      expect(openConsole).toHaveBeenCalledTimes(alreadyRunning ? 0 : 1);
    },
  );

  it("does not open the console or announce success after a failed interactive commit", async () => {
    databaseHarness.deploy.mockRejectedValueOnce(new Error("commit failed"));
    const exit = vi.spyOn(process, "exit").mockImplementationOnce(() => {
      throw new Error("process.exit");
    });
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(
        deploy({
          channel: "production",
          forceUpdate: false,
          interactive: true,
          platform: "ios",
          targetAppVersion: "1.0.x",
        }),
      ).rejects.toThrow("process.exit");
      expect(exit).toHaveBeenCalledWith(1);
      expect(await databaseHarness.releases()).toEqual([]);
      expect(getConsolePort).not.toHaveBeenCalled();
      expect(openConsole).not.toHaveBeenCalled();
      expect(open).not.toHaveBeenCalled();
      expect(mockCli.p.log.message).not.toHaveBeenCalled();
      expect(mockCli.p.outro).not.toHaveBeenCalled();
    } finally {
      exit.mockRestore();
      errorLog.mockRestore();
    }
  });

  it("deploys both platforms sequentially when platform is omitted", async () => {
    mockBuildAdapter.build.mockImplementation(async ({ platform }) => ({
      buildPath: "/mock/build",
      bundleId: platform === "ios" ? "bundle-ios" : "bundle-android",
      stdout: null,
    }));

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      targetAppVersion: "1.0.x",
    });

    expect(printBanner).toHaveBeenCalledTimes(1);
    // One server, from the first platform's config, for both platforms.
    expect(mockLoadServer).toHaveBeenCalledOnce();
    expect(mockLoadServer).toHaveBeenCalledWith(
      expect.objectContaining({ database: harnessDatabase }),
    );
    expect(mockBuildAdapter.build.mock.calls).toEqual([
      [{ platform: "ios" }],
      [{ platform: "android" }],
    ]);
    expect(mockCli.p.note).toHaveBeenNthCalledWith(
      1,
      "Platform: Both (iOS, Android)\nChannel: production\nRollout: 100%\nTarget app version: >=1.0.0 <1.1.0-0",
      "Deployment",
    );
    expect(mockCli.p.log.step).toHaveBeenNthCalledWith(
      1,
      "Deployment (iOS 1/2) • production",
    );
    expect(mockCli.p.log.step).toHaveBeenNthCalledWith(
      2,
      "Deployment (Android 2/2) • production",
    );
    const releases = await databaseHarness.releases();
    for (const [platform, platformName, bundleId] of [
      ["ios", "iOS", "bundle-ios"],
      ["android", "Android", "bundle-android"],
    ] as const) {
      const release = releases.find(
        (candidate) =>
          candidate.platform === platform && candidate.bundle_id === bundleId,
      );
      expect(release).toBeDefined();
      const catalog = await databaseHarness.core.getReleaseCatalogRow(
        release!.scope_key,
      );
      const summary = mockCli.p.outro.mock.calls[0]?.[0];
      expect(summary).toContain(release!.id);
      expect(summary).not.toContain(bundleId);
      expect(summary).toContain(`${platformName} ID  `);
      expect(summary).not.toContain("Authority ID");
      expect(summary).not.toContain("Catalog ID");
      expect(summary).not.toContain(catalog!.catalog_id);
      expect(summary).not.toContain(release!.scope_key);
      expect(summary).not.toContain("Generation");
    }
    expect(mockCli.p.log.message).not.toHaveBeenCalled();
    expect(mockCli.p.outro).toHaveBeenCalledWith(
      `Deployment successful\niOS ID         ${releases.find(({ platform }) => platform === "ios")!.id}\niOS label      v1\nAndroid ID     ${releases.find(({ platform }) => platform === "android")!.id}\nAndroid label  v1`,
    );
    expect(
      (await databaseHarness.bundles()).map(({ id }) => id).sort(),
    ).toEqual(["bundle-android", "bundle-ios"]);
    expect(await databaseHarness.core.listChannels()).toEqual([
      expect.objectContaining({
        name: "production",
      }),
    ]);
    expect(databaseHarness.deploy).toHaveBeenCalledTimes(1);
    expect(databaseHarness.deploy.mock.calls[0]![0]).toHaveLength(2);
  });

  it("warns once a run, for both platforms, that bundles without signing are unsigned", async () => {
    mockBuildAdapter.build.mockImplementation(async ({ platform }) => ({
      buildPath: "/mock/build",
      bundleId: platform === "ios" ? "bundle-ios" : "bundle-android",
      stdout: null,
    }));

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      targetAppVersion: "1.0.x",
    });

    const unsigned = mockCli.p.log.warn.mock.calls.filter(([message]) =>
      String(message).startsWith("Bundles are unsigned."),
    );
    expect(unsigned).toEqual([
      [
        "Bundles are unsigned.\nTo sign them, run: npx hot-updater secrets issue bundle-signing-key",
      ],
    ]);
    expect(mockBuildAdapter.build).toHaveBeenCalledTimes(2);
  });

  it("refuses a signing adapter before it connects or builds, never deploying unsigned", async () => {
    mockCli.loadConfig.mockResolvedValue({
      build: async () => mockBuildAdapter,
      database: harnessDatabase,
      fingerprint: {},
      patch: { enabled: true, maxBaseBundles: 3 },
      signing: { name: "awsKmsSigning", getPublicKey: vi.fn(), sign: vi.fn() },
      storage: mockStorageAdapter,
      updateStrategy: "appVersion",
    });
    const exit = vi.spyOn(process, "exit").mockImplementationOnce(() => {
      throw new Error("process.exit");
    });

    try {
      await expect(
        deploy({
          channel: "production",
          forceUpdate: false,
          interactive: false,
          targetAppVersion: "1.0.x",
        }),
      ).rejects.toThrow("process.exit");

      expect(exit).toHaveBeenCalledWith(1);
      expect(mockCli.p.log.error.mock.calls).toEqual([
        [
          'signing takes secret("bundle-signing-key").\nStore your key: npx hot-updater secrets put bundle-signing-key <key.pem>',
        ],
        ["Deployment blocked. Fix the signing configuration and try again."],
      ]);
      expect(mockLoadServer).not.toHaveBeenCalled();
      expect(mockCli.prepareBundleSigning).not.toHaveBeenCalled();
      expect(mockBuildAdapter.build).not.toHaveBeenCalled();
      expect(mockStorageAdapter.put).not.toHaveBeenCalled();
    } finally {
      exit.mockRestore();
    }
  });

  it.each([
    ["enabled: false", { enabled: false }],
    ["the shorthand", secret("bundle-signing-key")],
  ])("says nothing about unsigned bundles for %s", async (_label, signing) => {
    mockCli.loadConfig.mockResolvedValue({
      build: async () => mockBuildAdapter,
      database: harnessDatabase,
      fingerprint: {},
      patch: { enabled: true, maxBaseBundles: 3 },
      signing,
      storage: mockStorageAdapter,
      updateStrategy: "appVersion",
    });

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.0.x",
    });

    expect(mockCli.p.log.warn).not.toHaveBeenCalledWith(
      expect.stringContaining("Bundles are unsigned."),
    );
  });

  it("persists neither platform when core refuses the two-platform deployment", async () => {
    const refusal = new Error("The deployment does not fit in one write.");
    const deployCall = vi.fn(async (): Promise<never> => {
      throw refusal;
    });
    const refusingDatabase: EngineDatabase & {
      readonly core: HotUpdaterCoreApi;
    } = {
      ...harnessDatabase,
      core: { ...databaseHarness.core, deploy: deployCall },
    };
    mockLoadServer.mockResolvedValue(
      testServer({ database: refusingDatabase, storage: mockStorageAdapter }),
    );
    mockBuildAdapter.build.mockImplementation(async ({ platform }) => ({
      buildPath: "/mock/build",
      bundleId: platform === "ios" ? "bundle-ios" : "bundle-android",
      stdout: null,
    }));

    const deployment = deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      targetAppVersion: "1.0.x",
    });

    await expect(deployment).rejects.toBe(refusal);
    expect(mockBuildAdapter.build).toHaveBeenCalledTimes(2);
    expect(mockStorageAdapter.put).toHaveBeenCalled();
    expect(deployCall).toHaveBeenCalledOnce();
    expect(await databaseHarness.bundles()).toEqual([]);
    expect(await databaseHarness.releases()).toEqual([]);
    expect(refusingDatabase.dispose).toHaveBeenCalledOnce();
  });

  it.each([
    new ReleaseCatalogMutationError(
      "CATALOG_FROM_LATER_RELEASE",
      'The ios release catalog of channel "production" was written by a later Hot Updater.\nUpgrade hot-updater, then try again.',
    ),
    new ReleaseCatalogCompilationError(
      "CATALOG_OVERSIZE",
      'The ios release catalog of channel "production" would be over its 256 KiB limit.\nDisable or delete old bundles on that channel, then try again.',
    ),
  ])(
    "ends a two-platform deployment core refuses in its own words with that message, without a stack: $code",
    async (refusal) => {
      const refusingDatabase: EngineDatabase & {
        readonly core: HotUpdaterCoreApi;
      } = {
        ...harnessDatabase,
        core: {
          ...databaseHarness.core,
          deploy: async () => {
            throw refusal;
          },
        },
      };
      mockLoadServer.mockResolvedValue(
        testServer({ database: refusingDatabase, storage: mockStorageAdapter }),
      );
      mockBuildAdapter.build.mockImplementation(async ({ platform }) => ({
        buildPath: "/mock/build",
        bundleId: platform === "ios" ? "bundle-ios" : "bundle-android",
        stdout: null,
      }));

      try {
        await expect(
          deploy({
            channel: "production",
            forceUpdate: false,
            interactive: false,
            targetAppVersion: "1.0.x",
          }),
        ).resolves.toBeUndefined();
        expect(process.exitCode).toBe(1);
      } finally {
        process.exitCode = undefined;
      }
      expect(mockCli.p.log.error).toHaveBeenCalledWith(refusal.message);
      expect(mockCli.p.outro).not.toHaveBeenCalled();
      expect(await databaseHarness.releases()).toEqual([]);
      expect(refusingDatabase.dispose).toHaveBeenCalledOnce();
    },
  );

  it("rejects platforms whose configs name different databases before building, and closes them", async () => {
    const databases = {
      ios: {
        name: "ios-database",
        adapter: createMemoryAdapter(),
        dispose: vi.fn(async () => {}),
      },
      android: {
        name: "android-database",
        adapter: createMemoryAdapter(),
        dispose: vi.fn(async () => {}),
      },
    } satisfies Record<Platform, EngineDatabase>;
    mockCli.loadConfig.mockImplementation(
      async ({ platform }: { platform: Platform }) => ({
        build: async () => mockBuildAdapter,
        database: databases[platform],
        fingerprint: {},
        patch: {
          enabled: true,
          maxBaseBundles: 3,
        },
        storage: mockStorageAdapter,
        updateStrategy: "appVersion",
      }),
    );

    const deployment = deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      targetAppVersion: "1.0.x",
    });

    await expect(deployment).rejects.toThrow(
      "Deploying multiple platforms requires a shared database configuration.",
    );
    expect(mockLoadServer).not.toHaveBeenCalled();
    expect(mockBuildAdapter.build).not.toHaveBeenCalled();
    expect(mockStorageAdapter.put).not.toHaveBeenCalled();
    expect(databases.ios.dispose).toHaveBeenCalledOnce();
    expect(databases.android.dispose).toHaveBeenCalledOnce();
  });

  it("refuses platforms that upload to different storage before building, and closes the database", async () => {
    const database = {
      name: "shared-database",
      adapter: createMemoryAdapter(),
      dispose: vi.fn(async () => {}),
    } satisfies EngineDatabase;
    const storages = {
      ios: { ...mockStorageAdapter, name: "ios-storage" },
      android: { ...mockStorageAdapter, name: "android-storage" },
    };
    mockCli.loadConfig.mockImplementation(
      async ({ platform }: { platform: Platform }) => ({
        build: async () => mockBuildAdapter,
        database,
        fingerprint: {},
        patch: {
          enabled: true,
          maxBaseBundles: 3,
        },
        storage: storages[platform],
        updateStrategy: "appVersion",
      }),
    );

    const deployment = deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      targetAppVersion: "1.0.x",
    });

    await expect(deployment).rejects.toThrow(
      "Deploying multiple platforms requires a shared storage configuration.",
    );
    expect(mockLoadServer).not.toHaveBeenCalled();
    expect(mockBuildAdapter.build).not.toHaveBeenCalled();
    expect(database.dispose).toHaveBeenCalledOnce();
  });

  it("stops before building when the config names no storage", async () => {
    // loadServer refuses the config, and closes its database.
    mockLoadServer.mockRejectedValue(
      new Error(
        "Set storage in hot-updater.config.ts: where the CLI uploads bundles, such as r2Storage(...).",
      ),
    );

    await expect(
      deploy({
        channel: "production",
        forceUpdate: false,
        interactive: false,
        platform: "ios",
        targetAppVersion: "1.0.x",
      }),
    ).rejects.toThrow(
      "Set storage in hot-updater.config.ts: where the CLI uploads bundles, such as r2Storage(...).",
    );
    expect(mockBuildAdapter.build).not.toHaveBeenCalled();
    expect(databaseHarness.deploy).not.toHaveBeenCalled();
  });

  it("deploys a single platform in one core call, after the schema check", async () => {
    const ready = vi.spyOn(databaseHarness.core, "ready");
    try {
      await deploy({
        channel: "production",
        forceUpdate: false,
        interactive: false,
        platform: "ios",
        targetAppVersion: "1.0.x",
      });

      expect(databaseHarness.deploy).toHaveBeenCalledOnce();
      expect(databaseHarness.deploy.mock.calls[0]![0]).toHaveLength(1);
      expect(ready).toHaveBeenCalledOnce();
      expect(ready.mock.invocationCallOrder[0]).toBeLessThan(
        mockBuildAdapter.build.mock.invocationCallOrder[0]!,
      );
    } finally {
      ready.mockRestore();
    }
  });

  it("stops before building when the database needs migrations", async () => {
    const ready = vi
      .spyOn(databaseHarness.core, "ready")
      .mockRejectedValueOnce(new Error("Run `hot-updater db migrate`."));
    try {
      await expect(
        deploy({
          channel: "production",
          forceUpdate: false,
          interactive: false,
          platform: "ios",
          targetAppVersion: "1.0.x",
        }),
      ).rejects.toThrow("Run `hot-updater db migrate`.");

      expect(mockBuildAdapter.build).not.toHaveBeenCalled();
      expect(mockStorageAdapter.put).not.toHaveBeenCalled();
      expect(databaseHarness.deploy).not.toHaveBeenCalled();
      expect(databaseHarness.dispose).toHaveBeenCalledOnce();
    } finally {
      ready.mockRestore();
    }
  });

  it("does not print deployment success when the database commit fails", async () => {
    const commitError = new Error("commit failed");
    const failingDatabase: EngineDatabase & {
      readonly core: HotUpdaterCoreApi;
    } = {
      ...harnessDatabase,
      core: {
        ...databaseHarness.core,
        deploy: async () => {
          throw commitError;
        },
      },
    };
    mockLoadServer.mockResolvedValue(
      testServer({ database: failingDatabase, storage: mockStorageAdapter }),
    );
    mockBuildAdapter.build.mockImplementation(async ({ platform }) => ({
      buildPath: "/mock/build",
      bundleId: platform === "ios" ? "bundle-ios" : "bundle-android",
      stdout: null,
    }));

    const deployment = deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      targetAppVersion: "1.0.x",
    });

    await expect(deployment).rejects.toBe(commitError);
    expect(mockCli.p.log.success).not.toHaveBeenCalled();
    expect(mockCli.p.outro).not.toHaveBeenCalled();
  });

  it("runs deployment side effects once when core retries the deployment internally", async () => {
    let commitAttemptCount = 0;
    const retryingDatabase: EngineDatabase & {
      readonly core: HotUpdaterCoreApi;
    } = {
      ...harnessDatabase,
      core: {
        ...databaseHarness.core,
        deploy: async (deployments: readonly Deployment[]) => {
          commitAttemptCount += 2;
          return databaseHarness.core.deploy(deployments);
        },
      },
    };
    mockLoadServer.mockResolvedValue(
      testServer({ database: retryingDatabase, storage: mockStorageAdapter }),
    );
    mockBuildAdapter.build.mockImplementation(async ({ platform }) => ({
      buildPath: "/mock/build",
      bundleId: platform === "ios" ? "bundle-ios" : "bundle-android",
      stdout: null,
    }));

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      targetAppVersion: "1.0.x",
    });

    expect(commitAttemptCount).toBe(2);
    expect(mockBuildAdapter.build).toHaveBeenCalledTimes(2);
    expect(mockStorageAdapter.put).toHaveBeenCalledTimes(6);
    expect(mockCli.p.log.message).not.toHaveBeenCalled();
    expect(mockCli.p.outro).toHaveBeenCalledTimes(1);
    expect(mockCli.p.outro).toHaveBeenCalledWith(
      expect.stringContaining("Deployment successful"),
    );
    expect(
      (await databaseHarness.bundles()).map(({ id }) => id).sort(),
    ).toEqual(["bundle-android", "bundle-ios"]);
  });

  it("renders build stdout in a note instead of raw task output", async () => {
    mockBuildAdapter.build.mockResolvedValue({
      buildPath: "/mock/build",
      bundleId: "bundle-123",
      stdout: "LLVM\nHermes",
    });

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.0.x",
    });

    expect(mockCli.toolOutput.note).toHaveBeenCalledWith(
      "LLVM\nHermes",
      "Build Output",
    );
  });

  it("uploads manifest artifacts and stores manifest metadata on the bundle", async () => {
    mockStorageAdapter.put.mockImplementation(async ({ key }) => {
      return {
        storageUri: `s3://bundles/${key}`,
      };
    });

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.0.x",
    });

    expect(mockStorageAdapter.put).toHaveBeenCalledTimes(3);
    expect(mockStorageAdapter.put.mock.calls[0]?.[0].key).toBe(
      "bundles/bundle-123/bundle.tar.br",
    );
    expect(mockCli.createTarBrTargetFiles).toHaveBeenCalledWith({
      outfile: "/mock/cwd/.hot-updater/output/bundle.tar.br",
      targetFiles: [{ path: "/mock/build/index.bundle", name: "index.bundle" }],
    });
    expect((await databaseHarness.bundles())[0]).toMatchObject({
      assetBaseStorageUri: "s3://bundles/assets",
      manifestFileHash: TRANSFER_FILE_HASH,
      manifestStorageUri: "s3://bundles/bundles/bundle-123/manifest.json",
      metadata: {
        app_version: "1.0",
        build_adapter: mockBuildAdapter.name,
      },
    });
  });

  it("keeps the build adapter when a bundle has no native app version", async () => {
    vi.mocked(getNativeAppVersion).mockResolvedValue(null);

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "android",
      targetAppVersion: "1.0.x",
    });

    expect((await databaseHarness.bundles())[0]?.metadata).toEqual({
      build_adapter: mockBuildAdapter.name,
    });
  });

  it.each(["generation", "upload"])(
    "does not publish a Bundle when archive %s fails",
    async (phase) => {
      if (phase === "generation") {
        mockCli.createTarBrTargetFiles.mockRejectedValueOnce(
          new Error("archive generation failed"),
        );
      } else {
        mockStorageAdapter.put.mockImplementation(async ({ key }) => {
          if (key.endsWith("bundle.tar.br"))
            throw new Error("archive upload failed");
          return { storageUri: `s3://bundles/${key}` };
        });
      }
      await expect(
        deploy({
          channel: "production",
          forceUpdate: false,
          interactive: false,
          platform: "ios",
          targetAppVersion: "1.0.x",
        }),
      ).rejects.toThrow("process.exit unexpectedly called");
      expect(await databaseHarness.bundles()).toEqual([]);
      expect(databaseHarness.deploy).not.toHaveBeenCalled();
      expect(mockServer.createBundleDiff).not.toHaveBeenCalled();
    },
  );

  it("preserves canonical special-character base segments in derived asset URIs", async () => {
    mockStorageAdapter.put.mockImplementation(async ({ key }) => ({
      storageUri: createStorageUri({
        protocol: "s3",
        bucket: "bundles",
        key: `release root#100%/${key}`,
      }),
    }));

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.0.x",
    });

    expect((await databaseHarness.bundles())[0]).toMatchObject({
      assetBaseStorageUri: "s3://bundles/release%20root%23100%25/assets",
      manifestStorageUri:
        "s3://bundles/release%20root%23100%25/bundles/bundle-123/manifest.json",
    });
    expect(mockStorageAdapter.exists).toHaveBeenCalledWith({
      storageUri: `s3://bundles/release%20root%23100%25/assets/sha256/aa/${LOGICAL_FILE_HASH}.bundle`,
    });
  });

  it("limits concurrent manifest asset uploads", async () => {
    const assetFiles = Array.from({ length: 20 }, (_, index) => ({
      name: `assets/file-${index}.png`,
      path: `/mock/build/assets/file-${index}.png`,
    }));
    let activeAssetUploads = 0;
    let maxActiveAssetUploads = 0;

    vi.mocked(getBundleZipTargets).mockResolvedValue(assetFiles);
    vi.mocked(createBundleManifest).mockImplementation(
      async ({ bundleId, targetFiles }) => ({
        assets: Object.fromEntries(
          targetFiles.map((targetFile, index) => [
            targetFile.name,
            {
              fileHash: (index + 1).toString(16).padStart(64, "0"),
            },
          ]),
        ),
        bundleId,
      }),
    );
    mockStorageAdapter.put.mockImplementation(async ({ key }) => {
      if (key.startsWith("assets/sha256/00/")) {
        activeAssetUploads += 1;
        maxActiveAssetUploads = Math.max(
          maxActiveAssetUploads,
          activeAssetUploads,
        );
        await new Promise((resolve) => setTimeout(resolve, 0));
        activeAssetUploads -= 1;
      }

      return {
        storageUri: `s3://bundles/${key}`,
      };
    });

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.0.x",
    });

    expect(mockStorageAdapter.put).toHaveBeenCalledTimes(22);
    expect(maxActiveAssetUploads).toBeGreaterThan(1);
    expect(maxActiveAssetUploads).toBeLessThanOrEqual(8);
  });

  it("deduplicates content-addressed asset uploads with the same object key", async () => {
    vi.mocked(getBundleZipTargets).mockResolvedValue([
      {
        name: "assets/src/logo.png",
        path: "/mock/build/assets/src/logo.png",
      },
      {
        name: "assets/src/logo-copy.png",
        path: "/mock/build/assets/src/logo-copy.png",
      },
    ]);

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.0.x",
    });

    expect(mockStorageAdapter.exists).toHaveBeenCalledTimes(1);
    expect(mockStorageAdapter.exists).toHaveBeenCalledWith({
      storageUri: `s3://bundles/assets/sha256/aa/${LOGICAL_FILE_HASH}.png`,
    });
    expect(mockStorageAdapter.put).toHaveBeenCalledTimes(3);
    expect(mockStorageAdapter.put).toHaveBeenCalledWith(
      expect.objectContaining({
        key: `assets/sha256/aa/${LOGICAL_FILE_HASH}.png`,
      }),
    );
  });

  it("skips content-addressed asset uploads that already exist", async () => {
    mockStorageAdapter.exists.mockImplementation(async ({ storageUri }) => ({
      exists:
        storageUri === `s3://bundles/assets/sha256/aa/${LOGICAL_FILE_HASH}.png`,
    }));
    vi.mocked(getBundleZipTargets).mockResolvedValue([
      {
        name: "assets/src/logo.png",
        path: "/mock/build/assets/src/logo.png",
      },
    ]);

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.0.x",
    });

    expect(mockStorageAdapter.exists).toHaveBeenCalledWith({
      storageUri: `s3://bundles/assets/sha256/aa/${LOGICAL_FILE_HASH}.png`,
    });
    expect(mockStorageAdapter.put).toHaveBeenCalledTimes(2);
    expect(mockStorageAdapter.put).not.toHaveBeenCalledWith(
      expect.objectContaining({
        key: `assets/sha256/aa/${LOGICAL_FILE_HASH}.png`,
      }),
    );
  });

  it("ignores deploy upload cache config and checks remote existence", async () => {
    mockCli.loadConfig.mockResolvedValue({
      build: async () => mockBuildAdapter,
      cacheDir: "node_modules/.hot-updater",
      fingerprint: {},
      patch: {
        enabled: true,
        maxBaseBundles: 3,
      },
      updateStrategy: "appVersion",
    });
    vi.mocked(getBundleZipTargets).mockResolvedValue([
      {
        name: "assets/src/logo.png",
        path: "/mock/build/assets/src/logo.png",
      },
    ]);

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.0.x",
    });

    expect(mockStorageAdapter.exists).toHaveBeenCalledWith({
      storageUri: `s3://bundles/assets/sha256/aa/${LOGICAL_FILE_HASH}.png`,
    });
    expect(fs.promises.readFile).not.toHaveBeenCalledWith(
      expect.stringContaining("deploy-upload-cache.json"),
      expect.anything(),
    );
    expect(fs.promises.writeFile).not.toHaveBeenCalledWith(
      expect.stringContaining("deploy-upload-cache.json"),
      expect.anything(),
    );
  });

  it("does not write a deploy upload cache when asset upload fails", async () => {
    mockStorageAdapter.put.mockImplementation(async ({ key }) => {
      if (key === `assets/sha256/aa/${LOGICAL_FILE_HASH}.png`) {
        throw new Error("asset upload failed");
      }

      return { storageUri: `s3://bundles/${key}` };
    });
    vi.mocked(getBundleZipTargets).mockResolvedValue([
      {
        name: "assets/src/logo.png",
        path: "/mock/build/assets/src/logo.png",
      },
    ]);

    await expect(
      deploy({
        channel: "production",
        forceUpdate: false,
        interactive: false,
        platform: "ios",
        targetAppVersion: "1.0.x",
      }),
    ).rejects.toThrow("process.exit unexpectedly called");

    expect(mockCli.p.log.error).toHaveBeenCalledWith("asset upload failed");
    expect(fs.promises.writeFile).not.toHaveBeenCalledWith(
      expect.stringContaining("deploy-upload-cache.json"),
      expect.anything(),
    );
  });

  it("reports upload progress through 100%", async () => {
    const uploadMessages: string[] = [];

    mockCli.p.tasks.mockImplementation(async (tasks) => {
      for (const task of tasks) {
        await task.task((message: string) => {
          uploadMessages.push(message);
        });
      }
    });

    vi.mocked(getBundleZipTargets).mockResolvedValue([
      {
        name: "index.bundle",
        path: "/mock/build/index.bundle",
      },
      {
        name: "assets/src/logo.png",
        path: "/mock/build/assets/src/logo.png",
      },
    ]);

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.0.x",
    });

    expect(uploadMessages).toContain("Uploading 0% (0/4)");
    expect(uploadMessages).toContain("Uploading 25% (1/4)");
    expect(uploadMessages).toContain("Uploading 50% (2/4)");
    expect(uploadMessages).toContain("Uploading 100% (4/4)");
  });

  it("records the build adapter's native target in manifest.json and with the release", async () => {
    mockBuildAdapter.build.mockResolvedValue({
      buildPath: "/mock/build",
      bundleId: "bundle-123",
      stdout: null,
      nativeCompatibilityKey: "sha256:framework-a",
    });

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.0.x",
    });

    expect(createBundleManifest).toHaveBeenCalledWith(
      expect.objectContaining({ nativeCompatibilityKey: "sha256:framework-a" }),
    );
    expect((await databaseHarness.releases())[0]).toMatchObject({
      native_compatibility_key: "sha256:framework-a",
    });
  });

  it("records no native target for a build adapter that returns none", async () => {
    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.0.x",
    });

    expect(createBundleManifest).toHaveBeenCalledWith(
      expect.not.objectContaining({
        nativeCompatibilityKey: expect.anything(),
      }),
    );
    expect((await databaseHarness.releases())[0]).toMatchObject({
      native_compatibility_key: null,
    });
  });

  it("refuses a native target in another form before uploading anything", async () => {
    mockBuildAdapter.build.mockResolvedValue({
      buildPath: "/mock/build",
      bundleId: "bundle-123",
      stdout: null,
      nativeCompatibilityKey: "framework a",
    });

    const exit = vi.spyOn(process, "exit").mockImplementationOnce(() => {
      throw new Error("process.exit");
    });

    try {
      await expect(
        deploy({
          channel: "production",
          forceUpdate: false,
          interactive: false,
          platform: "ios",
          targetAppVersion: "1.0.x",
        }),
      ).rejects.toThrow("process.exit");

      expect(exit).toHaveBeenCalledWith(1);
      expect(mockStorageAdapter.put).not.toHaveBeenCalled();
      expect(await databaseHarness.releases()).toEqual([]);
    } finally {
      exit.mockRestore();
    }
  });

  it("uploads hermes bundle artifacts using the manifest filename", async () => {
    vi.mocked(getBundleZipTargets).mockResolvedValue([
      {
        name: "index.ios.bundle",
        path: "/mock/build/index.ios.bundle.hbc",
      },
      {
        name: "assets/src/logo.png",
        path: "/mock/build/assets/src/logo.png",
      },
    ]);

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.0.x",
    });

    expect(mockStorageAdapter.put).toHaveBeenCalledWith(
      expect.objectContaining({
        key: `assets/sha256/bb/${TRANSFER_FILE_HASH}.br`,
      }),
    );
    expect(mockStorageAdapter.put).toHaveBeenCalledWith(
      expect.objectContaining({
        key: `assets/sha256/aa/${LOGICAL_FILE_HASH}.png`,
      }),
    );
    expect(pipeline).toHaveBeenCalledTimes(1);
    expect(writeBundleManifestFile).toHaveBeenCalledWith({
      buildPath: "/mock/build",
      manifest: {
        archive: {
          downloadFileHash: "d".repeat(64),
          downloadByteSize: 100,
          tarByteSize: 2048,
        },
        assets: {
          "assets/src/logo.png": {
            downloadByteSize: 4,
            fileHash: LOGICAL_FILE_HASH,
          },
          "index.ios.bundle": {
            downloadByteSize: 4,
            downloadFileHash: TRANSFER_FILE_HASH,
            fileHash: LOGICAL_FILE_HASH,
          },
        },
        bundleId: "bundle-123",
      },
    });
  });

  it("does not create a nested spinner when signing is enabled", async () => {
    mockCli.loadConfig.mockResolvedValue({
      build: async () => mockBuildAdapter,
      fingerprint: {},
      patch: {
        enabled: true,
        maxBaseBundles: 3,
      },
      signing: mockSigning,
      updateStrategy: "appVersion",
    });
    mockBuildAdapter.build.mockResolvedValue({
      buildPath: "/mock/build",
      bundleId: "bundle-123",
      stdout: "LLVM\nHermes",
    });
    const signFileHash = vi.fn(async () => "signature");
    mockCli.prepareBundleSigning.mockResolvedValue({
      publicKey: "public-key",
      signFileHash,
    });

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.0.x",
    });

    expect(signFileHash).toHaveBeenCalledWith(TRANSFER_FILE_HASH);
    expect((await databaseHarness.bundles())[0]?.metadata?.build_adapter).toBe(
      mockBuildAdapter.name,
    );
    expect(validateSigningConfig).toHaveBeenCalledWith(expect.anything(), {
      expectedPublicKey: "public-key",
      platform: "ios",
    });
    expect(mockCli.p.spinner).not.toHaveBeenCalled();
    expect(mockCli.toolOutput.note).toHaveBeenCalledWith(
      "LLVM\nHermes",
      "Build Output",
    );
    expect(mockCli.p.log.success).toHaveBeenCalledWith(
      "✅ Bundle Signing Complete",
    );
    expect(mockCli.p.note).toHaveBeenCalledWith(
      "Platform: iOS\nChannel: production\nRollout: 100%\nTarget app version: >=1.0.0 <1.1.0-0",
      "Deployment",
    );

    const buildOutputOrder = mockCli.toolOutput.note.mock.calls.findIndex(
      ([message, title]) =>
        message === "LLVM\nHermes" && title === "Build Output",
    );
    const signingOrder = mockCli.p.log.success.mock.calls.findIndex(
      ([message]) => message === "✅ Bundle Signing Complete",
    );

    expect(buildOutputOrder).toBeGreaterThanOrEqual(0);
    expect(signingOrder).toBeGreaterThanOrEqual(0);
  });

  it("validates an Expo CNG trust anchor against the signing key", async () => {
    const getBundleSigningPublicKey = vi.fn(async () => ({
      publicKey: "expo-public-key",
    }));
    mockBuildAdapter.nativeBuild = { getBundleSigningPublicKey };
    mockCli.loadConfig.mockResolvedValue({
      build: async () => mockBuildAdapter,
      fingerprint: {},
      patch: { enabled: true, maxBaseBundles: 3 },
      signing: mockSigning,
      updateStrategy: "appVersion",
    });
    mockCli.prepareBundleSigning.mockResolvedValue({
      name: "provider",
      publicKey: "signing-public-key",
      signFileHash: vi.fn(async () => "signature"),
    });

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.0.x",
    });

    expect(getBundleSigningPublicKey).toHaveBeenCalledOnce();
    expect(validateSigningConfig).toHaveBeenCalledWith(expect.anything(), {
      expectedPublicKey: "signing-public-key",
      nativePublicKey: "expo-public-key",
      platform: "ios",
    });
  });

  it("fails before build or upload when the signing key cannot be read", async () => {
    mockCli.loadConfig.mockResolvedValue({
      build: async () => mockBuildAdapter,
      fingerprint: {},
      patch: {
        enabled: true,
        maxBaseBundles: 3,
      },
      signing: mockSigning,
      updateStrategy: "appVersion",
    });
    const reason =
      "Failed to load the bundle signing private key from privateKeyPath.";
    mockCli.prepareBundleSigning.mockRejectedValue(new Error(reason));
    const exit = vi.spyOn(process, "exit").mockImplementationOnce(() => {
      throw new Error("process.exit");
    });

    try {
      await expect(
        deploy({
          channel: "production",
          forceUpdate: false,
          interactive: false,
          platform: "ios",
          targetAppVersion: "1.0.x",
        }),
      ).rejects.toThrow("process.exit");

      // The reason is printed, not thrown past the CLI as a stack trace.
      expect(exit).toHaveBeenCalledWith(1);
      expect(mockCli.p.log.error).toHaveBeenCalledWith(reason);
      expect(mockCli.p.log.error).toHaveBeenLastCalledWith(
        "Deployment blocked. Fix the signing configuration and try again.",
      );
      expect(mockBuildAdapter.build).not.toHaveBeenCalled();
      expect(mockStorageAdapter.put).not.toHaveBeenCalled();
      expect(await databaseHarness.releases()).toEqual([]);
    } finally {
      exit.mockRestore();
    }
  });

  it("creates automatic partial update paths when patch generation is enabled", async () => {
    mockCli.loadConfig.mockResolvedValue({
      build: async () => mockBuildAdapter,
      fingerprint: {},
      patch: {
        enabled: true,
        maxBaseBundles: 2,
      },
      updateStrategy: "appVersion",
    });
    await mockGetBundlesWithFixtures([
      {
        bundle: { id: fixtureBundleId(121) },
        release: { targetAppVersion: "1.0.x" },
      },
      {
        bundle: { id: fixtureBundleId(122) },
        release: { targetAppVersion: "1.0.x" },
      },
    ]);

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.0.x",
    });

    expect(mockServer.createBundleDiff).toHaveBeenNthCalledWith(
      1,
      {
        baseBundleId: fixtureBundleId(122),
        bundleId: DEPLOY_BUNDLE_ID,
      },
      {
        core: harnessDatabase.core,
        signingPublicKey: null,
        storageAdapter: mockStorageAdapter,
      },
      {
        makePrimary: true,
      },
    );
    expect(mockServer.createBundleDiff).toHaveBeenNthCalledWith(
      2,
      {
        baseBundleId: fixtureBundleId(121),
        bundleId: DEPLOY_BUNDLE_ID,
      },
      {
        core: harnessDatabase.core,
        signingPublicKey: null,
        storageAdapter: mockStorageAdapter,
      },
      {
        makePrimary: false,
      },
    );
  });

  it("creates an automatic patch when target app versions are semver-compatible but not exact", async () => {
    mockCli.loadConfig.mockResolvedValue({
      build: async () => mockBuildAdapter,
      fingerprint: {},
      patch: {
        enabled: true,
        maxBaseBundles: 1,
      },
      updateStrategy: "appVersion",
    });
    await mockGetBundlesWithFixtures([
      {
        bundle: { id: fixtureBundleId(122) },
        release: { targetAppVersion: "1.1.0" },
      },
    ]);

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.1",
    });

    expect(mockServer.createBundleDiff).toHaveBeenCalledWith(
      {
        baseBundleId: fixtureBundleId(122),
        bundleId: DEPLOY_BUNDLE_ID,
      },
      {
        core: harnessDatabase.core,
        signingPublicKey: null,
        storageAdapter: mockStorageAdapter,
      },
      {
        makePrimary: true,
      },
    );
  });

  it("verifies automatic patch bases with the signing key's public key", async () => {
    mockCli.loadConfig.mockResolvedValue({
      build: async () => mockBuildAdapter,
      fingerprint: {},
      patch: {
        enabled: true,
        maxBaseBundles: 1,
      },
      signing: mockSigning,
      updateStrategy: "appVersion",
    });
    mockCli.prepareBundleSigning.mockResolvedValue({
      publicKey: "public-key",
      signFileHash: vi.fn(async () => "signature"),
    });
    await mockGetBundlesWithFixtures([
      {
        bundle: { id: fixtureBundleId(122) },
        release: { targetAppVersion: "1.1.0" },
      },
    ]);

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.1",
    });

    expect(mockServer.createBundleDiff).toHaveBeenCalledWith(
      {
        baseBundleId: fixtureBundleId(122),
        bundleId: DEPLOY_BUNDLE_ID,
      },
      {
        core: harnessDatabase.core,
        signingPublicKey: "public-key",
        storageAdapter: mockStorageAdapter,
      },
      {
        makePrimary: true,
      },
    );
  });

  it("does not create an automatic patch when a prerelease target is outside the base range", async () => {
    mockCli.loadConfig.mockResolvedValue({
      build: async () => mockBuildAdapter,
      fingerprint: {},
      patch: {
        enabled: true,
        maxBaseBundles: 1,
      },
      updateStrategy: "appVersion",
    });
    await mockGetBundlesWithFixtures([
      {
        bundle: { id: fixtureBundleId(122) },
        release: { targetAppVersion: "1.0.x" },
      },
    ]);

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.2.3-a",
    });

    expect(mockServer.createBundleDiff).not.toHaveBeenCalled();
  });

  it("creates automatic patches for a target spanning several minor lines", async () => {
    mockCli.loadConfig.mockResolvedValue({
      build: async () => mockBuildAdapter,
      fingerprint: {},
      patch: {
        enabled: true,
        maxBaseBundles: 2,
      },
      updateStrategy: "appVersion",
    });
    await mockGetBundlesWithFixtures([
      {
        bundle: { id: fixtureBundleId(120) },
        release: { targetAppVersion: "2.0.0" },
      },
      {
        bundle: { id: fixtureBundleId(121) },
        release: { targetAppVersion: "*" },
      },
      {
        bundle: { id: fixtureBundleId(122) },
        release: { targetAppVersion: "1.20.x" },
      },
    ]);

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.x",
    });

    expect(mockServer.createBundleDiff).toHaveBeenCalledTimes(2);
    expect(
      mockServer.createBundleDiff.mock.calls.map(([ids]) => ids.baseBundleId),
    ).toEqual([fixtureBundleId(122), fixtureBundleId(121)]);
  });

  it("builds and uploads a Nitro OTA with the selected adapter's fingerprint", async () => {
    const hash = { hash: "nitro-fingerprint", sources: [] };
    const provider = vi.fn(async () => hash);
    mockCli.loadConfig.mockResolvedValue({
      build: () => ({
        ...mockBuildAdapter,
        name: "nitro-ui",
        nativeBuild: { fingerprint: provider },
      }),
      fingerprint: {},
      patch: { enabled: false },
      updateStrategy: "fingerprint",
    });
    vi.mocked(nativeFingerprint).mockImplementationOnce((_cwd, options) =>
      options.provider!(options),
    );
    vi.mocked(readLocalFingerprint).mockResolvedValueOnce({
      ios: hash,
      android: hash,
    });
    vi.mocked(isFingerprintEquals).mockReturnValueOnce(true);

    await deploy({
      channel: "nitro-preview",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
    });

    expect(assertNativeSdkEmbedsFingerprint).toHaveBeenCalledWith(
      "/mock/cwd",
      expect.objectContaining({ adapter: "nitro-ui" }),
    );
    expect(provider).toHaveBeenCalledWith(
      expect.objectContaining({ platform: "ios" }),
    );
    expect(mockBuildAdapter.build).toHaveBeenCalledWith({ platform: "ios" });
    expect(mockStorageAdapter.put).toHaveBeenCalled();
    expect((await databaseHarness.releases())[0]).toMatchObject({
      fingerprint_hash: hash.hash,
    });
  });

  it("stops a Nitro fingerprint deploy before build or upload when the project has no fingerprint.json", async () => {
    const provider = vi.fn();
    mockCli.loadConfig.mockResolvedValue({
      build: () => ({
        ...mockBuildAdapter,
        name: "nitro-ui",
        nativeBuild: { fingerprint: provider },
      }),
      fingerprint: {},
      patch: { enabled: false },
      updateStrategy: "fingerprint",
    });
    vi.mocked(fs.existsSync).mockReturnValue(false);
    const exit = vi.spyOn(process, "exit").mockImplementationOnce(() => {
      throw new Error("process.exit");
    });
    try {
      await expect(
        deploy({
          channel: "nitro-preview",
          forceUpdate: false,
          interactive: false,
          platform: "android",
        }),
      ).rejects.toThrow("process.exit");
      expect(exit).toHaveBeenCalledWith(1);
      expect(mockCli.p.spinner().error).toHaveBeenCalledWith(
        expect.stringContaining("fingerprint.json not found"),
      );
      expect(nativeFingerprint).not.toHaveBeenCalled();
      expect(mockBuildAdapter.build).not.toHaveBeenCalled();
      expect(mockStorageAdapter.put).not.toHaveBeenCalled();
    } finally {
      exit.mockRestore();
    }
  });

  it("refuses a fingerprint deployment before building or uploading when the adapter opts out", async () => {
    mockBuildAdapter.nativeBuild = { allowDefaultFingerprint: false };
    mockCli.loadConfig.mockResolvedValue({
      build: () => mockBuildAdapter,
      fingerprint: {},
      patch: { enabled: false },
      updateStrategy: "fingerprint",
    });
    await expect(
      deploy({
        channel: "production",
        forceUpdate: false,
        interactive: false,
        platform: "ios",
      }),
    ).rejects.toThrow(/mock-build.*appVersion/);
    expect(nativeFingerprint).not.toHaveBeenCalled();
    expect(mockBuildAdapter.build).not.toHaveBeenCalled();
    expect(mockStorageAdapter.put).not.toHaveBeenCalled();
    expect(await databaseHarness.releases()).toEqual([]);
  });

  it("deploys an app version target for an adapter without fingerprint support", async () => {
    mockBuildAdapter.nativeBuild = { allowDefaultFingerprint: false };
    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.0.0",
    });
    expect(nativeFingerprint).not.toHaveBeenCalled();
    expect((await databaseHarness.releases())[0]).toMatchObject({
      target_app_version: "1.0.0",
      fingerprint_hash: null,
    });
  });

  it("finds automatic patch bases by fingerprint", async () => {
    mockCli.loadConfig.mockResolvedValue({
      build: async () => mockBuildAdapter,
      fingerprint: {},
      patch: {
        enabled: true,
        maxBaseBundles: 3,
      },
      updateStrategy: "fingerprint",
    });
    await mockGetBundlesWithFixtures([
      {
        bundle: { id: fixtureBundleId(122) },
        release: { fingerprintHash: "other-fingerprint" },
      },
      {
        bundle: { id: fixtureBundleId(121) },
        release: { fingerprintHash: "fingerprint-hash" },
      },
      {
        bundle: { id: fixtureBundleId(120) },
        release: { enabled: false, fingerprintHash: "fingerprint-hash" },
      },
    ]);
    const fingerprint = { hash: "fingerprint-hash", sources: [] };
    vi.mocked(nativeFingerprint).mockResolvedValueOnce(
      fingerprint as unknown as Awaited<ReturnType<typeof nativeFingerprint>>,
    );
    vi.mocked(readLocalFingerprint).mockResolvedValueOnce({
      android: fingerprint,
      ios: fingerprint,
    } as unknown as Awaited<ReturnType<typeof readLocalFingerprint>>);
    vi.mocked(isFingerprintEquals).mockReturnValueOnce(true);

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
    });

    expect(mockServer.createBundleDiff).toHaveBeenCalledOnce();
    expect(mockServer.createBundleDiff).toHaveBeenCalledWith(
      {
        baseBundleId: fixtureBundleId(121),
        bundleId: DEPLOY_BUNDLE_ID,
      },
      {
        core: harnessDatabase.core,
        signingPublicKey: null,
        storageAdapter: mockStorageAdapter,
      },
      {
        makePrimary: true,
      },
    );
  });

  /** Registers an iOS native build of the production channel. */
  const registerNativeBuild = (
    minBundleId: string,
    scope:
      | { fingerprintHash: string; appVersion: null }
      | { fingerprintHash: null; appVersion: string },
    {
      id = "01900000-0000-7000-8000-00000000b001",
      buildNumber,
      channel = "production",
      isSandbox,
      sandboxUrlScheme,
      sandboxAppId,
    }: {
      readonly id?: string;
      readonly buildNumber?: string;
      readonly sandboxUrlScheme?: string;
      readonly sandboxAppId?: string;
      readonly channel?: string;
      readonly isSandbox?: true;
    } = {},
  ) =>
    databaseHarness.core.registerNativeBuild({
      id,
      platform: "ios",
      channel,
      ...(isSandbox === undefined
        ? {}
        : { isSandbox, sandboxUrlScheme, sandboxAppId }),
      ...scope,
      minBundleId,
      gitCommitHash: null,
      buildKey: null,
      ...(buildNumber === undefined ? {} : { buildNumber }),
      artifact: {
        kind: "ipa",
        storageUri: "storage://native-builds/ios/b001/App.ipa",
        byteSize: 1_024,
      },
      embeddedBundle: {
        manifestStorageUri: `storage://artifacts/${minBundleId}/manifest.json`,
        manifestFileHash: "built-in-manifest-hash",
        assetBaseStorageUri: "storage://assets",
      },
    });

  const deployByFingerprint = async (channel = "production") => {
    const fingerprint = { hash: "fingerprint-hash", sources: [] };
    vi.mocked(nativeFingerprint).mockResolvedValueOnce(
      fingerprint as unknown as Awaited<ReturnType<typeof nativeFingerprint>>,
    );
    vi.mocked(readLocalFingerprint).mockResolvedValueOnce({
      android: fingerprint,
      ios: fingerprint,
    } as unknown as Awaited<ReturnType<typeof readLocalFingerprint>>);
    vi.mocked(isFingerprintEquals).mockReturnValueOnce(true);
    await deploy({
      channel,
      forceUpdate: false,
      interactive: false,
      platform: "ios",
    });
  };

  it("adds the registered native build's built-in bundle as a patch base", async () => {
    mockCli.loadConfig.mockResolvedValue({
      build: async () => mockBuildAdapter,
      fingerprint: {},
      patch: {
        enabled: true,
        maxBaseBundles: 1,
      },
      updateStrategy: "fingerprint",
    });
    await mockGetBundlesWithFixtures([
      {
        bundle: { id: fixtureBundleId(121) },
        release: { fingerprintHash: "fingerprint-hash" },
      },
    ]);
    await registerNativeBuild(fixtureBundleId(100), {
      fingerprintHash: "fingerprint-hash",
      appVersion: null,
    });

    await deployByFingerprint();

    // Beside the released bases, outside their limit.
    expect(
      mockServer.createBundleDiff.mock.calls.map(([ids, , options]) => [
        ids.baseBundleId,
        options,
      ]),
    ).toEqual([
      [fixtureBundleId(121), { makePrimary: true }],
      [fixtureBundleId(100), { makePrimary: false }],
    ]);
  });

  it("finds a built-in bundle by the exact app version its build compiled in", async () => {
    vi.mocked(getNativeAppVersion).mockResolvedValue("1.0.0");
    mockCli.loadConfig.mockResolvedValue({
      build: async () => mockBuildAdapter,
      fingerprint: {},
      patch: {
        enabled: true,
        maxBaseBundles: 3,
      },
      updateStrategy: "appVersion",
    });
    await mockGetBundlesWithFixtures([]);
    await registerNativeBuild(fixtureBundleId(100), {
      fingerprintHash: null,
      appVersion: "1.0.0",
    });

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.0.0",
    });

    expect(mockServer.createBundleDiff).toHaveBeenCalledOnce();
    expect(mockServer.createBundleDiff).toHaveBeenCalledWith(
      {
        baseBundleId: fixtureBundleId(100),
        bundleId: DEPLOY_BUNDLE_ID,
      },
      {
        core: harnessDatabase.core,
        signingPublicKey: null,
        storageAdapter: mockStorageAdapter,
      },
      {
        makePrimary: true,
      },
    );
  });

  it("verifies the built-in bundle base with the signing key's public key", async () => {
    vi.mocked(getNativeAppVersion).mockResolvedValue("1.0.0");
    mockCli.loadConfig.mockResolvedValue({
      build: async () => mockBuildAdapter,
      fingerprint: {},
      patch: {
        enabled: true,
        maxBaseBundles: 1,
      },
      signing: mockSigning,
      updateStrategy: "appVersion",
    });
    mockCli.prepareBundleSigning.mockResolvedValue({
      publicKey: "public-key",
      signFileHash: vi.fn(async () => "signature"),
    });
    await mockGetBundlesWithFixtures([]);
    await registerNativeBuild(fixtureBundleId(100), {
      fingerprintHash: null,
      appVersion: "1.0.0",
    });

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.0.0",
    });

    // A signed deploy checks the built-in bundle's manifest as it checks a
    // released base's: against its recorded hash, with the signer's key.
    expect(mockServer.createBundleDiff).toHaveBeenCalledOnce();
    expect(mockServer.createBundleDiff).toHaveBeenCalledWith(
      {
        baseBundleId: fixtureBundleId(100),
        bundleId: DEPLOY_BUNDLE_ID,
      },
      {
        core: harnessDatabase.core,
        signingPublicKey: "public-key",
        storageAdapter: mockStorageAdapter,
      },
      {
        makePrimary: true,
      },
    );
  });

  it("leaves out a built-in bundle newer than the deployed bundle", async () => {
    mockCli.loadConfig.mockResolvedValue({
      build: async () => mockBuildAdapter,
      fingerprint: {},
      patch: {
        enabled: true,
        maxBaseBundles: 3,
      },
      updateStrategy: "fingerprint",
    });
    await mockGetBundlesWithFixtures([]);
    await registerNativeBuild(fixtureBundleId(200), {
      fingerprintHash: "fingerprint-hash",
      appVersion: null,
    });

    await deployByFingerprint();

    expect(mockServer.createBundleDiff).not.toHaveBeenCalled();
  });

  describe("the built-in base", () => {
    const FINGERPRINT = {
      fingerprintHash: "fingerprint-hash",
      appVersion: null,
    } as const;
    const buildIdOf = (n: number) =>
      `01900000-0000-7000-8000-00000000b${String(n).padStart(3, "0")}`;
    const baseBundleIds = () =>
      mockServer.createBundleDiff.mock.calls.map(
        ([ids]) => ids.baseBundleId as string,
      );
    const printed = () =>
      mockCli.p.log.info.mock.calls.map(([line]) => String(line));
    /** What a normal deploy must not warn about: the base it did or didn't use. */
    const baseWarnings = () =>
      mockCli.p.log.warn.mock.calls
        .map(([line]) => String(line))
        .filter((line) => /built-in|native build|partial update/i.test(line));
    const configure = async (
      updateStrategy: "fingerprint" | "appVersion" = "fingerprint",
    ) => {
      mockCli.loadConfig.mockResolvedValue({
        build: async () => mockBuildAdapter,
        fingerprint: {},
        patch: { enabled: true, maxBaseBundles: 1 },
        updateStrategy,
      });
      await mockGetBundlesWithFixtures([]);
    };
    const deployTo = (targetAppVersion: string) =>
      deploy({
        channel: "production",
        forceUpdate: false,
        interactive: false,
        platform: "ios",
        targetAppVersion,
      });

    it("uses the marked build over a newer one in its scope, and says so", async () => {
      await configure();
      await registerNativeBuild(fixtureBundleId(100), FINGERPRINT, {
        id: buildIdOf(1),
        buildNumber: "66",
      });
      await registerNativeBuild(fixtureBundleId(101), FINGERPRINT, {
        id: buildIdOf(2),
        buildNumber: "67",
      });
      await databaseHarness.core.markNativeBuild(buildIdOf(1), {
        storeBuild: true,
      });

      await deployByFingerprint();

      expect(baseBundleIds()).toEqual([fixtureBundleId(100)]);
      expect(
        printed().filter((line) => line.includes("Built-in base")),
      ).toEqual([expect.stringMatching(/iOS 66 · store build/)]);
      expect(baseWarnings()).toEqual([]);
    });

    it("uses the newest build when none is marked, and says so", async () => {
      await configure();
      await registerNativeBuild(fixtureBundleId(100), FINGERPRINT, {
        id: buildIdOf(1),
        buildNumber: "66",
      });
      await registerNativeBuild(fixtureBundleId(101), FINGERPRINT, {
        id: buildIdOf(2),
        buildNumber: "67",
      });

      await deployByFingerprint();

      expect(baseBundleIds()).toEqual([fixtureBundleId(101)]);
      expect(
        printed().filter((line) => line.includes("Built-in base")),
      ).toEqual([expect.stringMatching(/iOS 67 · newest build/)]);
      expect(baseWarnings()).toEqual([]);
    });

    it("reads the mark once, and no newest build, when a mark serves the deploy", async () => {
      await configure();
      await registerNativeBuild(fixtureBundleId(100), FINGERPRINT);
      await databaseHarness.core.markNativeBuild(
        "01900000-0000-7000-8000-00000000b001",
        { storeBuild: true },
      );
      const findNativeBuild = vi.spyOn(databaseHarness.core, "findNativeBuild");

      try {
        await deployByFingerprint();
        expect(
          findNativeBuild.mock.calls.filter(
            ([, options]) => !options?.buildKey,
          ),
        ).toEqual([[expect.anything(), { storeBuild: true }]]);
      } finally {
        findNativeBuild.mockRestore();
      }
    });

    it("reads once more only when there is no mark", async () => {
      await configure();
      await registerNativeBuild(fixtureBundleId(100), FINGERPRINT);
      const findNativeBuild = vi.spyOn(databaseHarness.core, "findNativeBuild");

      try {
        await deployByFingerprint();
        expect(
          findNativeBuild.mock.calls.map(([, options]) => options),
        ).toEqual([
          { storeBuild: true },
          { builtInOlderThan: DEPLOY_BUNDLE_ID },
        ]);
      } finally {
        findNativeBuild.mockRestore();
      }
    });

    it("falls back to the newest usable build when the marked one is newer than the bundle", async () => {
      await configure();
      await registerNativeBuild(fixtureBundleId(100), FINGERPRINT, {
        id: buildIdOf(1),
      });
      await registerNativeBuild(fixtureBundleId(200), FINGERPRINT, {
        id: buildIdOf(2),
      });
      await databaseHarness.core.markNativeBuild(buildIdOf(2), {
        storeBuild: true,
      });

      await deployByFingerprint();

      expect(baseBundleIds()).toEqual([fixtureBundleId(100)]);
      expect(printed().join("\n")).toContain("newest build");
    });

    it("reaches past a newest build made after the bundle to an older one", async () => {
      await configure();
      await registerNativeBuild(fixtureBundleId(100), FINGERPRINT, {
        id: buildIdOf(1),
      });
      await registerNativeBuild(fixtureBundleId(200), FINGERPRINT, {
        id: buildIdOf(2),
      });

      await deployByFingerprint();

      expect(baseBundleIds()).toEqual([fixtureBundleId(100)]);
    });

    it("takes the most recently registered build, whatever its built-in bundle's age", async () => {
      await configure();
      await registerNativeBuild(fixtureBundleId(101), FINGERPRINT, {
        id: buildIdOf(1),
      });
      // An older store build imported today holds the slot until a mark says otherwise.
      await registerNativeBuild(fixtureBundleId(100), FINGERPRINT, {
        id: buildIdOf(2),
      });

      await deployByFingerprint();

      expect(baseBundleIds()).toEqual([fixtureBundleId(100)]);
    });

    it("patches from no build of another scope, marked or not", async () => {
      await configure();
      await registerNativeBuild(
        fixtureBundleId(100),
        { fingerprintHash: "another-fingerprint", appVersion: null },
        { id: buildIdOf(1) },
      );
      await databaseHarness.core.markNativeBuild(buildIdOf(1), {
        storeBuild: true,
      });

      await deployByFingerprint();

      expect(baseBundleIds()).toEqual([]);
      expect(printed().join("\n")).not.toContain("Built-in base");
      expect(baseWarnings()).toEqual([]);
    });

    it("patches from no sandbox build", async () => {
      await configure();
      await registerNativeBuild(fixtureBundleId(100), FINGERPRINT, {
        id: buildIdOf(1),
        channel: "pr-134",
        isSandbox: true,
        sandboxUrlScheme: "acme-preview",
        sandboxAppId: "com.example.app",
      });

      await deployByFingerprint("pr-134");

      expect(baseBundleIds()).toEqual([]);
      expect(printed().join("\n")).not.toContain("Built-in base");
    });

    it("patches from no sandbox build a server from before answers", async () => {
      await configure();
      const sandboxBuild = await registerNativeBuild(
        fixtureBundleId(100),
        FINGERPRINT,
        {
          id: buildIdOf(1),
          channel: "pr-134",
          isSandbox: true,
          sandboxUrlScheme: "acme-preview",
          sandboxAppId: "com.example.app",
        },
      );
      // Such a server answers its newest build to both base reads.
      const findNativeBuild = vi
        .spyOn(databaseHarness.core, "findNativeBuild")
        .mockImplementation(async () => sandboxBuild);

      try {
        await deployByFingerprint("pr-134");
      } finally {
        findNativeBuild.mockRestore();
      }

      expect(baseBundleIds()).toEqual([]);
      expect(printed().join("\n")).not.toContain("Built-in base");
    });

    describe("with a range target", () => {
      const inProject = (version: string | null) =>
        vi.mocked(getNativeAppVersion).mockResolvedValue(version);

      it("uses the project's version when the range holds it", async () => {
        await configure("appVersion");
        inProject("1.7.0");
        await registerNativeBuild(fixtureBundleId(100), {
          fingerprintHash: null,
          appVersion: "1.7.0",
        });

        await deployTo("1.x.x");

        expect(baseBundleIds()).toEqual([fixtureBundleId(100)]);
      });

      it("finds a build of a two-part version the range holds", async () => {
        await configure("appVersion");
        inProject("1.7");
        await registerNativeBuild(fixtureBundleId(100), {
          fingerprintHash: null,
          appVersion: "1.7",
        });

        await deployTo("1.7.x");

        expect(baseBundleIds()).toEqual([fixtureBundleId(100)]);
      });

      it("finds a two-part version's build from the exact target it means", async () => {
        await configure("appVersion");
        inProject("1.7");
        await registerNativeBuild(fixtureBundleId(100), {
          fingerprintHash: null,
          appVersion: "1.7",
        });

        await deployTo("1.7.0");

        expect(baseBundleIds()).toEqual([fixtureBundleId(100)]);
      });

      it("keeps the target as written when the project's version is outside it", async () => {
        await configure("appVersion");
        inProject("1.8.0");
        await registerNativeBuild(fixtureBundleId(100), {
          fingerprintHash: null,
          appVersion: "1.7.0",
        });

        await deployTo("1.7.0");

        expect(baseBundleIds()).toEqual([fixtureBundleId(100)]);
      });

      it("takes no base for a range the project's version is outside", async () => {
        await configure("appVersion");
        inProject("2.0.0");
        await registerNativeBuild(fixtureBundleId(100), {
          fingerprintHash: null,
          appVersion: "1.7.0",
        });

        await deployTo("1.x.x");

        expect(baseBundleIds()).toEqual([]);
        expect(baseWarnings()).toEqual([]);
      });

      it("takes no base when the project declares no single version", async () => {
        await configure("appVersion");
        inProject(null);
        await registerNativeBuild(fixtureBundleId(100), {
          fingerprintHash: null,
          appVersion: "1.7.0",
        });

        await deployTo("1.x.x");

        expect(baseBundleIds()).toEqual([]);
        expect(baseWarnings()).toEqual([]);
      });

      it("uses a mark in the project's version", async () => {
        await configure("appVersion");
        inProject("1.7.0");
        const scope = { fingerprintHash: null, appVersion: "1.7.0" };
        await registerNativeBuild(fixtureBundleId(100), scope, {
          id: buildIdOf(1),
        });
        await registerNativeBuild(fixtureBundleId(101), scope, {
          id: buildIdOf(2),
        });
        await databaseHarness.core.markNativeBuild(buildIdOf(1), {
          storeBuild: true,
        });

        await deployTo("1.x.x");

        expect(baseBundleIds()).toEqual([fixtureBundleId(100)]);
      });
    });
  });

  const deployWithFailingNativeBuildLookup = async (error: Error) => {
    mockCli.loadConfig.mockResolvedValue({
      build: async () => mockBuildAdapter,
      fingerprint: {},
      patch: {
        enabled: true,
        maxBaseBundles: 1,
      },
      updateStrategy: "fingerprint",
    });
    await mockGetBundlesWithFixtures([
      {
        bundle: { id: fixtureBundleId(121) },
        release: { fingerprintHash: "fingerprint-hash" },
      },
    ]);
    const findNativeBuild = vi
      .spyOn(databaseHarness.core, "findNativeBuild")
      .mockRejectedValueOnce(error);
    try {
      await deployByFingerprint();
    } finally {
      findNativeBuild.mockRestore();
    }
    expect(
      mockServer.createBundleDiff.mock.calls.map(([ids]) => ids.baseBundleId),
    ).toEqual([fixtureBundleId(121)]);
  };

  it("finds no built-in bundle on a server without the native build routes", async () => {
    // A self-hosted server without them answers 404: it holds none.
    await deployWithFailingNativeBuildLookup(
      Object.assign(new Error("no native build route"), { status: 404 }),
    );

    expect(mockCli.p.log.warn).not.toHaveBeenCalledWith(
      expect.stringContaining("Partial update skipped"),
    );
  });

  it("keeps the released patch bases when the built-in bundle lookup fails", async () => {
    await deployWithFailingNativeBuildLookup(new Error("database unavailable"));

    expect(mockCli.p.log.warn).toHaveBeenCalledWith(
      "Partial update skipped for the built-in bundle: database unavailable",
    );
  });

  it("scans past incompatible appVersion patch bases to find an older compatible base", async () => {
    mockCli.loadConfig.mockResolvedValue({
      build: async () => mockBuildAdapter,
      fingerprint: {},
      patch: {
        enabled: true,
        maxBaseBundles: 1,
      },
      updateStrategy: "appVersion",
    });
    await mockGetBundlesWithFixtures([
      ...Array.from({ length: 10 }, (_, index) => ({
        bundle: { id: fixtureBundleId(122 - index) },
        release: { targetAppVersion: "1.0.0" },
      })),
      {
        bundle: { id: fixtureBundleId(112) },
        release: { targetAppVersion: "1.1.0" },
      },
    ]);

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.1",
    });

    expect(mockServer.createBundleDiff).toHaveBeenCalledWith(
      {
        baseBundleId: fixtureBundleId(112),
        bundleId: DEPLOY_BUNDLE_ID,
      },
      {
        core: harnessDatabase.core,
        signingPublicKey: null,
        storageAdapter: mockStorageAdapter,
      },
      {
        makePrimary: true,
      },
    );
  });

  it("doesn't warn when a base's Hermes bundle is the same as the new one", async () => {
    const { UnchangedEntryError } = await vi.importActual<
      typeof import("../utils/createBundleDiff")
    >("../utils/createBundleDiff");
    mockCli.loadConfig.mockResolvedValue({
      build: async () => mockBuildAdapter,
      fingerprint: {},
      patch: {
        enabled: true,
        maxBaseBundles: 2,
      },
      updateStrategy: "appVersion",
    });
    await mockGetBundlesWithFixtures([
      {
        bundle: { id: fixtureBundleId(118) },
        release: { targetAppVersion: "1.0.x" },
      },
      {
        bundle: { id: fixtureBundleId(119) },
        release: { targetAppVersion: "1.0.x" },
      },
    ]);
    mockServer.createBundleDiff.mockRejectedValue(new UnchangedEntryError());
    const taskResults: unknown[] = [];
    mockCli.p.tasks.mockImplementation(async (tasks) => {
      for (const task of tasks) taskResults.push(await task.task(() => {}));
    });

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.0.x",
    });

    expect(mockServer.createBundleDiff).toHaveBeenCalledTimes(2);
    expect(mockCli.p.log.warn).not.toHaveBeenCalledWith(
      expect.stringContaining("Partial update skipped"),
    );
    expect(taskResults).toContain("Skipped (Hermes bundle unchanged)");
    expect(mockCli.p.outro).toHaveBeenCalledWith(
      expect.stringContaining("Deployment successful"),
    );
  });

  it("keeps deploy successful when automatic patch generation fails", async () => {
    mockCli.loadConfig.mockResolvedValue({
      build: async () => mockBuildAdapter,
      fingerprint: {},
      patch: {
        enabled: true,
        maxBaseBundles: 1,
      },
      updateStrategy: "appVersion",
    });
    await mockGetBundlesWithFixtures([
      {
        bundle: { id: fixtureBundleId(122) },
        release: { targetAppVersion: "1.0.x" },
      },
    ]);
    mockServer.createBundleDiff.mockRejectedValueOnce(
      new Error("storage unavailable"),
    );

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.0.x",
    });

    expect(mockCli.p.outro).toHaveBeenCalledWith(
      expect.stringContaining("Deployment successful"),
    );
    expect(mockCli.p.log.warn).toHaveBeenCalledWith(
      `Partial update skipped for base artifact ${fixtureBundleId(122)}: storage unavailable`,
    );
  });

  it("falls back to the auto-detected target app version in non-interactive mode when -t is omitted", async () => {
    vi.mocked(getDefaultTargetAppVersion).mockResolvedValue({
      version: "1.5.0",
      candidates: [{ label: "Info.plist", version: "1.5.0" }],
    });

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
    });

    expect((await databaseHarness.releases())[0]).toMatchObject({
      target_app_version: "1.5.0",
    });
  });

  it("errors out in non-interactive mode when -t is omitted and the native config is unreadable", async () => {
    vi.mocked(getDefaultTargetAppVersion).mockResolvedValue({
      version: null,
      candidates: [],
    });

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
    });

    expect(mockCli.p.log.error).toHaveBeenCalledWith(
      expect.stringContaining("Target app version not found in Info.plist"),
    );
    expect(await databaseHarness.bundles()).toEqual([]);
  });

  it("errors out in non-interactive mode when -t is omitted and the native project builds several versions", async () => {
    vi.mocked(getDefaultTargetAppVersion).mockResolvedValue({
      version: null,
      candidates: [
        { label: "BrandA (Release)", version: "5.5.1" },
        { label: "BrandB (Release)", version: "5.8.0" },
      ],
    });

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
    });

    expect(mockCli.p.log.error).toHaveBeenCalledWith(
      expect.stringContaining(
        "builds several app versions:\nBrandA (Release): 5.5.1, BrandB (Release): 5.8.0",
      ),
    );
    expect(mockCli.p.log.error).toHaveBeenCalledWith(
      expect.stringContaining("Pass -t <targetAppVersion>"),
    );
    expect(await databaseHarness.bundles()).toEqual([]);
  });

  it("prompts without a guessed initialValue when the native project builds several versions", async () => {
    vi.mocked(getDefaultTargetAppVersion).mockResolvedValue({
      version: null,
      candidates: [
        { label: "BrandA (Release)", version: "5.5.1" },
        { label: "BrandB (Release)", version: "5.8.0" },
      ],
    });
    vi.mocked(getConsolePort).mockResolvedValue(3000);
    mockCli.p.text.mockResolvedValue("5.8.0");

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: true,
      platform: "ios",
    });

    expect(mockCli.p.text).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining("BrandB (Release): 5.8.0"),
        initialValue: "",
      }),
    );
    expect((await databaseHarness.releases())[0]).toMatchObject({
      target_app_version: "5.8.0",
    });
  });

  it("uses the explicit -t value over the auto-detected default", async () => {
    vi.mocked(getDefaultTargetAppVersion).mockResolvedValue({
      version: "1.5.0",
      candidates: [{ label: "Info.plist", version: "1.5.0" }],
    });

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: false,
      platform: "ios",
      targetAppVersion: "1.2.0",
    });

    expect((await databaseHarness.releases())[0]).toMatchObject({
      target_app_version: "1.2.0",
    });
    // -t answers it: the native project is not read for a default.
    expect(getDefaultTargetAppVersion).not.toHaveBeenCalled();
  });

  it("uses the interactive prompt with the auto-detected value as placeholder/initialValue", async () => {
    vi.mocked(getDefaultTargetAppVersion).mockResolvedValue({
      version: "1.5.0",
      candidates: [{ label: "Info.plist", version: "1.5.0" }],
    });
    vi.mocked(getConsolePort).mockResolvedValue(3000);
    mockCli.p.text.mockResolvedValue("1.7.0");

    await deploy({
      channel: "production",
      forceUpdate: false,
      interactive: true,
      platform: "ios",
    });

    expect(mockCli.p.text).toHaveBeenCalledWith(
      expect.objectContaining({
        placeholder: "1.5.0",
        initialValue: "1.5.0",
      }),
    );
    expect((await databaseHarness.releases())[0]).toMatchObject({
      target_app_version: "1.7.0",
    });
  });

  it("deletes uploaded per-bundle archive and manifest (never shared assets) when commit is definitely rejected", async () => {
    const rejection = new DatabaseTransactionError(
      '400 {"errors":[{"code":7500,"message":"too many SQL variables"}]}',
    );
    databaseHarness.deploy.mockRejectedValueOnce(rejection);

    try {
      await deploy({
        channel: "production",
        forceUpdate: false,
        interactive: false,
        platform: "ios",
        targetAppVersion: "1.0.x",
      });
      expect(process.exitCode).toBe(1);
    } finally {
      process.exitCode = undefined;
    }

    expect(mockCli.p.log.error).toHaveBeenCalledWith(rejection.message);
    expect(mockStorageAdapter.delete).toHaveBeenCalledTimes(2);
    expect(mockStorageAdapter.delete.mock.calls).toEqual([
      [{ storageUri: "s3://bundles/bundles/bundle-123/bundle.tar.br" }],
      [{ storageUri: "s3://bundles/bundles/bundle-123/manifest.json" }],
    ]);
    // Shared content-addressed /assets/* objects must never be deleted.
    expect(
      mockStorageAdapter.put.mock.calls.some(([input]) =>
        String(input.key).startsWith("assets/"),
      ),
    ).toBe(true);
    expect(
      mockStorageAdapter.delete.mock.calls.some(([input]) =>
        String(input.storageUri).includes("/assets/"),
      ),
    ).toBe(false);
    expect(mockCli.p.log.info).toHaveBeenCalledWith(
      "Removed 2 unreferenced bundle objects from storage.",
    );
    expect(databaseHarness.dispose).toHaveBeenCalledOnce();
  });

  it("cleans up all platforms' per-bundle objects on multi-platform storage-full rejection and lists remaining URIs if delete fails", async () => {
    const fullError = new DatabaseStorageFullError();
    const refusingDatabase: EngineDatabase & {
      readonly core: HotUpdaterCoreApi;
    } = {
      ...harnessDatabase,
      core: {
        ...databaseHarness.core,
        deploy: async () => {
          throw fullError;
        },
      },
    };
    mockLoadServer.mockResolvedValue(
      testServer({ database: refusingDatabase, storage: mockStorageAdapter }),
    );
    mockBuildAdapter.build.mockImplementation(async ({ platform }) => ({
      buildPath: "/mock/build",
      bundleId: platform === "ios" ? "bundle-ios" : "bundle-android",
      stdout: null,
    }));
    mockStorageAdapter.delete
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("R2 delete failed"))
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("R2 timeout"));

    try {
      await deploy({
        channel: "production",
        forceUpdate: false,
        interactive: false,
        targetAppVersion: "1.0.x",
      });
      expect(process.exitCode).toBe(1);
    } finally {
      process.exitCode = undefined;
    }

    expect(mockCli.p.log.error).toHaveBeenCalledWith(fullError.message);
    expect(mockStorageAdapter.delete.mock.calls).toEqual([
      [{ storageUri: "s3://bundles/bundles/bundle-ios/bundle.tar.br" }],
      [{ storageUri: "s3://bundles/bundles/bundle-ios/manifest.json" }],
      [{ storageUri: "s3://bundles/bundles/bundle-android/bundle.tar.br" }],
      [{ storageUri: "s3://bundles/bundles/bundle-android/manifest.json" }],
    ]);
    expect(mockCli.p.log.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        "s3://bundles/bundles/bundle-ios/manifest.json (R2 delete failed)",
      ),
    );
    expect(mockCli.p.log.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        "s3://bundles/bundles/bundle-android/manifest.json (R2 timeout)",
      ),
    );
    expect(refusingDatabase.dispose).toHaveBeenCalledOnce();
  });

  it("cleans up platform 1's per-bundle objects when platform 2 fails before commit starts", async () => {
    mockBuildAdapter.build
      .mockResolvedValueOnce({
        buildPath: "/mock/build",
        bundleId: "bundle-ios",
        stdout: null,
      })
      .mockRejectedValueOnce(new Error("android build failed"));
    const exit = vi.spyOn(process, "exit").mockImplementationOnce(() => {
      throw new Error("process.exit");
    });

    try {
      await expect(
        deploy({
          channel: "production",
          forceUpdate: false,
          interactive: false,
          targetAppVersion: "1.0.x",
        }),
      ).rejects.toThrow("process.exit");
      expect(exit).toHaveBeenCalledWith(1);
      expect(mockStorageAdapter.delete.mock.calls).toEqual([
        [{ storageUri: "s3://bundles/bundles/bundle-ios/bundle.tar.br" }],
        [{ storageUri: "s3://bundles/bundles/bundle-ios/manifest.json" }],
      ]);
      expect(databaseHarness.deploy).not.toHaveBeenCalled();
      expect(databaseHarness.dispose).toHaveBeenCalledOnce();
    } finally {
      exit.mockRestore();
    }
  });

  it("cleans up platform 1's per-bundle objects and disposes server BEFORE process.exit(1) when platform 2 fails signing validation", async () => {
    mockBuildAdapter.build.mockResolvedValueOnce({
      buildPath: "/mock/build",
      bundleId: "bundle-ios",
      stdout: null,
    });
    vi.mocked(validateSigningConfig)
      .mockResolvedValueOnce({
        isValid: true,
        issues: [],
        nativePublicKeys: {
          android: { exists: false, paths: [] },
          ios: { exists: false, paths: [] },
        },
        signingEnabled: false,
      })
      .mockResolvedValueOnce({
        isValid: false,
        issues: [
          {
            code: "PUBLIC_KEY_MISMATCH",
            message: "Android signing key mismatch",
            platform: "android",
            resolution: "Rebuild Android",
            type: "error",
          },
        ],
        nativePublicKeys: {
          android: { exists: false, paths: [] },
          ios: { exists: false, paths: [] },
        },
        signingEnabled: true,
      });

    let deletedBeforeExit: unknown[] = [];
    let disposedBeforeExit = 0;
    const exit = vi.spyOn(process, "exit").mockImplementationOnce(() => {
      deletedBeforeExit = [...mockStorageAdapter.delete.mock.calls];
      disposedBeforeExit = databaseHarness.dispose.mock.calls.length;
      throw new Error("process.exit");
    });

    try {
      await expect(
        deploy({
          channel: "production",
          forceUpdate: false,
          interactive: false,
          targetAppVersion: "1.0.x",
        }),
      ).rejects.toThrow("process.exit");
      expect(exit).toHaveBeenCalledWith(1);
      expect(deletedBeforeExit).toEqual([
        [{ storageUri: "s3://bundles/bundles/bundle-ios/bundle.tar.br" }],
        [{ storageUri: "s3://bundles/bundles/bundle-ios/manifest.json" }],
      ]);
      expect(disposedBeforeExit).toBe(1);
    } finally {
      exit.mockRestore();
    }
  });

  it("does NOT delete uploaded bundle objects when the commit outcome is ambiguous", async () => {
    const ambiguous = new DatabaseAmbiguousCommitError(
      "The commit outcome is unknown.",
    );
    const ambiguousDatabase: EngineDatabase & {
      readonly core: HotUpdaterCoreApi;
    } = {
      ...harnessDatabase,
      core: {
        ...databaseHarness.core,
        deploy: async () => {
          throw ambiguous;
        },
      },
    };
    mockLoadServer.mockResolvedValue(
      testServer({ database: ambiguousDatabase, storage: mockStorageAdapter }),
    );
    mockBuildAdapter.build.mockImplementation(async ({ platform }) => ({
      buildPath: "/mock/build",
      bundleId: platform === "ios" ? "bundle-ios" : "bundle-android",
      stdout: null,
    }));

    await expect(
      deploy({
        channel: "production",
        forceUpdate: false,
        interactive: false,
        targetAppVersion: "1.0.x",
      }),
    ).rejects.toBe(ambiguous);

    expect(mockStorageAdapter.delete).not.toHaveBeenCalled();
    expect(ambiguousDatabase.dispose).toHaveBeenCalledOnce();
  });
});
