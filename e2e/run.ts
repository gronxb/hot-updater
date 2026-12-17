#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { listLocalDevices } from "./local/devices.ts";
import { nitroSmokeTargetName, otaTargetName } from "./mobile/context.ts";
import { parseMobileOptions, resolveE2eCli } from "./mobile/options.ts";
import { smokeScenario } from "./nitro-ui/provider.ts";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const usage = `Usage: pnpm e2e --platform ios|android [--device <ID|name>]
                [--target <example>] [--scenario <name>]
                [--suite default|brownfield|nitro-ui] [--dry-run] [--list]
       pnpm e2e --devices

--target runs examples/<example> (one with an e2e.json); the default is v0.85.0.
--track brownfield is the brownfield target.

Local runs prepare standalone-kysely with PGlite, local S3 storage, signing keys,
and the Release app through the root e2e.config.ts.
--suite nitro-ui explicitly selects the Nitro UI cold-launch smoke test.
Local mode selects the only booted free device, or boots the only free device if none are booted.
--prepared runs against a caller-provided profile and native build (HOT_UPDATER_E2E_PROFILE).
`;

export type SdkRunner = (
  args: string[],
  env: NodeJS.ProcessEnv,
) => Promise<number> | number;

function defaultSdkRunner(args: string[], env: NodeJS.ProcessEnv): number {
  const result = spawnSync(process.execPath, [resolveE2eCli(), ...args], {
    cwd: repositoryRoot,
    env,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

export async function runE2e(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  runSdk: SdkRunner = defaultSdkRunner,
): Promise<number> {
  const args = argv.filter((arg) => arg !== "--");
  if (args.length === 1 && args[0] === "--devices") {
    await listLocalDevices(env);
    return 0;
  }
  const prepared = args.includes("--prepared");
  if (args.filter((arg) => arg === "--prepared").length > 1) {
    throw new Error("Duplicate argument: --prepared");
  }
  const forwarded = args.filter((arg) => arg !== "--prepared");
  if (forwarded.includes("--help") || forwarded.includes("-h")) {
    console.log(usage);
    return 0;
  }
  const validated = parseMobileOptions(forwarded, env, prepared);
  if (validated.flags.has("--list")) {
    console.log(validated.scenarios.join("\n"));
    return 0;
  }
  const { platform } = validated.values;
  if (platform !== "ios" && platform !== "android")
    throw new Error("--platform must be ios or android");
  const device = validated.values.device || undefined;
  const nitroTarget = validated.target.runtime === "nitro-ui";
  const smoke = nitroTarget && validated.scenarios.includes(smokeScenario);
  const profile =
    validated.values.profile ??
    (prepared ? env.HOT_UPDATER_E2E_PROFILE : undefined) ??
    (smoke ? "local-fixture" : "standalone-kysely");

  if (!prepared && !smoke && profile !== "standalone-kysely") {
    throw new Error(
      "Local E2E uses standalone-kysely. Use --prepared for an externally prepared profile.",
    );
  }
  if (prepared && !smoke && !profile) {
    throw new Error(
      "Run a prepared suite with --profile <infrastructure> or HOT_UPDATER_E2E_PROFILE",
    );
  }

  const sdkTarget = smoke
    ? nitroSmokeTargetName(platform)
    : otaTargetName(validated.target.name, profile, platform);

  if (validated.flags.has("--dry-run")) {
    console.log(
      JSON.stringify(
        {
          platform,
          device: device ?? "resolved at execution",
          profile,
          target: validated.target.name,
          sdkTarget,
          scenarios: validated.scenarios,
          prepared,
        },
        null,
        2,
      ),
    );
    return 0;
  }

  const runId = validated.values["run-id"] ?? randomUUID();
  const output = path.resolve(
    repositoryRoot,
    validated.values["results-dir"] ??
      path.join("e2e/results/runs", runId, sdkTarget),
  );
  const pattern =
    "^(" +
    validated.scenarios.map((s) => s.replaceAll(".", "\\.")).join("|") +
    ")$";

  const childEnv: NodeJS.ProcessEnv = {
    ...env,
    HOT_UPDATER_E2E_SCENARIOS: validated.scenarios.join(","),
    ...(device
      ? platform === "ios"
        ? { E2E_IOS_DEVICE: device }
        : { E2E_ANDROID_DEVICE: device }
      : {}),
    ...(prepared ? { HOT_UPDATER_E2E_PROFILE: profile } : {}),
    ...(validated.values["profile-service"]
      ? { HOT_UPDATER_E2E_PROFILE_SERVICE: validated.values["profile-service"] }
      : {}),
  };

  return runSdk(
    [
      "run",
      "--target",
      sdkTarget,
      "--output",
      output,
      "--grep",
      pattern,
      "--max-failures",
      String(validated.scenarios.length),
    ],
    childEnv,
  );
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  runE2e(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    },
  );
}
