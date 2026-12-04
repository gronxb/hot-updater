import fs from "node:fs/promises";
import path from "node:path";
import { Script } from "node:vm";

import { transformFileSync, transformSync } from "@babel/core";
import { describe, expect, it } from "vitest";

import type { JsonObject } from "./control-client.ts";
import { PAX_LONG_ASSET_MANIFEST_PATH } from "./pax-long-path-fixture.ts";
import {
  getScenarioDefinition,
  listScenarioNames,
  listSuiteNames,
  resolveSuiteScenarioNames,
} from "./scenarios.ts";
import type { ControlOptions, ScenarioAppDriver } from "./scenarios.ts";
import { listE2eTargets, loadE2eTarget } from "./targets.ts";

const repoDir = path.resolve(import.meta.dirname, "../..");
const sharedScreenRoutesDir = path.join(repoDir, "e2e/shared/screen-routes");
const scenariosPath = path.join(repoDir, "e2e/shared/scenarios.ts");
const controlServerControllerPath = path.join(
  repoDir,
  "e2e/shared/control-server/controller.ts",
);
const scenarioDir = path.join(repoDir, "e2e/shared/scenarios");
const exampleAppPath = path.join(repoDir, "examples/v0.85.0/App.tsx");
const exampleE2eAppPatchSurfacePath = path.join(
  repoDir,
  "examples/v0.85.0/src/e2eApp/patchSurface.ts",
);
const exampleE2eAppRuntimePath = path.join(
  repoDir,
  "examples/e2e-app/src/e2eApp/runtime.ts",
);
const exampleE2eAppComponentsPath = path.join(
  repoDir,
  "examples/e2e-app/src/e2eApp/components.tsx",
);
const exampleE2eAppActionButtonScreenPath = path.join(
  repoDir,
  "examples/e2e-app/src/e2eApp/screens/action-button-screen.tsx",
);
const exampleE2eAppInstallCurrentScreenPath = path.join(
  repoDir,
  "examples/e2e-app/src/e2eApp/screens/install-current-channel-update-action-screen.tsx",
);
const exampleE2eAppInstallRuntimeScreenPath = path.join(
  repoDir,
  "examples/e2e-app/src/e2eApp/screens/install-runtime-channel-update-action-screen.tsx",
);
const exampleE2eAppApplyCohortInputScreenPath = path.join(
  repoDir,
  "examples/e2e-app/src/e2eApp/screens/apply-cohort-input-action-screen.tsx",
);
const exampleE2eAppSetCohortQaScreenPath = path.join(
  repoDir,
  "examples/e2e-app/src/e2eApp/screens/set-cohort-qa-action-screen.tsx",
);
const exampleE2eAppRestoreInitialCohortScreenPath = path.join(
  repoDir,
  "examples/e2e-app/src/e2eApp/screens/restore-initial-cohort-action-screen.tsx",
);
const exampleE2eAppResetRuntimeChannelScreenPath = path.join(
  repoDir,
  "examples/e2e-app/src/e2eApp/screens/reset-runtime-channel-action-screen.tsx",
);
const exampleE2eAppUseRuntimePath = path.join(
  repoDir,
  "examples/e2e-app/src/e2eApp/useE2eRuntime.ts",
);
const exampleE2eAppResultScreenPaths = [
  "examples/e2e-app/src/e2eApp/screens/channel-action-result-screen.tsx",
  "examples/e2e-app/src/e2eApp/screens/update-action-result-screen.tsx",
  "examples/e2e-app/src/e2eApp/screens/cohort-action-result-screen.tsx",
].map((screenPath) => path.join(repoDir, screenPath));
const runtimeConfigPath = path.join(
  repoDir,
  "examples/e2e-app/src/e2eRuntimeConfig.ts",
);
const androidDownloadServicePath = path.join(
  repoDir,
  "packages/native-core/android/src/main/java/com/hotupdater/OkHttpDownloadService.kt",
);
const iosDownloadServicePath = path.join(
  repoDir,
  "packages/native-core/apple/Sources/HotUpdaterCore/URLSessionDownloadService.swift",
);
const defaultScenarioNames = [
  "startup-hang-recovery",
  "headless-launch-keeps-staged-bundle",
  "interrupted-launch-retries-bundle",
  "launch-status-after-session-install",
  "release-ota-recovery",
  "multi-asset-replacement",
  "bspatch-builtin-to-diff-ota",
  "bspatch-consecutive-diff-ota",
  "bspatch-disabled-chain-rollback",
  "bspatch-manifest-diff-fallback",
  "store-install-patches-from-built-in",
  "store-install-built-in-mismatch-downloads",
  "store-install-patches-from-marked-build",
  "runtime-channel-switch-reset",
  "numeric-cohort-rollout",
  "target-cohorts-only",
  "target-cohorts-rollout-interaction",
  "targeted-cohort-switchback",
  "force-update-auto-reload",
  "skipped-force-update-propagates",
  "disabled-bundle-rollback-to-builtin",
  "disabled-bundle-rollback-to-previous-ota",
  "same-version-native-upgrade",
  "fingerprint-initial-install",
  "catalog-only-no-update",
  "same-bundle-release-adoption",
  "ota-after-going-back-to-a-build",
  "size-aware-artifact-selection",
  "asset-heavy-ota-uses-archive",
  "stale-catalog-after-newer-generation",
  "slow-old-artifact-after-newer-install",
  "failed-download-same-generation-retry",
  "failed-verification-not-redownloaded",
  "resumed-background-archive-download",
  "download-before-link-expiry",
  "republished-crashed-bundle-skipped",
  "crash-then-next-safe-update",
  "post-content-crash-native-recovery",
  "post-content-crash-native-rollback",
  "runtime-channel-crash-restore",
  "ten-crash-history-safe-bundle",
  "remote-config-fetch-activate",
  "foreign-signing-key-refused",
  "release-label-in-app",
] as const;
const standaloneDatabaseProfileSources = [
  "examples-server/elysia-drizzle-libsql/src/db.ts",
  "examples-server/express-prisma-sqlite/src/db.ts",
  "examples-server/hono-kysely-pglite/src/db.ts",
  "examples-server/hono-mongodb/src/db.ts",
].map((sourcePath) => path.join(repoDir, sourcePath));

const readSharedScreenRoutesSource = async (): Promise<string> => {
  const fileNames = (await fs.readdir(sharedScreenRoutesDir)).filter(
    (fileName) => fileName.endsWith(".js"),
  );
  const sources = await Promise.all(
    fileNames.map((fileName) =>
      fs.readFile(path.join(sharedScreenRoutesDir, fileName), "utf8"),
    ),
  );
  return sources.join("\n");
};

type RecordedScenarioCall =
  | {
      readonly contains: string;
      readonly kind: "assertText";
      readonly options?: AssertTextOptions;
      readonly stage: string;
      readonly testID: string;
    }
  | {
      readonly body?: JsonObject;
      readonly kind: "control";
      readonly options?: ControlOptions;
      readonly pathName: string;
      readonly stage: string;
    }
  | {
      readonly kind:
        | "background"
        | "reload"
        | "resetAppState"
        | "tap"
        | "terminate"
        | "typeText";
      readonly stage: string;
      readonly testID?: string;
    }
  | {
      readonly kind: "launch";
      readonly options?: {
        readonly allowDisconnect?: boolean;
        readonly expectCrash?: boolean;
      };
      readonly stage: string;
    };

async function recordScenarioCalls(
  scenarioName: string,
  platform: ScenarioAppDriver["platform"] = "ios",
  runtime: ScenarioAppDriver["runtime"] = "react-native",
): Promise<readonly RecordedScenarioCall[]> {
  const calls: RecordedScenarioCall[] = [];
  const app: ScenarioAppDriver = {
    assertText: (stage, testID, contains, options) => {
      calls.push({ contains, kind: "assertText", options, stage, testID });
      return Promise.resolve();
    },
    background: (stage) => {
      calls.push({ kind: "background", stage });
      return Promise.resolve();
    },
    control: (stage, pathName, body, options) => {
      calls.push({ body, kind: "control", options, pathName, stage });
      return Promise.resolve();
    },
    launch: (stage, options) => {
      calls.push({ kind: "launch", options, stage });
      return Promise.resolve();
    },
    platform,
    runtime,
    reload: (stage) => {
      calls.push({ kind: "reload", stage });
      return Promise.resolve();
    },
    resetAppState: (stage) => {
      calls.push({ kind: "resetAppState", stage });
      return Promise.resolve();
    },
    tap: (stage, testID) => {
      calls.push({ kind: "tap", stage, testID });
      return Promise.resolve();
    },
    terminate: (stage) => {
      calls.push({ kind: "terminate", stage });
      return Promise.resolve();
    },
    typeText: (stage, testID) => {
      calls.push({ kind: "typeText", stage, testID });
      return Promise.resolve();
    },
  };
  await getScenarioDefinition(scenarioName).run(app);
  return calls;
}

/**
 * Runs a scenario over a driver that fails `failingStage` with a mismatch, and
 * passes every other step.
 */
async function runScenarioFailingAt(
  scenarioName: string,
  failingStage?: string,
  platform: ScenarioAppDriver["platform"] = "ios",
): Promise<readonly string[]> {
  const stages: string[] = [];
  const step = (stage: string) => {
    stages.push(stage);
    return stage === failingStage
      ? Promise.reject(new Error(`mismatch at ${stage}`))
      : Promise.resolve();
  };
  await getScenarioDefinition(scenarioName).run({
    assertText: step,
    background: step,
    control: step,
    launch: step,
    platform,
    runtime: "react-native",
    reload: step,
    resetAppState: step,
    tap: step,
    terminate: step,
    typeText: step,
  });
  return stages;
}

async function scenarioStages(
  scenarioName: string,
): Promise<readonly string[]> {
  return (await recordScenarioCalls(scenarioName)).map((call) => call.stage);
}

async function updateActionResultAssertStages(
  scenarioName: string,
): Promise<readonly string[]> {
  return (await recordScenarioCalls(scenarioName))
    .filter(
      (call) =>
        call.kind === "assertText" && call.testID === "update-action-result",
    )
    .map((call) => call.stage);
}

async function controlStepBody(
  scenarioName: string,
  stage: string,
): Promise<JsonObject> {
  const call = (await recordScenarioCalls(scenarioName)).find(
    (entry) => entry.stage === stage,
  );
  if (!call || call.kind !== "control") {
    throw new Error(`Missing control step ${stage} in ${scenarioName}`);
  }
  return call.body ?? {};
}

async function controlStepDefinition(
  scenarioName: string,
  stage: string,
): Promise<Extract<RecordedScenarioCall, { readonly kind: "control" }>> {
  const call = (await recordScenarioCalls(scenarioName)).find(
    (entry) => entry.stage === stage,
  );
  if (!call || call.kind !== "control") {
    throw new Error(`Missing control step ${stage} in ${scenarioName}`);
  }
  return call;
}

