import {
  type DatabaseAdapter,
  type DatabaseReadCount,
  type HotUpdaterCoreApi,
  type NativeBuildRow,
  type PhysicalTable,
  SETTINGS_TABLE,
  targetBaseCandidateKey,
  toolingTargetOf,
} from "@hot-updater/plugin-core";
import type {
  BundleEventRow,
  InsightsCountEventsInput,
  InsightsCountEventSeriesInput,
  InsightsCountLatestEventsInput,
  InsightsCountReleaseInstallationsInput,
  InsightsReleaseInstallations,
  InsightsEventSeriesPoint,
  InsightsFindLatestEventsInput,
  InsightsGetAppUsageInput,
  InsightsGetAppUsageResult,
  InsightsGetReleaseActivityInput,
  InsightsGetReleaseActivityResult,
  InsightsListEventsInput,
} from "@hot-updater/plugin-insights/server";
import {
  createReleaseCatalogScopeKey,
  encodeChannelKey,
  type ArtifactFiles,
  type ArtifactInfo,
  type ArtifactInfoV2,
  type Bundle,
  type ReleaseCatalog,
} from "@hot-updater/protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createMeasuredDatabase,
  type MeasuredDatabase,
  type MeasuredDatabaseStorage,
} from "./createMeasuredDatabase";
import { createBundleFixture } from "./databaseTestFixtures";
import type { RowsExamined } from "./sqlRowsExamined";

/** Core's API with the client routes' reads, which the public API leaves out. */
type ReadBudgetCore = HotUpdaterCoreApi & {
  getReleaseCatalog(input: {
    readonly strategy: "APP_VERSION";
    readonly platform: "ios" | "android";
    readonly channelKey: string;
    readonly appVersion: string;
  }): Promise<ReleaseCatalog | null>;
  getArtifactInfo(
    targetBundleId: string,
    currentBundleId: string,
    artifactProtocolVersion: 1,
  ): Promise<ArtifactInfo | null>;
  getArtifactInfo(
    targetBundleId: string,
    currentBundleId: string,
    artifactProtocolVersion: 2,
  ): Promise<ArtifactInfoV2 | null>;
  getArtifactFiles(
    bundleId: string,
    paths: readonly string[],
  ): Promise<ArtifactFiles | null>;
  latestReleaseId(scopeKey: string): Promise<string | null>;
};

interface ReadBudgetInsights {
  recordEvent(event: BundleEventRow): Promise<void>;
  listEvents(
    input: InsightsListEventsInput,
  ): Promise<readonly BundleEventRow[]>;
  findLatestEvents(
    input: InsightsFindLatestEventsInput,
  ): Promise<readonly BundleEventRow[]>;
  countLatestEvents(input: InsightsCountLatestEventsInput): Promise<number>;
  countReleaseInstallations(
    input: InsightsCountReleaseInstallationsInput,
  ): Promise<InsightsReleaseInstallations>;
  countEvents(input: InsightsCountEventsInput): Promise<number>;
  countEventSeries(
    input: InsightsCountEventSeriesInput,
  ): Promise<readonly InsightsEventSeriesPoint[]>;
  getReleaseActivity(
    input: InsightsGetReleaseActivityInput,
  ): Promise<InsightsGetReleaseActivityResult>;
  getAppUsage(
    input: InsightsGetAppUsageInput,
  ): Promise<InsightsGetAppUsageResult>;
  getUpdateFailures(input: {
    readonly platform: "ios" | "android";
    readonly channel: string;
    readonly releaseId?: string;
    readonly timeRange?: { readonly start: number; readonly end: number };
  }): Promise<{
    readonly failedUpdates: number;
    readonly failedInstallations: number;
    readonly checks?: { readonly failures: number };
    readonly breakdown?: readonly {
      readonly stage: string;
      readonly reason: string;
      readonly events: number;
    }[];
  }>;
}

/** The `remoteConfig()` API the budgets call, typed here, so test-utils needs no peer on its package. */
interface ReadBudgetRemoteConfig {
  publish(input: {
    readonly template: unknown;
    readonly baseVersion: number;
    readonly description?: string;
  }): Promise<{ readonly status: string }>;
  listVersions(input: {
    readonly limit: number;
  }): Promise<{ readonly versions: readonly { readonly version: number }[] }>;
  resolve(context: {
    readonly platform?: "ios" | "android";
    readonly channel?: string;
    readonly appVersion?: string;
    readonly cohort?: string;
  }): Promise<{
    readonly version: number;
    readonly values: Readonly<Record<string, string>>;
  }>;
}

/** A published template: a greeting that beta devices get another value of. */
const remoteConfigTemplate = (greeting: string) => ({
  conditions: [
    { name: "Beta", rules: [{ type: "channel", channels: ["beta"] }] },
  ],
  parameters: {
    greeting: {
      valueType: "STRING",
      defaultValue: { value: greeting },
      conditionalValues: { Beta: { value: `${greeting}, tester` } },
    },
  },
});

interface ReadBudgetApiKeys {
  create(input: {
    readonly name: string;
  }): Promise<{ readonly apiKey: string }>;
}

export interface ReadBudgetAdapterContext {
  /**
   * Core's tables, those of the plugins the suite measures, and the settings
   * table, where the retention passes keep their lease.
   */
  readonly tables: readonly PhysicalTable[];
  /** Test-only: the adapter must fetch at most this many rows per native page. */
  readonly nativePageSize: number;
}

export interface ReadBudgetSuiteOptions {
  readonly name: string;
  /** Returns an adapter over freshly created, empty tables. */
  readonly createAdapter: (context: ReadBudgetAdapterContext) => Promise<{
    readonly adapter: DatabaseAdapter;
    readonly cleanup?: () => Promise<void>;
    /** SQL backends: the rows the database examined for the adapter's reads. */
    readonly examined?: RowsExamined;
    /**
     * The rows each statement of the adapter's writes and prunes read, as D1
     * bills them, since `reset`.
     */
    readonly written?: {
      reset(): void;
      rows(): Promise<readonly number[]>;
    };
    /**
     * Index reads return row copies without `_v`, as the key-value adapter's
     * do, so a transaction reads the rows it guards again, whole.
     */
    readonly indexCopies?: boolean;
  }>;
}

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** The UTC midnight Insights events start at. */
const T0 = Date.UTC(2026, 8, 20);
const NATIVE_PAGE_SIZE = 2;

const bundleOf = (
  suffix: string,
  platform: Bundle["platform"] = "ios",
  bases: readonly string[] = [],
): Bundle => ({
  ...createBundleFixture(suffix),
  platform,
  assetBaseStorageUri: "storage://read-budgets/assets",
  patches: bases.map((base) => ({
    baseBundleId: createBundleFixture(base).id,
    baseFileHash: `base-hash-${base}`,
    patchFileHash: `patch-hash-${suffix}-${base}`,
    patchStorageUri: `storage://patches/${suffix}-${base}.patch`,
    byteSize: 1_000,
  })),
});

/** Insights event `n`, from install `n` by default, `n` × 10 minutes after T0. */
const eventOf = (
  n: number,
  overrides: Partial<BundleEventRow> = {},
): BundleEventRow =>
  ({
    id: createBundleFixture(String(9000 + n)).id,
    type: "UPDATE_APPLIED",
    install_id: `install-${n}`,
    user_id: n % 2 === 0 ? "user-even" : "user-odd",
    from_release_id: "release-a",
    from_bundle_id: "bundle-a",
    to_release_id: "release-b",
    to_bundle_id: "bundle-b",
    platform: "ios",
    app_version: "1.0.0",
    channel: "production",
    metadata: {
      cohort: "1",
      update_strategy: "appVersion",
      fingerprint_hash: null,
      sdk_version: null,
    },
    received_at_ms: T0 + n * 10 * 60_000,
    ...overrides,
  }) as BundleEventRow;

