import crypto from "crypto";
import fs from "fs/promises";
import os from "os";
import path from "path";

import { afterEach, describe, expect, it } from "vitest";

import {
  createBundleManifest,
  writeBundleManifest,
  writeBundleManifestFile,
} from "./bundleManifest";

const createdDirectories: string[] = [];

const hash = (value: string) =>
  crypto.createHash("sha256").update(value).digest("hex");

describe("bundleManifest", () => {
  afterEach(async () => {
    await Promise.all(
      createdDirectories.map((directory) =>
        fs.rm(directory, { recursive: true, force: true }),
      ),
    );
    createdDirectories.length = 0;
  });

  it("creates asset hashes using archive-relative names", async () => {
    const buildPath = await fs.mkdtemp(
      path.join(os.tmpdir(), "hot-updater-manifest-"),
    );
    createdDirectories.push(buildPath);

    const bundlePath = path.join(buildPath, "index.android.bundle");
    const assetDirectory = path.join(buildPath, "assets");
    const assetPath = path.join(assetDirectory, "logo.png");

    await fs.mkdir(assetDirectory, { recursive: true });
    await fs.writeFile(bundlePath, "bundle-content");
    await fs.writeFile(assetPath, "logo-content");

    const manifest = await createBundleManifest({
      bundleId: "bundle-123",
      targetFiles: [
        { path: assetPath, name: "assets/logo.png" },
        { path: bundlePath, name: "index.android.bundle" },
      ],
    });

    expect(manifest).toEqual({
      bundleId: "bundle-123",
      assets: {
        "assets/logo.png": {
          byteSize: 12,
          fileHash: hash("logo-content"),
        },
        "index.android.bundle": {
          byteSize: 14,
          fileHash: hash("bundle-content"),
        },
      },
    });
  });

  it("rejects a missing, unsafe, or reserved manifest entry before reading files", async () => {
    for (const entryFile of [
      "../bad",
      "manifest.json",
      "bundle.tar.br",
      "missing",
    ]) {
      await expect(
        createBundleManifest({
          bundleId: "ota",
          entryFile,
          targetFiles: [
            {
              path: "unread",
              name: entryFile === "missing" ? "another" : entryFile,
            },
          ],
        }),
      ).rejects.toThrow("not a deployable output");
    }
  });

  it("writes manifest.json without including itself in the assets list", async () => {
    const buildPath = await fs.mkdtemp(
      path.join(os.tmpdir(), "hot-updater-manifest-"),
    );
    createdDirectories.push(buildPath);

    const bundlePath = path.join(buildPath, "index.android.bundle");
    await fs.writeFile(bundlePath, "bundle-content");

    const { manifest, manifestPath } = await writeBundleManifest({
      buildPath,
      bundleId: "bundle-456",
      targetFiles: [{ path: bundlePath, name: "index.android.bundle" }],
    });

    const writtenManifest = JSON.parse(
      await fs.readFile(manifestPath, "utf-8"),
    );

    expect(manifest).toEqual(writtenManifest);
    expect(writtenManifest).toEqual({
      bundleId: "bundle-456",
      assets: {
        "index.android.bundle": {
          byteSize: 14,
          fileHash: hash("bundle-content"),
        },
      },
    });
    expect(writtenManifest.assets).not.toHaveProperty("manifest.json");
  });

  it("writes asset signatures next to file hashes when signing is provided", async () => {
    const buildPath = await fs.mkdtemp(
      path.join(os.tmpdir(), "hot-updater-manifest-"),
    );
    createdDirectories.push(buildPath);

    const bundlePath = path.join(buildPath, "index.ios.bundle");
    await fs.writeFile(bundlePath, "bundle-content");

    const signFileHash = async (fileHash: string) => `signed:${fileHash}`;
    const { manifest, manifestPath } = await writeBundleManifest({
      buildPath,
      bundleId: "bundle-signed",
      signFileHash,
      targetFiles: [{ path: bundlePath, name: "index.ios.bundle" }],
    });

    const expectedHash = hash("bundle-content");
    const writtenManifest = JSON.parse(
      await fs.readFile(manifestPath, "utf-8"),
    );

    expect(manifest).toEqual(writtenManifest);
    expect(writtenManifest.assets["index.ios.bundle"]).toEqual({
      byteSize: 14,
      fileHash: expectedHash,
      signature: `signed:${expectedHash}`,
    });
  });

  it("writes transferred payload identity and size into the final manifest", async () => {
    const buildPath = await fs.mkdtemp(
      path.join(os.tmpdir(), "hot-updater-manifest-"),
    );
    createdDirectories.push(buildPath);
    const downloadFileHash = "b".repeat(64);
    const manifest = {
      bundleId: "bundle-sized",
      assets: {
        "index.ios.bundle": {
          downloadByteSize: 123,
          downloadFileHash,
          fileHash: "a".repeat(64),
        },
      },
    };

    const manifestPath = await writeBundleManifestFile({
      buildPath,
      manifest,
    });

    expect(await fs.readFile(manifestPath, "utf8")).toBe(
      `${JSON.stringify(manifest, null, 2)}\n`,
    );
  });

  it("limits concurrent file hash and signing work", async () => {
    const buildPath = await fs.mkdtemp(
      path.join(os.tmpdir(), "hot-updater-manifest-"),
    );
    createdDirectories.push(buildPath);

    const targetFiles = await Promise.all(
      Array.from({ length: 6 }, async (_, index) => {
        const filePath = path.join(buildPath, `asset-${index}.txt`);
        await fs.writeFile(filePath, `asset-${index}`);
        return {
          path: filePath,
          name: `asset-${index}.txt`,
        };
      }),
    );

    let active = 0;
    let maxActive = 0;
    const signFileHash = async (fileHash: string) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      return `signed:${fileHash}`;
    };

    await createBundleManifest({
      bundleId: "bundle-concurrency",
      hashConcurrency: 2,
      signFileHash,
      targetFiles,
    });

    expect(maxActive).toBeLessThanOrEqual(2);
  });
});
