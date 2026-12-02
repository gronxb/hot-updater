import { generateKeyPairSync } from "node:crypto";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import {
  installProviderConfig,
  linkProviderPackages,
  nitroRunChannels,
  readNitroProvider,
} from "./provider.ts";

async function profile() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "nitro-provider-"));
  onTestFinished(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, ".env.hotupdater");
  const config =
    'import {nitroUI} from "@hot-updater/nitro-ui/adapter";\nimport {standaloneRepository} from "@hot-updater/standalone";';
  await fs.writeFile(
    file,
    "HOT_UPDATER_APP_BASE_URL=http://localhost:3000/hot-updater\nHOT_UPDATER_ADMIN_TOKEN=test-admin\n",
  );
  await fs.writeFile(path.join(root, "hot-updater.config.ts"), config);
  return {
    root,
    config,
    env: {
      HOT_UPDATER_E2E_ENV_TARGET_PATH: file,
      HOT_UPDATER_APP_BASE_URL: "http://localhost:3001/hot-updater",
    },
  };
}

describe("Nitro UI provider-backed runs", () => {
  it("keeps shard overrides and gives each scenario its own config, env and signing keys", async () => {
    const { root, config, env } = await profile();
    const { publicKey, privateKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    await fs.mkdir(path.join(root, "keys"));
    await fs.writeFile(path.join(root, "keys/public-key.pem"), publicKey);
    await fs.writeFile(path.join(root, "keys/private-key.pem"), privateKey);
    const source = await readNitroProvider(env);
    expect(source.baseUrl).toBe("http://127.0.0.1:3001/hot-updater");
    expect(source.publicKey).toBe(publicKey.replace(/-----[^-]+-----|\s/g, ""));
    const scratch = path.join(root, "scratch");
    await fs.mkdir(scratch);
    const local = await installProviderConfig(scratch, source);
    expect(local.HOT_UPDATER_E2E_ENV_TARGET_PATH).toBe(
      path.join(scratch, ".env.hotupdater"),
    );
    expect(
      await fs.readFile(path.join(scratch, "hot-updater.config.ts"), "utf8"),
    ).toBe(config);
    await fs.writeFile(
      path.join(scratch, "keys/private-key.pem"),
      "intentionally replaced by foreign-key fixture",
    );
    expect(
      await fs.readFile(path.join(root, "keys/private-key.pem"), "utf8"),
    ).toBe(privateKey);
    expect(
      await fs.stat(path.join(scratch, "node_modules/@hot-updater/standalone")),
    ).toBeDefined();
    expect(nitroRunChannels().preview).not.toBe(nitroRunChannels().preview);
  });

  it("resolves the real third-party SDK imports that cloud profiles use", async () => {
    const { root } = await profile();
    const modules = ["firebase-admin/app", "@aws-sdk/credential-provider-sso"];
    await linkProviderPackages(
      root,
      modules.map((id) => `import "${id}";`).join("\n"),
    );
    const resolve = createRequire(path.join(root, "package.json")).resolve;
    for (const name of modules) expect(resolve(name)).toBeTruthy();
  });

  it("refuses the in-memory fixture under a real provider label", async () => {
    const { root, env } = await profile();
    await fs.writeFile(
      path.join(root, "hot-updater.config.ts"),
      'import {nitroUI} from "@hot-updater/nitro-ui/adapter"; const admin="NITRO_QA_ADMIN_TOKEN";',
    );
    await expect(readNitroProvider(env)).rejects.toThrow("did not materialize");
  });
});
