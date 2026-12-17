import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

import { otaTargetName } from "../mobile/context.ts";
import { runnerCatalog } from "./catalog.ts";

const repo = "gronxb/hot-updater";
const actionsRepo = "gronxb/hot-updater";
const workflow = "e2e.yml";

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
      pr: { type: "string" },
      local: { type: "boolean" },
      "dry-run": { type: "boolean" },
      wait: { type: "boolean" },
    },
  });
  if (values.runner && values.runner !== "mobile")
    throw Error("Verification requires the mobile runner");
  if (values.track && !["brownfield", "greenfield"].includes(values.track))
    throw Error("Unknown track");
  if (values.pr && !/^[1-9][0-9]*$/.test(values.pr))
    throw Error("Invalid PR number");
  if ((values.local || values["dry-run"]) && values.pr)
    throw Error("Local verification uses the working tree. Omit -pr.");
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
          platform,
          target: otaTargetName(name, profile, platform),
          profile,
          scenarios: selected,
        };
      }),
    );
  });
}

function gh(args: string[], input?: unknown) {
  return JSON.parse(
    execFileSync("gh", args, {
      encoding: "utf8",
      input: input ? JSON.stringify(input) : undefined,
      stdio: ["pipe", "pipe", "inherit"],
    }),
  );
}

export function dispatchArgs(argv: string[], pr: number, sha: string) {
  if (!Number.isSafeInteger(pr) || pr < 1 || !/^[a-f0-9]{40}$/.test(sha))
    throw Error("Invalid PR revision");
  const options = parseVerify(argv);
  const inputs: Record<string, string> = {
    pr: String(pr),
    sha,
    platform: options.platform,
    profile: options.profile,
  };
  if (options.target) inputs.target = options.target;
  if (options.track) inputs.track = options.track;
  if (options.scenario?.length) inputs.scenario = options.scenario.join(",");
  return {
    ref: "main",
    inputs,
  };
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

function run(command: string, args: string[], env = process.env) {
  const child = spawnSync(command, args, { stdio: "inherit", env });
  if (child.error) throw child.error;
  return child.status ?? 1;
}

const usage = `Usage:
  hot-updater-agent verify [-pr N] [-target name|all] [-platform full|ios|android] [-profile name] [-track greenfield|brownfield] [-scenario name] [-local] [-dry-run]
  hot-updater-agent e2e    [-pr N] [-target name|all] [-platform full|ios|android] [-profile name] [-track greenfield|brownfield] [-scenario name] [-wait]
  hot-updater-agent [-json] status [-limit N] [-pr N]
  hot-updater-agent wait   <run-id>
  hot-updater-agent reason <run-id> [-tail N]
  hot-updater-agent log    <run-id> [-tail N]
  hot-updater-agent cancel <run-id>

All remote commands target .github/workflows/${workflow} on ${actionsRepo} via gh CLI.`;

function positiveInt(
  value: string | undefined,
  fallback: number,
  name: string,
) {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0)
    throw Error(`${name} must be a positive integer`);
  return parsed;
}

function requireRunId(value: string | undefined): string {
  if (!value || !/^[1-9][0-9]*$/.test(value))
    throw Error("Provide a numeric GitHub Actions workflow run ID");
  return value;
}

