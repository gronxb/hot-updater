import type { ScenarioDefinition } from "./types.ts";

/**
 * Brownfield only: the widget's OTA bundle throws as its entry loads, before
 * its HotUpdater module exists, so nothing in the fatal names the widget. On
 * iOS React Native reports it on the widget's JavaScript thread with a stack
 * whose frames carry the path the bundle was built at, which matches no
 * instance on the device. The widget still rolls back to its built-in bundle
 * and records the crash, and main is charged nothing.
 */
export const brownfieldInstanceLoadCrashRollsBackOnlyItselfScenario: ScenarioDefinition =
  {
    name: "brownfield-instance-load-crash-rolls-back-only-itself",
    run: async (app) => {
      await app.control(
        "capture built-in bundle",
        "/e2e/capture-built-in-bundle-id",
        {},
        { saveResultAs: "builtInBundleId" },
      );
      await app.control(
        "deploy main bundle",
        "/e2e/jobs/deploy-bundle",
        {
          channel: "production",
          marker: "load-crash-main-detox",
          mode: "reset",
          safeBundleIds: [],
          targetAppVersion: "1.0.x",
        },
        {
          saveResultAs: "mainBundleId",
          saveResultFieldsAs: { releaseId: "mainReleaseId" },
        },
      );
      await app.control(
        "turn on the widget instance",
        "/e2e/jobs/enable-widget",
        // Long enough for the held artifact request below.
        { requestTimeoutMs: 120_000 },
        { saveResultFieldsAs: { nonce: "widgetCheckNonce" } },
      );
      // Only the widget's built-in bundle is safe: its OTA throws at load.
      await app.control(
        "deploy widget load-crash bundle",
        "/e2e/jobs/deploy-bundle",
        {
          channel: "widget",
          instance: "widget",
          marker: "load-crash-widget-detox",
          mode: "crash-at-load",
          safeBundleIds: [],
          targetAppVersion: "1.0.x",
        },
        {
          saveResultAs: "widgetCrashBundleId",
          saveResultFieldsAs: { releaseId: "widgetCrashReleaseId" },
        },
      );
      // Hold artifacts until the widget runs its built-in bundle, so its
      // background download stages the crash bundle for the next start
      // instead of running it in this one.
      await app.control("hold the widget artifact", "/e2e/proxy-control", {
        holdArtifacts: true,
      });
      await app.launch("launch with the widget on its built-in bundle");
      await app.control(
        "wait widget native check pending",
        "/e2e/jobs/wait-for-native-check",
        { instance: "widget", nonce: "$widgetCheckNonce", status: "pending" },
      );
      await app.control("release the widget artifact", "/e2e/proxy-control", {
        holdArtifacts: false,
      });
      await app.control(
        "wait widget load-crash bundle pending",
        "/e2e/jobs/wait-for-metadata",
        {
          bundleId: "$widgetCrashBundleId",
          instance: "widget",
          verificationPending: true,
        },
      );
      await app.tap(
        "install main",
        "action-install-current-channel-update",
      );
      await app.assertText(
        "assert main install result",
        "update-action-result",
        "current-channel -> installed ID $mainReleaseId",
        { exactText: true },
      );
      await app.control(
        "wait main pending",
        "/e2e/jobs/wait-for-metadata",
        { bundleId: "$mainBundleId", verificationPending: true },
      );
      // The widget's next start runs the bundle that throws as it loads.
      await app.launch("launch the widget load-crash bundle", { expectCrash: true });
      await app.control(
        "wait widget crash marker",
        "/e2e/jobs/wait-for-crash-marker",
        { bundleId: "$widgetCrashBundleId", instance: "widget" },
      );
      // The widget rolls back at its next start, so the app starts again.
      await app.control(
        "wait widget recovery to its built-in bundle",
        "/e2e/wait-for-crash-recovery",
        {
          crashedBundleId: "$widgetCrashBundleId",
          instance: "widget",
          restartApp: true,
          stableBundleId: "$builtInBundleId",
        },
      );
      await app.control(
        "assert widget crash history",
        "/e2e/assert-crash-history",
        { bundleId: "$widgetCrashBundleId", instance: "widget" },
      );
      await app.control(
        "assert widget recovery report",
        "/e2e/assert-launch-report",
        {
          fromBundleId: "$widgetCrashBundleId",
          fromReleaseId: "$widgetCrashReleaseId",
          instance: "widget",
          status: "RECOVERED",
        },
      );
      await app.assertText(
        "assert widget built-in bundle",
        "widget-bundle-id",
        "$builtInBundleId",
      );
      await app.assertText(
        "assert widget crash history count",
        "widget-crash-history-count",
        "1",
        { exactText: true },
      );
      await app.assertText(
        "assert main crash history empty",
        "crash-history-count",
        "0",
        { exactText: true },
      );
    },
  };
