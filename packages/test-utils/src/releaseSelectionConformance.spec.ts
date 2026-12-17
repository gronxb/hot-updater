import {
  authorizeReleaseTransition,
  MAX_RELEASE_CATALOG_WIRE_BYTES,
  canonicalizeAppVersion,
  createReleaseCatalogScopeKey,
  createReleaseSelectionContextHash,
  encodeChannelKey,
  type ExpectedReleaseCatalogScope,
  isReleaseEligibleForCohort,
  normalizeCohortValue,
  parseReleaseCatalog,
  parseReleaseCatalogScopeKey,
  type PersistedSelectionReceipt,
  type ReleaseCatalog,
  type ReleaseCatalogDescriptor,
  type ReleaseCatalogScopeKeyInput,
  selectDesiredRelease,
  type ReleaseSelectionInput,
} from "@hot-updater/protocol";
import { describe, expect, it } from "vitest";

/**
 * The Swift and Kotlin release selectors in @hot-updater/react-native read this
 * file and must return the same results as @hot-updater/protocol. Run
 * `vitest -u` on this spec after changing the protocol's selection logic, then
 * update both native ports until their conformance tests pass.
 */
const FIXTURE_PATH = "../fixtures/release-selection-conformance.json";

// Mulberry32: a small deterministic generator, so the fixture is stable.
const createRandom = (seed: number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
};

const NIL = "00000000-0000-0000-0000-000000000000";
const hex = (value: number, length: number) =>
  value.toString(16).padStart(length, "0");
/** A UUIDv7 whose order follows `index`. */
const uuid = (index: number) =>
  `${hex(0x01900000 + index * 16, 8)}-0000-7000-8000-${hex(index, 12)}`;

const errorOf = <T>(run: () => T): { value: T } | { error: true } => {
  try {
    return { value: run() };
  } catch {
    return { error: true };
  }
};

const appVersionCases = [
  "1",
  "1.4",
  "v1.4",
  "1.4.0",
  "1.4.0-beta.1",
  "1.4.0+42",
  "Version 2.10.3 (build 7)",
  "  3.2.1  ",
  "01.2.3",
  "1.02",
  "0.0.0",
  "10.20.30.40",
  "9007199254740991",
  "9007199254740992",
  "12345678901234567",
  "1234567890123456.1",
  "abc",
  "",
  "v",
  "1..2",
  "release-2026.10",
  "١.٢.٣",
  "4.5.6a",
  "a7.8.9",
].map((input) => ({ input, output: canonicalizeAppVersion(input) }));

const channels = [
  "production",
  "ota-test",
  "beta",
  "Production",
  "프로덕션",
  "채널 1",
  "emoji-🚀",
  "café",
  "café",
  " production",
  "production ",
  "",
  "a".repeat(255),
  "a".repeat(256),
  "/slash?query#hash",
  "tab\tinside",
];
const channelKeyCases = channels.map((channel) => ({
  channel,
  ...errorOf(() => encodeChannelKey(channel)),
}));

const fingerprintHashes = [
  "bab42890eeae52e182f8eec84007bb3cbc94d227",
  "a.b_c~d-e",
  "with:colon",
  "",
  "x".repeat(255),
  "x".repeat(256),
];
const scopeCreateCases = [
  ...["ios", "android"].flatMap((platform) =>
    ["production", "프로덕션", "beta"].map((channel) => ({
      channelKey: encodeChannelKey(channel),
      platform,
      strategy: "APP_VERSION",
    })),
  ),
  ...fingerprintHashes.map((fingerprintHash) => ({
    channelKey: encodeChannelKey("production"),
    fingerprintHash,
    platform: "android",
    strategy: "FINGERPRINT",
  })),
  {
    channelKey: "not+canonical",
    platform: "ios",
    strategy: "APP_VERSION",
  },
  {
    channelKey: "cHJvZHVjdGlvbg=",
    platform: "ios",
    strategy: "APP_VERSION",
  },
].map((input) => ({
  input,
  ...errorOf(() =>
    createReleaseCatalogScopeKey(input as ReleaseCatalogScopeKeyInput),
  ),
}));
const scopeParseCases = [
  "v1:app-version:ios:cHJvZHVjdGlvbg",
  "v1:fingerprint:android:cHJvZHVjdGlvbg:abc123",
  "v1:app-version:web:cHJvZHVjdGlvbg",
  "v2:app-version:ios:cHJvZHVjdGlvbg",
  "v1:app-version:ios:cHJvZHVjdGlvbg:extra",
  "v1:fingerprint:ios:cHJvZHVjdGlvbg",
  "v1:fingerprint:ios:cHJvZHVjdGlvbg:",
  "v1:app-version:ios:",
  "v1:app-version:ios:IHByb2R1Y3Rpb24",
  "",
].map((scopeKey) => ({
  scopeKey,
  ...errorOf(() => parseReleaseCatalogScopeKey(scopeKey)),
}));

const cohortInputs = [
  "1",
  "001",
  "42",
  "1000",
  "1001",
  "0",
  "-1",
  "qa",
  " QA ",
  " beta ",
  "﻿beta",
  "Beta-2",
  "beta_2",
  "a".repeat(64),
  "a".repeat(65),
  "",
  "ΑΣ",
  "İstanbul",
  "1.5",
];
const normalizeCohortCases = cohortInputs.map((input) => ({
  input,
  output: normalizeCohortValue(input),
}));

