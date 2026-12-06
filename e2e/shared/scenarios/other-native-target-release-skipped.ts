import type { ScenarioDefinition } from "./types.ts";

// A newer Release that needs native code the installed build doesn't have is
// skipped: the device installs the older Release its build runs, and never
// downloads the other.
export const otherNativeCompatibilityKeyReleaseSkippedScenario: ScenarioDefinition =
  {
    name: "other-native-target-release-skipped",
    run: async (app) => {
      await app.control(
        "deploy a Release for the installed build",
        "/e2e/jobs/deploy-bundle",
        {
          channel: "production",
          marker: "native-target-current-detox",
          mode: "reset",
          safeBundleIds: [],
          targetAppVersion: "1.0.x",
        },
        {
          saveResultAs: "currentBundleId",
          saveResultFieldsAs: { releaseId: "currentReleaseId" },
        },
      );
      await app.control(
        "deploy a newer Release for another native build",
        "/e2e/jobs/deploy-bundle",
        {
          bundleProfile: "otherNativeCompatibilityKey",
          channel: "production",
          marker: "native-target-other-detox",
          mode: "reset",
          safeBundleIds: [],
          targetAppVersion: "1.0.x",
        },
        { saveResultAs: "otherBundleId" },
      );
      await app.launch("launch the installed build");
      await app.tap(
        "install the Release for the installed build",
        "action-install-current-channel-update",
      );
      await app.assertText(
        "assert the older Release installed",
        "update-action-result",
        "current-channel -> installed ID $currentReleaseId",
        { exactText: true },
      );
      await app.control(
        "wait the installed Release pending",
        "/e2e/jobs/wait-for-metadata",
        { bundleId: "$currentBundleId", verificationPending: true },
      );
      await app.reload("reload the installed Release");
      await app.control(
        "wait the installed Release stable",
        "/e2e/jobs/wait-for-metadata",
        { bundleId: "$currentBundleId", verificationPending: false },
      );
      await app.assertText(
        "assert the installed Release runs",
        "runtime-scenario-marker",
        "native-target-current-detox",
      );
      await app.control("reset the proxy counts", "/e2e/proxy-control", {
        reset: true,
      });
      await app.tap(
        "check again from the installed Release",
        "action-install-current-channel-update",
      );
      // A launch can still have a receipt-only transition to acknowledge.
      await app.assertText(
        "assert the other Release stays skipped",
        "update-action-result",
        [
          "current-channel -> no-update",
          "current-channel -> adopted ID $currentReleaseId",
        ],
      );
      await app.control(
        "assert the other Release was never downloaded",
        "/e2e/assert-proxy",
        { artifactRequests: 0 },
      );
    },
  };
