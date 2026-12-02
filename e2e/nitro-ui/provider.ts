import { createPublicKey, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { parseEnv } from "node:util";

import { localCommand } from "../local/prepare.ts";
import { publishedBin } from "../shared/published.ts";
import { REPOSITORY_ROOT } from "../shared/targets.ts";

export const smokeScenario = "nitro-ui-next-launch";

export function usesExternalNitroProvider(
  profile: string | undefined,
): boolean {
  if (profile === "nitro-ui")
    throw new Error(
      "Nitro UI is an example target. Select an infrastructure profile or run the explicit local smoke scenario.",
    );
  return Boolean(profile);
}

export async function readNitroProvider(env: NodeJS.ProcessEnv) {
  const file = env.HOT_UPDATER_E2E_ENV_TARGET_PATH;
  if (!file)
    throw new Error(
      "A prepared Nitro UI provider needs HOT_UPDATER_E2E_ENV_TARGET_PATH",
    );
  const providerEnv: NodeJS.ProcessEnv = {
    ...parseEnv(await fs.readFile(file, "utf8")),
    ...env,
  };
  const app = path.dirname(file);
  const url = providerEnv.HOT_UPDATER_APP_BASE_URL;
  if (!url)
    throw new Error("The prepared profile needs HOT_UPDATER_APP_BASE_URL");
  const parsed = new URL(url);
  if (
    !["https:", "http:"].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  )
    throw new Error(
      "Invalid Hot Updater client base URL in the prepared profile",
    );
  // The QA Android manifest permits cleartext only for this loopback host.
  // The bot may spell the same leased endpoint "localhost" in the dotenv.
  if (parsed.hostname === "localhost") parsed.hostname = "127.0.0.1";
  // A split setup worktree holds the provider's signing pair; a cold-launch
  // test passes only the public half to the app. Preserve unsigned profiles.
  const publicKeyFile = path.join(app, "keys/public-key.pem");
  const publicPem = await fs
    .readFile(publicKeyFile)
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
  const providerConfig = await fs.readFile(
    path.join(app, "hot-updater.config.ts"),
    "utf8",
  );
  if (
    providerConfig.includes("NITRO_QA_ADMIN_TOKEN") ||
    !providerConfig.includes("@hot-updater/nitro-ui/adapter")
  )
    throw new Error(
      "The bot did not materialize the requested provider's Hot Updater configuration",
    );
  return {
    app,
    file,
    env: providerEnv,
    providerConfig,
    baseUrl: parsed.href.replace(/\/$/, ""),
    publicKey: publicPem
      ? createPublicKey(publicPem)
          .export({ format: "der", type: "spki" })
          .toString("base64")
      : undefined,
  };
}

export type NitroProvider = Awaited<ReturnType<typeof readNitroProvider>>;

/** The two channels created for this call are distinct even across split jobs/retries. */
export function nitroRunChannels() {
  const channel = `nitro-qa-${randomUUID()}`;
  return { channel, preview: `${channel}-preview` };
}

/** Resolve a profile config's workspace plugins as Node does for the target app. */
export async function linkProviderPackages(app: string, config?: string) {
  const sourceText =
    config ??
    (await fs.readFile(path.join(app, "hot-updater.config.ts"), "utf8"));
  const imports = new Set(
    [
      ...sourceText.matchAll(/["']((?:@[\w.-]+\/)?[\w.-]+)(?:\/[^"']*)?["']/g),
    ].map((match) => match[1]),
  );
  async function link(name: string, source: string) {
    const target = path.join(app, "node_modules", name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    try {
      await fs.symlink(source, target, "dir");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  // AWS and Firebase profiles also import their provider SDK directly.
  // Resolve the exact workspace-installed copy used by that provider.
  const providerDependencies = {
    "@aws-sdk/credential-provider-sso":
      "plugins/aws/node_modules/@aws-sdk/credential-providers",
    "firebase-admin": "plugins/firebase",
  };
  for (const [name, owner] of Object.entries(providerDependencies)) {
    if (!imports.has(name)) continue;
    const parent = await fs.realpath(
      path.join(REPOSITORY_ROOT, owner, "package.json"),
    );
    const resolve = createRequire(parent).resolve;
    const packageDir = resolve
      .paths(name)
      ?.map((dir) => path.join(dir, name))
      .find((dir) => existsSync(path.join(dir, "package.json")));
    if (!packageDir)
      throw new Error(
        `Install the checkout's provider package to resolve ${name}`,
      );
    await link(name, await fs.realpath(packageDir));
  }
  for (const workspace of ["packages", "plugins"]) {
    const root = path.join(REPOSITORY_ROOT, workspace);
    for (const dir of await fs.readdir(root, { withFileTypes: true })) {
      if (!dir.isDirectory()) continue;
      const source = path.join(root, dir.name);
      const manifest = await fs
        .readFile(path.join(source, "package.json"), "utf8")
        .catch((error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return undefined;
          throw error;
        });
      if (!manifest) continue;
      const { name, private: isPrivate } = JSON.parse(manifest) as {
        name: string;
        private?: boolean;
      };
      // Keep the example's packed client and core that Nitrogen prepared.
      if (
        isPrivate ||
        !imports.has(name) ||
        name === "@hot-updater/nitro-ui" ||
        name === "@hot-updater/native-core"
      )
        continue;
      await link(name, source);
    }
  }
}

export async function installProviderConfig(
  app: string,
  provider: NitroProvider,
): Promise<NodeJS.ProcessEnv> {
  await linkProviderPackages(app, provider.providerConfig);
  // The shared scenarios deliberately edit env, signing keys and adapter
  // options. The split setup worktree and sibling devices must keep theirs.
  const envPath = path.join(app, ".env.hotupdater");
  await fs.copyFile(provider.file, envPath);
  await fs.chmod(envPath, 0o600);
  try {
    await fs.copyFile(
      path.join(provider.app, "fingerprint.json"),
      path.join(app, "fingerprint.json"),
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (provider.publicKey) {
    const keys = path.join(app, "keys");
    await fs.mkdir(keys, { mode: 0o700, recursive: true });
    for (const name of ["private-key.pem", "public-key.pem"]) {
      await fs.copyFile(
        path.join(provider.app, "keys", name),
        path.join(keys, name),
      );
      await fs.chmod(path.join(keys, name), 0o600);
    }
  }
  await fs.writeFile(
    path.join(app, "hot-updater.config.ts"),
    provider.providerConfig,
  );
  return {
    ...provider.env,
    HOT_UPDATER_E2E_ENV_TARGET_PATH: envPath,
    HOT_UPDATER_E2E_EXAMPLE_DIR: app,
  };
}

/** Apply the same native inputs when the provider and example live in distinct worktrees. */
export async function prepareNitroProvider(
  app: string,
  provider: NitroProvider,
  signal?: AbortSignal,
) {
  const env = await installProviderConfig(app, provider);
  const cli = publishedBin("hot-updater", "hot-updater", app);
  if (provider.publicKey) {
    await localCommand(
      process.execPath,
      [cli, "keys", "export-public", "--yes"],
      { cwd: app, env, signal, capture: true },
    );
  }
  const recorded = await fs
    .stat(path.join(app, "fingerprint.json"))
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
  if (!recorded) {
    const config = path.join(app, "hot-updater.config.ts");
    const original = path.join(app, "qa-provider-source.config.ts");
    await fs.rename(config, original);
    try {
      await fs.writeFile(
        config,
        `import provider from "./qa-provider-source.config";
export default (options) => ({ ...(typeof provider === "function" ? provider(options) : provider), updateStrategy: "fingerprint" });
`,
      );
      await localCommand(process.execPath, [cli, "fingerprint", "create"], {
        cwd: app,
        env,
        signal,
      });
    } finally {
      await fs.rename(original, config);
    }
  }
  return env;
}
