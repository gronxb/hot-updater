import { nitroUI } from "@hot-updater/nitro-ui/adapter";
import {
  standaloneRepository,
  standaloneStorage,
} from "@hot-updater/standalone";
import { defineConfig, secret } from "hot-updater";
import { apiKeys } from "hot-updater/plugins";

import { otaAssets } from "./ota-assets.mjs";

const baseUrl = `http://127.0.0.1:${process.env.NITRO_QA_PORT || 49628}`;
const token = secret("NITRO_QA_ADMIN_TOKEN");
const commonHeaders = { authorization: async () => `Bearer ${await token()}` };

export default defineConfig({
  build: nitroUI({ assets: otaAssets }),
  nativeBuild: {
    ios: {
      simulator: {
        scheme: "NitroUI",
        bundleIdentifier: "com.example.nitrohotupdateqa",
        simulator: true,
        installPods: false,
      },
    },
    android: {
      preview: {
        packageName: "com.example.nitrohotupdateqa",
        aab: false,
      },
    },
  },
  database: standaloneRepository({
    baseUrl: `${baseUrl}/admin`,
    commonHeaders,
  }),
  storage: standaloneStorage({
    baseUrl: `${baseUrl}/storage`,
    protocol: "qa",
    commonHeaders,
  }),
  updateStrategy: "appVersion",
  plugins: [apiKeys()],
});
