import { describe, expect, it } from "vitest";

import { parsePrE2eCommand } from "./pr-command.ts";
import { parseVerify, planVerify } from "./verify.ts";

describe("parsePrE2eCommand", () => {
  it("defaults bare /e2e to full standalone-kysely", () => {
    const parsed = parsePrE2eCommand("/e2e");
    expect(parsed).toEqual({
      platform: "full",
      profile: "standalone-kysely",
      target: undefined,
      track: undefined,
      scenario: undefined,
      args: ["-platform", "full", "-profile", "standalone-kysely"],
    });
    expect(planVerify(parseVerify(parsed!.args)).map((c) => c.target)).toEqual([
      "v0.85.0-standalone-kysely-ios",
      "v0.85.0-standalone-kysely-android",
    ]);
  });

  it("parses positional profile and platform shorthands", () => {
    expect(parsePrE2eCommand("/e2e aws")).toMatchObject({
      platform: "full",
      profile: "aws",
    });
    expect(parsePrE2eCommand("/e2e ios cloudflare")).toMatchObject({
      platform: "ios",
      profile: "cloudflare",
    });
    expect(parsePrE2eCommand("/e2e android")).toMatchObject({
      platform: "android",
      profile: "standalone-kysely",
    });
  });

  it("supports legacy @hot-updater-e2e e2e syntax and named flags", () => {
    const parsed = parsePrE2eCommand(
      "@hot-updater-e2e e2e ios supabase --target nitro-ui --scenario release-ota-recovery",
    );
    expect(parsed).toMatchObject({
      platform: "ios",
      profile: "supabase",
      target: "nitro-ui",
      scenario: "release-ota-recovery",
    });
    expect(planVerify(parseVerify(parsed!.args))).toEqual([
      {
        example: "nitro-ui",
        platform: "ios",
        target: "nitro-ui-supabase-ios",
        profile: "supabase",
        scenarios: ["release-ota-recovery"],
      },
    ]);
  });

  it("ignores non-command, quoted, and fenced comments and rejects unsafe or unknown arguments", () => {
    expect(parsePrE2eCommand("LGTM! Looks great.")).toBeNull();
    expect(parsePrE2eCommand("> /e2e aws")).toBeNull();
    expect(
      parsePrE2eCommand("Example usage:\n```bash\n/e2e aws\n```"),
    ).toBeNull();
    expect(() => parsePrE2eCommand("/e2e $(whoami)")).toThrow();
    expect(() => parsePrE2eCommand("/e2e unknown-profile")).toThrow();
  });
});
