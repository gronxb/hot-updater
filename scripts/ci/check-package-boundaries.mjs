// @ts-check
/**
 * Checks the package boundaries, from each workspace
 * package's package.json and sources, and the E2E harness's sources:
 *
 * - @hot-updater/server exports its root, the built-in adapters and the
 *   built-in plugins, and nothing else;
 * - hot-updater exports its root, which holds the config helpers,
 *   `secret`, and the built-in secrets adapters, `localSecrets()` and
 *   `infisical()`, and `./plugins`, and nothing else;
 * - no package has an export whose key names `internal` or test code, and no
 *   package but @hot-updater/test-utils publishes a spec, a test fixture or a
 *   test helper; a published package lists what it publishes in `files`;
 * - @hot-updater/protocol has no dependencies, and exports its root and
 *   `./native-artifact`, the artifact reader of `native-build import`, which
 *   no app imports;
 * - shared core and hosted packages do not import or install a mobile framework or its adapter;
 * - the mobile framework SDKs export their app API and Node-only
 *   build adapter, and neither they nor the
 *   packages it pulls in (dependencies, optional dependencies, and peers that
 *   are not optional) depend on @hot-updater/plugin-core or
 *   @hot-updater/server;
 * - @hot-updater/test-utils is only ever a devDependency, and no workspace
 *   package depends on itself through dependencies, devDependencies,
 *   optional dependencies or peers: a package that test-utils peers on, or
 *   that one of those depends on, takes test-utils from the workspace root;
 * - every import of a @hot-updater/* package, `vi.mock` included, names one
 *   of its exports, no relative import reaches into another package, and an
 *   import() or `vi` load whose specifier is computed is one this script
 *   lists; a spec this script lists may reach another package's private
 *   source, for the reason it gives;
 * - no package has an export only @hot-updater/test-utils imports;
 * - a hosted console never loads @hot-updater/cli-tools: @hot-updater/console
 *   doesn't install it, and no source under its `src/`, which a hosted
 *   build compiles, imports it. The local console's config module, which
 *   `hot-updater console` runs from the CLI that installs cli-tools, is the
 *   one source this script lists that may name it.
 *
 *   node scripts/ci/check-package-boundaries.mjs
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import ts from "typescript";

const root = path.resolve(import.meta.dirname, "../..");

/**
 * Server's exports: its root, the built-in adapters, and the built-in
 * plugins. Tooling reads a server through the definition's public
 * properties, not an entry of its own.
 */
const SERVER_EXPORTS = [
  ".",
  "./adapters/drizzle",
  "./adapters/kysely",
  "./adapters/mongodb",
  "./adapters/prisma",
  "./plugins",
  "./package.json",
];

/**
 * The CLI package's exports: its root, `defineConfig` with `secret`,
 * `localSecrets()`, and `infisical()`, and the official plugin factories.
 */
const HOT_UPDATER_EXPORTS = [".", "./package.json", "./plugins"];

/**
 * Sources whose import() computes its specifier: each loads a file by path,
 * which no import of a package names, and a new one needs a deliberate entry.
 */
const COMPUTED_IMPORTS = new Map([
  [
    "plugins/nitro-ui/scripts/bundle-ota.mjs",
    "loads the public release entry of the Nitro UI bundler and nitro-hermes installed by the app's CLI",
  ],
  [
    "plugins/nitro-ui/scripts/framework-id.mjs",
    "loads the public release entry of the Nitro UI bundler installed by the app's CLI",
  ],
  [
    "plugins/nitro-ui/scripts/fingerprint-inputs.mjs",
    "loads the installed Nitro UI CLI's app config, native module resolver, and bundler to fingerprint the same native inputs as the app",
  ],
  [
    "packages/hot-updater/src/utils/fingerprint/recorded.ts",
    "imports the installed adapter recorded in the app's fingerprint inputs",
  ],
  ["e2e/shared/contracts.spec.ts", "loads e2e's own control server"],
  [
    "e2e/shared/published.ts",
    "imports a package's published entry as the example app installs it",
  ],
  [
    "packages/hot-updater/agent/provision-client-credential.mjs",
    "runs the scaffold's migrate.ts",
  ],
  [
    "packages/hot-updater/scripts/build-infra-templates.mjs",
    "reads the provider sources the templates come from",
  ],
  [
    "packages/hot-updater/src/cliDocsLinks.spec.ts",
    "parses the docs content, which no package exports",
  ],
  [
    "packages/hot-updater/src/commands/agent/infra.spec.ts",
    "loads the scaffold it generated",
  ],
  [
    "packages/hot-updater/src/secretsSnippets.spec.ts",
    "runs the dotenvx snippet it extracted from the docs",
  ],
  [
    "packages/server/src/adapters/drizzle.spec.ts",
    "loads the schema file it generated",
  ],
]);