/**
 * Update failures on day 3, after every other windowed read's range: installs
 * 3 and 5 fail to download release-b, and install 7's update check fails.
 */
const failureOf = (n: number, install: number, check = false) =>
  eventOf(200 + n, {
    type: "UPDATE_FAILED",
    install_id: `install-${install}`,
    from_release_id: "release-a",
    from_bundle_id: "bundle-a",
    to_release_id: check ? null : "release-b",
    to_bundle_id: check ? "bundle-a" : "bundle-b",
    metadata: {
      ...eventOf(0).metadata,
      failure: check
        ? { stage: "check", reason: "http", http_status: 500 }
        : { stage: "download", reason: "http", http_status: 403 },
    },
    received_at_ms: T0 + 3 * DAY + n * 10 * 60_000,
  } as Partial<BundleEventRow>);

/** Where a client floods update failures: Android `flood`, day 5. */
const FLOOD = {
  platform: "android",
  channel: "flood",
  start: T0 + 5 * DAY,
} as const;

/** The flood's failed checks: more breakdown rows than a read takes from an hour. */
const FLOOD_CHECKS = 24;
/**
 * Installations whose IDs fall on all 8 counter shards: each flood row is
 * reported by all of them, so it is stored on every shard.
 */
const FLOOD_INSTALLS = Array.from({ length: 8 }, (_, n) => `flood-${n}`);

/**
 * Flood failure `n`: below {@link FLOOD_CHECKS} × 8, a failed check of HTTP
 * status 100 + n / 8 by installation n % 8, all in day 5's first hour; at
 * it, a real failure, a failed download in the hour after.
 */
const floodFailureOf = (n: number) => {
  const real = n === FLOOD_CHECKS * FLOOD_INSTALLS.length;
  return eventOf(1_000 + n, {
    type: "UPDATE_FAILED",
    install_id: real ? "flood-real" : FLOOD_INSTALLS[n % 8]!,
    user_id: null,
    to_release_id: real ? "release-b" : null,
    to_bundle_id: real ? "bundle-b" : "bundle-a",
    platform: FLOOD.platform,
    channel: FLOOD.channel,
    metadata: {
      ...eventOf(0).metadata,
      failure: real
        ? { stage: "download", reason: "http", http_status: 403 }
        : {
            stage: "check",
            reason: "http",
            http_status: 100 + Math.floor(n / 8),
          },
    },
    received_at_ms: FLOOD.start + (real ? HOUR : n * 1_000),
  } as Partial<BundleEventRow>);
};

/**
 * History event `n` of the day before T0, three an hour, on its own release
 * and bundles: every windowed read, which starts at T0 or later, skips it.
 */
const historyOf = (n: number) =>
  eventOf(100 + n, {
    install_id: `history-${n}`,
    user_id: null,
    from_bundle_id: "bundle-history-a",
    to_release_id: "release-history",
    to_bundle_id: "bundle-history-b",
    received_at_ms:
      T0 - DAY + Math.floor((n - 1) / 3) * HOUR + ((n - 1) % 3) * 600_000,
  });

const production = {
  channel: "production",
  enabled: true,
  fingerprintHash: null,
  message: null,
  shouldForceUpdate: false,
  targetAppVersion: "1.0.0",
};
const scopeKey = createReleaseCatalogScopeKey({
  channelKey: encodeChannelKey("production"),
  platform: "ios",
  strategy: "APP_VERSION",
});
const nativeBuildScope = {
  platform: "ios",
  channel: "production",
  fingerprintHash: "native-fingerprint",
  appVersion: null,
} as const;
/** A sandbox scope of `nativeBuildScope`'s fingerprint, which no build has. */
const nativeBuildSandboxScope = {
  appId: "com.example.app",
  urlScheme: "acme-preview",
  artifactKind: "ipa",
  distribution: "direct",
} as const;
/**
 * A sandbox ad hoc .ipa of `nativeBuildScope`'s fingerprint, as a build page
 * holds its row: the source of a sibling read.
 */
const sandboxIpaRow: NativeBuildRow = {
  id: "01ffffff-ffff-7fff-bfff-ffffffffffff",
  scope_key: `v1:sandbox:ios:${nativeBuildSandboxScope.appId}:${nativeBuildSandboxScope.urlScheme}:ipa:direct:fingerprint:${nativeBuildScope.fingerprintHash}`,
  platform: "ios",
  channel_id: "channel:pr-140",
  fingerprint_hash: nativeBuildScope.fingerprintHash,
  app_version: null,
  min_bundle_id: "01ffffff-ffff-7fff-bfff-fffffffffffe",
  artifact_kind: "ipa",
  artifact_storage_uri: "storage://read-budgets/native-builds/ipa/App.ipa",
  byte_size: 1_000,
  git_commit_hash: null,
  created_at_ms: 0,
  build_key: null,
  build_number: null,
  submitted_to: null,
  submitted_at_ms: null,
  submitted_version: null,
  is_store_build: false,
  is_sandbox: true,
  sandbox_url_scheme: nativeBuildSandboxScope.urlScheme,
  export_method: "ad-hoc",
  native_app_version: null,
};
/** The native build key the older of the two native builds is registered with. */
const nativeBuildKey = `nbk1:${"0".repeat(64)}`;
const bundleEvents = {
  kind: "bundle",
  platform: "ios",
  channel: "production",
  type: "UPDATE_APPLIED",
  toReleaseId: "release-b",
} as const;

/** The target bundle's manifest, which artifact resolution reads from storage. */
const storage: MeasuredDatabaseStorage = {
  readStorageText: async (storageUri) =>
    storageUri === createBundleFixture("106").manifestStorageUri
      ? JSON.stringify({
          bundleId: createBundleFixture("106").id,
          assets: { "index.ios.bundle": { fileHash: "hbc-hash-106" } },
        })
      : null,
  resolveFileUrl: async (storageUri) =>
    `https://storage.example.com/${encodeURIComponent(storageUri)}`,
};

/**
 * Core's bundles, releases, channels, a client API key, and 26 Insights
 * events: installs 1–24 ten minutes apart from T0, then install 1 again two
 * days later, back on bundle-a and then on bundle-b; and the day of history
 * before T0, as a production database holds, so a read that scans beyond its
 * window examines more rows.
 */
