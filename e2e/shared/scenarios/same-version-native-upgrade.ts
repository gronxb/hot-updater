import type { ScenarioDefinition } from "./types.ts";

export const previousBuildBundleId = "00000000-0000-7000-8000-000000000000";
// The published OTA uses the real clock, so its UUIDv7 falls between these floors.
export const upgradedBuildBundleId = "7fffffff-ffff-7000-8000-000000000000";

export const sameVersionNativeUpgradeScenario: ScenarioDefinition = {
  name: "same-version-native-upgrade",
  run: async (app) => {
    const exactText = { exactText: true };
    const otaMarker = "same-version-upgrade-ota";
    await app.control(
      "deploy OTA for the shared app version",
      "/e2e/jobs/deploy-bundle",
      {
        channel: "production",
        marker: otaMarker,
        mode: "reset",
        safeBundleIds: [],
        strategy: "appVersion",
        targetAppVersion: "1.0.x",
      },
      {
        saveResultFieldsAs: {
          bundleId: "otaBundleId",
          releaseId: "otaReleaseId",
        },
      },
    );
    await app.control(
      "install the original appVersion build",
      "/e2e/jobs/install-native-build",
      {
        build: "app-version-previous",
      },
    );
    await app.launch("launch the original build");
    await app.assertText(
      "assert original built-in ID",
      "runtime-bundle-id",
      previousBuildBundleId,
      exactText,
    );
    await app.assertText(
      "assert original build uses appVersion isolation",
      "runtime-release-state",
      '"appVersion":"1.0","fingerprintHash":null',
    );
    await app.tap("persist a QA cohort", "action-set-cohort-qa");
    await app.assertText(
      "assert cohort saved",
      "runtime-current-cohort",
      "qa",
      exactText,
    );
    await app.tap(
      "install OTA on the original build",
      "action-install-current-channel-update",
    );
    await app.assertText(
      "assert OTA installed",
      "update-action-result",
      "current-channel -> installed ID $otaReleaseId",
      exactText,
    );
    await app.reload("restart the original build on the OTA");
    await app.control("wait for verified OTA", "/e2e/jobs/wait-for-metadata", {
      bundleId: "$otaBundleId",
      verificationPending: false,
    });
    await app.assertText(
      "assert original build runs the OTA",
      "runtime-bundle-id",
      "$otaBundleId",
      exactText,
    );
    await app.assertText(
      "assert OTA JavaScript ran",
      "runtime-scenario-marker",
      otaMarker,
      exactText,
    );

    // Issue #2053: the OTA is still enabled when the replacement first starts.
    await app.terminate("stop the original build");
    await app.control(
      "install the newer build over the original",
      "/e2e/jobs/install-native-build",
      {
        build: "app-version-upgraded",
      },
    );
    await app.launch("cold-start the newer build");
    await app.assertText(
      "assert newer built-in ID",
      "runtime-bundle-id",
      upgradedBuildBundleId,
      exactText,
    );
    await app.assertText(
      "assert embedded JavaScript ran",
      "runtime-scenario-marker",
      "$initialMarker",
      exactText,
    );
    await app.assertText(
      "assert app data survived replacement",
      "runtime-current-cohort",
      "qa",
      exactText,
    );
    await app.assertText(
      "assert newer build keeps appVersion isolation and has no active OTA",
      "runtime-release-state",
      '"activeReleaseId":null,"appVersion":"1.0","fingerprintHash":null',
    );

    await app.control("disable the superseded OTA", "/e2e/jobs/patch-release", {
      enabled: false,
      releaseId: "$otaReleaseId",
    });
    await app.reload("cold-start after disabling the OTA");
    await app.assertText(
      "assert newer built-in remains active",
      "runtime-bundle-id",
      upgradedBuildBundleId,
      exactText,
    );
  },
};
