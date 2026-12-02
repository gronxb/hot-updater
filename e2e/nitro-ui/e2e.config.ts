import { mobile } from "@e2e-dev/mobile";
import type { E2EConfig } from "e2e";

const platform = process.env.NITRO_PLATFORM;
if (platform !== "ios" && platform !== "android") {
  throw new Error("Set NITRO_PLATFORM to ios or android.");
}

export default {
  projectId: "nitro-ui-ota",
  tests: ["next-launch.e2e.ts"],
  timeout: 180_000,
  assertionTimeout: 30_000,
  output: `.e2e/${platform}`,
  targets: [
    {
      name: platform,
      engine: mobile({
        platform,
        device: process.env.NITRO_DEVICE,
        snapshot: "full",
      }),
      app: {
        bundleId: "com.example.nitrohotupdateqa",
        appPath: process.env.NITRO_APP_PATH,
      },
    },
  ],
} satisfies E2EConfig;
