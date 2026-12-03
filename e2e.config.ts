import { mobile } from "@e2e-dev/mobile";
import { defineConfig } from "e2e";

import { otaTargetName } from "./e2e/mobile/context.ts";
import { createOtaMatrix, otaProfiles } from "./e2e/mobile/matrix.ts";
import {
  listE2eTargets,
  loadE2eTarget,
  nativeAppPath,
  REPOSITORY_ROOT,
} from "./e2e/shared/targets.ts";

const { ota, deviceProvider } = createOtaMatrix();

export default defineConfig({
  projectId: "hot-updater-ota-matrix",
  tests: ["e2e/mobile/scenarios.e2e.ts"],
  services: { ota },
  targets: listE2eTargets().flatMap((example) => {
    const target = loadE2eTarget(example);
    return otaProfiles.flatMap((profile) =>
      (["ios", "android"] as const).map((platform) => ({
        name: otaTargetName(example, profile, platform),
        app: { appPath: nativeAppPath(target, platform, REPOSITORY_ROOT, {}) },
        engine: mobile({
          platform,
          device: deviceProvider({ target, platform, profile }),
          snapshot: "full",
        }),
      })),
    );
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
