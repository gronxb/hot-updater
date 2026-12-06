import {
  isReleaseEligibleForCohort,
  MAX_COMPILED_CATALOG_BYTES,
  type Release,
  type ReleaseStrategy,
} from "@hot-updater/protocol";
import { describe, expect, it } from "vitest";

import {
  compileReleaseCatalog,
  projectCompiledCatalog,
  projectCompiledRollbackCatalog,
  readCompiledCatalogPayload,
  referenceCompatibleReleases,
} from "./releaseCatalogCompiler";

const releaseId = (sequence: number): string =>
  `00000000-0000-7000-8000-${String(sequence).padStart(12, "0")}`;

const bundleId = (sequence: number): string =>
  `00000000-0000-7001-8000-${String(sequence).padStart(12, "0")}`;

const release = (
  sequence: number,
  overrides: Partial<Release> = {},
): Release => ({
  bundleId: bundleId(sequence),
  channelId: "channel-production",
  createdAtMs: sequence,
  enabled: true,
  fingerprintHash: null,
  id: releaseId(sequence),
  kind: "BUNDLE",
  message: null,
  operation: "DEPLOY",
  platform: "ios",
  revision: 1,
  rolloutCohortCount: 1000,
  shouldForceUpdate: false,
  sourceReleaseId: null,
  strategy: "APP_VERSION",
  targetAppVersion: "*",
  targetCohorts: [],
  updatedAtMs: sequence,
  ...overrides,
});

function fingerprintRelease(
  sequence: number,
  overrides: Partial<Release> = {},
): Release {
  return release(sequence, {
    fingerprintHash: "fingerprint-a",
    strategy: "FINGERPRINT",
    targetAppVersion: null,
    ...overrides,
  });
}

function compatibleIds(
  releases: readonly Release[],
  appVersion: string,
): readonly string[] {
  return [...referenceCompatibleReleases(releases, appVersion)]
    .sort((left, right) => right.id.localeCompare(left.id))
    .map(({ id }) => id);
}

