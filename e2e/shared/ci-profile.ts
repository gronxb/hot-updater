import { generateKeyPairSync, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export type CiProfileConfig = {
  env: string;
  hotUpdaterConfig?: string;
  files?: Record<string, string>;
  serviceEnv?: string;
  serviceCommand?: string;
  serviceWorkdir?: string;
  serviceCleanupCommand?: string;
  serviceReadyUrl?: string;
  preRunCommand?: string;
};

export function profileSecretEnvName(profile: string): string {
  return (
    "E2E_PROFILE_" +
    profile
      .toUpperCase()
      .replaceAll(/[^A-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
  );
}

export function parseCiProfileSecret(raw: string): CiProfileConfig {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("Profile secret payload is empty");
  }
  if (trimmed.startsWith("{")) {
    const parsed = JSON.parse(trimmed) as Partial<CiProfileConfig> & {
      text?: string;
      hotUpdaterConfigText?: string | null;
      serviceEnvText?: string | null;
    };
    const envText = parsed.env ?? parsed.text;
    if (typeof envText !== "string" || !envText.trim()) {
      throw new Error(
        'JSON profile secret must include a non-empty "env" (or "text") string',
      );
    }
    const files: Record<string, string> = {};
    if (parsed.files) {
      if (typeof parsed.files !== "object" || Array.isArray(parsed.files)) {
        throw new Error('JSON profile secret "files" must be an object');
      }
      for (const [relPath, content] of Object.entries(parsed.files)) {
        if (typeof content !== "string") {
          throw new Error(`Invalid file content for ${relPath}`);
        }
        files[relPath] = content;
      }
    }
    return {
      env: envText,
      hotUpdaterConfig:
        parsed.hotUpdaterConfig ?? parsed.hotUpdaterConfigText ?? undefined,
      files: Object.keys(files).length > 0 ? files : undefined,
      serviceEnv: parsed.serviceEnv ?? parsed.serviceEnvText ?? undefined,
      serviceCommand: parsed.serviceCommand ?? undefined,
      serviceWorkdir: parsed.serviceWorkdir ?? undefined,
      serviceCleanupCommand: parsed.serviceCleanupCommand ?? undefined,
      serviceReadyUrl: parsed.serviceReadyUrl ?? undefined,
      preRunCommand: parsed.preRunCommand ?? undefined,
    };
  }
  return { env: trimmed };
}

function safeRelativePath(baseDir: string, relativePath: string): string {
  if (
    !relativePath ||
    path.isAbsolute(relativePath) ||
    relativePath.includes("\0")
  ) {
    throw new Error(`Invalid profile file path: ${relativePath}`);
  }
  const root = path.resolve(baseDir);
  const resolved = path.resolve(root, relativePath);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error(`Profile file escapes app directory: ${relativePath}`);
  }
  return resolved;
}

export async function prepareCiProfile(options: {
  root: string;
  appDir: string;
  profile: string;
  config: CiProfileConfig;
  baseEnv: NodeJS.ProcessEnv;
}): Promise<{
  env: NodeJS.ProcessEnv;
  serviceDescriptorPath?: string;
  preRunCommand?: string;
  cleanup: () => Promise<void>;
}> {
  const runId = randomUUID();
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "hu-ci-profile-"));
  const appPath = path.resolve(options.root, options.appDir);
  const envTargetPath = path.join(appPath, ".env.hotupdater");

  const writtenFiles: string[] = [envTargetPath];
  await fs.writeFile(envTargetPath, options.config.env + "\n", { mode: 0o600 });

  if (options.config.hotUpdaterConfig) {
    const configPath = path.join(appPath, "hot-updater.config.ts");
    await fs.writeFile(configPath, options.config.hotUpdaterConfig, {
      mode: 0o600,
    });
    writtenFiles.push(configPath);
  }

  if (options.config.files) {
    for (const [relPath, content] of Object.entries(options.config.files)) {
      const target = safeRelativePath(appPath, relPath);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, content, { mode: 0o600 });
      writtenFiles.push(target);
    }
  }

  const keyPair = generateKeyPairSync("rsa", {
    modulusLength: 4096,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  await fs.mkdir(path.join(appPath, "keys"), { recursive: true });
  const privateKeyPath = path.join(appPath, "keys", "private-key.pem");
  const publicKeyPath = path.join(appPath, "keys", "public-key.pem");
  await fs.writeFile(privateKeyPath, keyPair.privateKey, { mode: 0o600 });
  await fs.writeFile(publicKeyPath, keyPair.publicKey, { mode: 0o644 });
  writtenFiles.push(privateKeyPath, publicKeyPath);

  let serviceDescriptorPath: string | undefined;
  if (options.config.serviceCommand) {
    const workdir = options.config.serviceWorkdir
      ? safeRelativePath(options.root, options.config.serviceWorkdir)
      : options.root;
    let serviceEnvPath: string | undefined;
    if (options.config.serviceEnv) {
      serviceEnvPath = path.join(tempDir, "service.env");
      await fs.writeFile(serviceEnvPath, options.config.serviceEnv + "\n", {
        mode: 0o600,
      });
    }
    serviceDescriptorPath = path.join(tempDir, "service.json");
    await fs.writeFile(
      serviceDescriptorPath,
      JSON.stringify({
        cwd: workdir,
        envPath: serviceEnvPath,
        command: options.config.serviceCommand,
        cleanupCommand: options.config.serviceCleanupCommand,
        readyUrl: options.config.serviceReadyUrl,
      }),
      { mode: 0o600 },
    );
  }

  const env: NodeJS.ProcessEnv = {
    ...options.baseEnv,
    HOT_UPDATER_E2E_PROFILE: options.profile,
    HOT_UPDATER_E2E_ENV_TARGET_PATH: envTargetPath,
    HOT_UPDATER_E2E_PROVIDER_NAMESPACE: `hot-updater-e2e/${runId}`,
    HOT_UPDATER_E2E_CHANNEL_NAMESPACE: `ci-${runId}`,
    ...(serviceDescriptorPath
      ? { HOT_UPDATER_E2E_PROFILE_SERVICE: serviceDescriptorPath }
      : {}),
  };

  return {
    env,
    serviceDescriptorPath,
    preRunCommand: options.config.preRunCommand,
    cleanup: async () => {
      await Promise.allSettled([
        fs.rm(tempDir, { recursive: true, force: true }),
        ...writtenFiles.map((file) => fs.rm(file, { force: true })),
      ]);
    },
  };
}
