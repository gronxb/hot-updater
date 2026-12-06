import fs from "node:fs/promises";
import Module from "node:module";
import os from "node:os";
import path from "node:path";

import { reactNativeCliFingerprint } from "@hot-updater-internal/react-native-tools/fingerprint";
import { getCwd } from "@hot-updater/cli-tools";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { computeRecordedFingerprintHash } from "./recorded";

vi.mock("@hot-updater/cli-tools", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@hot-updater/cli-tools")>()),
  getCwd: vi.fn(),
}));
vi.mock("@hot-updater-internal/react-native-tools/fingerprint", () => ({
  reactNativeCliFingerprint: vi.fn(),
}));

let project: string;

beforeEach(async () => {
  project = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "hot-updater-recorded-")),
  );
  vi.mocked(getCwd).mockReturnValue(project);
  await fs.writeFile(path.join(project, "package.json"), "{}");
  // A bare adapter whose fingerprint echoes what it receives.
  const bare = path.join(project, "node_modules/@hot-updater/bare");
  await fs.mkdir(bare, { recursive: true });
  await fs.writeFile(
    path.join(bare, "package.json"),
    JSON.stringify({ name: "@hot-updater/bare", main: "index.js" }),
  );
  await fs.writeFile(
    path.join(bare, "index.js"),
    "exports.bareFingerprint = async (cwd, options) => ({ hash: `computed:${options.platform}:${options.nativeVersion}:${JSON.stringify(options.extraSources)}`, sources: [] });",
  );
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(project, { recursive: true, force: true });
});

const writeFingerprintJson = (value: unknown) =>
  fs.writeFile(path.join(project, "fingerprint.json"), JSON.stringify(value));