const seed = async (database: MeasuredDatabase) => {
  const core = database.core as ReadBudgetCore;
  const api = database.api as {
    readonly insights: ReadBudgetInsights;
    readonly apiKeys: ReadBudgetApiKeys;
    readonly remoteConfig: ReadBudgetRemoteConfig;
  };
  for (const name of ["staging", "beta", "canary", "nightly"]) {
    await core.ensureChannel(name);
  }
  const deploy = async (bundle: Bundle, channel = "production") => {
    const [deployed] = await core.deploy([
      { bundle, release: { ...production, channel } },
    ]);
    return deployed!.release!.id;
  };
  // Production iOS: 101–106, 106 with patches from 105 and 104; 102 and 103
  // disabled, and 105 promoted to beta as well.
  const releases: string[] = [];
  for (const suffix of ["101", "102", "103", "104", "105"]) {
    releases.push(await deploy(bundleOf(suffix)));
  }
  releases.push(await deploy(bundleOf("106", "ios", ["105", "104"])));
  for (const releaseId of releases.slice(1, 3)) {
    await core.updateReleasePolicy({ releaseId, patch: { enabled: false } });
  }
  await core.promoteRelease({ releaseId: releases[4]!, targetChannel: "beta" });
  await deploy(bundleOf("201", "android"));
  await deploy(bundleOf("202", "android"));
  await deploy(bundleOf("091"), "staging");
  await deploy(bundleOf("092"), "staging");
  // Two native builds of one scope, whose built-in bundles sort before every
  // deployed one and stay out of the bundle totals.
  for (const suffix of ["011", "012"]) {
    await core.registerNativeBuild({
      ...nativeBuildScope,
      id: createBundleFixture(`8${suffix}`).id,
      minBundleId: createBundleFixture(suffix).id,
      gitCommitHash: null,
      buildKey: suffix === "011" ? nativeBuildKey : null,
      artifact: {
        kind: "ipa",
        storageUri: `storage://read-budgets/native-builds/${suffix}/App.ipa`,
        byteSize: 1_000,
      },
      embeddedBundle: {
        manifestStorageUri: `storage://bundles/${suffix}/manifest.json`,
        manifestFileHash: `manifest-hash-${suffix}`,
        assetBaseStorageUri: "storage://read-budgets/assets",
      },
    });
  }
  await core.markNativeBuild(createBundleFixture("8011").id, {
    storeBuild: true,
  });
  // A sandbox Simulator build of that fingerprint, on another channel: the
  // other install target of a sandbox ad hoc .ipa of it.
  await core.registerNativeBuild({
    ...nativeBuildScope,
    channel: "beta",
    id: createBundleFixture("8005").id,
    minBundleId: createBundleFixture("005").id,
    gitCommitHash: null,
    buildKey: null,
    isSandbox: true,
    sandboxAppId: nativeBuildSandboxScope.appId,
    sandboxUrlScheme: nativeBuildSandboxScope.urlScheme,
    artifact: {
      kind: "app",
      storageUri: "storage://read-budgets/native-builds/005/App.app.zip",
      byteSize: 1_000,
    },
    embeddedBundle: {
      manifestStorageUri: "storage://bundles/005/manifest.json",
      manifestFileHash: "manifest-hash-005",
      assetBaseStorageUri: "storage://read-budgets/assets",
    },
  });
  // Two requested iPhones, one approved and one still pending.
  const pendingDevice = (
    await core.requestIosDevice({
      udid: BUDGET_PENDING_UDID,
      name: "Pending iPhone",
      requestedBy: "kim@team.dev",
    })
  ).device;
  const { device: requestedDevice } = await core.requestIosDevice({
    udid: BUDGET_APPROVED_UDID,
    name: "Approved iPhone",
    requestedBy: "kim@team.dev",
  });
  const approvedDevice = (await core.approveIosDevice(requestedDevice.id, {
    approvedBy: "lead@team.dev",
  }))!;
  const { apiKey } = await api.apiKeys.create({ name: "Read budgets" });
  for (let n = 1; n <= 24; n += 1) await api.insights.recordEvent(eventOf(n));
  // Install 1 leaves bundle-b before it applies it again: an apply of the
  // bundle an installation already runs is a late report, which counts
  // nothing.
  await api.insights.recordEvent(
    eventOf(25, {
      install_id: "install-1",
      from_release_id: "release-b",
      from_bundle_id: "bundle-b",
      to_release_id: "release-a",
      to_bundle_id: "bundle-a",
      received_at_ms: T0 + 2 * DAY,
    }),
  );
  await api.insights.recordEvent(
    eventOf(26, {
      install_id: "install-1",
      user_id: "user-odd",
      received_at_ms: T0 + 2 * DAY + 10 * 60_000,
    }),
  );
  for (let n = 1; n <= 72; n += 1) {
    await api.insights.recordEvent(historyOf(n));
  }
  await api.insights.recordEvent(failureOf(1, 3));
  await api.insights.recordEvent(failureOf(2, 5));
  await api.insights.recordEvent(failureOf(3, 7, true));
  for (let n = 0; n <= FLOOD_CHECKS * FLOOD_INSTALLS.length; n += 1) {
    await api.insights.recordEvent(floodFailureOf(n));
  }
  // Three Remote Config versions; the last is active.
  for (const [baseVersion, greeting] of ["Hi", "Hello", "Hey"].entries()) {
    await api.remoteConfig.publish({
      template: remoteConfigTemplate(greeting),
      baseVersion,
    });
  }
  const channel = (name: string) =>
    core.findChannelByName(name).then((found) => found!);
  const productionId = (await channel("production")).id;
  return {
    core,
    insights: api.insights,
    remoteConfig: api.remoteConfig,
    clientAuth: database.clientAuth,
    apiKey,
    productionId,
    nightlyId: (await channel("nightly")).id,
    pendingDevice,
    approvedDevice,
    /** The auto-patch base key of a new production iOS 1.0.0 bundle. */
    candidateKey: targetBaseCandidateKey({
      channel: "production",
      platform: "ios",
      fingerprintHash: null,
      appVersion: "1.0.0",
    })!,
  };
};

type Seeded = Awaited<ReturnType<typeof seed>>;

/** One API's budget; `returned` and `check` take what `read` returns. */
interface ReadBudget<T = unknown> {
  readonly api: string;
  read(seeded: Seeded): Promise<T>;
  /** Point reads (keys asked) and query rows at the adapter; `copies` when index reads return copies. */
  readonly adapter:
    | DatabaseReadCount
    | ((copies: boolean) => DatabaseReadCount);
  /** Calls and logical rows at the engine, where an aggregate row merges its shard rows. */
  readonly engine: { readonly calls: number; readonly rows: number };
  /** The rows the call returns: the engine reads these and no more. */
  returned?(result: T): number;
  /** Committed writes. */
  readonly writes?: number;
  check?(result: T): void;
}

const budget = <T>(entry: ReadBudget<T>): ReadBudget => entry;

const BUDGET_PENDING_UDID = "00008030-000000000000000a";
const BUDGET_APPROVED_UDID = "00008030-000000000000000b";

const reads = (
  gets: number,
  keys: number,
  queries: number,
  rows: number,
): DatabaseReadCount => ({ gets, keys, queries, rows });

const updateCheck = {
  strategy: "APP_VERSION",
  platform: "ios",
  channelKey: encodeChannelKey("production"),
  appVersion: "1.0.0",
} as const;

