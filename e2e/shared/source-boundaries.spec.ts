import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";

import { describe, expect, it } from "vitest";

const repoDir = path.resolve(import.meta.dirname, "../..");
const sharedDir = path.join(repoDir, "e2e/shared");
const scenarioDir = path.join(sharedDir, "scenarios");
const e2eSourceDirectories = [
  "e2e/shared/",
  "e2e/mobile/",
  "e2e/local/",
  "e2e/nitro-ui/",
] as const;
const textScenarioFilePattern = /^e2e\/.*\.(?:ya?ml)$/i;
const legacyHarnessTerms = [
  "DetoxScenarioRuntime",
  "DetoxScenarioDriver",
  "scenario-runtime",
  "run-flow",
  "runFlow",
  "step.kind",
  "stages\\s*:",
] as const;
const legacyHarnessPattern = new RegExp(
  `\\b(?:${legacyHarnessTerms.join("|")})\\b`,
);
const controlServerPath = path.join(sharedDir, "control-server/controller.ts");
const expectedScenarioModuleFiles = [
  "asset-heavy-ota-uses-archive.ts",
  "brownfield-instance-crash-rolls-back-only-itself.ts",
  "brownfield-instance-load-crash-rolls-back-only-itself.ts",
  "brownfield-instance-rollback-isolated.ts",
  "brownfield-instances-update-independently.ts",
  "brownfield-native-minor-update.ts",
  "brownfield-native-required-update.ts",
  "bspatch-builtin-to-diff-ota.ts",
  "bspatch-consecutive-diff-ota.ts",
  "bspatch-disabled-chain-rollback.ts",
  "bspatch-manifest-diff-fallback.ts",
  "catalog-only-no-update.ts",
  "crash-then-next-safe-update.ts",
  "disabled-bundle-rollback-to-builtin.ts",
  "disabled-bundle-rollback-to-previous-ota.ts",
  "download-before-link-expiry.ts",
  "failed-download-same-generation-retry.ts",
  "failed-verification-not-redownloaded.ts",
  "fingerprint-initial-install.ts",
  "force-update-auto-reload.ts",
  "foreign-signing-key-refused.ts",
  "headless-launch-keeps-staged-bundle.ts",
  "interrupted-launch-retries-bundle.ts",
  "launch-status-after-session-install.ts",
  "multi-asset-replacement.ts",
  "numeric-cohort-rollout.ts",
  "post-content-crash-native-recovery.ts",
  "post-content-crash-native-rollback.ts",
  "release-label-in-app.ts",
  "release-ota-recovery.ts",
  "remote-config-fetch-activate.ts",
  "republished-crashed-bundle-skipped.ts",
  "resumed-background-archive-download.ts",
  "runtime-channel-crash-restore.ts",
  "runtime-channel-switch-reset.ts",
  "ota-after-going-back-to-a-build.ts",
  "other-native-target-release-skipped.ts",
  "same-bundle-release-adoption.ts",
  "same-version-native-upgrade.ts",
  "size-aware-artifact-selection.ts",
  "skipped-force-update-propagates.ts",
  "slow-old-artifact-after-newer-install.ts",
  "stale-catalog-after-newer-generation.ts",
  "startup-hang-recovery.ts",
  "store-install-built-in-mismatch-downloads.ts",
  "store-install-patches-from-built-in.ts",
  "store-install-patches-from-marked-build.ts",
  "target-cohorts-only.ts",
  "target-cohorts-rollout-interaction.ts",
  "targeted-cohort-switchback.ts",
  "ten-crash-history-safe-bundle.ts",
  "types.ts",
] as const;

function trackedE2eFiles(): readonly string[] {
  const result = spawnSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "e2e"],
    {
      cwd: repoDir,
      encoding: "utf8",
    },
  );

  expect(result.status).toBe(0);
  return result.stdout
    .split("\n")
    .filter(Boolean)
    .filter((file) => existsSync(path.join(repoDir, file)));
}