const eligibilityRandom = createRandom(546);
const rolloutCounts = [0, 1, 7, 250, 500, 999, 1000, 1500, -3, 12.7];
const targetCohortSets = [[], ["qa"], ["42"], ["QA ", "beta"], ["1000"]];
const eligibilityCohorts: (string | null)[] = [
  null,
  "1",
  "2",
  "42",
  "500",
  "999",
  "1000",
  "qa",
  "beta",
  "QA",
  "1001",
];
const eligibilityCases = Array.from({ length: 400 }, (_, index) => {
  const release = {
    releaseId: uuid(Math.floor(eligibilityRandom() * 5000)),
    rolloutCohortCount: rolloutCounts[index % rolloutCounts.length]!,
    targetCohorts:
      targetCohortSets[
        Math.floor(eligibilityRandom() * targetCohortSets.length)
      ]!,
  };
  const cohort =
    eligibilityCohorts[
      Math.floor(eligibilityRandom() * eligibilityCohorts.length)
    ]!;
  return {
    ...release,
    cohort,
    eligible: isReleaseEligibleForCohort(release, cohort),
  };
});

const hashInputs = [
  {
    cohort: "42",
    crashedBundleIds: [],
    minBundleId: NIL,
    strategy: "APP_VERSION",
    strategyValue: "1.4.0",
  },
  {
    activeBundleId: uuid(3),
    activeReleaseId: uuid(4),
    cohort: " QA ",
    crashedBundleIds: [uuid(9), uuid(1), uuid(9), uuid(5)],
    minBundleId: uuid(0),
    strategy: "FINGERPRINT",
    strategyValue: "bab42890eeae52e182f8eec84007bb3cbc94d227",
  },
  {
    activeBundleId: null,
    activeReleaseId: null,
    cohort: null,
    crashedBundleIds: Array.from({ length: 14 }, (_, index) =>
      uuid(20 - index),
    ),
    minBundleId: uuid(0),
    strategy: "APP_VERSION",
    strategyValue: "2.0.0",
  },
  {
    cohort: 'quote"back\\slash/solidus\u0001\n\t emoji🚀é',
    crashedBundleIds: ['id"with"quotes', "\u001f", "Ω"],
    minBundleId: "\u007f\u0080",
    strategy: "FINGERPRINT",
    strategyValue: "\ud83d\ude80",
  },
  {
    activeBundleId: "é",
    cohort: " Beta ",
    crashedBundleIds: ["B", "a", "A", "b"],
    minBundleId: NIL,
    strategy: "APP_VERSION",
    strategyValue: "0.0.1",
  },
].map((input) => ({
  input,
  hash: createReleaseSelectionContextHash(
    input as Parameters<typeof createReleaseSelectionContextHash>[0],
  ),
}));