describe("compileReleaseCatalog", () => {
  it.each([
    "00000000-0000-4000-8000-000000000001",
    "00000000-0000-7000-8000-00000000000A",
    "not-a-uuid",
  ])("rejects non-canonical UUIDv7 Release id %s", async (id) => {
    await expect(
      compileReleaseCatalog({
        releases: [release(1, { id })],
        strategy: "APP_VERSION",
      }),
    ).rejects.toMatchObject({ code: "INVALID_RELEASE" });
  });

  it("compiles app-version ranges into exact projection segments", async () => {
    const releases = [
      release(3, { targetAppVersion: "^2.0.0" }),
      release(2, { targetAppVersion: "^1.2.0 || >=3.0.0" }),
      release(1),
    ];
    const compilation = await compileReleaseCatalog({
      releases,
      strategy: "APP_VERSION",
    });

    for (const appVersion of ["v1.4", "2.5.0+build.7", "3.1.0", "0.2.0"]) {
      expect(
        projectCompiledCatalog(compilation.payload, appVersion).map(
          ({ releaseId }) => releaseId,
        ),
      ).toEqual(compatibleIds(releases, appVersion));
    }
  });

  it("serves no version in the gap between a range's parts", async () => {
    for (const targetAppVersion of ["1.2.x || 1.5.x", "1.0.0 || 2.0.0"]) {
      const releases = [release(1, { targetAppVersion })];
      const compilation = await compileReleaseCatalog({
        releases,
        strategy: "APP_VERSION",
      });

      for (const appVersion of [
        "1.0.0",
        "1.2.3",
        "1.4.0",
        "1.5.1",
        "1.9.0",
        "2.0.0",
      ]) {
        const expected = compatibleIds(releases, appVersion);
        for (const project of [
          projectCompiledCatalog,
          projectCompiledRollbackCatalog,
        ]) {
          expect(
            project(compilation.payload, appVersion).map(
              ({ releaseId }) => releaseId,
            ),
          ).toEqual(expected);
        }
      }
    }
  });

  it("is byte-deterministic across provider iteration and target order", async () => {
    const first = release(1, { targetCohorts: ["qa", "design"] });
    const second = release(2);
    const forward = await compileReleaseCatalog({
      releases: [first, second],
      strategy: "APP_VERSION",
    });
    const reverse = await compileReleaseCatalog({
      releases: [
        second,
        { ...first, targetCohorts: ["design", "qa", "design"] },
      ],
      strategy: "APP_VERSION",
    });

    expect(reverse.canonicalPayload).toBe(forward.canonicalPayload);
    expect(reverse.catalogHash).toBe(forward.catalogHash);
  });

  it("keeps a bounded update frontier and the full Bundle rollback spine", async () => {
    const repeatedBundle = bundleId(99);
    const releases = [
      fingerprintRelease(30, { bundleId: repeatedBundle }),
      fingerprintRelease(29, { bundleId: repeatedBundle }),
      ...Array.from({ length: 20 }, (_, index) =>
        fingerprintRelease(28 - index),
      ),
    ];
    const compilation = await compileReleaseCatalog({
      releases,
      strategy: "FINGERPRINT",
    });
    const descriptors = projectCompiledCatalog(compilation.payload);

    expect(descriptors).toHaveLength(11);
    expect(projectCompiledRollbackCatalog(compilation.payload)).toHaveLength(
      22,
    );
    expect(compilation.payload.releaseDescriptors).toHaveLength(22);
    expect(
      descriptors.filter(({ bundleId: id }) => id === repeatedBundle),
    ).toHaveLength(1);
    expect(descriptors.every(({ kind }) => kind === "BUNDLE")).toBe(true);
  });

  it("carries a release's native target, and none for a release without one", async () => {
    const compilation = await compileReleaseCatalog({
      releases: [
        fingerprintRelease(1, { nativeCompatibilityKey: "sha256:framework-a" }),
        fingerprintRelease(2, { nativeCompatibilityKey: null }),
        fingerprintRelease(3),
      ],
      strategy: "FINGERPRINT",
    });
    expect(compilation.payload.releaseDescriptors).toEqual([
      expect.not.objectContaining({
        nativeCompatibilityKey: expect.anything(),
      }),
      expect.not.objectContaining({
        nativeCompatibilityKey: expect.anything(),
      }),
      expect.objectContaining({
        releaseId: releaseId(1),
        nativeCompatibilityKey: "sha256:framework-a",
      }),
    ]);
  });

  it.each(["", "framework a", "x".repeat(129)])(
    "rejects a release whose native target is %j",
    async (nativeCompatibilityKey) => {
      await expect(
        compileReleaseCatalog({
          releases: [fingerprintRelease(1, { nativeCompatibilityKey })],
          strategy: "FINGERPRINT",
        }),
      ).rejects.toMatchObject({ code: "INVALID_RELEASE" });
    },
  );

  it.each<ReleaseStrategy>(["FINGERPRINT", "APP_VERSION"])(
    "keeps each native target's newest bundles in a %s update frontier",
    async (strategy) => {
      const of = strategy === "FINGERPRINT" ? fingerprintRelease : release;
      // Twelve newer releases a device without the native target skips.
      const releases = [
        ...Array.from({ length: 12 }, (_, index) =>
          of(30 - index, { nativeCompatibilityKey: "framework-b" }),
        ),
        ...Array.from({ length: 12 }, (_, index) => of(18 - index)),
      ];
      const compilation = await compileReleaseCatalog({ releases, strategy });
      const frontier = projectCompiledCatalog(compilation.payload, "1.0.0");
      const ids = (filter: (release: Release) => boolean) =>
        releases.filter(filter).map(({ id }) => id);

      expect(frontier.map(({ releaseId: id }) => id)).toEqual([
        ...ids(
          (release) => release.nativeCompatibilityKey === "framework-b",
        ).slice(0, 11),
        ...ids((release) => release.nativeCompatibilityKey === undefined).slice(
          0,
          11,
        ),
      ]);
    },
  );

  it("keeps a rollout-ineligible app-version Release for rollback only", async () => {
    const rollbackOnly = release(1, { rolloutCohortCount: 0 });
    const compilation = await compileReleaseCatalog({
      releases: [rollbackOnly],
      strategy: "APP_VERSION",
    });

    expect(projectCompiledCatalog(compilation.payload, "1.0.0")).toEqual([]);
    expect(
      projectCompiledRollbackCatalog(compilation.payload, "1.0.0").map(
        ({ releaseId }) => releaseId,
      ),
    ).toEqual([rollbackOnly.id]);
  });

  it("matches selector reachability across numeric and custom cohorts", async () => {
    const releases = Array.from({ length: 30 }, (_, index) =>
      fingerprintRelease(index + 1, {
        bundleId: bundleId((index % 17) + 1),
        rolloutCohortCount: (index * 73) % 1001,
        targetCohorts: index % 5 === 0 ? ["qa", String((index % 10) + 1)] : [],
      }),
    );
    const ordered = [...releases].sort((left, right) =>
      right.id.localeCompare(left.id),
    );
    const cohorts: Array<string | undefined> = [
      undefined,
      ...Array.from({ length: 1000 }, (_, index) => String(index + 1)),
      "qa",
      "release-catalog-non-targeted-cohort",
    ];
    const expected = new Set<string>();
    for (const cohort of cohorts) {
      const bundleIds = new Set<string>();
      for (const candidate of ordered) {
        if (
          candidate.bundleId === null ||
          !isReleaseEligibleForCohort(
            {
              releaseId: candidate.id,
              rolloutCohortCount: candidate.rolloutCohortCount,
              targetCohorts: candidate.targetCohorts,
            },
            cohort,
          ) ||
          bundleIds.has(candidate.bundleId)
        ) {
          continue;
        }
        bundleIds.add(candidate.bundleId);
        expected.add(candidate.id);
        if (bundleIds.size >= 11) break;
      }
    }

    const compilation = await compileReleaseCatalog({
      releases,
      strategy: "FINGERPRINT",
    });
    expect(
      new Set(
        projectCompiledCatalog(compilation.payload).map(
          ({ releaseId }) => releaseId,
        ),
      ),
    ).toEqual(expected);
  });

  it("rejects a history whose exact rollback spine exceeds the catalog limit", async () => {
    const releases = Array.from({ length: 100_000 }, (_, index) =>
      release(index + 1),
    );
    await expect(
      compileReleaseCatalog({ releases, strategy: "APP_VERSION" }),
    ).rejects.toMatchObject({ code: "CATALOG_OVERSIZE" });
  }, 20_000);

  it("carries each labeled release's label, and none for a release without one", async () => {
    const compilation = await compileReleaseCatalog({
      releases: [
        fingerprintRelease(1, { label: 7 }),
        fingerprintRelease(2, { label: null }),
        fingerprintRelease(3),
      ],
      strategy: "FINGERPRINT",
    });

    expect(compilation.payload.releaseDescriptors).toEqual([
      expect.not.objectContaining({ label: expect.anything() }),
      expect.not.objectContaining({ label: expect.anything() }),
      expect.objectContaining({ releaseId: releaseId(1), label: 7 }),
    ]);
    const unlabeled = await compileReleaseCatalog({
      releases: [1, 2, 3].map((sequence) => fingerprintRelease(sequence)),
      strategy: "FINGERPRINT",
    });
    expect(unlabeled.catalogHash).not.toBe(compilation.catalogHash);
  });

  it("leaves labels out of a catalog they would push over its limit", async () => {
    const compile = (count: number, labels: boolean) =>
      compileReleaseCatalog({
        releases: Array.from({ length: count }, (_, index) =>
          fingerprintRelease(
            index + 1,
            labels ? { label: 1_000_000 + index } : {},
          ),
        ),
        strategy: "FINGERPRINT",
      });
    const fits = (count: number) =>
      compile(count, false).then(
        () => true,
        () => false,
      );
    // The most releases whose catalog fits without labels.
    let low = 1;
    let high = 4_000;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (await fits(middle)) low = middle;
      else high = middle - 1;
    }
    const unlabeled = await compile(low, false);
    expect(unlabeled.byteSize).toBeGreaterThan(
      MAX_COMPILED_CATALOG_BYTES - 1_000,
    );

    const labeled = await compile(low, true);

    expect(labeled.catalogHash).toBe(unlabeled.catalogHash);
    expect(
      labeled.payload.releaseDescriptors.some(
        (descriptor) => descriptor.label !== undefined,
      ),
    ).toBe(false);
    await expect(compile(low + 1, true)).rejects.toMatchObject({
      code: "CATALOG_OVERSIZE",
    });
  }, 60_000);

  it("retains every supported fingerprint Release for exact rollback", async () => {
    const releases = Array.from({ length: 100 }, (_, index) =>
      fingerprintRelease(index + 1),
    );
    const compilation = await compileReleaseCatalog({
      releases,
      strategy: "FINGERPRINT",
    });

    expect(compilation.diagnostics).toMatchObject({
      descriptorCount: 100,
      releaseCount: 100,
      segmentCount: 1,
    });
    expect(compilation.byteSize).toBeLessThan(MAX_COMPILED_CATALOG_BYTES);
    expect(projectCompiledCatalog(compilation.payload)).toHaveLength(11);
    expect(projectCompiledRollbackCatalog(compilation.payload)).toHaveLength(
      100,
    );
  });

  it("rejects an adversarial rollout frontier instead of truncating candidates", async () => {
    const releases = Array.from({ length: 20_000 }, (_, index) =>
      fingerprintRelease(index + 1, { rolloutCohortCount: 1 }),
    );

    await expect(
      compileReleaseCatalog({ releases, strategy: "FINGERPRINT" }),
    ).rejects.toMatchObject({
      code: "CATALOG_OVERSIZE",
    });
  }, 20_000);

  it("rejects mixed strategies before producing catalog bytes", async () => {
    const strategy: ReleaseStrategy = "APP_VERSION";
    await expect(
      compileReleaseCatalog({
        releases: [fingerprintRelease(1)],
        strategy,
      }),
    ).rejects.toMatchObject({
      code: "INVALID_RELEASE",
    });
  });

  it("rejects an enabled Release without a Bundle", async () => {
    await expect(
      compileReleaseCatalog({
        releases: [release(1, { bundleId: null })],
        strategy: "APP_VERSION",
      }),
    ).rejects.toMatchObject({
      code: "INVALID_RELEASE",
      message: `Release ${releaseId(1)} has no Bundle`,
    });
  });
});

