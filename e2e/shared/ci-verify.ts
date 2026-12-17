import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

import { createNativeBuildPlan } from "../mobile/build.ts";
import { runnerCatalog } from "./catalog.ts";
import {
  parseCiProfileSecret,
  prepareCiProfile,
  profileSecretEnvName,
} from "./ci-profile.ts";
import { parsePrE2eCommand } from "./pr-command.ts";
import { loadE2eTarget, REPOSITORY_ROOT } from "./targets.ts";
import {
  verificationComment,
  verificationMarker,
  type VerificationRow,
} from "./verification-comment.ts";
import { assertReport, parseVerify, planVerify } from "./verify.ts";

type PlannedCell = ReturnType<typeof planVerify>[number] & {
  secretName: string;
};

function runSync(
  command: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
): number {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? REPOSITORY_ROOT,
    env: options.env ?? process.env,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

function loadCatalogFromEnv(): ReturnType<typeof runnerCatalog> {
  const catalogPath = process.env.CATALOG_PATH;
  if (catalogPath) {
    return JSON.parse(readFileSync(catalogPath, "utf8")) as ReturnType<
      typeof runnerCatalog
    >;
  }
  return runnerCatalog();
}

function planFromEnv() {
  const catalog = loadCatalogFromEnv();
  const commentBody = process.env.COMMENT_BODY;
  let args: string[];
  if (commentBody !== undefined) {
    const parsed = parsePrE2eCommand(commentBody, catalog);
    if (!parsed) {
      console.log(JSON.stringify({ matched: false }));
      return;
    }
    args = parsed.args;
  } else {
    args = [
      "-platform",
      process.env.INPUT_PLATFORM || "full",
      "-profile",
      process.env.INPUT_PROFILE || "standalone-kysely",
    ];
    if (process.env.INPUT_TARGET)
      args.push("-target", process.env.INPUT_TARGET);
    if (process.env.INPUT_TRACK) args.push("-track", process.env.INPUT_TRACK);
    if (process.env.INPUT_SCENARIO)
      args.push("-scenario", process.env.INPUT_SCENARIO);
  }
  const cells: PlannedCell[] = planVerify(parseVerify(args), catalog).map(
    (cell) => ({
      ...cell,
      secretName:
        cell.profile === "standalone-kysely"
          ? ""
          : profileSecretEnvName(cell.profile),
    }),
  );
  const iosCells = cells.filter((c) => c.platform === "ios");
  const androidCells = cells.filter((c) => c.platform === "android");
  const needsProfiles = cells.some((c) => c.profile !== "standalone-kysely");
  console.log(
    JSON.stringify({
      matched: true,
      args,
      cells,
      iosCells,
      androidCells,
      needsProfiles,
    }),
  );
}

function upsertCommentWithRows(rows: readonly VerificationRow[]) {
  const repo = process.env.GITHUB_REPOSITORY;
  const pr = Number(process.env.PR_NUMBER);
  const sha = process.env.HEAD_SHA ?? "";
  const runUrl = process.env.WORKFLOW_RUN_URL;
  if (
    !repo ||
    !Number.isSafeInteger(pr) ||
    pr < 1 ||
    !/^[0-9a-f]{40}$/.test(sha)
  ) {
    throw new Error(
      "Missing or invalid GITHUB_REPOSITORY, PR_NUMBER, or HEAD_SHA",
    );
  }
  const marker = verificationMarker(sha);
  const existingIds = execFileSync(
    "gh",
    [
      "api",
      "--paginate",
      `repos/${repo}/issues/${pr}/comments?per_page=100`,
      "--jq",
      `.[] | select(.body | startswith("${marker}")) | .id`,
    ],
    { encoding: "utf8" },
  ).trim();
  const commentId = existingIds
    ? Number(existingIds.split("\n").at(-1))
    : undefined;
  const previous = commentId
    ? execFileSync(
        "gh",
        ["api", `repos/${repo}/issues/comments/${commentId}`, "--jq", ".body"],
        { encoding: "utf8" },
      )
    : "";
  const body = verificationComment(sha, previous, [...rows], { runUrl });
  const endpoint = commentId
    ? `repos/${repo}/issues/comments/${commentId}`
    : `repos/${repo}/issues/${pr}/comments`;
  const updated = JSON.parse(
    execFileSync(
      "gh",
      ["api", endpoint, "-X", commentId ? "PATCH" : "POST", "--input", "-"],
      {
        input: JSON.stringify({ body }),
        encoding: "utf8",
      },
    ),
  ) as { id: number; html_url: string };
  console.log(JSON.stringify({ id: updated.id, url: updated.html_url }));
}

function upsertComment() {
  const rows = JSON.parse(process.env.ROWS_JSON ?? "[]") as VerificationRow[];
  upsertCommentWithRows(rows);
}

async function writeStatus(
  outputDir: string,
  cell: PlannedCell,
  provider: string,
  device: string,
) {
  const payload = JSON.stringify({
    example: cell.example,
    platform: cell.platform,
    profile: cell.profile,
    target: cell.target,
    scenarios: cell.scenarios,
    provider,
    device,
  });
  await fs.mkdir(outputDir, { recursive: true });
  await fs.writeFile(path.join(outputDir, "ci-status.json"), payload);
  const legacyStatusFile = process.env.CI_STATUS_FILE;
  if (legacyStatusFile) {
    await fs.mkdir(path.dirname(legacyStatusFile), { recursive: true });
    await fs.writeFile(legacyStatusFile, payload);
  }
}

async function runCell() {
  const cell = JSON.parse(process.env.CELL_JSON ?? "") as PlannedCell;
  const sha = process.env.EXPECTED_SHA ?? "";
  if (!/^[0-9a-f]{40}$/.test(sha)) {
    throw new Error("EXPECTED_SHA must be a 40-char commit SHA");
  }
  const actualSha = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: REPOSITORY_ROOT,
    encoding: "utf8",
  }).trim();
  if (actualSha !== sha) {
    throw new Error(`HEAD (${actualSha}) does not match EXPECTED_SHA (${sha})`);
  }

  const secretName = cell.secretName || profileSecretEnvName(cell.profile);
  const rawSecret =
    process.env.E2E_ACTIVE_PROFILE_SECRET || process.env[secretName];
  const useLocal = cell.profile === "standalone-kysely" && !rawSecret;

  const target = loadE2eTarget(cell.example, REPOSITORY_ROOT);
  const runId = process.env.GITHUB_RUN_ID || randomUUID();
  const output = path.join(
    REPOSITORY_ROOT,
    "e2e/results/verify",
    runId,
    cell.target,
  );
  const pattern =
    "^(" + cell.scenarios.map((s) => s.replaceAll(".", "\\.")).join("|") + ")$";

  let env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: [
      path.resolve(REPOSITORY_ROOT, "node_modules/.bin"),
      process.env.PATH,
    ].join(path.delimiter),
    HOT_UPDATER_E2E_SCENARIOS: cell.scenarios.join(","),
  };

  let cleanup: (() => Promise<void>) | undefined;
  let stage: "provider" | "device" = "provider";
  let statusWritten = false;
  const recordStatus = async (provider: string, device: string) => {
    statusWritten = true;
    await writeStatus(output, cell, provider, device);
  };

  try {
    if (!useLocal) {
      if (!rawSecret) {
        await recordStatus("Missing secret", "Blocked");
        throw new Error(
          `Profile "${cell.profile}" requires secret ${secretName} in the e2e-profiles GitHub Environment`,
        );
      }
      const config = parseCiProfileSecret(rawSecret);
      const prepared = await prepareCiProfile({
        root: REPOSITORY_ROOT,
        appDir: target.appDir,
        profile: cell.profile,
        config,
        baseEnv: env,
      });
      env = prepared.env;
      cleanup = prepared.cleanup;

      if (prepared.preRunCommand) {
        if (
          runSync("/bin/bash", ["-lc", prepared.preRunCommand], { env }) !== 0
        ) {
          await recordStatus("Provider preflight failed", "Blocked");
          throw new Error("Provider preflight failed");
        }
      }
      if (env.HOT_UPDATER_E2E_SKIP_WORKSPACE_BUILD !== "1") {
        if (runSync("pnpm", ["-w", "build"], { env }) !== 0) {
          await recordStatus("Workspace build failed", "Blocked");
          throw new Error("Workspace build failed");
        }
      }
      const appPath = path.resolve(REPOSITORY_ROOT, target.appDir);
      const cli = path.join(
        REPOSITORY_ROOT,
        "packages/hot-updater/dist/index.mjs",
      );

      if (target.runtime === "nitro-ui") {
        if (
          runSync(
            "pnpm",
            [
              "-w",
              "e2e:build",
              "--",
              "--platform",
              cell.platform,
              "--target",
              cell.example,
            ],
            { env },
          ) !== 0
        ) {
          await recordStatus("Passed", "Release build failed");
          throw new Error("Release build failed");
        }
      } else {
        if (
          runSync(process.execPath, [cli, "keys", "export-public", "--yes"], {
            cwd: appPath,
            env,
          }) !== 0
        ) {
          await recordStatus("Signing failed", "Blocked");
          throw new Error("Signing failed");
        }
        const builds = createNativeBuildPlan(
          {
            platform: cell.platform,
            target,
            deviceId:
              env[
                cell.platform === "ios"
                  ? "E2E_IOS_DEVICE"
                  : "E2E_ANDROID_DEVICE"
              ],
            dryRun: false,
          },
          REPOSITORY_ROOT,
          env,
        );
        // Pods update native inputs: run Bundler/CocoaPods BEFORE `fingerprint create`.
        for (const step of builds.filter((b) => b.command === "bundle")) {
          if (
            runSync(step.command, [...step.args], {
              cwd: step.cwd,
              env: { ...env, ...step.env },
            }) !== 0
          ) {
            await recordStatus("Passed", "Native dependencies failed");
            throw new Error("Native dependencies failed");
          }
        }
        if (
          runSync(process.execPath, [cli, "fingerprint", "create"], {
            cwd: appPath,
            env,
          }) !== 0
        ) {
          await recordStatus("Fingerprint failed", "Blocked");
          throw new Error("Fingerprint failed");
        }
        for (const step of builds.filter((b) => b.command !== "bundle")) {
          if (
            runSync(step.command, [...step.args], {
              cwd: step.cwd,
              env: { ...env, ...step.env },
            }) !== 0
          ) {
            await recordStatus("Passed", "Release build failed");
            throw new Error("Release build failed");
          }
        }
      }
    }

    stage = "device";
    const code = runSync(
      path.resolve(REPOSITORY_ROOT, "node_modules/.bin/e2e"),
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
      { env },
    );
    const reportPath = path.join(output, "report.json");
    const hasReport = await fs
      .access(reportPath)
      .then(() => true)
      .catch(() => false);
    if (code !== 0) {
      if (useLocal && !hasReport) {
        await recordStatus("Local setup failed", "Blocked");
      } else {
        await recordStatus("Passed", "Device verification failed");
      }
      throw new Error("Device verification failed");
    }
    const report = JSON.parse(await fs.readFile(reportPath, "utf8"));
    assertReport(report, cell, sha);
    await recordStatus("Passed", "Passed");
  } catch (error) {
    if (!statusWritten) {
      await recordStatus(
        stage === "provider" ? "Setup failed" : "Failed",
        stage === "provider" ? "Blocked" : "Device verification failed",
      );
    }
    throw error;
  } finally {
    if (cleanup) await cleanup();
  }
}

