import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  parseCiProfileSecret,
  prepareCiProfile,
  profileSecretEnvName,
} from "./ci-profile.ts";

describe("ci-profile", () => {
  it("maps profile names to GitHub secret env names", () => {
    expect(profileSecretEnvName("aws")).toBe("E2E_PROFILE_AWS");
    expect(profileSecretEnvName("standalone-drizzle")).toBe(
      "E2E_PROFILE_STANDALONE_DRIZZLE",
    );
    expect(profileSecretEnvName("cloudflare")).toBe("E2E_PROFILE_CLOUDFLARE");
  });

  it("parses both plain dotenv and JSON secret payloads", () => {
    expect(parseCiProfileSecret("FOO=bar\nBAZ=1")).toEqual({
      env: "FOO=bar\nBAZ=1",
    });
    expect(
      parseCiProfileSecret(
        JSON.stringify({
          text: "HOT_UPDATER_API_KEY=abc",
          hotUpdaterConfigText: "export default {};",
          files: { "creds/sa.json": '{"ok":true}' },
          serviceCommand: "pnpm start",
          serviceWorkdir: "examples-server/hono-drizzle",
        }),
      ),
    ).toEqual({
      env: "HOT_UPDATER_API_KEY=abc",
      hotUpdaterConfig: "export default {};",
      files: { "creds/sa.json": '{"ok":true}' },
      serviceEnv: undefined,
      serviceCommand: "pnpm start",
      serviceWorkdir: "examples-server/hono-drizzle",
      serviceCleanupCommand: undefined,
      serviceReadyUrl: undefined,
      preRunCommand: undefined,
    });
  });

  it("writes profile files, signing keys, and rejects path traversal", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "hu-ci-prof-test-"));
    const appDir = "examples/v0.85.0";
    await fs.mkdir(path.join(root, appDir), { recursive: true });
    try {
      const prepared = await prepareCiProfile({
        root,
        appDir,
        profile: "firebase",
        config: {
          env: "FIREBASE_PROJECT_ID=demo",
          files: { "firebase-sa.json": '{"type":"service_account"}' },
        },
        baseEnv: {},
      });
      try {
        expect(prepared.env.HOT_UPDATER_E2E_PROFILE).toBe("firebase");
        expect(
          await fs.readFile(path.join(root, appDir, ".env.hotupdater"), "utf8"),
        ).toContain("FIREBASE_PROJECT_ID=demo");
        expect(
          await fs.readFile(
            path.join(root, appDir, "firebase-sa.json"),
            "utf8",
          ),
        ).toBe('{"type":"service_account"}');
        expect(
          await fs.readFile(
            path.join(root, appDir, "keys/public-key.pem"),
            "utf8",
          ),
        ).toContain("BEGIN PUBLIC KEY");
      } finally {
        await prepared.cleanup();
      }

      await expect(
        prepareCiProfile({
          root,
          appDir,
          profile: "firebase",
          config: {
            env: "A=1",
            files: { "../../escape.txt": "nope" },
          },
          baseEnv: {},
        }),
      ).rejects.toThrow("escapes app directory");
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