const appVersionScope: ExpectedReleaseCatalogScope = {
  channelKey: encodeChannelKey("production"),
  platform: "ios",
  strategy: "APP_VERSION",
};
const fingerprintScope: ExpectedReleaseCatalogScope = {
  channelKey: encodeChannelKey("production"),
  fingerprintHash: "abc123",
  platform: "android",
  strategy: "FINGERPRINT",
};
const descriptor = (
  index: number,
  overrides: Partial<ReleaseCatalogDescriptor> = {},
): ReleaseCatalogDescriptor => ({
  bundleId: uuid(index + 1000),
  kind: "BUNDLE",
  message: null,
  releaseId: uuid(index),
  rolloutCohortCount: 1000,
  shouldForceUpdate: false,
  targetCohorts: [],
  ...overrides,
});
const validCatalog = (
  scope: ExpectedReleaseCatalogScope,
  overrides: Record<string, unknown> = {},
) => ({
  catalogHash: `sha256:${"a".repeat(64)}`,
  catalogId: "catalog-1",
  fallbackPolicy: "BUILTIN_IF_ACTIVE_INELIGIBLE",
  generation: 3,
  releases: [descriptor(3, { message: "Fix" }), descriptor(2)],
  rollbackReleases: [descriptor(2), descriptor(1, { shouldForceUpdate: true })],
  schemaVersion: 1,
  scopeKey: createReleaseCatalogScopeKey(scope as ReleaseCatalogScopeKeyInput),
  ...overrides,
});
const bodyCases: {
  name: string;
  body: string;
  scope: ExpectedReleaseCatalogScope;
}[] = [
  {
    name: "valid app-version catalog",
    body: JSON.stringify(validCatalog(appVersionScope)),
    scope: appVersionScope,
  },
  {
    name: "valid fingerprint catalog",
    body: JSON.stringify(validCatalog(fingerprintScope)),
    scope: fingerprintScope,
  },
  {
    name: "unknown fields are accepted",
    body: JSON.stringify({ ...validCatalog(appVersionScope), extra: true }),
    scope: appVersionScope,
  },
  {
    name: "an unknown field may overflow to Infinity",
    body: JSON.stringify({
      ...validCatalog(appVersionScope),
      extra: 0,
    }).replace('"extra":0', '"extra":1e400'),
    scope: appVersionScope,
  },
  {
    // JavaScript compares keys by code units; Swift strings compare canonically.
    name: "a canonically equivalent key is not the property",
    body: JSON.stringify(validCatalog(appVersionScope)).replace(
      '"scopeKey"',
      '"scope\\u212aey"',
    ),
    scope: appVersionScope,
  },
  {
    name: "generation written as 3.0",
    body: JSON.stringify(validCatalog(appVersionScope)).replace(
      '"generation":3',
      '"generation":3.0',
    ),
    scope: appVersionScope,
  },
  {
    name: "generation written as 3e0",
    body: JSON.stringify(validCatalog(appVersionScope)).replace(
      '"generation":3',
      '"generation":3e0',
    ),
    scope: appVersionScope,
  },
  {
    name: "a release's label",
    body: JSON.stringify(
      validCatalog(appVersionScope, {
        releases: [descriptor(3, { message: "Fix", label: 7 }), descriptor(2)],
        rollbackReleases: [
          descriptor(2),
          descriptor(1, { shouldForceUpdate: true, label: 5 }),
        ],
      }),
    ),
    scope: appVersionScope,
  },
  {
    name: "a release's native target",
    body: JSON.stringify(
      validCatalog(appVersionScope, {
        releases: [
          descriptor(3, {
            message: "Fix",
            nativeCompatibilityKey: "sha256:framework-a",
          }),
          descriptor(2),
        ],
        rollbackReleases: [
          descriptor(2),
          descriptor(1, { nativeCompatibilityKey: "Framework_1.2-x" }),
        ],
      }),
    ),
    scope: appVersionScope,
  },
  // A label is for display: one that isn't a positive safe integer reads as
  // none, and the catalog is still accepted.
  ...(
    [
      ["a string", '"7"'],
      ["zero", "0"],
      ["negative", "-1"],
      ["a fraction", "1.5"],
      ["true", "true"],
      ["null", "null"],
      ["past the safe integers", "9007199254740992"],
      ["written as 7.0", "7.0"],
    ] as const
  ).map(([name, label]) => ({
    name: `a label that is ${name}`,
    body: JSON.stringify(
      validCatalog(appVersionScope, {
        releases: [descriptor(3, { message: "Fix", label: 7 }), descriptor(2)],
      }),
    ).replace('"label":7', `"label":${label}`),
    scope: appVersionScope,
  })),
  ...[
    ["schemaVersion", 2],
    ["catalogId", ""],
    ["catalogId", 5],
    ["generation", 0],
    ["generation", 1.5],
    ["generation", 9007199254740992],
    ["generation", "3"],
    ["catalogHash", "sha256:ABC"],
    ["catalogHash", `sha256:${"g".repeat(64)}`],
    ["fallbackPolicy", "NONE"],
    ["releases", null],
    ["rollbackReleases", {}],
  ].map(([field, value]) => ({
    name: `invalid ${String(field)} ${JSON.stringify(value)}`,
    body: JSON.stringify(
      validCatalog(appVersionScope, { [field as string]: value }),
    ),
    scope: appVersionScope,
  })),
  ...[
    ["releaseId", "not-a-uuid"],
    ["releaseId", uuid(5).replace("-7000-", "-4000-")],
    ["kind", "BUILTIN"],
    ["bundleId", null],
    ["rolloutCohortCount", 1001],
    ["rolloutCohortCount", -1],
    ["rolloutCohortCount", 2.5],
    ["rolloutCohortCount", true],
    ["targetCohorts", "qa"],
    ["targetCohorts", [1]],
    ["targetCohorts", Array.from({ length: 101 }, (_, index) => `c${index}`)],
    ["shouldForceUpdate", 0],
    ["message", 1],
    // A native target decides what a device may run: present, it is a
    // string in its form, or the catalog is invalid.
    ["nativeCompatibilityKey", null],
    ["nativeCompatibilityKey", 1],
    ["nativeCompatibilityKey", ""],
    ["nativeCompatibilityKey", "framework a"],
    ["nativeCompatibilityKey", "x".repeat(129)],
  ].map(([field, value]) => ({
    name: `invalid release ${String(field)} ${JSON.stringify(value).slice(0, 40)}`,
    body: JSON.stringify(
      validCatalog(appVersionScope, {
        releases: [descriptor(3, { [field as string]: value } as never)],
      }),
    ),
    scope: appVersionScope,
  })),
  {
    name: "too many distinct target cohorts",
    body: JSON.stringify(
      validCatalog(appVersionScope, {
        releases: Array.from({ length: 6 }, (_, release) =>
          descriptor(release, {
            targetCohorts: Array.from(
              { length: 90 },
              (_, index) => `c${release}-${index}`,
            ),
          }),
        ),
      }),
    ),
    scope: appVersionScope,
  },
  {
    name: "scope of another channel",
    body: JSON.stringify(validCatalog(appVersionScope)),
    scope: { ...appVersionScope, channelKey: encodeChannelKey("beta") },
  },
  {
    name: "scope of another platform",
    body: JSON.stringify(validCatalog(appVersionScope)),
    scope: { ...appVersionScope, platform: "android" },
  },
  {
    name: "scope of another fingerprint",
    body: JSON.stringify(validCatalog(fingerprintScope)),
    scope: { ...fingerprintScope, fingerprintHash: "other" },
  },
  {
    name: "app-version catalog for a fingerprint request",
    body: JSON.stringify(validCatalog(appVersionScope)),
    scope: { ...fingerprintScope, platform: "ios" },
  },
  { name: "not JSON", body: "{", scope: appVersionScope },
  // Syntax lenient parsers accept and JSON.parse rejects.
  ...(
    [
      ["single-quoted strings", (body: string) => body.replaceAll('"', "'")],
      [
        "unquoted key",
        (body: string) => body.replace('"catalogId"', "catalogId"),
      ],
      ["comment", (body: string) => `/* catalog */${body}`],
      [
        "trailing comma in an object",
        (body: string) => body.replace(/}$/, ",}"),
      ],
      [
        "trailing comma in an array",
        (body: string) =>
          body.replace('"targetCohorts":[]', '"targetCohorts":[1,]'),
      ],
      [
        "hexadecimal number",
        (body: string) => body.replace('"generation":3', '"generation":0x3'),
      ],
      [
        "leading zero",
        (body: string) => body.replace('"generation":3', '"generation":03'),
      ],
      [
        "NaN",
        (body: string) => body.replace('"generation":3', '"generation":NaN'),
      ],
      [
        "unescaped control character",
        // A raw tab inside a string.
        (body: string) => body.replace('"Fix"', '"F\tix"'),
      ],
    ] as const
  ).map(([name, rewrite]) => ({
    name,
    body: rewrite(JSON.stringify(validCatalog(appVersionScope))),
    scope: appVersionScope,
  })),
  { name: "JSON array", body: "[]", scope: appVersionScope },
  { name: "JSON null", body: "null", scope: appVersionScope },
];
const parseCatalogCases = bodyCases.map(({ name, body, scope }) => ({
  name,
  body,
  expectedScope: scope,
  catalog: parseReleaseCatalog(body, scope),
}));

