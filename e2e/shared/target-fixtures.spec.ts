import { describe, expect, it } from "vitest";

import {
  e2eTargetFixture,
  nitroUiFixture,
  reactNativeFixture,
} from "./target-fixtures.ts";
import { listE2eTargets, loadE2eTarget } from "./targets.ts";

const guard = { start: "/* START */", end: "/* END */" };

describe("E2E target fixtures", () => {
  it("gives every target its runtime's fixture", () => {
    for (const name of listE2eTargets()) {
      const target = loadE2eTarget(name);
      expect(e2eTargetFixture(target)).toBe(
        target.runtime === "nitro-ui" ? nitroUiFixture : reactNativeFixture,
      );
    }
  });

  it("requires React Native's images inside the patch surface's function", () => {
    expect(reactNativeFixture.patchSurface.deployAssetGuard([], guard, [])).toBe(
      "/* START */\n  /* END */",
    );
    expect(
      reactNativeFixture.patchSurface.deployAssetGuard(["../a.bmp"], guard, []),
    ).toBe(
      '/* START */\n  void Image.resolveAssetSource(require("../a.bmp"));\n  /* END */',
    );
  });

  it("imports Nitro UI's images at the patch surface's top level", () => {
    expect(nitroUiFixture.patchSurface.deployAssetGuard([], guard, [])).toBe(
      "/* START */\n/* END */",
    );
    expect(
      nitroUiFixture.patchSurface.deployAssetGuard(
        ["../a.png", "../b.png"],
        guard,
        [],
      ),
    ).toBe(
      [
        "/* START */",
        'import e2eDeployImage0 from "../a.png";',
        'import e2eDeployImage1 from "../b.png";',
        "Object.assign(globalThis, { e2eDeployImages: [e2eDeployImage0, e2eDeployImage1] });",
        "/* END */",
      ].join("\n"),
    );
  });

  it("makes a Nitro UI update keep framework code the example's build leaves out", () => {
    const lines = nitroUiFixture.patchSurface.otherNativeTarget;
    expect(lines).not.toBeNull();
    expect(
      nitroUiFixture.patchSurface.deployAssetGuard([], guard, lines ?? []),
    ).toBe(
      [
        "/* START */",
        'import { useColorScheme as e2eOtherNativeTarget } from "nitro-ui-renderer";',
        "Object.assign(globalThis, { e2eOtherNativeTarget });",
        "/* END */",
      ].join("\n"),
    );
    expect(reactNativeFixture.patchSurface.otherNativeTarget).toBeNull();
  });

  it("crashes Nitro UI after content through the example's native fatal", () => {
    expect(
      nitroUiFixture.patchSurface.postContentCrash({
        bundleIdExpression: "E2E_CURRENT_BUNDLE_ID",
        delayMs: 15_000,
        logPrefix: "unused:",
      }),
    ).toEqual(["    crashAfterContent(E2E_CURRENT_BUNDLE_ID, 15000);"]);
  });

  it("adds Nitro UI's launch values only to its own launches", () => {
    const env = { NITRO_QA_CLIENT_KEY: "client-key" };
    const url = "http://127.0.0.1:3107/e2e/runtime-config";
    expect(reactNativeFixture.launchValues(url, env)).toEqual({});
    expect(nitroUiFixture.launchValues(url, env)).toMatchObject({
      NITRO_QA_BASE_URL: "http://127.0.0.1:3107/hot-updater",
      NITRO_QA_CLIENT_KEY: "client-key",
    });
  });
});
