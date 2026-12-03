import { describe, expect, it } from "vitest";

import { resolvePodInstallPlan } from "./preparePods";

describe("resolvePodInstallPlan", () => {
  it("runs codegen itself where the deprecation flag skips CocoaPods codegen", () => {
    expect(
      resolvePodInstallPlan({ version: { major: 0, minor: 79 }, env: {} }),
    ).toEqual({
      runCodegen: true,
      env: {
        RCT_IGNORE_PODS_DEPRECATION: "1",
        RCT_USE_RN_DEP: "0",
        RCT_USE_PREBUILT_RNCORE: "0",
      },
    });
    expect(
      resolvePodInstallPlan({ version: { major: 0, minor: 88 }, env: {} }),
    ).toEqual({
      runCodegen: true,
      env: {
        RCT_IGNORE_PODS_DEPRECATION: "1",
        RCT_USE_RN_DEP: "1",
        RCT_USE_PREBUILT_RNCORE: "1",
      },
    });
  });

  it("leaves codegen to CocoaPods before React Native 0.79", () => {
    expect(
      resolvePodInstallPlan({ version: { major: 0, minor: 78 }, env: {} }),
    ).toEqual({
      runCodegen: false,
      env: { RCT_USE_RN_DEP: "0", RCT_USE_PREBUILT_RNCORE: "0" },
    });
  });

  it("leaves codegen to CocoaPods when the React Native version is unknown", () => {
    expect(
      resolvePodInstallPlan({ version: { major: 0, minor: 0 }, env: {} }),
    ).toEqual({
      runCodegen: false,
      env: { RCT_USE_RN_DEP: "0", RCT_USE_PREBUILT_RNCORE: "0" },
    });
  });

  it("keeps a user's deprecation flag and runs codegen only when it skips CocoaPods codegen", () => {
    expect(
      resolvePodInstallPlan({
        version: { major: 0, minor: 85 },
        env: { RCT_IGNORE_PODS_DEPRECATION: "0" },
      }),
    ).toMatchObject({
      runCodegen: false,
      env: { RCT_IGNORE_PODS_DEPRECATION: "0" },
    });
    expect(
      resolvePodInstallPlan({
        version: { major: 0, minor: 77 },
        env: { RCT_IGNORE_PODS_DEPRECATION: "1" },
      }),
    ).toMatchObject({
      runCodegen: false,
      env: { RCT_IGNORE_PODS_DEPRECATION: "1" },
    });
  });

  it("leaves codegen to the user who sets RCT_SKIP_CODEGEN", () => {
    expect(
      resolvePodInstallPlan({
        version: { major: 0, minor: 85 },
        env: { RCT_SKIP_CODEGEN: "1" },
      }).runCodegen,
    ).toBe(false);
  });

  it("keeps a user's prebuilt React Native flags", () => {
    expect(
      resolvePodInstallPlan({
        version: { major: 0, minor: 85 },
        env: { RCT_USE_RN_DEP: "0", RCT_USE_PREBUILT_RNCORE: "0" },
      }).env,
    ).toMatchObject({ RCT_USE_RN_DEP: "0", RCT_USE_PREBUILT_RNCORE: "0" });
  });
});
