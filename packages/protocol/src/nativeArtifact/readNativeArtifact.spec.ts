import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import JSZip from "jszip";
import { describe, expect, it } from "vitest";

import {
  blobSource,
  bytesSource,
  type ByteSource,
  NativeArtifactError,
} from "./byteSource";
import {
  alreadyImportedProblem,
  checkNativeArtifact,
  sandboxArtifactProblem,
} from "./checkNativeArtifact";
import {
  type NativeArtifactInfo,
  nativeArtifactKindOf,
  readNativeArtifact,
} from "./readNativeArtifact";
import {
  isConfigurableSandboxUrlScheme,
  createPreviewLink,
  recordedSandboxUrlScheme,
  parsePreviewLink,
  sandboxUrlSchemeOf,
} from "./sandbox";
import { openZipEntry, readZipDirectory } from "./zip";

// The values __fixtures__/generate.sh compiled into the fixtures with javac,
// d8, aapt2, clang and plutil: the oracle these readers are checked against.
const MIN_BUNDLE_ID = "019a2b3c-4d5e-7000-8000-000000000000";
const OTHER_UUID_V7 = "019a2b3c-4d5e-7abc-9def-0123456789ab";
const FINGERPRINT =
  "5de1cdbfefdc1f0b4a1b3c36ed83c246dff317dd540c0393ca76fa758026ec8f";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "__fixtures__");
const fixture = (name: string) => readFileSync(join(fixtures, name));

const BUNDLE = new TextEncoder().encode('console.log("built-in");\n');

/** A zip archive of `files`, deflated unless a name is in `stored`. */
const zip = async (
  files: Record<string, Uint8Array | string>,
  stored: readonly string[] = [],
): Promise<Uint8Array> => {
  const archive = new JSZip();
  for (const [name, content] of Object.entries(files)) {
    archive.file(name, content, {
      compression: stored.includes(name) ? "STORE" : "DEFLATE",
    });
  }
  return archive.generateAsync({ type: "uint8array" });
};

const read = async (files: Record<string, Uint8Array | string>, name: string) =>
  readNativeArtifact(bytesSource(await zip(files)), name);

const apk = (overrides: Record<string, Uint8Array | string> = {}) => ({
  "AndroidManifest.xml": fixture("release.axml"),
  "classes.dex": fixture("classes.dex"),
  "assets/index.android.bundle": BUNDLE,
  ...overrides,
});

const aab = (overrides: Record<string, Uint8Array | string> = {}) => ({
  "base/manifest/AndroidManifest.xml": fixture("release.pb"),
  "base/dex/classes.dex": fixture("classes.dex"),
  "base/assets/index.android.bundle": BUNDLE,
  ...overrides,
});

const ipa = (overrides: Record<string, Uint8Array | string> = {}) => ({
  "Payload/App.app/Info.plist": fixture("Info.plist"),
  "Payload/App.app/App": fixture("App"),
  "Payload/App.app/main.jsbundle": BUNDLE,
  ...overrides,
});

const RELEASE_ANDROID = {
  platform: "android",
  appId: "com.example.app",
  appVersion: "1.4.0",
  buildNumber: "42",
  channel: "beta",
  minBundleIdCandidates: [MIN_BUNDLE_ID],
  fingerprintCandidates: [FINGERPRINT],
  sandbox: { code: false, declared: false },
  entry: { launchers: [], sandboxUrlScheme: null },
} as const;