/**
 * Specs that import another package's private source, each with the reason
 * no public API serves it. A new one needs a deliberate entry.
 * @type {Map<string, string>}
 */
const PRIVATE_SOURCE_SPECS = new Map();

const TEST_UTILS = "@hot-updater/test-utils";

/**
 * @typedef {{
 *   name: string;
 *   dir: string;
 *   json: Record<string, any>;
 *   published: boolean;
 * }} Package
 */

/** The workspace's package directories, as pnpm-workspace.yaml lists them. */
const workspaceDirs = () => {
  const yaml = readFileSync(path.join(root, "pnpm-workspace.yaml"), "utf8");
  const globs = [
    ...(/^packages:\n((?:\s+-\s+.+\n?)+)/m.exec(yaml)?.[1] ?? "").matchAll(
      /-\s+["']?([^"'\n]+)["']?/g,
    ),
  ].map((match) => /** @type {string} */ (match[1]).trim());
  return globs.flatMap((glob) => {
    if (!glob.endsWith("/*")) return [path.join(root, glob)];
    const parent = path.join(root, glob.slice(0, -2));
    return existsSync(parent)
      ? readdirSync(parent).map((entry) => path.join(parent, entry))
      : [];
  });
};

/** @type {Package[]} */
const packages = workspaceDirs().flatMap((dir) => {
  const file = path.join(dir, "package.json");
  if (!existsSync(file)) return [];
  const json = JSON.parse(readFileSync(file, "utf8"));
  return [{ name: json.name, dir, json, published: json.private !== true }];
});
const byName = new Map(packages.map((pkg) => [pkg.name, pkg]));
const published = packages.filter((pkg) => pkg.published);

/** @type {string[]} */
const failures = [];
/** @param {string} rule @param {string} message */
const fail = (rule, message) => failures.push(`[${rule}] ${message}`);

/** @param {Package} pkg */
const exportKeys = (pkg) =>
  typeof pkg.json.exports === "object" && pkg.json.exports !== null
    ? Object.keys(pkg.json.exports)
    : [];

/** @param {Record<string, string> | undefined} deps */
const namesOf = (deps) => Object.keys(deps ?? {});

// Server exports exactly its root, built-in adapters, and built-in plugins.
const server = byName.get("@hot-updater/server");
if (server) {
  const keys = exportKeys(server).sort();
  const expected = [...SERVER_EXPORTS].sort();
  if (JSON.stringify(keys) !== JSON.stringify(expected)) {
    fail(
      "server-exports",
      `@hot-updater/server exports ${keys.join(", ")}; it may export only ${expected.join(", ")}.`,
    );
  }
}

// hot-updater exports exactly its root and plugins.
const cli = byName.get("hot-updater");
if (cli) {
  const keys = exportKeys(cli).sort();
  const expected = [...HOT_UPDATER_EXPORTS].sort();
  if (JSON.stringify(keys) !== JSON.stringify(expected)) {
    fail(
      "hot-updater-exports",
      `hot-updater exports ${keys.join(", ")}; it may export only ${expected.join(", ")}.`,
    );
  }
}

/** Export keys that name test code. */
const TEST_EXPORT = /(^|\/)(tests?|testing|test-utils|fixtures?|mocks?)(\/|$)/i;

// No internal or test exports, in any workspace package.
for (const pkg of packages) {
  for (const key of exportKeys(pkg)) {
    if (/internal/i.test(key)) {
      fail(
        "no-internal-exports",
        `${pkg.name} exports ${key}; another package uses only its public exports, and whatever else stays private to the package.`,
      );
    }
    if (pkg.name !== TEST_UTILS && TEST_EXPORT.test(key)) {
      fail(
        "tests-in-test-utils",
        `${pkg.name} exports ${key}; test code belongs in ${TEST_UTILS}.`,
      );
    }
  }
}

/**
 * Protocol's exports: its root, which apps import, and the store artifact
 * reader, a subpath so an app's JavaScript bundle never carries it.
 */
