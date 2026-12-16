import path from "node:path";

import { mobile } from "@e2e-dev/mobile";
import { defineConfig } from "e2e";

import { otaTargetName } from "./e2e/mobile/context.ts";
import { createOtaMatrix } from "./e2e/mobile/matrix.ts";
import { profileService } from "./e2e/mobile/profile-service.ts";
import { otaMatrix } from "./e2e/shared/catalog.ts";
import { nativeAppPath, REPOSITORY_ROOT } from "./e2e/shared/targets.ts";

const { ota, deviceProvider } = createOtaMatrix();
const descriptor = process.env.HOT_UPDATER_E2E_PROFILE_SERVICE;

export default defineConfig({
  projectId: "hot-updater-ota-matrix",
  tests: ["e2e/mobile/scenarios.e2e.ts"],
  services: {
    profile: descriptor
      ? profileService(
          descriptor,
          path.dirname(descriptor),
          path.basename(descriptor),
        )
      : undefined,
    ota,
  },
  targets: otaMatrix().map(({ target, profile, platform }) => {
    return {
      name: otaTargetName(target.name, profile, platform),
      app: { appPath: nativeAppPath(target, platform, REPOSITORY_ROOT, {}) },
      engine: mobile({
        platform,
        session: process.env.HOT_UPDATER_E2E_SIMLOCK_SESSION,
        device: deviceProvider({ target, platform, profile }),
        snapshot: "full",
      }),
    };
  }),
  workers: 1,
  retries: 0,
  timeout: 3_600_000,
  cleanupTimeout: 180_000,
  launchTimeout: 1_800_000,
  actionTimeout: 120_000,
  assertionTimeout: 30_000,
  cache: "off",
  reporters: ["list", "markdown"],
  output: "e2e/results/matrix",
});
