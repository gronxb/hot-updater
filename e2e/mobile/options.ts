import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";

import { smokeScenario } from "../nitro-ui/provider.ts";
import { listScenarioNames } from "../shared/scenarios.ts";
import { loadE2eTarget, resolveE2eTargetName } from "../shared/targets.ts";

const require = createRequire(import.meta.url);

function targetScenarios(
  target: ReturnType<typeof loadE2eTarget>,
  suite?: string,
): readonly string[] {
  if (target.runtime === "nitro-ui" && suite === "nitro-ui") {
    return JSON.parse(
      readFileSync(
        new URL("../nitro-ui/scenario-names.json", import.meta.url),
        "utf8",
      ),
    );
  }
  if (
    target.runtime === "nitro-ui" &&
    suite &&
    suite !== "default" &&
    suite !== target.suite
  )
    throw new Error(`Unknown E2E suite for ${target.name}: ${suite}`);
  return listScenarioNames(suite ?? target.suite);
}

export function parseMobileOptions(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  requireDevice = true,
) {
  const values: Record<string, string> = {};
  const scenarios = (env.HOT_UPDATER_E2E_SCENARIOS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const flags = new Set<string>();
  const valueFlags = [
    "platform",
    "device",
    "session",
    "run-id",
    "head-sha",
    "profile",
    "profile-service",
    "results-dir",
    "suite",
    "scenario",
    "target",
    "track",
  ];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") continue;
    if (["--dry-run", "--list", "--help", "-h"].includes(arg)) {
      flags.add(arg === "-h" ? "--help" : arg);
      continue;
    }
    const key = arg?.startsWith("--") ? arg.slice(2) : "";
    if (!valueFlags.includes(key)) throw new Error(`Unknown argument: ${arg}`);
    const value = argv[++i];
    if (!value || value.startsWith("--"))
      throw new Error(`Missing value for ${arg}`);
    if (key === "scenario") scenarios.push(value);
    else if (Object.hasOwn(values, key))
      throw new Error(`Duplicate argument: ${arg}`);
    else values[key] = value;
  }
  const target = loadE2eTarget(
    resolveE2eTargetName({ target: values.target, track: values.track }, env),
  );
  const preparedProfile = env.HOT_UPDATER_E2E_PROFILE;
  if (preparedProfile && values.profile && preparedProfile !== values.profile) {
    throw new Error(
      "The requested profile differs from the prepared profile in HOT_UPDATER_E2E_PROFILE",
    );
  }
  if (preparedProfile) values.profile ??= preparedProfile;
  if (flags.has("--list"))
    return {
      values,
      flags,
      scenarios: [...targetScenarios(target, values.suite)],
      target,
    };
  if (flags.has("--help")) return { values, flags, scenarios, target };
  if (values.platform !== "ios" && values.platform !== "android")
    throw new Error("--platform must be ios or android");
  if (scenarios.length && values.suite)
    throw new Error("Use either --suite or --scenario, not both");
  const selected = scenarios.length
    ? scenarios
    : [...targetScenarios(target, values.suite)];
  const known = new Set(targetScenarios(target, values.suite));
  if (target.runtime === "nitro-ui") {
    known.add(smokeScenario);
    if (selected.includes(smokeScenario) && selected.length !== 1) {
      throw new Error(
        "Run Nitro UI cold-launch smoke separately from the shared provider scenarios.",
      );
    }
  }
  if (new Set(selected).size !== selected.length)
    throw new Error("Duplicate scenarios are not allowed");
  for (const name of selected)
    if (!known.has(name))
      throw new Error(
        `Unknown scenario for the ${target.name} target: ${name}`,
      );
  values.device ??=
    env.HOT_UPDATER_E2E_DEVICE_ID ??
    (values.platform === "android"
      ? (env.HOT_UPDATER_E2E_ANDROID_SERIAL ?? env.ANDROID_SERIAL)
      : undefined) ??
    "";
  if (
    (!values.device && requireDevice) ||
    (requireDevice &&
      values.device &&
      values.platform === "ios" &&
      !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(
        values.device,
      ))
  ) {
    throw new Error(
      "--device must identify an explicitly leased device (iOS requires a UDID)",
    );
  }
  return { values, flags, scenarios: selected, target };
}

/** The CLI entry the installed `e2e` package declares in its `bin` field. */
export function resolveE2eCli(): string {
  let directory = path.dirname(require.resolve("e2e"));
  for (;;) {
    const manifest = path.join(directory, "package.json");
    if (existsSync(manifest)) {
      const pkg = JSON.parse(readFileSync(manifest, "utf8")) as {
        name?: string;
        bin?: Record<string, string>;
      };
      if (pkg.name === "e2e" && pkg.bin?.e2e)
        return path.resolve(directory, pkg.bin.e2e);
    }
    const parent = path.dirname(directory);
    if (parent === directory)
      throw new Error("The installed e2e package declares no CLI");
    directory = parent;
  }
}

export async function freePort(): Promise<string> {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address() as net.AddressInfo;
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return String(address.port);
}
