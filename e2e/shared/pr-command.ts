import { runnerCatalog } from "./catalog.ts";

const SLASH_RE = /(?:^|\r?\n)\s*\/e2e(?:[ \t]+([^\r\n]+))?/i;
const MENTION_RE = /(?:^|\s)@hot-updater-e2e[ \t]+e2e(?:[ \t]+([^\r\n]+))?/i;
const SAFE_TOKEN_RE = /^[a-zA-Z0-9][a-zA-Z0-9._,-]*$/;
const PLATFORMS = new Set(["ios", "android", "full"]);

export type ParsedPrE2eCommand = {
  platform: string;
  profile: string;
  target?: string;
  track?: string;
  scenario?: string;
  args: string[];
};

function stripQuotedAndFenced(body: string): string {
  const withoutFences = body.replace(/^```[\s\S]*?^```/gm, "");
  return withoutFences
    .split(/\r?\n/)
    .filter((line) => !/^\s*>/.test(line))
    .join("\n");
}

export function parsePrE2eCommand(
  body: string,
  catalog = runnerCatalog(),
): ParsedPrE2eCommand | null {
  const cleaned = stripQuotedAndFenced(body);
  const match = SLASH_RE.exec(cleaned) ?? MENTION_RE.exec(cleaned);
  if (!match) return null;

  const rawTokens = (match[1] ?? "").trim().split(/\s+/).filter(Boolean);
  let platform = "full";
  let profile = "standalone-kysely";
  let target: string | undefined;
  let track: string | undefined;
  let scenario: string | undefined;
  let platformSet = false;
  let profileSet = false;

  const takeValue = (
    flag: string,
    inline: string | undefined,
    index: number,
  ) => {
    const value = inline ?? rawTokens[index + 1];
    if (!value || !SAFE_TOKEN_RE.test(value)) {
      throw new Error(`Invalid value for ${flag}`);
    }
    return { value, advance: inline === undefined ? 1 : 0 };
  };

  const knownProfiles = new Set<string>(catalog.profiles);

  for (let i = 0; i < rawTokens.length; i += 1) {
    const token = rawTokens[i]!;
    const eqIndex = token.indexOf("=");
    const rawKey = (
      eqIndex >= 0 ? token.slice(0, eqIndex) : token
    ).toLowerCase();
    const inlineValue = eqIndex >= 0 ? token.slice(eqIndex + 1) : undefined;

    if (
      rawKey === "--platform" ||
      rawKey === "-platform" ||
      rawKey === "platform"
    ) {
      const next = takeValue(rawKey, inlineValue, i);
      platform = next.value.toLowerCase();
      platformSet = true;
      i += next.advance;
      continue;
    }
    if (
      rawKey === "--profile" ||
      rawKey === "-profile" ||
      rawKey === "profile"
    ) {
      const next = takeValue(rawKey, inlineValue, i);
      profile = next.value;
      profileSet = true;
      i += next.advance;
      continue;
    }
    if (rawKey === "--target" || rawKey === "-target" || rawKey === "target") {
      const next = takeValue(rawKey, inlineValue, i);
      target = next.value;
      i += next.advance;
      continue;
    }
    if (rawKey === "--track" || rawKey === "-track" || rawKey === "track") {
      const next = takeValue(rawKey, inlineValue, i);
      track = next.value.toLowerCase();
      i += next.advance;
      continue;
    }
    if (
      rawKey === "--scenario" ||
      rawKey === "-scenario" ||
      rawKey === "--scenarios" ||
      rawKey === "scenario"
    ) {
      const next = takeValue(rawKey, inlineValue, i);
      scenario = scenario ? `${scenario},${next.value}` : next.value;
      i += next.advance;
      continue;
    }

    if (token.startsWith("-")) {
      throw new Error(`Unknown option: ${token}`);
    }
    if (!SAFE_TOKEN_RE.test(token)) {
      throw new Error(`Invalid argument: ${token}`);
    }

    const lower = token.toLowerCase();
    const parts = lower.split(",");
    if (!platformSet && parts.every((part) => PLATFORMS.has(part))) {
      platform = lower;
      platformSet = true;
      continue;
    }
    if (
      !profileSet &&
      token.split(",").every((part) => knownProfiles.has(part))
    ) {
      profile = token;
      profileSet = true;
      continue;
    }
    throw new Error(`Unknown E2E argument: ${token}`);
  }

  const args = ["-platform", platform, "-profile", profile];
  if (target) args.push("-target", target);
  if (track) args.push("-track", track);
  if (scenario) args.push("-scenario", scenario);

  return { platform, profile, target, track, scenario, args };
}
