import fs from "fs";
import os from "os";
import path from "path";

import { extractBuiltInBundle as extractAndroid } from "@hot-updater/android-helper";
import { archiveAppBundle } from "@hot-updater/apple-helper";
import { loadConfig } from "@hot-updater/cli-tools";
import {
  createStorageAdapter,
  createStorageUri,
  parseStorageUri,
} from "@hot-updater/plugin-core";
import { NIL_UUID } from "@hot-updater/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createDatabaseHarness } from "../../commands/database.testFixtures";
import { loadServer } from "../loadServer";
import { testServer } from "../testServer";
import type { NativeBuildResult } from "./createNativeBuild";
import { readIpaExportMethod } from "./ipaExportMethod";
import {
  isNativeBuildConflict,
  issueMinBundleId,
  preflightNativeBuildRegistration,
  registerNativeBuild,
} from "./registerNativeBuild";

vi.mock("../loadServer", () => ({ loadServer: vi.fn() }));
vi.mock("../git", () => ({
  getLatestGitCommit: vi.fn(async () => ({ id: () => "abc123" })),
}));
vi.mock("@hot-updater/cli-tools", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@hot-updater/cli-tools")>()),
  loadConfig: vi.fn(),
}));
vi.mock("@hot-updater/android-helper", () => ({
  extractBuiltInBundle: vi.fn(),
}));
vi.mock("@hot-updater/apple-helper", () => ({
  archiveAppBundle: vi.fn(),
  extractBuiltInBundle: vi.fn(),
}));
vi.mock("./ipaExportMethod", () => ({
  readIpaExportMethod: vi.fn(async () => null),
}));

const harness = createDatabaseHarness();

/** Storage that keeps every object it is given, by key. */
const memoryStorage = () => {
  const objects = new Map<string, Uint8Array>();
  const keyOf = (storageUri: string) => parseStorageUri(storageUri, "mem").key;
  return {
    objects,
    adapter: createStorageAdapter({
      name: "memoryStorage",
      protocol: "mem",
      async put({ key, body }) {
        objects.set(
          key,
          new Uint8Array(await new Response(body).arrayBuffer()),
        );
        return {
          storageUri: createStorageUri({ protocol: "mem", bucket: "b", key }),
        };
      },
      async exists({ storageUri }) {
        return { exists: objects.has(keyOf(storageUri)) };
      },
      async delete({ storageUri }) {
        objects.delete(keyOf(storageUri));
        return { deleted: true };
      },
    }),
  };
};

const MIN_BUNDLE_ID = "019a0000-0000-7000-8000-020102030405";

const android = (
  overrides: Partial<NativeBuildResult> = {},
): NativeBuildResult =>
  ({
    platform: "android",
    scheme: "release",
    minBundleId: MIN_BUNDLE_ID,
    channel: "production",
    fingerprintHash: "fingerprint-a",
    appVersion: null,
    artifactPath: "",
    artifactKind: "apk",
    ...overrides,
  }) as NativeBuildResult;

