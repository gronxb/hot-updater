#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { bootLocalDevice, listLocalDevices } from "./local/devices.ts";
import { runLocal } from "./local/prepare.ts";
import { parseMobileOptions, runMobile } from "./mobile/run.ts";
import { smokeScenario } from "./nitro-ui/provider.ts";
import { runNitroProviderScenarios, runNitro } from "./nitro-ui/run.ts";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const usage = `Usage: pnpm e2e --platform ios|android [--device <ID|name>]
                [--target <example>] [--scenario <name>]
                [--suite default|brownfield|nitro-ui] [--dry-run] [--list]
       pnpm e2e --devices

--target runs examples/<example> (one with an e2e.json); the default is v0.85.0.
--track brownfield is the brownfield target.

Local runs prepare standalone-kysely with PGlite, S3 storage, signing keys and the Release app.
--suite nitro-ui explicitly selects the Nitro UI cold-launch smoke test.
Local mode selects the only booted free device, or boots the only free device if none are booted.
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
  const args = argv.filter((arg) => arg !== "--");
  if (args.length === 1 && args[0] === "--devices") {
    await listLocalDevices(env);
    return 0;
  }
  const prepared = argv.includes("--prepared");
  if (argv.filter((arg) => arg === "--prepared").length > 1) {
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
      validated.values.device = await bootLocalDevice(
        platform,
        device,
        env,
        AbortSignal.timeout(150_000),
      );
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
          device: device ?? "resolved at execution",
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