describe("computeRecordedFingerprintHash", () => {
  it("computes the fingerprint with the recorded adapter and inputs", async () => {
    await writeFingerprintJson({
      ios: { hash: "recorded-ios", sources: [] },
      android: { hash: "recorded-android", sources: [] },
      inputs: { adapter: "bare", extraSources: ["config"], nativeVersion: 2 },
    });

    await expect(computeRecordedFingerprintHash("ios")).resolves.toEqual({
      hash: 'computed:ios:2:["config"]',
      recorded: "recorded-ios",
    });
  });

  it("loads a React Native CLI fingerprint from the SDK adapter subpath", async () => {
    const sdk = path.join(project, "node_modules/@hot-updater/react-native");
    await fs.mkdir(sdk, { recursive: true });
    await fs.writeFile(
      path.join(sdk, "package.json"),
      JSON.stringify({ exports: { "./adapter": "./adapter.cjs" } }),
    );
    await fs.writeFile(
      path.join(sdk, "adapter.cjs"),
      "exports.reactNativeCliFingerprint = async () => ({ hash: 'from-sdk', sources: [] });",
    );
    await writeFingerprintJson({
      ios: { hash: "recorded" },
      inputs: { adapter: "react-native-cli" },
    });
    await expect(computeRecordedFingerprintHash("ios")).resolves.toEqual({
      hash: "from-sdk",
      recorded: "recorded",
    });
  });

  it("computes a One app's fingerprint with @hot-updater/one", async () => {
    const one = path.join(project, "node_modules/@hot-updater/one");
    await fs.mkdir(one, { recursive: true });
    await fs.writeFile(
      path.join(one, "package.json"),
      JSON.stringify({ name: "@hot-updater/one", main: "index.js" }),
    );
    await fs.writeFile(
      path.join(one, "index.js"),
      "exports.oneFingerprint = async (cwd, options) => ({ hash: `one:${options.platform}`, sources: [] });",
    );
    await writeFingerprintJson({
      ios: { hash: "recorded-ios", sources: [] },
      android: { hash: "recorded-android", sources: [] },
      inputs: { adapter: "one" },
    });

    await expect(computeRecordedFingerprintHash("android")).resolves.toEqual({
      hash: "one:android",
      recorded: "recorded-android",
    });
  });

  it("loads a custom adapter's fingerprint declared in its root metadata file", async () => {
    const pkg = path.join(project, "node_modules/vendor-adapter");
    await fs.mkdir(pkg, { recursive: true });
    await fs.writeFile(
      path.join(project, "package.json"),
      JSON.stringify({ devDependencies: { "vendor-adapter": "1.0.0" } }),
    );
    await fs.writeFile(
      path.join(pkg, "package.json"),
      JSON.stringify({
        name: "vendor-adapter",
        exports: {
          "./build": { import: "./build.mjs" },
        },
      }),
    );
    await fs.writeFile(
      path.join(pkg, "metadata.json"),
      JSON.stringify({
        fingerprint: { entry: "./build", export: "nativeFingerprint" },
      }),
    );
    await fs.writeFile(
      path.join(pkg, "build.mjs"),
      "export const nativeFingerprint = async (_, options) => ({ hash: options.platform, sources: [] })",
    );
    await writeFingerprintJson({
      ios: { hash: "saved" },
      inputs: { adapter: "custom", fingerprintPackage: "vendor-adapter" },
    });
    await expect(computeRecordedFingerprintHash("ios")).resolves.toEqual({
      hash: "ios",
      recorded: "saved",
    });
  });

  it.each(["../outside.js", "./hidden", "https://example.org/adapter.mjs"])(
    "ignores a declared owner that does not expose %s as a public package entry",
    async (entry) => {
      const pkg = path.join(project, "node_modules/vendor-adapter");
      await fs.mkdir(pkg, { recursive: true });
      await fs.writeFile(
        path.join(project, "package.json"),
        JSON.stringify({ dependencies: { "vendor-adapter": "1" } }),
      );
      await fs.writeFile(
        path.join(pkg, "package.json"),
        JSON.stringify({
          name: "vendor-adapter",
          exports: {
            ".": "./index.cjs",
          },
        }),
      );
      await fs.writeFile(
        path.join(pkg, "metadata.json"),
        JSON.stringify({ fingerprint: { entry, export: "fingerprint" } }),
      );
      await fs.writeFile(
        path.join(pkg, "hidden.js"),
        "throw new Error('must not load')",
      );
      await writeFingerprintJson({
        ios: { hash: "saved" },
        inputs: { adapter: "custom", fingerprintPackage: "vendor-adapter" },
      });
      await expect(computeRecordedFingerprintHash("ios")).resolves.toEqual({
        hash: "saved",
        recorded: "saved",
      });
    },
  );

  it.each(["package-manifest-only", "missing", "not-json", "outside-package"])(
    "ignores %s fingerprint metadata rather than running the adapter",
    async (mode) => {
      const pkg = path.join(project, "node_modules/vendor-adapter");
      await fs.mkdir(pkg, { recursive: true });
      await fs.writeFile(
        path.join(project, "package.json"),
        JSON.stringify({ dependencies: { "vendor-adapter": "1" } }),
      );
      const declaration = {
        fingerprint: { entry: "./build", export: "fingerprint" },
      };
      await fs.writeFile(
        path.join(pkg, "package.json"),
        JSON.stringify({
          name: "vendor-adapter",
          exports: {
            "./build": "./build.cjs",
          },
          ...(mode === "package-manifest-only" && { hotUpdater: declaration }),
        }),
      );
      await fs.writeFile(
        path.join(pkg, "build.cjs"),
        "throw Error('must not load adapter code')",
      );
      if (mode === "not-json") {
        await fs.writeFile(
          path.join(pkg, "metadata.json"),
          "throw Error('must not load metadata as code')",
        );
      } else if (mode === "outside-package") {
        const target = path.join(project, "outside.json");
        await fs.writeFile(target, JSON.stringify(declaration));
        await fs.symlink(target, path.join(pkg, "metadata.json"));
      }
      await writeFingerprintJson({
        ios: { hash: "saved" },
        inputs: { adapter: "custom", fingerprintPackage: "vendor-adapter" },
      });
      await expect(computeRecordedFingerprintHash("ios")).resolves.toEqual({
        hash: "saved",
        recorded: "saved",
      });
    },
  );

  it.each([
    "node:fs",
    "./local.js",
    "@scope/../local",
    "constructor",
    "@hot-updater/bare",
  ])(
    "never executes an undeclared or invalid fingerprint package %s",
    async (owner) => {
      await writeFingerprintJson({
        ios: { hash: "saved" },
        inputs: { adapter: "bare", fingerprintPackage: owner },
      });
      await expect(computeRecordedFingerprintHash("ios")).resolves.toEqual({
        hash: "saved",
        recorded: "saved",
      });
      expect(console.error).toHaveBeenCalledWith(
        expect.stringContaining("does not declare a fingerprint package"),
      );
    },
  );

  it("embeds the recorded hash with a warning when fingerprint.json records no inputs", async () => {
    await writeFingerprintJson({
      ios: { hash: "recorded-ios", sources: [] },
      android: { hash: "recorded-android", sources: [] },
    });

    await expect(computeRecordedFingerprintHash("android")).resolves.toEqual({
      hash: "recorded-android",
      recorded: "recorded-android",
    });
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("records no inputs"),
    );
  });

  it("embeds the recorded hash with a warning for an adapter that needs the config", async () => {
    await writeFingerprintJson({
      ios: { hash: "recorded-ios", sources: [] },
      android: { hash: "recorded-android", sources: [] },
      inputs: { adapter: "custom" },
    });

    await expect(computeRecordedFingerprintHash("ios")).resolves.toEqual({
      hash: "recorded-ios",
      recorded: "recorded-ios",
    });
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('"custom" build adapter'),
    );
  });

  it("embeds the recorded hash with a warning for an adapter version without the export", async () => {
    await fs.writeFile(
      path.join(project, "node_modules/@hot-updater/bare/index.js"),
      "exports.bare = () => ({});",
    );
    await writeFingerprintJson({
      ios: { hash: "recorded-ios", sources: [] },
      android: { hash: "recorded-android", sources: [] },
      inputs: { adapter: "bare" },
    });

    await expect(computeRecordedFingerprintHash("ios")).resolves.toEqual({
      hash: "recorded-ios",
      recorded: "recorded-ios",
    });
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("does not export bareFingerprint"),
    );
  });

  it("embeds the recorded hash with a warning when the recorded adapter is not installed", async () => {
    await writeFingerprintJson({
      ios: { hash: "recorded-ios", sources: [] },
      android: { hash: "recorded-android", sources: [] },
      inputs: { adapter: "expo" },
    });
    // pnpm puts the workspace's hoisted packages on NODE_PATH for the tests.
    const nodePath = process.env["NODE_PATH"];
    const initPaths = () =>
      (Module as unknown as { _initPaths: () => void })._initPaths();
    delete process.env["NODE_PATH"];
    initPaths();
    try {
      await expect(computeRecordedFingerprintHash("ios")).resolves.toEqual({
        hash: "recorded-ios",
        recorded: "recorded-ios",
      });
    } finally {
      if (nodePath !== undefined) process.env["NODE_PATH"] = nodePath;
      initPaths();
    }
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("@hot-updater/expo is not installed"),
    );
  });

  it("computes React Native CLI's fingerprint for an adapter without its own", async () => {
    vi.mocked(reactNativeCliFingerprint).mockResolvedValue({
      hash: "react-native-cli",
      sources: [],
    });
    await writeFingerprintJson({
      ios: { hash: "recorded-ios", sources: [] },
      android: { hash: "recorded-android", sources: [] },
      inputs: { adapter: "react-native", nativeVersion: 3 },
    });

    await expect(computeRecordedFingerprintHash("ios")).resolves.toEqual({
      hash: "react-native-cli",
      recorded: "recorded-ios",
    });
    expect(reactNativeCliFingerprint).toHaveBeenCalledWith(project, {
      platform: "ios",
      nativeVersion: 3,
    });
  });

  it("fails without fingerprint.json", async () => {
    await expect(computeRecordedFingerprintHash("ios")).rejects.toThrow(
      "fingerprint.json was not found",
    );
  });
});
