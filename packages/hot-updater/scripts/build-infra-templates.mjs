import {
  cp,
  glob,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { isBuiltin } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  assembleServer,
  BUILD_TYPES,
  buildAdapterSpecifier,
  buildDevDependencies,
  runtimePackages,
  clientAuthOf,
  renderImportStatements,
  resolvePackageVersion,
  transformEnv,
} from "@hot-updater/cli-tools";
import { createMemoryAdapter } from "@hot-updater/plugin-core";
import { HOT_UPDATER_INFRASTRUCTURE_GENERATION } from "@hot-updater/server";
import { apiKeys, insights, remoteConfig } from "@hot-updater/server/plugins";
import { build as buildHelper } from "tsdown";

import {
  CLIENT_CREDENTIAL_SCRIPT,
  renderAgentInstructions,
} from "../src/commands/infra/clientAuth.ts";
import {
  readInfrastructureUpgradeFiles,
  renderInfrastructureUpgradeIndex,
} from "../src/commands/infra/upgradeFiles.ts";
import { INFRASTRUCTURE_UPDATES } from "../src/commands/infrastructureUpdates.ts";

const packageRoot = fileURLToPath(new URL("..", import.meta.url));
const repoRoot = path.resolve(packageRoot, "../..");
const outputRoot = path.join(packageRoot, "dist/infra-templates");
const providers = [
  "cloudflare",
  "supabase",
  "aws",
  "firebase",
  "vercel",
  "azure",
];
const builds = BUILD_TYPES;
const upgradeFiles = await readInfrastructureUpgradeFiles(
  path.join(packageRoot, "infrastructure-upgrades"),
  INFRASTRUCTURE_UPDATES,
);
const json = async (file) => JSON.parse(await readFile(file, "utf8"));
const save = async (file, value) => {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(
    file,
    typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`,
  );
};
const pluginRoot = (provider) => path.join(repoRoot, "plugins", provider);
const moduleAt = (file) => import(pathToFileURL(file).href);
const placeholder = (name) => `__HOT_UPDATER_${name}__`;
/**
 * The credential helper's server definition, which stays in the scaffold:
 * the config scaffold's database, storage, and plugins, without its build or
 * deploy settings. provision-client-credential.mjs loads .env.hotupdater
 * before it.
 */
/**
 * `text` with each `secret("<name>")` as `process.env.<name>!`: the server
 * definition is a server's, which passes its own environment's values, and
 * the agent records the credentials in the environment the script loads.
 */
const serverEnvReads = (text) =>
  text.replace(/\bsecret\("([A-Za-z_][A-Za-z0-9_]*)"\)/g, "process.env.$1!");

const renderCredentialDefinition = (scaffold, build) => {
  const imports = [
    ...scaffold.imports
      .filter(
        ({ pkg }) =>
          pkg !== "hot-updater" &&
          pkg !== "node:fs" &&
          pkg !== buildAdapterSpecifier(build),
      )
      .map((entry) =>
        entry.pkg === "hot-updater/plugins"
          ? { ...entry, pkg: "@hot-updater/server/plugins" }
          : entry,
      ),
    { pkg: "@hot-updater/server", named: ["createHotUpdater"] },
  ];
  const helpers = scaffold.helperStatements.map(({ code }) =>
    serverEnvReads(code.trim()),
  );
  const plugins = scaffold.plugins.initializer;
  return `${renderImportStatements(imports)}

${helpers.map((code) => `${code}\n\n`).join("")}/**
 * The deployed server's database, storage, and plugins, on which
 * provision-client-credential.mjs registers the app's client credential.
 * It stays in the scaffold: the app's hot-updater.config.ts lists the same
 * database, storage, and plugins.
 */
export const hotUpdater = createHotUpdater({
  database: ${serverEnvReads(scaffold.database.initializer)},
  storage: ${serverEnvReads(scaffold.storage.initializer)},
  ${plugins === "plugins" ? "plugins" : `plugins: ${plugins}`},
});
`;
};
const setupPackages = new Set([
  "hot-updater",
  "@hot-updater/server",
  ...providers.map((provider) => `@hot-updater/${provider}`),
  ...builds.flatMap(runtimePackages),
  ...builds.flatMap(buildDevDependencies),
]);
// The SDKs and build adapters aren't runtime dependencies of this CLI.
const versions = {};
for await (const file of glob("{packages,plugins}/*/package.json", {
  cwd: repoRoot,
})) {
  const { name, version } = await json(path.join(repoRoot, file));
  if (setupPackages.has(name)) versions[name] = version;
}
for (const name of setupPackages) {
  if (!versions[name])
    throw new Error(`Missing workspace package for setup: ${name}`);
}

// The same built runtimes are deployed by interactive init. Capture their
// external dependencies so the extracted projects work outside this monorepo.
const runtimeDependencies = async (directory, provider) => {
  const dependencies = {};
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      Object.assign(
        dependencies,
        await runtimeDependencies(path.join(directory, entry.name), provider),
      );
    } else if (/\.(cjs|mjs|js)$/.test(entry.name)) {
      const text = await readFile(path.join(directory, entry.name), "utf8");
      for (const [, specifier] of text.matchAll(
        /\brequire\(["']([^"']+)["']\)/g,
      )) {
        if (specifier.startsWith(".") || isBuiltin(specifier)) continue;
        const name = specifier.startsWith("@")
          ? specifier.split("/").slice(0, 2).join("/")
          : specifier.split("/")[0];
        dependencies[name] = resolvePackageVersion(name, {
          searchFrom: pluginRoot(provider),
        });
      }
    }
  }
  return dependencies;
};

// The probe runs from the app with no package of its own, so protocol's
// release catalog check, which the device runs too, is bundled into it.
await buildHelper({
  config: false,
  entry: { "verify-server": path.join(packageRoot, "agent/verify-server.mjs") },
  outDir: path.join(packageRoot, "dist/agent"),
  format: ["esm"],
  dts: false,
  exports: false,
  deps: { alwaysBundle: ["@hot-updater/protocol"], onlyBundle: false },
});
await rm(outputRoot, { recursive: true, force: true });
// The plugins every provider's prebuilt server runs set its client-route
// policy, which the scaffold provisions, documents, and checks, and name the
// client plugins an app adds. Assembled on a database nothing reads here.
const prebuilt = assembleServer({
  database: { name: "memory", adapter: createMemoryAdapter() },
  plugins: [insights(), apiKeys(), remoteConfig()],
});
const clientAuth = clientAuthOf(prebuilt) ?? null;
const { clientPlugins } = prebuilt;
for (const provider of providers) {
  const root = pluginRoot(provider);
  const output = path.join(outputRoot, provider);
  await mkdir(output, { recursive: true });
  await cp(path.join(root, "agent"), output, { recursive: true });
  // COMMON.md is rendered during extraction, once the target runtime is known.
  for (const file of (await readdir(output)).filter((name) =>
    name.endsWith(".md"),
  )) {
    const source = path.join(output, file);
    await save(
      path.join(output, file),
      renderAgentInstructions(await readFile(source, "utf8"), {
        clientAuth,
        clientPlugins,
      }),
    );
  }
  await cp(
    path.join(packageRoot, "agent/COMMON.md"),
    path.join(output, "COMMON.md"),
  );
  const templateModule = await moduleAt(
    path.join(
      root,
      "iac",
      provider === "aws" ? "templates.ts" : "configTemplate.ts",
    ),
  );
  const scaffoldOf = (build) =>
    provider === "aws"
      ? templateModule.getConfigScaffold(build, {
          mode: "local",
          profile: null,
        })
      : templateModule.getConfigScaffold(build);
  for (const build of builds) {
    await save(
      path.join(output, "app", `hot-updater.config.${build}.ts`),
      `${scaffoldOf(build).text}\n`,
    );
  }
  // The credential helper's definition holds no build, so one serves every
  // build's config.
  await save(
    path.join(output, "app/hotUpdater.ts"),
    renderCredentialDefinition(scaffoldOf(builds[0]), builds[0]),
  );
  if (
    provider === "firebase" ||
    provider === "vercel" ||
    provider === "azure"
  ) {
    // Firestore and Cosmos DB have no migration tooling, and Vercel's
    // PostgreSQL takes the server's migrator, so the credential script runs
    // the migrator of the server definition it loaded: Cosmos DB's container
    // when it is missing, core's tables and settings and those of the
    // definition's plugins, over the definition's own database.
    await save(
      path.join(output, "app/migrate.ts"),
      `import { toolingTargetOf } from "@hot-updater/plugin-core";
import type { HotUpdaterAPI } from "@hot-updater/server";

/**
 * Creates the tables of core and the plugins \`hotUpdater\` runs where the
 * database keeps tables, or its store where it has one to prepare, and writes
 * their schema settings, which the database checks before its first read.
 */
export const migrate = async ({ database, plugins }: HotUpdaterAPI) => {
  if (database.createMigrator === undefined) {
    throw new Error(\`The \${database.name} database has no migrator.\`);
  }
  const result = await database
    .createMigrator(toolingTargetOf(plugins))
    .migrateToLatest({ updateSettings: true });
  await result.execute();
};
`,
    );
  }
  await cp(
    path.join(packageRoot, "agent", CLIENT_CREDENTIAL_SCRIPT),
    path.join(output, "app", CLIENT_CREDENTIAL_SCRIPT),
  );

  await cp(
    path.join(packageRoot, "dist/agent/verify-server.mjs"),
    path.join(output, "app/verify-server.mjs"),
  );

  const providerVersion = versions[`@hot-updater/${provider}`];
  const requirements = {};
  if (provider === "cloudflare") {
    await cp(path.join(root, "worker/dist"), path.join(output, "worker/dist"), {
      recursive: true,
    });
    await cp(
      path.join(root, "worker/migrations"),
      path.join(output, "worker/migrations"),
      { recursive: true },
    );
    const config = await json(path.join(root, "worker/wrangler.json"));
    config.name = placeholder("WORKER_NAME");
    config.account_id = placeholder("ACCOUNT_ID");
    config.d1_databases[0].database_id = placeholder("D1_DATABASE_ID");
    config.d1_databases[0].database_name = placeholder("D1_DATABASE_NAME");
    config.r2_buckets[0].bucket_name = placeholder("BUCKET_NAME");
    config.vars.ACCOUNT_ID = placeholder("ACCOUNT_ID");
    config.vars.BUCKET_NAME = placeholder("BUCKET_NAME");
    await save(path.join(output, "worker/wrangler.json"), config);
    await save(path.join(output, "worker/package.json"), {
      name: "hot-updater-worker",
      private: true,
      type: "module",
      scripts: {
        deploy: "wrangler deploy",
        migrations: "wrangler d1 migrations apply --remote",
      },
      devDependencies: {
        wrangler: resolvePackageVersion("wrangler", { searchFrom: root }),
      },
    });
    Object.assign(requirements, {
      workerName: null,
      accountId: null,
      d1DatabaseId: null,
      d1DatabaseName: null,
      bucketName: null,
    });
  } else if (provider === "supabase") {
    const functions = path.join(output, "supabase/functions/hot-updater-v1");
    await save(
      path.join(functions, "index.ts"),
      transformEnv(path.join(root, "supabase/edge-functions/index.ts"), {
        BUCKET_NAME: placeholder("BUCKET_NAME"),
        FUNCTION_NAME: "hot-updater-v1",
      }),
    );
    const { resolveEdgeFunctionDenoConfig } = await moduleAt(
      path.join(root, "dist/init/index.mjs"),
    );
    await save(
      path.join(functions, "deno.json"),
      await resolveEdgeFunctionDenoConfig(functions),
    );
    await cp(
      path.join(root, "supabase/migrations"),
      path.join(output, "supabase/migrations"),
      { recursive: true },
    );
    await save(
      path.join(output, "supabase/config.toml"),
      `project_id = "${placeholder("PROJECT_ID")}"\n\n[db.seed]\nenabled = false\n\n[functions.hot-updater-v1]\nverify_jwt = false\n`,
    );
    Object.assign(requirements, {
      projectId: null,
      bucketName: null,
      functionName: "hot-updater-v1",
    });
  } else if (provider === "aws") {
    const lambda = path.join(output, "lambda");
    await cp(path.join(root, "dist/lambda"), lambda, { recursive: true });
    const inputs = [
      "CLOUDFRONT_KEY_PAIR_ID",
      "DYNAMODB_REGION",
      "DYNAMODB_TABLE_NAME",
      "SSM_PARAMETER_NAME",
      "SSM_REGION",
      "S3_BUCKET_NAME",
    ];
    await save(
      path.join(lambda, "index.cjs"),
      transformEnv(path.join(lambda, "index.cjs"), {
        ...Object.fromEntries(inputs.map((name) => [name, placeholder(name)])),
        // Optional Insights overrides stay empty in the prebuilt agent
        // scaffold (no placeholder so doctor --scope scaffold never flags them).
        INSIGHTS_RAW_DAYS: "",
        INSIGHTS_DAILY_DAYS: "",
        INSIGHTS_HTTP_RESPONSE: "",
      }),
    );
    await save(path.join(lambda, "package.json"), {
      name: "hot-updater-edge",
      private: true,
      main: "index.cjs",
      engines: { node: "22" },
      dependencies: await runtimeDependencies(lambda, provider),
    });
    const cloudfront = await moduleAt(
      path.join(root, "iac/cloudfrontDistributionConfig.ts"),
    );
    const distribution = cloudfront.buildDistributionConfig({
      bucketName: placeholder("S3_BUCKET_NAME"),
      bucketDomain: placeholder("S3_REGIONAL_DOMAIN"),
      functionArn: placeholder("QUALIFIED_LAMBDA_ARN"),
      keyGroupId: placeholder("KEY_GROUP_ID"),
      oacId: placeholder("OAC_ID"),
      originRequestPolicyId: placeholder("ORIGIN_REQUEST_POLICY_ID"),
      releaseCatalogCachePolicyId: placeholder("CATALOG_CACHE_POLICY_ID"),
      sharedCachePolicyId: placeholder("CACHE_POLICY_ID"),
    });
    distribution.CallerReference = placeholder("CALLER_REFERENCE");
    await save(path.join(output, "cloudfront/distribution.json"), distribution);
    // Caches key on the headers the server's client-route policy reads.
    const clientHeaders = clientAuth?.varyHeaders ?? [];
    await save(path.join(output, "cloudfront/cache-policy.json"), {
      CachePolicyConfig: cloudfront.buildSharedCachePolicyConfig(clientHeaders),
    });
    await save(path.join(output, "cloudfront/catalog-cache-policy.json"), {
      CachePolicyConfig:
        cloudfront.buildReleaseCatalogCachePolicyConfig(clientHeaders),
    });
    await save(path.join(output, "cloudfront/origin-request-policy.json"), {
      OriginRequestPolicyConfig:
        cloudfront.buildOriginRequestPolicyConfig(clientHeaders),
    });
    const awsInputs = await moduleAt(path.join(root, "dist/init/index.mjs"));
    await save(
      path.join(output, "dynamodb/create-table.json"),
      awsInputs.buildDynamoDBCreateTableInput(
        placeholder("DYNAMODB_TABLE_NAME"),
      ),
    );
    await save(
      path.join(output, "dynamodb/enable-pitr.json"),
      awsInputs.buildDynamoDBBackupInput(placeholder("DYNAMODB_TABLE_NAME")),
    );
    await save(
      path.join(output, "dynamodb/enable-ttl.json"),
      awsInputs.buildDynamoDBTimeToLiveInput(
        placeholder("DYNAMODB_TABLE_NAME"),
      ),
    );
    await save(
      path.join(output, "dynamodb/schema-settings.json"),
      awsInputs.buildDynamoDBSchemaSettingsInput(
        placeholder("DYNAMODB_TABLE_NAME"),
      ),
    );
    await save(
      path.join(output, "iam/trust-policy.json"),
      awsInputs.LAMBDA_EDGE_TRUST_POLICY,
    );
    await save(
      path.join(output, "iam/dynamodb-policy.json"),
      awsInputs.buildDynamoDBPolicy(
        placeholder("DYNAMODB_REGION"),
        placeholder("ACCOUNT_ID"),
        placeholder("DYNAMODB_TABLE_NAME"),
      ),
    );
    await save(
      path.join(output, "iam/s3-policy.json"),
      awsInputs.buildS3Policy(placeholder("S3_BUCKET_NAME")),
    );
    await save(
      path.join(output, "iam/ssm-policy.json"),
      awsInputs.buildSsmPolicy(
        placeholder("SSM_REGION"),
        placeholder("ACCOUNT_ID"),
        placeholder("SSM_PARAMETER_PATH"),
      ),
    );
    // Keep the authoritative table, IAM and signing specifications available
    // alongside the deployment payload; these are reference code, not runners.
    for (const file of ["dynamodb.ts", "iam.ts", "ssm.ts"]) {
      await save(
        path.join(output, "reference", file),
        await readFile(path.join(root, "iac", file), "utf8"),
      );
    }
    Object.assign(requirements, {
      accountId: null,
      region: null,
      bucketName: null,
      tableName: null,
      lambdaName: null,
      roleName: null,
      roleArn: null,
      qualifiedLambdaArn: null,
      oacId: null,
      cachePolicyId: null,
      catalogCachePolicyId: null,
      originRequestPolicyId: null,
      distributionId: null,
      distributionCallerReference: null,
      publicKeyId: null,
      keyGroupId: null,
      ssmParameterName: null,
    });
  } else if (provider === "vercel") {
    // The Function init deploys, and the rewrite that serves it on every path.
    const vercel = path.join(output, "vercel");
    await cp(
      path.join(root, "dist/function/index.mjs"),
      path.join(vercel, "api/index.mjs"),
    );
    const { VERCEL_FUNCTION_CONFIG } = await moduleAt(
      path.join(root, "dist/init/index.mjs"),
    );
    await save(path.join(vercel, "vercel.json"), VERCEL_FUNCTION_CONFIG);
    Object.assign(requirements, {
      teamId: null,
      projectId: null,
      projectName: null,
      blobStoreId: null,
    });
  } else if (provider === "azure") {
    // The zip package init deploys to the Function App.
    const functionDir = path.join(output, "azure/function");
    for (const file of ["index.mjs", "host.json"]) {
      await save(
        path.join(functionDir, file),
        await readFile(path.join(root, "dist/functions", file), "utf8"),
      );
    }
    const { AZURE_FUNCTION_PACKAGE } = await moduleAt(
      path.join(root, "dist/init/index.mjs"),
    );
    await save(path.join(functionDir, "package.json"), AZURE_FUNCTION_PACKAGE);
    Object.assign(requirements, {
      subscriptionId: null,
      resourceGroup: null,
      location: null,
      storageAccount: null,
      cosmosAccount: null,
      functionApp: null,
    });
  } else if (provider === "firebase") {
    const firebase = path.join(output, "firebase");
    const { prepareFirebaseTemplate } = await moduleAt(
      path.join(root, "iac/prepareTemplate.ts"),
    );
    const prepared = await prepareFirebaseTemplate(
      path.join(root, "dist/firebase"),
    );
    try {
      await cp(prepared.tmpDir, firebase, { recursive: true });
    } finally {
      await prepared.removeTmpDir();
    }
    const functions = path.join(firebase, "functions");
    await save(
      path.join(functions, "index.cjs"),
      transformEnv(path.join(functions, "index.cjs"), {
        REGION: placeholder("REGION"),
        FIRESTORE_DATABASE_ID: placeholder("FIRESTORE_DATABASE_ID"),
      }),
    );
    // Indexes deploy to the database the function uses.
    const firebaseJson = await json(path.join(firebase, "firebase.json"));
    firebaseJson.firestore = {
      ...firebaseJson.firestore,
      database: placeholder("FIRESTORE_DATABASE_ID"),
    };
    await save(path.join(firebase, "firebase.json"), firebaseJson);
    const pkg = await json(path.join(functions, "package.json"));
    pkg.dependencies = await runtimeDependencies(functions, provider);
    await save(path.join(functions, "package.json"), pkg);
    await save(path.join(firebase, ".firebaserc"), {
      projects: { default: placeholder("PROJECT_ID") },
    });
    Object.assign(requirements, {
      projectId: null,
      region: null,
      databaseId: null,
      storageBucket: null,
    });
  }

  for (const upgrade of upgradeFiles)
    await save(path.join(output, "upgrades", upgrade.file), upgrade.content);
  await save(
    path.join(output, "upgrades/README.md"),
    renderInfrastructureUpgradeIndex(upgradeFiles),
  );
  const appPackages = {
    ...versions,
  };
  if (provider === "aws")
    appPackages["@aws-sdk/credential-providers"] = resolvePackageVersion(
      "@aws-sdk/credential-providers",
      { searchFrom: root },
    );
  if (provider === "vercel") {
    // migrate.ts reads the tables the definition's plugins need.
    appPackages["@hot-updater/plugin-core"] = (
      await json(path.join(repoRoot, "plugins/plugin-core/package.json"))
    ).version;
  }
  if (provider === "azure") {
    // migrate.ts reads the tables the definition's plugins need.
    appPackages["@hot-updater/plugin-core"] = (
      await json(path.join(repoRoot, "plugins/plugin-core/package.json"))
    ).version;
  }
  if (provider === "firebase") {
    appPackages["firebase-admin"] = resolvePackageVersion("firebase-admin", {
      searchFrom: root,
    });
    // migrate.ts reads the tables the definition's plugins need.
    appPackages["@hot-updater/plugin-core"] = (
      await json(path.join(repoRoot, "plugins/plugin-core/package.json"))
    ).version;
  }
  // The inputs the provider's init reads. Scaffold and `init --help` show
  // them before init has installed the provider package.
  const { initProvider } = await moduleAt(
    path.join(root, "dist/init/index.mjs"),
  );
  const inputs = Object.values(initProvider.inputs).map(
    ({ envKey, help, optional, requirementHint }) => ({
      envKey,
      help,
      ...(optional === undefined ? {} : { optional }),
      ...(requirementHint === undefined ? {} : { requirementHint }),
    }),
  );
  await save(path.join(output, "template.json"), {
    schemaVersion: 1,
    provider,
    cliVersion: versions["hot-updater"],
    providerVersion,
    serverVersion: versions["@hot-updater/server"],
    infrastructureGeneration: HOT_UPDATER_INFRASTRUCTURE_GENERATION,
    clientAuth,
    clientPlugins,
    inputs,
    packages: Object.fromEntries(
      Object.entries(appPackages).filter(
        ([name]) =>
          name === `@hot-updater/${provider}` ||
          !providers.some((item) => name === `@hot-updater/${item}`),
      ),
    ),
    requiredInputs: requirements,
    upgradeRequirements: INFRASTRUCTURE_UPDATES.map(({ version }) => version),
  });
}
