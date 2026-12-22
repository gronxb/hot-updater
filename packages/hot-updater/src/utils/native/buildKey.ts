import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";

import { parse as parsePbxproj } from "@bacons/xcode/json";
import { reactNativeBuildKeyRules } from "@hot-updater-internal/react-native-tools/build-key";
import { usesSwiftPackageManager } from "@hot-updater-internal/react-native-tools/sandbox";
import { provisioningProfileDirs } from "@hot-updater/apple-helper";
import {
  CREDENTIAL_ENV_NAMES,
  isSecretRef,
  maskSecretValues,
} from "@hot-updater/cli-tools";
import type {
  NativeBuildKeyGradleBranch,
  NativeBuildKeyRules,
  NativeBuildLinkedInputsProvider,
  Platform,
} from "@hot-updater/plugin-core";
import { execa } from "execa";
import fg from "fast-glob";
import plist from "plist";

import { fallbackReactNativeLinkedInputs } from "../fingerprint/fallback";
import type { NativeBuildArtifactKind } from "./createNativeBuild";

/**
 * What computes a native build key. Change it with any change to what is
 * hashed or how, so every cached build misses once instead of matching a key
 * that means something else.
 */
export const NATIVE_BUILD_KEY_ENGINE = "hot-updater/native-build@2";

/** A native build key: the engine's prefix and a SHA-256. */
export const NATIVE_BUILD_KEY_PATTERN = /^nbk1:[0-9a-f]{64}$/;

/**
 * What a native build key hashes, by component, as meta.json records it so a
 * later key can say what changed. Values are digests, names, and tool
 * versions: never a secret's value.
 */
export interface NativeBuildKeyComponents {
  readonly engine: string;
  /** Every file of the git repository but the CLI's own output: path → git object ID. */
  readonly files: Readonly<Record<string, string>>;
  /**
   * Inputs git ignores that the build reads: the native projects' ignored
   * files, `.env*` files, the package manager's install state, the native
   * packages installed in node_modules and every package autolinking links,
   * and the ignored files of the repository's packages. Name → SHA-256.
   */
  readonly inputs: Readonly<Record<string, string>>;
  /**
   * What the build adapter's linker links, as it prints it, without this
   * machine's directories, such as React Native's config. Name → SHA-256.
   */
  readonly autolinking: Readonly<Record<string, string>>;
  /** The scheme's settings and what the build embeds. */
  readonly settings: Readonly<Record<string, string>>;
  /** Who signs: certificate and key IDs, never a password or a key. */
  readonly signing: Readonly<Record<string, string>>;
  /** The tools that build, such as Xcode's version or the JDK's. */
  readonly toolchain: Readonly<Record<string, string>>;
  /** Environment variables the build reads: name → SHA-256 of the value. */
  readonly env: Readonly<Record<string, string>>;
}

export type NativeBuildKey =
  | {
      readonly key: string;
      readonly components: NativeBuildKeyComponents;
      readonly uncacheable: null;
    }
  | {
      readonly key: null;
      readonly components: null;
      /** Why no build can be reused, as a sentence. */
      readonly uncacheable: string;
    };

/** The signing identity a build signs with, resolved by the caller. */
export interface NativeBuildKeySigning {
  /** The release keystore of `signing.keystore`. */
  readonly androidKeystore?: {
    readonly storeFile: string;
    readonly storePassword: string;
    readonly keyAlias: string;
  };
  /** The App Store Connect API key of `signing.ascApiKey`. */
  readonly ascApiKey?: { readonly keyId: string; readonly issuerId: string };
}

export interface NativeBuildKeyInput {
  readonly cwd: string;
  readonly platform: Platform;
  /** The `nativeBuild` scheme's name. */
  readonly scheme: string;
  /** The scheme as the build reads it, with its defaults. */
  readonly schemeConfig: Readonly<Record<string, unknown>>;
  readonly artifactKind: NativeBuildArtifactKind;
  readonly channel: string;
  /**
   * The channel `--channel` stamps into the artifact, or null (or left out)
   * without one: a stamped build never shares a key with an unstamped one,
   * even when both embed the same channel.
   */
  readonly channelOverride?: string | null;
  readonly fingerprintHash: string | null;
  readonly appVersion: string | null;
  /** Where the artifact is copied, which the key leaves out. */
  readonly outputPath: string;
  /** The config's `cacheDir`, absolute, or null when caching is off. */
  readonly cacheDir: string | null;
  readonly signing: NativeBuildKeySigning;
  /** The Hot Updater CLI's version. */
  readonly hotUpdaterVersion: string;
  /**
   * The config's build adapter, such as `bare`, `rock`, or `expo`, whose
   * native project's autolinking command lists what the build links.
   */
  readonly buildAdapter?: string;
  readonly runtime?: string;
  readonly linkedNativeInputs?: NativeBuildLinkedInputsProvider;
  readonly linkedNativeHash?: (platform: Platform) => Promise<string>;
  /** The build adapter's `nativeBuild.buildKeyRules`. */
  readonly buildKeyRules?: NativeBuildKeyRules;
  readonly env?: NodeJS.ProcessEnv;
  /** The build tools' versions; tests replace the real probes. */
  readonly readToolchain?: (
    platform: Platform,
    context: ToolchainContext,
  ) => Promise<Record<string, string>>;
}

/** Why a build can't be reused: thrown inside, returned as `uncacheable`. */
class Uncacheable extends Error {}

const sha256 = (data: string | Uint8Array) =>
  createHash("sha256").update(data).digest("hex");

const toPosix = (filePath: string) => filePath.split(path.sep).join("/");

/**
 * JSON with object keys sorted, so the order things are read in doesn't
 * count, and a `secret()` as its name, which JSON would drop as a function.
 */
const stableStringify = (value: unknown): string =>
  JSON.stringify(value, (_key, entry: unknown) =>
    isSecretRef(entry)
      ? `secret(${JSON.stringify(entry.name)})`
      : entry && typeof entry === "object" && !Array.isArray(entry)
        ? Object.fromEntries(
            Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1)),
          )
        : entry,
  );

/**
 * Directories a build or an editor writes, never an input: a build that
 * writes into node_modules or the native projects leaves the next key as it
 * was.
 */
const GENERATED_SEGMENTS = new Set([
  "node_modules",
  "build",
  "Pods",
  ".gradle",
  ".cxx",
  ".kotlin",
  "DerivedData",
  "xcuserdata",
  ".idea",
  ".hot-updater",
  ".git",
]);

const isGenerated = (relativePath: string) =>
  relativePath.split("/").some((segment) => GENERATED_SEGMENTS.has(segment)) ||
  path.posix.basename(relativePath) === ".DS_Store";

const GENERATED_GLOBS = [
  ...[...GENERATED_SEGMENTS].map((segment) => `**/${segment}/**`),
  "**/.DS_Store",
];

/**
 * Names whose values are credentials: they never enter the key, since a
 * password or a token decides who may publish, not what is built.
 */
const CREDENTIAL_NAME =
  /PASSWORD|PASSWD|PASSPHRASE|STOREPASS|KEYPASS|(?:^|_)PASS(?:_|$)|SECRET|TOKEN|PRIVATE|CREDENTIAL|SERVICE_ROLE|SERVICE_ACCOUNT|ACCESS_KEY|SIGNING_KEY|KEYSTORE|CONNECTION_STRING|DATABASE_URL|_DSN$|SESSION/i;

/**
 * Hot Updater's own variables configure the CLI and its servers, not the
 * app: any key among them, such as `HOT_UPDATER_API_KEY`, is a credential.
 */
const HOT_UPDATER_KEY_NAME = /^HOT_UPDATER_\w*KEY/;

const HOT_UPDATER_CREDENTIAL_NAMES = new Set<string>(
  Object.values(CREDENTIAL_ENV_NAMES).flatMap((fields) => fields.flat()),
);

/** Whether a variable's name says it holds a credential. */
type CredentialName = (name: string) => boolean;

