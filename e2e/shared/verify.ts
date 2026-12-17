import { parseArgs } from "node:util";

import { otaTargetName } from "../mobile/context.ts";
import { runnerCatalog } from "./catalog.ts";

export function parseVerify(argv: string[]) {
  const { values } = parseArgs({
    args: argv.map((arg) => (/^-[a-z]/.test(arg) ? "-" + arg : arg)),
    options: {
      target: { type: "string" },
      profile: { type: "string", default: "standalone-kysely" },
      platform: { type: "string", default: "full" },
      track: { type: "string" },
      scenario: { type: "string", multiple: true },
      "env-target": { type: "string" },
      runner: { type: "string" },
    },
  });
  if (values.runner && values.runner !== "mobile")
    throw Error("Verification requires the mobile runner");
  if (values.track && !["brownfield", "greenfield"].includes(values.track))
    throw Error("Unknown track");
  return values;
}

function names(input: string) {
  const list = input.split(",").map((x) => x.trim());
  if (
    list.some((n) => !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(n)) ||
    new Set(list).size !== list.length
  )
    throw Error("Expected distinct comma-separated names");
  return list;
}

export function planVerify(
  options: ReturnType<typeof parseVerify>,
  catalog = runnerCatalog(),
) {
  const envTarget = options["env-target"];
  const envName =
    envTarget &&
    /^examples\/([a-zA-Z0-9][a-zA-Z0-9._-]*)\/(?:\.env\.hotupdater)?$/.exec(
      envTarget,
    )?.[1];
  if (envTarget && !envName)
    throw Error("Use examples/<target>/.env.hotupdater");
  const brown = options.track === "brownfield";
  const targets =
    options.target === "all"
      ? catalog.targets
          .filter((t) => !options.track || t.brownfield === brown)
          .map((t) => t.name)
      : names(
          options.target ??
            (brown
              ? catalog.brownfieldTarget
              : envName || catalog.defaultTarget),
        );
  const profiles = names(options.profile);
  const platforms =
    options.platform === "full" ? ["ios", "android"] : names(options.platform);
  const scenarios = options.scenario
    ? names(options.scenario.join(","))
    : undefined;
  if (!targets.length) throw Error("No E2E targets selected");
  return targets.flatMap((name) => {
    const t = catalog.targets.find((t) => t.name === name);
    if (
      !t ||
      (brown && !t.brownfield) ||
      (options.track === "greenfield" && t.brownfield)
    )
      throw Error("Unsupported target or track: " + name);
    if (envName && t.appDir !== "examples/" + envName)
      throw Error("Environment does not belong to " + name);
    const selected = scenarios ?? catalog.suites[t.suite]!;
    for (const scenario of selected) {
      if (!catalog.suites[t.suite]!.includes(scenario))
        throw Error("Unknown provider scenario for " + name + ": " + scenario);
    }
    return profiles.flatMap((profile) =>
      platforms.map((platform) => {
        if (
          (platform !== "ios" && platform !== "android") ||
          !t.matrix[platform]?.includes(
            profile as (typeof catalog.profiles)[number],
          )
        )
          throw Error(
            "Unsupported combination: " + [name, profile, platform].join("/"),
          );
        return {
          example: name,
          platform: platform as "ios" | "android",
          target: otaTargetName(name, profile, platform),
          profile,
          scenarios: selected,
        };
      }),
    );
  });
}

export function assertReport(
  report: unknown,
  cell: ReturnType<typeof planVerify>[number],
  sha: string,
) {
  const { run } = report as {
    run: {
      status: string;
      vcs?: { commit: string };
      targets: { id: string }[];
      usage?: { modelTokens: number };
      results: {
        status: string;
        selected: boolean;
        targetId: string;
        titlePath: string[];
        attempts?: { cleanup: string }[];
      }[];
    };
  };
  // The SDK lists every configured target and records --grep exclusions.
  // Only selected rows represent the requested run.
  const selected = run.results.filter((row) => row.selected);
  const passed = new Set(
    selected
      .filter(
        (row) =>
          row.targetId === cell.target &&
          row.status === "passed" &&
          row.titlePath.length === 1 &&
          row.attempts?.length === 1 &&
          row.attempts[0]?.cleanup === "complete",
      )
      .map((row) => row.titlePath[0]),
  );
  if (
    run.status !== "passed" ||
    run.vcs?.commit !== sha ||
    !run.targets.some((target) => target.id === cell.target) ||
    run.usage?.modelTokens !== 0 ||
    selected.length !== cell.scenarios.length ||
    !cell.scenarios.every((name) => passed.has(name))
  )
    throw Error("Incomplete or mismatched SDK evidence for " + cell.target);
}