describe("readNativeArtifact", () => {
  it("imports the native bytes and the identity used by a Nitro UI Apple host", async () => {
    const floor = OTHER_UUID_V7;
    const plist = fixture("Info.xml.plist")
      .toString()
      .replace(
        "</dict>\n</plist>",
        `<key>HOT_UPDATER_MIN_BUNDLE_ID</key><string>${floor.toUpperCase()}</string><key>HOT_UPDATER_FINGERPRINT_HASH</key><string>${FINGERPRINT}</string></dict>\n</plist>`,
      );
    const files = ipa({
      "Payload/App.app/Info.plist": plist,
      "Payload/App.app/main.hbc": BUNDLE,
    });
    const info = await readNativeArtifact(
      bytesSource(await zip(files)),
      "app.ipa",
      {
        embeddedBundle: { ios: "main.hbc", android: "main.js" },
        iosInfoPlistIdentity: true,
      },
    );
    expect(info.minBundleIdCandidates).toEqual([floor]);
    expect(
      checkNativeArtifact(info, { updateStrategy: "fingerprint" }),
    ).toMatchObject({
      ok: true,
      build: {
        minBundleId: floor,
        fingerprintHash: FINGERPRINT,
        builtInBundlePath: "Payload/App.app/main.hbc",
      },
    });
  });

  it("imports the bytes packed by the configured Android runtime", async () => {
    const info = await readNativeArtifact(
      bytesSource(await zip(aab({ "base/assets/main.js": BUNDLE }))),
      "app.aab",
      {
        embeddedBundle: { ios: "main.hbc", android: "main.js" },
      },
    );
    expect(info.builtInBundle?.path).toBe("base/assets/main.js");
  });

  it("reads an .apk's binary manifest and its dex string pool", async () => {
    expect(await read(apk(), "app-release.apk")).toEqual({
      ...RELEASE_ANDROID,
      kind: "apk",
      builtInBundle: {
        path: "assets/index.android.bundle",
        byteSize: BUNDLE.byteLength,
      },
    });
  });

  it("reads an .aab's proto manifest and its base module's dex", async () => {
    expect(await read(aab(), "app-release.aab")).toEqual({
      ...RELEASE_ANDROID,
      kind: "aab",
      builtInBundle: {
        path: "base/assets/index.android.bundle",
        byteSize: BUNDLE.byteLength,
      },
    });
  });

  it("reads entries stored without compression", async () => {
    const bytes = await zip(apk(), ["classes.dex", "AndroidManifest.xml"]);
    const info = await readNativeArtifact(bytesSource(bytes), "a.apk");
    expect(info.minBundleIdCandidates).toEqual([MIN_BUNDLE_ID]);
    expect(info.appId).toBe("com.example.app");
  });

  it.each([
    ["apk", apk({ "AndroidManifest.xml": fixture("debuggable.axml") })],
    [
      "aab",
      aab({ "base/manifest/AndroidManifest.xml": fixture("debuggable.pb") }),
    ],
  ] as const)(
    "reads no channel from an .%s without the channel meta-data",
    async (kind, files) => {
      const info = await read(files, `app.${kind}`);
      expect(info.channel).toBeNull();
      // android:debuggable changes nothing: a release variant made
      // debuggable still compiles the SDK's release code, which reports
      // the built-in bundle.
      expect(
        checkNativeArtifact(info, { updateStrategy: "fingerprint" }),
      ).toMatchObject({ ok: true, build: { channel: "production" } });
    },
  );

  it.each([
    ["apk", apk({ "AndroidManifest.xml": fixture("empty.axml") })],
    ["aab", aab({ "base/manifest/AndroidManifest.xml": fixture("empty.pb") })],
  ] as const)(
    "reads an empty channel meta-data in an .%s as none, which the SDK reports as production",
    async (kind, files) => {
      const info = await read(files, `app.${kind}`);
      expect(info.channel).toBeNull();
      expect(
        checkNativeArtifact(info, { updateStrategy: "fingerprint" }),
      ).toMatchObject({ ok: true, build: { channel: "production" } });
    },
  );

  it.each([
    ["apk", apk({ "AndroidManifest.xml": fixture("reference.axml") })],
    [
      "aab",
      aab({ "base/manifest/AndroidManifest.xml": fixture("reference.pb") }),
    ],
    // android:resource rather than android:value.
    ["apk", apk({ "AndroidManifest.xml": fixture("resource.axml") })],
    [
      "aab",
      aab({ "base/manifest/AndroidManifest.xml": fixture("resource.pb") }),
    ],
  ] as const)(
    "reads a channel given as a resource reference in an .%s as unreadable",
    async (kind, files) => {
      const { channel } = await read(files, `app.${kind}`);
      expect(channel).toEqual({
        unreadable: expect.stringContaining("resource reference"),
      });
    },
  );

  it("collects UUIDv7 literals across every dex, and no substrings", async () => {
    const info = await read(
      apk({ "classes2.dex": fixture("other.dex") }),
      "a.apk",
    );
    // "id=<OTHER_UUID_V7>" in classes.dex is no whole literal; other.dex
    // returns it whole.
    expect(info.minBundleIdCandidates).toEqual([MIN_BUNDLE_ID, OTHER_UUID_V7]);
    expect((await read(apk(), "a.apk")).minBundleIdCandidates).not.toContain(
      OTHER_UUID_V7,
    );
  });

  // https://github.com/gronxb/hot-updater/issues/2158
  describe("in an app whose libraries hold SHA-256 strings of their own", () => {
    it.each([
      [
        "apk",
        apk({
          "classes.dex": fixture("marked.dex"),
          "classes2.dex": fixture("library.dex"),
        }),
      ],
      [
        "aab",
        aab({
          "base/dex/classes.dex": fixture("marked.dex"),
          "base/dex/classes2.dex": fixture("library.dex"),
        }),
      ],
      ["ipa", ipa({ "Payload/App.app/App": fixture("App-marked") })],
    ] as const)(
      "takes the fingerprint the SDK marked in an .%s",
      async (kind, files) => {
        const info = await read(files, `app.${kind}`);
        expect(info.fingerprintCandidates).toEqual([FINGERPRINT]);
        expect(
          checkNativeArtifact(info, { updateStrategy: "fingerprint" }),
        ).toMatchObject({ ok: true, build: { fingerprintHash: FINGERPRINT } });
      },
    );

    it("refuses to guess in a build from an SDK that marks no fingerprint", async () => {
      const info = await read(
        apk({ "classes2.dex": fixture("library.dex") }),
        "app.apk",
      );
      expect(info.fingerprintCandidates).toHaveLength(3);
      expect(
        checkNativeArtifact(info, { updateStrategy: "fingerprint" }),
      ).toMatchObject({
        ok: false,
        problems: [{ code: "AMBIGUOUS_FINGERPRINT" }],
      });
    });
  });

  describe("a MIN_BUNDLE_ID beside a library's UUIDv7 strings", () => {
    it.each([
      [
        "apk",
        apk({
          "classes.dex": fixture("marked-id.dex"),
          "classes2.dex": fixture("other.dex"),
        }),
      ],
      [
        "aab",
        aab({
          "base/dex/classes.dex": fixture("marked-id.dex"),
          "base/dex/classes2.dex": fixture("other.dex"),
        }),
      ],
      ["ipa", ipa({ "Payload/App.app/App": fixture("App-marked-id") })],
      // The executable's UUIDv7 must not end the search before the SDK's.
      [
        "ipa",
        ipa({
          "Payload/App.app/App": fixture("App-other"),
          "Payload/App.app/Frameworks/Sdk.framework/Sdk":
            fixture("App-marked-id"),
        }),
      ],
      [
        "ipa",
        ipa({
          "Payload/App.app/App": fixture("App-other"),
          "Payload/App.app/Frameworks/HotUpdater.framework/HotUpdater":
            fixture("App-marked-id"),
        }),
      ],
    ] as const)(
      "takes the one the SDK marked in an .%s",
      async (kind, files) => {
        const info = await read(files, `app.${kind}`);
        expect(info.minBundleIdCandidates).toEqual([MIN_BUNDLE_ID]);
        expect(
          checkNativeArtifact(info, { updateStrategy: "fingerprint" }),
        ).toMatchObject({
          ok: true,
          build: { minBundleId: MIN_BUNDLE_ID, fingerprintHash: FINGERPRINT },
        });
      },
    );

    it("refuses to guess in a build from an SDK that marks none", async () => {
      const info = await read(
        apk({ "classes2.dex": fixture("other.dex") }),
        "app.apk",
      );
      expect(
        checkNativeArtifact(info, { updateStrategy: "fingerprint" }),
      ).toMatchObject({
        ok: false,
        problems: [{ code: "AMBIGUOUS_MIN_BUNDLE_ID" }],
      });
    });

    it("reads the executable's alone when no framework marks one", async () => {
      const info = await read(
        ipa({
          "Payload/App.app/Frameworks/Other.framework/Other":
            fixture("App-other"),
        }),
        "app.ipa",
      );
      expect(info.minBundleIdCandidates).toEqual([MIN_BUNDLE_ID]);
    });
  });

  it("reads an .ipa's binary Info.plist and its executable's C strings", async () => {
    expect(await read(ipa(), "App.ipa")).toEqual({
      platform: "ios",
      kind: "ipa",
      appId: "com.example.app",
      appVersion: "1.4.0",
      buildNumber: "42",
      channel: "beta & gamma",
      minBundleIdCandidates: [MIN_BUNDLE_ID],
      fingerprintCandidates: [FINGERPRINT],
      sandbox: { code: false, declared: false },
      entry: { launchers: [], sandboxUrlScheme: null },
      builtInBundle: {
        path: "Payload/App.app/main.jsbundle",
        byteSize: BUNDLE.byteLength,
      },
    });
  });

  it("reads an XML Info.plist as it reads a binary one", async () => {
    const xml = await read(
      ipa({ "Payload/App.app/Info.plist": fixture("Info.xml.plist") }),
      "App.ipa",
    );
    expect(xml).toEqual(await read(ipa(), "App.ipa"));
  });

  it("reads a universal binary by its arm64 slice", async () => {
    const info = await read(
      ipa({ "Payload/App.app/App": fixture("App-universal") }),
      "App.ipa",
    );
    // The x86_64 slice holds OTHER_UUID_V7.
    expect(info.minBundleIdCandidates).toEqual([MIN_BUNDLE_ID]);
  });

  it("reads HotUpdater's dynamic framework alone, whatever UUIDv7 the executable holds", async () => {
    const info = await read(
      ipa({
        // The app's own code holds an unrelated UUIDv7.
        "Payload/App.app/App": fixture("App-other"),
        "Payload/App.app/Frameworks/HotUpdater.framework/HotUpdater":
          fixture("App"),
        // A framework's resource is no framework binary.
        "Payload/App.app/Frameworks/HotUpdater.framework/Info.plist":
          fixture("Info.plist"),
      }),
      "App.ipa",
    );
    expect(info.minBundleIdCandidates).toEqual([MIN_BUNDLE_ID]);
  });

  it("reads every framework when neither HotUpdater's nor the executable holds one, and keeps them all", async () => {
    const one = await read(
      ipa({
        "Payload/App.app/App": "not a Mach-O binary",
        "Payload/App.app/Frameworks/Sdk.framework/Sdk": fixture("App"),
      }),
      "App.ipa",
    );
    expect(one.minBundleIdCandidates).toEqual([MIN_BUNDLE_ID]);
    const two = await read(
      ipa({
        "Payload/App.app/App": "not a Mach-O binary",
        "Payload/App.app/Frameworks/Sdk.framework/Sdk": fixture("App"),
        "Payload/App.app/Frameworks/Other.framework/Other":
          fixture("App-other"),
      }),
      "App.ipa",
    );
    expect(two.minBundleIdCandidates).toEqual([MIN_BUNDLE_ID, OTHER_UUID_V7]);
  });

  it("reads no built-in bundle from an artifact without one", async () => {
    const files = ipa();
    delete (files as Record<string, unknown>)["Payload/App.app/main.jsbundle"];
    expect((await read(files, "App.ipa")).builtInBundle).toBeNull();
  });

  it("refuses a file that is no .ipa, .aab or .apk, and one that is no zip", async () => {
    await expect(
      readNativeArtifact(bytesSource(await zip(apk())), "app.zip"),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_FILE" });
    await expect(
      readNativeArtifact(bytesSource(BUNDLE), "app.apk"),
    ).rejects.toBeInstanceOf(NativeArtifactError);
    await expect(
      readNativeArtifact(bytesSource(await zip({ a: "b" })), "app.ipa"),
    ).rejects.toMatchObject({ code: "UNREADABLE" });
  });

  it("reads a Blob as it reads bytes", async () => {
    const bytes = await zip(aab());
    expect(
      await readNativeArtifact(blobSource(new Blob([bytes])), "a.aab"),
    ).toEqual(await readNativeArtifact(bytesSource(bytes), "a.aab"));
  });
});

describe("openZipEntry", () => {
  it("streams an entry larger than one read, byte for byte", async () => {
    // Incompressible bytes, so the deflated entry spans several reads.
    const large = new Uint8Array(3 * 1024 * 1024 + 7);
    for (let i = 0; i < large.length; i += 65536) {
      crypto.getRandomValues(large.subarray(i, i + 65536));
    }
    const source: ByteSource = bytesSource(
      await zip({ "assets/index.android.bundle": large }),
    );
    const entry = (await readZipDirectory(source)).find(
      ({ name }) => name === "assets/index.android.bundle",
    );
    expect(entry!.compressedSize).toBeGreaterThan(2 * 1024 * 1024);
    const chunks: Uint8Array[] = [];
    const reader = (await openZipEntry(source, entry!)).getReader();
    for (
      let next = await reader.read();
      !next.done;
      next = await reader.read()
    ) {
      chunks.push(next.value);
    }
    const out = Buffer.concat(chunks);
    expect(out.byteLength).toBe(large.byteLength);
    expect(Buffer.compare(out, large)).toBe(0);
  });
});

const info = (overrides: Partial<NativeArtifactInfo>): NativeArtifactInfo => ({
  ...RELEASE_ANDROID,
  kind: "aab",
  builtInBundle: {
    path: "base/assets/index.android.bundle",
    byteSize: 1,
  },
  ...overrides,
});

const codes = (result: ReturnType<typeof checkNativeArtifact>) =>
  result.ok ? [] : result.problems.map(({ code }) => code);

describe("checkNativeArtifact", () => {
  it("registers a release build by its fingerprint or its app version", () => {
    expect(
      checkNativeArtifact(info({}), { updateStrategy: "fingerprint" }),
    ).toEqual({
      ok: true,
      warnings: [],
      build: {
        platform: "android",
        kind: "aab",
        appId: "com.example.app",
        buildNumber: "42",
        minBundleId: MIN_BUNDLE_ID,
        channel: "beta",
        fingerprintHash: FINGERPRINT,
        appVersion: null,
        // The artifact's own version, which a fingerprint build has too.
        nativeAppVersion: "1.4.0",
        builtInBundlePath: "base/assets/index.android.bundle",
        sandbox: false,
        sandboxUrlScheme: null,
      },
    });
    const byVersion = checkNativeArtifact(info({ channel: null }), {
      updateStrategy: "appVersion",
    });
    expect(byVersion).toMatchObject({
      ok: true,
      build: {
        fingerprintHash: null,
        appVersion: "1.4.0",
        nativeAppVersion: "1.4.0",
        channel: "production",
      },
    });
  });

  it.each([
    [null],
    [{ unreadable: "versionName is a resource reference" }],
    [" "],
  ] as const)(
    "registers a fingerprint build whose app version is %j with none of its own",
    (appVersion) => {
      expect(
        checkNativeArtifact(info({ appVersion }), {
          updateStrategy: "fingerprint",
        }),
      ).toMatchObject({
        ok: true,
        build: { fingerprintHash: FINGERPRINT, nativeAppVersion: null },
      });
    },
  );

  it.each([
    [{ builtInBundle: null }, "fingerprint", "NO_BUILT_IN_BUNDLE"],
    [{ minBundleIdCandidates: [] }, "fingerprint", "NO_MIN_BUNDLE_ID"],
    [
      { minBundleIdCandidates: [MIN_BUNDLE_ID, OTHER_UUID_V7] },
      "fingerprint",
      "AMBIGUOUS_MIN_BUNDLE_ID",
    ],
    [{ fingerprintCandidates: [] }, "fingerprint", "NO_FINGERPRINT"],
    [
      { fingerprintCandidates: [FINGERPRINT, "a".repeat(64)] },
      "fingerprint",
      "AMBIGUOUS_FINGERPRINT",
    ],
    [{ appVersion: null }, "appVersion", "NO_APP_VERSION"],
    [
      { appVersion: { unreadable: "versionName is a resource reference" } },
      "appVersion",
      "NO_APP_VERSION",
    ],
    [{ appVersion: "beta" }, "appVersion", "INVALID_SCOPE"],
    [{ channel: " padded " }, "fingerprint", "INVALID_SCOPE"],
    [
      { channel: { unreadable: "The channel is a resource reference" } },
      "fingerprint",
      "INVALID_SCOPE",
    ],
  ] as const)("refuses %j under %s with %s", (overrides, strategy, code) => {
    expect(
      codes(
        checkNativeArtifact(info(overrides as Partial<NativeArtifactInfo>), {
          updateStrategy: strategy,
        }),
      ),
    ).toEqual([code]);
  });

  it("ignores a fingerprint under the appVersion strategy, which the app doesn't check by", () => {
    expect(
      checkNativeArtifact(info({ fingerprintCandidates: [] }), {
        updateStrategy: "appVersion",
      }).ok,
    ).toBe(true);
  });

  it("warns about, and imports, another app ID than the schemes name", () => {
    const other = checkNativeArtifact(info({}), {
      updateStrategy: "fingerprint",
      appIds: ["com.example.other"],
    });
    expect(other.ok).toBe(true);
    expect(other.warnings.map(({ code }) => code)).toEqual(["APP_ID_MISMATCH"]);
    expect(
      checkNativeArtifact(info({}), {
        updateStrategy: "fingerprint",
        appIds: ["com.example.other", "com.example.app"],
      }).warnings,
    ).toEqual([]);
  });

  it("registers under a channel it is given instead of the compiled-in one", () => {
    expect(
      checkNativeArtifact(
        info({
          channel: { unreadable: "The channel is a resource reference" },
        }),
        { updateStrategy: "fingerprint", channel: "beta-runtime" },
      ),
    ).toMatchObject({ ok: true, build: { channel: "beta-runtime" } });
    expect(
      codes(
        checkNativeArtifact(info({}), {
          updateStrategy: "fingerprint",
          channel: " padded ",
        }),
      ),
    ).toEqual(["INVALID_SCOPE"]);
  });

  it("names a simulator .app.zip an app", () => {
    expect(nativeArtifactKindOf("App.app.zip")).toBe("app");
    expect(nativeArtifactKindOf("App.zip")).toBeNull();
  });

  it("names every problem at once", () => {
    expect(
      codes(
        checkNativeArtifact(
          info({ builtInBundle: null, minBundleIdCandidates: [] }),
          { updateStrategy: "fingerprint" },
        ),
      ),
    ).toEqual(["NO_BUILT_IN_BUNDLE", "NO_MIN_BUNDLE_ID"]);
  });

  it("names the native build an artifact is already registered as", () => {
    expect(alreadyImportedProblem(MIN_BUNDLE_ID, "nb-1")).toEqual({
      code: "ALREADY_IMPORTED",
      nativeBuildId: "nb-1",
      message: expect.stringContaining("native build nb-1"),
    });
    expect(alreadyImportedProblem(MIN_BUNDLE_ID, null)).not.toHaveProperty(
      "nativeBuildId",
    );
  });
});

describe("the sandbox layer", () => {
  const sandboxApk = (overrides: Record<string, Uint8Array> = {}) =>
    apk({
      "AndroidManifest.xml": fixture("sandbox.axml"),
      "classes.dex": fixture("sandbox.dex"),
      ...overrides,
    });
  const sandboxIpa = (overrides: Record<string, Uint8Array> = {}) =>
    ipa({
      "Payload/App.app/Info.plist": fixture("Info.sandbox.plist"),
      "Payload/App.app/App": fixture("App-sandbox"),
      ...overrides,
    });

  it.each([
    ["apk", apk()],
    ["ipa", ipa()],
  ] as const)("finds none of it in a normal .%s", async (kind, files) => {
    const { sandbox } = await read(files, `app.${kind}`);
    expect(sandbox).toEqual({ code: false, declared: false });
  });

  it("finds it in an .apk, an .aab and an .ipa from the real toolchains", async () => {
    const whole = { code: true, declared: true };
    expect((await read(sandboxApk(), "app.apk")).sandbox).toEqual(whole);
    expect((await read(sandboxIpa(), "app.ipa")).sandbox).toEqual(whole);
    expect(
      (
        await read(
          aab({
            "base/manifest/AndroidManifest.xml": fixture("sandbox.pb"),
            "base/dex/classes.dex": fixture("sandbox.dex"),
          }),
          "app.aab",
        )
      ).sandbox,
    ).toEqual(whole);
  });

  it.each([
    ["only its code", { "AndroidManifest.xml": fixture("release.axml") }],
    ["only its manifest entry", { "classes.dex": fixture("classes.dex") }],
  ] as const)("refuses an .apk with %s", async (_, files) => {
    const checked = checkNativeArtifact(
      await read(sandboxApk(files), "app.apk"),
      { updateStrategy: "fingerprint" },
    );
    expect(codes(checked)).toEqual(["SANDBOX_MISMATCH"]);
  });

  it("registers a sandbox build and a normal one on the channel each compiled in", async () => {
    expect(
      checkNativeArtifact(await read(sandboxApk(), "app.apk"), {
        updateStrategy: "fingerprint",
      }),
    ).toMatchObject({ ok: true, build: { channel: "sandbox-release" } });
    expect(
      checkNativeArtifact(await read(apk(), "app.apk"), {
        updateStrategy: "fingerprint",
      }),
    ).toMatchObject({ ok: true, build: { channel: "beta" } });
  });

  it("says whether the build it registers is a sandbox build", async () => {
    expect(
      checkNativeArtifact(await read(sandboxApk(), "app.apk"), {
        updateStrategy: "fingerprint",
      }),
    ).toMatchObject({
      ok: true,
      build: { sandbox: true, sandboxUrlScheme: "hu-sandbox-com-example-app" },
    });
    expect(
      checkNativeArtifact(await read(apk(), "app.apk"), {
        updateStrategy: "fingerprint",
      }),
    ).toMatchObject({ ok: true, build: { sandbox: false } });
  });

  it("registers a sandbox build on the channel the app reports, and a normal build on any", async () => {
    const onChannel = async (
      files: Record<string, Uint8Array | string>,
      channel: string,
    ) =>
      checkNativeArtifact(await read(files, "app.apk"), {
        updateStrategy: "fingerprint",
        channel,
      });
    expect(await onChannel(sandboxApk(), "pr-134")).toMatchObject({
      ok: true,
      build: { channel: "pr-134", sandbox: true },
    });
    expect(await onChannel(apk(), "sandbox-release")).toMatchObject({
      ok: true,
      build: { channel: "sandbox-release", sandbox: false },
    });
  });

  it("reads who takes the launcher and the links, from the artifact", async () => {
    const expected = {
      launchers: ["com.hotupdater.HotUpdaterSandboxActivity"],
      sandboxUrlScheme: "hu-sandbox-com-example-app",
    };
    expect((await read(sandboxApk(), "app.apk")).entry).toEqual(expected);
    expect(
      (
        await read(
          {
            "base/manifest/AndroidManifest.xml": fixture("sandbox.pb"),
            "base/dex/classes.dex": fixture("sandbox.dex"),
          },
          "app.aab",
        )
      ).entry,
    ).toEqual(expected);
    expect((await read(sandboxIpa(), "app.ipa")).entry).toEqual({
      launchers: [],
      sandboxUrlScheme: "hu-sandbox-com-example-app",
    });
  });

  it("reads the URL scheme a scheme set, by the sandbox's activity and URL type", async () => {
    const expected = {
      launchers: ["com.hotupdater.HotUpdaterSandboxActivity"],
      sandboxUrlScheme: "acme-preview",
    };
    expect(
      (
        await read(
          sandboxApk({ "AndroidManifest.xml": fixture("sandbox-custom.axml") }),
          "app.apk",
        )
      ).entry,
    ).toEqual(expected);
    expect(
      (
        await read(
          {
            "base/manifest/AndroidManifest.xml": fixture("sandbox-custom.pb"),
            "base/dex/classes.dex": fixture("sandbox.dex"),
          },
          "app.aab",
        )
      ).entry,
    ).toEqual(expected);
    // The app's own URL type comes first, and its scheme isn't the sandbox's.
    expect(
      (
        await read(
          sandboxIpa({
            "Payload/App.app/Info.plist": fixture("Info.sandbox-custom.plist"),
          }),
          "app.ipa",
        )
      ).entry,
    ).toEqual({ launchers: [], sandboxUrlScheme: "acme-preview" });
  });

  it.each(["axml", "pb"])(
    "reads the scheme the activity's meta-data names, not the first of its links, from .%s",
    async (format) => {
      const schemeOf = async (name: string) =>
        (format === "axml"
          ? await read(
              sandboxApk({ "AndroidManifest.xml": fixture(`${name}.axml`) }),
              "app.apk",
            )
          : await read(
              {
                "base/manifest/AndroidManifest.xml": fixture(`${name}.pb`),
                "base/dex/classes.dex": fixture("sandbox.dex"),
              },
              "app.aab",
            )
        ).entry.sandboxUrlScheme;
      // The app's own link comes first on the sandbox's activity.
      expect(await schemeOf("sandbox-other-first")).toBe("acme-preview");
      // The meta-data names a scheme the activity doesn't take.
      expect(await schemeOf("sandbox-mismatch")).toBeNull();
      // A build from before the meta-data: the derived scheme's prefix.
      expect(await schemeOf("sandbox")).toBe("hu-sandbox-com-example-app");
    },
  );

  it("refuses a sandbox build whose meta-data names a scheme it doesn't register", async () => {
    expect(
      codes(
        checkNativeArtifact(
          await read(
            sandboxApk({
              "AndroidManifest.xml": fixture("sandbox-mismatch.axml"),
            }),
            "app.apk",
          ),
          { updateStrategy: "fingerprint" },
        ),
      ),
    ).toEqual(["SANDBOX_MISMATCH"]);
  });

  it("reads the scheme the Info.plist records, only when its sandbox URL type holds it alone", async () => {
    const schemeOf = async (plist: string) =>
      (
        await read(
          sandboxIpa({ "Payload/App.app/Info.plist": fixture(plist) }),
          "app.ipa",
        )
      ).entry.sandboxUrlScheme;
    expect(await schemeOf("Info.sandbox-recorded.plist")).toBe("acme-preview");
    expect(await schemeOf("Info.sandbox-recorded-mismatch.plist")).toBeNull();
    // A prerelease's artifact recorded none: its URL type's one scheme.
    expect(await schemeOf("Info.sandbox-custom.plist")).toBe("acme-preview");
  });

  it.each([
    ["an empty string", "empty"],
    ["a number", "int"],
    ["a boolean", "bool"],
    ["a scheme with no URL type of the name", "unnamed"],
    ["a scheme two URL types of the name hold", "twice"],
  ])(
    "reads no scheme from a recorded %s, with no fallback",
    async (_, name) => {
      expect(
        (
          await read(
            sandboxIpa({
              "Payload/App.app/Info.plist": fixture(
                `Info.sandbox-recorded-${name}.plist`,
              ),
            }),
            "app.ipa",
          )
        ).entry.sandboxUrlScheme,
      ).toBeNull();
    },
  );

  it("records a scheme by one rule: present, lower-case ASCII as written, the one named type's alone", () => {
    const named = (schemes: unknown[]) => ({
      CFBundleURLName: "hot-updater-sandbox",
      CFBundleURLSchemes: schemes,
    });
    expect(recordedSandboxUrlScheme(undefined, [named(["x"])])).toBeUndefined();
    expect(
      recordedSandboxUrlScheme("acme-preview", [named(["acme-preview"])]),
    ).toBe("acme-preview");
    for (const [recorded, types] of [
      ["", [named([""])]],
      [42, [named(["acme-preview"])]],
      [true, [named(["acme-preview"])]],
      ["\u212A-preview", [named(["\u212A-preview"])]],
      ["Acme-Preview", [named(["Acme-Preview"])]],
      ["acme-preview", [named(["app-login"])]],
      ["acme-preview", [named(["acme-preview", "app-login"])]],
      ["acme-preview", []],
      ["acme-preview", [named(["acme-preview"]), named(["acme-preview"])]],
    ] as const) {
      expect(recordedSandboxUrlScheme(recorded, types)).toBeNull();
    }
  });

  it("reads no scheme from a URL type of the sandbox's name that holds two", async () => {
    expect(
      (
        await read(
          sandboxIpa({
            "Payload/App.app/Info.plist": fixture(
              "Info.sandbox-two-schemes.plist",
            ),
          }),
          "app.ipa",
        )
      ).entry.sandboxUrlScheme,
    ).toBeNull();
  });

  it("reads an unnamed URL type by the derived scheme's prefix, and no other", async () => {
    expect(
      (
        await read(
          sandboxIpa({
            "Payload/App.app/Info.plist": fixture("Info.sandbox-unnamed.plist"),
          }),
          "app.ipa",
        )
      ).entry.sandboxUrlScheme,
    ).toBe("hu-sandbox-com-example-app");
    expect((await read(ipa(), "app.ipa")).entry.sandboxUrlScheme).toBeNull();
    expect((await read(apk(), "app.apk")).entry.sandboxUrlScheme).toBeNull();
  });

  it.each(["axml", "pb"])(
    "reads an alias as a launcher of its own, from .%s",
    async (format) => {
      const manifest = fixture(`launcher.${format}`);
      const { entry } =
        format === "axml"
          ? await read(apk({ "AndroidManifest.xml": manifest }), "app.apk")
          : await read(
              aab({ "base/manifest/AndroidManifest.xml": manifest }),
              "app.aab",
            );
      expect(entry.launchers).toEqual([
        "com.example.app.MainActivity",
        "com.example.app.Launcher",
      ]);
    },
  );

  const whole = { sandbox: { code: true, declared: true } };
  const sandboxEntry = {
    launchers: ["com.hotupdater.HotUpdaterSandboxActivity"],
    sandboxUrlScheme: "hu-sandbox-com-example-app",
  };

  it("refuses a sandbox build the app's launcher still opens, or two", () => {
    for (const launchers of [
      [],
      ["com.example.app.MainActivity"],
      ["com.hotupdater.HotUpdaterSandboxActivity", "com.example.app.Launcher"],
    ]) {
      expect(
        sandboxArtifactProblem(
          info({ ...whole, entry: { ...sandboxEntry, launchers } }),
        )?.code,
      ).toBe("SANDBOX_MISMATCH");
    }
    expect(
      sandboxArtifactProblem(
        info({
          ...whole,
          entry: {
            ...sandboxEntry,
            launchers: ["com.example.app.MainActivity"],
          },
        }),
      )?.message,
    ).toBe(
      "The .aab is a sandbox build, but its launcher is com.example.app.MainActivity.\nBuild it again with hot-updater native-build.",
    );
    expect(
      sandboxArtifactProblem(info({ ...whole, entry: sandboxEntry })),
    ).toBeNull();
  });

  it("refuses a sandbox build no link can open", () => {
    expect(
      sandboxArtifactProblem(
        info({
          ...whole,
          entry: { ...sandboxEntry, sandboxUrlScheme: null },
        }),
      )?.message,
    ).toBe(
      "The .aab is a sandbox build with no sandbox URL scheme, so no link can open it.\nBuild it again with hot-updater native-build.",
    );
  });

  it("takes a sandbox build on any channel, and a normal build on a channel named sandbox-*", () => {
    // The channel no longer marks a sandbox build: the artifact does.
    for (const channel of ["pr-134", "production"]) {
      expect(
        checkNativeArtifact(info({ ...whole, entry: sandboxEntry, channel }), {
          updateStrategy: "fingerprint",
        }),
      ).toMatchObject({ ok: true, build: { channel, sandbox: true } });
    }
    expect(
      checkNativeArtifact(info({ channel: "sandbox-release" }), {
        updateStrategy: "fingerprint",
      }),
    ).toMatchObject({
      ok: true,
      build: { channel: "sandbox-release", sandbox: false },
    });
  });

  describe("preview links", () => {
    const vectors = JSON.parse(
      readFileSync(
        join(
          fixtures,
          "../../../../test-utils/fixtures/sandbox-preview-links.json",
        ),
        "utf-8",
      ),
    ) as {
      valid: {
        link: string;
        urlScheme: string;
        channel: string;
        fingerprintHash: string;
        platform?: "ios" | "android";
      }[];
      invalid: string[];
    };

    it.each(vectors.valid)("reads $link", ({ link, ...expected }) => {
      expect(parsePreviewLink(link)).toEqual(expected);
    });

    it.each(vectors.invalid)("refuses %j", (link) => {
      expect(parsePreviewLink(link)).toBeNull();
    });

    it("reads back what it creates, from the app's ID before any suffix", () => {
      const link = createPreviewLink({
        appId: "com.Example.app",
        channel: "pr 12/b",
        fingerprintHash: "abc",
      });
      expect(link).toBe(
        "hu-sandbox-com-example-app://hot-updater/preview?channel=pr%2012%2Fb&fingerprint=abc",
      );
      expect(parsePreviewLink(link)).toEqual({
        urlScheme: "hu-sandbox-com-example-app",
        channel: "pr 12/b",
        fingerprintHash: "abc",
      });
    });

    it("creates a link of the URL scheme a build registered, over the derived one", () => {
      const link = createPreviewLink({
        urlScheme: "acme-preview",
        appId: "com.example.app",
        channel: "pr-12",
        fingerprintHash: "abc",
      });
      expect(link).toBe(
        "acme-preview://hot-updater/preview?channel=pr-12&fingerprint=abc",
      );
      expect(parsePreviewLink(link)).toEqual({
        urlScheme: "acme-preview",
        channel: "pr-12",
        fingerprintHash: "abc",
      });
    });

    it("names the platform a link is for, which the other platform's build refuses", () => {
      const link = createPreviewLink({
        urlScheme: "acme-preview",
        channel: "pr-12",
        fingerprintHash: "abc",
        platform: "android",
      });
      expect(link).toBe(
        "acme-preview://hot-updater/preview?channel=pr-12&fingerprint=abc&platform=android",
      );
      expect(parsePreviewLink(link)).toEqual({
        urlScheme: "acme-preview",
        channel: "pr-12",
        fingerprintHash: "abc",
        platform: "android",
      });
    });

    it("creates no link for a channel no release can target", () => {
      expect(() =>
        createPreviewLink({
          appId: "com.example.app",
          channel: " pr-12",
          fingerprintHash: "abc",
        }),
      ).toThrow("trimmed");
    });

    it("creates no link for a platform other than ios or android", () => {
      expect(() =>
        createPreviewLink({
          appId: "com.example.app",
          channel: "pr-12",
          fingerprintHash: "abc",
          platform: "Android" as "android",
        }),
      ).toThrow("ios or android");
    });
  });

  it("derives a URL scheme any platform takes", () => {
    expect(sandboxUrlSchemeOf("com.Example.example_app")).toBe(
      "hu-sandbox-com-example-example-app",
    );
  });

  it("takes a configured URL scheme of the URI syntax, in lower case, that no system owns", () => {
    for (const scheme of [
      "acme-preview",
      "a",
      "acme.preview+qa-2",
      `a${"b".repeat(63)}`,
    ]) {
      expect(isConfigurableSandboxUrlScheme(scheme)).toBe(true);
    }
    for (const scheme of [
      "",
      "Acme",
      "1app",
      "-app",
      "acme_preview",
      "acme preview",
      "acme://x",
      `a${"b".repeat(64)}`,
      "http",
      "https",
      "file",
      "data",
      "javascript",
      "true",
      "false",
    ]) {
      expect(isConfigurableSandboxUrlScheme(scheme)).toBe(false);
    }
  });
});