describe("E2E scenario contract", () => {
  it("replaces a build with a verified OTA in place before disabling the release", async () => {
    const calls = await recordScenarioCalls("same-version-native-upgrade");
    const controls = calls.filter((call) => call.kind === "control");

    expect(controls.map(({ pathName }) => pathName)).toEqual([
      "/e2e/jobs/deploy-bundle",
      "/e2e/jobs/install-native-build",
      "/e2e/jobs/wait-for-metadata",
      "/e2e/jobs/install-native-build",
      "/e2e/jobs/patch-release",
    ]);
    expect(controls[1]?.body).toEqual({ build: "app-version-previous" });
    expect(controls[2]?.body).toEqual({
      bundleId: "$otaBundleId",
      verificationPending: false,
    });
    expect(controls[3]?.body).toEqual({ build: "app-version-upgraded" });
    expect(controls[4]?.body).toEqual({
      enabled: false,
      releaseId: "$otaReleaseId",
    });
  });

  describe("ota-after-going-back-to-a-build", () => {
    const name = "ota-after-going-back-to-a-build";

    it("passes only when every step holds, and doesn't check again once it has", async () => {
      await expect(runScenarioFailingAt(name)).resolves.not.toContain(
        "check once more",
      );
    });

    it.each([
      "build A reports its built-in bundle",
      "the check installs the OTA",
      "the server log shows the OTA downloaded",
      "the next launch runs the OTA",
    ])("fails when %s doesn't hold, then checks the rest", async (stage) => {
      await expect(runScenarioFailingAt(name, stage)).rejects.toThrow(
        `Going back to the build lost the OTA:\nmismatch at ${stage}`,
      );
    });

    it.each([
      "read both builds' IDs from their code",
      "install the other build",
      "launch the other build",
      "the other build runs",
      "the check did try the server",
      "install build A again",
      "launch build A again",
      "launch build A once more",
    ])("stops at once when %s fails", async (stage) => {
      await expect(runScenarioFailingAt(name, stage)).rejects.toThrow(
        new RegExp(`^mismatch at ${stage}$`),
      );
    });

    it("expects only what the app renders and the server's log shows", async () => {
      const calls = await recordScenarioCalls(name);
      const controlPaths = calls.flatMap((call) =>
        call.kind === "control" ? [call.pathName] : [],
      );
      expect(new Set(controlPaths)).toEqual(
        new Set([
          "/e2e/jobs/read-native-builds",
          "/e2e/jobs/deploy-bundle",
          "/e2e/proxy-control",
          "/e2e/jobs/install-native-build",
          "/e2e/assert-proxy",
        ]),
      );
    });
  });

  describe("store-install-patches-from-marked-build", () => {
    const name = "store-install-patches-from-marked-build";
    const reason =
      "The store install's first update wasn't a patch from the marked build:";

    it("passes only when every step holds", async () => {
      await expect(runScenarioFailingAt(name)).resolves.toEqual(
        expect.arrayContaining([
          "mark the store build",
          "the server log shows only a patch downloaded",
        ]),
      );
    });

    it("names the newer build the mark must win over, and registers it after the store build", async () => {
      const calls = await recordScenarioCalls(name);
      const controlSteps = calls.flatMap((call) =>
        call.kind === "control" ? [call] : [],
      );
      const register = controlSteps.filter(
        ({ pathName }) => pathName === "/e2e/jobs/register-native-build",
      );
      expect(register.map(({ body }) => body)).toEqual([
        { appVersion: "1.0" },
        { appVersion: "1.0", build: "other", channel: "$storeBuildChannel" },
      ]);
      const deploy = controlSteps.find(
        ({ pathName }) => pathName === "/e2e/jobs/deploy-bundle",
      );
      // Naming a base would wait for that patch, so a deploy from the wrong
      // base would fail on the wait, not on what the device downloads.
      expect(deploy?.body).not.toHaveProperty("diffBaseBundleId");
      const steps = controlSteps.map(({ pathName }) => pathName);
      expect(steps.indexOf("/e2e/jobs/mark-native-build")).toBeLessThan(
        steps.indexOf("/e2e/jobs/deploy-bundle"),
      );
    });

    it.each(
      (["ios", "android"] as const).flatMap((platform) =>
        [
          "the app installs the first update",
          "the server log shows only a patch downloaded",
          "the first update runs",
        ].map((stage) => [stage, platform] as const),
      ),
    )(
      "fails when %s doesn't hold on %s, then checks the rest",
      async (stage, platform) => {
        await expect(
          runScenarioFailingAt(name, stage, platform),
        ).rejects.toThrow(`${reason}\nmismatch at ${stage}`);
      },
    );

    it.each([
      "read both builds' IDs from their code",
      "register the store build",
      "register a newer build on the store build's channel",
      "mark the store build",
      "deploy the first update",
      "launch the fresh store install",
      "the store install runs its built-in bundle",
      "install the first update",
      "run the first update",
    ])("stops at once when %s fails", async (stage) => {
      await expect(runScenarioFailingAt(name, stage)).rejects.toThrow(
        new RegExp(`^mismatch at ${stage}$`),
      );
    });

    it("expects only what the app renders and the server's log shows", async () => {
      const calls = await recordScenarioCalls(name);
      const controlPaths = calls.flatMap((call) =>
        call.kind === "control" ? [call.pathName] : [],
      );
      expect(new Set(controlPaths)).toEqual(
        new Set([
          "/e2e/jobs/read-native-builds",
          "/e2e/jobs/register-native-build",
          "/e2e/jobs/mark-native-build",
          "/e2e/jobs/deploy-bundle",
          "/e2e/assert-bundle-artifact-transfers",
        ]),
      );
    });
  });

  describe("a store install's first OTA", () => {
    it("deploys from the exact Nitro UI app version registered by the store binary", async () => {
      const steps = await recordScenarioCalls(
        "store-install-patches-from-built-in",
      );
      const registration = steps.find(
        (step) =>
          step.kind === "control" &&
          step.pathName === "/e2e/jobs/register-native-build",
      );
      if (registration?.kind !== "control")
        throw new Error("Missing native build registration");
      const exactVersion = registration.body?.appVersion;
      const project = path.join(
        repoDir,
        loadE2eTarget("nitro-ui", repoDir).appDir,
      );
      const [gradle, xcode] = await Promise.all([
        fs.readFile(path.join(project, "android/app/build.gradle.kts"), "utf8"),
        fs.readFile(
          path.join(project, "ios/NitroUI.xcodeproj/project.pbxproj"),
          "utf8",
        ),
      ]);
      expect(/\bversionName\s*=\s*"([^"]+)"/u.exec(gradle)?.[1]).toBe(
        exactVersion,
      );
      expect(
        new Set(
          [...xcode.matchAll(/\bMARKETING_VERSION\s*=\s*([^;]+);/gu)].map(
            (match) => match[1],
          ),
        ),
      ).toEqual(new Set([exactVersion]));
    });

    const xmlDrawable = "drawable-mdpi/src_test_builtin_reuse_vector.xml";
    const transferSteps = {
      "store-install-patches-from-built-in":
        "assert only the patch was downloaded",
      "store-install-built-in-mismatch-downloads":
        "assert the file was downloaded instead of the patch",
      "store-install-patches-from-marked-build":
        "the server log shows only a patch downloaded",
    } as const;
    const transferBody = async (
      scenarioName: keyof typeof transferSteps,
      platform: ScenarioAppDriver["platform"],
    ) => {
      const call = (await recordScenarioCalls(scenarioName, platform)).find(
        (entry) => entry.stage === transferSteps[scenarioName],
      );
      if (!call || call.kind !== "control") {
        throw new Error(`Missing transfer step in ${scenarioName}`);
      }
      return call.body ?? {};
    };

    it.each([
      ["store-install-patches-from-built-in", 0, [xmlDrawable]],
      [
        "store-install-built-in-mismatch-downloads",
        1,
        ["index.android.bundle", xmlDrawable],
      ],
      ["store-install-patches-from-marked-build", 0, [xmlDrawable]],
    ] as const)(
      "%s downloads only the XML drawable besides the bundle on Android, which compiles it",
      async (scenarioName, iosFileRequests, androidFiles) => {
        expect(await transferBody(scenarioName, "ios")).toMatchObject({
          archiveRequests: 0,
          fileRequests: iosFileRequests,
        });
        expect(await transferBody(scenarioName, "android")).toMatchObject({
          archiveRequests: 0,
          fileRequests: androidFiles,
        });
      },
    );

    it("names the XML drawable every example app requires, where Metro and Re.Pack put it", async () => {
      // Metro and Re.Pack package these React Native fixtures.
      const targets = listE2eTargets(repoDir).filter((name) => {
        const t = loadE2eTarget(name, repoDir);
        return t.suite === "default" && t.runtime === "react-native";
      });
      expect(targets).toEqual(["v0.74.1", "v0.85.0", "v0.88.0"]);
      const source = "src/test/builtin_reuse_vector.xml";
      for (const target of targets) {
        const app = await fs.readFile(
          path.join(repoDir, "examples", target, "App.tsx"),
          "utf8",
        );
        expect(app).toContain(`require("./${source}")`);
        await expect(
          fs.access(path.join(repoDir, "examples", target, source)),
        ).resolves.toBeUndefined();
      }
      // A 1x drawable, named after its path from the app root.
      const name = source
        .replace(/\.xml$/, "")
        .toLowerCase()
        .replace(/\//g, "_")
        .replace(/[^a-z0-9_]/g, "");
      expect(`drawable-mdpi/${name}.xml`).toBe(xmlDrawable);
    });
  });

  it("keeps Console Insights and Remote Config enabled for every standalone database profile", async () => {
    // Given: Console Insights is an acceptance checkpoint after each device
    // scenario, every standalone adapter implements the insights model, and
    // the Remote Config scenario publishes through the server's admin routes.
    const sources = await Promise.all(
      standaloneDatabaseProfileSources.map((sourcePath) =>
        fs.readFile(sourcePath, "utf8"),
      ),
    );

    // When / Then: every profile runs the insights() and remoteConfig()
    // plugins and declares its client access policy explicitly.
    for (const source of sources) {
      expect(source).toContain("plugins: [insights(), remoteConfig()],");
      expect(source).toContain('clientAccess: "public",');
      expect(source).not.toContain("clientAccess: { type:");
      expect(source).not.toContain("insights: true");
      expect(source).not.toContain("features:");
    }
  });

  it("defines the default suite from E2E-owned catalog modules", () => {
    const scenarios = resolveSuiteScenarioNames("default");

    expect(scenarios).toEqual(defaultScenarioNames);
    expect(listScenarioNames()).toEqual(defaultScenarioNames);
    expect(new Set(listScenarioNames()).size).toBe(44);
  });

  it("expects Nitro UI's first store update to download whole, with no patch from its app-only bytecode", async () => {
    const calls = await recordScenarioCalls(
      "store-install-patches-from-built-in",
      "ios",
      "nitro-ui",
    );
    const stages = calls.map((call) => call.stage);
    expect(stages).not.toContain("assert the built-in bundle was patched");
    expect(
      calls.some(
        (call) =>
          call.kind === "assertText" &&
          JSON.stringify(call.contains).includes("appliedPatchReleaseId"),
      ),
    ).toBe(false);
    expect(
      calls.find(
        (call) => call.stage === "assert the first update downloaded whole",
      ),
    ).toMatchObject({
      body: {
        archiveRequests: 1,
        fileRequests: 0,
        patchRequests: 0,
      },
      pathName: "/e2e/assert-bundle-artifact-transfers",
    });
  });

  it("runs every default scenario a native app shell can host in the brownfield suite", () => {
    // A brownfield host shows React Native on every launch, has no headless
    // entry, and never reloads from JavaScript.
    const needsGreenfieldApp = new Set([
      "headless-launch-keeps-staged-bundle",
      "force-update-auto-reload",
      "skipped-force-update-propagates",
      // A host app embeds React Native's bundle in a framework, not as a
      // native build `native-build ios|android` tracks.
      "store-install-patches-from-built-in",
      "store-install-built-in-mismatch-downloads",
      "store-install-patches-from-marked-build",
      // The post-crash native check is proved on the example app first; a
      // host's runtime may outlive a fatal of the React Native it embeds.
      "post-content-crash-native-recovery",
      "post-content-crash-native-rollback",
      // Only the example app's build is built a second time, with another key.
      "ota-after-going-back-to-a-build",
      "same-version-native-upgrade",
    ]);

    expect(listSuiteNames()).toEqual(["default", "brownfield"]);
    expect(resolveSuiteScenarioNames("brownfield")).toEqual([
      ...defaultScenarioNames.filter((name) => !needsGreenfieldApp.has(name)),
      // Only a native app shell checks for updates natively before React Native.
      "brownfield-native-required-update",
      "brownfield-native-minor-update",
      // Only a native app shell hosts a second instance with its own runtime.
      "brownfield-instances-update-independently",
      "brownfield-instance-rollback-isolated",
      "brownfield-instance-crash-rolls-back-only-itself",
    ]);
  });

  it("drives the widget instance through its own channel, store, and screen values", async () => {
    const scenarioNames = [
      "brownfield-instances-update-independently",
      "brownfield-instance-rollback-isolated",
      "brownfield-instance-crash-rolls-back-only-itself",
    ];
    for (const scenarioName of scenarioNames) {
      const calls = await recordScenarioCalls(scenarioName);
      const enableIndex = calls.findIndex(
        (call) =>
          call.kind === "control" &&
          call.pathName === "/e2e/jobs/enable-widget",
      );
      // The widget runs from the first launch of the attempt.
      expect(enableIndex).toBeGreaterThanOrEqual(0);
      expect(calls.findIndex((call) => call.kind === "launch")).toBeGreaterThan(
        enableIndex,
      );
      for (const call of calls) {
        if (call.kind !== "control") continue;
        // A widget deploy names the widget's channel, and only it does.
        if (call.pathName === "/e2e/jobs/deploy-bundle") {
          expect(call.body?.instance === "widget").toBe(
            call.body?.channel === "widget",
          );
        }
        if (call.body?.instance !== undefined) {
          expect(call.body.instance).toBe("widget");
        }
      }
      // The widget never reloads from JavaScript: only the host restarts it.
      expect(
        calls.some(
          (call) => call.kind === "tap" && call.testID === "action-reload-app",
        ),
      ).toBe(false);
      // The widget's update is checked natively before its runtime starts
      // and staged in the background for the next start: the artifact is
      // held until the check reports pending, then the widget's store
      // stages it. JavaScript never checks or installs for the widget.
      const pendingIndex = calls.findIndex(
        (call) =>
          call.kind === "control" &&
          call.pathName === "/e2e/jobs/wait-for-native-check" &&
          call.body?.instance === "widget" &&
          call.body?.status === "pending",
      );
      expect(pendingIndex).toBeGreaterThan(0);
      // The check runs once per process: the launch it reports for is the
      // attempt's first (a fresh process after the reset) or a reload.
      const stagingLaunch = calls.findLast(
        (call, index) =>
          index < pendingIndex &&
          (call.kind === "launch" || call.kind === "reload"),
      );
      const firstLaunchIndex = calls.findIndex(
        (call) => call.kind === "launch" || call.kind === "reload",
      );
      expect(
        stagingLaunch?.kind === "reload" ||
          calls.indexOf(stagingLaunch!) === firstLaunchIndex,
      ).toBe(true);
      expect(calls[pendingIndex]).toMatchObject({
        body: { nonce: "$widgetCheckNonce" },
      });
      const holdIndex = calls.findLastIndex(
        (call, index) =>
          index < pendingIndex &&
          call.kind === "control" &&
          call.pathName === "/e2e/proxy-control",
      );
      expect(calls[holdIndex]).toMatchObject({ body: { holdArtifacts: true } });
      expect(calls[pendingIndex + 1]).toMatchObject({
        body: { holdArtifacts: false },
        pathName: "/e2e/proxy-control",
      });
      expect(calls[pendingIndex + 2]).toMatchObject({
        body: { instance: "widget", verificationPending: true },
        pathName: "/e2e/jobs/wait-for-metadata",
      });
      expect(
        calls.filter((call) => call.kind === "tap").map((call) => call.testID),
      ).toEqual(
        expect.arrayContaining(["action-install-current-channel-update"]),
      );
      expect(
        calls.some(
          (call) =>
            (call.kind === "assertText" || call.kind === "tap") &&
            call.testID === "widget-update-result",
        ),
      ).toBe(false);
      // Each widget wait reads the widget's store.
      expect(
        calls.some(
          (call) =>
            call.kind === "control" &&
            call.pathName === "/e2e/jobs/wait-for-metadata" &&
            call.body?.instance === "widget",
        ),
      ).toBe(true);
    }
  });

  it("stages and runs each instance's own bundle", async () => {
    const calls = await recordScenarioCalls(
      "brownfield-instances-update-independently",
    );
    const controls = calls.filter(
      (call): call is Extract<RecordedScenarioCall, { kind: "control" }> =>
        call.kind === "control",
    );

    expect(
      controls
        .filter((call) => call.pathName === "/e2e/assert-metadata-active")
        .map((call) => call.body),
    ).toEqual([
      { absentBundleIds: ["$widgetBundleId"], bundleId: "$mainBundleId" },
      {
        absentBundleIds: ["$mainBundleId"],
        bundleId: "$widgetBundleId",
        instance: "widget",
      },
    ]);
    expect(
      calls
        .filter((call) => call.kind === "assertText")
        .map((call) => [call.testID, call.contains]),
    ).toEqual(
      expect.arrayContaining([
        ["runtime-bundle-id", "$mainBundleId"],
        ["runtime-scenario-marker", "instances-main-detox"],
        ["widget-bundle-id", "$widgetBundleId"],
        ["widget-scenario-marker", "instances-widget-detox"],
      ]),
    );
  });

  it("rolls back only the widget when its Release is disabled", async () => {
    const calls = await recordScenarioCalls(
      "brownfield-instance-rollback-isolated",
    );
    const disableIndex = calls.findIndex(
      (call) =>
        call.kind === "control" && call.pathName === "/e2e/jobs/patch-release",
    );

    expect(calls[disableIndex]).toMatchObject({
      body: { enabled: false, releaseId: "$widgetReleaseId" },
    });
    const afterDisable = calls.slice(disableIndex + 1);
    expect(afterDisable).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          body: { instance: "widget" },
          pathName: "/e2e/assert-metadata-reset",
        }),
        expect.objectContaining({
          contains: "$builtInBundleId",
          testID: "widget-bundle-id",
        }),
        expect.objectContaining({
          contains: "$mainBundleId",
          testID: "runtime-bundle-id",
        }),
        expect.objectContaining({
          body: { bundleId: "$mainBundleId" },
          pathName: "/e2e/assert-metadata-active",
        }),
      ]),
    );
  });

  it("charges a widget fatal to the widget alone", async () => {
    const calls = await recordScenarioCalls(
      "brownfield-instance-crash-rolls-back-only-itself",
    );
    const crashDeploy = calls.find(
      (call) =>
        call.kind === "control" &&
        call.pathName === "/e2e/jobs/deploy-bundle" &&
        call.body?.instance === "widget",
    );
    expect(crashDeploy).toMatchObject({
      body: { channel: "widget", mode: "crash", safeBundleIds: [] },
    });
    // No main bundle crashes: its deploys all reset.
    expect(
      calls
        .filter(
          (call) =>
            call.kind === "control" &&
            call.pathName === "/e2e/jobs/deploy-bundle" &&
            call.body?.instance === undefined,
        )
        .map((call) => (call.kind === "control" ? call.body?.mode : null)),
    ).toEqual(["reset", "reset"]);

    // The crash launch is verified by the widget's own recovery, to its
    // built-in bundle, before any UI step. The fatal need not end the
    // process (iOS keeps main running), so the widget's marker is awaited
    // and the control server starts the app again for its rollback.
    const crashLaunchIndex = calls.findIndex(
      (call) => call.kind === "launch" && call.options?.expectCrash === true,
    );
    expect(crashLaunchIndex).toBeGreaterThan(0);
    expect(calls[crashLaunchIndex + 1]).toMatchObject({
      body: { bundleId: "$widgetCrashBundleId", instance: "widget" },
      kind: "control",
      pathName: "/e2e/jobs/wait-for-crash-marker",
    });
    expect(calls[crashLaunchIndex + 2]).toMatchObject({
      body: {
        crashedBundleId: "$widgetCrashBundleId",
        instance: "widget",
        restartApp: true,
        stableBundleId: "$builtInBundleId",
      },
      kind: "control",
      pathName: "/e2e/wait-for-crash-recovery",
    });
    const afterRecovery = calls.slice(crashLaunchIndex + 3);
    expect(
      afterRecovery.some(
        (call) =>
          call.kind === "launch" ||
          call.kind === "reload" ||
          call.kind === "terminate",
      ),
    ).toBe(false);
    expect(afterRecovery).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          body: { bundleId: "$widgetCrashBundleId", instance: "widget" },
          pathName: "/e2e/assert-crash-history",
        }),
        expect.objectContaining({
          body: { bundleId: "$mainNextBundleId", verificationPending: false },
          pathName: "/e2e/jobs/wait-for-metadata",
        }),
        expect.objectContaining({
          contains: "0",
          testID: "crash-history-count",
        }),
      ]),
    );
    // Main's crash history is never asserted to hold the widget's bundle.
    expect(
      afterRecovery.some(
        (call) =>
          call.kind === "control" &&
          call.pathName === "/e2e/assert-crash-history" &&
          call.body?.instance === undefined,
      ),
    ).toBe(false);
  });

  it("applies a required update natively before the first React Native screen", async () => {
    const calls = await recordScenarioCalls(
      "brownfield-native-required-update",
    );

    expect(
      calls.map((call) =>
        call.kind === "control" ? `${call.kind} ${call.pathName}` : call.kind,
      ),
    ).toEqual([
      "control /e2e/jobs/deploy-bundle",
      "control /e2e/jobs/set-native-check",
      "launch",
      "control /e2e/jobs/wait-for-native-check",
      "control /e2e/jobs/wait-for-metadata",
      "assertText",
      "assertText",
      "assertText",
    ]);
    expect(calls[0]).toMatchObject({ body: { forceUpdate: true } });
    expect(calls[3]).toMatchObject({
      body: { nonce: "$nativeCheckNonce", status: "ready" },
    });
  });

  it("stages a minor update natively for the next start", async () => {
    const calls = await recordScenarioCalls("brownfield-native-minor-update");

    expect(calls[0]).toMatchObject({
      kind: "control",
      pathName: "/e2e/jobs/deploy-bundle",
    });
    expect(calls[0]).not.toMatchObject({ body: { forceUpdate: true } });
    expect(
      calls
        .filter(
          (call): call is Extract<RecordedScenarioCall, { kind: "control" }> =>
            call.kind === "control",
        )
        .map((call) => [call.pathName, call.body?.status ?? null]),
    ).toEqual([
      ["/e2e/jobs/deploy-bundle", null],
      ["/e2e/jobs/set-native-check", null],
      ["/e2e/proxy-control", null],
      ["/e2e/jobs/wait-for-native-check", "pending"],
      ["/e2e/proxy-control", null],
      ["/e2e/jobs/wait-for-metadata", null],
      ["/e2e/jobs/wait-for-native-check", "upToDate"],
      ["/e2e/jobs/wait-for-metadata", null],
    ]);
    // The artifact is held until React Native runs the current bundle, then
    // released so the update stages for the next start.
    const holds = calls.filter(
      (call): call is Extract<RecordedScenarioCall, { kind: "control" }> =>
        call.kind === "control" && call.pathName === "/e2e/proxy-control",
    );
    expect(holds.map((call) => call.body?.holdArtifacts)).toEqual([
      true,
      false,
    ]);
    expect(calls.filter((call) => call.kind === "launch")).toHaveLength(2);
    expect(calls.some((call) => call.kind === "tap")).toBe(false);
  });

  it("keeps repeated catalog checks as no-ops while already built-in", async () => {
    // Given: a complete catalog excludes its only Release while the app is
    // already running the built-in Bundle.
    const calls = await recordScenarioCalls("catalog-only-no-update");

    // When: the app checks the unchanged catalog twice.
    // Then: neither check surfaces a redundant built-in rollback or resolves
    // an artifact.
    expect(calls.map((call) => call.stage)).toEqual([
      "deploy excluded catalog Release",
      "launch catalog-only app",
      "check excluded catalog while built-in",
      "assert excluded catalog no update",
      "reset catalog-only proxy",
      "repeat excluded catalog check",
      "assert catalog-only no update",
      "assert catalog-only transport",
    ]);
    expect(
      calls.find(
        (call) =>
          call.kind === "assertText" &&
          call.stage === "assert excluded catalog no update",
      ),
    ).toMatchObject({
      contains: "current-channel -> no-update",
      options: { exactText: true },
      testID: "update-action-result",
    });
    expect(
      calls.find(
        (call) =>
          call.kind === "assertText" &&
          call.stage === "assert catalog-only no update",
      ),
    ).toMatchObject({
      contains: "current-channel -> no-update",
      options: { exactText: true },
      testID: "update-action-result",
    });
    expect(
      await controlStepBody(
        "catalog-only-no-update",
        "assert catalog-only transport",
      ),
    ).toEqual({
      artifactFailuresRemaining: 1,
      artifactRequests: 0,
      catalogRequests: 1,
    });
  });

  it("reports a stale captured artifact as a fail-closed CAS error", async () => {
    // Given: an old selection is captured before a newer Release is installed.
    const calls = await recordScenarioCalls(
      "slow-old-artifact-after-newer-install",
    );

    // When / Then: applying the old selection exposes the architectural stale
    // action error while leaving the newer staging receipt untouched.
    expect(
      calls.find(
        (call) =>
          call.kind === "assertText" &&
          call.stage === "assert old artifact CAS rejected",
      ),
    ).toMatchObject({
      contains:
        "captured-update -> error Release catalog selection became stale before it was committed",
      options: { exactText: true },
      testID: "update-action-result",
    });
    expect(
      await controlStepBody(
        "slow-old-artifact-after-newer-install",
        "assert newer artifact still pending",
      ),
    ).toEqual({
      bundleId: "$newArtifactBundleId",
      releaseId: "$newArtifactReleaseId",
      verificationPending: true,
    });
    expect(
      await controlStepBody(
        "slow-old-artifact-after-newer-install",
        "assert artifact race transport",
      ),
    ).toEqual({ artifactRequests: 1, catalogRequests: 1 });
  });

  it("fails every native attempt of the first download before the retry", async () => {
    // Given: native downloads try a failed request again up to a fixed number
    // of attempts, the same on Android and iOS.
    const [androidSource, iosSource] = await Promise.all([
      fs.readFile(androidDownloadServicePath, "utf8"),
      fs.readFile(iosDownloadServicePath, "utf8"),
    ]);
    const attempts = Number(
      /const val MAX_ATTEMPTS = (\d+)/.exec(androidSource)?.[1],
    );
    expect(attempts).toBeGreaterThan(0);
    expect(
      Number(/static let maximumAttempts = (\d+)/.exec(iosSource)?.[1]),
    ).toBe(attempts);

    // When / Then: the scenario injects one failure per attempt, so the first
    // install fails and the manual retry of the same generation finds none.
    expect(
      await controlStepBody(
        "failed-download-same-generation-retry",
        "fail every attempt of the first download",
      ),
    ).toEqual({ artifactFailures: attempts, reset: true });
    expect(
      await controlStepBody(
        "failed-download-same-generation-retry",
        "assert retry transport",
      ),
    ).toEqual({
      artifactFailuresRemaining: 0,
      artifactRequests: 2,
      catalogRequests: 2,
    });
  });

  it("defines deterministic steps without sleep or retry wrappers", async () => {
    // Given: E2E scenarios should expose hangs through stages, not time bumps.
    const files = await fs.readdir(scenarioDir);
    const sources = await Promise.all(
      files
        .filter((file) => file.endsWith(".ts"))
        .map((file) => fs.readFile(path.join(scenarioDir, file), "utf8")),
    );

    // When: the E2E scenario sources are inspected.
    const joinedSources = sources.join("\n");

    // Then: scenarios use testIDs and control stages without sleeps/retries.
    expect(joinedSources).toContain("action-install-current-channel-update");
    expect(joinedSources).toContain("cohort-input");
    expect(joinedSources).not.toMatch(/\bstages\s*:/);
    expect(joinedSources).not.toMatch(/\bsleep\b|\bsetTimeout\b|\bretry\s*\(/i);
  });

  it("launches scenarios only after the first deploy-bundle step", async () => {
    const baselineBeforeDeployScenarios = new Set<string>([
      "bspatch-disabled-chain-rollback",
      "disabled-bundle-rollback-to-builtin",
      "disabled-bundle-rollback-to-previous-ota",
      "runtime-channel-switch-reset",
    ]);

    for (const scenarioName of defaultScenarioNames) {
      const calls = await recordScenarioCalls(scenarioName);
      const firstDeployIndex = calls.findIndex(
        (call) =>
          call.kind === "control" &&
          call.pathName === "/e2e/jobs/deploy-bundle",
      );
      const firstAppOpenIndex = calls.findIndex(
        (call) => call.kind === "launch" || call.kind === "reload",
      );
      const firstUiIndex = calls.findIndex(
        (call) =>
          call.kind === "assertText" ||
          call.kind === "tap" ||
          call.kind === "typeText",
      );

      expect(firstDeployIndex, scenarioName).toBeGreaterThan(-1);
      if (firstUiIndex === -1) {
        if (firstAppOpenIndex !== -1) {
          expect(firstAppOpenIndex, scenarioName).toBeGreaterThan(
            firstDeployIndex,
          );
        }
        continue;
      }
      if (baselineBeforeDeployScenarios.has(scenarioName)) {
        const preDeployCalls = calls.slice(0, firstDeployIndex);
        expect(
          preDeployCalls.some(
            (call) => call.kind === "launch" && call.stage.includes("built-in"),
          ),
          scenarioName,
        ).toBe(true);
        expect(
          preDeployCalls.every(
            (call) =>
              call.kind === "assertText" ||
              call.kind === "control" ||
              call.kind === "launch",
          ),
          scenarioName,
        ).toBe(true);
        continue;
      }
      expect(firstAppOpenIndex, scenarioName).toBeGreaterThan(firstDeployIndex);
      expect(firstUiIndex, scenarioName).toBeGreaterThan(firstAppOpenIndex);
    }
  });

  it("refreshes provider update-check state before installing each deployed bundle", async () => {
    for (const scenarioName of defaultScenarioNames) {
      const calls = await recordScenarioCalls(scenarioName);
      for (const [index, call] of calls.entries()) {
        if (
          call.kind !== "control" ||
          call.pathName !== "/e2e/jobs/deploy-bundle" ||
          !call.options?.saveResultAs
        ) {
          continue;
        }

        const nextDeployIndex = calls.findIndex(
          (nextCall, nextIndex) =>
            nextIndex > index &&
            nextCall.kind === "control" &&
            nextCall.pathName === "/e2e/jobs/deploy-bundle",
        );
        const installIndex = calls.findIndex(
          (nextCall, nextIndex) =>
            nextIndex > index &&
            (nextDeployIndex === -1 || nextIndex < nextDeployIndex) &&
            nextCall.kind === "tap" &&
            nextCall.testID === "action-install-current-channel-update",
        );
        if (installIndex === -1) {
          continue;
        }

        const refreshIndex = calls.findIndex(
          (nextCall, nextIndex) =>
            nextIndex > index &&
            nextIndex < installIndex &&
            (nextCall.kind === "launch" || nextCall.kind === "reload"),
        );
        if (
          scenarioName === "slow-old-artifact-after-newer-install" &&
          call.stage === "deploy newer artifact Release"
        ) {
          expect(refreshIndex).toBe(-1);
        } else {
          expect(
            refreshIndex,
            `${scenarioName}: ${call.stage}`,
          ).toBeGreaterThan(index);
        }
      }
    }
  });

  it("captures the built-in bundle id with the minimum-id suffix contract", async () => {
    // Given: the running manifest can expose a platform-generated UUID with
    // the built-in minimum id suffix.
    const controllerSource = await fs.readFile(
      path.join(repoDir, "e2e/shared/control-server/controller.ts"),
      "utf8",
    );

    // When: scenarios capture the built-in bundle id for later UI assertions.
    // Then: E2E must preserve the minimum-id suffix contract instead of requiring
    // a hard-coded full UUID that iOS does not expose.
    expect(controllerSource).toContain(
      "const builtInBundleId = BUILT_IN_MIN_BUNDLE_ID_SUFFIX;",
    );
    expect(controllerSource).not.toContain(
      "const builtInBundleId = E2E_MIN_BUNDLE_ID;",
    );
  });

  it("resolves deployed console IDs to files, and deletes a file with its last Release", async () => {
    const { createMemoryCore } = await import("./memory-core.ts");
    const { importPublished } = await import("./published.ts");
    const { rowToBundle } = await importPublished<
      typeof import("@hot-updater/plugin-core")
    >("@hot-updater/plugin-core");
    const harness = createMemoryCore();
    const base = {
      assetBaseStorageUri: "storage://assets",
      gitCommitHash: null,
      id: "01900000-0000-7000-8000-000000000001",
      manifestFileHash: "base-hash",
      manifestStorageUri: "storage://artifacts/base/manifest.json",
      metadata: {},
      platform: "ios" as const,
    };
    const file = {
      ...base,
      id: "01900000-0000-7000-8000-000000000002",
      manifestFileHash: "target-hash",
      manifestStorageUri: "storage://artifacts/target/manifest.json",
      patches: [
        {
          baseBundleId: base.id,
          baseFileHash: base.manifestFileHash,
          byteSize: 10,
          patchFileHash: "patch-hash",
          patchStorageUri: "storage://patches/target.patch",
        },
      ],
    };
    await harness.setBundles([
      base,
      { ...base, id: "android-file", platform: "android" },
    ]);
    const { release } = await harness.deploy({
      bundle: file,
      release: {
        channel: "production",
        enabled: true,
        fingerprintHash: null,
        message: "fixture",
        shouldForceUpdate: false,
        targetAppVersion: "1.0.x",
      },
    });
    const source = await fs.readFile(controlServerControllerPath, "utf8");
    const helpers = [
      source.slice(
        source.indexOf("function stripAnsi("),
        source.indexOf("function deployProcessLockRoot("),
      ),
      source.slice(
        source.indexOf("async function fetchProviderBundleById("),
        source.indexOf("async function fetchProviderReleaseById("),
      ),
      "({ extractDeployReleaseId, resolveDeployedRelease, fetchProviderBundleById })",
    ].join("\n");
    const transformed = transformSync(helpers, {
      babelrc: false,
      configFile: false,
      filename: "controller.ts",
      presets: ["@babel/preset-typescript"],
    })!.code!;
    const controller = new Script(transformed).runInNewContext({
      rowToBundle,
      fixtureSession: { platform: "ios" },
      logE2eFixture: () => {},
      withConfiguredDatabase: (
        callback: (configured: {
          core: typeof harness.core;
          database: typeof harness.database;
          plugins: undefined;
        }) => unknown,
      ) =>
        callback({
          core: harness.core,
          database: harness.database,
          plugins: undefined,
        }),
    });
    const buildOutput = ["Release ID", "Bundle ID", "Artifact ID", "Build ID"]
      .map((label) => `│  \u001b[2m${label}  \u001b[22m${file.id}`)
      .join("\n");
    // The tail of a deploy's output, as the workspace CLI prints it: the
    // outro's heading, then its `ID` row, outside the frame.
    const output = [
      buildOutput,
      "│",
      "◆  Skipped (no compatible base bundles)",
      "│",
      "└  Deployment successful",
      `\u001b[2mID  \u001b[22m\u001b[33m${release!.id}\u001b[39m`,
      "",
      "",
    ].join("\n");
    // A deploy refused for its signing key, as deploy prints the refusal
    // (hot-updater's signingRefusal.spec.ts renders it from the CLI).
    const refused = await fs.readFile(
      path.join(
        import.meta.dirname,
        "control-server/__fixtures__/missing-signing-secret-refusal.txt",
      ),
      "utf8",
    );

    expect(release!.id).not.toBe(file.id);
    expect(controller.extractDeployReleaseId(buildOutput)).toBeNull();
    expect(controller.extractDeployReleaseId(refused)).toBeNull();
    const id = controller.extractDeployReleaseId(output);
    expect(id).toBe(release!.id);
    const deployed = await controller.resolveDeployedRelease(id, "production");
    expect(deployed.release.bundle_id).toBe(file.id);
    await expect(
      controller.fetchProviderBundleById(deployed.release.bundle_id),
    ).resolves.toMatchObject(file);
    await expect(controller.fetchProviderBundleById(id)).rejects.toThrow(
      "bundle not found",
    );

    await harness.core.updateReleasePolicy({
      releaseId: id,
      patch: { enabled: false },
    });
    await harness.core.deleteRelease({ releaseId: id });
    expect(await harness.releases()).toEqual([]);
    const files = await harness.core.listBundles({
      platform: "ios",
      limit: 100,
    });
    expect(files.map(({ bundle }) => bundle.id)).toEqual([base.id]);
    await expect(controller.fetchProviderBundleById(file.id)).rejects.toThrow(
      "bundle not found",
    );
  });

  it.each([
    ["running-file", "staged-update"],
    ["019f0000-0000-7000-8000-000000000000", "staged-update"],
  ])(
    "keeps runtime file diagnostics on %s when the selected ID is %s",
    (bundleId, updateId) => {
      const minBundleId = "019f0000-0000-7000-8000-000000000000";
      const manifest = { bundleId, assets: {} };
      const modules: Record<string, unknown> = {
        "../e2eBuildConfig": { HOT_UPDATER_API_KEY: "" },
        "@hot-updater/react-native": {
          HotUpdater: {
            init: () => ({
              insights: { setUser: () => {} },
              remoteConfig: {},
              getAppVersion: () => "1.0.0",
              getBundleId: () => updateId,
              getChannel: () => "production",
              getCohort: () => "123",
              getCrashHistory: () => [],
              getDefaultChannel: () => "production",
              getFingerprintHash: () => null,
              getManifest: () => manifest,
              getMinBundleId: () => minBundleId,
              isChannelSwitched: () => false,
            }),
          },
          insights: () => ({ id: "insights", setup: () => {} }),
          remoteConfig: () => ({ id: "remoteConfig", setup: () => {} }),
        },
        "react-native": {},
        valtio: { proxy: (value: unknown) => value },
        "../e2eRuntimeConfig": {
          fallbackHotUpdaterBaseURL: "https://updates.example.com",
        },
      };
      const runtime = {} as {
        readRuntimeSnapshot(): { bundleId: string; minBundleId: string };
      };
      const transformed = transformFileSync(exampleE2eAppRuntimePath, {
        babelrc: false,
        configFile: false,
        plugins: ["@babel/plugin-transform-modules-commonjs"],
        presets: ["@babel/preset-typescript"],
      })?.code;
      expect(transformed).toBeDefined();

      new Script(transformed!).runInNewContext({
        exports: runtime,
        require: (name: string) => {
          if (!(name in modules)) throw new Error(`Unexpected import: ${name}`);
          return modules[name];
        },
      });

      expect(runtime.readRuntimeSnapshot()).toMatchObject({
        bundleId,
        manifest,
        minBundleId,
      });
    },
  );

  it.each([
    ["safe-file", "promoted-update", false],
    ["crash-file", "safe-file", true],
    ["019f0000-0000-7000-8000-000000000000", "staged-update", false],
  ])(
    "checks the crash guard against file %s independently of selected ID %s",
    async (bundleId, updateId, shouldCrash) => {
      const source = await fs.readFile(controlServerControllerPath, "utf8");
      const guardFactory = source.slice(
        source.indexOf("  const crashGuardSource ="),
        source.indexOf("  const deployAssetSource ="),
      );
      const guardSource = new Script(
        `${guardFactory}\ncrashGuardSource;`,
      ).runInNewContext({
        nitro: false,
        mode: "crash",
        safeBundleIds: ["safe-file"],
        BUILT_IN_MIN_BUNDLE_ID_SUFFIX: "7000-8000-000000000000",
        CRASH_GUARD_START: "/* E2E_CRASH_GUARD_START */",
        CRASH_GUARD_END: "/* E2E_CRASH_GUARD_END */",
      });
      const guard = new Script(guardSource);
      const runGuard = () =>
        guard.runInNewContext({
          hotUpdater: {
            getBundleId: () => updateId,
            getManifest: () => ({ bundleId }),
          },
        });

      if (shouldCrash) {
        expect(runGuard).toThrow("hot-updater e2e crash bundle");
      } else {
        expect(runGuard).not.toThrow();
      }
    },
  );

  it.each([
    ["crash-file", true],
    ["safe-file", false],
    ["019f0000-0000-7000-8000-000000000000", false],
  ])(
    "renders file %s after its first content, then crashes it past monitoring: %s",
    async (bundleId, shouldCrash) => {
      const source = await fs.readFile(controlServerControllerPath, "utf8");
      const delay = Number(
        source
          .match(/const POST_CONTENT_CRASH_DELAY_MS = ([\d_]+);/)?.[1]
          ?.replaceAll("_", ""),
      );
      // Main monitors a launch until its first content + 10 s; the delay
      // runs from module evaluation, before that content.
      expect(delay).toBeGreaterThanOrEqual(15_000);
      const guardFactory = source.slice(
        source.indexOf("  const crashGuardSource ="),
        source.indexOf("  const deployAssetSource ="),
      );
      const guardSource = new Script(
        `${guardFactory}\ncrashGuardSource;`,
      ).runInNewContext({
        nitro: false,
        mode: "crash-after-content",
        safeBundleIds: ["safe-file"],
        BUILT_IN_MIN_BUNDLE_ID_SUFFIX: "7000-8000-000000000000",
        CRASH_GUARD_START: "/* E2E_CRASH_GUARD_START */",
        CRASH_GUARD_END: "/* E2E_CRASH_GUARD_END */",
        POST_CONTENT_CRASH_DELAY_MS: delay,
        POST_CONTENT_CRASH_LOG_PREFIX: "HotUpdaterE2EPostContentCrash:",
      });
      const timers: { callback: () => void; delayMs: number }[] = [];
      const logs: unknown[] = [];
      const passedThrough: unknown[] = [];
      const originalFetch = (input: unknown) => {
        passedThrough.push(input);
        return "network";
      };
      const opened: unknown[] = [];
      // React Native's XMLHttpRequest, which the SDK sends its Android update
      // requests with.
      class FakeXMLHttpRequest {
        open(method: string, url: string) {
          opened.push({ method, url });
        }
        send() {}
      }
      const originalOpen = FakeXMLHttpRequest.prototype.open;
      const context: Record<string, unknown> = {
        console: { log: (line: unknown) => logs.push(line) },
        fetch: originalFetch,
        hotUpdater: { getManifest: () => ({ bundleId }) },
        setTimeout: (callback: () => void, delayMs: number) => {
          timers.push({ callback, delayMs });
        },
        XMLHttpRequest: FakeXMLHttpRequest,
      };

      // The bundle renders: nothing throws while its modules evaluate.
      new Script(guardSource).runInNewContext(context);

      if (!shouldCrash) {
        expect(timers).toEqual([]);
        expect(context.fetch).toBe(originalFetch);
        expect(FakeXMLHttpRequest.prototype.open).toBe(originalOpen);
        return;
      }
      // The SDK's Android update check: the constructor it reads when it
      // sends, then `open` and `send` inside a promise.
      const sendLikeTheSdk = (url: string) =>
        new Promise<void>((resolve) => {
          const xhr =
            new (context.XMLHttpRequest as typeof FakeXMLHttpRequest)();
          xhr.open("GET", url);
          xhr.send();
          resolve();
        });
      await expect(
        sendLikeTheSdk(
          "https://updates.example.com/hot-updater/release-catalogs/app-version/android/production/1.0.0",
        ),
      ).rejects.toThrow("hot-updater e2e broken update check");
      await expect(
        sendLikeTheSdk("https://updates.example.com/hot-updater/insights"),
      ).resolves.toBeUndefined();
      expect(opened).toEqual([
        {
          method: "GET",
          url: "https://updates.example.com/hot-updater/insights",
        },
      ]);
      const fetch = context.fetch as (input: unknown) => unknown;
      // Its own update check fails; every other request goes out.
      await expect(
        fetch(
          "https://updates.example.com/hot-updater/release-catalogs/app-version/ios/production/1.0.0",
        ),
      ).rejects.toThrow("hot-updater e2e broken update check");
      await expect(
        fetch({
          url: "https://updates.example.com/hot-updater/release-catalogs/app-version/android/production/1.0.0",
        }),
      ).rejects.toThrow("hot-updater e2e broken update check");
      expect(fetch("https://updates.example.com/hot-updater/insights")).toBe(
        "network",
      );
      expect(passedThrough).toEqual([
        "https://updates.example.com/hot-updater/insights",
      ]);

      expect(timers.map(({ delayMs }) => delayMs)).toEqual([delay]);
      timers[0]!.callback();
      expect(logs).toEqual([`HotUpdaterE2EPostContentCrash:${bundleId}`]);
      expect(timers).toHaveLength(2);
      expect(() => timers[1]!.callback()).toThrow(
        "hot-updater e2e post-content crash bundle",
      );
    },
  );

  it("reaches a post-content crash fix only through the next launch's native check", async () => {
    const calls = await recordScenarioCalls(
      "post-content-crash-native-recovery",
    );
    const deploys = calls.filter(
      (call): call is Extract<RecordedScenarioCall, { kind: "control" }> =>
        call.kind === "control" && call.pathName === "/e2e/jobs/deploy-bundle",
    );
    expect(deploys.map((call) => call.body)).toEqual([
      expect.objectContaining({ mode: "reset", safeBundleIds: [] }),
      expect.objectContaining({
        mode: "crash-after-content",
        safeBundleIds: [
          "$postCrashBuiltInBundleId",
          "$postCrashStableBundleId",
        ],
      }),
      // An ordinary update, which no startup check installs on its own.
      expect.objectContaining({
        forceUpdate: false,
        marker: "post-content-fix-detox",
        mode: "reset",
      }),
    ]);
    const fixDeployIndex = calls.indexOf(deploys[2]!);
    const afterFix = calls.slice(fixDeployIndex + 1);
    // Nothing in JavaScript is asked to check or install after the fix ships.
    expect(
      afterFix.some((call) => call.kind === "tap" || call.kind === "reload"),
    ).toBe(false);
    expect(
      afterFix.map((call) =>
        call.kind === "control" ? call.pathName : call.kind,
      ),
    ).toEqual([
      "launch",
      "/e2e/jobs/wait-for-metadata",
      "/e2e/jobs/wait-for-app-exit",
      "launch",
      "/e2e/jobs/wait-for-metadata",
      "/e2e/assert-launch-report",
      "assertText",
      "assertText",
      "assertText",
      "/e2e/assert-metadata-active",
    ]);
    expect(afterFix[0]).toMatchObject({ options: { expectCrash: true } });
    expect(afterFix[1]).toMatchObject({
      body: {
        bundleId: "$postCrashFixBundleId",
        releaseId: "$postCrashFixReleaseId",
        verificationPending: true,
      },
    });
    expect(afterFix[2]).toMatchObject({
      body: { bundleId: "$postCrashBundleId" },
    });
    expect(afterFix[3]).toMatchObject({ kind: "launch" });
    expect(afterFix[3]).not.toHaveProperty("options.expectCrash");
    expect(afterFix[5]).toMatchObject({
      body: {
        fromBundleId: "$postCrashBundleId",
        status: "UPDATE_APPLIED",
        toBundleId: "$postCrashFixBundleId",
        toReleaseId: "$postCrashFixReleaseId",
      },
    });
    expect(
      afterFix
        .filter((call) => call.kind === "assertText")
        .map((call) => [call.testID, call.contains]),
    ).toEqual([
      ["runtime-bundle-id", "$postCrashFixBundleId"],
      ["runtime-release-state", "$postCrashFixReleaseId"],
      ["runtime-scenario-marker", "post-content-fix-detox"],
    ]);
  });

  it("proves the crash bundle was verified at first content and kept after its crash", async () => {
    for (const scenarioName of [
      "post-content-crash-native-recovery",
      "post-content-crash-native-rollback",
    ]) {
      const calls = await recordScenarioCalls(scenarioName);
      const firstCrashLaunch = calls.findIndex(
        (call) => call.kind === "launch" && call.options?.expectCrash === true,
      );
      expect(
        calls
          .slice(firstCrashLaunch + 1, firstCrashLaunch + 4)
          .map((call) => (call.kind === "control" ? call.body : call.kind)),
        scenarioName,
      ).toEqual([
        {
          bundleId: "$postCrashBundleId",
          releaseId: "$postCrashReleaseId",
          verificationPending: false,
        },
        { bundleId: "$postCrashBundleId" },
        { bundleId: "$postCrashBundleId" },
      ]);
      expect(
        calls
          .slice(firstCrashLaunch + 1, firstCrashLaunch + 4)
          .map((call) => (call.kind === "control" ? call.pathName : null)),
        scenarioName,
      ).toEqual([
        "/e2e/jobs/wait-for-metadata",
        "/e2e/jobs/wait-for-app-exit",
        "/e2e/assert-metadata-active",
      ]);
    }
  });

  it("rolls a disabled post-content crash back only through the next launch's native check", async () => {
    const calls = await recordScenarioCalls(
      "post-content-crash-native-rollback",
    );
    const disableIndex = calls.findIndex(
      (call) =>
        call.kind === "control" && call.pathName === "/e2e/jobs/patch-release",
    );
    expect(calls[disableIndex]).toMatchObject({
      body: { enabled: false, releaseId: "$postCrashReleaseId" },
    });
    const afterDisable = calls.slice(disableIndex + 1);
    expect(
      afterDisable.some(
        (call) =>
          call.kind === "tap" ||
          call.kind === "reload" ||
          (call.kind === "control" &&
            call.pathName === "/e2e/jobs/deploy-bundle"),
      ),
    ).toBe(false);
    expect(
      afterDisable.map((call) =>
        call.kind === "control" ? call.pathName : call.kind,
      ),
    ).toEqual([
      "launch",
      "/e2e/jobs/wait-for-metadata",
      "/e2e/jobs/wait-for-app-exit",
      "launch",
      "/e2e/jobs/wait-for-metadata",
      "/e2e/assert-launch-report",
      "assertText",
      "assertText",
      "assertText",
      "/e2e/assert-metadata-active",
    ]);
    expect(afterDisable[0]).toMatchObject({ options: { expectCrash: true } });
    // Staged for the next launch while the crash bundle still runs.
    expect(afterDisable[1]).toMatchObject({
      body: {
        bundleId: "$postCrashStableBundleId",
        releaseId: "$postCrashStableReleaseId",
        verificationPending: true,
      },
    });
    expect(afterDisable[5]).toMatchObject({
      body: {
        fromBundleId: "$postCrashBundleId",
        status: "UPDATE_APPLIED",
        toBundleId: "$postCrashStableBundleId",
        toReleaseId: "$postCrashStableReleaseId",
      },
    });
    expect(
      afterDisable
        .filter((call) => call.kind === "assertText")
        .map((call) => [call.testID, call.contains]),
    ).toEqual([
      ["runtime-bundle-id", "$postCrashStableBundleId"],
      ["runtime-release-state", "$postCrashStableReleaseId"],
      ["runtime-scenario-marker", "post-content-rollback-stable-detox"],
    ]);
  });

  it("uses the checked-in native built-in marker for bootstrap assertions", async () => {
    // Given: provider jobs reuse the native app built during shared setup.
    const patchSurfaceSource = await fs.readFile(
      exampleE2eAppPatchSurfacePath,
      "utf8",
    );
    const controllerSource = await fs.readFile(
      controlServerControllerPath,
      "utf8",
    );
    const nativeMarker = patchSurfaceSource.match(
      /export const E2E_SCENARIO_MARKER = "([^"]+)";/,
    )?.[1];

    // When: E2E seeds output.initialMarker for the scenarios.
    // Then: the seeded marker must match the actual built-in app default,
    // because E2E-first lifecycle does not reinstall a patched built-in app
    // from the fixture server.
    expect(nativeMarker).toBe("targeted-qa-detox");
    expect(controllerSource).toContain(
      `const BUILT_IN_APP_MARKER = "${nativeMarker}";`,
    );
    expect(controllerSource).toContain("initialMarker: BUILT_IN_APP_MARKER");
    expect(controllerSource).not.toContain('"builtin-ios-detox"');
    expect(controllerSource).not.toContain('"builtin-android-detox"');
  });

  it("keeps E2E runtime config wiring outside App.tsx", async () => {
    // Given: provider-specific URLs must remain runtime values so native builds
    // can be reused across profiles and shards without bloating App.tsx.
    const exampleAppSource = await fs.readFile(exampleAppPath, "utf8");
    const e2eRuntimeSource = await fs.readFile(
      exampleE2eAppRuntimePath,
      "utf8",
    );
    const runtimeConfigSource = await fs.readFile(runtimeConfigPath, "utf8");

    // When: the example app wires HotUpdater.
    // Then: App.tsx imports a runtime helper and the helper gives E2E launch
    // arguments precedence over the public build settings.
    const launchArgumentsIndex = runtimeConfigSource.indexOf(
      "NativeModules.E2ELaunchArguments",
    );
    const runtimeConfigIndex = runtimeConfigSource.indexOf(
      "HOT_UPDATER_E2E_RUNTIME_CONFIG_URL || DEFAULT_E2E_RUNTIME_CONFIG_URL",
    );

    expect(exampleAppSource).toContain("./src/e2eApp");
    expect(e2eRuntimeSource).toContain("../e2eRuntimeConfig");
    // Console Insights QA needs the Insights client plugin and finds the
    // installation by this user ID.
    expect(e2eRuntimeSource).toContain(
      'import { HotUpdater, insights, remoteConfig } from "@hot-updater/react-native";',
    );
    // The Remote Config scenario reads its values through this plugin, on the
    // instance init returns.
    expect(e2eRuntimeSource).toContain(
      "plugins: [analytics, remoteConfigPlugin],",
    );
    expect(e2eRuntimeSource).toContain(
      "export const e2eRemoteConfig = hotUpdater.remoteConfig;",
    );
    expect(e2eRuntimeSource).toContain(
      'hotUpdater.insights.setUser({ userId: "detox-e2e" });',
    );
    expect(e2eRuntimeSource).not.toContain("insights: true");
    expect(e2eRuntimeSource).not.toContain("HotUpdater.setUser");
    // HotUpdater has only init; the app calls the instance it returns.
    expect(e2eRuntimeSource).not.toMatch(/HotUpdater\.(?!init\b)/);
    expect(e2eRuntimeSource).not.toContain("username");
    expect(exampleAppSource).not.toContain("E2ELaunchArguments");
    expect(exampleAppSource).not.toContain('from "@env"');
    expect(runtimeConfigSource).toContain("NativeModules.E2ELaunchArguments");
    expect(launchArgumentsIndex).toBeGreaterThan(-1);
    expect(runtimeConfigIndex).toBe(-1);
    expect(runtimeConfigSource).toContain("detoxLaunchArgumentString");
    expect(runtimeConfigSource).not.toContain(
      "const runtimeConfigURL =\n  HOT_UPDATER_E2E_RUNTIME_CONFIG_URL || DEFAULT_E2E_RUNTIME_CONFIG_URL;",
    );
  });

  it("waits for install action results before metadata/reset control probes", async () => {
    const metadataFirstInstallStages = new Set([
      "multi-asset-replacement: install first multi-asset update",
      "multi-asset-replacement: install second multi-asset update",
      "runtime-channel-switch-reset: install runtime channel update",
      "bspatch-builtin-to-diff-ota: install built-in base update",
      "bspatch-builtin-to-diff-ota: install built-in diff update",
      "bspatch-consecutive-diff-ota: install diff bundle A",
      "bspatch-consecutive-diff-ota: install diff bundle B",
      "bspatch-consecutive-diff-ota: install diff bundle C",
      "bspatch-consecutive-diff-ota: install diff bundle D",
      "bspatch-disabled-chain-rollback: install chain bundle A",
      "bspatch-disabled-chain-rollback: install chain bundle B",
      "bspatch-disabled-chain-rollback: install chain bundle C",
      "bspatch-manifest-diff-fallback: install manifest base update",
      "bspatch-manifest-diff-fallback: install manifest fallback update",
      "targeted-cohort-switchback: install qa cohort update",
      "targeted-cohort-switchback: install numeric cohort rollback",
      "same-bundle-release-adoption: install adoption bundle",
      "stale-catalog-after-newer-generation: install stale-catalog baseline",
      "stale-catalog-after-newer-generation: install newer catalog generation",
      "slow-old-artifact-after-newer-install: install newer artifact Release",
      "republished-crashed-bundle-skipped: install republish stable",
      "republished-crashed-bundle-skipped: install republish crash",
      "crash-then-next-safe-update: install next-safe stable",
      "crash-then-next-safe-update: install next-safe crash",
      "crash-then-next-safe-update: install next safe update",
      "runtime-channel-crash-restore: install beta stable",
      "runtime-channel-crash-restore: install beta crash",
    ]);

    for (const scenarioName of defaultScenarioNames) {
      const calls = await recordScenarioCalls(scenarioName);
      const installTapIndexes = calls
        .map((call, index) => ({ call, index }))
        .filter(
          ({ call }) =>
            call.kind === "tap" && call.testID?.startsWith("action-install-"),
        );

      for (const { index } of installTapIndexes) {
        const stageLabel = `${scenarioName}: ${
          calls[index]?.stage ?? "missing install tap"
        }`;
        const nextControlIndex = calls.findIndex(
          (entry, nextIndex) =>
            nextIndex > index &&
            entry.kind === "control" &&
            (entry.pathName === "/e2e/jobs/wait-for-metadata" ||
              entry.pathName === "/e2e/assert-metadata-reset"),
        );

        if (nextControlIndex === -1) {
          expect(
            calls
              .slice(index + 1)
              .some(
                (entry) =>
                  entry.kind === "assertText" &&
                  entry.testID === "update-action-result" &&
                  entry.options?.exactText === true,
              ),
            stageLabel,
          ).toBe(true);
          continue;
        }
        expect(nextControlIndex, stageLabel).toBeGreaterThan(index);
        const exactActionResultAssertBeforeControl = calls
          .slice(index + 1, nextControlIndex)
          .some(
            (entry) =>
              entry.kind === "assertText" &&
              entry.testID === "update-action-result" &&
              entry.options?.exactText === true,
          );
        if (metadataFirstInstallStages.has(stageLabel)) {
          expect(exactActionResultAssertBeforeControl, stageLabel).toBe(false);
          continue;
        }

        expect(exactActionResultAssertBeforeControl, stageLabel).toBe(true);
      }
    }
  });

  it("drives bsdiff and manifest installs through focused action pages", async () => {
    const installStagePairsByScenario = {
      "bspatch-builtin-to-diff-ota": [
        ["install built-in base update", "wait built-in base metadata pending"],
        ["install built-in diff update", "wait built-in diff metadata pending"],
      ],
      "bspatch-consecutive-diff-ota": [
        ["install diff bundle A", "wait diff bundle A metadata pending"],
        ["install diff bundle B", "wait diff bundle B metadata pending"],
        ["install diff bundle C", "wait diff bundle C metadata pending"],
        ["install diff bundle D", "wait diff bundle D metadata pending"],
      ],
      "bspatch-disabled-chain-rollback": [
        ["install chain bundle A", "wait chain bundle A metadata pending"],
        ["install chain bundle B", "wait chain bundle B metadata pending"],
        ["install chain bundle C", "wait chain bundle C metadata pending"],
      ],
      "bspatch-manifest-diff-fallback": [
        ["install manifest base update", "wait manifest base metadata pending"],
        [
          "install manifest fallback update",
          "wait manifest fallback metadata pending",
        ],
      ],
    } as const;

    for (const [scenarioName, stagePairs] of Object.entries(
      installStagePairsByScenario,
    )) {
      const calls = await recordScenarioCalls(scenarioName);

      for (const [installStage, metadataStage] of stagePairs) {
        const installIndex = calls.findIndex(
          (call) =>
            call.kind === "tap" &&
            call.stage === installStage &&
            call.testID === "action-install-current-channel-update",
        );
        const metadataIndex = calls.findIndex(
          (call) => call.kind === "control" && call.stage === metadataStage,
        );

        expect(
          installIndex,
          `${scenarioName}: ${installStage}`,
        ).toBeGreaterThan(-1);
        expect(
          metadataIndex,
          `${scenarioName}: ${metadataStage}`,
        ).toBeGreaterThan(installIndex);
      }
    }
  });

  it("keeps metadata waits on relaunching the app", async () => {
    const scenarioDirEntries = await fs.readdir(scenarioDir);
    const scenarioSources = await Promise.all(
      scenarioDirEntries
        .filter((entry) => entry.endsWith(".ts"))
        .map(async (entry) => ({
          entry,
          source: await fs.readFile(path.join(scenarioDir, entry), "utf8"),
        })),
    );

    expect(
      scenarioSources
        .filter(({ source }) => source.includes("relaunchLimit: 0"))
        .map(({ entry }) => entry),
    ).toEqual([]);
  });

  it("keeps install actions inline instead of routing through UI-start helpers", async () => {
    const scenarioDirEntries = await fs.readdir(scenarioDir);
    const scenarioSources = await Promise.all(
      scenarioDirEntries
        .filter((entry) => entry.endsWith(".ts"))
        .map((entry) => fs.readFile(path.join(scenarioDir, entry), "utf8")),
    );

    expect(scenarioDirEntries).not.toContain("install-actions.ts");
    expect(scenarioSources.join("\n")).not.toContain(
      "installCurrentChannelUpdate",
    );
    expect(scenarioSources.join("\n")).not.toContain(
      "installRuntimeChannelUpdate",
    );
  });

  it("starts install action button work during E2E tap dispatch", async () => {
    const componentsSource = await fs.readFile(
      exampleE2eAppComponentsPath,
      "utf8",
    );
    const actionButtonScreenSource = await fs.readFile(
      exampleE2eAppActionButtonScreenPath,
      "utf8",
    );
    const installCurrentScreenSource = await fs.readFile(
      exampleE2eAppInstallCurrentScreenPath,
      "utf8",
    );
    const installRuntimeScreenSource = await fs.readFile(
      exampleE2eAppInstallRuntimeScreenPath,
      "utf8",
    );
    const buttonBody = componentsSource.slice(
      componentsSource.indexOf("export const Button"),
      componentsSource.indexOf("export const ScreenShell"),
    );

    expect(buttonBody).not.toContain("readonly deferPress?: boolean");
    expect(buttonBody).not.toContain("deferredPressCount");
    expect(buttonBody).not.toContain("setDeferredPressCount");
    expect(buttonBody).toContain("void onPress();");
    expect(buttonBody).not.toContain("requestAnimationFrame");
    expect(buttonBody).not.toContain("setTimeout");
    expect(buttonBody).not.toContain("catch(() => undefined)");
    expect(actionButtonScreenSource).not.toContain("readonly deferPress");
    expect(actionButtonScreenSource).not.toContain("deferPress=");
    expect(installCurrentScreenSource).not.toContain("deferPress");
    expect(installRuntimeScreenSource).not.toContain("deferPress");
    expect(installCurrentScreenSource).not.toContain(
      "ActionButtonWithStartCount",
    );
    expect(installRuntimeScreenSource).not.toContain(
      "ActionButtonWithStartCount",
    );
    expect(componentsSource).not.toContain("ActionButtonWithStartCount");
    expect(componentsSource).not.toContain("-start-count");
  });

  it("publishes cohort action result before refreshing runtime state", async () => {
    const runtimeSource = await fs.readFile(
      exampleE2eAppUseRuntimePath,
      "utf8",
    );
    const applyCohortBody = runtimeSource.slice(
      runtimeSource.indexOf("const applyCohortValue = async"),
      runtimeSource.indexOf("const updateCohortInput"),
    );

    expect(applyCohortBody.indexOf("setCohortActionResult")).toBeLessThan(
      applyCohortBody.indexOf("await refresh()"),
    );
    expect(applyCohortBody).toContain("setCohortInput(appliedCohort)");
    expect(applyCohortBody).not.toMatch(/\bretry\b/i);
    expect(applyCohortBody).not.toMatch(/\bsetTimeout\b/i);
  });

  it("starts result-producing actions from route focus without action-count UI", async () => {
    const componentsSource = await fs.readFile(
      exampleE2eAppComponentsPath,
      "utf8",
    );
    const focusedActionBody = componentsSource.slice(
      componentsSource.indexOf("export const FocusedActionRoute"),
      componentsSource.indexOf("export const ScreenShell"),
    );
    const resultActionScreenSources = (
      await Promise.all([
        fs.readFile(exampleE2eAppApplyCohortInputScreenPath, "utf8"),
        fs.readFile(exampleE2eAppSetCohortQaScreenPath, "utf8"),
        fs.readFile(exampleE2eAppRestoreInitialCohortScreenPath, "utf8"),
        fs.readFile(exampleE2eAppResetRuntimeChannelScreenPath, "utf8"),
        fs.readFile(exampleE2eAppInstallCurrentScreenPath, "utf8"),
        fs.readFile(exampleE2eAppInstallRuntimeScreenPath, "utf8"),
      ])
    ).join("\n");

    expect(focusedActionBody).toContain("useFocusEffect");
    expect(focusedActionBody).toContain("didRun.current = true;");
    expect(focusedActionBody).toContain("void onFocus();");
    expect(resultActionScreenSources).toContain("FocusedActionRoute");
    expect(resultActionScreenSources).not.toContain("PressInActionButton");
    expect(resultActionScreenSources).not.toContain(
      "ActionButtonWithStartCount",
    );
    expect(componentsSource).not.toContain("PressInActionButton");
    expect(componentsSource).not.toContain("ActionButtonWithStartCount");
    expect(componentsSource).not.toContain("setStartCount");
    expect(componentsSource).not.toContain("Action Start Count:");
  });

  it("invalidates cached iOS bundle-store path when local state is reset", async () => {
    const controllerSource = await fs.readFile(
      controlServerControllerPath,
      "utf8",
    );
    const clearIosBody = controllerSource.slice(
      controllerSource.indexOf("async function clearIosLocalBundleState"),
      controllerSource.indexOf("function ensureAndroidFilesDir"),
    );

    expect(clearIosBody).toContain("fixtureSession.storePath = null");
    expect(clearIosBody).toContain("ios local bundle state reset");
  });

  it("starts each iOS scenario with a new install id and empty plugin storage", async () => {
    // Given: iOS keeps the install id and client plugin storage in Application
    // Support, and the Insights plugin skips a same-day launch it already
    // reported. Android's `pm clear` resets both.
    const controllerSource = await fs.readFile(
      controlServerControllerPath,
      "utf8",
    );
    const clearIosBody = controllerSource.slice(
      controllerSource.indexOf("async function clearIosLocalBundleState"),
      controllerSource.indexOf("function ensureAndroidFilesDir"),
    );

    // Then: the local reset clears that directory except the Release Catalog
    // cache, and fails when the plugin storage survives.
    expect(clearIosBody).toContain('"Library/Application Support/HotUpdater"');
    expect(clearIosBody).toContain('entry === "ReleaseCatalogCache"');
    expect(clearIosBody).toContain('path.join(noBackupDir, "storage.json")');
  });

  it("treats rollback metadata reset as a complete active BUILTIN receipt", async () => {
    const controllerSource = await fs.readFile(
      controlServerControllerPath,
      "utf8",
    );
    const resetAssertionBody = controllerSource.slice(
      controllerSource.indexOf("function assertMetadataReset("),
      controllerSource.indexOf("function assertLaunchReport("),
    );
    const resetTimeoutBody = controllerSource.slice(
      controllerSource.indexOf(
        "function createWaitForMetadataResetTimeoutError",
      ),
      controllerSource.indexOf("function readIosWaitForMetadataDiagnostics"),
    );

    expect(resetAssertionBody).toContain("stableBundleId !== null");
    expect(resetAssertionBody).toContain('selection?.kind !== "BUILTIN"');
    expect(resetAssertionBody).not.toContain("stagingBundleId !== null");
    expect(resetAssertionBody).toContain("verificationPending === true");
    expect(resetTimeoutBody).toContain("Expected stableBundleId=null");
    expect(resetTimeoutBody).not.toContain(
      "Expected stableBundleId=null, stagingBundleId=null",
    );
  });

  it("models target-cohorts-only pending verification and stable launch sequence", async () => {
    const stages = await scenarioStages("target-cohorts-only");

    // When: the E2E scenario is inspected.
    // Then: it keeps the same pending -> result -> reload -> stable order.
    expect(stages).toEqual([
      "deploy target cohort bundle",
      "launch target cohort app",
      "enter qa cohort",
      "apply qa cohort",
      "assert qa cohort applied",
      "install target cohort update",
      "assert target cohort action result",
      "wait target cohort metadata pending",
      "reload target cohort update",
      "wait target cohort metadata stable",
      "assert target cohort launch",
    ]);
    expect(
      (
        await controlStepBody(
          "target-cohorts-only",
          "wait target cohort metadata pending",
        )
      ).verificationPending,
    ).toBe(true);
    expect(
      (
        await controlStepBody(
          "target-cohorts-only",
          "wait target cohort metadata stable",
        )
      ).verificationPending,
    ).toBe(false);
    expect(
      (
        await controlStepBody(
          "target-cohorts-only",
          "deploy target cohort bundle",
        )
      ).rollout,
    ).toBe(0);
  });

  it("models skipped-force-update-propagates as a forced reload past the forced bundle", async () => {
    const calls = await recordScenarioCalls("skipped-force-update-propagates");
    const forceUpdateOf = async (stage: string) =>
      (await controlStepBody("skipped-force-update-propagates", stage))
        .forceUpdate ?? false;

    // When: the device skips a forced bundle for a newer unforced one.
    // Then: launch reloads into the newer bundle without a manual install.
    expect(await forceUpdateOf("deploy skipped force base bundle")).toBe(false);
    expect(await forceUpdateOf("deploy skipped forced bundle")).toBe(true);
    expect(await forceUpdateOf("deploy unforced latest bundle")).toBe(false);
    const lastLaunch = calls.findLastIndex((call) => call.kind === "launch");
    expect(calls[lastLaunch]).toMatchObject({
      options: { allowDisconnect: true },
      stage: "launch app past skipped force update",
    });
    expect(
      calls
        .slice(lastLaunch)
        .some((call) => call.kind === "tap" || call.kind === "reload"),
    ).toBe(false);
    expect(
      await controlStepBody(
        "skipped-force-update-propagates",
        "wait skipped force update automatic reload",
      ),
    ).toMatchObject({
      bundleId: "$latestBundleId",
      releaseId: "$latestReleaseId",
      verificationPending: false,
    });
  });

  it("models force-update-auto-reload without a manual install or reload", async () => {
    const stages = await scenarioStages("force-update-auto-reload");
    const calls = await recordScenarioCalls("force-update-auto-reload");

    // When: the E2E scenario is inspected.
    // Then: launch owns the configured automatic install and reload.
    expect(stages).toEqual([
      "deploy force update bundle",
      "launch force update app",
      "prove force update native reload",
      "wait force update automatic reload",
      "assert force update Bundle",
      "assert force update Release",
      "assert force update marker",
      "assert force update launch",
    ]);
    expect(
      (
        await controlStepBody(
          "force-update-auto-reload",
          "wait force update automatic reload",
        )
      ).verificationPending,
    ).toBe(false);
    expect(
      calls.find(
        (call) =>
          call.kind === "launch" && call.stage === "launch force update app",
      ),
    ).toMatchObject({ options: { allowDisconnect: true } });
    expect(
      await controlStepDefinition(
        "force-update-auto-reload",
        "prove force update native reload",
      ),
    ).toMatchObject({
      body: {
        bundleId: "$forceBundleId",
        releaseId: "$forceReleaseId",
      },
      pathName: "/e2e/jobs/wait-for-android-restart",
    });
    expect(calls.some((call) => call.kind === "reload")).toBe(false);
  });

  it("models built-in-to-diff OTA install and metadata verification sequence", async () => {
    const stages = await scenarioStages("bspatch-builtin-to-diff-ota");

    // When: the E2E scenario is inspected.
    // Then: both manifest phases include restart, pending, reload, and stable checks.
    expect(stages).toEqual([
      "deploy built-in base bundle",
      "make optional archive unavailable for built-in reuse evidence",
      "launch built-in base app",
      "install built-in base update",
      "wait built-in base metadata pending",
      "assert first ota uses built-in manifest",
      "restore optional archive availability",
      "reload built-in base update",
      "wait built-in base metadata stable",
      "assert built-in base bundle id",
      "assert built-in base marker",
      "assert built-in base stable launch",
      "deploy diff bundle",
      "assert built-in diff bases",
      "launch built-in diff app",
      "install built-in diff update",
      "wait built-in diff metadata pending",
      "reload built-in diff update",
      "wait built-in diff metadata stable",
      "assert built-in diff patch",
      "assert built-in diff bundle id",
      "assert built-in diff marker",
      "assert built-in diff stable launch",
    ]);
  });

  it("installs many small assets from the archive after reusing a large one", async () => {
    const scenarioName = "asset-heavy-ota-uses-archive";
    const calls = await recordScenarioCalls(scenarioName);
    const deployCalls = calls.filter(
      (call) =>
        call.kind === "control" && call.pathName === "/e2e/jobs/deploy-bundle",
    );

    expect(deployCalls).toHaveLength(2);
    for (const label of ["first", "next"]) {
      expect(
        await controlStepBody(
          scenarioName,
          `deploy asset-heavy ${label} bundle`,
        ),
      ).toMatchObject({ bundleProfile: "assetHeavy", mode: "reset" });
    }
    expect(
      await controlStepDefinition(
        scenarioName,
        "assert asset-heavy next installs from the archive",
      ),
    ).toMatchObject({
      body: {
        archiveRequests: 1,
        currentBundleId: "$assetHeavyFirstBundleId",
        fileRequests: 0,
        filesRequests: 0,
        patchRequests: 0,
        targetBundleId: "$assetHeavyNextBundleId",
        verifyAllAssetHashes: true,
      },
      pathName: "/e2e/assert-bundle-artifact-transfers",
    });
  });

  it("proves small-patch selection and bounded corrupt-archive fallback", async () => {
    const scenarioName = "size-aware-artifact-selection";
    const calls = await recordScenarioCalls(scenarioName);
    const deployCalls = calls.filter(
      (call) =>
        call.kind === "control" && call.pathName === "/e2e/jobs/deploy-bundle",
    );

    expect(deployCalls).toHaveLength(4);
    expect(
      await controlStepBody(
        scenarioName,
        "deploy size-aware small diff bundle",
      ),
    ).toMatchObject({
      diffBaseBundleId: "$sizeAwareBaseBundleId",
      patchMaxBaseBundles: 1,
    });
    expect(
      await controlStepBody(
        scenarioName,
        "deploy size-aware large success bundle",
      ),
    ).toMatchObject({
      bundleProfile: "sizeAwareLargeDiff",
      diffBaseBundleId: "$sizeAwareSmallBundleId",
      patchMaxBaseBundles: 1,
    });
    expect(
      await controlStepBody(
        scenarioName,
        "deploy size-aware large fallback bundle",
      ),
    ).toMatchObject({
      bundleProfile: "sizeAwareLargeDiff",
      diffBaseBundleId: "$sizeAwareLargeSuccessBundleId",
      patchMaxBaseBundles: 1,
    });
    expect(
      await controlStepDefinition(
        scenarioName,
        "assert size-aware small manifest selection",
      ),
    ).toMatchObject({
      body: {
        currentBundleId: "$sizeAwareBaseBundleId",
        selection: "manifest-v2",
        targetBundleId: "$sizeAwareSmallBundleId",
      },
      pathName: "/e2e/assert-bundle-artifact-selection",
    });
    expect(
      await controlStepDefinition(
        scenarioName,
        "assert size-aware small patch transfer",
      ),
    ).toMatchObject({
      body: {
        archiveRequests: 0,
        fileRequests: 0,
        maxRequestsPerAsset: 1,
        minNetworkAssets: 1,
        patchRequests: 1,
        verifyAllAssetHashes: true,
      },
      pathName: "/e2e/assert-bundle-artifact-transfers",
    });
    expect(
      await controlStepBody(
        scenarioName,
        "reset size-aware large fallback artifact evidence",
      ),
    ).toMatchObject({
      archiveFailureMode: "corrupt",
      archiveFailures: 1,
      reset: true,
    });
    expect(
      await controlStepDefinition(
        scenarioName,
        "assert successful archive avoids per-file transfers",
      ),
    ).toMatchObject({
      body: {
        archiveRequests: 1,
        fileRequests: 0,
        maxRequestsPerAsset: 1,
        patchRequests: 0,
        verifyAllAssetHashes: true,
      },
      pathName: "/e2e/assert-bundle-artifact-transfers",
    });
    expect(
      await controlStepDefinition(
        scenarioName,
        "assert corrupt archive falls back once per file",
      ),
    ).toMatchObject({
      body: {
        archiveRequests: 1,
        fileRequests: 1,
        maxRequestsPerAsset: 1,
        minNetworkAssets: 2,
        patchRequests: 1,
        verifyAllAssetHashes: true,
      },
      pathName: "/e2e/assert-bundle-artifact-transfers",
    });
    expect(
      await controlStepDefinition(
        scenarioName,
        "assert size-aware large success manifest selection",
      ),
    ).toMatchObject({
      body: {
        currentBundleId: "$sizeAwareSmallBundleId",
        selection: "manifest-v2",
        targetBundleId: "$sizeAwareLargeSuccessBundleId",
      },
      pathName: "/e2e/assert-bundle-artifact-selection",
    });
    expect(
      await controlStepDefinition(
        scenarioName,
        "assert size-aware large fallback manifest selection",
      ),
    ).toMatchObject({
      body: {
        currentBundleId: "$sizeAwareLargeSuccessBundleId",
        selection: "manifest-v2",
        targetBundleId: "$sizeAwareLargeFallbackBundleId",
      },
      pathName: "/e2e/assert-bundle-artifact-selection",
    });

    for (const phase of ["small", "large success", "large fallback"] as const) {
      const releaseAssertionIndex = calls.findIndex(
        (call) =>
          call.kind === "assertText" &&
          call.stage === `assert size-aware ${phase} Release installed` &&
          call.testID === "update-action-result" &&
          call.options?.exactText === true,
      );
      const byteAssertionIndex = calls.findIndex(
        (call) =>
          call.kind === "control" &&
          call.stage === `assert size-aware ${phase} manifest selection`,
      );
      const proxyResetIndex = calls.findIndex(
        (call) =>
          call.kind === "control" &&
          call.stage === `reset size-aware ${phase} artifact evidence` &&
          call.pathName === "/e2e/proxy-control",
      );

      expect(proxyResetIndex, phase).toBeGreaterThan(-1);
      expect(releaseAssertionIndex, phase).toBeGreaterThan(proxyResetIndex);
      expect(byteAssertionIndex, phase).toBeGreaterThan(releaseAssertionIndex);
    }
  });

  it("keeps bsdiff install phases asserting metadata first", async () => {
    expect(
      await updateActionResultAssertStages("bspatch-builtin-to-diff-ota"),
    ).toEqual([]);
    expect(
      await updateActionResultAssertStages("bspatch-consecutive-diff-ota"),
    ).toEqual([]);
    expect(
      await updateActionResultAssertStages("bspatch-disabled-chain-rollback"),
    ).toEqual([
      "assert chain bundle B rollback action result",
      "assert chain bundle A rollback action result",
      "assert chain built-in rollback action result",
    ]);
  });

  it("keeps multi-asset replacement asserting metadata first", async () => {
    expect(
      await updateActionResultAssertStages("multi-asset-replacement"),
    ).toEqual([]);
  });

  it("keeps manifest fallback asserting metadata first", async () => {
    expect(
      await updateActionResultAssertStages("bspatch-manifest-diff-fallback"),
    ).toEqual([]);
  });

  it("keeps built-in-to-diff on the E2E default bundle profile", async () => {
    const deployBody = await controlStepBody(
      "bspatch-builtin-to-diff-ota",
      "deploy built-in base bundle",
    );
    expect(deployBody.bundleProfile).toBeUndefined();
  });

  it("models multi-asset replacement through stable first and second installs", async () => {
    const stages = await scenarioStages("multi-asset-replacement");

    // When: the E2E scenario is inspected.
    // Then: both bundles become stable before asset replacement assertions run.
    expect(stages).toEqual([
      "deploy first multi-asset bundle",
      "launch first multi-asset app",
      "install first multi-asset update",
      "wait first multi-asset metadata pending",
      "reload first multi-asset update",
      "wait first multi-asset metadata stable",
      "assert first multi-assets stored",
      "deploy second multi-asset bundle",
      "launch second multi-asset app",
      "install second multi-asset update",
      "wait second multi-asset metadata pending",
      "reload second multi-asset update",
      "wait second multi-asset metadata stable",
      "assert multi-assets replaced",
      "assert multi-asset manifest reuse",
    ]);
    const firstDeploy = await controlStepBody(
      "multi-asset-replacement",
      "deploy first multi-asset bundle",
    );
    const secondDeploy = await controlStepBody(
      "multi-asset-replacement",
      "deploy second multi-asset bundle",
    );
    expect(
      (
        await controlStepBody(
          "multi-asset-replacement",
          "assert first multi-assets stored",
        )
      ).assetPaths,
    ).toContain(PAX_LONG_ASSET_MANIFEST_PATH);
    expect(
      await controlStepBody(
        "multi-asset-replacement",
        "assert multi-asset manifest reuse",
      ),
    ).toEqual({
      allowBsdiff: true,
      bundleId: "$secondBundleId",
      previousBundleId: "$firstBundleId",
    });
    expect(
      (
        await controlStepBody(
          "multi-asset-replacement",
          "wait first multi-asset metadata pending",
        )
      ).verificationPending,
    ).toBe(true);
    expect(
      (
        await controlStepBody(
          "multi-asset-replacement",
          "wait first multi-asset metadata stable",
        )
      ).verificationPending,
    ).toBe(false);
    expect(
      (
        await controlStepBody(
          "multi-asset-replacement",
          "wait second multi-asset metadata pending",
        )
      ).verificationPending,
    ).toBe(true);
    expect(
      (
        await controlStepBody(
          "multi-asset-replacement",
          "wait second multi-asset metadata stable",
        )
      ).verificationPending,
    ).toBe(false);
  });

  it("hashes Android bundle assets through a binary-safe run-as copy path", async () => {
    const controllerSource = await fs.readFile(
      controlServerControllerPath,
      "utf8",
    );
    const readerBody = controllerSource.slice(
      controllerSource.indexOf("function androidRunAsReadablePath"),
      controllerSource.indexOf("function readAndroidFileBuffer"),
    );
    const hashBody = controllerSource.slice(
      controllerSource.indexOf("function readAndroidBundleAssetFileHash"),
      controllerSource.indexOf("function readBundleAssetFileHash"),
    );

    expect(readerBody).toContain("`/data/data/${fixtureSession.appId}/files/`");
    expect(readerBody).toContain(
      "`/data/user/0/${fixtureSession.appId}/files/`",
    );
    expect(readerBody).toContain("return `files/${remotePath.slice");
    expect(hashBody).toContain("readAndroidFileBuffer");
    expect(hashBody).toContain(".update(fileBuffer)");
    expect(hashBody).not.toContain('"sha256sum"');
  });

  it("preserves the complete Android device-store write as one shell command", async () => {
    const controllerSource = await fs.readFile(
      controlServerControllerPath,
      "utf8",
    );
    const writerBody = controllerSource.slice(
      controllerSource.indexOf("function writeDeviceStoreJson"),
      controllerSource.indexOf("function seedDeviceCrashHistory"),
    );

    expect(writerBody).toContain('"sh",');
    expect(writerBody).toContain('"-c",');
    expect(writerBody).toContain("shellSingleQuote(");
    expect(writerBody).toContain(
      "`mkdir -p files/bundle-store && cat > files/bundle-store/${fileName}`",
    );
  });

  it("rewrites the E2E scenario marker with a resilient declaration matcher", async () => {
    const controllerSource = await fs.readFile(
      controlServerControllerPath,
      "utf8",
    );

    expect(controllerSource).toContain("const MARKER_PATTERN =");
    expect(controllerSource).toContain(
      "/export\\s+const\\s+E2E_SCENARIO_MARKER",
    );
    expect(controllerSource).toContain("(?::\\s*string)?");
    expect(controllerSource).toContain("[\"']");
    expect(controllerSource).toContain("sourceSnippet");
  });

  it("waits for consecutive bsdiff installs to become stable before asserting patch evidence", async () => {
    // Given: Android and iOS use different primary bundle asset names.
    const stages = await scenarioStages("bspatch-consecutive-diff-ota");
    const body = await controlStepBody(
      "bspatch-consecutive-diff-ota",
      "assert diff bundle C patch",
    );

    // When: the bsdiff assertion is inspected.
    // Then: C and D are both installed as bsdiff updates against stable bases.
    expect(stages).toEqual([
      "deploy diff bundle A",
      "make optional archive unavailable for built-in reuse evidence",
      "launch diff bundle A app",
      "install diff bundle A",
      "wait diff bundle A metadata pending",
      "assert diff bundle A uses built-in manifest",
      "restore optional archive availability",
      "reload diff bundle A",
      "wait diff bundle A metadata stable",
      "assert diff bundle A launch",
      "deploy diff bundle B",
      "launch diff bundle B app",
      "install diff bundle B",
      "wait diff bundle B metadata pending",
      "reload diff bundle B",
      "wait diff bundle B metadata stable",
      "assert diff bundle B launch",
      "deploy diff bundle C",
      "assert diff bundle C bases",
      "launch diff bundle C app",
      "install diff bundle C",
      "wait diff bundle C metadata pending",
      "reload diff bundle C",
      "wait diff bundle C metadata stable",
      "assert diff bundle C patch",
      "assert diff bundle C launch",
      "deploy diff bundle D",
      "assert diff bundle D bases",
      "launch diff bundle D app",
      "install diff bundle D",
      "wait diff bundle D metadata pending",
      "reload diff bundle D",
      "wait diff bundle D metadata stable",
      "assert diff bundle D patch",
      "assert diff bundle D launch",
    ]);
    expect(body.assetPath).toBe("$diffPatchAssetPath");
  });

  it("resolves auto patch metadata from the provider-visible bundle record", async () => {
    // Given: the configured provider can be a standalone repository, and CLI
    // bundle show now returns Release policy instead of file metadata.
    const controllerSource = await fs.readFile(
      controlServerControllerPath,
      "utf8",
    );
    const resolverSource = controllerSource.slice(
      controllerSource.indexOf("async function resolveAutoPatchBundleDiff"),
      controllerSource.indexOf("async function deleteProviderBundle"),
    );

    // When: the auto-patch metadata resolver waits for patch fields.
    // Then: it must hydrate the file through the configured provider, including
    // patch rows, rather than interpreting a Release row as file metadata.
    expect(resolverSource).toContain(
      "const bundle = await fetchProviderBundleById(bundleId);",
    );
    expect(resolverSource).not.toContain(
      "fetchProviderBundleByIdFromDatabase(bundleId)",
    );
  });

  it("models manifest diff fallback through an installed previous bundle", async () => {
    const stages = await scenarioStages("bspatch-manifest-diff-fallback");

    // When: the E2E scenario is inspected.
    // Then: previous OTA state exists in the bundle store before fallback.
    expect(stages).toEqual([
      "deploy manifest base bundle",
      "launch manifest base app",
      "install manifest base update",
      "wait manifest base metadata pending",
      "reload manifest base update",
      "wait manifest base metadata stable",
      "deploy manifest intermediate bundle",
      "deploy manifest fallback bundle",
      "assert manifest fallback patch bases",
      "launch manifest fallback app",
      "install manifest fallback update",
      "wait manifest fallback metadata pending",
      "reload manifest fallback update",
      "wait manifest fallback metadata stable",
      "assert manifest diff fallback",
    ]);
  });

  it("accepts Android manifest fallback evidence when adb cannot hash an existing bundle file", async () => {
    // Given: Android can report ENOBUFS while reading a private bundle file even
    // though the bundle file exists and the manifest contains the expected hash.
    const controllerSource = await fs.readFile(
      controlServerControllerPath,
      "utf8",
    );
    const manifestStateBody = controllerSource.slice(
      controllerSource.indexOf("async function readManifestDiffState"),
      controllerSource.indexOf("async function assertBundleAssetsStored"),
    );

    // When: manifest fallback evidence is evaluated.
    // Then: recoverable adb read failures use manifest plus bundle existence.
    expect(controllerSource).toContain(
      "function hasManifestBackedBundleEvidence",
    );
    expect(controllerSource).toContain("isRecoverableAndroidAssetReadError");
    expect(manifestStateBody).toContain("hasManifestBackedBundleEvidence({");
    expect(manifestStateBody).toContain(
      "metadataState.stableBundleId === null",
    );
    expect(manifestStateBody).toContain(
      "metadataState.stagingSelection?.bundleId === args.bundleId",
    );
    expect(controllerSource).toContain("assetFile.readError");
    expect(controllerSource).toContain("bundleFile.exists");
    expect(controllerSource).toContain("expectedHash !== null");
  });

  it("models release recovery without relaunching over recovered state", async () => {
    const stages = await scenarioStages("release-ota-recovery");
    const calls = await recordScenarioCalls("release-ota-recovery");

    expect(stages).toEqual([
      "capture built-in bundle id",
      "deploy stable bundle",
      "launch stable update app",
      "install stable update",
      "assert stable update installed",
      "wait stable metadata pending",
      "reload stable bundle",
      "wait stable metadata active",
      "assert stable launch",
      "deploy crash bundle",
      "launch crash update app",
      "install crash update",
      "assert crash update installed",
      "wait crash metadata pending",
      "launch crash bundle",
      "wait crash recovery",
      "assert recovery launch report",
      "assert recovered bundle id",
      "assert recovered Release id",
      "assert recovered marker",
      "assert recovered metadata active",
      "assert crash history",
      "guard post-crash reselection artifact",
      "refresh same-generation crash context",
      "assert same-generation safe reselection",
      "assert crash-context reselection skipped artifact",
    ]);
    expect(
      calls.find(
        (call) =>
          call.kind === "assertText" &&
          call.stage === "assert stable update installed",
      ),
    ).toMatchObject({
      contains: "current-channel -> installed ID $stableReleaseId",
      options: { exactText: true },
      testID: "update-action-result",
    });
    expect(
      calls.find(
        (call) =>
          call.kind === "assertText" &&
          call.stage === "assert crash update installed",
      ),
    ).toMatchObject({
      contains: "current-channel -> installed ID $crashReleaseId",
      options: { exactText: true },
      testID: "update-action-result",
    });
    expect(
      calls.find(
        (call) =>
          call.kind === "assertText" &&
          call.stage === "assert same-generation safe reselection",
      ),
    ).toMatchObject({
      contains: "current-channel -> adopted ID $stableReleaseId",
      options: { exactText: true },
      testID: "update-action-result",
    });

    const controllerSource = await fs.readFile(
      controlServerControllerPath,
      "utf8",
    );
    const activeAssertionBody = controllerSource.slice(
      controllerSource.indexOf("function assertMetadataState("),
      controllerSource.indexOf("function assertMetadataReset("),
    );
    expect(activeAssertionBody).toContain(
      "highWater.generation < selection.generation",
    );
    expect(activeAssertionBody).toContain(
      "highWater.generation === selection.generation",
    );
    expect(activeAssertionBody).not.toContain(
      "highWater.generation !== selection.generation",
    );
  });

  it("refreshes the stable receipt when a crashed Bundle is republished", async () => {
    const calls = await recordScenarioCalls(
      "republished-crashed-bundle-skipped",
    );

    expect(
      calls.find(
        (call) =>
          call.kind === "assertText" &&
          call.stage === "assert republished crash skipped",
      ),
    ).toMatchObject({
      contains: "current-channel -> adopted ID $republishStableReleaseId",
      options: { exactText: true },
      testID: "update-action-result",
    });
    expect(
      calls.find(
        (call) =>
          call.kind === "control" &&
          call.stage === "assert republished artifact skipped",
      ),
    ).toMatchObject({ body: { artifactFailuresRemaining: 1 } });
  });

  it("waits for cohort rollout metadata to become stable before active assertion", async () => {
    const stages = await scenarioStages("target-cohorts-rollout-interaction");

    expect(stages).toEqual([
      "capture built-in bundle id",
      "deploy cohort rollout bundle",
      "expand cohort rollout bundle",
      "compute cohort rollout sample",
      "launch cohort rollout app",
      "enter excluded cohort",
      "apply excluded cohort",
      "assert excluded cohort applied",
      "install excluded cohort update",
      "assert excluded cohort no update",
      "reload excluded cohort state",
      "assert excluded cohort built-in bundle",
      "enter included cohort",
      "apply included cohort",
      "assert included cohort applied",
      "install included cohort update",
      "assert included cohort action result",
      "wait included cohort metadata pending",
      "reload included cohort update",
      "wait included cohort metadata stable",
      "assert included cohort bundle",
      "restore excluded cohort",
      "apply restored excluded cohort",
      "assert restored excluded cohort applied",
      "install restored excluded cohort update",
      "assert restored excluded cohort rollback action result",
      "assert restored excluded metadata reset",
      "reload restored excluded cohort state",
      "assert restored excluded built-in bundle",
      "apply qa cohort",
      "assert qa cohort applied",
      "install qa cohort update",
      "assert qa cohort action result",
      "wait qa cohort metadata pending",
      "reload qa cohort update",
      "wait qa cohort metadata stable",
      "assert qa cohort bundle",
      "assert qa cohort active",
    ]);
    expect(
      (await recordScenarioCalls("target-cohorts-rollout-interaction")).find(
        (call) =>
          call.kind === "assertText" &&
          call.stage === "assert excluded cohort no update",
      ),
    ).toMatchObject({
      contains: "current-channel -> no-update",
      options: { exactText: true },
      testID: "update-action-result",
    });
    expect(
      (
        await controlStepBody(
          "target-cohorts-rollout-interaction",
          "wait included cohort metadata pending",
        )
      ).verificationPending,
    ).toBe(true);
    expect(
      (
        await controlStepBody(
          "target-cohorts-rollout-interaction",
          "wait included cohort metadata stable",
        )
      ).verificationPending,
    ).toBe(false);
    expect(
      (await recordScenarioCalls("target-cohorts-rollout-interaction")).find(
        (call) =>
          call.kind === "assertText" &&
          call.stage ===
            "assert restored excluded cohort rollback action result",
      ),
    ).toMatchObject({
      contains: "current-channel -> selected BUILTIN",
      options: { exactText: true },
      testID: "update-action-result",
    });
  });

  it("accepts a native built-in identity while a first OTA is pending", async () => {
    const controllerSource = await fs.readFile(
      controlServerControllerPath,
      "utf8",
    );
    const manifestAssertionBody = controllerSource.slice(
      controllerSource.indexOf(
        "async function assertFirstOtaUsesBuiltInManifest",
      ),
      controllerSource.indexOf("async function assertCrashHistory"),
    );

    expect(manifestAssertionBody).toContain(
      "state.metadataState.stagingSelection?.bundleId === args.bundleId",
    );
    expect(manifestAssertionBody).toContain(
      "hasManifestBackedBundleEvidence(state)",
    );
    expect(manifestAssertionBody).not.toContain(
      "state.metadataState.stableBundleId === null",
    );
  });

  it("models runtime channel switching as an OTA state transition", async () => {
    const stages = await scenarioStages("runtime-channel-switch-reset");

    expect(stages).toEqual([
      "capture built-in bundle id",
      "launch built-in runtime channel app",
      "assert runtime channel built-in marker",
      "assert runtime channel initial current",
      "assert runtime channel initial default",
      "assert runtime channel initially not switched",
      "deploy runtime channel bundle",
      "launch runtime channel app",
      "install runtime channel update",
      "wait runtime channel metadata pending",
      "assert runtime channel result",
      "reload runtime channel update",
      "assert runtime channel bundle",
      "assert runtime channel marker",
      "assert runtime channel launch status",
      "assert runtime channel switched current",
      "assert runtime channel switched default",
      "assert runtime channel switched",
      "reset runtime channel",
      "assert runtime channel reset",
      "read running OTA asset after channel reset",
      "reload default channel",
      "assert reset built-in bundle",
      "assert reset built-in marker",
      "assert reset launch status",
      "assert reset current channel",
      "assert reset default channel",
      "assert reset channel not switched",
      "assert reset crash history empty",
    ]);
    expect(
      (
        await controlStepBody(
          "runtime-channel-switch-reset",
          "wait runtime channel metadata pending",
        )
      ).verificationPending,
    ).toBe(true);
    expect(
      (await recordScenarioCalls("runtime-channel-switch-reset")).some(
        (call) => call.kind === "typeText",
      ),
    ).toBe(false);
    expect(
      (await recordScenarioCalls("runtime-channel-switch-reset")).filter(
        (call) =>
          call.kind === "reload" &&
          ["reload runtime channel update", "reload default channel"].includes(
            call.stage,
          ),
      ),
    ).toHaveLength(2);
    expect(
      (await recordScenarioCalls("runtime-channel-switch-reset")).some(
        (call) => call.kind === "tap" && call.testID === "action-reload-app",
      ),
    ).toBe(false);
  });

  it("models numeric cohort rollout through an included rollout sample", async () => {
    const stages = await scenarioStages("numeric-cohort-rollout");

    expect(stages).toEqual([
      "capture built-in bundle id",
      "deploy numeric cohort bundle",
      "compute rollout sample",
      "launch numeric cohort app",
      "enter included cohort",
      "apply included cohort",
      "assert included cohort applied",
      "install rollout update",
      "assert rollout action result",
      "wait rollout metadata pending",
      "reload rollout update",
      "wait rollout metadata stable",
      "assert rollout launch",
      "enter excluded cohort",
      "apply excluded cohort",
      "assert excluded cohort applied",
      "install excluded cohort update",
      "assert excluded cohort rollback action result",
      "assert excluded metadata reset",
      "reload excluded cohort state",
      "assert excluded cohort built-in bundle",
    ]);
    expect(
      (
        await controlStepDefinition(
          "numeric-cohort-rollout",
          "compute rollout sample",
        )
      ).options?.saveResultFieldsAs,
    ).toEqual({
      excludedCohort: "excludedCohort",
      includedCohort: "includedCohort",
    });
    expect(
      (
        await controlStepBody(
          "numeric-cohort-rollout",
          "deploy numeric cohort bundle",
        )
      ).rollout,
    ).toBe(10);
    expect(
      (
        await controlStepBody(
          "numeric-cohort-rollout",
          "deploy numeric cohort bundle",
        )
      ).safeBundleIds,
    ).toEqual(["$builtInBundleId"]);
    expect(
      (
        await controlStepBody(
          "numeric-cohort-rollout",
          "wait rollout metadata pending",
        )
      ).verificationPending,
    ).toBe(true);
    expect(
      (
        await controlStepBody(
          "numeric-cohort-rollout",
          "wait rollout metadata stable",
        )
      ).verificationPending,
    ).toBe(false);
    expect(
      Object.hasOwn(
        (await recordScenarioCalls("numeric-cohort-rollout")).find(
          (call) =>
            call.kind === "tap" &&
            call.stage === "install excluded cohort update",
        ) ?? {},
        "expectedResultContains",
      ),
    ).toBe(false);
    expect(
      (await recordScenarioCalls("numeric-cohort-rollout")).find(
        (call) =>
          call.kind === "assertText" &&
          call.stage === "assert excluded cohort rollback action result",
      ),
    ).toMatchObject({
      contains: "current-channel -> selected BUILTIN",
      options: { exactText: true },
      testID: "update-action-result",
    });
  });

  it("models targeted cohort switchback as bundle state, not restore text", async () => {
    const stages = await scenarioStages("targeted-cohort-switchback");

    // When: the E2E scenario is inspected.
    // Then: the switchback asserts reloaded bundle state instead of restore UI text.
    expect(stages).toEqual([
      "deploy numeric cohort bundle",
      "compute numeric rollout sample",
      "deploy intermediate cohort bundle",
      "deploy qa cohort bundle",
      "launch targeted cohort app",
      "enter numeric cohort",
      "apply numeric cohort",
      "assert numeric cohort applied",
      "install numeric cohort update",
      "assert numeric cohort action result",
      "wait numeric cohort metadata pending",
      "reload numeric cohort update",
      "wait numeric cohort metadata stable",
      "assert numeric cohort launch",
      "enter intermediate cohort",
      "apply intermediate cohort",
      "assert intermediate cohort applied",
      "install intermediate update",
      "assert intermediate install succeeded",
      "set qa cohort",
      "assert qa cohort applied",
      "assert qa cohort current",
      "install qa cohort update",
      "wait qa cohort metadata pending",
      "reload qa cohort update",
      "wait qa cohort metadata stable",
      "assert qa cohort launch",
      "disable intermediate release",
      "restore numeric cohort",
      "apply restored numeric cohort",
      "assert numeric cohort restored",
      "install numeric cohort rollback",
      "wait numeric cohort rollback pending",
      "reload numeric cohort rollback",
      "wait numeric cohort rollback stable",
      "assert numeric cohort rollback launch",
    ]);
    expect(
      await controlStepDefinition(
        "targeted-cohort-switchback",
        "disable intermediate release",
      ),
    ).toMatchObject({
      pathName: "/e2e/jobs/patch-release",
      body: { releaseId: "$intermediateReleaseId", enabled: false },
    });
    expect(
      await updateActionResultAssertStages("targeted-cohort-switchback"),
    ).toEqual([
      "assert numeric cohort action result",
      "assert intermediate install succeeded",
    ]);
    expect(
      (await recordScenarioCalls("targeted-cohort-switchback")).find(
        (call) => call.stage === "assert qa cohort current",
      ),
    ).toMatchObject({
      contains: "qa",
      kind: "assertText",
      testID: "runtime-current-cohort",
    });
  });

  it("models disabled rollback scenarios through active OTA metadata before disabling", async () => {
    // Given: rollback scenarios must first stabilize the OTA that will be disabled.
    const builtinStages = await scenarioStages(
      "disabled-bundle-rollback-to-builtin",
    );
    const previousStages = await scenarioStages(
      "disabled-bundle-rollback-to-previous-ota",
    );

    // When: both E2E rollback scenarios are inspected.
    // Then: each disables only after pending, reload, stable, and active checks.
    expect(builtinStages).toEqual([
      "capture built-in bundle",
      "launch built-in rollback app",
      "assert rollback built-in marker",
      "deploy current bundle",
      "launch current bundle app",
      "install current bundle",
      "assert current bundle action result",
      "wait current bundle metadata pending",
      "reload current bundle",
      "wait current bundle metadata stable",
      "assert current bundle marker",
      "assert current bundle launch status",
      "assert current bundle active",
      "disable current bundle",
      "install rollback to built-in",
      "assert rollback to built-in action result",
      "assert rollback metadata reset",
      "read running OTA asset after built-in selection",
      "reload rollback to built-in app",
      "assert rollback built-in bundle",
      "assert rollback built-in marker",
      "assert rollback launch status",
      "assert rollback crash history empty",
      "capture rollback built-in state",
      "assert rollback metadata reset again",
    ]);
    const rollbackMetadataStep = await controlStepDefinition(
      "disabled-bundle-rollback-to-builtin",
      "assert rollback metadata reset",
    );
    expect(rollbackMetadataStep.pathName).toBe("/e2e/assert-metadata-reset");
    expect(rollbackMetadataStep.body).toBeUndefined();
    expect(
      (await recordScenarioCalls("disabled-bundle-rollback-to-builtin")).find(
        (call) =>
          call.kind === "assertText" &&
          call.stage === "assert rollback to built-in action result",
      ),
    ).toMatchObject({
      contains: "current-channel -> selected BUILTIN",
      options: { exactText: true },
      testID: "update-action-result",
    });
    expect(previousStages).toEqual([
      "capture built-in bundle",
      "launch built-in previous rollback app",
      "assert previous rollback built-in marker",
      "deploy previous bundle",
      "launch previous bundle app",
      "install previous bundle",
      "assert previous bundle action result",
      "wait previous bundle metadata pending",
      "reload previous bundle",
      "wait previous bundle metadata stable",
      "assert previous bundle marker",
      "assert previous bundle launch status",
      "assert previous bundle active",
      "deploy next bundle",
      "launch next bundle app",
      "install next bundle",
      "assert next bundle action result",
      "wait next bundle metadata pending",
      "reload next bundle",
      "wait next bundle metadata stable",
      "assert next bundle marker",
      "assert next bundle launch status",
      "assert next bundle active",
      "disable next bundle",
      "install rollback to previous ota",
      "assert previous ota rollback action result",
      "wait previous rollback metadata pending",
      "reload rollback to previous app",
      "wait previous rollback metadata stable",
      "assert previous ota rollback marker",
      "assert previous ota rollback launch status",
      "assert previous ota rollback crash history empty",
      "capture previous ota rollback state",
      "assert previous ota active",
    ]);
  });

  it("does not treat a rollback stable base as the active metadata bundle", async () => {
    const controllerSource = await fs.readFile(
      controlServerControllerPath,
      "utf8",
    );
    const activePredicateBody = controllerSource.slice(
      controllerSource.indexOf("function isMetadataActiveBundle"),
      controllerSource.indexOf("function isExpectedMetadataStateReached"),
    );
    const expectedStateBody = controllerSource.slice(
      controllerSource.indexOf("function isExpectedMetadataStateReached"),
      controllerSource.indexOf("function isExpectedCrashRecoveryReached"),
    );

    expect(activePredicateBody).toContain(
      "metadataState.stagingBundleId === bundleId ||",
    );
    expect(activePredicateBody).toContain(
      "metadataState.stableBundleId === bundleId",
    );
    expect(expectedStateBody).toContain(
      "metadataState.stagingBundleId !== bundleId",
    );
    expect(expectedStateBody).not.toContain(
      "isMetadataActiveBundle(metadataState, bundleId)",
    );
  });

  it("models disabled bsdiff chain rollback through C to B to A to built-in", async () => {
    const stages = await scenarioStages("bspatch-disabled-chain-rollback");

    expect(stages).toEqual([
      "capture built-in bundle id",
      "launch built-in chain app",
      "assert chain built-in marker",
      "reset chain local app state",
      "deploy chain bundle A",
      "make optional archive unavailable for built-in reuse evidence",
      "launch chain bundle A app",
      "install chain bundle A",
      "wait chain bundle A metadata pending",
      "assert chain bundle A uses built-in manifest",
      "restore optional archive availability",
      "reload chain bundle A",
      "wait chain bundle A metadata stable",
      "assert chain bundle A marker",
      "assert chain bundle A launch",
      "assert chain bundle A launch status",
      "deploy chain bundle B",
      "launch chain bundle B app",
      "install chain bundle B",
      "wait chain bundle B metadata pending",
      "reload chain bundle B",
      "wait chain bundle B metadata stable",
      "assert chain bundle B marker",
      "assert chain bundle B launch",
      "assert chain bundle B launch status",
      "deploy chain bundle C",
      "assert chain bundle C bases",
      "launch chain bundle C app",
      "install chain bundle C",
      "wait chain bundle C metadata pending",
      "reload chain bundle C",
      "wait chain bundle C metadata stable",
      "assert chain bundle C patch",
      "assert chain bundle C marker",
      "assert chain bundle C launch",
      "assert chain bundle C launch status",
      "assert chain bundle C crash history empty",
      "capture chain bundle C state",
      "assert chain bundle C active",
      "disable chain bundle C",
      "install rollback to chain bundle B",
      "assert chain bundle B rollback action result",
      "wait chain bundle B rollback metadata pending",
      "reload rollback to chain bundle B",
      "wait chain bundle B rollback metadata stable",
      "assert chain bundle B rollback marker",
      "assert chain bundle B rollback launch",
      "assert chain bundle B rollback launch status",
      "assert chain bundle B rollback active",
      "disable chain bundle B",
      "install rollback to chain bundle A",
      "assert chain bundle A rollback action result",
      "wait chain bundle A rollback metadata pending",
      "reload rollback to chain bundle A",
      "wait chain bundle A rollback metadata stable",
      "assert chain bundle A rollback marker",
      "assert chain bundle A rollback launch",
      "assert chain bundle A rollback launch status",
      "assert chain bundle A rollback active",
      "disable chain bundle A",
      "install rollback to built-in chain",
      "assert chain built-in rollback action result",
      "assert chain built-in metadata reset",
      "reload rollback to built-in chain",
      "assert chain built-in bundle",
      "assert chain built-in marker after rollback",
      "assert chain built-in launch status",
      "assert chain built-in crash history empty",
      "capture chain built-in rollback state",
      "assert chain built-in metadata reset again",
    ]);
    expect(
      await updateActionResultAssertStages("bspatch-disabled-chain-rollback"),
    ).toEqual([
      "assert chain bundle B rollback action result",
      "assert chain bundle A rollback action result",
      "assert chain built-in rollback action result",
    ]);
    expect(
      (await recordScenarioCalls("bspatch-disabled-chain-rollback")).find(
        (call) =>
          call.kind === "assertText" &&
          call.stage === "assert chain bundle B rollback action result",
      ),
    ).toMatchObject({
      contains: "current-channel -> installed ID $releaseB",
      options: { exactText: true },
      testID: "update-action-result",
    });
    expect(
      await controlStepBody(
        "bspatch-disabled-chain-rollback",
        "wait chain bundle B rollback metadata pending",
      ),
    ).toEqual({
      bundleId: "$bundleB",
      verificationPending: true,
    });
    expect(
      (await recordScenarioCalls("bspatch-disabled-chain-rollback")).find(
        (call) =>
          call.kind === "assertText" &&
          call.stage === "assert chain bundle A rollback action result",
      ),
    ).toMatchObject({
      contains: "current-channel -> installed ID $releaseA",
      options: { exactText: true },
      testID: "update-action-result",
    });
    expect(
      await controlStepBody(
        "bspatch-disabled-chain-rollback",
        "wait chain bundle A rollback metadata pending",
      ),
    ).toEqual({
      bundleId: "$bundleA",
      verificationPending: true,
    });
    expect(
      (await recordScenarioCalls("bspatch-disabled-chain-rollback")).find(
        (call) =>
          call.kind === "assertText" &&
          call.stage === "assert chain built-in rollback action result",
      ),
    ).toMatchObject({
      contains: "current-channel -> selected BUILTIN",
      options: { exactText: true },
      testID: "update-action-result",
    });
  });

  it("requires native bsdiff evidence with the verified Release store state", async () => {
    const controllerSource = await fs.readFile(
      controlServerControllerPath,
      "utf8",
    );
    const bsdiffEvidenceBody = controllerSource.slice(
      controllerSource.indexOf("function readBsdiffPatchStoreEvidence"),
      controllerSource.indexOf("function getPrimaryBundleAssetPath"),
    );

    expect(bsdiffEvidenceBody).toContain(
      "const bundleFile = readBundleFileSnapshot(record.bundleId);",
    );
    expect(bsdiffEvidenceBody).toContain("hasManifestBackedBundleEvidence({");
    expect(bsdiffEvidenceBody).toContain("bundleFile,");
    expect(bsdiffEvidenceBody).toContain("assetFile,");
    expect(bsdiffEvidenceBody).toContain("expectedHash,");
    expect(bsdiffEvidenceBody).toContain("manifest,");
    expect(bsdiffEvidenceBody).toContain(
      "metadataState.stableBundleId === null",
    );
    expect(bsdiffEvidenceBody).toContain(
      "metadataState.stagingSelection?.bundleId === record.bundleId",
    );

    const bsdiffAssertionBody = controllerSource.slice(
      controllerSource.indexOf("async function assertBsdiffPatchApplied"),
      controllerSource.indexOf("async function assertManifestDiffApplied"),
    );
    expect(bsdiffAssertionBody).toContain(
      "includesAllFragments(logs, expectedFragments)",
    );
    expect(bsdiffAssertionBody).toContain(
      'evidence: "bundle-store-and-native-log"',
    );
  });
});