const PROTOCOL_EXPORTS = [".", "./native-artifact", "./package.json"];

// Protocol stands alone.
const protocol = byName.get("@hot-updater/protocol");
if (protocol) {
  const keys = exportKeys(protocol);
  if (
    keys.length !== PROTOCOL_EXPORTS.length ||
    !PROTOCOL_EXPORTS.every((key) => keys.includes(key))
  ) {
    fail(
      "protocol-exports",
      `@hot-updater/protocol exports ${keys.join(", ")}; it exports ${PROTOCOL_EXPORTS.join(", ")}.`,
    );
  }
  for (const field of [
    "dependencies",
    "peerDependencies",
    "optionalDependencies",
  ]) {
    const names = namesOf(protocol.json[field]);
    if (names.length > 0) {
      fail(
        "protocol-standalone",
        `@hot-updater/protocol has ${field} ${names.join(", ")}; it has none, so it runs anywhere.`,
      );
    }
  }
}

/** What installing `pkg` pulls in: dependencies, optional ones, and peers not marked optional. */
const installed = (/** @type {Package} */ pkg) => {
  const optionalPeers = pkg.json.peerDependenciesMeta ?? {};
  return [
    ...namesOf(pkg.json.dependencies),
    ...namesOf(pkg.json.optionalDependencies),
    ...namesOf(pkg.json.peerDependencies).filter(
      (name) => optionalPeers[name]?.optional !== true,
    ),
  ];
};

const appSdks = ["@hot-updater/react-native", "@hot-updater/nitro-ui"];
const neutralHosts = new Set([
  "@hot-updater/native-core",
  "@hot-updater/protocol",
  "@hot-updater/plugin-core",
  "@hot-updater/server",
  "@hot-updater/console",
  "@hot-updater/bsdiff",
  "@hot-updater/plugin-insights",
  "@hot-updater/plugin-remote-config",
  "@hot-updater/plugin-api-keys",
  "@hot-updater/storage-s3",
  "@hot-updater/postgres",
  "@hot-updater/standalone",
  "@hot-updater/neon",
  "@hot-updater/aws",
  "@hot-updater/azure",
  "@hot-updater/cloudflare",
  "@hot-updater/firebase",
  "@hot-updater/supabase",
  "@hot-updater/vercel",
]);

/** npm package names, independent of the imported subpath. */
const packageNameOf = (/** @type {string} */ specifier) =>
  specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/");

const rnPackages = new Set([
  "react-native",
  "expo",
  "expo-updates",
  "expo-modules-core",
  "metro",
  "@expo/cli",
  "@expo/metro-config",
  "@expo/fingerprint",
  "@hot-updater/react-native",
  "@hot-updater/bare",
  "@hot-updater/expo",
  "@hot-updater/rock",
  "@hot-updater/one",
  "@hot-updater-internal/react-native-tools",
]);
const rnPackagePrefixes = [
  "react-native-",
  "@react-native/",
  "@react-native-community/",
  "@rock-js/",
  "metro-",
];
const isRnModule = (/** @type {string} */ specifier) => {
  const name = packageNameOf(specifier);
  return (
    rnPackages.has(name) ||
    rnPackagePrefixes.some((prefix) => name.startsWith(prefix))
  );
};
const isFrameworkModule = (/** @type {string} */ specifier) => {
  const name = packageNameOf(specifier);
  return (
    isRnModule(name) ||
    name === "@hot-updater/nitro-ui" ||
    name === "nitro-core" ||
    name === "nitro-ui" ||
    name.startsWith("nitro-ui-")
  );
};

// Adapter tooling data ships as a file, not as a package field or export.
const metadataPackages = new Set([
  ...appSdks,
  "@hot-updater/expo",
  "@hot-updater/rock",
]);
for (const pkg of packages) {
  if (Object.hasOwn(pkg.json, "hotUpdater")) {
    fail(
      "adapter-metadata",
      `${pkg.name} keeps adapter metadata in package.json.`,
    );
  }
  const hasMetadata = existsSync(path.join(pkg.dir, "metadata.json"));
  if (!metadataPackages.has(pkg.name) && !hasMetadata) continue;
  if (
    !hasMetadata ||
    !pkg.json.files?.includes("metadata.json") ||
    exportKeys(pkg).some((key) =>
      ["./metadata", "./metadata.json", "./hot-updater"].includes(key),
    ) ||
    JSON.stringify(pkg.json.exports ?? {}).includes('"./metadata.json"')
  ) {
    fail(
      "adapter-metadata",
      `${pkg.name} must ship metadata.json in files without exporting it.`,
    );
  }
}