/**
 * Whether `name` holds a credential. A variable the framework bundles into
 * the app, by one of `publicPrefixes`, is public whatever its name, and keys
 * the build; a value the CLI masks is still left out.
 */
const credentialName =
  (publicPrefixes: readonly string[]): CredentialName =>
  (name) =>
    !publicPrefixes.some((prefix) => name.startsWith(prefix)) &&
    (CREDENTIAL_NAME.test(name) ||
      HOT_UPDATER_KEY_NAME.test(name) ||
      HOT_UPDATER_CREDENTIAL_NAMES.has(name));

/** Whether `value` holds a secret the CLI resolved, which its logs mask. */
const isSecretValue = (value: string) => maskSecretValues(value) !== value;

/**
 * A value with this machine's directories written relative, so another
 * machine computes the same key: the repository root and the home directory.
 */
const machineIndependent = (value: string, root: string) =>
  value.split(root).join("<root>").split(os.homedir()).join("~");

/**
 * Environment variables every build reads by prefix, whatever the project
 * names, beside its framework's: Gradle's project properties only reach an
 * Android build.
 */
const ENV_PREFIXES = {
  ios: ["HOT_UPDATER_"],
  android: ["ORG_GRADLE_PROJECT_", "HOT_UPDATER_"],
} as const satisfies Record<Platform, readonly string[]>;
/** Environment variables every build reads, as JavaScript tooling does. */
const ENV_NAMES = ["NODE_ENV"];

/**
 * Package folders only one platform's build reads, beside its framework's:
 * the other platform's key leaves them out.
 */
const PLATFORM_DIRS = {
  ios: ["ios", "apple", "macos"],
  android: ["android"],
} as const satisfies Record<Platform, readonly string[]>;

/**
 * Legacy: a build adapter from before `nativeBuild.buildKeyRules` is keyed
 * with React Native's rules, as every build was.
 */
const LEGACY_BUILD_KEY_RULES: NativeBuildKeyRules = reactNativeBuildKeyRules;

/** The shell's own variables, which a script names but no build input sets. */
const SYSTEM_ENV_NAMES = new Set([
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "TMPDIR",
  "PWD",
  "OLDPWD",
  "TERM",
  "TERM_PROGRAM",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "SHLVL",
  "_",
]);

/** The environment variables a file reads, and whether it reads any by a computed name. */
type EnvReads = { readonly names: string[]; readonly dynamic: boolean };

/** A scanner of literal reads and of reads by a computed name. */
const patternReads =
  (literal: RegExp, dynamic: readonly RegExp[]) =>
  (contents: string): EnvReads => ({
    names: [...contents.matchAll(literal)].flatMap(([, name]) =>
      name ? [name] : [],
    ),
    dynamic: dynamic.some((pattern) => pattern.test(contents)),
  });

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/**
 * JavaScript's reads of `process.env`: each must be a member by its name
 * (`process.env.NAME`, `process.env["NAME"]`) or a destructuring of names
 * (`const { NAME } = process.env`). Any other use, such as a spread, a
 * computed member, or passing the object on, reads names no key can follow.
 */
