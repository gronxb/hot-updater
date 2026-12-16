import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { getWranglerLoginAuthToken } from "./getWranglerLoginAuthToken";

const tempDirs: string[] = [];

const createTempWranglerHome = (tomlContent?: string) => {
  const homeDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "hot-updater-wrangler-auth-"),
  );
  tempDirs.push(homeDir);

  const wranglerConfigDir = path.join(homeDir, ".wrangler", "config");
  fs.mkdirSync(wranglerConfigDir, { recursive: true });

  if (tomlContent !== undefined) {
    fs.writeFileSync(
      path.join(wranglerConfigDir, "default.toml"),
      tomlContent,
      "utf8",
    );
  }

  vi.spyOn(os, "homedir").mockReturnValue(homeDir);
  return homeDir;
};

describe("getWranglerLoginAuthToken", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("parses a valid Wrangler default.toml auth config", () => {
    createTempWranglerHome(
      [
        'oauth_token = "test-oauth-token"',
        'expiration_time = "2026-12-31T23:59:59.000Z"',
        'refresh_token = "test-refresh-token"',
        'scopes = ["account:read", "workers:write"]',
      ].join("\n"),
    );

    expect(getWranglerLoginAuthToken()).toEqual({
      oauth_token: "test-oauth-token",
      expiration_time: "2026-12-31T23:59:59.000Z",
      refresh_token: "test-refresh-token",
      scopes: ["account:read", "workers:write"],
    });
  });

  it("returns null when Wrangler default.toml is missing", () => {
    createTempWranglerHome();

    expect(getWranglerLoginAuthToken()).toBeNull();
  });

  it("does not allow prototype pollution via __proto__ key-path desynchronization (CVE-2026-63376)", () => {
    const pollutionKey = "__hotUpdaterTomlPolluted";
    createTempWranglerHome(
      [
        "[x.y]",
        "a = []",
        "[x.y.a.__proto__.__proto__]",
        `${pollutionKey} = "yes"`,
      ].join("\n"),
    );

    try {
      const result = getWranglerLoginAuthToken();
      expect(pollutionKey in {}).toBe(false);
      expect(result).toBeNull();
    } finally {
      delete (Object.prototype as Record<string, unknown>)[pollutionKey];
    }
  });

  it("rejects deeply nested TOML input exceeding the parser depth limit (CVE-2026-77465)", () => {
    const depth = 600;
    createTempWranglerHome(`a = ${"[".repeat(depth)}${"]".repeat(depth)}`);

    expect(getWranglerLoginAuthToken()).toBeNull();
  });
});