// The app root and config-time adapter are separate entrypoints.
for (const name of appSdks) {
  const sdk = byName.get(name);
  if (!sdk) continue;
  const keys = exportKeys(sdk).filter((key) => key !== "./package.json");
  if (keys.length !== 2 || !keys.includes(".") || !keys.includes("./adapter")) {
    fail(
      "app-sdk-root",
      `${name} exports ${keys.join(", ")}; expected the app root and ./adapter.`,
    );
  }
}

// Follow workspace dependencies, including their direct external peers.
for (const host of packages.filter(
  (pkg) => neutralHosts.has(pkg.name) || appSdks.includes(pkg.name),
)) {
  const neutral = neutralHosts.has(host.name);
  const seen = new Set([host.name]);
  const queue = [[host.name]];
  for (const chain of queue) {
    const pkg = byName.get(/** @type {string} */ (chain.at(-1)));
    if (!pkg) continue;
    const dependencies = installed(pkg);
    // A neutral package cannot declare an optional peer on a specific mobile framework either.
    if (neutral && pkg === host)
      dependencies.push(...namesOf(pkg.json.peerDependencies));
    for (const dep of dependencies) {
      if (seen.has(dep)) continue;
      seen.add(dep);
      const next = [...chain, dep];
      if (neutral && isFrameworkModule(dep)) {
        fail(
          "framework-neutral",
          `${next.join(" -> ")}: the app's SDK or build adapter owns this dependency.`,
        );
      } else if (
        !neutral &&
        ((host.name === "@hot-updater/nitro-ui" && isRnModule(dep)) ||
          appSdks.includes(dep) ||
          dep === "@hot-updater/plugin-core" ||
          dep === "@hot-updater/server")
      ) {
        fail(
          "app-sdk-closure",
          `${next.join(" -> ")}: keep the app install closure specific to its SDK and free of server packages.`,
        );
      } else if (byName.has(dep)) {
        queue.push(next);
      }
    }
  }
}

// Test utilities are a development dependency only, in any workspace package.
for (const pkg of packages) {
  for (const field of [
    "dependencies",
    "peerDependencies",
    "optionalDependencies",
  ]) {
    if (namesOf(pkg.json[field]).includes(TEST_UTILS)) {
      fail(
        "test-utils-dev-only",
        `${pkg.name} lists ${TEST_UTILS} in ${field}; a package's own specs use it as a devDependency.`,
      );
    }
  }
}

// The workspace graph has no cycle. test-utils peers on the packages it tests
// (protocol, plugin-core, plugin-insights, server), so those and everything
// they depend on take test-utils, and any other package their specs use,
// from the root package.json; pnpm and nx then order the workspace.
{
  /** @param {Package} pkg */
  const edgesOf = (pkg) =>
    [
      "dependencies",
      "devDependencies",
      "optionalDependencies",
      "peerDependencies",
    ].flatMap((field) =>
      namesOf(pkg.json[field]).filter((name) => byName.has(name)),
    );
  /** @type {Map<string, "visiting" | "done">} */
  const state = new Map();
  /** @type {string[]} */
  const trail = [];
  /** @param {string} name @returns {string[] | undefined} */
  const cycleFrom = (name) => {
    if (state.get(name) === "done") return undefined;
    if (state.get(name) === "visiting") {
      return [...trail.slice(trail.indexOf(name)), name];
    }
    state.set(name, "visiting");
    trail.push(name);
    for (const next of edgesOf(/** @type {Package} */ (byName.get(name)))) {
      const cycle = cycleFrom(next);
      if (cycle) return cycle;
    }
    trail.pop();
    state.set(name, "done");
    return undefined;
  };
  for (const pkg of packages) {
    const cycle = cycleFrom(pkg.name);
    if (cycle) {
      fail(
        "acyclic-workspace",
        `${cycle.join(" -> ")} is a dependency cycle; list the package a spec needs in the root package.json instead.`,
      );
      break;
    }
  }
}

