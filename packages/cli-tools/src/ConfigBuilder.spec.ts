import { describe, expect, it } from "vitest";

import {
  type BuildType,
  ConfigBuilder,
  type ProviderConfig,
} from "./ConfigBuilder";

const cloudflareStorage: ProviderConfig = {
  imports: [{ pkg: "@hot-updater/cloudflare", named: ["r2Storage"] }],
  configString: `r2Storage({
    bucketName: process.env.HOT_UPDATER_CLOUDFLARE_R2_BUCKET_NAME!,
    accountId: process.env.HOT_UPDATER_CLOUDFLARE_ACCOUNT_ID!,
    credentials: {
      accessKeyId: process.env.HOT_UPDATER_CLOUDFLARE_R2_ACCESS_KEY_ID!,
      secretAccessKey: process.env.HOT_UPDATER_CLOUDFLARE_R2_SECRET_ACCESS_KEY!,
    },
  })`,
};
const cloudflareDatabase: ProviderConfig = {
  imports: [{ pkg: "@hot-updater/cloudflare", named: ["d1Database"] }],
  configString: `d1Database({
    databaseId: process.env.HOT_UPDATER_CLOUDFLARE_D1_DATABASE_ID!,
    accountId: process.env.HOT_UPDATER_CLOUDFLARE_ACCOUNT_ID!,
    cloudflareApiToken: process.env.HOT_UPDATER_CLOUDFLARE_API_TOKEN!,
  })`,
};
const cloudflarePlugins: ProviderConfig = {
  imports: [
    {
      pkg: "hot-updater/plugins",
      named: ["apiKeys", "insights", "remoteConfig"],
    },
  ],
  configString: "[apiKeys(), insights(), remoteConfig()]",
};

const cloudflare = (build: BuildType) =>
  new ConfigBuilder()
    .setBuildType(build)
    .setStorage(cloudflareStorage)
    .setDatabase(cloudflareDatabase)
    .setPlugins(cloudflarePlugins)
    .getScaffold();