function runStatus(args: string[], jsonOutput: boolean): number {
  const { values } = parseArgs({
    args: args.map((arg) => (/^-[a-z]/.test(arg) ? "-" + arg : arg)),
    options: {
      limit: { type: "string" },
      pr: { type: "string" },
      json: { type: "boolean" },
    },
  });
  const limit = positiveInt(values.limit, 10, "limit");
  const asJson = jsonOutput || Boolean(values.json);
  const ghArgs = [
    "run",
    "list",
    "--repo",
    actionsRepo,
    "--workflow",
    workflow,
    "--limit",
    String(limit),
    "--json",
    "databaseId,displayTitle,event,status,conclusion,headBranch,headSha,createdAt,updatedAt,url",
  ];
  const runs = gh(ghArgs) as {
    databaseId: number;
    displayTitle: string;
    event: string;
    status: string;
    conclusion: string | null;
    headBranch: string;
    headSha: string;
    createdAt: string;
    updatedAt: string;
    url: string;
  }[];
  if (values.pr) {
    if (!/^[1-9][0-9]*$/.test(values.pr)) throw Error("Invalid PR number");
    const pr = gh([
      "pr",
      "view",
      values.pr,
      "--repo",
      repo,
      "--json",
      "number,headRefName,headRefOid,url",
    ]) as {
      number: number;
      headRefName: string;
      headRefOid: string;
      url: string;
    };
    const filtered = runs.filter(
      (r) =>
        r.headBranch === pr.headRefName ||
        r.headSha === pr.headRefOid ||
        r.displayTitle.includes(`#${pr.number}`),
    );
    if (asJson) {
      console.log(JSON.stringify({ pr, runs: filtered }, null, 2));
      return 0;
    }
    for (const r of filtered) {
      console.log(
        `${r.databaseId}\t${r.status}\t${r.conclusion ?? "-"}\t${r.event}\t${r.headSha.slice(0, 7)}\t${r.url}`,
      );
    }
    return 0;
  }
  if (asJson) {
    console.log(JSON.stringify(runs, null, 2));
    return 0;
  }
  for (const r of runs) {
    console.log(
      `${r.databaseId}\t${r.status}\t${r.conclusion ?? "-"}\t${r.event}\t${r.headSha.slice(0, 7)}\t${r.url}`,
    );
  }
  return 0;
}

function runWait(args: string[]): number {
  const { positionals } = parseArgs({
    args: args.map((arg) => (/^-[a-z]/.test(arg) ? "-" + arg : arg)),
    options: { tail: { type: "string" } },
    allowPositionals: true,
  });
  const runId = requireRunId(positionals[0]);
  return run("gh", [
    "run",
    "watch",
    runId,
    "--repo",
    actionsRepo,
    "--exit-status",
  ]);
}