// Selection compares IDs only by their order, so short sortable IDs keep the
// fixture small: r#### for Releases, b#### for bundles.
const releaseIdOf = (index: number) => `r${String(index).padStart(4, "0")}`;
const bundleIdOf = (index: number) => `b${String(index).padStart(4, "0")}`;
const selectionRandom = createRandom(1524);
const pick = <T>(values: readonly T[]): T =>
  values[Math.floor(selectionRandom() * values.length)]!;
const subset = <T>(values: readonly T[]): T[] =>
  values.filter(() => selectionRandom() < 0.5);
const selectionCases = Array.from({ length: 400 }, (_, index) => {
  const poolSize = 1 + Math.floor(selectionRandom() * 7);
  const pool = Array.from({ length: poolSize }, (_, position) => {
    const releaseIndex = 10 + position * 2;
    return descriptor(releaseIndex, {
      releaseId: releaseIdOf(releaseIndex),
      bundleId:
        selectionRandom() < 0.08 ? null : bundleIdOf(releaseIndex + 1000),
      rolloutCohortCount: pick([0, 1, 250, 500, 999, 1000, 1000, 1000]),
      shouldForceUpdate: selectionRandom() < 0.3,
      targetCohorts: pick([[], [], ["qa"], ["42"], ["qa", "beta"]]),
    });
  });
  // Pool indexes, newest first: the fixture stores each descriptor once.
  const newestFirstIndexes = () =>
    pool
      .map((_, position) => position)
      .filter(() => selectionRandom() < 0.5)
      .reverse();
  const releases = newestFirstIndexes();
  const rollbackReleases = newestFirstIndexes();
  const catalog: ReleaseCatalog = {
    catalogHash: `sha256:${"b".repeat(64)}`,
    catalogId: "catalog-1",
    fallbackPolicy:
      index % 50 === 49
        ? ("NONE" as "BUILTIN_IF_ACTIVE_INELIGIBLE")
        : "BUILTIN_IF_ACTIVE_INELIGIBLE",
    generation: 1,
    releases: releases.map((position) => pool[position]!),
    rollbackReleases: rollbackReleases.map((position) => pool[position]!),
    schemaVersion: 1,
    scopeKey: "v1:app-version:ios:cHJvZHVjdGlvbg",
  };
  const minBundleId = pick([bundleIdOf(0), bundleIdOf(1), bundleIdOf(1015)]);
  const bundleIds = pool
    .map((release) => release.bundleId)
    .filter((bundleId): bundleId is string => bundleId !== null);
  const currentBundleId =
    selectionRandom() < 0.3
      ? minBundleId
      : pick([...bundleIds, ...bundleIds, bundleIdOf(5000)]);
  const releaseIds = pool.map((release) => release.releaseId);
  const activeReleaseId =
    selectionRandom() < 0.3
      ? null
      : pick([...releaseIds, ...releaseIds, releaseIdOf(9)]);
  const runningReleaseChoice = pick([
    "absent",
    "absent",
    "null",
    ...releaseIds,
  ]);
  const input: ReleaseSelectionInput = {
    activeReleaseId,
    builtInBundleId: minBundleId,
    cohort: pick([null, "1", "42", "500", "1000", "qa", "beta", " QA "]),
    crashedBundleIds: subset(bundleIds).slice(0, 2),
    currentBundleId,
    minBundleId,
    ...(runningReleaseChoice === "absent"
      ? {}
      : {
          runningReleaseId:
            runningReleaseChoice === "null" ? null : runningReleaseChoice,
        }),
  };
  const desired = selectDesiredRelease(catalog, input);
  // Every other catalog field is the same in each case:
  // schemaVersion 1, catalogId "catalog-1", generation 1.
  return {
    pool,
    releases,
    rollbackReleases,
    fallbackPolicy: catalog.fallbackPolicy,
    input,
    desired:
      desired === null
        ? null
        : {
            bundleId: desired.bundleId,
            kind: desired.kind,
            releaseId: desired.releaseId,
            shouldForceUpdate: desired.shouldForceUpdate,
            status: desired.status,
          },
  };
});

