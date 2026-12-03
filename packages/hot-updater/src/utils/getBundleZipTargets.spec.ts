import { describe, expect, it } from "vitest";

import { getBundleZipTargets } from "./getBundleZipTargets";

describe("getBundleZipTargets", () => {
  it("preserves an explicit-layout runtime's bytecode, .bundle siblings and .map assets verbatim", async () => {
    const files = [
      "runtime/bootstrap.bin",
      "assets/model.bundle",
      "assets/model.bundle.hbc",
      "assets/world.map",
    ];
    const targets = await getBundleZipTargets(
      "/out",
      files.map((name) => "/out/" + name),
      {
        nativeBuild: { artifactEntry: { ios: files[0]!, android: files[0]! } },
      },
    );
    expect(targets).toEqual(
      files.map((name) => ({ name, path: "/out/" + name })),
    );
  });
  it("rejects ambiguous or missing compiler outputs from a custom file mapper", async () => {
    for (const archiveFiles of [
      () => [{ source: "absent", name: "file" }],
      () => [{ source: "a", name: "../x" }],
      () => [
        { source: "a", name: "x" },
        { source: "b", name: "x" },
      ],
    ]) {
      await expect(
        getBundleZipTargets("/out", ["/out/a", "/out/b"], { archiveFiles }),
      ).rejects.toThrow("archive path");
    }
  });
  it("keeps a repeated deploy's transport artifacts out of the target manifest", async () => {
    expect(
      await getBundleZipTargets("/build", [
        "/build/index.ios.bundle",
        "/build/manifest.json",
        "/build/bundle.tar.br",
        "/build/assets/manifest.json",
      ]),
    ).toEqual([
      { path: "/build/assets/manifest.json", name: "assets/manifest.json" },
      { path: "/build/index.ios.bundle", name: "index.ios.bundle" },
    ]);
  });

  it("should select only HBC bundle files and remove the extension when HBC bundles are present (iOS)", async () => {
    const files = [
      "/path/to/assets/src/logo.png",
      "/path/to/BUNDLE_ID",
      "/path/to/index.ios.bundle",
      "/path/to/index.ios.bundle.map",
      "/path/to/index.ios.bundle.hbc",
      "/path/to/index.ios.bundle.hbc.map",
    ];

    const result = await getBundleZipTargets("/path/to", files);

    expect(result).toEqual(
      expect.arrayContaining([
        { path: "/path/to/assets/src/logo.png", name: "assets/src/logo.png" },
        { path: "/path/to/BUNDLE_ID", name: "BUNDLE_ID" },
        { path: "/path/to/index.ios.bundle.hbc", name: "index.ios.bundle" },
      ]),
    );
  });

  it("should use regular bundle files when no HBC bundle files are present (iOS)", async () => {
    const files = [
      "/path/to/assets/src/logo.png",
      "/path/to/BUNDLE_ID2",
      "/path/to/BUNDLE_ID",
      "/path/to/index.ios.bundle",
      "/path/to/index.ios.bundle.map",
    ];

    const result = await getBundleZipTargets("/path/to", files);

    expect(result).toEqual(
      expect.arrayContaining([
        { path: "/path/to/assets/src/logo.png", name: "assets/src/logo.png" },
        { path: "/path/to/BUNDLE_ID", name: "BUNDLE_ID" },
        { path: "/path/to/BUNDLE_ID2", name: "BUNDLE_ID2" },
        { path: "/path/to/index.ios.bundle", name: "index.ios.bundle" },
      ]),
    );
  });

  it("should select only HBC bundle files and remove the extension when HBC bundles are present (Android)", async () => {
    const files = [
      "/path/to/drawables/src/logo.png",
      "/path/to/drawables/image.png",
      "/path/to/BUNDLE_ID",
      "/path/to/index.android.bundle",
      "/path/to/index.android.bundle.map",
      "/path/to/index.android.bundle.hbc",
      "/path/to/index.android.bundle.hbc.map",
    ];

    const result = await getBundleZipTargets("/path/to", files);

    expect(result).toEqual(
      expect.arrayContaining([
        {
          path: "/path/to/drawables/src/logo.png",
          name: "drawables/src/logo.png",
        },
        {
          path: "/path/to/drawables/image.png",
          name: "drawables/image.png",
        },
        { path: "/path/to/BUNDLE_ID", name: "BUNDLE_ID" },
        {
          path: "/path/to/index.android.bundle.hbc",
          name: "index.android.bundle",
        },
      ]),
    );
  });

  it("should use regular bundle files when no HBC bundle files are present (Android)", async () => {
    const files = [
      "/path/to/drawables/src/logo.png",
      "/path/to/drawables/image.png",
      "/path/to/BUNDLE_ID2",
      "/path/to/BUNDLE_ID",
      "/path/to/index.android.bundle",
      "/path/to/index.android.bundle.map",
    ];

    const result = await getBundleZipTargets("/path/to", files);

    expect(result).toEqual(
      expect.arrayContaining([
        {
          path: "/path/to/drawables/src/logo.png",
          name: "drawables/src/logo.png",
        },
        {
          path: "/path/to/drawables/image.png",
          name: "drawables/image.png",
        },
        { path: "/path/to/BUNDLE_ID", name: "BUNDLE_ID" },
        { path: "/path/to/BUNDLE_ID2", name: "BUNDLE_ID2" },
        { path: "/path/to/index.android.bundle", name: "index.android.bundle" },
      ]),
    );
  });

  it("realData", async () => {
    const files = [
      "/Users/xx/Desktop/hot-updater/examples/v0.71.19/dist/BUNDLE_ID",
      "/Users/xx/Desktop/hot-updater/examples/v0.71.19/dist/index.android.bundle",
      "/Users/xx/Desktop/hot-updater/examples/v0.71.19/dist/index.android.bundle.hbc",
      "/Users/xx/Desktop/hot-updater/examples/v0.71.19/dist/src_logo.png",
    ];

    const result = await getBundleZipTargets(
      "/Users/xx/Desktop/hot-updater/examples/v0.71.19/dist",
      files,
    );

    expect(result).toEqual(
      expect.arrayContaining([
        {
          path: "/Users/xx/Desktop/hot-updater/examples/v0.71.19/dist/src_logo.png",
          name: "src_logo.png",
        },
        {
          path: "/Users/xx/Desktop/hot-updater/examples/v0.71.19/dist/index.android.bundle.hbc",
          name: "index.android.bundle",
        },
        {
          path: "/Users/xx/Desktop/hot-updater/examples/v0.71.19/dist/BUNDLE_ID",
          name: "BUNDLE_ID",
        },
      ]),
    );
  });
});
