import { describe, expect, it } from "vitest";

import {
  getBundlePatch,
  getBundlePatches,
  getPatchAlgorithm,
  getPatchBaseBundleId,
  getPatchBaseFileHash,
  getPatchFileHash,
  getPatchStorageUri,
  inferPatchAlgorithmFromUri,
} from "./bundleArtifacts";

const patches = [
  {
    baseBundleId: "primary-base",
    baseFileHash: "primary-base-hash",
    patchFileHash: "primary-patch-hash",
    patchStorageUri: "storage://primary.patch",
    byteSize: 101,
  },
  {
    baseBundleId: "secondary-base",
    baseFileHash: "secondary-base-hash",
    patchFileHash: "secondary-patch-hash",
    patchStorageUri: "storage://secondary.patch",
    byteSize: 202,
  },
] as const;

describe("bundle patch artifacts", () => {
  it("uses the ordered patch collection as the only patch source", () => {
    const bundle = { patches: [...patches] };

    expect(getBundlePatches(bundle)).toEqual(patches);
    expect(getBundlePatch(bundle, "secondary-base")).toEqual(patches[1]);
    expect(getPatchBaseBundleId(bundle)).toBe("primary-base");
    expect(getPatchBaseFileHash(bundle)).toBe("primary-base-hash");
    expect(getPatchFileHash(bundle)).toBe("primary-patch-hash");
    expect(getPatchStorageUri(bundle)).toBe("storage://primary.patch");
  });

  it("keeps the first artifact for each base bundle", () => {
    const duplicate = {
      ...patches[0],
      patchFileHash: "duplicate-hash",
      patchStorageUri: "storage://duplicate.patch",
    };

    expect(getBundlePatches({ patches: [...patches, duplicate] })).toEqual(
      patches,
    );
  });

  it("infers bsdiff vs bsdiff-brotli from the patch storage URI or explicit algorithm", () => {
    expect(
      inferPatchAlgorithmFromUri(
        "s3://bucket/bundles/a/index.android.bundle.bsdiff",
      ),
    ).toBe("bsdiff");
    expect(
      inferPatchAlgorithmFromUri(
        "s3://bucket/bundles/a/index.android.bundle.bsdiff.br",
      ),
    ).toBe("bsdiff-brotli");
    expect(
      inferPatchAlgorithmFromUri(
        "https://cdn.example.com/index.ios.bundle.bsdiff.br?signature=abc",
      ),
    ).toBe("bsdiff-brotli");
    expect(getPatchAlgorithm(patches[0])).toBe("bsdiff");
    expect(
      getPatchAlgorithm({
        patchStorageUri: "s3://bucket/index.ios.bundle.bsdiff.br",
      }),
    ).toBe("bsdiff-brotli");
    expect(
      getPatchAlgorithm({
        algorithm: "bsdiff-brotli",
        patchStorageUri: "s3://bucket/custom-name",
      }),
    ).toBe("bsdiff-brotli");
  });

  it("returns null patch views when no artifacts exist", () => {
    const bundle = { patches: [] };

    expect(getBundlePatch(bundle, "missing")).toBeNull();
    expect(getPatchBaseBundleId(bundle)).toBeNull();
    expect(getPatchBaseFileHash(bundle)).toBeNull();
    expect(getPatchFileHash(bundle)).toBeNull();
    expect(getPatchStorageUri(bundle)).toBeNull();
  });
});
