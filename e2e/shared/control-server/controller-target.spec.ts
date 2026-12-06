import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

const jobs = vi.hoisted(() => ({
  start: vi.fn(() => "bootstrap-job"),
  get: vi.fn(() => ({ status: "running" })),
}));

// Import the production controller without loading a provider or executing a job.
vi.mock("../published.ts", () => ({
  importPublished: async () => ({}),
  publishedBin: () => "/unused/hot-updater",
}));
vi.mock("./control-jobs.ts", () => ({ createControlJobs: () => jobs }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.resetModules();
});

describe("control-server target ownership", () => {
  it("builds OTA artifacts for the production React runtime despite inherited development settings", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("BABEL_ENV", "development");
    vi.stubEnv("HOT_UPDATER_E2E_PLATFORM", "ios");
    vi.stubEnv("HOT_UPDATER_E2E_APP_ID", "app.example");
    vi.stubEnv("HOT_UPDATER_E2E_DEVICE_ID", "leased-device");
    vi.stubEnv("HOT_UPDATER_E2E_RESULTS_DIR", "/unused/results");
    vi.stubEnv(
      "HOT_UPDATER_E2E_APP_BASE_URL",
      "http://127.0.0.1:3009/hot-updater",
    );
    const { getHotUpdaterControlEnv } = await import("./controller.ts");

    const childEnv = { ...process.env, ...getHotUpdaterControlEnv() };

    expect(childEnv).toMatchObject({
      NODE_ENV: "production",
      BABEL_ENV: "production",
      HOT_UPDATER_CONTROL_BASE_URL: "http://127.0.0.1:3009/hot-updater",
    });
    expect(process.env.NODE_ENV).toBe("development");
    expect(process.env.BABEL_ENV).toBe("development");
    expect(jobs.start).not.toHaveBeenCalled();
  });

  it("packages only the active profile's assets across consecutive deploys", async () => {
    const root = await fs.mkdtemp(
      path.join(os.tmpdir(), "ota-asset-sequence-"),
    );
    try {
      vi.stubEnv("HOT_UPDATER_E2E_EXAMPLE_DIR", root);
      vi.stubEnv("HOT_UPDATER_E2E_PLATFORM", "android");
      vi.stubEnv("HOT_UPDATER_E2E_APP_ID", "app.example");
      vi.stubEnv("HOT_UPDATER_E2E_DEVICE_ID", "leased-device");
      vi.stubEnv("HOT_UPDATER_E2E_RESULTS_DIR", path.join(root, "results"));
      const { prepareDeployFixtureAssets } = await import("./controller.ts");
      const directory = path.join(root, "src/test");
      await fs.mkdir(directory, { recursive: true });
      const original = "builtin_reuse.png";
      await fs.writeFile(path.join(directory, original), "embedded");
      const files = () => fs.readdir(directory);

      await prepareDeployFixtureAssets("multiAssetReplacement", "multi");
      expect(
        (await files()).filter((name) => name.endsWith(".bmp")),
      ).toHaveLength(4);
      await prepareDeployFixtureAssets("default", "store-update");
      expect(await files()).toEqual([original]);

      await prepareDeployFixtureAssets("sizeAwareLargeDiff", "large");
      expect(await files()).toContain(
        "_fixture-size-aware-large-compressible.bmp",
      );
      await prepareDeployFixtureAssets("assetHeavy", "archive");
      expect((await files()).sort()).toEqual([
        "_fixture-asset-heavy",
        original,
      ]);
      await prepareDeployFixtureAssets("default", "store-update");
      expect(await files()).toEqual([original]);
      expect(await fs.readFile(path.join(directory, original), "utf8")).toBe(
        "embedded",
      );
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("makes only an update for another native build depend on the target's packages", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "nitro-manifest-"));
    try {
      vi.stubEnv("HOT_UPDATER_E2E_TARGET", "nitro-ui");
      vi.stubEnv("HOT_UPDATER_E2E_EXAMPLE_DIR", root);
      vi.stubEnv("HOT_UPDATER_E2E_PLATFORM", "android");
      vi.stubEnv("HOT_UPDATER_E2E_APP_ID", "app.example");
      vi.stubEnv("HOT_UPDATER_E2E_DEVICE_ID", "leased-device");
      vi.stubEnv("HOT_UPDATER_E2E_RESULTS_DIR", path.join(root, "results"));
      const { prepareDeployFixtureAssets } = await import("./controller.ts");
      const manifestFile = path.join(root, "package.json");
      const example = `${JSON.stringify({ name: "app", dependencies: { react: "19.3.0" } })}\n`;
      await fs.writeFile(manifestFile, example);

      await prepareDeployFixtureAssets("default", "first-deploy");
      expect(await fs.readFile(manifestFile, "utf8")).toBe(example);

      await prepareDeployFixtureAssets("otherNativeCompatibilityKey", "other");
      expect(JSON.parse(await fs.readFile(manifestFile, "utf8"))).toEqual({
        name: "app",
        dependencies: { react: "19.3.0", "nitro-ui-navigation": "0.3.0" },
      });

      await prepareDeployFixtureAssets("default", "current");
      expect(await fs.readFile(manifestFile, "utf8")).toBe(example);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("writes Nitro UI's fixture images as PNG files and reports their hashes", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "nitro-fixtures-"));
    try {
      vi.stubEnv("HOT_UPDATER_E2E_TARGET", "nitro-ui");
      vi.stubEnv("HOT_UPDATER_E2E_EXAMPLE_DIR", root);
      vi.stubEnv("HOT_UPDATER_E2E_PLATFORM", "android");
      vi.stubEnv("HOT_UPDATER_E2E_APP_ID", "app.example");
      vi.stubEnv("HOT_UPDATER_E2E_DEVICE_ID", "leased-device");
      vi.stubEnv("HOT_UPDATER_E2E_RESULTS_DIR", path.join(root, "results"));
      const { prepareDeployFixtureAssets } = await import("./controller.ts");
      const directory = path.join(root, "src/test");
      await fs.mkdir(directory, { recursive: true });
      const imported = "_fixture-multi-asset-a.png";
      await fs.writeFile(path.join(directory, imported), "embedded");
      const files = () => fs.readdir(directory);
      const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

      await prepareDeployFixtureAssets("default", "first-deploy");
      expect(await files()).toEqual([imported]);

      const hashes = await prepareDeployFixtureAssets(
        "multiAssetReplacement",
        "multi",
      );
      const images = (await files()).filter((name) => name.endsWith(".png"));
      expect(images).toHaveLength(4);
      for (const name of images) {
        const bytes = await fs.readFile(path.join(directory, name));
        expect(bytes.subarray(0, 8)).toEqual(signature);
      }
      const replaced = await fs.readFile(path.join(directory, imported));
      expect(hashes["assets/src/test/_fixture-multi-asset-a.bmp"]).toBe(
        createHash("sha256").update(replaced).digest("hex"),
      );
      expect(Object.keys(hashes)).toHaveLength(4);

      await expect(
        prepareDeployFixtureAssets("default", "store-update"),
      ).resolves.toEqual({});
      expect(await files()).toEqual([imported]);
      expect(await fs.readFile(path.join(directory, imported), "utf8")).toBe(
        "embedded",
      );
      await prepareDeployFixtureAssets("sizeAwareLargeDiff", "large");
      expect(await files()).toContain(
        "_fixture-size-aware-large-compressible.png",
      );
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("rejects another device before bootstrap and after the configured target owns a job", async () => {
    vi.stubEnv("HOT_UPDATER_E2E_PLATFORM", "ios");
    vi.stubEnv("HOT_UPDATER_E2E_APP_ID", "app.example");
    vi.stubEnv("HOT_UPDATER_E2E_DEVICE_ID", "leased-device");
    vi.stubEnv("HOT_UPDATER_E2E_RESULTS_DIR", "/unused/results");
    const { startBootstrapJob } = await import("./controller.ts");

    expect(() => startBootstrapJob({ deviceId: "another-device" })).toThrow(
      "Bootstrap device must match the configured target",
    );
    expect(jobs.start).not.toHaveBeenCalled();
    expect(startBootstrapJob({ deviceId: "leased-device" })).toBe(
      "bootstrap-job",
    );
    expect(() => startBootstrapJob({ deviceId: "another-device" })).toThrow(
      "Bootstrap device must match the configured target",
    );
    expect(startBootstrapJob({ deviceId: "leased-device" })).toBe(
      "bootstrap-job",
    );
    expect(jobs.start).toHaveBeenCalledTimes(1);
  });
});