describe("readCompiledCatalogPayload", () => {
  const compiled = () =>
    Promise.all([
      compileReleaseCatalog({
        releases: [
          release(1, { targetAppVersion: ">=1.0.0 <2.0.0", label: 1 }),
          release(2, {
            targetAppVersion: "1.2.x",
            targetCohorts: ["beta"],
            message: "fixes",
            label: 2,
          }),
          release(3, { targetAppVersion: "3.0.0", rolloutCohortCount: 10 }),
        ],
        strategy: "APP_VERSION",
      }),
      compileReleaseCatalog({
        releases: [
          fingerprintRelease(1, { label: 4, shouldForceUpdate: true }),
          fingerprintRelease(2, {
            message: "m",
            nativeCompatibilityKey: "framework-a",
          }),
        ],
        strategy: "FINGERPRINT",
      }),
    ]);

  it("reads every catalog this release compiles as its own, unchanged", async () => {
    for (const compilation of await compiled()) {
      expect(readCompiledCatalogPayload(compilation.canonicalPayload)).toEqual({
        canonicalPayload: compilation.canonicalPayload,
        fromLaterRelease: false,
      });
    }
  });

  it("leaves out a key a later release added at any depth, and names the catalog a later release's", async () => {
    const [appVersion] = await compiled();
    const payload = JSON.parse(appVersion!.canonicalPayload) as {
      releaseDescriptors: Record<string, unknown>[];
      segments: { lower: Record<string, unknown> | null }[];
    };
    payload.releaseDescriptors[0]!.channelNote = "later";
    payload.segments.find(({ lower }) => lower !== null)!.lower!.note = 1;
    const later = { ...payload, publishedAtMs: 1 };

    expect(readCompiledCatalogPayload(JSON.stringify(later))).toEqual({
      canonicalPayload: appVersion!.canonicalPayload,
      fromLaterRelease: true,
    });
  });

  it("names a key a later release adds where this one writes it elsewhere", async () => {
    const [appVersion, fingerprint] = await compiled();
    type Payload = {
      releaseDescriptors: Record<string, unknown>[];
      segments: Record<string, unknown>[];
      [key: string]: unknown;
    };
    const withKey = (
      compilation: typeof appVersion,
      add: (payload: Payload) => void,
    ) => {
      const payload = JSON.parse(compilation!.canonicalPayload) as Payload;
      add(payload);
      return readCompiledCatalogPayload(JSON.stringify(payload));
    };

    for (const read of [
      withKey(fingerprint, (payload) => {
        payload.releaseDescriptors[0]!.version = "1.0.0";
      }),
      withKey(fingerprint, (payload) => {
        payload.lower = null;
      }),
      withKey(appVersion, (payload) => {
        payload.segments[0]!.label = 1;
      }),
    ]) {
      expect(read.fromLaterRelease).toBe(true);
    }
  });

  it.each(["{", "null", "[]", '"catalog"'])(
    "reads a payload that isn't a catalog, %s, as this release's",
    (payload) => {
      expect(readCompiledCatalogPayload(payload)).toEqual({
        canonicalPayload: payload,
        fromLaterRelease: false,
      });
    },
  );

  it("names a catalog of a later schema version a later release's", async () => {
    const [, fingerprint] = await compiled();
    const payload = JSON.parse(fingerprint!.canonicalPayload) as object;

    expect(
      readCompiledCatalogPayload(
        JSON.stringify({ ...payload, schemaVersion: 2 }),
      ).fromLaterRelease,
    ).toBe(true);
  });
});
