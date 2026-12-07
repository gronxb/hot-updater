import type { ScenarioDefinition } from "./types.ts";

export const targetedCohortSwitchbackScenario: ScenarioDefinition = {
  name: "targeted-cohort-switchback",
  run: async (app) => {
    await app.control(
      "deploy numeric cohort bundle",
      "/e2e/jobs/deploy-bundle",
      {
        channel: "production",
        marker: "targeted-numeric-rollout-detox",
        mode: "reset",
        rollout: 10,
        safeBundleIds: [],
        targetAppVersion: "1.0.x",
      },
      {
        saveResultAs: "numericBundleId",
        saveResultFieldsAs: {
          releaseId: "numericReleaseId",
        },
      },
    );
    await app.control(
      "compute numeric rollout sample",
      "/e2e/compute-rollout-sample",
      {
        releaseId: "$numericReleaseId",
      },
      {
        saveResultFieldsAs: {
          includedCohort: "numericIncludedCohort",
          rolloutCohortCount: "numericRolloutCohortCount",
        },
      },
    );
    await app.control(
      "deploy intermediate cohort bundle",
      "/e2e/jobs/deploy-bundle",
      {
        channel: "production",
        marker: "targeted-intermediate-detox",
        mode: "reset",
        rollout: 0,
        safeBundleIds: ["$numericBundleId"],
        targetAppVersion: "1.0.x",
        targetCohorts: ["intermediate"],
      },
      {
        saveResultAs: "intermediateBundleId",
        saveResultFieldsAs: {
          releaseId: "intermediateReleaseId",
        },
      },
    );
    await app.control(
      "deploy qa cohort bundle",
      "/e2e/jobs/deploy-bundle",
      {
        channel: "production",
        marker: "targeted-qa-detox",
        mode: "reset",
        rollout: 0,
        safeBundleIds: ["$numericBundleId", "$intermediateBundleId"],
        targetAppVersion: "1.0.x",
        targetCohorts: ["qa"],
      },
      {
        saveResultAs: "qaBundleId",
        saveResultFieldsAs: {
          releaseId: "qaReleaseId",
        },
      },
    );
    await app.launch("launch targeted cohort app");
    await app.typeText(
      "enter numeric cohort",
      "cohort-input",
      "$numericIncludedCohort",
    );
    await app.tap("apply numeric cohort", "action-apply-cohort-input");
    await app.assertText(
      "assert numeric cohort applied",
      "cohort-action-result",
      "set -> $numericIncludedCohort",
    );
    await app.tap(
      "install numeric cohort update",
      "action-install-current-channel-update",
    );
    await app.assertText(
      "assert numeric cohort action result",
      "update-action-result",
      "current-channel -> installed ID $numericReleaseId",
      { exactText: true },
    );
    await app.control(
      "wait numeric cohort metadata pending",
      "/e2e/jobs/wait-for-metadata",
      {
        bundleId: "$numericBundleId",
        verificationPending: true,
      },
    );
    await app.reload("reload numeric cohort update");
    await app.control(
      "wait numeric cohort metadata stable",
      "/e2e/jobs/wait-for-metadata",
      {
        bundleId: "$numericBundleId",
        verificationPending: false,
      },
    );
    await app.assertText(
      "assert numeric cohort launch",
      "runtime-bundle-id",
      "$numericBundleId",
    );
    // Stage two different downloads from this running OTA before reloading either.
    await app.typeText(
      "enter intermediate cohort",
      "cohort-input",
      "intermediate",
    );
    await app.tap("apply intermediate cohort", "action-apply-cohort-input");
    await app.assertText(
      "assert intermediate cohort applied",
      "cohort-action-result",
      "set -> intermediate",
    );
    await app.tap(
      "install intermediate update",
      "action-install-current-channel-update",
    );
    await app.assertText(
      "assert intermediate install succeeded",
      "update-action-result",
      "current-channel -> installed ID $intermediateReleaseId",
      { exactText: true },
    );
    await app.tap("set qa cohort", "action-set-cohort-qa");
    await app.assertText(
      "assert qa cohort applied",
      "cohort-action-result",
      "set -> qa",
    );
    await app.assertText(
      "assert qa cohort current",
      "runtime-current-cohort",
      "qa",
    );
    await app.tap(
      "install qa cohort update",
      "action-install-current-channel-update",
    );
    await app.control(
      "wait qa cohort metadata pending",
      "/e2e/jobs/wait-for-metadata",
      {
        bundleId: "$qaBundleId",
        verificationPending: true,
      },
    );
    await app.reload("reload qa cohort update");
    await app.control(
      "wait qa cohort metadata stable",
      "/e2e/jobs/wait-for-metadata",
      {
        bundleId: "$qaBundleId",
        verificationPending: false,
      },
    );
    await app.assertText(
      "assert qa cohort launch",
      "runtime-bundle-id",
      "$qaBundleId",
    );
    // Rollback selects the newest safe predecessor even outside its rollout.
    // Retire the intermediate release to make the numeric bundle the rollback target.
    await app.control(
      "disable intermediate release",
      "/e2e/jobs/patch-release",
      {
        enabled: false,
        releaseId: "$intermediateReleaseId",
      },
    );
    await app.typeText(
      "restore numeric cohort",
      "cohort-input",
      "$numericIncludedCohort",
    );
    await app.tap("apply restored numeric cohort", "action-apply-cohort-input");
    await app.assertText(
      "assert numeric cohort restored",
      "cohort-action-result",
      "set -> $numericIncludedCohort",
    );
    await app.tap(
      "install numeric cohort rollback",
      "action-install-current-channel-update",
    );
    await app.control(
      "wait numeric cohort rollback pending",
      "/e2e/jobs/wait-for-metadata",
      {
        bundleId: "$numericBundleId",
        verificationPending: true,
      },
    );
    await app.reload("reload numeric cohort rollback");
    await app.control(
      "wait numeric cohort rollback stable",
      "/e2e/jobs/wait-for-metadata",
      {
        bundleId: "$numericBundleId",
        verificationPending: false,
      },
    );
    await app.assertText(
      "assert numeric cohort rollback launch",
      "runtime-bundle-id",
      "$numericBundleId",
    );
  },
};