// A release with a native target is a candidate only on a device whose own
// is the same; a device without one selects as if the release were absent.
const nativeCompatibilityKeySelectionCases = (
  [
    {
      name: "an untargeted release on a device with a native target",
      pool: [{}],
      input: { nativeCompatibilityKey: "framework-a" },
    },
    {
      name: "a targeted release on a device with the same native target",
      pool: [{ nativeCompatibilityKey: "framework-a" }],
      input: { nativeCompatibilityKey: "framework-a" },
    },
    {
      name: "a targeted release on a device with another native target",
      pool: [{}, { nativeCompatibilityKey: "framework-a" }],
      input: { nativeCompatibilityKey: "framework-b" },
    },
    {
      name: "a targeted release on a device without a native target",
      pool: [{}, { nativeCompatibilityKey: "framework-a" }],
      input: { nativeCompatibilityKey: null },
    },
    {
      name: "a targeted release on a device that names no native target",
      pool: [{ nativeCompatibilityKey: "framework-a" }],
      input: {},
    },
    {
      name: "an active targeted release on a device without a native target",
      pool: [{}, { nativeCompatibilityKey: "framework-a" }],
      input: { nativeCompatibilityKey: null, active: 1 },
    },
    {
      name: "a skipped forced targeted release on a device without one",
      pool: [
        {},
        { nativeCompatibilityKey: "framework-a", shouldForceUpdate: true },
        {},
      ],
      input: { nativeCompatibilityKey: null, active: 0 },
    },
    {
      name: "a skipped forced targeted release on a device with the same one",
      pool: [
        {},
        { nativeCompatibilityKey: "framework-a", shouldForceUpdate: true },
        {},
      ],
      input: { nativeCompatibilityKey: "framework-a", active: 0 },
    },
  ] as const
).map(({ name, pool: overrides, input: given }) => {
  // Oldest first, so a later position is a newer release.
  const pool = overrides.map((override, position) => {
    const releaseIndex = 10 + position * 2;
    return descriptor(releaseIndex, {
      releaseId: releaseIdOf(releaseIndex),
      bundleId: bundleIdOf(releaseIndex + 1000),
      ...override,
    });
  });
  const newestFirst = pool.map((_, position) => position).reverse();
  const catalog: ReleaseCatalog = {
    catalogHash: `sha256:${"b".repeat(64)}`,
    catalogId: "catalog-1",
    fallbackPolicy: "BUILTIN_IF_ACTIVE_INELIGIBLE",
    generation: 1,
    releases: newestFirst.map((position) => pool[position]!),
    rollbackReleases: newestFirst.map((position) => pool[position]!),
    schemaVersion: 1,
    scopeKey: "v1:app-version:ios:cHJvZHVjdGlvbg",
  };
  const active = "active" in given ? pool[given.active as number]! : undefined;
  const input: ReleaseSelectionInput = {
    activeReleaseId: active?.releaseId ?? null,
    builtInBundleId: bundleIdOf(1),
    cohort: "1",
    crashedBundleIds: [],
    currentBundleId: active?.bundleId ?? bundleIdOf(1),
    minBundleId: bundleIdOf(1),
    ...("nativeCompatibilityKey" in given
      ? { nativeCompatibilityKey: given.nativeCompatibilityKey }
      : {}),
  };
  const desired = selectDesiredRelease(catalog, input);
  return {
    name,
    pool,
    releases: newestFirst,
    rollbackReleases: newestFirst,
    fallbackPolicy: catalog.fallbackPolicy,
    input,
    desired:
      desired === null
        ? null
        : {
            bundleId: desired.bundleId,
            kind: desired.kind,
            releaseId: desired.releaseId,
            shouldForceUpdate: desired.shouldForceUpdate,
            status: desired.status,
          },
  };
});

