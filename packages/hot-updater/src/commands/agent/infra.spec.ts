import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { isBuiltin } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { INFRASTRUCTURE_UPDATES } from "../infrastructureUpdates";

const cliPath = path.resolve(import.meta.dirname, "../../../dist/index.mjs");
const templatesRoot = path.resolve(
  import.meta.dirname,
  "../../../dist/infra-templates",
);
const providers = [
  "cloudflare",
  "supabase",
  "aws",
  "firebase",
  "vercel",
  "azure",
] as const;
const builds = ["react-native-cli", "expo", "nitro-ui", "rock"] as const;
const repoRoot = path.resolve(import.meta.dirname, "../../../../..");
const oxfmt = path.join(repoRoot, "node_modules/.bin/oxfmt");
const oxfmtConfig = path.join(repoRoot, ".oxfmtrc.json");
/** Providers whose credential script runs the server's migrator. */
/** The credentials each provider's config reads, which no config reads by `process.env`. */
const CREDENTIALS: Readonly<Record<string, readonly string[]>> = {
  aws: ["HOT_UPDATER_S3_ACCESS_KEY_ID", "HOT_UPDATER_S3_SECRET_ACCESS_KEY"],
  azure: [
    "HOT_UPDATER_AZURE_STORAGE_CONNECTION_STRING",
    "HOT_UPDATER_AZURE_COSMOS_CONNECTION_STRING",
  ],
  cloudflare: [
    "HOT_UPDATER_CLOUDFLARE_API_TOKEN",
    "HOT_UPDATER_CLOUDFLARE_R2_ACCESS_KEY_ID",
    "HOT_UPDATER_CLOUDFLARE_R2_SECRET_ACCESS_KEY",
  ],
  firebase: [],
  supabase: ["HOT_UPDATER_SUPABASE_SERVICE_ROLE_KEY"],
  vercel: [
    "HOT_UPDATER_VERCEL_BLOB_READ_WRITE_TOKEN",
    "HOT_UPDATER_VERCEL_DATABASE_URL",
  ],
};
const credentialNames = (provider: string) => {
  const names = CREDENTIALS[provider];
  if (names === undefined)
    throw new Error(`No credentials listed for ${provider}.`);
  return names;
};

const migrates = (provider: string) =>
  provider === "firebase" || provider === "vercel" || provider === "azure";
let cwd: string;

const run = (...args: string[]) => {
  const result = spawnSync(
    process.execPath,
    [cliPath, "agent", "infra", ...args, "--json"],
    {
      cwd,
      encoding: "utf8",
      timeout: 15_000,
      env: {
        ...process.env,
        HOT_UPDATER_CLOUDFLARE_API_TOKEN: "test-private-input-never-print",
        NO_COLOR: "1",
      },
    },
  );
  expect(result.error).toBeUndefined();
  expect(result.stdout).not.toContain("test-private-input-never-print");
  return { ...result, data: JSON.parse(result.stdout) };
};
const json = async (file: string) => JSON.parse(await readFile(file, "utf8"));

beforeEach(async () => {
  cwd = await mkdtemp(path.join(os.tmpdir(), "hot-updater-agent-"));
});
afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