const javaScriptReads = (contents: string): EnvReads => {
  const names: string[] = [];
  let dynamic = false;
  for (const match of contents.matchAll(/\bprocess\.env\b/g)) {
    const before = contents.slice(0, match.index);
    const after = contents.slice(match.index + match[0].length);
    const member =
      /^\s*\??\.\s*([A-Za-z_$][\w$]*)/.exec(after) ??
      /^\s*(?:\?\.)?\[\s*(["'`])([A-Za-z_$][\w$]*)\1\s*\]/.exec(after);
    if (member) {
      names.push(member[2] ?? member[1]!);
      continue;
    }
    const pattern = /\{([^{}]*)\}\s*=\s*$/.exec(before);
    const entries = pattern?.[1]!.split(",").map((entry) => entry.trim());
    if (!entries || entries.some((entry) => entry.startsWith("..."))) {
      dynamic = true;
      continue;
    }
    for (const entry of entries) {
      const name = entry
        .split(/[:=]/)[0]!
        .trim()
        .replace(/^(["'])(.*)\1$/, "$2");
      if (IDENTIFIER.test(name)) names.push(name);
    }
  }
  return { names, dynamic };
};

/** Files that configure the build, and how each reads the environment. */
type EnvReader = {
  readonly pattern: RegExp;
  readonly scan: (contents: string) => EnvReads;
};

/**
 * The files that configure every build, and how each reads the environment:
 * by names it spells out, which the key follows, or by a computed name,
 * which it can't.
 */
const ENV_READS: readonly EnvReader[] = [
  {
    // Gradle, in Groovy or Kotlin.
    pattern: /\.gradle(\.kts)?$/,
    scan: patternReads(
      /(?:System\.getenv|providers\.environmentVariable)\(\s*["']([A-Za-z_][A-Za-z0-9_]*)["']/g,
      [
        /System\.getenv\(\s*\)/,
        /System\.getenv\(\s*[^"'\s)]/,
        /providers\.environmentVariable\(\s*[^"'\s)]/,
        /providers\.environmentVariablesPrefixedBy\(/,
      ],
    ),
  },
  {
    // CocoaPods' Podfile, in Ruby.
    pattern: /(^|\/)Podfile$/,
    scan: patternReads(
      /ENV(?:\[|\.fetch\()\s*["']([A-Za-z_][A-Za-z0-9_]*)["']/g,
      [
        /ENV\[\s*[^"'\s\]]/,
        /ENV\.fetch\(\s*[^"'\s)]/,
        /ENV\.(?:to_h|to_hash|each|each_pair|select|filter|keys|map)\b/,
      ],
    ),
  },
  {
    // Xcode build phases, and the environment files they source.
    pattern: /\.pbxproj$|(^|\/)\.xcode\.env(\.local)?$/,
    scan: patternReads(/\$(?:\{|\()?([A-Z_][A-Z0-9_]*)/g, []),
  },
];

/**
 * JavaScript the app bundles, whose `process.env` reads by name Babel
 * inlines; any other use of `process.env` stays a runtime read of an
 * object the app doesn't have, which builds nothing.
 */
const SOURCE_FILE = /\.(c|m)?(j|t)sx?$/;

/** What keys one platform's build: every build's rules, with its framework's. */
interface KeyRules {
  readonly envPrefixes: readonly string[];
  readonly envNames: readonly string[];
  readonly envReads: readonly EnvReader[];
  readonly publicEnvPrefixes: readonly string[];
  readonly credentialName: CredentialName;
  /** Package folders only the other platform's build reads. */
  readonly otherPlatformDirs: readonly string[];
  readonly gradleBranches: readonly NativeBuildKeyGradleBranch[];
}

/** A pattern without the flags that make `test` remember a position. */
const stateless = (pattern: RegExp) =>
  pattern.global || pattern.sticky
    ? new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, ""))
    : pattern;

const keyRules = (rules: NativeBuildKeyRules, platform: Platform): KeyRules => {
  const other: Platform = platform === "ios" ? "android" : "ios";
  const publicEnvPrefixes = rules.publicEnvPrefixes ?? [];
  return {
    envPrefixes: [
      ...ENV_PREFIXES[platform],
      ...(rules.envPrefixes?.[platform] ?? []),
    ],
    envNames: [...ENV_NAMES, ...(rules.envNames ?? [])],
    envReads: [
      ...ENV_READS,
      ...(rules.configFiles ?? []).map((pattern) => ({
        pattern: stateless(pattern),
        scan: javaScriptReads,
      })),
    ],
    publicEnvPrefixes,
    credentialName: credentialName(publicEnvPrefixes),
    otherPlatformDirs: [
      ...PLATFORM_DIRS[other],
      ...(rules.platformDirs?.[other] ?? []),
    ],
    gradleBranches: rules.gradleBranches ?? [],
  };
};

/**
 * SHA-256s of files, kept across runs by size, modification time, and inode,
 * as git's index keeps object IDs: a file whose modification time is too
 * recent to tell a later write apart is hashed again.
 */
class FileHashes {
  private readonly entries = new Map<
    string,
    { s: number; m: number; i: number; h: string }
  >();
  private readonly used = new Set<string>();
  private readonly loadedAtMs = Date.now();

  private constructor(private readonly file: string | null) {}

  static async open(file: string | null): Promise<FileHashes> {
    const cache = new FileHashes(file);
    if (file !== null) {
      try {
        const parsed = JSON.parse(await fs.readFile(file, "utf8")) as Record<
          string,
          { s: number; m: number; i: number; h: string }
        >;
        for (const [key, entry] of Object.entries(parsed)) {
          cache.entries.set(key, entry);
        }
      } catch {
        // No cache yet, or one this version can't read: every file is hashed.
      }
    }
    return cache;
  }

  async hash(absolutePath: string): Promise<string> {
    const stat = await fs.stat(absolutePath);
    this.used.add(absolutePath);
    const cached = this.entries.get(absolutePath);
    if (
      cached &&
      cached.s === stat.size &&
      cached.m === stat.mtimeMs &&
      cached.i === stat.ino &&
      stat.mtimeMs < this.loadedAtMs - 2_000
    ) {
      return cached.h;
    }
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(absolutePath)) {
      hash.update(chunk as Buffer);
    }
    const h = hash.digest("hex");
    this.entries.set(absolutePath, {
      s: stat.size,
      m: stat.mtimeMs,
      i: stat.ino,
      h,
    });
    return h;
  }

  /** Writes the files this run hashed, and forgets the rest. */
  async save(): Promise<void> {
    if (this.file === null) return;
    const kept = Object.fromEntries(
      [...this.entries].filter(([key]) => this.used.has(key)),
    );
    try {
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      const temporary = `${this.file}.${process.pid}.tmp`;
      await fs.writeFile(temporary, JSON.stringify(kept));
      await fs.rename(temporary, this.file);
    } catch {
      // A read-only cache directory only makes the next key slower.
    }
  }
}

/** Runs `run` on each item, `limit` at a time. */
const mapLimit = async <T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> => {
  const results: R[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await run(items[index]!);
      }
    }),
  );
  return results;
};

const git = async (cwd: string, args: string[], input?: string) =>
  (await execa("git", args, { cwd, input, stripFinalNewline: false })).stdout;

const splitNul = (output: string) => output.split("\0").filter(Boolean);

/**
 * Every file of the repository as git sees it, as a commit would record it:
 * the index's object IDs, and the object ID of each modified or untracked
 * file's contents, so staging or touching a file changes nothing.
 */
const readRepositoryFiles = async (
  root: string,
  excluded: (relativePath: string) => boolean,
): Promise<Record<string, string>> => {
  const [staged, changed, deleted, untracked] = await Promise.all([
    git(root, ["ls-files", "-s", "-z"]),
    git(root, ["ls-files", "-m", "-z"]),
    git(root, ["ls-files", "-d", "-z"]),
    git(root, ["ls-files", "-o", "--exclude-standard", "-z"]),
  ]);
  const files: Record<string, string> = {};
  for (const entry of splitNul(staged)) {
    const tab = entry.indexOf("\t");
    const filePath = entry.slice(tab + 1);
    if (!excluded(filePath))
      files[filePath] = entry.slice(0, tab).split(" ")[1]!;
  }
  const gone = new Set(splitNul(deleted));
  for (const filePath of gone) delete files[filePath];
  // An untracked file in a directory a build writes, which the project's
  // .gitignore misses, is the build's output, not an input.
  const toHash = [
    ...new Set([
      ...splitNul(changed),
      ...splitNul(untracked).filter((filePath) => !isGenerated(filePath)),
    ]),
  ].filter(
    (filePath) =>
      !gone.has(filePath) && !filePath.endsWith("/") && !excluded(filePath),
  );
  if (toHash.some((filePath) => filePath.includes("\n"))) {
    throw new Uncacheable("a file name in the repository has a line break");
  }
  if (toHash.length > 0) {
    const ids = (
      await git(
        root,
        ["hash-object", "--stdin-paths"],
        `${toHash.join("\n")}\n`,
      )
    )
      .trim()
      .split("\n");
    toHash.forEach((filePath, index) => {
      files[filePath] = ids[index]!;
    });
  }
  return files;
};

/**
 * An Xcode project's structure without its object IDs: each object is
 * labelled by the order it is reached in from the root object, through
 * every reference, so the files, groups, targets, build phases, and settings
 * count, with their order, but not the IDs. `pod install` integrates a
 * project the build adapter's prebuild just generated, such as an Expo
 * app's, with new random IDs each time.
 */
export const canonicalXcodeProject = (contents: string): string => {
  const project = parsePbxproj(contents) as unknown as {
    objects: Record<string, unknown>;
    rootObject: string;
  };
  const { objects } = project;
  const isObject = (value: string) => Object.hasOwn(objects, value);
  const labels = new Map<string, number>();
  const visit = (value: unknown): void => {
    if (typeof value === "string") {
      if (isObject(value) && !labels.has(value)) {
        labels.set(value, labels.size);
        visit(objects[value]);
      }
    } else if (Array.isArray(value)) {
      value.forEach(visit);
    } else if (value && typeof value === "object") {
      // A dictionary keyed by IDs, such as TargetAttributes, is reached
      // through its keys' own references, never in their random order.
      for (const key of Object.keys(value).sort()) {
        if (!isObject(key)) visit((value as Record<string, unknown>)[key]);
      }
    }
  };
  visit(project.rootObject);
  const label = (text: string) =>
    labels.has(text) ? `#${labels.get(text)}` : isObject(text) ? "#?" : text;
  const relabel = (value: unknown): unknown =>
    typeof value === "string"
      ? label(value)
      : Array.isArray(value)
        ? value.map(relabel)
        : value && typeof value === "object"
          ? Object.fromEntries(
              Object.entries(value).map(([key, entry]) => [
                label(key),
                relabel(entry),
              ]),
            )
          : value;
  const { objects: _objects, ...rest } = project;
  return stableStringify({
    ...(relabel(rest) as object),
    objects: [...labels.keys()].map((id) => relabel(objects[id])),
  });
};

/**
 * A Java properties file's `key=value` and `key: value` entries, with the
 * lines a trailing backslash continues joined, as Gradle reads them.
 */
const parseProperties = (contents: string): [string, string][] =>
  contents
    .replace(/(?<!\\)((?:\\\\)*)\\\r?\n[ \t]*/g, "$1")
    .split(/\r?\n/)
    .flatMap((line) => {
      const match = /^\s*([^\s#!=:][^=:\s]*)\s*[=:\s]\s*(.*)$/.exec(line);
      return match ? [[match[1]!, match[2]!.trim()] as [string, string]] : [];
    });

/**
 * A `.env` or shell environment file's variables, read as dotenv and Expo
 * read them: quoted values may span lines.
 */
const parseDotenv = (contents: string): [string, string][] =>
  Object.entries(parseEnv(contents)).flatMap(([name, value]) =>
    value === undefined ? [] : [[name, value] as [string, string]],
  );

/**
 * The digest of a file's settings, without its credentials: a credential's
 * name stays, its value never enters the key.
 */
const assignmentsDigest = (
  entries: readonly [string, string][],
  root: string,
  isCredential: CredentialName,
  omit: ReadonlySet<string> = new Set(),
) =>
  sha256(
    stableStringify(
      Object.fromEntries(
        entries
          .filter(([name]) => !omit.has(name))
          .map(([name, value]) => [
            name,
            isCredential(name) || isSecretValue(value)
              ? null
              : machineIndependent(value, root),
          ]),
      ),
    ),
  );

const readIfExists = (file: string) =>
  fs.readFile(file, "utf8").catch(() => null);

const exists = (file: string) =>
  fs.stat(file).then(
    () => true,
    () => false,
  );

/**
 * The files git ignores under `dir`, absolute: each ignored file, and each
 * file of an ignored directory, except what builds write and the CLI's own
 * output. git lists an ignored directory that holds `dir` by itself.
 */
const listIgnoredFiles = async (
  dir: string,
  root: string,
  excluded: (relativePath: string) => boolean,
): Promise<string[]> => {
  const ignored = splitNul(
    await git(root, [
      "ls-files",
      "-o",
      "-i",
      "--exclude-standard",
      "--directory",
      "-z",
      "--",
      toPosix(path.relative(root, dir)) || ".",
    ]),
  );
  const counts = (absolute: string) => {
    const fromRoot = toPosix(path.relative(root, absolute));
    return !isGenerated(fromRoot) && !excluded(fromRoot);
  };
  const files: string[] = [];
  for (const entry of ignored) {
    const listed = path.join(root, entry);
    const holdsDir = !path.relative(listed, dir).startsWith("..");
    const absolute = holdsDir ? dir : listed;
    if (!counts(absolute)) continue;
    if (entry.endsWith("/")) {
      for (const file of await fg("**/*", {
        cwd: absolute,
        dot: true,
        onlyFiles: true,
        followSymbolicLinks: false,
        ignore: GENERATED_GLOBS,
      })) {
        const found = path.join(absolute, file);
        if (counts(found)) files.push(found);
      }
    } else {
      files.push(absolute);
    }
  }
  return files.sort();
};

/** A package the build reads: where it is, and what else autolinking links of it. */
interface LinkedPackage {
  name: string;
  version: string;
  root: string;
  /** Native folders and prebuilt files autolinking names outside `root`. */
  extras: Set<string>;
}

/**
 * What autolinking links, read with the command the build adapter's native
 * project runs: each linked package, and the config it printed. A project
 * whose autolinking can't run gets no key: a key without what the build
 * links could match a build that links something else.
 */
const readAutolinking = async (
  input: NativeBuildKeyInput,
  cwd: string,
  root: string,
  env: NodeJS.ProcessEnv,
) => {
  const provider =
    input.linkedNativeInputs ??
    (await fallbackReactNativeLinkedInputs(
      cwd,
      input.buildAdapter,
      input.runtime,
    ));
  if (!provider)
    throw new Uncacheable(
      `the ${input.buildAdapter ?? "configured"} build adapter does not provide linked native inputs for the build cache`,
    );
  let linked: Awaited<ReturnType<NativeBuildLinkedInputsProvider>>;
  try {
    linked = await provider({ platform: input.platform, env });
  } catch (error) {
    const reason =
      error instanceof Error ? firstLine(error.message) : String(error);
    throw new Uncacheable(
      `autolinking could not list the packages the build links (${maskSecretValues(machineIndependent(reason, root))})`,
    );
  }
  const independent = (value: unknown): unknown =>
    typeof value === "string"
      ? machineIndependent(value, root)
      : Array.isArray(value)
        ? value.map(independent)
        : value && typeof value === "object"
          ? Object.fromEntries(
              Object.entries(value).map(([name, entry]) => [
                name,
                independent(entry),
              ]),
            )
          : value;
  const config = Object.fromEntries(
    Object.entries(linked.config).map(([name, value]) => [
      name,
      sha256(stableStringify(independent(value))),
    ]),
  );
  return { config, packages: linked.packages };
};

/**
 * The packages the build reads, each keyed by its files: every dependency
 * of the app, and of its dependencies, installed in node_modules that ships
 * native code for the platform, every package autolinking links, wherever
 * it is, with the native folders and prebuilt files it names, and every
 * package of the repository the app depends on. An installed package counts
 * by all its files, so a local edit or a postinstall script rebuilds; a
 * package of the repository has its tracked files in the repository's, and
 * counts by the files git ignores, such as generated codegen sources or a
 * built `lib/` its entry points at. The other platform's folders and what
 * builds write never count.
 */
const readPackages = async ({
  cwd,
  platform,
  root,
  hashes,
  excluded,
  autolinked,
  rules,
}: {
  cwd: string;
  platform: Platform;
  root: string;
  hashes: FileHashes;
  excluded: (relativePath: string) => boolean;
  rules: KeyRules;
  autolinked: readonly {
    name: string;
    root: string;
    extras: readonly string[];
  }[];
}): Promise<Record<string, string>> => {
  type Manifest = {
    name?: string;
    version?: string;
    dependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const readManifest = async (dir: string): Promise<Manifest | null> => {
    const contents = await readIfExists(path.join(dir, "package.json"));
    try {
      return contents === null ? null : (JSON.parse(contents) as Manifest);
    } catch {
      return null;
    }
  };
  // Node's lookup: each ancestor's node_modules, as pnpm's layout needs.
  const resolve = async (from: string, name: string) => {
    for (let dir = from; ; ) {
      if (path.basename(dir) !== "node_modules") {
        const candidate = path.join(dir, "node_modules", name);
        if (await exists(path.join(candidate, "package.json"))) {
          return fs.realpath(candidate);
        }
      }
      const parent = path.dirname(dir);
      if (parent === dir) return null;
      dir = parent;
    }
  };
  const isNative = async (dir: string) =>
    platform === "ios"
      ? (await fs.readdir(dir)).some((name) => name.endsWith(".podspec")) ||
        (await exists(path.join(dir, "ios"))) ||
        (await exists(path.join(dir, "apple")))
      : await exists(path.join(dir, "android"));
  const isInstalled = (dir: string) =>
    toPosix(dir).split("/").includes("node_modules");
  // The repository's root counts too: a library's example app links the
  // library at the root.
  const inRepository = (dir: string) => {
    const relative = path.relative(root, dir);
    return !relative.startsWith("..") && !path.isAbsolute(relative);
  };

  const app = await readManifest(cwd);
  const seen = new Set<string>([cwd]);
  const linked = new Map<string, LinkedPackage>();
  const add = (
    dir: string,
    manifest: Manifest | null,
    fallbackName: string,
  ) => {
    const known = linked.get(dir);
    if (known) return known;
    const entry: LinkedPackage = {
      name: manifest?.name ?? fallbackName,
      version: manifest?.version ?? "unknown",
      root: dir,
      extras: new Set(),
    };
    linked.set(dir, entry);
    return entry;
  };
  let queue: { from: string; names: string[] }[] = [
    {
      from: cwd,
      names: Object.keys({
        ...app?.dependencies,
        ...app?.optionalDependencies,
        ...app?.devDependencies,
      }),
    },
  ];
  while (queue.length > 0) {
    const level = queue;
    queue = [];
    const resolved = await mapLimit(
      level.flatMap(({ from, names }) => names.map((name) => ({ from, name }))),
      32,
      async ({ from, name }) => resolve(from, name),
    );
    const dirs = [...new Set(resolved.filter((dir) => dir !== null))].filter(
      (dir) => !seen.has(dir),
    );
    for (const dir of dirs) seen.add(dir);
    await mapLimit(dirs, 8, async (dir) => {
      const manifest = await readManifest(dir);
      if (!manifest) return;
      queue.push({
        from: dir,
        names: Object.keys({
          ...manifest.dependencies,
          ...manifest.optionalDependencies,
        }),
      });
      if (isInstalled(dir) ? await isNative(dir) : inRepository(dir)) {
        add(dir, manifest, toPosix(path.relative(root, dir)));
      }
    });
  }
  for (const dependency of autolinked) {
    const dir = await fs.realpath(dependency.root).catch(() => null);
    if (dir === null) {
      throw new Uncacheable(
        `autolinking links ${dependency.name} from ${machineIndependent(dependency.root, root)}, which does not exist`,
      );
    }
    if (dir === cwd) continue;
    const entry = add(dir, await readManifest(dir), dependency.name);
    for (const extra of dependency.extras) {
      const real = await fs.realpath(extra).catch(() => null);
      if (real === null) continue;
      const relative = path.relative(dir, real);
      if (relative.startsWith("..") || path.isAbsolute(relative)) {
        entry.extras.add(real);
      }
    }
  }

  // Two installs of one version, such as pnpm's for two peer dependency
  // sets, count by where each is.
  const digests = new Map<string, { where: string; digest: string }[]>();
  const otherPlatform = (relative: string) =>
    rules.otherPlatformDirs.some(
      (other) => relative === other || relative.startsWith(`${other}/`),
    );
  const allFiles = async (dir: string) =>
    (await fs.stat(dir)).isFile()
      ? [dir]
      : (
          await fg("**/*", {
            cwd: dir,
            dot: true,
            onlyFiles: true,
            followSymbolicLinks: false,
            ignore: GENERATED_GLOBS,
          })
        ).map((file) => path.join(dir, file));
  const inside = (dir: string, file: string) =>
    file.startsWith(`${dir}${path.sep}`);
  // The app's own files count in its components, its native projects' and
  // `.env*` files without this machine's paths, IDs, or credentials, even
  // when a package holds the app, as a library's example app is held by the
  // library at the repository's root. A local module inside the app counts.
  const localModules = [...linked.keys()].filter((dir) => inside(cwd, dir));
  const isApps = (file: string) =>
    inside(cwd, file) && !localModules.some((dir) => inside(dir, file));
  // A `.env*` file's settings count without their credentials.
  const fileDigest = async (file: string) =>
    path.basename(file).startsWith(".env")
      ? assignmentsDigest(
          parseDotenv(await fs.readFile(file, "utf8")),
          root,
          rules.credentialName,
        )
      : hashes.hash(file);
  await mapLimit([...linked.values()], 8, async (entry) => {
    // A package of the repository has its tracked files among the
    // repository's; one anywhere else counts by all its files.
    const own =
      !isInstalled(entry.root) && inRepository(entry.root)
        ? await listIgnoredFiles(entry.root, root, excluded)
        : await allFiles(entry.root);
    const files = [
      ...own.filter(
        (file) => !otherPlatform(toPosix(path.relative(entry.root, file))),
      ),
      ...(
        await Promise.all(
          [...entry.extras]
            .sort()
            .map(async (extra) =>
              inRepository(extra) &&
              !isInstalled(extra) &&
              (await fs.stat(extra)).isDirectory()
                ? listIgnoredFiles(extra, root, excluded)
                : allFiles(extra),
            ),
        )
      ).flat(),
    ];
    const unique = [...new Set(files)].filter((file) => !isApps(file)).sort();
    const fileDigests = await mapLimit(unique, 16, fileDigest);
    const label = `package:${entry.name}@${entry.version}`;
    digests.set(label, [
      ...(digests.get(label) ?? []),
      {
        where: machineIndependent(entry.root, root),
        digest: sha256(
          unique
            .map(
              (file, index) =>
                `${machineIndependent(file.startsWith(`${entry.root}${path.sep}`) ? toPosix(path.relative(entry.root, file)) : file, root)}\0${fileDigests[index]}`,
            )
            .join("\n"),
        ),
      },
    ]);
  });
  return Object.fromEntries(
    [...digests].map(([label, installs]) => [
      label,
      installs.length === 1
        ? installs[0]!.digest
        : sha256(
            installs
              .map(({ where, digest }) => `${where}\0${digest}`)
              .sort()
              .join("\n"),
          ),
    ]),
  );
};

/**
 * The digest of a generated Xcode project's structure, without its random
 * object IDs; one the parser can't read counts byte for byte.
 */
const xcodeProjectDigest = async (file: string, hashes: FileHashes) => {
  try {
    return sha256(canonicalXcodeProject(await fs.readFile(file, "utf8")));
  } catch {
    return hashes.hash(file);
  }
};

/**
 * Inputs git ignores that change what the build produces: the native
 * projects' ignored files (all of them, for a project an adapter's prebuild
 * generates), `.env*` files, and the package manager's install state.
 */
const readIgnoredInputs = async ({
  cwd,
  root,
  platform,
  hashes,
  excluded,
  isCredential,
}: {
  cwd: string;
  root: string;
  platform: Platform;
  hashes: FileHashes;
  excluded: (relativePath: string) => boolean;
  isCredential: CredentialName;
}): Promise<{
  inputs: Record<string, string>;
  /** The native project's ignored files, by path from the repository. */
  nativeFiles: string[];
}> => {
  const inputs: Record<string, string> = {};
  const nativeFiles: string[] = [];
  const nativeDir = platform === "ios" ? "ios" : "android";
  const fromRoot = (absolutePath: string) =>
    toPosix(path.relative(root, absolutePath));

  if (await exists(path.join(cwd, nativeDir))) {
    const files = await listIgnoredFiles(
      path.join(cwd, nativeDir),
      root,
      excluded,
    );
    nativeFiles.push(...files.map(fromRoot));
    // local.properties names the SDK by an absolute path; the SDK's
    // components are part of the toolchain. `pod install` writes this
    // machine's Node.js path to .xcode.env.local as NODE_BINARY, which
    // React Native says never to commit: the file's other settings count.
    const localProperties = path.join(cwd, "android", "local.properties");
    const xcodeEnvLocal = path.join(cwd, "ios", ".xcode.env.local");
    await mapLimit(files, 16, async (file) => {
      if (file === localProperties || file === xcodeEnvLocal) return;
      inputs[`file:${fromRoot(file)}`] = file.endsWith(".pbxproj")
        ? await xcodeProjectDigest(file, hashes)
        : await hashes.hash(file);
    });
    // What `pod install` installed, which xcodebuild checks against
    // Podfile.lock: Pods/ is otherwise build output.
    const podsManifest = path.join(cwd, "ios", "Pods", "Manifest.lock");
    if (platform === "ios" && (await exists(podsManifest))) {
      inputs["pods-manifest"] = await hashes.hash(podsManifest);
    }
    if (platform === "ios") {
      const contents = await readIfExists(xcodeEnvLocal);
      const settings = contents
        ? parseDotenv(contents).filter(([name]) => name !== "NODE_BINARY")
        : [];
      if (settings.length > 0) {
        inputs[".xcode.env.local"] = assignmentsDigest(
          settings,
          root,
          isCredential,
          new Set(["NODE_BINARY"]),
        );
      }
    }
    if (platform === "android") {
      const contents = await readIfExists(localProperties);
      if (contents !== null) {
        inputs["local.properties"] = assignmentsDigest(
          parseProperties(contents),
          root,
          isCredential,
          new Set(["sdk.dir", "ndk.dir", "cmake.dir"]),
        );
      }
    }
  }

  for (const dir of new Set([cwd, root])) {
    for (const name of (await fs.readdir(dir)).sort()) {
      if (!name.startsWith(".env")) continue;
      const file = path.join(dir, name);
      if (!(await fs.stat(file)).isFile()) continue;
      inputs[`env-file:${fromRoot(file)}`] = assignmentsDigest(
        parseDotenv(await fs.readFile(file, "utf8")),
        root,
        isCredential,
      );
    }
    // What the package manager installed. pnpm's .modules.yaml records an
    // absolute store path and a timestamp, so its lockfile copy stands in.
    for (const state of [
      ".pnpm/lock.yaml",
      ".package-lock.json",
      ".yarn-state.yml",
      ".yarn-integrity",
    ]) {
      const file = path.join(dir, "node_modules", state);
      if (await exists(file)) {
        inputs[`install-state:${fromRoot(file)}`] = await hashes.hash(file);
      }
    }
  }
  return { inputs, nativeFiles };
};

/** What the toolchain probes read the project from. */
export interface ToolchainContext {
  readonly cwd: string;
  readonly root: string;
  readonly simulator: boolean;
  readonly env: NodeJS.ProcessEnv;
  /**
   * Prefixes of the variables the framework bundles into the app, public
   * whatever their name: `nativeBuild.buildKeyRules.publicEnvPrefixes`.
   */
  readonly publicEnvPrefixes?: readonly string[];
}

const firstLine = (text: string) => text.trim().split("\n")[0]?.trim() ?? "";

const probe = async (command: string, args: string[], cwd: string) => {
  try {
    const { stdout, stderr } = await execa(command, args, { cwd });
    return (stdout || stderr).trim();
  } catch {
    return "unavailable";
  }
};

/** The JDK in `home`: its release file's version and vendor. */
const readJdk = async (home: string) => {
  const release = await readIfExists(path.join(home, "release"));
  if (release === null) return null;
  const values = Object.fromEntries(parseDotenv(release));
  return [
    values["IMPLEMENTOR"],
    values["JAVA_VERSION"],
    values["JAVA_RUNTIME_VERSION"],
  ]
    .filter(Boolean)
    .map((value) => value!.replace(/^"|"$/g, ""))
    .join(" ");
};

/**
 * The tools that build, by version: Xcode, its SDK, and CocoaPods, or the
 * JDK, the Android SDK's installed components, and Gradle's machine-wide
 * properties. The Node.js and Hot Updater versions are added by the caller.
 */
export const readToolchain = async (
  platform: Platform,
  { cwd, root, simulator, env, publicEnvPrefixes = [] }: ToolchainContext,
): Promise<Record<string, string>> => {
  if (platform === "ios") {
    const cocoaPodsVersion = async () => {
      const iosDir = path.join(cwd, "ios");
      if (!(await exists(path.join(iosDir, "Podfile")))) return undefined;
      // A Gemfile pins CocoaPods in the repository's Gemfile.lock.
      const usesBundler = (
        await Promise.all(
          [iosDir, cwd].map(async (dir) =>
            (await readIfExists(path.join(dir, "Gemfile")))?.includes(
              "cocoapods",
            ),
          ),
        )
      ).some(Boolean);
      return usesBundler ? "bundler" : probe("pod", ["--version"], iosDir);
    };
    const [xcode, sdk, cocoapods] = await Promise.all([
      probe("xcodebuild", ["-version"], cwd),
      probe(
        "xcrun",
        [
          "--sdk",
          simulator ? "iphonesimulator" : "iphoneos",
          "--show-sdk-build-version",
        ],
        cwd,
      ),
      cocoaPodsVersion(),
    ]);
    return {
      xcode: xcode.replace(/\s+/g, " "),
      sdk,
      ...(cocoapods !== undefined && { cocoapods }),
    };
  }

  const gradleHome =
    env["GRADLE_USER_HOME"] ?? path.join(os.homedir(), ".gradle");
  const userProperties = await readIfExists(
    path.join(gradleHome, "gradle.properties"),
  );
  const projectProperties = await readIfExists(
    path.join(cwd, "android", "gradle.properties"),
  );
  const javaHome = [userProperties, projectProperties]
    .map(
      (contents) =>
        contents &&
        Object.fromEntries(parseProperties(contents))["org.gradle.java.home"],
    )
    .find(Boolean);
  const jdk =
    (await readJdk(javaHome ?? env["JAVA_HOME"] ?? "")) ??
    firstLine(await probe("java", ["-version"], cwd));

  // The SDK Gradle builds with: the environment's, or local.properties',
  // whose paths it escapes as Java properties do.
  const localProperties = Object.fromEntries(
    parseProperties(
      (await readIfExists(path.join(cwd, "android", "local.properties"))) ?? "",
    ).map(([name, value]) => [name, value.replace(/\\(.)/g, "$1")]),
  );
  const sdkRoot =
    env["ANDROID_HOME"] ||
    env["ANDROID_SDK_ROOT"] ||
    localProperties["sdk.dir"];
  const components: Record<string, string> = {};
  // An NDK or CMake local.properties names by its path, by its version.
  for (const name of ["ndk.dir", "cmake.dir"]) {
    const dir = localProperties[name];
    if (dir) components[`android-sdk:${name}`] = path.basename(dir);
  }
  for (const component of ["build-tools", "platforms", "ndk", "cmake"]) {
    const names = sdkRoot
      ? await fs.readdir(path.join(sdkRoot, component)).catch(() => [])
      : [];
    components[`android-sdk:${component}`] = names.sort().join(",");
  }
  return {
    jdk,
    ...components,
    ...(userProperties === null
      ? {}
      : {
          "gradle.properties (user)": assignmentsDigest(
            parseProperties(userProperties),
            root,
            credentialName(publicEnvPrefixes),
            new Set(["org.gradle.java.home"]),
          ),
        }),
  };
};

/** The values of the environment variables the build reads: name → digest. */
const readEnv = async ({
  cwd,
  root,
  files,
  nativeFiles,
  env,
  platform,
  rules,
}: {
  cwd: string;
  root: string;
  files: Readonly<Record<string, string>>;
  /** The native project's ignored files, by path from the repository. */
  nativeFiles: readonly string[];
  env: NodeJS.ProcessEnv;
  platform: Platform;
  rules: KeyRules;
}): Promise<Record<string, string>> => {
  const names = new Set(
    Object.keys(env).filter(
      (name) =>
        rules.envNames.includes(name) ||
        rules.envPrefixes.some((prefix) => name.startsWith(prefix)),
    ),
  );
  const prefix = toPosix(path.relative(root, cwd));
  const inApp = (filePath: string) =>
    prefix === ""
      ? filePath
      : filePath.startsWith(`${prefix}/`)
        ? filePath.slice(prefix.length + 1)
        : null;
  const otherNativeDir = platform === "ios" ? "android/" : "ios/";

  type Scanned = {
    filePath: string;
    appPath: string;
    /** How the file reads the environment; null for app JavaScript. */
    reads: EnvReader | null;
  };
  // A generated native project, which git ignores, configures the build too.
  const scanned = [...Object.keys(files), ...nativeFiles].flatMap(
    (filePath): Scanned[] => {
      const appPath = inApp(filePath);
      if (appPath === null || appPath.startsWith(otherNativeDir)) return [];
      const reads = rules.envReads.find(({ pattern }) => pattern.test(appPath));
      if (reads) return [{ filePath, appPath, reads }];
      return SOURCE_FILE.test(appPath) &&
        !appPath.startsWith("ios/") &&
        !appPath.startsWith("android/") &&
        !/(^|\/)hot-updater\.config\.(c|m)?(j|t)s$/.test(appPath)
        ? [{ filePath, appPath, reads: null }]
        : [];
    },
  );

  await mapLimit(scanned, 32, async ({ filePath, appPath, reads }) => {
    const contents = await readIfExists(path.join(root, filePath));
    if (contents === null) return;
    const found = (reads?.scan ?? javaScriptReads)(contents);
    if (reads && found.dynamic) {
      throw new Uncacheable(
        `${appPath} reads environment variables by a computed name, which no key can follow`,
      );
    }
    for (const name of found.names) {
      if (!SYSTEM_ENV_NAMES.has(name)) names.add(name);
    }
  });

  const values: Record<string, string> = {};
  for (const name of [...names].sort()) {
    const value = env[name];
    if (
      value === undefined ||
      rules.credentialName(name) ||
      isSecretValue(value)
    ) {
      continue;
    }
    values[name] = sha256(machineIndependent(value, root));
  }
  return values;
};

/** Device-list export methods: Xcode re-signs them as devices are added. */
const DEVICE_LIST_METHODS = new Set([
  "ad-hoc",
  "development",
  "release-testing",
  "debugging",
]);

/** The export options plist, or why the key can't read it. */
const readExportOptions = async (
  file: string,
): Promise<Record<string, unknown>> => {
  try {
    const parsed = plist.parse(await fs.readFile(file, "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Reported below.
  }
  throw new Uncacheable(
    `${path.basename(file)} is not an XML property list the key can read`,
  );
};

/**
 * The provisioning profiles installed on this machine whose name or UUID is
 * `reference`: their contents, which name the certificates and devices, are
 * no secret. A profile is a signed plist, whose `Name` and `UUID` read as text.
 */
const findProfiles = async (reference: string): Promise<Buffer[]> => {
  const found: Buffer[] = [];
  for (const dir of provisioningProfileDirs()) {
    const names = await fs.readdir(dir).catch(() => [] as string[]);
    for (const name of names) {
      if (!/\.(mobileprovision|provisionprofile)$/.test(name)) continue;
      const contents = await fs.readFile(path.join(dir, name));
      const text = contents.toString("latin1");
      const read = (key: string) =>
        new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`).exec(
          text,
        )?.[1];
      if (read("UUID") === reference || read("Name") === reference) {
        found.push(contents);
      }
    }
  }
  return found;
};

/** The SHA-256 of a keystore entry's certificate, read with the JDK's keytool. */
const readCertificateDigest = async (
  {
    storeFile,
    storePassword,
    keyAlias,
  }: NonNullable<NativeBuildKeySigning["androidKeystore"]>,
  env: NodeJS.ProcessEnv,
): Promise<string> => {
  const keytool = env["JAVA_HOME"]
    ? path.join(env["JAVA_HOME"], "bin", "keytool")
    : "keytool";
  try {
    // The password goes through the environment, never the command line.
    const { stdout } = await execa(
      keytool,
      [
        "-exportcert",
        "-rfc",
        "-alias",
        keyAlias,
        "-keystore",
        storeFile,
        "-storepass:env",
        "HOT_UPDATER_KEYTOOL_STOREPASS",
      ],
      { env: { HOT_UPDATER_KEYTOOL_STOREPASS: storePassword } },
    );
    const base64 = stdout
      .replace(/-----(BEGIN|END) CERTIFICATE-----/g, "")
      .replace(/\s+/g, "");
    if (!base64) throw new Error("keytool printed no certificate");
    return sha256(Buffer.from(base64, "base64"));
  } catch (error) {
    throw new Uncacheable(
      `the release keystore's certificate could not be read with keytool (${error instanceof Error ? maskSecretValues(firstLine(error.message)) : "unknown error"})`,
    );
  }
};

const readSigning = async (
  input: NativeBuildKeyInput,
): Promise<Record<string, string>> => {
  const { platform, schemeConfig, signing } = input;
  const env = input.env ?? process.env;
  if (platform === "android") {
    if (!signing.androidKeystore) return {};
    return {
      certificate: await readCertificateDigest(signing.androidKeystore, env),
      alias: sha256(signing.androidKeystore.keyAlias),
    };
  }
  if (schemeConfig["simulator"] === true) return {};
  const identity: Record<string, string> = {};
  if (signing.ascApiKey) {
    identity["asc-api-key"] = sha256(
      `${signing.ascApiKey.issuerId}/${signing.ascApiKey.keyId}`,
    );
  }
  const exportOptionsPlist = schemeConfig["exportOptionsPlist"];
  const exportOptions =
    typeof exportOptionsPlist === "string"
      ? await readExportOptions(exportOptionsPlist)
      : {};
  const method =
    typeof exportOptions["method"] === "string"
      ? exportOptions["method"]
      : "app-store-connect";
  if (DEVICE_LIST_METHODS.has(method)) {
    throw new Uncacheable(
      `the export method ${method} signs for a list of devices, which changes outside the project`,
    );
  }
  identity["method"] = method;
  const profiles = exportOptions["provisioningProfiles"];
  if (
    exportOptions["signingStyle"] === "manual" ||
    (profiles && typeof profiles === "object")
  ) {
    for (const [bundleId, reference] of Object.entries(
      (profiles ?? {}) as Record<string, unknown>,
    ).sort(([a], [b]) => (a < b ? -1 : 1))) {
      const found =
        typeof reference === "string" ? await findProfiles(reference) : [];
      if (found.length === 0) {
        throw new Uncacheable(
          `the provisioning profile ${String(reference)} for ${bundleId} is not installed on this machine`,
        );
      }
      identity[`profile:${bundleId}`] = sha256(
        found
          .map((contents) => sha256(contents))
          .sort()
          .join(","),
      );
    }
  }
  return identity;
};

/**
 * Settings of the scheme and what the build embeds: the scheme as the build
 * reads it, with paths relative to the repository, the contents of the
 * files it names, the artifact's kind, the channel, and the fingerprint or
 * app version.
 */
const readSettings = async (
  input: NativeBuildKeyInput,
  root: string,
): Promise<Record<string, string>> => {
  const settings: Record<string, string> = {};
  const scheme: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(input.schemeConfig)) {
    if (typeof value === "string" && path.isAbsolute(value)) {
      scheme[name] = machineIndependent(value, root);
      const contents = await fs.readFile(value).catch(() => null);
      if (contents !== null) settings[`file:${name}`] = sha256(contents);
    } else {
      scheme[name] = value;
    }
  }
  for (const name of ["xcconfig"]) {
    const value = input.schemeConfig[name];
    if (typeof value === "string" && !path.isAbsolute(value)) {
      const contents = await fs
        .readFile(path.resolve(input.cwd, value))
        .catch(() => null);
      if (contents !== null) settings[`file:${name}`] = sha256(contents);
    }
  }
  const schemeJson = maskSecretValues(stableStringify(scheme));
  settings["scheme"] = sha256(schemeJson);
  settings["artifact"] = input.artifactKind;
  settings["channel"] = input.channel;
  // Only a stamped build has it, so an unstamped build's key stays as it was.
  if (input.channelOverride !== undefined && input.channelOverride !== null) {
    settings["channel-override"] = input.channelOverride;
  }
  if (input.fingerprintHash !== null) {
    settings["fingerprint"] = input.fingerprintHash;
  } else {
    settings["app-version"] = input.appVersion ?? "";
  }
  return settings;
};

/** A version Gradle resolves anew: `1.+`, `latest.release`, or a range. */
const DYNAMIC_VERSION = String.raw`(?:[^"'$\s]*\+|latest\.\w+|[[(][^"']*,[^"']*[\])])`;

/** The dependency configurations that reach the artifact. */
const CONFIGURATION = String.raw`\b(?:implementation|api|compileOnly|runtimeOnly|classpath|annotationProcessor|kapt|ksp|coreLibraryDesugaring)\s*\(?\s*`;

/**
 * A dependency the app builds with whose version Gradle resolves anew, in a
 * build file or a version catalog. A test configuration's doesn't reach the
 * artifact.
 */
const DYNAMIC_GRADLE_VERSION = new RegExp(
  [
    String.raw`${CONFIGURATION}["'][\w.-]+:[\w.-]+:${DYNAMIC_VERSION}["']`,
    String.raw`^\s*[\w.-]+\s*=\s*["']${DYNAMIC_VERSION}["']`,
  ].join("|"),
  "m",
);

/** A variable that holds a dependency with such a version. */
const DYNAMIC_GRADLE_VARIABLE = new RegExp(
  String.raw`\b(?:def|val|var)\s+(\w+)\s*=\s*["'][\w.-]+:[\w.-]+:${DYNAMIC_VERSION}["']`,
  "g",
);

/** A pattern that replaces every match. */
const everyMatch = (pattern: RegExp) =>
  pattern.global ? pattern : new RegExp(pattern.source, `${pattern.flags}g`);

/**
 * Whether a Gradle file builds with a dependency Gradle resolves anew:
 * declared with a dynamic version, or through a variable that holds one,
 * except where only source the build leaves out uses it.
 */
const declaresDynamicVersion = (
  contents: string,
  leftOut: readonly RegExp[],
) => {
  if (DYNAMIC_GRADLE_VERSION.test(contents)) return true;
  const used = leftOut.reduce(
    (source, pattern) => source.replace(everyMatch(pattern), ""),
    contents,
  );
  return [...contents.matchAll(DYNAMIC_GRADLE_VARIABLE)].some(([, name]) =>
    new RegExp(String.raw`${CONFIGURATION}${name}\b`).test(used),
  );
};

/**
 * Lockfiles a cached build needs: without them, the same files resolve to
 * other versions of the native dependencies on the next install.
 */
const checkPinned = async (
  cwd: string,
  platform: Platform,
  /** The repository's files and the native project's ignored ones. */
  filePaths: readonly string[],
  root: string,
  env: NodeJS.ProcessEnv,
  gradleBranches: readonly NativeBuildKeyGradleBranch[],
) => {
  const relative = (file: string) => toPosix(path.relative(root, file));
  if (platform === "ios") {
    const iosDir = path.join(cwd, "ios");
    if (
      (await exists(path.join(iosDir, "Podfile"))) &&
      !(await exists(path.join(iosDir, "Podfile.lock"))) &&
      // React Native's SwiftPM projects keep the Podfile, unused.
      !usesSwiftPackageManager(iosDir)
    ) {
      throw new Uncacheable(
        "ios/Podfile.lock is missing, so the pods resolve anew on each install: commit it, or let native-build install the pods before it computes the key",
      );
    }
    const projects = await fg(["*.xcodeproj/project.pbxproj"], { cwd: iosDir });
    for (const project of projects) {
      const contents = await fs.readFile(path.join(iosDir, project), "utf8");
      if (!contents.includes("XCRemoteSwiftPackageReference")) continue;
      const resolvedFiles = await fg(
        [
          "*.xcworkspace/xcshareddata/swiftpm/Package.resolved",
          "*.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved",
        ],
        { cwd: iosDir },
      );
      if (resolvedFiles.length === 0) {
        throw new Uncacheable(
          `ios/${project} uses Swift packages without a Package.resolved, so they resolve anew on each build`,
        );
      }
    }
    return;
  }
  const androidPrefix = `${relative(path.join(cwd, "android"))}/`;
  const gradleFiles = filePaths.filter(
    (filePath) =>
      filePath.startsWith(androidPrefix) &&
      /(\.gradle(\.kts)?|\.versions\.toml)$/.test(filePath) &&
      !isGenerated(filePath),
  );
  const locked = filePaths.some(
    (filePath) =>
      filePath.startsWith(androidPrefix) &&
      filePath.endsWith("gradle.lockfile"),
  );
  if (locked) return;
  const gradleProperties = new Map(
    parseProperties(
      (await readIfExists(path.join(cwd, "android", "gradle.properties"))) ??
        "",
    ),
  );
  const leftOut = gradleBranches
    .filter(
      ({ property, value }) =>
        (env[`ORG_GRADLE_PROJECT_${property}`] ??
          gradleProperties.get(property)) === value,
    )
    .map(({ source }) => source);
  for (const filePath of gradleFiles) {
    const contents = await readIfExists(path.join(root, filePath));
    if (contents && declaresDynamicVersion(contents, leftOut)) {
      throw new Uncacheable(
        `${toPosix(path.relative(cwd, path.join(root, filePath)))} declares a dynamic dependency version without a gradle.lockfile, so Gradle may resolve another version on each build`,
      );
    }
  }
};

/**
 * Computes the native build key of a prepared build: a SHA-256 of every
 * input that can change the artifact, and what it hashed, by component. It
 * is computed after the build adapter's prebuild and before the build. The
 * MIN_BUNDLE_ID, which each build issues anew, is not an input: a build that
 * matches keeps its own. Paths are relative to the repository, so another
 * machine computes the same key from the same inputs.
 */
export const computeNativeBuildKey = async (
  input: NativeBuildKeyInput,
): Promise<NativeBuildKey> => {
  const env = input.env ?? process.env;
  const { cwd, platform } = input;
  const rules = keyRules(
    input.buildKeyRules ?? LEGACY_BUILD_KEY_RULES,
    platform,
  );
  try {
    const buildType =
      platform === "ios"
        ? input.schemeConfig["configuration"]
        : input.schemeConfig["variant"];
    if (/debug$/i.test(String(buildType ?? "Release"))) {
      throw new Uncacheable("native build caching requires a release build");
    }
    let root: string;
    try {
      root = await fs.realpath(
        (await git(cwd, ["rev-parse", "--show-toplevel"])).trim(),
      );
    } catch {
      throw new Uncacheable("the project is not in a git repository");
    }
    const realCwd = await fs.realpath(cwd);
    const excludedPrefixes = [input.outputPath, input.cacheDir]
      .filter((dir): dir is string => dir !== null)
      .map((dir) => toPosix(path.relative(root, path.resolve(realCwd, dir))))
      .filter((relative) => relative && !relative.startsWith(".."));
    const excluded = (relativePath: string) =>
      relativePath.split("/").includes(".hot-updater") ||
      path.posix.basename(relativePath) === ".DS_Store" ||
      excludedPrefixes.some(
        (prefix) =>
          relativePath === prefix || relativePath.startsWith(`${prefix}/`),
      );

    const hashes = await FileHashes.open(
      input.cacheDir === null
        ? null
        : path.join(
            input.cacheDir,
            "native-build",
            platform,
            "file-hashes.json",
          ),
    );
    const files = await readRepositoryFiles(root, excluded);
    const ignoredInputs = readIgnoredInputs({
      cwd: realCwd,
      root,
      platform,
      hashes,
      excluded,
      isCredential: rules.credentialName,
    });
    await checkPinned(
      realCwd,
      platform,
      [...Object.keys(files), ...(await ignoredInputs).nativeFiles],
      root,
      env,
      rules.gradleBranches,
    );
    const autolinking = input.linkedNativeHash
      ? input.linkedNativeHash(platform).then((digest) => ({
          config: { [input.buildAdapter ?? "runtime"]: digest },
          packages: [],
        }))
      : readAutolinking(input, realCwd, root, env);
    const [ignored, packages, linked, settings, signing, env_, toolchain] =
      await Promise.all([
        ignoredInputs.then(({ inputs }) => inputs),
        autolinking.then(({ packages: autolinked }) =>
          readPackages({
            cwd: realCwd,
            platform,
            root,
            hashes,
            excluded,
            autolinked,
            rules,
          }),
        ),
        autolinking.then(({ config }) => config),
        readSettings({ ...input, cwd: realCwd }, root),
        readSigning(input),
        ignoredInputs.then(({ nativeFiles }) =>
          readEnv({
            cwd: realCwd,
            root,
            files,
            nativeFiles,
            env,
            platform,
            rules,
          }),
        ),
        (input.readToolchain ?? readToolchain)(platform, {
          cwd: realCwd,
          root,
          simulator: input.schemeConfig["simulator"] === true,
          env,
          publicEnvPrefixes: rules.publicEnvPrefixes,
        }),
      ]);
    await hashes.save();
    const components: NativeBuildKeyComponents = {
      engine: NATIVE_BUILD_KEY_ENGINE,
      files,
      inputs: { ...ignored, ...packages },
      autolinking: linked,
      settings,
      signing,
      toolchain: {
        ...toolchain,
        node: process.version,
        os: `${os.platform()} ${os.release().split(".")[0]}`,
        arch: os.arch(),
        "hot-updater": input.hotUpdaterVersion,
      },
      env: env_,
    };
    return {
      key: `nbk1:${sha256(stableStringify(components))}`,
      components,
      uncacheable: null,
    };
  } catch (error) {
    if (error instanceof Uncacheable) {
      return { key: null, components: null, uncacheable: error.message };
    }
    throw error;
  }
};

/**
 * What differs between two keys' components, as `<component>:<name>`, such
 * as `file:src/App.tsx` or `env:EXPO_PUBLIC_API_URL`.
 */
export const diffNativeBuildKeyComponents = (
  previous: NativeBuildKeyComponents,
  next: NativeBuildKeyComponents,
): string[] => {
  if (previous.engine !== next.engine) return ["engine"];
  const changed: string[] = [];
  const compare = (
    label: string,
    before: Readonly<Record<string, string>> = {},
    after: Readonly<Record<string, string>> = {},
  ) => {
    for (const name of [
      ...new Set([...Object.keys(before), ...Object.keys(after)]),
    ].sort()) {
      if (before[name] !== after[name]) changed.push(`${label}:${name}`);
    }
  };
  compare("file", previous.files, next.files);
  compare("input", previous.inputs, next.inputs);
  compare("autolinking", previous.autolinking, next.autolinking);
  compare("setting", previous.settings, next.settings);
  compare("signing", previous.signing, next.signing);
  compare("toolchain", previous.toolchain, next.toolchain);
  compare("env", previous.env, next.env);
  return changed;
};
