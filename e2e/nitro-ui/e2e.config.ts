import { mobile } from "@e2e-dev/mobile";
import type { E2EConfig } from "e2e";

import { readMobileContext } from "../mobile/context.ts";
import { createHotUpdaterReporter } from "../mobile/report.ts";

const context = readMobileContext();
const platform = context.platform;
const launchArguments = ["NITRO_QA_CLIENT_KEY", "NITRO_QA_PORT"].flatMap(
  (key) => {
    const value = process.env[key];
    if (!value) throw new Error(`Missing ${key} for the Nitro UI fixture`);
    return platform === "ios" ? [`-${key}`, value] : ["--es", key, value];
  },
);

export default {
  projectId: "nitro-ui-ota",
  tests: ["next-launch.e2e.ts"],
  workers: 1,
  retries: 0,
  cache: "off",
  timeout: 180_000,
  cleanupTimeout: 120_000,
  reporters: ["list", "markdown", createHotUpdaterReporter(context)],
  assertionTimeout: 30_000,
  output: `.e2e/${platform}`,
  targets: [
    {
      name: platform,
      engine: mobile({
        platform,
        device: context.deviceId,
        session: context.session,
        snapshot: "full",
      }),
      app: {
        bundleId: context.appId,
        appPath: context.appPath,
        launchArguments,
      },
    },
  ],
} satisfies E2EConfig;