// A disabled active release rolls the device back only to an older release its
// cohort is eligible for; one it isn't eligible for would stop being current on
// the next check and roll it back again.
const rollbackCohortSelectionCases = (
  [
    {
      name: "a rollback past an older release the cohort is not eligible for",
      pool: [{}, { rolloutCohortCount: 0, targetCohorts: ["dogfood"] }],
      cohort: "133",
    },
    {
      name: "a rollback to an older release that targets the cohort",
      pool: [{}, { rolloutCohortCount: 0, targetCohorts: ["dogfood"] }],
      cohort: "dogfood",
    },
    {
      name: "a rollback to the built-in bundle when no older release is eligible",
      pool: [{ rolloutCohortCount: 0, targetCohorts: ["dogfood"] }],
      cohort: "133",
    },
  ] as const
).map(({ name, pool: overrides, cohort }) => {
  // Oldest first, so a later position is a newer release.
  const pool = overrides.map((override, position) => {
    const releaseIndex = 10 + position * 2;
    return descriptor(releaseIndex, {
      releaseId: releaseIdOf(releaseIndex),
      bundleId: bundleIdOf(releaseIndex + 1000),
      ...override,
    });
  });
  const newestFirst = pool.map((_, position) => position).reverse();
  const catalog: ReleaseCatalog = {
    catalogHash: `sha256:${"b".repeat(64)}`,
    catalogId: "catalog-1",
    fallbackPolicy: "BUILTIN_IF_ACTIVE_INELIGIBLE",
    generation: 1,
    releases: newestFirst.map((position) => pool[position]!),
    rollbackReleases: newestFirst.map((position) => pool[position]!),
    schemaVersion: 1,
    scopeKey: "v1:app-version:ios:cHJvZHVjdGlvbg",
  };
  // The active release is newer than every release left in the catalog: it
  // was disabled.
  const activeIndex = 10 + pool.length * 2;
  const input: ReleaseSelectionInput = {
    activeReleaseId: releaseIdOf(activeIndex),
    builtInBundleId: bundleIdOf(1),
    cohort,
    crashedBundleIds: [],
    currentBundleId: bundleIdOf(activeIndex + 1000),
    minBundleId: bundleIdOf(1),
  };
  const desired = selectDesiredRelease(catalog, input);
  return {
    name,
    pool,
    releases: newestFirst,
    rollbackReleases: newestFirst,
    fallbackPolicy: catalog.fallbackPolicy,
    input,
    desired:
      desired === null
        ? null
        : {
            bundleId: desired.bundleId,
            kind: desired.kind,
            releaseId: desired.releaseId,
            shouldForceUpdate: desired.shouldForceUpdate,
            status: desired.status,
          },
  };
});