describe("ConfigBuilder", () => {
  it("writes hot-updater.config.ts with the build and the server's storage, database, and plugins", () => {
    const scaffold = cloudflare("bare");

    expect(scaffold.pluginsConfigString).toBe(
      "[apiKeys(), insights(), remoteConfig()]",
    );
    expect(scaffold.text)
      .toBe(`import { d1Database, r2Storage } from "@hot-updater/cloudflare";
import { reactNativeCli } from "@hot-updater/react-native/adapter";
import { defineConfig, localSecrets } from "hot-updater";
import { apiKeys, insights, remoteConfig } from "hot-updater/plugins";
import { existsSync } from "node:fs";

if (existsSync(".env.hotupdater")) {
  process.loadEnvFile(".env.hotupdater");
}

export default defineConfig({
  build: reactNativeCli(),
  storage: r2Storage({
    bucketName: process.env.HOT_UPDATER_CLOUDFLARE_R2_BUCKET_NAME!,
    accountId: process.env.HOT_UPDATER_CLOUDFLARE_ACCOUNT_ID!,
    credentials: {
      accessKeyId: process.env.HOT_UPDATER_CLOUDFLARE_R2_ACCESS_KEY_ID!,
      secretAccessKey: process.env.HOT_UPDATER_CLOUDFLARE_R2_SECRET_ACCESS_KEY!,
    },
  }),
  database: d1Database({
    databaseId: process.env.HOT_UPDATER_CLOUDFLARE_D1_DATABASE_ID!,
    accountId: process.env.HOT_UPDATER_CLOUDFLARE_ACCOUNT_ID!,
    cloudflareApiToken: process.env.HOT_UPDATER_CLOUDFLARE_API_TOKEN!,
  }),
  plugins: [apiKeys(), insights(), remoteConfig()],
  secrets: localSecrets(),
  updateStrategy: "fingerprint", // or "appVersion"
});`);
  });

  it.each([
    ["rock", 'import { rock } from "@hot-updater/rock";', "build: rock(),"],
    ["expo", 'import { expo } from "@hot-updater/expo";', "build: expo(),"],
    ["one", 'import { one } from "@hot-updater/one";', "build: one(),"],
  ] as const)(
    "imports the %s build adapter",
    (build, importLine, buildLine) => {
      const { text } = cloudflare(build);

      expect(text).toContain(importLine);
      expect(text).toContain(buildLine);
    },
  );

  it("defaults Nitro UI deployments to appVersion and imports its adapter subpath", () => {
    const { text, updateStrategy } = cloudflare("nitro-ui");
    expect(updateStrategy).toBe("appVersion");
    expect(text).toContain(
      'import { nitroUI } from "@hot-updater/nitro-ui/adapter";',
    );
    expect(text).toContain("build: nitroUI(),");
    expect(text).not.toMatch(/fingerprint|@hot-updater\/react-native/);
  });

  it("puts helpers between the environment loading and the config, with their imports", () => {
    const scaffold = new ConfigBuilder()
      .setBuildType("bare")
      .setStorage({
        imports: [{ pkg: "@hot-updater/aws", named: ["s3Storage"] }],
        configString: "s3Storage(awsOptions)",
      })
      .setDatabase({
        imports: [{ pkg: "@hot-updater/aws", named: ["dynamoDB"] }],
        configString: "dynamoDB(awsOptions)",
      })
      .setPlugins({
        imports: [
          {
            pkg: "hot-updater/plugins",
            named: ["apiKeys", "insights", "remoteConfig"],
          },
        ],
        configString: "[apiKeys(), insights(), remoteConfig()]",
      })
      .addImport({ pkg: "@aws-sdk/credential-providers", named: ["fromIni"] })
      .setIntermediateCode(
        "const awsOptions = { credentials: fromIni({ profile: 'dev' }) };",
      )
      .getScaffold();

    expect(scaffold.text)
      .toBe(`import { dynamoDB, s3Storage } from "@hot-updater/aws";
import { reactNativeCli } from "@hot-updater/react-native/adapter";
import { fromIni } from "@aws-sdk/credential-providers";
import { defineConfig, localSecrets } from "hot-updater";
import { apiKeys, insights, remoteConfig } from "hot-updater/plugins";
import { existsSync } from "node:fs";

if (existsSync(".env.hotupdater")) {
  process.loadEnvFile(".env.hotupdater");
}

const awsOptions = { credentials: fromIni({ profile: 'dev' }) };

export default defineConfig({
  build: reactNativeCli(),
  storage: s3Storage(awsOptions),
  database: dynamoDB(awsOptions),
  plugins: [apiKeys(), insights(), remoteConfig()],
  secrets: localSecrets(),
  updateStrategy: "fingerprint", // or "appVersion"
});`);
  });

  it("writes a plugin list the config names itself", () => {
    const scaffold = new ConfigBuilder()
      .setBuildType("bare")
      .setStorage({
        imports: [{ pkg: "@hot-updater/aws", named: ["s3Storage"] }],
        configString: "s3Storage({})",
      })
      .setDatabase({
        imports: [
          { pkg: "@hot-updater/standalone", named: ["standaloneRepository"] },
        ],
        configString: `standaloneRepository({ baseUrl: "https://updates.example.com/hot-updater/admin" })`,
      })
      .setPlugins({
        imports: [
          { pkg: "hot-updater/plugins", named: ["apiKeys", "insights"] },
        ],
        configString: "[insights(), apiKeys()]",
      })
      .getScaffold();

    expect(scaffold.text).toContain(
      'import { apiKeys, insights } from "hot-updater/plugins";',
    );
    expect(scaffold.text).toContain("  plugins: [insights(), apiKeys()],\n");
  });

  it("needs the server's plugins", () => {
    expect(() =>
      new ConfigBuilder()
        .setBuildType("bare")
        .setStorage(cloudflareStorage)
        .setDatabase(cloudflareDatabase)
        .getScaffold(),
    ).toThrow("Plugins config must be set using .setPlugins()");
  });
});