/** A `files` pattern as a regular expression over a package-relative path. */
const patternOf = (/** @type {string} */ glob) => {
  const source = glob
    .replace(/^\.\//, "")
    .replace(/\/$/, "")
    .split(/(\*\*\/|\*\*|\*)/)
    .map((part) =>
      part === "**/"
        ? "(?:.*/)?"
        : part === "**"
          ? ".*"
          : part === "*"
            ? "[^/]*"
            : part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"),
    )
    .join("");
  // A pattern names the path itself, or a directory holding it.
  return new RegExp(`^${source}(?:/.*)?$`);
};

/** @param {string} dir @param {string} base @returns {string[]} */
const walk = (dir, base = dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules") return [];
    const full = path.join(dir, entry.name);
    return entry.isDirectory()
      ? walk(full, base)
      : [path.relative(base, full).split(path.sep).join("/")];
  });

/** Specs, fixtures, and test helpers, by the names this repository gives them. */
const TEST_FILE = new RegExp(
  [
    String.raw`(^|/)(__tests__|__fixtures__|__mocks__)/`,
    // JUnit sources, such as android/src/test.
    String.raw`(^|/)src/test/`,
    // Xcode test targets.
    String.raw`(^|/)Tests?/`,
    String.raw`\.(spec|test)\.[cm]?[jt]sx?$`,
    String.raw`[.-]?test-?([Ff]ixtures?|[Uu]tils?)\.[cm]?[jt]sx?$`,
    String.raw`\.integration-fixture\.[cm]?[jt]s$`,
    String.raw`(^|/)(test|\w+Test)[A-Z]\w*\.[cm]?[jt]sx?$`,
  ].join("|"),
);

// What a package publishes, which `files` lists, holds no specs, fixtures
// or test helpers.
for (const pkg of published) {
  if (pkg.name === TEST_UTILS) continue;
  const files = pkg.json.files;
  if (!Array.isArray(files)) {
    fail(
      "tests-in-test-utils",
      `${pkg.name} has no files; list what it publishes, so its specs and test helpers stay out.`,
    );
    continue;
  }
  const include = files.filter((f) => !f.startsWith("!")).map(patternOf);
  const exclude = files
    .filter((f) => f.startsWith("!"))
    .map((f) => patternOf(f.slice(1)));
  const shipped = walk(pkg.dir).filter(
    (file) =>
      include.some((re) => re.test(file)) &&
      !exclude.some((re) => re.test(file)),
  );
  if (pkg.name === "@hot-updater/native-core") {
    // Native dependency edges live in Swift, Gradle, Kotlin and C/C++ rather than npm.
    // A filename such as index.ios.bundle in an older manifest is a wire identifier.
    const bindings = [
      /\b(?:com\.facebook\.react|com\.margelo\.nitro|expo\.modules|ReactAndroid|NitroModules)\b/u,
      /\b(?:import\s+|canImport\(\s*)(?:React(?:[A-Z_]\w*)?|NitroUI\w*|Expo(?:ModulesCore)?)\b/u,
      /#(?:import|include)\s*[<"](?:React|ReactCommon|react|jsi)\//u,
      /github\.com\/(?:facebook\/react-native|margelo\/(?:nitro-ui|nitro))\b/u,
    ];
    for (const file of shipped.filter((f) =>
      /\.(?:swift|gradle|kts?|java|[ch](?:pp)?|[cm]m?)$|CMakeLists\.txt$/u.test(
        f,
      ),
    )) {
      const code = readFileSync(path.join(pkg.dir, file), "utf8")
        .replace(/\/\*[\s\S]*?\*\//gu, "")
        .replace(/^\s*\/\/.*$/gmu, "");
      if (bindings.some((binding) => binding.test(code))) {
        fail(
          "framework-neutral",
          `${pkg.name}/${file} references a mobile framework binding; keep it in the framework's native SDK.`,
        );
      }
    }
  }
  const tests = shipped.filter((file) => TEST_FILE.test(file));
  if (tests.length > 0) {
    fail(
      "tests-in-test-utils",
      `${pkg.name} publishes ${tests.slice(0, 3).join(", ")}${tests.length > 3 ? ` and ${tests.length - 3} more` : ""}; its files leave out specs, fixtures and test helpers, which belong in ${TEST_UTILS}.`,
    );
  }
}

/** Escapes `text` for a regular expression. */
const escape = (/** @type {string} */ text) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether `subpath` is one of the package's exports, patterns included. */
const exports = (/** @type {Package} */ pkg, /** @type {string} */ subpath) =>
  exportKeys(pkg).some((key) =>
    key.includes("*")
      ? new RegExp(`^${key.split("*").map(escape).join(".+")}$`).test(subpath)
      : key === subpath,
  ) ||
  (subpath === "." && exportKeys(pkg).length === 0 && "main" in pkg.json);

const SOURCE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const SKIP = new Set([
  "node_modules",
  "dist",
  "build",
  "ios",
  "android",
  ".nx",
  ".output",
  ".turbo",
]);
/**
 * A package's build output: `lib` beside its `src`, as react-native's and
 * the console's; `src/lib` is source.
 */
const isOutput = (/** @type {string} */ dir, /** @type {string} */ name) =>
  SKIP.has(name) || (name === "lib" && existsSync(path.join(dir, "src")));
/** @param {string} dir @returns {string[]} */
const sources = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (isOutput(dir, entry.name) || entry.name.startsWith(".")) return [];
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(full);
    return SOURCE.test(entry.name) ? [full] : [];
  });

