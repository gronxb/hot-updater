// @ts-check
/**
 * Checks repository conventions that no type or lint rule expresses:
 *
 * - conformance: a database adapter's package registers every shared
 *   database suite from @hot-updater/test-utils, not some of them, and every
 *   examples-server harness runs the release catalog suite against its
 *   server;
 * - e2e-deterministic: the mobile E2E suites are deterministic: no `agent`
 *   step or fixture, no model or agents in a config, and the replay cache
 *   stays off;
 * - boolean-columns: a boolean column is named `is_<state>` or
 *   `should_<verb>` and is never optional. Released `releases.enabled`
 *   keeps its name.
 *
 *   node scripts/ci/check-conventions.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parseSync } from "oxc-parser";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
/** @type {string[]} */
const failures = [];
const fail = (/** @type {string} */ rule, /** @type {string} */ message) =>
  failures.push(`[${rule}] ${message}`);

const SKIPPED_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  "lib",
  ".nx",
  ".turbo",
  "ios",
  "android",
]);

/** Every file under `dir` whose name `accept` takes. */
const walk = (
  /** @type {string} */ dir,
  /** @type {(name: string) => boolean} */ accept,
) => {
  /** @type {string[]} */
  const files = [];
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIPPED_DIRS.has(entry.name) || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full, accept));
    else if (accept(entry.name)) files.push(full);
  }
  return files;
};

const workspaceDirs = (/** @type {string} */ group) =>
  fs
    .readdirSync(path.join(root, group), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `${group}/${entry.name}`);

const isSpec = (/** @type {string} */ name) =>
  /\.(spec|test)\.tsx?$/u.test(name);
const relative = (/** @type {string} */ file) => path.relative(root, file);

// conformance
const DATABASE_SUITES = [
  "setupDatabaseAdapterConformanceSuite",
  "setupReadBudgetTestSuite",
  "setupReleaseLabelEngineTestSuite",
  "setupDatabaseTestSuite",
];
/** Packages that run some database suites but are not a database adapter. */
const PARTIAL_SUITES = new Map([
  [
    "plugins/plugin-core",
    "the kit's memory adapter is what the conformance suite checks itself on",
  ],
  ["plugins/mock", "a fixture database for examples, not a provider"],
]);
const calls = (/** @type {string} */ text, /** @type {string} */ name) =>
  new RegExp(`\\b${name}\\s*\\(`, "u").test(text);

for (const dir of [...workspaceDirs("packages"), ...workspaceDirs("plugins")]) {
  if (dir === "packages/test-utils") continue;
  const specs = walk(path.join(root, dir), isSpec).map((file) =>
    fs.readFileSync(file, "utf8"),
  );
  const registered = DATABASE_SUITES.filter((suite) =>
    specs.some((text) => calls(text, suite)),
  );
  if (registered.length === 0 || registered.length === DATABASE_SUITES.length)
    continue;
  if (PARTIAL_SUITES.has(dir)) continue;
  const missing = DATABASE_SUITES.filter(
    (suite) => !registered.includes(suite),
  );
  fail(
    "conformance",
    `${dir} registers ${registered.join(", ")} but not ${missing.join(", ")}: a database adapter runs every shared suite from @hot-updater/test-utils, with the same options.`,
  );
}

/** examples-server directories that are not a server harness. */
const NOT_A_HARNESS = new Map([
  [
    "examples-server/preview-action",
    "the backend the GitHub Actions' CI proofs deploy to, with no spec of its own",
  ],
]);
for (const dir of workspaceDirs("examples-server")) {
  if (NOT_A_HARNESS.has(dir)) continue;
  const specs = walk(path.join(root, dir), isSpec).map((file) =>
    fs.readFileSync(file, "utf8"),
  );
  if (!specs.some((text) => calls(text, "setupReleaseCatalogTestSuite"))) {
    fail(
      "conformance",
      `${dir} doesn't run setupReleaseCatalogTestSuite: every examples-server harness runs it against its spawned server's URL, with real authentication headers.`,
    );
  }
}