/** The PRD's read-budget list, each count exact at both boundaries. */
const READ_BUDGETS: readonly ReadBudget[] = [
  budget({
    api: "update check: 1 catalog point read",
    read: ({ core }) => core.getReleaseCatalog(updateCheck),
    adapter: reads(1, 1, 0, 0),
    engine: { calls: 1, rows: 1 },
    check: (catalog) => expect(catalog?.releases).toHaveLength(4),
  }),
  budget({
    api: "update check with api-keys: 1 catalog point read and 1 API-key read",
    read: async ({ core, clientAuth, apiKey }) => {
      const headers = new Headers({ "x-api-key": apiKey });
      if (!(await clientAuth!.authenticate(headers))) return null;
      return core.getReleaseCatalog(updateCheck);
    },
    adapter: reads(1, 1, 1, 1),
    engine: { calls: 2, rows: 2 },
    check: (catalog) => expect(catalog?.releases).toHaveLength(4),
  }),
  budget({
    // The fetch's first read on this server; later ones within five seconds
    // read nothing, which the plugin's own spec pins.
    api: "remote config fetch: 1 point read of the active template",
    read: ({ remoteConfig }) =>
      remoteConfig.resolve({ platform: "ios", channel: "beta" }),
    adapter: reads(1, 1, 0, 0),
    engine: { calls: 1, rows: 1 },
    check: (resolved) =>
      expect(resolved).toEqual({
        version: 3,
        values: { greeting: "Hey, tester" },
      }),
  }),
  budget({
    api: "remote config versions page: limit rows from one query",
    read: ({ remoteConfig }) => remoteConfig.listVersions({ limit: 2 }),
    adapter: reads(0, 0, 1, 2),
    engine: { calls: 1, rows: 2 },
    returned: (page) => page.versions.length,
    check: (page) =>
      expect(page.versions.map(({ version }) => version)).toEqual([3, 2]),
  }),
  budget({
    api: "artifact resolution: 1 batch get of 2 bundles and 1 unique patch read",
    read: ({ core }) =>
      core.getArtifactInfo(
        createBundleFixture("106").id,
        createBundleFixture("105").id,
        1,
      ),
    adapter: reads(1, 2, 1, 1),
    engine: { calls: 2, rows: 3 },
    check: (artifact) =>
      expect(artifact).toMatchObject({
        artifactProtocolVersion: 1,
        manifestFileHash: createBundleFixture("106").manifestFileHash,
      }),
  }),
  budget({
    api: "artifact resolution v2: the same reads as v1, and no URL per file",
    read: ({ core }) =>
      core.getArtifactInfo(
        createBundleFixture("106").id,
        createBundleFixture("105").id,
        2,
      ),
    adapter: reads(1, 2, 1, 1),
    engine: { calls: 2, rows: 3 },
    check: (artifact) =>
      expect(artifact).toEqual(
        expect.objectContaining({
          artifactProtocolVersion: 2,
          manifestFileHash: createBundleFixture("106").manifestFileHash,
        }),
      ),
  }),
  budget({
    api: "artifact files: 1 bundle point read",
    read: ({ core }) =>
      core.getArtifactFiles(createBundleFixture("106").id, [
        "index.ios.bundle",
      ]),
    adapter: reads(1, 1, 0, 0),
    engine: { calls: 1, rows: 1 },
    check: (files) =>
      expect(Object.keys(files?.files ?? {})).toEqual(["index.ios.bundle"]),
  }),
  budget({
    api: "bundle list page: limit rows and one byBundle query per returned bundle with patches",
    read: ({ core }) =>
      core.listBundles({ platform: "ios", order: "desc", limit: 3 }),
    adapter: reads(0, 0, 2, 5),
    engine: { calls: 2, rows: 5 },
    returned: (page) =>
      page.reduce((sum, detail) => sum + 1 + detail.patches.length, 0),
    check: (page) =>
      expect(page.map(({ bundle }) => bundle.id)).toEqual(
        ["106", "105", "104"].map((suffix) => createBundleFixture(suffix).id),
      ),
  }),
  budget({
    api: "bundle total: 1 counter row",
    read: ({ core }) => core.countBundles("ios"),
    adapter: reads(0, 0, 1, 1),
    engine: { calls: 1, rows: 1 },
    check: (total) => expect(total).toBe(8),
  }),
  budget({
    api: "bundle children: nothing extra, the count is on the bundle row",
    read: ({ core }) => core.getBundle(createBundleFixture("105").id),
    adapter: reads(1, 1, 0, 0),
    engine: { calls: 1, rows: 1 },
    check: (detail) =>
      expect(detail).toMatchObject({ patches: [], childCount: 1 }),
  }),
  budget({
    api: "release list: limit rows from one enumerated index",
    read: ({ core, productionId }) =>
      core.listReleases({
        filter: {
          kind: "channelPlatform",
          channelId: productionId,
          platform: "ios",
          enabled: true,
        },
        limit: 3,
      }),
    adapter: reads(0, 0, 1, 3),
    engine: { calls: 1, rows: 3 },
    returned: (releases) => releases.length,
  }),
  budget({
    api: "deploy base candidates: 1 catalog point read",
    read: ({ core, candidateKey }) =>
      core.findBaseBundleIds(candidateKey, createBundleFixture("107").id, 2),
    adapter: reads(1, 1, 0, 0),
    engine: { calls: 1, rows: 1 },
    check: (ids) =>
      expect(ids).toEqual(
        ["106", "105"].map((suffix) => createBundleFixture(suffix).id),
      ),
  }),
  budget({
    api: "deploy latest release id: byScope descending, limit 1",
    read: ({ core }) => core.latestReleaseId(scopeKey),
    adapter: reads(0, 0, 1, 1),
    engine: { calls: 1, rows: 1 },
  }),
  budget({
    api: "catalog preflight: 1 catalog point read and the scope's enabled releases",
    // Doctor's check of each scope: it writes nothing, so it reads the
    // catalog once, without a transaction's guard reads, and no newest
    // release, which matters only to a scope without a catalog.
    read: ({ core }) => core.preflightReleaseCatalogRebuild(scopeKey),
    // Production iOS holds 4 enabled releases.
    adapter: reads(1, 1, 1, 4),
    engine: { calls: 2, rows: 5 },
    check: (preflight) => expect(preflight.changed).toBe(false),
  }),
  budget({
    api: "release scopes: one limit-1 seek per scope, past each scope's releases",
    // Production Android and staging hold 2 releases each, beta 1, and
    // production iOS 6: 4 rows, one per scope, not 11.
    read: ({ core }) => core.listReleaseScopeKeys({ limit: 4 }),
    adapter: reads(0, 0, 4, 4),
    engine: { calls: 4, rows: 4 },
    returned: (scopeKeys) => scopeKeys.length,
    check: (scopeKeys) =>
      expect(scopeKeys).toEqual([
        "v1:app-version:android:cHJvZHVjdGlvbg",
        "v1:app-version:ios:YmV0YQ",
        "v1:app-version:ios:c3RhZ2luZw",
        scopeKey,
      ]),
  }),
  budget({
    api: "release scopes past the last: 1 empty query",
    read: ({ core }) =>
      core.listReleaseScopeKeys({ after: scopeKey, limit: 4 }),
    adapter: reads(0, 0, 1, 0),
    engine: { calls: 1, rows: 0 },
    returned: (scopeKeys) => scopeKeys.length,
    check: (scopeKeys) => expect(scopeKeys).toEqual([]),
  }),
  budget({
    api: "native build by ID: 1 point read",
    read: ({ core }) => core.getNativeBuild(createBundleFixture("8012").id),
    adapter: reads(1, 1, 0, 0),
    engine: { calls: 1, rows: 1 },
    check: (build) =>
      expect(build).toMatchObject({
        min_bundle_id: createBundleFixture("012").id,
      }),
  }),
  budget({
    api: "native build by its built-in bundle: 1 unique read",
    read: ({ core }) =>
      core.findNativeBuildByBuiltInBundle(createBundleFixture("011").id),
    adapter: reads(0, 0, 1, 1),
    engine: { calls: 1, rows: 1 },
    check: (build) =>
      expect(build).toMatchObject({ id: createBundleFixture("8011").id }),
  }),
  budget({
    api: "native build by scope: byScope descending, limit 1",
    read: ({ core }) => core.findNativeBuild(nativeBuildScope),
    adapter: reads(0, 0, 1, 1),
    engine: { calls: 1, rows: 1 },
    check: (build) =>
      expect(build).toMatchObject({
        min_bundle_id: createBundleFixture("012").id,
      }),
  }),
  budget({
    api: "native build store mark: byStoreBuild, 1 row",
    read: ({ core }) =>
      core.findNativeBuild(nativeBuildScope, { storeBuild: true }),
    adapter: reads(0, 0, 1, 1),
    engine: { calls: 1, rows: 1 },
    check: (build) =>
      expect(build).toMatchObject({
        min_bundle_id: createBundleFixture("011").id,
        is_store_build: true,
      }),
  }),
  budget({
    api: "native build store mark of a scope with none: byStoreBuild, no row",
    read: ({ core }) =>
      core.findNativeBuild(
        { ...nativeBuildScope, channel: "no-such-channel" },
        { storeBuild: true },
      ),
    adapter: reads(0, 0, 1, 0),
    engine: { calls: 1, rows: 0 },
    check: (build) => expect(build).toBeNull(),
  }),
  budget({
    api: "native build older than a bundle, the newest is: byScope, limit 1",
    read: ({ core }) =>
      core.findNativeBuild(nativeBuildScope, {
        builtInOlderThan: "ffffffff-ffff-7fff-bfff-ffffffffffff",
      }),
    adapter: reads(0, 0, 1, 1),
    engine: { calls: 1, rows: 1 },
    check: (build) =>
      expect(build).toMatchObject({
        min_bundle_id: createBundleFixture("012").id,
      }),
  }),
  budget({
    api: "native build older than a bundle, past the newest: byScope twice",
    // The newest, then a page of the older builds: only when the newest was
    // built after the bundle.
    read: ({ core }) =>
      core.findNativeBuild(nativeBuildScope, {
        builtInOlderThan: createBundleFixture("012").id,
      }),
    adapter: reads(0, 0, 2, 2),
    engine: { calls: 2, rows: 2 },
    check: (build) =>
      expect(build).toMatchObject({
        min_bundle_id: createBundleFixture("011").id,
      }),
  }),
  budget({
    api: "native build older than a bundle in a sandbox scope: no read",
    // A sandbox build's built-in bundle is no patch base.
    read: ({ core }) =>
      core.findNativeBuild(
        { ...nativeBuildScope, sandbox: nativeBuildSandboxScope },
        { builtInOlderThan: "ffffffff-ffff-7fff-bfff-ffffffffffff" },
      ),
    adapter: reads(0, 0, 0, 0),
    engine: { calls: 0, rows: 0 },
    check: (build) => expect(build).toBeNull(),
  }),
  budget({
    api: "sandbox build on any channel: byScope descending, limit 1",
    read: ({ core }) =>
      core.findNativeBuild({
        ...nativeBuildScope,
        channel: "pr-140",
        sandbox: nativeBuildSandboxScope,
      }),
    adapter: reads(0, 0, 1, 0),
    engine: { calls: 1, rows: 0 },
    check: (build) => expect(build).toBeNull(),
  }),
  budget({
    api: "native build by key: byBuildKey descending, limit 1",
    read: ({ core }) =>
      core.findNativeBuild(nativeBuildScope, { buildKey: nativeBuildKey }),
    adapter: reads(0, 0, 1, 1),
    engine: { calls: 1, rows: 1 },
    check: (build) =>
      expect(build).toMatchObject({
        min_bundle_id: createBundleFixture("011").id,
        build_key: nativeBuildKey,
      }),
  }),
  budget({
    api: "native build of a kind: byScopeKind descending, limit 1",
    read: ({ core }) =>
      core.findNativeBuild(nativeBuildScope, { artifactKind: "ipa" }),
    adapter: reads(0, 0, 1, 1),
    engine: { calls: 1, rows: 1 },
    check: (build) =>
      expect(build).toMatchObject({
        min_bundle_id: createBundleFixture("012").id,
      }),
  }),
  budget({
    api: "native build of a kind with none: byScopeKind, then byScope, limit 1",
    // The scope's newest stands for a row written before byScopeKind.
    read: ({ core }) =>
      core.findNativeBuild(nativeBuildScope, { artifactKind: "app" }),
    adapter: reads(0, 0, 2, 1),
    engine: { calls: 2, rows: 1 },
    check: (build) => expect(build).toBeNull(),
  }),
  budget({
    api: "sandbox build's other install target: byScope descending, limit 1",
    read: ({ core }) => core.findNativeBuildSibling(sandboxIpaRow),
    adapter: reads(0, 0, 1, 1),
    engine: { calls: 1, rows: 1 },
    check: (build) =>
      expect(build).toMatchObject({
        id: createBundleFixture("8005").id,
        artifact_kind: "app",
      }),
  }),
  budget({
    api: "normal build's other install target: no read",
    read: ({ core }) =>
      core.findNativeBuildSibling({
        ...sandboxIpaRow,
        is_sandbox: false,
        scope_key: "normal",
      }),
    adapter: reads(0, 0, 0, 0),
    engine: { calls: 0, rows: 0 },
    check: (build) => expect(build).toBeNull(),
  }),
  budget({
    api: "native build list: all descending, limit rows",
    read: ({ core }) => core.listNativeBuilds({ order: "desc", limit: 2 }),
    adapter: reads(0, 0, 1, 2),
    engine: { calls: 1, rows: 2 },
    check: (builds) =>
      expect(builds.map(({ min_bundle_id }) => min_bundle_id)).toEqual(
        ["012", "011"].map((suffix) => createBundleFixture(suffix).id),
      ),
  }),
  budget({
    api: "native build list of a channel: byChannel descending, limit rows",
    read: ({ core, productionId }) =>
      core.listNativeBuilds({
        channelId: productionId,
        order: "desc",
        limit: 1,
      }),
    adapter: reads(0, 0, 1, 1),
    engine: { calls: 1, rows: 1 },
    check: (builds) =>
      expect(builds).toMatchObject([
        { min_bundle_id: createBundleFixture("012").id },
      ]),
  }),
  budget({
    api: "channel by name: 1 read",
    read: ({ core }) => core.findChannelByName("staging"),
    adapter: reads(0, 0, 1, 1),
    engine: { calls: 1, rows: 1 },
    returned: (channel) => (channel === null ? 0 : 1),
  }),
  budget({
    api: "channels by ID: 1 batch get of their keys",
    read: ({ core, productionId, nightlyId }) =>
      core.getChannels([nightlyId, productionId, nightlyId]),
    adapter: reads(1, 2, 0, 0),
    engine: { calls: 1, rows: 2 },
    returned: (channels) => channels.length,
    check: (channels) =>
      expect(channels.map(({ name }) => name)).toEqual([
        "nightly",
        "production",
      ]),
  }),
  budget({
    api: "channel page by name: limit rows from one query",
    read: ({ core }) => core.listChannels({ limit: 2, after: "beta" }),
    adapter: reads(0, 0, 1, 2),
    engine: { calls: 1, rows: 2 },
    returned: (channels) => channels.length,
    check: (channels) =>
      expect(channels.map(({ name }) => name)).toEqual(["canary", "nightly"]),
  }),
  budget({
    api: "list events of a dense day: limit rows from one query",
    // The history day holds 72 events: the page reads 5 of them, and no hint.
    read: ({ insights }) =>
      insights.listEvents({
        filter: { kind: "all" },
        sinceMs: T0 - DAY,
        beforeReceivedAtMs: T0,
        limit: 5,
      }),
    adapter: reads(0, 0, 1, 5),
    engine: { calls: 1, rows: 5 },
    returned: (events) => events.length,
  }),
  budget({
    api: "list events across a gap: limit rows, one empty day, and one outcome row",
    // Day 2 holds event 26 and day 1 nothing, so one outcome row, hour 4 of
    // day 0, names the day below it: a query for its newest shard row and a
    // batch get of the 7 others. Day 0 then holds the other four.
    read: ({ insights }) =>
      insights.listEvents({
        filter: bundleEvents,
        sinceMs: T0,
        beforeReceivedAtMs: T0 + 3 * DAY,
        limit: 5,
      }),
    adapter: reads(1, 7, 4, 6),
    engine: { calls: 4, rows: 6 },
    // The events, and the outcome row that named day 0.
    returned: (events) => events.length + 1,
  }),
  budget({
    api: "list events over an empty range: its top day and one outcome read, both empty",
    // The 90 days before the history day hold nothing: the top day reads
    // empty, and the per-day event count finds no day below it.
    read: ({ insights }) =>
      insights.listEvents({
        filter: { kind: "all" },
        sinceMs: T0 - 91 * DAY,
        beforeReceivedAtMs: T0 - DAY,
        limit: 5,
      }),
    adapter: reads(0, 0, 2, 0),
    engine: { calls: 2, rows: 0 },
    returned: (events) => events.length,
  }),
  budget({
    api: "latest events by install: 1 point read",
    read: ({ insights }) =>
      insights.findLatestEvents({ installId: "install-1" }),
    adapter: reads(1, 1, 0, 0),
    engine: { calls: 1, rows: 1 },
    returned: (events) => events.length,
  }),
  budget({
    api: "latest events by user: limit rows",
    read: ({ insights }) =>
      insights.findLatestEvents({ userId: "user-even", limit: 3 }),
    adapter: reads(0, 0, 1, 3),
    engine: { calls: 1, rows: 3 },
    returned: (events) => events.length,
  }),
  budget({
    api: "countEvents: buckets in the window × shards, all used",
    // Hours T0 and T0 + 1h: installs 1–5 on 5 of 8 outcome shards, 6–11 on 6.
    read: ({ insights }) =>
      insights.countEvents({
        filter: bundleEvents,
        sinceMs: T0,
        beforeReceivedAtMs: T0 + 2 * HOUR,
      }),
    adapter: reads(0, 0, 1, 11),
    engine: { calls: 1, rows: 2 },
    check: (count) => expect(count).toBe(11),
  }),
  budget({
    api: "countEventSeries: buckets in the window × shards, all used",
    // The hours with an apply to release-b: hours 0–4 of day 0, installs 1–24
    // on 24 outcome shard rows, and hour 0 of day 2, install 1's on 1.
    read: ({ insights }) =>
      insights.countEventSeries({
        filter: bundleEvents,
        timeRange: { start: T0, end: T0 + 3 * DAY },
        intervalMs: DAY,
      }),
    adapter: reads(0, 0, 1, 25),
    engine: { calls: 1, rows: 6 },
    check: (points) =>
      expect(points.map(({ events }) => events)).toEqual([24, 0, 1]),
  }),
  budget({
    api: "countLatestEvents: buckets in the window × shards, all used",
    // Heads from T0, by UTC day: installs 2–24 on 14 gauge shards of day 0,
    // and install 1's on day 2.
    read: ({ insights }) =>
      insights.countLatestEvents({
        platform: "ios",
        channel: "production",
        sinceMs: T0,
      }),
    adapter: reads(0, 0, 1, 15),
    engine: { calls: 1, rows: 2 },
    check: (count) => expect(count).toBe(24),
  }),
  budget({
    api: "countReleaseInstallations: the scope's rows, read once for both counts",
    // The distribution rows of days 0 and 2, as without a release: 14
    // shards and 1, which name release-b, so no built-in row is read.
    read: ({ insights }) =>
      insights.countReleaseInstallations({
        platform: "ios",
        channel: "production",
        sinceMs: T0,
        releaseId: "release-b",
      }),
    adapter: reads(0, 0, 1, 15),
    engine: { calls: 1, rows: 2 },
    check: (counts) =>
      expect(counts).toEqual({ installations: 24, release: 24 }),
  }),
  budget({
    api: "release activity: buckets × shards, all used",
    // One lifetime row on all 8 counter shards: 24 installs applied it,
    // install 1 twice.
    read: ({ insights }) =>
      insights.getReleaseActivity({
        releases: [
          { releaseId: "release-b", platform: "ios", channel: "production" },
        ],
      }),
    adapter: reads(0, 0, 1, 8),
    engine: { calls: 1, rows: 1 },
    check: ({ data }) => expect(data[0]!.metrics.applies).toBe(25),
  }),
  budget({
    api: "app usage: nonzero distribution and usage-sketch rows in the window, all used",
    // Every platform merges the iOS and Android usage sketches: iOS's of days
    // 0 and 2 (14 shards and 1). The iOS latest events of days 0 and 2 (14
    // gauge shards and 1); none on Android. Each platform also reads the
    // built-in bundle gauge, which no installation here runs.
    read: ({ insights }) =>
      insights.getAppUsage({
        channel: "production",
        platform: "all",
        timeRange: { start: T0, end: T0 + 3 * DAY },
        intervalMs: DAY,
      }),
    adapter: reads(0, 0, 6, 30),
    engine: { calls: 6, rows: 4 },
    check: ({ versions }) =>
      expect(versions).toEqual([{ name: "1.0.0", installations: 24 }]),
  }),
  budget({
    api: "update failures of a release over a window: buckets × shards, all used",
    // Day 3's hour 0: no counters, since nothing but failures happened;
    // release-b's failure sketches on the 2 shards of installs 3 and 5; and
    // the channel's 2 breakdown rows, the check's on 1 shard, of which the
    // release keeps the download's.
    read: ({ insights }) =>
      insights.getUpdateFailures({
        platform: "ios",
        channel: "production",
        releaseId: "release-b",
        timeRange: { start: T0 + 3 * DAY, end: T0 + 4 * DAY },
      }),
    adapter: reads(0, 0, 3, 5),
    engine: { calls: 3, rows: 3 },
    check: (failures) => {
      expect(failures).toMatchObject({ failedUpdates: 2 });
      expect(failures.breakdown).toEqual([
        {
          stage: "download",
          reason: "http",
          events: 2,
          details: [expect.anything()],
        },
      ]);
    },
  }),
  budget({
    api: "update failures of a channel over a window: buckets × shards, all used",
    // Day 3's hour 0: no counters or usage rows, the channel's failure and
    // check sketches on 2 shards and 1, and its 2 breakdown rows.
    read: ({ insights }) =>
      insights.getUpdateFailures({
        platform: "ios",
        channel: "production",
        timeRange: { start: T0 + 3 * DAY, end: T0 + 4 * DAY },
      }),
    adapter: reads(0, 0, 5, 6),
    engine: { calls: 5, rows: 4 },
    check: (failures) =>
      expect(failures).toMatchObject({
        failedUpdates: 2,
        checks: { failures: 1 },
      }),
  }),
  budget({
    api: "update failures of a flooded channel: 20 breakdown rows of the flooded hour, every other hour whole",
    // 24 failed checks in hour 0, each on all 8 shards, and a failed download
    // in hour 1. One query of 168 stored rows reads hour 1's row, 20 of hour
    // 0's, and 7 shards of a 21st, whose last shard one get completes; the
    // 21st passes the hour's bound, so the read ends there. Counters and
    // sketches cover both hours: hour 0's check sketch on the 8 shards of its
    // installations, and hour 1's failure sketch on 1.
    read: ({ insights }) =>
      insights.getUpdateFailures({
        platform: FLOOD.platform,
        channel: FLOOD.channel,
        timeRange: { start: FLOOD.start, end: FLOOD.start + 2 * HOUR },
      }),
    adapter: reads(1, 1, 5, 177),
    engine: { calls: 5, rows: 24 },
    check: (failures) =>
      expect(failures).toMatchObject({
        coverage: { kind: "partial" },
        cappedHours: [FLOOD.start],
        failedUpdates: 1,
        failedInstallations: 1,
        // 20 rows of 8 reports each: at least that many.
        checks: { failures: 160, failedInstallations: 8 },
      }),
  }),
  budget({
    api: "update failures of a release since its first: two kept rows × shards, all used",
    // The lifetime counters on all 8 shards, and the failure sketch on 2.
    read: ({ insights }) =>
      insights.getUpdateFailures({
        platform: "ios",
        channel: "production",
        releaseId: "release-b",
      }),
    adapter: reads(0, 0, 2, 10),
    engine: { calls: 2, rows: 2 },
    check: (failures) =>
      expect(failures).toMatchObject({
        failedUpdates: 2,
        failedInstallations: 2,
      }),
  }),
  budget({
    api: "catalog compile: the scope's enabled releases, all used",
    // A deploy reads the channel, the scope's catalog (once, then as the root
    // of each range), its 4 enabled releases, its latest release, and its
    // channel and platform's label counter; with copies, it reads those 5
    // releases whole.
    read: ({ core }) =>
      core.deploy([{ bundle: bundleOf("107"), release: production }]),
    adapter: (copies) => reads(copies ? 6 : 4, copies ? 9 : 4, 3, 6),
    engine: { calls: 7, rows: 10 },
    writes: 1,
  }),
  budget({
    api: "release by label: its unique index, then the release",
    // The label's index names the release; a key-value store's index copy
    // can outlive a row an earlier server changed, so the row is read too.
    read: ({ core }) =>
      core.getReleaseByLabel({
        channel: "production",
        platform: "ios",
        label: 2,
      }),
    adapter: reads(1, 1, 1, 1),
    engine: { calls: 2, rows: 2 },
    check: (release) => expect(release).toMatchObject({ label: 2 }),
  }),
  budget({
    api: "channel insert: 1 write, after the name's read finds nothing",
    read: ({ core }) => core.ensureChannel("read-budgets"),
    adapter: reads(0, 0, 1, 0),
    engine: { calls: 1, rows: 0 },
    writes: 1,
  }),
  budget({
    api: "channel delete: the channel, its native builds under it, its label counters, and 1 write",
    // The channel, then again as the root of its native build range, which
    // is empty, and its two platforms' label counters, which it never had.
    read: ({ core, nightlyId }) => core.deleteChannel(nightlyId),
    adapter: reads(4, 4, 1, 0),
    engine: { calls: 5, rows: 2 },
    writes: 1,
    check: (result) => expect(result).toEqual({ deleted: true }),
  }),
  budget({
    api: "native build submission: the build and 1 write",
    read: ({ core }) =>
      core.recordNativeBuildSubmission(createBundleFixture("8012").id, {
        destination: "testflight",
        version: "1.0.0 (12)",
      }),
    adapter: reads(1, 1, 0, 0),
    engine: { calls: 1, rows: 1 },
    writes: 1,
    check: (build) =>
      expect(build).toMatchObject({
        min_bundle_id: createBundleFixture("012").id,
        submitted_to: "testflight",
        submitted_version: "1.0.0 (12)",
      }),
  }),
  budget({
    api: "native build store mark write: the build, the holder, and 1 write",
    // A store's index copy holds no version, so a transaction reads the holder's
    // row for its guard.
    read: ({ core }) =>
      core.markNativeBuild(createBundleFixture("8012").id, {
        storeBuild: true,
      }),
    adapter: (indexCopies) =>
      indexCopies ? reads(2, 2, 1, 1) : reads(1, 1, 1, 1),
    engine: { calls: 2, rows: 2 },
    writes: 1,
    check: (result) =>
      expect(result).toMatchObject({
        nativeBuild: {
          min_bundle_id: createBundleFixture("012").id,
          is_store_build: true,
        },
        previous: { min_bundle_id: createBundleFixture("011").id },
      }),
  }),
  budget({
    api: "native build delete: the build, its built-in bundle, and 1 write",
    // Two point reads; the built-in bundle's counters say no patch names it,
    // so its delete reads no patches.
    read: ({ core }) => core.deleteNativeBuild(createBundleFixture("8011").id),
    adapter: reads(2, 2, 0, 0),
    engine: { calls: 2, rows: 2 },
    writes: 1,
    check: (result) =>
      expect(result).toMatchObject({
        deleted: true,
        nativeBuild: { min_bundle_id: createBundleFixture("011").id },
      }),
  }),
  budget({
    api: "iOS devices by status: 1 query, the rows used",
    read: ({ core }) => core.listIosDevices({ status: "approved", limit: 50 }),
    adapter: reads(0, 0, 1, 1),
    engine: { calls: 1, rows: 1 },
    returned: (rows) => rows.length,
    check: (rows) =>
      expect(rows.map((row) => row.udid)).toEqual([BUDGET_APPROVED_UDID]),
  }),
  budget({
    api: "iOS device by UDID: 1 unique read",
    read: ({ core }) => core.findIosDevice(BUDGET_PENDING_UDID.toUpperCase()),
    adapter: reads(0, 0, 1, 1),
    engine: { calls: 1, rows: 1 },
    check: (device) => expect(device?.status).toBe("pending"),
  }),
  budget({
    api: "iOS device request: the UDID's read and 1 write",
    read: ({ core }) =>
      core.requestIosDevice({
        udid: "00008030-000000000000000c",
        name: "New iPhone",
        requestedBy: null,
      }),
    adapter: reads(0, 0, 1, 0),
    engine: { calls: 1, rows: 0 },
    writes: 1,
    check: (result) => expect(result.created).toBe(true),
  }),
  budget({
    api: "iOS device approval: the row and 1 write",
    read: ({ core, pendingDevice }) =>
      core.approveIosDevice(pendingDevice.id, { approvedBy: null }),
    adapter: reads(1, 1, 0, 0),
    engine: { calls: 1, rows: 1 },
    writes: 1,
    check: (device) => expect(device?.status).toBe("approved"),
  }),
  budget({
    api: "iOS device outcome: the row and 1 write",
    read: ({ core, approvedDevice }) =>
      core.recordIosDeviceOutcome({
        id: approvedDevice.id,
        seen: {
          status: "approved",
          approvedAtMs: approvedDevice.approved_at_ms,
        },
        issuerId: "issuer-a",
        outcome: "registered",
      }),
    adapter: reads(1, 1, 0, 0),
    engine: { calls: 1, rows: 1 },
    writes: 1,
    check: (device) => expect(device?.status).toBe("registered"),
  }),
  budget({
    api: "iOS devices in a build: the row and 1 write each",
    read: ({ core, approvedDevice }) =>
      core.markIosDevicesInBuild({
        buildId: createBundleFixture("8012").id,
        ids: [approvedDevice.id],
      }),
    adapter: reads(1, 1, 0, 0),
    engine: { calls: 1, rows: 1 },
    writes: 1,
  }),
  budget({
    api: "iOS device delete: the row and 1 write",
    read: ({ core, pendingDevice }) => core.deleteIosDevice(pendingDevice.id),
    adapter: reads(1, 1, 0, 0),
    engine: { calls: 1, rows: 1 },
    writes: 1,
    check: (device) => expect(device?.udid).toBe(BUDGET_PENDING_UDID),
  }),
  budget({
    api: "iOS device account read, no claim yet: its row, then the earliest registration",
    read: ({ core }) => core.findIosDeviceAccount(),
    adapter: reads(1, 1, 1, 1),
    engine: { calls: 2, rows: 1 },
    check: (account) => expect(account).toEqual({ issuerId: "issuer-a" }),
  }),
  budget({
    api: "iOS device account, first claim: its one row's read, the earliest registration, and 1 write",
    // No account yet: the registry's earliest registration (issuer-a's; the
    // requested iPhone has none) says whose it is, before the claim writes.
    read: ({ core }) => core.claimIosDeviceAccount("issuer-a"),
    adapter: reads(1, 1, 1, 1),
    engine: { calls: 2, rows: 1 },
    writes: 1,
    check: (claim) =>
      expect(claim).toEqual({ issuerId: "issuer-a", claimed: true }),
  }),
  budget({
    api: "iOS device account read, claimed: its one row's read",
    read: ({ core }) => core.findIosDeviceAccount(),
    adapter: reads(1, 1, 0, 0),
    engine: { calls: 1, rows: 1 },
    check: (account) => expect(account).toEqual({ issuerId: "issuer-a" }),
  }),
  budget({
    api: "iOS device account, claimed: its one row's read",
    read: ({ core }) => core.claimIosDeviceAccount("issuer-b"),
    adapter: reads(1, 1, 0, 0),
    engine: { calls: 1, rows: 1 },
    check: (claim) =>
      expect(claim).toEqual({ issuerId: "issuer-a", claimed: false }),
  }),
  budget({
    api: "record an insights event: 2 dependent rounds of batch gets and 1 write",
    // The event and install 2's head; then, in one batch get per aggregate,
    // the event's 4 sketch rows (its platform's usage of every app version
    // and of its own by hour, and by day, which keeps its own retention) and
    // the 2 distribution gauge rows its head leaves and enters as it moves
    // on to release-c, the only installation gauge it keeps.
    read: ({ insights }) =>
      insights.recordEvent(
        eventOf(27, {
          install_id: "install-2",
          user_id: "user-even",
          from_release_id: "release-b",
          from_bundle_id: "bundle-b",
          to_release_id: "release-c",
          to_bundle_id: "bundle-c",
          received_at_ms: T0 + 3 * HOUR,
        }),
      ),
    adapter: reads(5, 8, 0, 0),
    engine: { calls: 2, rows: 1 },
    writes: 1,
  }),
];