/** The package whose directory holds `file`. */
const ownerOf = (/** @type {string} */ file) =>
  packages.find(
    (pkg) => file === pkg.dir || file.startsWith(`${pkg.dir}${path.sep}`),
  );

/** `vi` calls that load a module by its specifier. */
const VI_LOADS = new Set(["mock", "doMock", "importActual", "importMock"]);

/**
 * What a source imports: its static and literal dynamic imports, the modules
 * `vi.mock` and its kin name, and whether an import() computes its specifier.
 */
const importsOf = (/** @type {string} */ file, /** @type {string} */ text) => {
  const specifiers = ts
    .preProcessFile(text, true, true)
    .importedFiles.map(({ fileName }) => fileName);
  let computed = false;
  if (/\bimport\s*\(|\bvi\s*\./.test(text)) {
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
    /** @param {ts.Node} node */
    const visit = (node) => {
      if (ts.isCallExpression(node)) {
        const [first] = node.arguments;
        const literal =
          first !== undefined &&
          (ts.isStringLiteral(first) ||
            ts.isNoSubstitutionTemplateLiteral(first));
        if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
          if (!literal) computed = true;
        } else if (
          ts.isPropertyAccessExpression(node.expression) &&
          ts.isIdentifier(node.expression.expression) &&
          node.expression.expression.text === "vi" &&
          VI_LOADS.has(node.expression.name.text)
        ) {
          if (literal) specifiers.push(first.text);
          else computed = true;
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return { specifiers, computed };
};

/** Importers of each package export, by `name subpath`. */
/** @type {Map<string, Set<string>>} */
const importers = new Map();

/**
 * Sources outside any package that reach the packages as an app does: the
 * E2E harness and GitHub Actions.
 */
const OUTSIDE = [
  { name: "e2e", dir: path.join(root, "e2e"), json: {}, published: false },
  {
    name: "actions",
    dir: path.join(root, "actions"),
    json: {},
    published: false,
  },
];

// Imports name published exports, and stay inside their own package.
for (const pkg of [...packages, ...OUTSIDE]) {
  if (!existsSync(pkg.dir)) continue;
  for (const file of sources(pkg.dir)) {
    const text = readFileSync(file, "utf8");
    const at = path.relative(root, file).split(path.sep).join("/");
    if (pkg.name === "actions" && TEST_FILE.test(at)) continue;
    const neutralSource =
      (neutralHosts.has(pkg.name) || pkg.name === "actions") &&
      !TEST_FILE.test(at);
    const nitroSource =
      pkg.name === "@hot-updater/nitro-ui" && !TEST_FILE.test(at);
    if (
      !neutralSource &&
      !nitroSource &&
      !/@hot-updater\/|\.\.\/|\bimport\s*\(/.test(text)
    )
      continue;
    const { specifiers, computed } = importsOf(file, text);
    const privateSource = PRIVATE_SOURCE_SPECS.has(at);
    if (computed && !COMPUTED_IMPORTS.has(at) && !privateSource) {
      fail(
        "public-imports",
        `${at} computes an import() specifier, which no check can follow; import a package's exports by name, or list the file in COMPUTED_IMPORTS with what it loads.`,
      );
    }
    for (const specifier of specifiers) {
      if (
        (neutralSource && isFrameworkModule(specifier)) ||
        (nitroSource && isRnModule(specifier))
      ) {
        fail(
          "framework-neutral",
          `${at} imports ${specifier}; keep framework imports in their SDK or adapter.`,
        );
      }
      if (specifier.startsWith(".")) {
        const target = path.resolve(path.dirname(file), specifier);
        const owner = ownerOf(target);
        if (owner && owner !== pkg && !privateSource) {
          fail(
            "public-imports",
            `${at} imports ${specifier}, inside ${owner.name}; import that package's exports by name.`,
          );
        }
        continue;
      }
      const match = /^(@hot-updater\/[^/]+)(\/.*)?$/.exec(specifier);
      if (!match) continue;
      const target = byName.get(/** @type {string} */ (match[1]));
      if (!target) continue;
      const subpath = match[2] ? `.${match[2]}` : ".";
      if (!exports(target, subpath)) {
        fail(
          "public-imports",
          `${at} imports ${specifier}, which ${target.name} does not export; import one of its exports.`,
        );
        continue;
      }
      if (target !== pkg && !OUTSIDE.includes(pkg)) {
        const key = `${target.name} ${subpath}`;
        if (!importers.has(key)) importers.set(key, new Set());
        importers.get(key)?.add(pkg.name);
      }
    }
  }
}

// The store artifact reader is tooling's: an app's bundle never carries it.
for (const sdk of appSdks) {
  if (importers.get("@hot-updater/protocol ./native-artifact")?.has(sdk)) {
    fail(
      "protocol-exports",
      `${sdk} imports the CLI's artifact reader; an app imports protocol's root only.`,
    );
  }
}

/**
 * Console sources that may name cli-tools, each with the reason. A hosted
 * build compiles every other source under the console's `src/`.
 */
const LOCAL_CONSOLE_CLI_TOOLS = new Map([
  [
    "packages/console/src/vite-internal.ts",
    "the local console's virtual config module, a string only the local mode loads",
  ],
]);

// A hosted console never loads cli-tools, whose native bindings
// (oxc-parser, oxc-transform) and unconfig don't belong in it.
const consolePackage = byName.get("@hot-updater/console");
if (consolePackage) {
  const CLI_TOOLS = "@hot-updater/cli-tools";
  if (installed(consolePackage).includes(CLI_TOOLS)) {
    fail(
      "hosted-console",
      `@hot-updater/console installs ${CLI_TOOLS}; a hosted console never loads it, and the local console takes it, an optional peer, from the CLI that runs it.`,
    );
  }
  const src = path.join(consolePackage.dir, "src");
  for (const file of existsSync(src) ? sources(src) : []) {
    const at = path.relative(root, file).split(path.sep).join("/");
    if (TEST_FILE.test(at)) continue;
    const text = readFileSync(file, "utf8");
    if (!text.includes(CLI_TOOLS)) continue;
    const { specifiers } = importsOf(file, text);
    if (
      specifiers.some(
        (specifier) =>
          specifier === CLI_TOOLS || specifier.startsWith(`${CLI_TOOLS}/`),
      )
    ) {
      fail(
        "hosted-console",
        `${at} imports ${CLI_TOOLS}, which a hosted console build would bundle; keep the console's own copy of what it needs.`,
      );
    } else if (!LOCAL_CONSOLE_CLI_TOOLS.has(at)) {
      fail(
        "hosted-console",
        `${at} names ${CLI_TOOLS}; only the local console's config module loads it. List the file in LOCAL_CONSOLE_CLI_TOOLS with the reason, if only the local console runs it.`,
      );
    }
  }
}

// An export exists for its users, not for test-utils alone.
for (const [key, users] of importers) {
  const [name, subpath] = key.split(" ");
  if (name === TEST_UTILS || subpath === "." || subpath === "./package.json") {
    continue;
  }
  if (users.size === 1 && users.has(TEST_UTILS)) {
    fail(
      "no-test-only-exports",
      `${name} exports ${subpath} that only ${TEST_UTILS} imports; give it a reason of its own, or keep the code in ${TEST_UTILS}.`,
    );
  }
}

if (failures.length > 0) {
  console.error(
    [
      `Package boundaries broken (${failures.length}). Each rule is listed atop scripts/ci/check-package-boundaries.mjs.`,
      ...failures.map((failure) => `  ${failure}`),
    ].join("\n"),
  );
  process.exitCode = 1;
} else {
  console.log(
    `Package boundaries hold across ${packages.length} workspace packages, ${published.length} of them published.`,
  );
}