function runLogs(args: string[], failedOnly: boolean): number {
  const { values, positionals } = parseArgs({
    args: args.map((arg) => (/^-[a-z]/.test(arg) ? "-" + arg : arg)),
    options: { tail: { type: "string" } },
    allowPositionals: true,
  });
  const runId = requireRunId(positionals[0]);
  const tail = values.tail ? positiveInt(values.tail, 240, "tail") : undefined;
  const output = execFileSync(
    "gh",
    [
      "run",
      "view",
      runId,
      "--repo",
      actionsRepo,
      failedOnly ? "--log-failed" : "--log",
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  const trimmed = output.endsWith("\n") ? output.slice(0, -1) : output;
  const lines = trimmed ? trimmed.split("\n") : [];
  const sliced = tail ? lines.slice(-tail) : lines;
  if (sliced.length > 0) process.stdout.write(`${sliced.join("\n")}\n`);
  return 0;
}

function runCancel(args: string[]): number {
  const runId = requireRunId(args[0]);
  return run("gh", ["run", "cancel", runId, "--repo", actionsRepo]);
}

export function verify(argv: string[]) {
  let jsonOutput = false;
  const rest = [...argv];
  while (rest[0] === "-json" || rest[0] === "--json") {
    jsonOutput = true;
    rest.shift();
  }
  const [mode, ...args] = rest;
  if (!mode || mode === "-h" || mode === "--help" || mode === "help") {
    console.log(usage);
    return 0;
  }
  if (mode === "status") return runStatus(args, jsonOutput);
  if (mode === "wait") return runWait(args);
  if (mode === "reason") return runLogs(args, true);
  if (mode === "log") return runLogs(args, false);
  if (mode === "cancel") return runCancel(args);
  if (mode !== "verify" && mode !== "e2e") {
    throw Error(`Unsupported command "${mode}".\n\n${usage}`);
  }
  const options = parseVerify(args);
  if (options.local || options["dry-run"]) {
    const cells = planVerify(options);
    if (options["dry-run"]) {
      console.log(JSON.stringify(cells, null, 2));
      return 0;
    }
    const sha = execFileSync("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim();
    const runId = randomUUID();
    const hasSimlock = existsSync(
      path.join(homedir(), ".simlock", "agent-device-farm.json"),
    );
    let failed = false;
    for (const cell of cells) {
      const output = path.join("e2e/results/verify", runId, cell.target);
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        PATH: [
          ...(hasSimlock ? [path.resolve("scripts/simlock")] : []),
          path.resolve("node_modules/.bin"),
          process.env.PATH,
        ].join(path.delimiter),
        ...(hasSimlock
          ? { HOT_UPDATER_E2E_SIMLOCK_SESSION: "ota-" + randomUUID() }
          : {}),
        HOT_UPDATER_E2E_SCENARIOS: cell.scenarios.join(","),
      };
      const pattern =
        "^(" +
        cell.scenarios.map((s) => s.replaceAll(".", "\\.")).join("|") +
        ")$";
      const code = run(
        path.resolve("node_modules/.bin/e2e"),
        [
          "run",
          "--target",
          cell.target,
          "--output",
          output,
          "--grep",
          pattern,
          "--max-failures",
          String(cell.scenarios.length),
        ],
        env,
      );
      let passed = false;
      if (code === 0) {
        try {
          assertReport(
            JSON.parse(readFileSync(path.join(output, "report.json"), "utf8")),
            cell,
            sha,
          );
          passed = true;
        } catch (error) {
          console.error(error instanceof Error ? error.message : String(error));
        }
      }
      console.log(cell.target, passed ? "passed" : "failed", output);
      if (!passed) failed = true;
    }
    return failed ? 1 : 0;
  }
  const pr = gh([
    "pr",
    "view",
    ...(options.pr ? [options.pr, "--repo", repo] : []),
    "--json",
    "number,headRefOid,url,isCrossRepository,state",
  ]);
  if (
    pr.isCrossRepository ||
    pr.state !== "OPEN" ||
    pr.url !== "https://github.com/" + repo + "/pull/" + pr.number
  )
    throw Error("Select an open same-repository Hot Updater PR");
  const selection = args.filter(
    (_, i) =>
      args[i - 1] !== "-pr" &&
      args[i - 1] !== "--pr" &&
      !/^--?pr(=|$)/.test(args[i]!),
  );
  const result = gh(
    [
      "api",
      "--method",
      "POST",
      "-H",
      "X-GitHub-Api-Version: 2026-03-10",
      "repos/" + actionsRepo + "/actions/workflows/" + workflow + "/dispatches",
      "--input",
      "-",
    ],
    dispatchArgs(selection, pr.number, pr.headRefOid),
  );
  if (!Number.isSafeInteger(result.workflow_run_id))
    throw Error("GitHub did not return a workflow run ID");
  console.log(result.html_url);
  if (mode === "e2e" && !options.wait) return 0;
  const status = run("gh", [
    "run",
    "watch",
    String(result.workflow_run_id),
    "--repo",
    actionsRepo,
    "--exit-status",
  ]);
  if (status) return status;
  if (
    gh(["api", "repos/" + repo + "/pulls/" + pr.number]).head.sha !==
    pr.headRefOid
  )
    throw Error("The PR head changed during verification. Run verify again.");
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try {
    const args = process.argv.slice(2);
    if (args[0] === "worker") {
      const selection: unknown = JSON.parse(readFileSync(0, "utf8"));
      if (
        !Array.isArray(selection) ||
        !selection.every((s) => typeof s === "string")
      )
        throw Error("Invalid selection");
      const parsed = parseVerify(selection);
      if (parsed.local || parsed["dry-run"] || parsed.pr)
        throw Error("Worker selection cannot override its execution mode");
      process.exitCode = verify(["verify", "-local", ...selection]);
    } else process.exitCode = verify(args);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
