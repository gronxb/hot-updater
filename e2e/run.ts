#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { runLocal } from "./local/prepare.ts";
import { selectDevice } from "./local/profile.ts";
import { parseMobileOptions, runMobile } from "./mobile/run.ts";
import { smokeScenario } from "./nitro-ui/provider.ts";
import { runNitroProviderScenarios, runNitro } from "./nitro-ui/run.ts";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const usage = `Usage: pnpm e2e --platform ios|android [--device <UDID|serial>]
                [--target <example>] [--scenario <name>]
                [--suite default|brownfield|nitro-ui] [--dry-run] [--list]

--target runs examples/<example> (one with an e2e.json); the default is v0.85.0.
--track brownfield is the brownfield target.

Local runs prepare standalone-kysely with PGlite, S3 storage, signing keys and the Release app.
--suite nitro-ui explicitly selects the Nitro UI cold-launch smoke test.
With no --device, exactly one booted device of the selected platform is required.
--prepared runs the same suite with a caller-provided provider and native build.
`;

export async function runE2e(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  runners: {
    mobile: typeof runMobile;
    local: typeof runLocal;
    nitro?: typeof runNitro;
    nitroProvider?: typeof runNitroProviderScenarios;
  } = { mobile: runMobile, local: runLocal },
): Promise<number> {
  const prepared = argv.includes("--prepared");
  if (argv.filter((arg) => arg === "--prepared").length > 1) {
    throw new Error("Duplicate argument: --prepared");
  }
  const forwarded = argv.filter((arg) => arg !== "--prepared");
  if (forwarded.includes("--help") || forwarded.includes("-h")) {
    console.log(usage);
    return 0;
  }
  const validated = parseMobileOptions(forwarded, env, prepared);
  if (validated.flags.has("--list")) {
    console.log(validated.scenarios.join("\n"));
    return 0;
  }
  const platform = validated.values.platform as "ios" | "android";
  const device = validated.values.device || undefined;
  const nitroTarget = validated.target.runtime === "nitro-ui";
  const profile = validated.values.profile;
  const smoke = nitroTarget && validated.scenarios.includes(smokeScenario);
  if (smoke && (prepared || !profile)) {
    if (validated.flags.has("--dry-run")) {
      console.log(
        JSON.stringify(
          {
            platform,
            target: validated.target.name,
            scenarios: validated.scenarios,
            prepared,
          },
          null,
          2,
        ),
      );
      return 0;
    }
    if (!prepared) {
      const output =
        platform === "ios"
          ? execFileSync(
              "xcrun",
              ["simctl", "list", "devices", "available", "--json"],
              { encoding: "utf8", env },
            )
          : execFileSync("adb", ["devices", "-l"], { encoding: "utf8", env });
      validated.values.device = selectDevice(platform, output, device);
    }
    return (runners.nitro ?? runNitro)(validated, prepared, env);
  }
  if (prepared && nitroTarget) {
    if (!profile)
      throw new Error(
        "Run a prepared Nitro UI suite with --profile <infrastructure> or HOT_UPDATER_E2E_PROFILE",
      );
    if (validated.flags.has("--dry-run")) return runners.mobile(forwarded, env);
    return (runners.nitroProvider ?? runNitroProviderScenarios)(
      forwarded,
      env,
      runners.mobile,
    );
  }
  if (prepared) return runners.mobile(forwarded, env);
  if (
    validated.values.profile &&
    validated.values.profile !== "standalone-kysely"
  ) {
    throw new Error(
      "Local E2E uses standalone-kysely. Use --prepared for an externally prepared profile.",
    );
  }
  if (forwarded.includes("--dry-run")) {
    console.log(
      JSON.stringify(
        {
          platform,
          device: device ?? "one booted device (resolved at execution)",
          profile: "standalone-kysely",
          target: validated.target.name,
          scenarios: validated.scenarios,
          preparation: [
            "workspace build",
            "local signing key",
            "native dependencies",
            "fingerprint",
            "Release build",
            "local S3 + PGlite",
            "mobile scenarios",
            "owned cleanup and file restore",
          ],
        },
        null,
        2,
      ),
    );
    return 0;
  }
  return runners.local(forwarded, repositoryRoot, platform, device, env);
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