describe("registerNativeBuild", () => {
  let dir: string;
  let storage: ReturnType<typeof memoryStorage>;

  beforeEach(async () => {
    vi.clearAllMocks();
    harness.reset();
    dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "register-"));
    storage = memoryStorage();
    vi.mocked(loadConfig).mockResolvedValue({} as never);
    vi.mocked(loadServer).mockImplementation(async () =>
      testServer({ database: harness.database, storage: storage.adapter }),
    );
    vi.mocked(extractAndroid).mockImplementation(async ({ outputPath }) => {
      await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
      await fs.promises.writeFile(outputPath, "built-in hermes bytecode");
      return true;
    });
  });

  afterEach(async () => {
    await fs.promises.rm(dir, { recursive: true, force: true });
  });

  it("uploads the artifact and the built-in bundle, then registers both", async () => {
    const artifactPath = path.join(dir, "app-release.apk");
    await fs.promises.writeFile(artifactPath, "apk bytes");

    const buildKey = `nbk1:${"d".repeat(64)}`;
    const row = await registerNativeBuild(
      { ...android({ artifactPath }), buildNumber: "66" },
      { buildKey, sandbox: false },
    );

    expect(loadConfig).toHaveBeenCalledWith(null);

    expect(extractAndroid).toHaveBeenCalledWith({
      artifactPath,
      outputPath: expect.stringMatching(/index\.android\.bundle$/u),
    });
    expect(row).toMatchObject({
      platform: "android",
      fingerprint_hash: "fingerprint-a",
      min_bundle_id: MIN_BUNDLE_ID,
      artifact_kind: "apk",
      artifact_storage_uri: `mem://b/native-builds/android/${row.id}/app-release.apk`,
      byte_size: "apk bytes".length,
      git_commit_hash: "abc123",
      build_key: buildKey,
      // The build number the artifact reports, as the build read it.
      build_number: "66",
    });
    await expect(
      harness.core.findNativeBuild(
        {
          platform: "android",
          channel: "production",
          fingerprintHash: "fingerprint-a",
          appVersion: null,
        },
        { buildKey },
      ),
    ).resolves.toEqual(row);

    // The built-in bundle: a manifest listing only the JavaScript bundle at
    // an OTA bundle's asset path, under this registration's own key, and
    // the file in the shared asset root.
    const manifestKey = `bundles/${MIN_BUNDLE_ID}/${row.id}/manifest.json`;
    const manifest = JSON.parse(
      new TextDecoder().decode(storage.objects.get(manifestKey)),
    );
    expect(manifest).toEqual({
      bundleId: MIN_BUNDLE_ID,
      assets: {
        "index.android.bundle": {
          byteSize: "built-in hermes bytecode".length,
          fileHash: expect.stringMatching(/^[0-9a-f]{64}$/u),
          downloadByteSize: expect.any(Number),
          downloadFileHash: expect.stringMatching(/^[0-9a-f]{64}$/u),
        },
      },
    });
    const { downloadFileHash } = manifest.assets["index.android.bundle"];
    expect([...storage.objects.keys()].sort()).toEqual(
      [
        `assets/sha256/${downloadFileHash.slice(0, 2)}/${downloadFileHash}.br`,
        manifestKey,
        `native-builds/android/${row.id}/app-release.apk`,
      ].sort(),
    );
    await expect(harness.core.getBundle(MIN_BUNDLE_ID)).resolves.toMatchObject({
      bundle: {
        platform: "android",
        git_commit_hash: "abc123",
        manifest_storage_uri: `mem://b/${manifestKey}`,
        asset_base_storage_uri: "mem://b/assets",
      },
    });
    await expect(harness.core.countBundles()).resolves.toBe(0);
    expect(harness.dispose).toHaveBeenCalledOnce();
  });

  it("stores a simulator .app as one zip archive", async () => {
    const { extractBuiltInBundle: extractIos } =
      await import("@hot-updater/apple-helper");
    vi.mocked(extractIos).mockImplementation(async ({ outputPath }) => {
      await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
      await fs.promises.writeFile(outputPath, "ios bytecode");
      return true;
    });
    vi.mocked(archiveAppBundle).mockImplementation(async ({ outputPath }) => {
      await fs.promises.writeFile(outputPath, "zipped app");
    });

    const row = await registerNativeBuild(
      {
        ...android(),
        platform: "ios",
        fingerprintHash: null,
        appVersion: "1.2.0",
        artifactPath: path.join(dir, "App.app"),
        artifactKind: "app",
      },
      { buildKey: null, sandbox: false, buildAdapterName: "nitro-ui" },
    );

    expect(row).toMatchObject({
      platform: "ios",
      app_version: "1.2.0",
      artifact_kind: "app",
      artifact_storage_uri: `mem://b/native-builds/ios/${row.id}/App.app.zip`,
    });
    expect(
      storage.objects.get(`bundles/${MIN_BUNDLE_ID}/${row.id}/manifest.json`),
    ).toBeDefined();
    await expect(harness.core.getBundle(MIN_BUNDLE_ID)).resolves.toMatchObject({
      bundle: { metadata: { app_version: "1.2.0", build_adapter: "nitro-ui" } },
    });
  });

  it("records the file the adapter names next to the built-in bundle, and nothing when the artifact lacks it", async () => {
    const artifactPath = path.join(dir, "app-release.apk");
    await fs.promises.writeFile(artifactPath, "apk bytes");
    vi.mocked(extractAndroid).mockImplementation(
      async ({ outputPath, embeddedBundleFile }) => {
        if (embeddedBundleFile === "NitroUIFramework.id") return false;
        await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
        await fs.promises.writeFile(outputPath, "built-in hermes bytecode");
        return true;
      },
    );
    const without = await registerNativeBuild(
      android({ artifactPath, builtInTargetFile: "NitroUIFramework.id" }),
      { buildKey: null, sandbox: false },
    );
    await expect(
      harness.core.getBundle(without.min_bundle_id),
    ).resolves.toMatchObject({ bundle: { metadata: {} } });
    expect(
      (await harness.core.getBundle(without.min_bundle_id))?.bundle.metadata,
    ).not.toHaveProperty("built_in_target");

    vi.mocked(extractAndroid).mockImplementation(
      async ({ outputPath, embeddedBundleFile }) => {
        await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
        await fs.promises.writeFile(
          outputPath,
          embeddedBundleFile === "NitroUIFramework.id"
            ? "framework-a\n"
            : "built-in hermes bytecode",
        );
        return true;
      },
    );
    const otherBundleId = "019a0000-0000-7000-8000-020102030406";
    await registerNativeBuild(
      android({
        artifactPath,
        minBundleId: otherBundleId,
        fingerprintHash: "fingerprint-b",
        builtInTargetFile: "NitroUIFramework.id",
      }),
      { buildKey: null, sandbox: false },
    );
    await expect(harness.core.getBundle(otherBundleId)).resolves.toMatchObject({
      bundle: { metadata: { built_in_target: "framework-a" } },
    });
  });

  it("records how an .ipa was exported, its export options' method confirmed by the .ipa, and none for an import", async () => {
    const { extractBuiltInBundle: extractIos } =
      await import("@hot-updater/apple-helper");
    vi.mocked(extractIos).mockImplementation(async ({ outputPath }) => {
      await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
      await fs.promises.writeFile(outputPath, "ios bytecode");
      return true;
    });
    const ipaPath = path.join(dir, "App.ipa");
    await fs.promises.writeFile(ipaPath, "ipa bytes");
    vi.mocked(readIpaExportMethod).mockResolvedValueOnce("ad-hoc");

    const built = await registerNativeBuild(
      {
        ...android(),
        platform: "ios",
        artifactPath: ipaPath,
        artifactKind: "ipa",
        exportMethod: "release-testing",
      },
      { buildKey: null, sandbox: false },
    );

    expect(readIpaExportMethod).toHaveBeenLastCalledWith(
      ipaPath,
      "release-testing",
    );
    expect(built.export_method).toBe("ad-hoc");
    expect((await harness.core.getNativeBuild(built.id))?.export_method).toBe(
      "ad-hoc",
    );

    // An imported .ipa has no export options: nothing confirms a method.
    await registerNativeBuild(
      {
        ...android({ minBundleId: "019b0000-0000-7000-8000-020000000077" }),
        platform: "ios",
        artifactPath: ipaPath,
        artifactKind: "ipa",
      },
      { buildKey: null, sandbox: false },
    );
    expect(readIpaExportMethod).toHaveBeenLastCalledWith(ipaPath, null);
  });

  it("records the app version the artifact reports on a fingerprint build, and none when it reports none", async () => {
    const artifactPath = path.join(dir, "app-release.apk");
    await fs.promises.writeFile(artifactPath, "apk bytes");

    const versioned = await registerNativeBuild(
      android({ artifactPath, nativeAppVersion: "1.6.0" }),
      { buildKey: null, sandbox: false },
    );
    // OTAs still target the fingerprint: the version is the artifact's.
    expect(versioned).toMatchObject({
      fingerprint_hash: "fingerprint-a",
      app_version: null,
      native_app_version: "1.6.0",
    });
    expect(
      (await harness.core.getNativeBuild(versioned.id))?.native_app_version,
    ).toBe("1.6.0");

    // A blank one is none, and a build cached before it was read has none.
    for (const [n, nativeAppVersion] of [
      [78, " "],
      [79, undefined],
    ] as const) {
      const row = await registerNativeBuild(
        android({
          artifactPath,
          minBundleId: `019b0000-0000-7000-8000-0200000000${n}`,
          ...(nativeAppVersion === undefined ? {} : { nativeAppVersion }),
        }),
        { buildKey: null, sandbox: false },
      );
      expect(row.native_app_version).toBeNull();
    }
  });

  it("refuses a debug build before it loads the config", async () => {
    await expect(
      registerNativeBuild(android({ minBundleId: NIL_UUID }), {
        buildKey: null,
        sandbox: false,
      }),
    ).rejects.toThrow("A Debug build has no built-in bundle");
    expect(loadServer).not.toHaveBeenCalled();
  });

  it("uploads nothing when the server cannot register native builds", async () => {
    vi.spyOn(harness.core, "findNativeBuild").mockRejectedValueOnce(
      new Error("The server has no native build route"),
    );

    await expect(
      registerNativeBuild(
        android({ artifactPath: path.join(dir, "app-release.apk") }),
        { buildKey: null, sandbox: false },
      ),
    ).rejects.toThrow("no native build route");
    expect(storage.objects.size).toBe(0);
    expect(harness.dispose).toHaveBeenCalledOnce();
  });

  it("deletes the artifact of a registration the database refuses", async () => {
    const artifactPath = path.join(dir, "app-release.apk");
    await fs.promises.writeFile(artifactPath, "apk bytes");
    vi.spyOn(harness.core, "registerNativeBuild").mockRejectedValueOnce(
      new Error("connection lost"),
    );

    await expect(
      registerNativeBuild(android({ artifactPath }), {
        buildKey: null,
        sandbox: false,
      }),
    ).rejects.toThrow("connection lost");
    // Its own artifact and manifest go; the shared, content-addressed
    // bundle file stays for `storage prune`.
    expect(
      [...storage.objects.keys()].filter(
        (key) => key.startsWith("native-builds/") || key.startsWith("bundles/"),
      ),
    ).toEqual([]);
    expect(
      [...storage.objects.keys()].some((key) => key.startsWith("assets/")),
    ).toBe(true);
  });

  it("deletes its artifact when another registration of the same built-in bundle wins", async () => {
    const artifactPath = path.join(dir, "app-release.apk");
    await fs.promises.writeFile(artifactPath, "apk bytes");
    const register = harness.core.registerNativeBuild;
    vi.spyOn(harness.core, "registerNativeBuild").mockImplementationOnce(
      async (registration) => {
        // Another import of the same artifact writes first.
        await register({
          ...registration,
          id: "01ff0000-0000-7000-8000-000000000002",
          artifact: { ...registration.artifact, storageUri: "mem://b/other" },
        });
        return register(registration);
      },
    );

    await expect(
      registerNativeBuild(android({ artifactPath }), {
        buildKey: null,
        sandbox: false,
      }),
    ).rejects.toThrow();
    expect(
      [...storage.objects.keys()].filter((key) =>
        key.startsWith("native-builds/"),
      ),
    ).toEqual([]);
  });

  it("refuses, as a conflict, a build of the other platform at a registered MIN_BUNDLE_ID, and keeps the registered one", async () => {
    const artifactPath = path.join(dir, "app-release.apk");
    await fs.promises.writeFile(artifactPath, "apk bytes");
    const ipaPath = path.join(dir, "App.ipa");
    await fs.promises.writeFile(ipaPath, "ipa bytes");
    const registered = await registerNativeBuild(android({ artifactPath }), {
      buildKey: null,
      sandbox: false,
    });
    const before = await harness.core.getBundle(MIN_BUNDLE_ID);

    // An iOS build that started in the same millisecond.
    const error = await registerNativeBuild(
      android({
        platform: "ios",
        scheme: "release",
        artifactPath: ipaPath,
        artifactKind: "ipa",
      }),
      {
        buildKey: null,
        sandbox: false,
        writeBuiltInBundle: async (outputPath) => {
          await fs.promises.mkdir(path.dirname(outputPath), {
            recursive: true,
          });
          await fs.promises.writeFile(outputPath, "ios hermes bytecode");
        },
      },
    ).catch((e: unknown) => e);

    expect(isNativeBuildConflict(error)).toBe(true);
    expect(await harness.core.getBundle(MIN_BUNDLE_ID)).toEqual(before);
    expect(
      (await harness.core.listNativeBuilds({ limit: 10 })).map(({ id }) => id),
    ).toEqual([registered.id]);
    expect(
      [...storage.objects.keys()].filter((key) =>
        key.startsWith("native-builds/ios/"),
      ),
    ).toEqual([]);
  });

  it("keeps the artifact of a registration that committed although its write failed", async () => {
    const artifactPath = path.join(dir, "app-release.apk");
    await fs.promises.writeFile(artifactPath, "apk bytes");
    const register = harness.core.registerNativeBuild;
    vi.spyOn(harness.core, "registerNativeBuild").mockImplementationOnce(
      async (registration) => {
        await register(registration);
        // Another build of the scope lands before the CLI checks its own.
        await register({
          ...registration,
          id: "01ff0000-0000-7000-8000-000000000001",
          minBundleId: "019b0000-0000-7000-8000-020000000001",
        });
        throw new Error("response lost");
      },
    );

    await expect(
      registerNativeBuild(android({ artifactPath }), {
        buildKey: null,
        sandbox: false,
      }),
    ).rejects.toThrow("response lost");
    const ours = (await harness.core.listNativeBuilds({ limit: 10 })).find(
      ({ min_bundle_id }) => min_bundle_id === MIN_BUNDLE_ID,
    );
    expect(
      storage.objects.has(`native-builds/android/${ours!.id}/app-release.apk`),
    ).toBe(true);
  });
});

