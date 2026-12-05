// @ts-check
/**
 * A change to a published package's code comes with a changeset that names
 * at least one of the packages it changes (they version together), or with
 * an empty one (`pnpm changeset --empty`), which says the change ships
 * nothing. Code is what a package runs: its sources and native files, not
 * its specs, docs, package.json, assets, or test infrastructure, and nothing
 * in @hot-updater/test-utils, which ships only tests. A release (one that
 * consumes changesets) needs none, and neither do commits that main already
 * released, such as a merge of main into next.
 *
 *   node scripts/ci/check-changeset.mjs <base>
 *
 * `<base>` is the commit the change is compared with: `HEAD^1` for a pull
 * request's merge commit in CI, or `origin/next` on a local branch. It needs
 * the history back to the merge base, and `origin/main`.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const base = process.argv[2];
if (!base) {
  console.error("Usage: node scripts/ci/check-changeset.mjs <base>");
  process.exit(2);
}
const git = (/** @type {string[]} */ args) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8" });

const lines = (/** @type {string} */ out) => out.split("\n").filter(Boolean);
const mergeBase = git(["merge-base", base, "HEAD"]).trim();
const status = lines(git(["diff", "--name-status", mergeBase]));
if (
  status.some(
    (line) =>
      /^D\t\.changeset\/[^/]+\.md$/.test(line) ||
      /\t\.changeset\/pre\.json$/.test(line),
  )
) {
  console.log("A release consumes changesets: nothing to check.");
  process.exit(0);
}
const changed = lines(git(["diff", "--name-only", mergeBase]));
/** Files the change's own commits touch, leaving out what main released. */
const hasMain = (() => {
  try {
    git(["rev-parse", "--verify", "--quiet", "origin/main"]);
    return true;
  } catch {
    return false;
  }
})();
const own = hasMain
  ? new Set([
      ...lines(
        git([
          "log",
          "--no-merges",
          "--name-only",
          "--format=",
          `${mergeBase}..HEAD`,
          "--not",
          "origin/main",
        ]),
      ),
      // What is not committed yet.
      ...lines(git(["diff", "--name-only", "HEAD"])),
    ])
  : new Set(changed);

const config = JSON.parse(
  fs.readFileSync(path.join(root, ".changeset/config.json"), "utf8"),
);
/** @type {string[]} */
const ignored = config.ignore ?? [];
const isIgnored = (/** @type {string} */ name) =>
  ignored.some((pattern) =>
    pattern.endsWith("/*")
      ? name.startsWith(pattern.slice(0, -1))
      : name === pattern,
  );

/** Published packages whose code is tests for other packages. */
const TESTS_ONLY = new Set(["@hot-updater/test-utils"]);
/** Published workspace packages, by directory. */
const published = new Map();
for (const parent of ["packages", "plugins"]) {
  for (const dir of fs.readdirSync(path.join(root, parent))) {
    const manifest = path.join(root, parent, dir, "package.json");
    if (!fs.existsSync(manifest)) continue;
    const pkg = JSON.parse(fs.readFileSync(manifest, "utf8"));
    if (pkg.private || isIgnored(pkg.name) || TESTS_ONLY.has(pkg.name)) {
      continue;
    }
    published.set(`${parent}/${dir}/`, pkg.name);
  }
}

const NOT_CODE =
  /(\.(spec|test|bench)\.[cm]?[jt]sx?$|\/__tests__\/|\.md$|\/package\.json$|\/assets\/|\/docker-compose[^/]*\.ya?ml$)/;
/** @type {Map<string, string>} package name -> first changed file */
const needs = new Map();
for (const file of changed) {
  if (NOT_CODE.test(file) || !own.has(file)) continue;
  for (const [dir, name] of published) {
    if (file.startsWith(dir) && !needs.has(name)) needs.set(name, file);
  }
}

/** Package names the changesets this change adds or edits name. */
const named = new Set();
let empty = false;
for (const file of changed) {
  if (!/^\.changeset\/[^/]+\.md$/.test(file) || file.endsWith("README.md")) {
    continue;
  }
  const full = path.join(root, file);
  if (!fs.existsSync(full)) continue;
  const front = /^---\n([\s\S]*?)^---/m.exec(fs.readFileSync(full, "utf8"));
  const names = (front?.[1] ?? "")
    .split("\n")
    .map((line) => /^\s*["']?([^"':]+)["']?\s*:/.exec(line)?.[1]?.trim())
    .filter(Boolean);
  if (front && names.length === 0) empty = true;
  for (const name of names) named.add(name);
}

if (needs.size === 0) {
  console.log("No published package's code changes.");
} else if (empty) {
  console.log("An empty changeset says this change ships nothing.");
} else if ([...needs.keys()].some((name) => named.has(name))) {
  console.log("A changeset names the packages this change ships.");
} else {
  console.error("This change ships published packages without a changeset:");
  for (const [name, file] of needs) console.error(`  ${name} (${file})`);
  console.error(
    "Run `pnpm changeset` and name them, or `pnpm changeset --empty` if it ships nothing.",
  );
  process.exit(1);
}