async function findFiles(dir: string, filename: string): Promise<string[]> {
  const results: string[] = [];
  const entries = await fs
    .readdir(dir, { withFileTypes: true })
    .catch(() => []);
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await findFiles(full, filename)));
    } else if (entry.isFile() && entry.name === filename) {
      results.push(full);
    }
  }
  return results;
}

async function reportRun() {
  const reportRoot = process.env.REPORT_ROOT ?? "";
  const planned = JSON.parse(
    process.env.PLANNED_CELLS_JSON ?? "[]",
  ) as PlannedCell[];
  const sha = process.env.HEAD_SHA ?? "";
  const runUrl = process.env.WORKFLOW_RUN_URL;

  const statusFiles = reportRoot
    ? await findFiles(reportRoot, "ci-status.json")
    : [];
  const summaryFiles = reportRoot
    ? await findFiles(reportRoot, "summary.md")
    : [];

  const observed = new Map<string, VerificationRow>();
  for (const file of statusFiles) {
    const row = JSON.parse(
      await fs.readFile(file, "utf8"),
    ) as VerificationRow & { target?: string };
    const key = row.target ?? `${row.example}-${row.profile}-${row.platform}`;
    observed.set(key, {
      example: row.example,
      platform: row.platform,
      profile: row.profile,
      scenarios: row.scenarios,
      provider: row.provider,
      device: row.device,
    });
  }

  const rows: VerificationRow[] = planned.map(
    (cell) =>
      observed.get(cell.target) ?? {
        example: cell.example,
        platform: cell.platform,
        profile: cell.profile,
        scenarios: cell.scenarios,
        provider: "Failed",
        device: "Failed",
      },
  );

  // Always write GitHub Actions Step Summary (visible on fork PRs too).
  const stepSummaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (stepSummaryPath) {
    const sections = [verificationComment(sha, "", rows, { runUrl })];
    for (const file of summaryFiles.sort()) {
      const text = (await fs.readFile(file, "utf8")).trim();
      if (text) sections.push(text);
    }
    await fs.appendFile(stepSummaryPath, `${sections.join("\n\n---\n\n")}\n`);
  }

  // Upsert the single PR status comment once (no concurrent PATCH races).
  try {
    upsertCommentWithRows(rows);
  } catch (error) {
    console.warn(
      `Skipping PR comment update: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

const command = process.argv[2];
if (command === "plan") {
  planFromEnv();
} else if (command === "upsert-comment") {
  upsertComment();
} else if (command === "run-cell") {
  await runCell();
} else if (command === "report-run") {
  await reportRun();
} else {
  console.error(
    "Usage: node --experimental-strip-types e2e/shared/ci-verify.ts <plan|upsert-comment|run-cell|report-run>",
  );
  process.exitCode = 1;
}