describe("preflightNativeBuildRegistration", () => {
  let dir: string;
  let storage: ReturnType<typeof memoryStorage>;
  const scope = {
    platform: "android",
    channel: "production",
    fingerprintHash: "fingerprint-a",
    appVersion: null,
  } as const;

  beforeEach(async () => {
    vi.clearAllMocks();
    harness.reset();
    dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "preflight-"));
    storage = memoryStorage();
    vi.mocked(loadConfig).mockResolvedValue({} as never);
    vi.mocked(loadServer).mockImplementation(async () =>
      testServer({ database: harness.database, storage: storage.adapter }),
    );
    vi.mocked(extractAndroid).mockImplementation(async ({ outputPath }) => {
      await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
      await fs.promises.writeFile(outputPath, "built-in hermes bytecode");
      return true;
    });
  });

  afterEach(async () => {
    await fs.promises.rm(dir, { recursive: true, force: true });
  });

  it("asks the registry, and writes nothing, when it tracks no build yet", async () => {
    const exists = vi.spyOn(storage.adapter, "exists");
    const put = vi.spyOn(storage.adapter, "put");

    await preflightNativeBuildRegistration(scope);

    expect(exists).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
    expect(storage.objects.size).toBe(0);
    expect(harness.dispose).toHaveBeenCalledOnce();
  });

  it("reads back the tracked build's artifact, at the storage location the server wrote it to", async () => {
    const artifactPath = path.join(dir, "app-release.apk");
    await fs.promises.writeFile(artifactPath, "apk bytes");
    const row = await registerNativeBuild(android({ artifactPath }), {
      buildKey: null,
      sandbox: false,
    });
    const exists = vi.spyOn(storage.adapter, "exists");
    const put = vi.spyOn(storage.adapter, "put");

    await preflightNativeBuildRegistration(scope);

    expect(exists).toHaveBeenCalledWith({
      storageUri: row.artifact_storage_uri,
    });
    expect(put).not.toHaveBeenCalled();
  });

  it("without a scope, as before a prebuild generates the native projects, reads back the registry's newest build", async () => {
    const artifactPath = path.join(dir, "app-release.apk");
    await fs.promises.writeFile(artifactPath, "apk bytes");
    // Another scope's build: a scope-free check still reaches it.
    const row = await registerNativeBuild(
      android({ artifactPath, fingerprintHash: "fingerprint-b" }),
      { buildKey: null, sandbox: false },
    );
    const exists = vi.spyOn(storage.adapter, "exists");
    const find = vi.spyOn(harness.core, "findNativeBuild");
    // Only the preflight's own reads: the registration above found too.
    find.mockClear();

    await preflightNativeBuildRegistration(null);

    expect(find).not.toHaveBeenCalled();
    expect(exists).toHaveBeenCalledWith({
      storageUri: row.artifact_storage_uri,
    });
  });

  it("without a scope and with nothing tracked, reads the registry and probes nothing", async () => {
    const exists = vi.spyOn(storage.adapter, "exists");

    await preflightNativeBuildRegistration(null);

    expect(exists).not.toHaveBeenCalled();
    expect(harness.dispose).toHaveBeenCalledOnce();
  });

  it("fails when the server has no registry", async () => {
    vi.spyOn(harness.core, "findNativeBuild").mockRejectedValueOnce(
      new Error("The server has no native build route"),
    );

    await expect(preflightNativeBuildRegistration(scope)).rejects.toThrow(
      "the native build registry: The server has no native build route",
    );
    expect(harness.dispose).toHaveBeenCalledOnce();
  });

  it("fails when the storage can't read the tracked build back", async () => {
    const artifactPath = path.join(dir, "app-release.apk");
    await fs.promises.writeFile(artifactPath, "apk bytes");
    await registerNativeBuild(android({ artifactPath }), {
      buildKey: null,
      sandbox: false,
    });
    vi.spyOn(storage.adapter, "exists").mockRejectedValueOnce(
      new Error("AccessDenied"),
    );

    await expect(preflightNativeBuildRegistration(scope)).rejects.toThrow(
      "the memoryStorage storage: AccessDenied",
    );
  });

  it("fails before any read when the storage can't store", async () => {
    vi.mocked(loadServer).mockImplementation(async () =>
      testServer({
        database: harness.database,
        storage: createStorageAdapter({ name: "readOnly", protocol: "mem" }),
      }),
    );
    const find = vi.spyOn(harness.core, "findNativeBuild");

    await expect(preflightNativeBuildRegistration(scope)).rejects.toThrow(
      "the readOnly storage: the storage adapter does not implement put.",
    );
    expect(find).not.toHaveBeenCalled();
  });
});