// Idempotency edge cases pinned across TypeScript, Kotlin, and Swift:
// 1. A bare bundle whose bundleId is shared with a newer ineligible Release
//    adopts the eligible Release rather than rolling back and updating again.
// 2. A staged Release that becomes disabled while the app still runs built-in
//    rolls back to BUILTIN so the staged bundle is cleared before launch.
const idempotencySelectionCases = (() => {
  const sharedBundlePool = [
    descriptor(10, { releaseId: releaseIdOf(10), bundleId: bundleIdOf(1010) }),
    descriptor(12, { releaseId: releaseIdOf(12), bundleId: bundleIdOf(1012) }),
    descriptor(14, {
      releaseId: releaseIdOf(14),
      bundleId: bundleIdOf(1012),
      rolloutCohortCount: 0,
      targetCohorts: ["qa"],
    }),
  ];
  const sharedNewestFirst = [2, 1, 0];
  const sharedCatalog: ReleaseCatalog = {
    catalogHash: `sha256:${"b".repeat(64)}`,
    catalogId: "catalog-1",
    fallbackPolicy: "BUILTIN_IF_ACTIVE_INELIGIBLE",
    generation: 1,
    releases: sharedNewestFirst.map((position) => sharedBundlePool[position]!),
    rollbackReleases: sharedNewestFirst.map(
      (position) => sharedBundlePool[position]!,
    ),
    schemaVersion: 1,
    scopeKey: "v1:app-version:ios:cHJvZHVjdGlvbg",
  };
  const sharedInput: ReleaseSelectionInput = {
    activeReleaseId: null,
    builtInBundleId: bundleIdOf(1),
    cohort: "1",
    crashedBundleIds: [],
    currentBundleId: bundleIdOf(1012),
    minBundleId: bundleIdOf(1),
  };
  const sharedDesired = selectDesiredRelease(sharedCatalog, sharedInput);

  const emptyCatalog: ReleaseCatalog = {
    catalogHash: `sha256:${"b".repeat(64)}`,
    catalogId: "catalog-1",
    fallbackPolicy: "BUILTIN_IF_ACTIVE_INELIGIBLE",
    generation: 2,
    releases: [],
    rollbackReleases: [],
    schemaVersion: 1,
    scopeKey: "v1:app-version:ios:cHJvZHVjdGlvbg",
  };
  const stagedDisabledInput: ReleaseSelectionInput = {
    activeReleaseId: releaseIdOf(12),
    builtInBundleId: bundleIdOf(1),
    cohort: "1",
    crashedBundleIds: [],
    currentBundleId: bundleIdOf(1),
    minBundleId: bundleIdOf(1),
    runningReleaseId: null,
  };
  const stagedDisabledDesired = selectDesiredRelease(
    emptyCatalog,
    stagedDisabledInput,
  );

  const summarize = (desired: ReturnType<typeof selectDesiredRelease>) =>
    desired === null
      ? null
      : {
          bundleId: desired.bundleId,
          kind: desired.kind,
          releaseId: desired.releaseId,
          shouldForceUpdate: desired.shouldForceUpdate,
          status: desired.status,
        };

  const promotedPool: ReleaseCatalogDescriptor[] = [
    descriptor(11, {
      releaseId: releaseIdOf(11),
      bundleId: bundleIdOf(1011),
      rolloutCohortCount: 1000,
    }),
    descriptor(12, {
      releaseId: releaseIdOf(12),
      bundleId: bundleIdOf(1012),
      rolloutCohortCount: 1000,
    }),
    descriptor(13, {
      releaseId: releaseIdOf(13),
      bundleId: bundleIdOf(1013),
      rolloutCohortCount: 1000,
    }),
    descriptor(14, {
      releaseId: releaseIdOf(14),
      bundleId: bundleIdOf(1011),
      rolloutCohortCount: 1000,
      shouldForceUpdate: true,
    }),
  ];
  const promotedNewestFirst = [3, 2, 1, 0];
  const promotedCatalog: ReleaseCatalog = {
    catalogHash: `sha256:${"b".repeat(64)}`,
    catalogId: "catalog-1",
    fallbackPolicy: "BUILTIN_IF_ACTIVE_INELIGIBLE",
    generation: 3,
    releases: promotedNewestFirst.map((position) => promotedPool[position]!),
    rollbackReleases: promotedNewestFirst.map(
      (position) => promotedPool[position]!,
    ),
    schemaVersion: 1,
    scopeKey: "v1:app-version:ios:cHJvZHVjdGlvbg",
  };
  const promotedBareInput: ReleaseSelectionInput = {
    activeReleaseId: null,
    builtInBundleId: bundleIdOf(1),
    cohort: "1",
    crashedBundleIds: [],
    currentBundleId: bundleIdOf(1012),
    minBundleId: bundleIdOf(1),
  };

  const disabledPromotedNewestFirst = [3, 2];
  const disabledPromotedCatalog: ReleaseCatalog = {
    ...promotedCatalog,
    generation: 4,
    releases: disabledPromotedNewestFirst.map(
      (position) => promotedPool[position]!,
    ),
    rollbackReleases: disabledPromotedNewestFirst.map(
      (position) => promotedPool[position]!,
    ),
  };

  return [
    {
      name: "a bare bundle with a newer ineligible release sharing its bundleId",
      pool: sharedBundlePool,
      releases: sharedNewestFirst,
      rollbackReleases: sharedNewestFirst,
      fallbackPolicy: sharedCatalog.fallbackPolicy,
      input: sharedInput,
      desired: summarize(sharedDesired),
    },
    {
      name: "a disabled staged release while still running the built-in bundle",
      pool: [] as ReleaseCatalogDescriptor[],
      releases: [] as number[],
      rollbackReleases: [] as number[],
      fallbackPolicy: emptyCatalog.fallbackPolicy,
      input: stagedDisabledInput,
      desired: summarize(stagedDisabledDesired),
    },
    {
      name: "a bare bundle superseded by a newer promoted release reusing an older bundleId",
      pool: promotedPool,
      releases: promotedNewestFirst,
      rollbackReleases: promotedNewestFirst,
      fallbackPolicy: promotedCatalog.fallbackPolicy,
      input: promotedBareInput,
      desired: summarize(
        selectDesiredRelease(promotedCatalog, promotedBareInput),
      ),
    },
    {
      name: "a disabled bare bundle behind a newer promoted release reusing an older bundleId",
      pool: promotedPool,
      releases: disabledPromotedNewestFirst,
      rollbackReleases: disabledPromotedNewestFirst,
      fallbackPolicy: disabledPromotedCatalog.fallbackPolicy,
      input: promotedBareInput,
      desired: summarize(
        selectDesiredRelease(disabledPromotedCatalog, promotedBareInput),
      ),
    },
  ];
})();

const authorizeRandom = createRandom(1528);
const chance = (probability: number) => authorizeRandom() < probability;
const oneOf = <T>(values: readonly T[]): T =>
  values[Math.floor(authorizeRandom() * values.length)]!;
const receipt = (): PersistedSelectionReceipt => {
  const builtIn = chance(0.15);
  return {
    bundleId: bundleIdOf(Math.floor(authorizeRandom() * 4)),
    catalogHash: chance(0.1) ? null : "sha256:x",
    catalogId: chance(0.1)
      ? null
      : oneOf(["catalog-0", "catalog-0", "catalog-1"]),
    channel: "production",
    generation: chance(0.1) ? null : oneOf([1, 2, 2, 3]),
    kind: builtIn ? "BUILTIN" : "BUNDLE",
    releaseId:
      builtIn || chance(0.1)
        ? null
        : releaseIdOf(Math.floor(authorizeRandom() * 4)),
    scopeKey: chance(0.1)
      ? null
      : oneOf([
          "v1:app-version:ios:cHJvZHVjdGlvbg",
          "v1:app-version:ios:cHJvZHVjdGlvbg",
          "v1:app-version:ios:YmV0YQ",
        ]),
    selectionContextHash: chance(0.1) ? null : oneOf(["v1:0", "v1:0", "v1:1"]),
  };
};
const authorizeCases = Array.from({ length: 300 }, () => {
  const active = chance(0.08) ? null : receipt();
  // Half of the desired receipts share the active scope, so every reason shows.
  const desired =
    active !== null && chance(0.5)
      ? {
          ...receipt(),
          catalogId: active.catalogId,
          scopeKey: active.scopeKey,
          generation: chance(0.5) ? active.generation : receipt().generation,
          selectionContextHash: chance(0.5)
            ? active.selectionContextHash
            : receipt().selectionContextHash,
        }
      : receipt();
  const explicitScopeSwitch = chance(0.4);
  return {
    active,
    desired,
    explicitScopeSwitch,
    result: authorizeReleaseTransition({
      active,
      desired,
      explicitScopeSwitch,
    }),
  };
});