describe("published agent infrastructure commands", () => {
  it("prints bootstrap instructions without prompting or changing the project", async () => {
    const result = run("setup");
    expect(result.status).toBe(0);
    expect(result.data).toMatchObject({
      status: "needs-input",
      builds,
      operation: "setup",
      providers: expect.arrayContaining([...providers]),
    });
    expect(result.data.instructions).toContain(
      "--provider <provider> --build <build>",
    );
    expect(await readdir(cwd)).toEqual([]);
  });

  it.each(providers)(
    "packages a complete %s scaffold for every build",
    async (provider) => {
      for (const build of builds) {
        const result = run("setup", "--provider", provider, "--build", build);
        expect(result.status, result.stderr).toBe(0);
        expect(result.data.status).toBe("created");
        expect(path.isAbsolute(result.data.instructions)).toBe(true);
        const manifest = await json(result.data.manifest);
        expect(manifest).toMatchObject({
          provider,
          build: build === "react-native-cli" ? "bare" : build,
          operation: "setup",
          schemaVersion: 1,
          infrastructureGeneration: 1,
        });
        const packageName =
          build === "react-native-cli"
            ? "@hot-updater/react-native"
            : `@hot-updater/${build}`;
        const adapter =
          build === "react-native-cli" || build === "nitro-ui"
            ? `${packageName}/adapter`
            : packageName;
        expect(manifest.packages[packageName]).toBeTruthy();
        if (build === "nitro-ui") {
          expect(manifest.packages["@hot-updater/native-core"]).toBeUndefined();
          expect(
            manifest.packages["@hot-updater/react-native"],
          ).toBeUndefined();
          expect(manifest.clientPlugins).toEqual([
            { module: "@hot-updater/nitro-ui", name: "insights" },
          ]);
          const common = await readFile(result.data.commonInstructions, "utf8");
          expect(common).toContain(
            'import { HotUpdater, insights } from "@hot-updater/nitro-ui";',
          );
          expect(common).toContain(
            "export const hotUpdater = HotUpdater.init({",
          );
          expect(common).toContain("plugins: [insights()],");
          expect(common).toContain(
            'hotUpdater.checkForUpdate({ updateStrategy: "appVersion" })',
          );
          expect(common).not.toMatch(
            /@hot-updater\/react-native|fingerprint create|<!-- runtime/,
          );
        } else {
          expect(manifest.packages["@hot-updater/react-native"]).toBeTruthy();
          expect(manifest.packages["@hot-updater/native-core"]).toBeUndefined();
        }
        expect(manifest.packages["@hot-updater/bare"]).toBeUndefined();
        expect(manifest.packages["@hot-updater/one"]).toBeUndefined();
        expect(manifest.packages).not.toHaveProperty("dotenv");
        for (const other of builds.filter((candidate) => candidate !== build)) {
          expect(manifest.packages[`@hot-updater/${other}`]).toBeUndefined();
        }
        for (const [file, hash] of Object.entries(manifest.files)) {
          const content = await readFile(path.join(result.data.output, file));
          expect(createHash("sha256").update(content).digest("hex")).toBe(hash);
        }
        // The config the app merges, the credential script with the server
        // definition it provisions over, and Firestore's or Cosmos DB's
        // migration.
        expect(
          Object.keys(manifest.files)
            .filter((file) => file.startsWith("app/"))
            .sort(),
        ).toEqual([
          "app/hot-updater.config.ts",
          "app/hotUpdater.ts",
          ...(migrates(provider) ? ["app/migrate.ts"] : []),
          "app/provision-client-credential.mjs",
          "app/verify-server.mjs",
        ]);
        // A migration tool applies the package's numbered migrations, which
        // hold core's tables and those of the prebuilt server's plugins.
        const migrations = Object.keys(manifest.files)
          .filter((file) => /migrations\/[^/]+\.sql$/u.test(file))
          .sort();
        if (provider === "cloudflare" || provider === "supabase") {
          expect(
            migrations.map((file) => path.basename(file).split("_")[0]),
          ).toEqual(migrations.map((_, index) => `000${index + 1}`));
          const sql = await readFile(
            path.join(result.data.output, migrations[0]!),
            "utf8",
          );
          expect(sql).toContain("schema.insights");
          expect(sql).toContain("schema.apiKeys");
        } else {
          expect(migrations).toEqual([]);
        }
        const appFile = (file: string) =>
          readFile(path.join(result.data.output, "app", file), "utf8");
        const providerPluginsImport = new RegExp(
          `^import \\{[^}]*\\bplugins\\b[^}]*\\} from "@hot-updater/${provider}";$`,
          "mu",
        );
        // The deployed server's storage, database, and plugins, and no
        // server code.
        const config = await appFile("hot-updater.config.ts");
        expect(config).toContain(adapter);
        if (build === "nitro-ui") {
          expect(config).toContain("build: nitroUI()");
          expect(config).toContain('updateStrategy: "appVersion"');
        }
        expect(config).toContain(
          'import { apiKeys, insights, remoteConfig } from "hot-updater/plugins";',
        );
        expect(config).not.toMatch(providerPluginsImport);
        expect(config).toMatch(/^ {2}storage: \w+\(/mu);
        expect(config).toMatch(/^ {2}database: \w+\(/mu);
        expect(config).toContain(
          "  plugins: [apiKeys(), insights(), remoteConfig()],\n",
        );
        expect(config).not.toMatch(
          /\bserver:|hotUpdater\.ts|@hot-updater\/server/u,
        );
        // The credential helper's definition: the same database, storage,
        // and plugins, without the build or the environment file, which
        // the script loads first.
        const definition = await appFile("hotUpdater.ts");
        expect(definition).toContain(
          "export const hotUpdater = createHotUpdater({",
        );
        expect(definition).not.toMatch(providerPluginsImport);
        expect(definition).not.toContain('from "hot-updater/plugins"');
        expect(definition).toContain(
          'import { apiKeys, insights, remoteConfig } from "@hot-updater/server/plugins";',
        );
        expect(definition).toContain(
          "  plugins: [apiKeys(), insights(), remoteConfig()],\n",
        );
        expect(definition).not.toContain(adapter);
        expect(definition).not.toContain("process.loadEnvFile");
        const sources = [
          config,
          definition,
          ...(migrates(provider) ? [await appFile("migrate.ts")] : []),
        ];
        const environment = await readFile(result.data.environment, "utf8");
        const example = await readFile(
          path.join(result.data.output, "env.example"),
          "utf8",
        );
        const variables = [...example.matchAll(/^([A-Z_0-9]+)=$/gm)].map(
          ([, key]) => key!,
        );
        for (const source of sources)
          for (const [, read, named] of source.matchAll(
            /process\.env\.([A-Z_0-9]+)|\bsecret\("([A-Z_0-9]+)"\)/g,
          ))
            expect(variables).toContain(read ?? named);
        // The config reads every credential with secret(), and the server
        // definition, a server's, from its own environment.
        expect(config).not.toMatch(/secretEnv|"secret:/u);
        for (const name of credentialNames(provider)) {
          expect(config).not.toContain(`process.env.${name}`);
          expect(definition).not.toContain(`secret("${name}")`);
        }
        // The managed server runs apiKeys(), which sets its client-route policy.
        expect(manifest.clientAuth).toEqual({
          plugin: "apiKeys",
          varyHeaders: ["x-api-key"],
          credential: {
            label: "API key",
            header: "x-api-key",
            env: "HOT_UPDATER_API_KEY",
          },
        });
        expect(variables).toContain(manifest.clientAuth.credential.env);
        for (const file of Object.keys(manifest.files).filter((name) =>
          name.endsWith(".md"),
        )) {
          const text = await readFile(
            path.join(result.data.output, file),
            "utf8",
          );
          expect(text, file).not.toMatch(/\{\{CREDENTIAL_|<!-- (if|else|end)/u);
        }
        for (const key of variables) {
          const row = environment
            .split("\n")
            .find((line) => line.startsWith(`| \`${key}\` |`));
          expect(
            row,
            `${key} needs purpose/conditions and a source`,
          ).toBeTruthy();
          const cells = row!.split("|").slice(1, -1);
          expect(cells).toHaveLength(3);
          expect(cells.every((cell) => cell.trim().length > 0)).toBe(true);
          expect(example).toMatch(new RegExp(`# [^\\n]+\\n${key}=`, "m"));
        }
        expect(await json(result.data.deployment)).toMatchObject({
          provider,
          deployedServerVersion: null,
          pendingStep: null,
          verifiedSteps: [],
        });
        const guide = await readFile(result.data.upgradeGuide, "utf8");
        expect(
          result.data.upgradeFiles.map(
            ({ version }: { version: string }) => version,
          ),
        ).toEqual(INFRASTRUCTURE_UPDATES.map(({ version }) => version));
        for (const file of result.data.upgradeFiles) {
          expect(guide).toContain(`./${file.version}.md`);
          expect(await readFile(file.path, "utf8")).toBe(
            await readFile(
              path.resolve(
                import.meta.dirname,
                "../../../infrastructure-upgrades",
                `${file.version}.md`,
              ),
              "utf8",
            ),
          );
        }
      }
    },
  );

  it("preserves agent edits and verified deployment state on a retry", async () => {
    const first = run(
      "setup",
      "--provider",
      "cloudflare",
      "--build",
      "expo",
    ).data;
    const config = path.join(first.output, "worker/wrangler.json");
    await writeFile(config, '{"name":"my-existing-worker"}\n');
    const state = {
      resources: { d1DatabaseId: "already-created" },
      pendingStep: {
        id: "cf.worker",
        action: "deploy",
        target: { accountId: "selected-account", workerName: "my-worker" },
        requestId: "request-with-unknown-outcome",
      },
      verifiedSteps: [
        {
          id: "cf.database",
          target: { d1DatabaseId: "already-created" },
          observation: { exists: true },
          checkedAt: "2026-09-08T00:00:00Z",
        },
      ],
    };
    await writeFile(first.deployment, JSON.stringify(state));
    const retry = run("setup", "--provider", "cloudflare", "--build", "expo");
    expect(retry.status).toBe(0);
    expect(retry.data.status).toBe("existing");
    expect(await json(config)).toEqual({ name: "my-existing-worker" });
    expect(await json(first.deployment)).toEqual(state);
  });

  it("generates upgrade inputs separately from the original installation", async () => {
    const setup = run(
      "setup",
      "--provider",
      "supabase",
      "--build",
      "bare",
    ).data;
    const upgrade = run("upgrade", "--provider", "supabase", "--build", "bare");
    expect(upgrade.status).toBe(0);
    expect(upgrade.data.output).not.toBe(setup.output);
    expect(await json(setup.manifest)).toMatchObject({ operation: "setup" });
    expect(await json(upgrade.data.manifest)).toMatchObject({
      operation: "upgrade",
    });
    expect(upgrade.data.instructions).toMatch(/upgrades\/README\.md$/);
  });

  it("writes upgrade files a project's formatter keeps as generated", () => {
    const { output } = run(
      "upgrade",
      "--provider",
      "cloudflare",
      "--build",
      "bare",
    ).data;
    // A project's oxfmt checks the scaffold it keeps, whose manifest pins
    // these files' hashes: they must already be formatted.
    const check = spawnSync(
      oxfmt,
      ["--check", "--config", oxfmtConfig, path.join(output, "upgrades")],
      { cwd, encoding: "utf8" },
    );
    expect(check.stdout + check.stderr).toContain(
      "All matched files use the correct format.",
    );
    expect(check.status).toBe(0);
  });

  it("rejects occupied, mismatched and incomplete outputs without overwriting them", async () => {
    await writeFile(path.join(cwd, "keep.txt"), "keep");
    const foreign = run(
      "setup",
      "--provider",
      "aws",
      "--build",
      "bare",
      "--output",
      cwd,
    );
    expect(foreign.status).toBe(1);
    expect(await readFile(path.join(cwd, "keep.txt"), "utf8")).toBe("keep");
    const first = run("setup", "--provider", "aws", "--build", "bare").data;
    expect(
      run(
        "upgrade",
        "--provider",
        "aws",
        "--build",
        "bare",
        "--output",
        first.output,
      ).status,
    ).toBe(1);
    await rm(path.join(first.output, "lambda/index.cjs"));
    expect(run("setup", "--provider", "aws", "--build", "bare").status).toBe(1);
    expect(await json(first.manifest)).toMatchObject({ operation: "setup" });
  });

  it("rejects a symlink destination and manifest path traversal", async () => {
    const first = run(
      "setup",
      "--provider",
      "firebase",
      "--build",
      "bare",
    ).data;
    const alias = path.join(cwd, "alias");
    await symlink(first.output, alias);
    expect(
      run(
        "setup",
        "--provider",
        "firebase",
        "--build",
        "bare",
        "--output",
        alias,
      ).status,
    ).toBe(1);
    const manifest = await json(first.manifest);
    manifest.files["../../outside"] = "fake";
    await writeFile(first.manifest, JSON.stringify(manifest));
    const result = run("setup", "--provider", "firebase", "--build", "bare");
    expect(result.status).toBe(1);
    expect(result.data.error).toContain("outside");
  });

  it("lets agents inspect an expo-updates app without executing its config", async () => {
    await writeFile(
      path.join(cwd, "package.json"),
      JSON.stringify({ dependencies: { "expo-updates": "1.0.0" } }),
    );
    await writeFile(
      path.join(cwd, "hot-updater.config.ts"),
      'throw new Error("config must not execute");',
    );
    expect(
      run("setup", "--provider", "cloudflare", "--build", "expo").status,
    ).toBe(0);
    const doctor = spawnSync(process.execPath, [cliPath, "doctor", "--json"], {
      cwd,
      encoding: "utf8",
      timeout: 15_000,
    });
    expect(doctor.status).toBe(1);
    expect(JSON.parse(doctor.stdout).error).toContain(
      "hot-updater isn't in this project's package.json",
    );
    const init = spawnSync(
      process.execPath,
      [cliPath, "init", "--build", "expo", "--provider", "cloudflare"],
      {
        cwd,
        encoding: "utf8",
        timeout: 15_000,
      },
    );
    expect(init.status).toBe(1);
    expect(init.stdout + init.stderr).toContain("expo-updates");
    expect(init.stdout + init.stderr).not.toContain("config must not execute");
  });
});

describe("deployment artifacts", () => {
  it.each(providers)(
    "loads the generated %s server definition without a build adapter or storage credentials",
    async (provider) => {
      const scaffold = run(
        "setup",
        "--provider",
        provider,
        "--build",
        "bare",
      ).data;
      const repoRoot = path.resolve(import.meta.dirname, "../../../../..");
      const providerRoot = path.join(repoRoot, "plugins", provider);
      for (const name of [
        `@hot-updater/${provider}`,
        "@hot-updater/server",
        ...(provider === "aws" ? ["@aws-sdk/credential-providers"] : []),
        ...(provider === "firebase" ? ["firebase-admin"] : []),
        ...(migrates(provider) ? ["@hot-updater/plugin-core"] : []),
      ]) {
        const target = path.join(cwd, "node_modules", name);
        await mkdir(path.dirname(target), { recursive: true });
        await symlink(
          name === `@hot-updater/${provider}`
            ? providerRoot
            : path.join(providerRoot, "node_modules", name),
          target,
        );
      }
      const definitionUrl = pathToFileURL(
        path.join(scaffold.output, "app/hotUpdater.ts"),
      );
      const migrationUrl = pathToFileURL(
        path.join(scaffold.output, "app/migrate.ts"),
      );
      const result = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          // provision-client-credential.mjs's path: the clientAuth plugin's API on the definition's database, and the migration of Firestore, Cosmos DB, and Vercel's PostgreSQL.
          `const { hotUpdater } = await import(${JSON.stringify(definitionUrl.href)}); const { plugin } = hotUpdater.clientAuth; console.log(plugin, typeof hotUpdater.api[plugin]); ${migrates(provider) ? `const { migrate } = await import(${JSON.stringify(migrationUrl.href)}); console.log(typeof migrate, typeof hotUpdater.database.createMigrator);` : ""} await hotUpdater.database.dispose?.();`,
        ],
        {
          cwd,
          encoding: "utf8",
          timeout: 15_000,
          env: {
            PATH: process.env["PATH"],
            HOT_UPDATER_CLOUDFLARE_ACCOUNT_ID: "test-account",
            HOT_UPDATER_CLOUDFLARE_API_TOKEN: "test-token",
            HOT_UPDATER_CLOUDFLARE_D1_DATABASE_ID: "test-database",
            HOT_UPDATER_SUPABASE_URL: "https://test.supabase.co",
            HOT_UPDATER_SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
            HOT_UPDATER_S3_REGION: "us-east-1",
            HOT_UPDATER_DYNAMODB_TABLE_NAME: "test-table",
            HOT_UPDATER_CLOUDFRONT_DISTRIBUTION_ID: "test-distribution",
            HOT_UPDATER_FIREBASE_PROJECT_ID: "test-project",
            // Firebase storage resolves its bucket when the definition loads.
            HOT_UPDATER_FIREBASE_STORAGE_BUCKET: "test-bucket",
            // Vercel Blob reads its store from the token's shape.
            HOT_UPDATER_VERCEL_BLOB_READ_WRITE_TOKEN:
              "vercel_blob_rw_test_secret",
            HOT_UPDATER_VERCEL_DATABASE_URL: "postgres://test@127.0.0.1/test",
            // Azure's clients parse their connection strings when it loads.
            HOT_UPDATER_AZURE_STORAGE_CONNECTION_STRING:
              "DefaultEndpointsProtocol=https;AccountName=test;AccountKey=dGVzdA==;EndpointSuffix=core.windows.net",
            HOT_UPDATER_AZURE_COSMOS_CONNECTION_STRING:
              "AccountEndpoint=https://test.documents.azure.com:443/;AccountKey=dGVzdA==;",
          },
        },
      );
      expect(result.error).toBeUndefined();
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout.trim()).toBe(
        migrates(provider)
          ? "apiKeys object\nfunction function"
          : "apiKeys object",
      );
      if (migrates(provider)) {
        // The credential script passes the server definition to
        // migrate.ts, which runs its migrator and restates none of its
        // database settings.
        const migration = await readFile(migrationUrl, "utf8");
        expect(migration).toContain(
          ".createMigrator(toolingTargetOf(plugins))",
        );
        expect(migration).not.toMatch(
          /firebaseDatabase|cosmosDatabase|postgres\(|HOT_UPDATER_|env/u,
        );
      }
    },
  );

  it("renders AWS request documents with the same resource scope as init", async () => {
    const aws = await import(
      pathToFileURL(
        path.resolve(
          import.meta.dirname,
          "../../../../../plugins/aws/dist/init/index.mjs",
        ),
      ).href
    );
    const values: Record<string, string> = {
      ACCOUNT_ID: "123456789012",
      DYNAMODB_REGION: "ap-northeast-2",
      DYNAMODB_TABLE_NAME: "my-metadata",
      S3_BUCKET_NAME: "my-storage",
      SSM_REGION: "ap-northeast-2",
      SSM_PARAMETER_PATH: "hot-updater/v1/my-edge/keypair",
    };
    const documents = {
      "dynamodb/create-table.json":
        aws.buildDynamoDBCreateTableInput("my-metadata"),
      "dynamodb/enable-pitr.json": aws.buildDynamoDBBackupInput("my-metadata"),
      "dynamodb/enable-ttl.json":
        aws.buildDynamoDBTimeToLiveInput("my-metadata"),
      "dynamodb/schema-settings.json":
        aws.buildDynamoDBSchemaSettingsInput("my-metadata"),
      "iam/trust-policy.json": aws.LAMBDA_EDGE_TRUST_POLICY,
      "iam/dynamodb-policy.json": aws.buildDynamoDBPolicy(
        "ap-northeast-2",
        "123456789012",
        "my-metadata",
      ),
      "iam/s3-policy.json": aws.buildS3Policy("my-storage"),
      "iam/ssm-policy.json": aws.buildSsmPolicy(
        "ap-northeast-2",
        "123456789012",
        "/hot-updater/v1/my-edge/keypair",
      ),
    };
    for (const [file, expected] of Object.entries(documents)) {
      const source = await readFile(
        path.join(templatesRoot, "aws", file),
        "utf8",
      );
      const rendered = source.replace(
        /__HOT_UPDATER_(\w+)__/g,
        (_, name: string) => {
          expect(
            values[name],
            `undocumented request input: ${name}`,
          ).toBeDefined();
          return values[name]!;
        },
      );
      expect(JSON.parse(rendered), file).toEqual(expected);
    }
  });

  it("ships the Cloudflare bundled entry and required bindings", async () => {
    const root = path.join(templatesRoot, "cloudflare/worker");
    const config = await json(path.join(root, "wrangler.json"));
    expect(
      (await readFile(path.resolve(root, config.main))).length,
    ).toBeGreaterThan(0);
    expect(config.d1_databases[0].binding).toBe("DB");
    expect(config.r2_buckets[0].binding).toBe("BUCKET");
    expect(config.cache.enabled).toBe(true);
    expect(
      (await readdir(path.join(root, "migrations"))).some((file) =>
        file.endsWith(".sql"),
      ),
    ).toBe(true);
  });

  it("ships the Supabase function with resolvable vendored imports", async () => {
    const root = path.join(
      templatesRoot,
      "supabase/supabase/functions/hot-updater-v1",
    );
    const config = await json(path.join(root, "deno.json"));
    expect(config.imports["@hot-updater/server"]).toMatch(/^\.\//);
    expect(config.imports["@hot-updater/supabase/edge"]).toMatch(/^\.\//);
    for (const target of Object.values(config.imports) as string[]) {
      if (target.startsWith("."))
        expect(
          (await readFile(path.resolve(root, target))).length,
        ).toBeGreaterThan(0);
      else expect(target).toMatch(/^npm:[^ ]+@\d/);
    }
    const source = await readFile(path.join(root, "index.ts"), "utf8");
    expect(source).not.toContain("HotUpdater.BUCKET_NAME");
    expect(source).toContain("__HOT_UPDATER_BUCKET_NAME__");
  });

  it("points the Firebase function and its indexes at one Firestore database", async () => {
    const root = path.join(templatesRoot, "firebase/firebase");
    const config = await json(path.join(root, "firebase.json"));
    expect(config.firestore).toEqual({
      indexes: "firestore.indexes.json",
      database: "__HOT_UPDATER_FIRESTORE_DATABASE_ID__",
    });
    const source = await readFile(
      path.join(root, "functions/index.cjs"),
      "utf8",
    );
    expect(source).toContain("__HOT_UPDATER_FIRESTORE_DATABASE_ID__");
  });

  it("ships the Azure Function as one bundle the Functions host loads", async () => {
    const root = path.join(templatesRoot, "azure/azure/function");
    const pkg = await json(path.join(root, "package.json"));
    expect(pkg).toMatchObject({ type: "module", main: "index.mjs" });
    expect(pkg.dependencies).toBeUndefined();
    expect(
      (await json(path.join(root, "host.json"))).extensions.http.routePrefix,
    ).toBe("");
    const source = await readFile(path.join(root, pkg.main), "utf8");
    // The Functions host supplies @azure/functions-core only to require(),
    // which it intercepts; an ESM import of it would not load.
    expect(source).not.toMatch(/\bfrom ["']@azure\/functions-core["']/u);
    expect(source).toContain('__require("@azure/functions-core")');
    // Only Node built-ins and the module the Functions host supplies.
    for (const [, from, dynamic] of source.matchAll(
      /^(?:import|export)\b[^\n]*?\bfrom ["']([^"']+)["']|\bimport\(["']([^"']+)["']\)/gm,
    )) {
      const specifier = (from ?? dynamic)!;
      expect(
        specifier.startsWith("node:") ||
          isBuiltin(specifier) ||
          specifier === "@azure/functions-core",
        specifier,
      ).toBe(true);
    }
  });

  it("ships the Vercel Function with every dependency bundled and one rewrite to it", async () => {
    const root = path.join(templatesRoot, "vercel/vercel");
    const config = await json(path.join(root, "vercel.json"));
    expect(config.rewrites).toEqual([{ source: "/(.*)", destination: "/api" }]);
    const entry = path.join(root, "api/index.mjs");
    const source = await readFile(entry, "utf8");
    expect(source).not.toMatch(/__HOT_UPDATER_[A-Z0-9_]+__/u);
    // The deployment installs nothing: the Function loads and answers from
    // a directory without node_modules.
    await writeFile(
      path.join(cwd, "function.mjs"),
      await readFile(entry, "utf8"),
    );
    const result = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `const { GET } = await import("./function.mjs"); const response = await GET(new Request("https://example.vercel.app/version")); console.log(response.status, (await response.json()).infrastructureGeneration); process.exit(0);`,
      ],
      {
        cwd,
        encoding: "utf8",
        timeout: 15_000,
        env: {
          PATH: process.env["PATH"],
          HOT_UPDATER_VERCEL_BLOB_READ_WRITE_TOKEN:
            "vercel_blob_rw_test_secret",
          HOT_UPDATER_VERCEL_DATABASE_URL: "postgres://test@127.0.0.1/test",
        },
      },
    );
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.trim()).toBe("200 1");
  });

  it.each(["aws", "firebase"])(
    "ships %s runtime dependencies instead of relying on monorepo imports",
    async (provider) => {
      const root = path.join(
        templatesRoot,
        provider,
        provider === "aws" ? "lambda" : "firebase/functions",
      );
      const pkg = await json(path.join(root, "package.json"));
      const source = await readFile(path.join(root, pkg.main), "utf8");
      for (const [, specifier] of source.matchAll(
        /\brequire\(["']([^"']+)["']\)/g,
      )) {
        if (
          !specifier ||
          specifier.startsWith("node:") ||
          specifier.startsWith(".")
        )
          continue;
        const name = specifier.startsWith("@")
          ? specifier.split("/").slice(0, 2).join("/")
          : specifier.split("/")[0]!;
        expect(pkg.dependencies[name], specifier).toMatch(/^\d+\.\d+\.\d+/);
      }
      expect(source).not.toMatch(
        /HotUpdater\.(REGION|FIRESTORE_DATABASE_ID|DYNAMODB_REGION|S3_BUCKET_NAME)/,
      );
      const check = spawnSync(
        process.execPath,
        ["--check", path.join(root, pkg.main)],
        { encoding: "utf8" },
      );
      expect(check.status, check.stderr).toBe(0);
    },
  );
});