describe("E2E source boundaries", () => {
  it("keeps runner source in its directories beside the capability contract", () => {
    const activeE2eFiles = trackedE2eFiles();

    expect(
      activeE2eFiles.filter(
        (file) =>
          ![
            "e2e/runner-contract.json",
            "e2e/scenario-names.json",
            "e2e/brownfield-scenario-names.json",
            "e2e/native-target-scenario-names.json",
            "e2e/run.ts",
            "e2e/run.spec.ts",
            "e2e/README.md",
          ].includes(file) &&
          !e2eSourceDirectories.some((directory) => file.startsWith(directory)),
      ),
    ).toEqual([]);
    expect(
      activeE2eFiles.filter((file) => textScenarioFilePattern.test(file)),
    ).toEqual([]);
  });

  it("keeps E2E TypeScript erasable, since Node runs it by stripping types", async () => {
    // Parameter properties, enums, and namespaces pass tsc here but stop the
    // control server before it starts.
    const unerasable: string[] = [];
    for (const file of trackedE2eFiles().filter((it) => it.endsWith(".ts"))) {
      const source = await fs.readFile(path.join(repoDir, file), "utf8");
      try {
        stripTypeScriptTypes(source);
      } catch (error) {
        unerasable.push(`${file}: ${(error as Error).message}`);
      }
    }
    expect(unerasable).toEqual([]);
  });

  it("keeps example app ignore rules from hiding E2E source", async () => {
    const exampleIgnoreSource = await fs.readFile(
      path.join(repoDir, "examples/v0.85.0/.gitignore"),
      "utf8",
    );

    expect(exampleIgnoreSource).not.toMatch(/(?:^|\n)\/?e2e\/?(?:\n|$)/);
  });

  it("keeps each E2E scenario in an explicit catalog module", async () => {
    const scenarioFiles = (await fs.readdir(scenarioDir)).sort();

    expect(scenarioFiles).toEqual([...expectedScenarioModuleFiles].sort());
  });

  it("keeps E2E scenarios as executable app-driver specs, not translated flow data", async () => {
    const sourceFiles = trackedE2eFiles().filter(
      (file) => file.startsWith("e2e/shared/") && !file.includes(".spec."),
    );
    const sources = await Promise.all(
      sourceFiles.map(async (file) => ({
        file,
        source: await fs.readFile(path.join(repoDir, file), "utf8"),
      })),
    );

    expect(
      sources
        .filter(({ source }) => legacyHarnessPattern.test(source))
        .map(({ file }) => file),
    ).toEqual([]);
  });

  it("keeps native app build and install lifecycle in native build command, not the fixture server", async () => {
    const controlServerSource = await fs.readFile(controlServerPath, "utf8");

    expect(controlServerSource).not.toMatch(
      /\b(?:xcodebuild|gradlew|pod install|simctl",\s*\["install"|adb",\s*\[[^\]]*"install")\b/,
    );
    expect(controlServerSource).not.toContain("reinstallBuiltInApp");
  });

  it("keeps per-interaction foreground recovery out of the control server", async () => {
    const controlServerSource = await fs.readFile(controlServerPath, "utf8");
    const routesSource = await fs.readFile(
      path.join(sharedDir, "control-server/routes.ts"),
      "utf8",
    );

    expect(controlServerSource).not.toContain("ensureAppForeground");
    expect(controlServerSource).not.toContain("android ensure foreground");
    expect(routesSource).not.toContain("/e2e/ensure-app-foreground");
  });

  it("keeps provider plugin method names at the fixture boundary", async () => {
    const controlServerSource = await fs.readFile(controlServerPath, "utf8");

    expect(controlServerSource).not.toContain(
      "databasePlugin.updateFixtureBundle",
    );
  });

  it("keeps provider visibility waits below the scenario stage timeout", async () => {
    const controlServerSource = await fs.readFile(controlServerPath, "utf8");

    expect(controlServerSource).toContain(
      "HOT_UPDATER_E2E_UPDATE_CHECK_VISIBILITY_ATTEMPTS",
    );
    expect(controlServerSource).toContain(
      "HOT_UPDATER_E2E_UPDATE_CHECK_EXCLUSION_ATTEMPTS",
    );
    expect(controlServerSource).toContain("update check visibility pending");
    expect(controlServerSource).toContain("Release catalog exclusion pending");
    expect(controlServerSource).not.toMatch(
      /waitForReleaseCatalogVisibility[\s\S]*index < 360/,
    );
    expect(controlServerSource).not.toMatch(
      /waitForReleaseCatalogExcludesRelease[\s\S]*index < 240/,
    );
  });

  it("probes the selector stored by the deployed Release catalog", async () => {
    const controlServerSource = await fs.readFile(controlServerPath, "utf8");

    expect(controlServerSource).toMatch(
      /args\.catalog\.strategy === "FINGERPRINT"[\s\S]{0,400}fingerprintHash: args\.catalog\.fingerprint_hash/,
    );
    expect(controlServerSource).toMatch(
      /waitForReleaseCatalogVisibility\(\{[\s\S]{0,120}catalog: deployed\.catalog/,
    );
    expect(controlServerSource).toMatch(
      /waitForReleaseCatalogExcludesRelease\(\{[\s\S]{0,120}catalog: result\.catalog/,
    );
    expect(controlServerSource).toMatch(
      /waitForReleaseCatalogVisibility\(\{[\s\S]{0,120}catalog: created\.catalog/,
    );
  });
});