/** One case per line: small enough to commit, and diffs show which cases moved. */
const serializeFixture = (fixture: Record<string, unknown>): string => {
  const block = (value: unknown, indent: string): string => {
    if (Array.isArray(value)) {
      if (value.length === 0) return "[]";
      return `[\n${value
        .map((item) => `${indent} ${JSON.stringify(item)}`)
        .join(",\n")}\n${indent}]`;
    }
    if (value !== null && typeof value === "object") {
      return `{\n${Object.entries(value)
        .map(
          ([key, entry]) =>
            `${indent} ${JSON.stringify(key)}: ${block(entry, `${indent} `)}`,
        )
        .join(",\n")}\n${indent}}`;
    }
    return JSON.stringify(value);
  };
  return `${block(fixture, "")}\n`;
};

describe("release selection conformance fixture", () => {
  it("matches the protocol implementation", async () => {
    const fixture = {
      // Native tests build a body over this limit themselves.
      maxReleaseCatalogWireBytes: MAX_RELEASE_CATALOG_WIRE_BYTES,
      appVersion: appVersionCases,
      channelKey: channelKeyCases,
      scopeKey: { create: scopeCreateCases, parse: scopeParseCases },
      cohort: { normalize: normalizeCohortCases, eligible: eligibilityCases },
      selectionContextHash: hashInputs,
      parseReleaseCatalog: parseCatalogCases,
      selectDesiredRelease: [
        ...selectionCases,
        ...nativeCompatibilityKeySelectionCases,
        ...rollbackCohortSelectionCases,
        ...idempotencySelectionCases,
      ],
      authorizeReleaseTransition: authorizeCases,
    };
    await expect(serializeFixture(fixture)).toMatchFileSnapshot(FIXTURE_PATH);
  });

  it("reaches a 1-hop fixed point for every realistic compiled catalog case", () => {
    for (const testCase of [
      ...selectionCases,
      ...nativeCompatibilityKeySelectionCases,
      ...rollbackCohortSelectionCases,
      ...idempotencySelectionCases,
    ]) {
      // Only compiled-catalog-shaped cases where `releases` is a subset of
      // `rollbackReleases`.
      const rollbackSet = new Set(testCase.rollbackReleases);
      if (
        !testCase.releases.every((position) => rollbackSet.has(position)) ||
        testCase.desired === null
      ) {
        continue;
      }
      const catalog: ReleaseCatalog = {
        catalogHash: `sha256:${"b".repeat(64)}`,
        catalogId: "catalog-1",
        fallbackPolicy: testCase.fallbackPolicy,
        generation: 1,
        releases: testCase.releases.map((position) => testCase.pool[position]!),
        rollbackReleases: testCase.rollbackReleases.map(
          (position) => testCase.pool[position]!,
        ),
        schemaVersion: 1,
        scopeKey: "v1:app-version:ios:cHJvZHVjdGlvbg",
      };
      const next = selectDesiredRelease(catalog, {
        ...testCase.input,
        activeReleaseId: testCase.desired.releaseId,
        currentBundleId: testCase.desired.bundleId,
        runningReleaseId: testCase.desired.releaseId,
      });
      if (testCase.desired.kind === "BUNDLE") {
        expect(next).toMatchObject({
          bundleId: testCase.desired.bundleId,
          kind: "BUNDLE",
          releaseId: testCase.desired.releaseId,
          shouldForceUpdate: false,
          status: "UPDATE",
        });
      } else {
        expect(next === null || next.kind === "BUILTIN").toBe(true);
      }
    }
  });

  it("reads a release's label and parses everything else as it did before labels", () => {
    const { body, scope } = bodyCases.find(
      ({ name }) => name === "a release's label",
    )!;
    const parsed = parseReleaseCatalog(body, scope);

    expect(parsed!.releases.map(({ label }) => label)).toEqual([7, undefined]);
    const withoutLabels = (releases: readonly object[]) =>
      releases.map(({ label: _, ...release }: { label?: unknown }) => release);
    expect({
      ...parsed,
      releases: withoutLabels(parsed!.releases),
      rollbackReleases: withoutLabels(parsed!.rollbackReleases),
    }).toEqual(parseReleaseCatalog(JSON.stringify(validCatalog(scope)), scope));
  });
});