// e2e-deterministic
const e2eFiles = walk(path.join(root, "e2e"), (name) =>
  /\.e2e\.ts$|(^|\.)e2e\.config\.ts$/u.test(name),
);
for (const file of [...e2eFiles, path.join(root, "e2e.mobile.config.ts")]) {
  if (!fs.existsSync(file)) continue;
  const text = fs.readFileSync(file, "utf8");
  const where = relative(file);
  if (/\bagent\s*\.\s*[A-Za-z]+\s*\(/u.test(text)) {
    fail(
      "e2e-deterministic",
      `${where} calls an agent step: use screen locators, device, and expect matchers.`,
    );
  }
  if (/[{,]\s*agent\s*[,}:]/u.test(text)) {
    fail(
      "e2e-deterministic",
      `${where} takes the agent fixture: use screen locators, device, and expect matchers.`,
    );
  }
  if (/\.config\.ts$/u.test(file)) {
    if (/(^|[{,])\s*(agents|model)\s*:/mu.test(text)) {
      fail(
        "e2e-deterministic",
        `${where} configures a model or agents: the suite runs no agent steps.`,
      );
    }
    const cache = /^\s*cache\s*:\s*["']([^"']+)["']/mu.exec(text)?.[1];
    if (cache !== undefined && cache !== "off") {
      fail(
        "e2e-deterministic",
        `${where} sets cache to "${cache}": with no agent steps the replay cache stays "off".`,
      );
    }
  }
}

// boolean-columns
/** Columns released before the naming rule, by `<file>#<column>`. */
const RELEASED_BOOLEANS = new Set([
  "plugins/plugin-core/src/engine/core/schema.ts#enabled",
]);

/** @param {any} node @param {(node: any) => void} visit */
const traverse = (node, visit) => {
  if (node === null || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const child of node) traverse(child, visit);
    return;
  }
  if (typeof node.type === "string") visit(node);
  for (const key of Object.keys(node)) {
    if (key === "parent") continue;
    traverse(node[key], visit);
  }
};

/** @param {any} property */
const keyName = (property) =>
  property?.type === "Property" && !property.computed
    ? (property.key?.name ?? property.key?.value)
    : undefined;

/** @param {any} object @param {string} name */
const literalOf = (object, name) => {
  const property = object.properties.find(
    (/** @type {any} */ candidate) => keyName(candidate) === name,
  );
  return property?.value?.type === "Literal" ? property.value.value : undefined;
};

const schemaSources = [
  ...workspaceDirs("packages"),
  ...workspaceDirs("plugins"),
]
  .filter((dir) => dir !== "packages/test-utils")
  .flatMap((dir) =>
    walk(
      path.join(root, dir, "src"),
      (name) => /\.tsx?$/u.test(name) && !isSpec(name),
    ),
  );
for (const file of schemaSources) {
  const text = fs.readFileSync(file, "utf8");
  if (!text.includes("defineTable(")) continue;
  const { program, errors } = parseSync(file, text);
  if (errors.length > 0) {
    fail(
      "boolean-columns",
      `${relative(file)} doesn't parse: ${errors[0]?.message}`,
    );
    continue;
  }
  traverse(program, (node) => {
    if (
      node.type !== "CallExpression" ||
      node.callee?.type !== "Identifier" ||
      node.callee.name !== "defineTable" ||
      node.arguments[0]?.type !== "ObjectExpression"
    ) {
      return;
    }
    for (const column of node.arguments[0].properties) {
      const name = keyName(column);
      if (name === undefined || column.value?.type !== "ObjectExpression")
        continue;
      if (literalOf(column.value, "type") !== "boolean") continue;
      const where = `${relative(file)}#${name}`;
      if (
        !/^(is|should)_[a-z0-9_]+$/u.test(name) &&
        !RELEASED_BOOLEANS.has(where)
      ) {
        fail(
          "boolean-columns",
          `${where} is a boolean column: name it is_<state> (a fact about the row) or should_<verb> (an instruction to the client).`,
        );
      }
      if (literalOf(column.value, "required") === false) {
        fail(
          "boolean-columns",
          `${where} is an optional boolean: booleans are true or false, never null. Key a nullable slot column on a unique index instead.`,
        );
      }
    }
  });
}

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}