/**
 * The read-budget suite (PRD S4) on one backend: core and the server's
 * built-in plugins on `createMeasuredDatabase` over the backend's adapter,
 * native pages capped at two rows. Every API in the read-budget list reads
 * exactly its budget at the adapter and at the engine; with `examined`, the
 * database examines no more rows than the adapter read, within the backend's
 * native multipliers. It loads `@hot-updater/server`, an optional peer.
 */
export const setupReadBudgetTestSuite = (
  options: ReadBudgetSuiteOptions,
): void => {
  describe(`${options.name} read budgets`, () => {
    let created: Awaited<ReturnType<ReadBudgetSuiteOptions["createAdapter"]>>;
    let tables: readonly PhysicalTable[];
    let database: MeasuredDatabase;
    let seeded: Seeded;
    let writes = 0;

    beforeAll(async () => {
      // The server's built-in plugins, whose reads have budgets.
      const { insights, apiKeys, remoteConfig } =
        await import("@hot-updater/server/plugins");
      const plugins = [insights(), apiKeys(), remoteConfig()];
      tables = [...toolingTargetOf(plugins).schema.tables, SETTINGS_TABLE];
      created = await options.createAdapter({
        tables,
        nativePageSize: NATIVE_PAGE_SIZE,
      });
      const { adapter } = created;
      database = await createMeasuredDatabase(
        {
          ...adapter,
          write: (ops) => {
            writes += 1;
            return adapter.write(ops);
          },
        },
        plugins,
        { now: () => T0 + 10 * DAY, storage },
      );
      // Seeding also passes the schema fence of a fenced adapter, such as
      // D1's, so no budget pays for it.
      seeded = await seed(database);
    }, 300_000);

    afterAll(async () => {
      await created?.cleanup?.();
    });

    for (const budget of READ_BUDGETS) {
      it(budget.api, async () => {
        const { examined, indexCopies = false } = created;
        writes = 0;
        examined?.reset();
        const measured = await database.measureReads(() => budget.read(seeded));
        const adapter =
          typeof budget.adapter === "function"
            ? budget.adapter(indexCopies)
            : budget.adapter;
        expect({ adapter: measured.adapter, engine: measured.engine }).toEqual({
          adapter,
          engine: budget.engine,
        });
        expect(writes, "writes").toBe(budget.writes ?? 0);
        if (budget.returned) {
          expect(budget.returned(measured.result), "rows returned").toBe(
            measured.engine.rows,
          );
        }
        budget.check?.(measured.result);
        if (examined) {
          const { gets, keys, queries, rows } = measured.adapter;
          expect(await examined.total(), "rows examined").toBeLessThanOrEqual(
            (examined.perRow ?? 1) * (keys + rows) +
              (examined.perRead ?? 0) * (gets + queries),
          );
        }
      });
    }

    /** Install `n`'s first event, all in one hour of day 4: the same rows each. */
    const newInstall = (n: number) =>
      eventOf(400 + n, {
        install_id: `new-install-${n}`,
        user_id: null,
        received_at_ms: T0 + 4 * DAY + n * 1_000,
      });
    /** Events of later days, which no prune below reaches. */
    const store = async (from: number, count: number) => {
      for (let n = from; n < from + count; n += 1) {
        await seeded.insights.recordEvent(newInstall(n));
      }
    };

    it("record an insights event: no statement reads more than its row and the write's guard row, with 60 or 120 events stored", async (context) => {
      const { written } = created;
      if (written === undefined) return context.skip();
      const most = async (n: number) => {
        written.reset();
        await seeded.insights.recordEvent(newInstall(n));
        return Math.max(...(await written.rows()));
      };
      await store(1, 60);
      expect(await most(61)).toBeLessThanOrEqual(2);
      await store(62, 60);
      expect(await most(122)).toBeLessThanOrEqual(2);
    });

    it("prune: deletes 5 expired events reading no more rows with 60 more events on the same expired day", async (context) => {
      const { adapter, written } = created;
      if (written === undefined) return context.skip();
      const events = tables.find(({ name }) => name === "bundle_events")!;
      // The 72 history events of the day before T0 are the expired ones.
      const prune = async () => {
        written.reset();
        expect(await adapter.prune!(events, T0 - DAY, 5)).toBe(5);
        return (await written.rows()).reduce((sum, rows) => sum + rows, 0);
      };
      const before = await prune();
      // Add 60 more expired events on the SAME day (T0 - DAY) so any scan of
      // the full expired day grows proportionally and fails this budget.
      for (let n = 200; n < 260; n += 1) {
        await seeded.insights.recordEvent(
          eventOf(400 + n, {
            install_id: `expired-install-${n}`,
            user_id: null,
            received_at_ms: T0 - DAY + 12 * 3_600_000 + n * 1_000,
          }),
        );
      }
      expect(await prune()).toBeLessThanOrEqual(before);
    });
  });
};
