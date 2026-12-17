import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { runnerCatalog } from "./catalog.ts";
import {
  parseCiProfileSecret,
  prepareCiProfile,
  profileSecretEnvName,
} from "./ci-profile.ts";
import { parsePrE2eCommand } from "./pr-command.ts";
import { REPOSITORY_ROOT } from "./targets.ts";
import {
  verificationComment,
  verificationMarker,
  type VerificationRow,
} from "./verification-comment.ts";
import { assertReport, parseVerify, planVerify } from "./verify.ts";

type Cell = ReturnType<typeof planVerify>[number];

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

function planFromEnv() {
  const commentBody = process.env.COMMENT_BODY;
  let args: string[];
  if (commentBody !== undefined) {
    const parsed = parsePrE2eCommand(commentBody);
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
  const cells = planVerify(parseVerify(args));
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

function upsertComment() {
  const repo = process.env.GITHUB_REPOSITORY;
  const pr = Number(process.env.PR_NUMBER);
  const sha = process.env.HEAD_SHA ?? "";
  const runUrl = process.env.WORKFLOW_RUN_URL;
  const rows = JSON.parse(process.env.ROWS_JSON ?? "[]") as VerificationRow[];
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
  const body = verificationComment(sha, previous, rows, { runUrl });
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

async function writeStatus(
  statusFile: string | undefined,
  provider: string,
  device: string,
) {
  if (!statusFile) return;
  await fs.mkdir(path.dirname(statusFile), { recursive: true });
  await fs.writeFile(statusFile, JSON.stringify({ provider, device }));
}

async function runCell() {
  const cell = JSON.parse(process.env.CELL_JSON ?? "") as Cell;
  const sha = process.env.EXPECTED_SHA ?? "";
  const statusFile = process.env.CI_STATUS_FILE;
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

  const secretName = profileSecretEnvName(cell.profile);
  const rawSecret = process.env[secretName];
  const useLocal = cell.profile === "standalone-kysely" && !rawSecret;

  const catalog = runnerCatalog();
  const targetMeta = catalog.targets.find((t) => t.name === cell.example);
  if (!targetMeta) {
    throw new Error(`Unknown target: ${cell.example}`);
  }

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
  delete env.HOT_UPDATER_E2E_SIMLOCK_SESSION;

  let cleanup: (() => Promise<void>) | undefined;
  let stage: "provider" | "device" = "provider";
  try {
    if (!useLocal) {
      if (!rawSecret) {
        await writeStatus(statusFile, "Missing secret", "Blocked");
        throw new Error(
          `Profile "${cell.profile}" requires secret ${secretName} in the e2e-profiles GitHub Environment`,
        );
      }
      const config = parseCiProfileSecret(rawSecret);
      const prepared = await prepareCiProfile({
        root: REPOSITORY_ROOT,
        appDir: targetMeta.appDir,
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
          await writeStatus(statusFile, "Provider preflight failed", "Blocked");
          throw new Error("Provider preflight failed");
        }
      }
      if (env.HOT_UPDATER_E2E_SKIP_WORKSPACE_BUILD !== "1") {
        if (runSync("pnpm", ["-w", "build"], { env }) !== 0) {
          await writeStatus(statusFile, "Workspace build failed", "Blocked");
          throw new Error("Workspace build failed");
        }
      }
      const appPath = path.resolve(REPOSITORY_ROOT, targetMeta.appDir);
      const cli = path.join(
        REPOSITORY_ROOT,
        "packages/hot-updater/dist/index.mjs",
      );
      if (
        runSync(process.execPath, [cli, "keys", "export-public", "--yes"], {
          cwd: appPath,
          env,
        }) !== 0
      ) {
        await writeStatus(statusFile, "Signing failed", "Blocked");
        throw new Error("Signing failed");
      }
      if (targetMeta.runtime !== "nitro-ui") {
        if (
          runSync(process.execPath, [cli, "fingerprint", "create"], {
            cwd: appPath,
            env,
          }) !== 0
        ) {
          await writeStatus(statusFile, "Fingerprint failed", "Blocked");
          throw new Error("Fingerprint failed");
        }
      }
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
        await writeStatus(statusFile, "Passed", "Release build failed");
        throw new Error("Release build failed");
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
    if (code !== 0) {
      await writeStatus(statusFile, "Passed", "Device verification failed");
      throw new Error("Device verification failed");
    }
    const report = JSON.parse(
      await fs.readFile(path.join(output, "report.json"), "utf8"),
    );
    assertReport(report, cell, sha);
    await writeStatus(statusFile, "Passed", "Passed");
  } catch (error) {
    if (statusFile) {
      const exists = await fs
        .access(statusFile)
        .then(() => true)
        .catch(() => false);
      if (!exists) {
        await writeStatus(
          statusFile,
          stage === "provider" ? "Setup failed" : "Passed",
          stage === "provider" ? "Blocked" : "Device verification failed",
        );
      }
    }
    throw error;
  } finally {
    if (cleanup) await cleanup();
  }
}

const command = process.argv[2];
if (command === "plan") {
  planFromEnv();
} else if (command === "upsert-comment") {
  upsertComment();
} else if (command === "run-cell") {
  await runCell();
} else {
  console.error(
    "Usage: node --experimental-strip-types e2e/shared/ci-verify.ts <plan|upsert-comment|run-cell>",
  );
  process.exitCode = 1;
}