describe("issueMinBundleId", () => {
  const nowMs = 0x019a_0b1c_2d3e;

  beforeEach(() => {
    vi.clearAllMocks();
    harness.reset();
    vi.mocked(loadConfig).mockResolvedValue({} as never);
    vi.mocked(loadServer).mockImplementation(async () =>
      testServer({
        database: harness.database,
        storage: memoryStorage().adapter,
      }),
    );
  });

  it("issues the build's millisecond with zero random bits, after one read, when no bundle has it", async () => {
    const getBundle = vi.spyOn(harness.core, "getBundle");

    await expect(issueMinBundleId(nowMs)).resolves.toBe(
      "019a0b1c-2d3e-7000-8000-000000000000",
    );
    expect(getBundle).toHaveBeenCalledTimes(1);
  });

  it("steps 1 ms forward past each built-in bundle the registry holds", async () => {
    const taken = new Set([
      "019a0b1c-2d3e-7000-8000-000000000000",
      "019a0b1c-2d3f-7000-8000-000000000000",
    ]);
    vi.spyOn(harness.core, "getBundle").mockImplementation(async (id) =>
      taken.has(id) ? ({} as never) : null,
    );

    await expect(issueMinBundleId(nowMs)).resolves.toBe(
      "019a0b1c-2d40-7000-8000-000000000000",
    );
  });

  it("stops stepping after 10 ms, and leaves the registry to refuse a taken ID", async () => {
    const getBundle = vi
      .spyOn(harness.core, "getBundle")
      .mockResolvedValue({} as never);

    await expect(issueMinBundleId(nowMs)).resolves.toBe(
      "019a0b1c-2d48-7000-8000-000000000000",
    );
    expect(getBundle).toHaveBeenCalledTimes(10);
  });
});
