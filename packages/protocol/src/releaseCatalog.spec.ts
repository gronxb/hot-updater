import { describe, expect, it } from "vitest";

import {
  assessCatalogAcceptance,
  authorizeReleaseTransition,
  createReleaseSelectionContextHash,
  isNativeCompatibilityKey,
  isNativeCompatibilityKeyRunnable,
  selectDesiredRelease,
  type PersistedSelectionReceipt,
  type ReleaseCatalog,
  type ReleaseCatalogDescriptor,
} from "./releaseCatalog";
import { getRolledOutNumericCohorts } from "./rollout";

const releaseId = (sequence: number): string =>
  `00000000-0000-7000-8000-${String(sequence).padStart(12, "0")}`;

const bundleId = (sequence: number): string =>
  `00000000-0000-7001-8000-${String(sequence).padStart(12, "0")}`;

const descriptor = (
  sequence: number,
  overrides: Partial<ReleaseCatalogDescriptor> = {},
): ReleaseCatalogDescriptor => ({
  bundleId: bundleId(sequence),
  kind: "BUNDLE",
  message: null,
  releaseId: releaseId(sequence),
  rolloutCohortCount: 1000,
  shouldForceUpdate: false,
  targetCohorts: [],
  ...overrides,
});

const catalog = (
  releases: readonly ReleaseCatalogDescriptor[],
  overrides: Partial<ReleaseCatalog> = {},
): ReleaseCatalog => ({
  catalogId: "project-a",
  catalogHash: "hash-10",
  fallbackPolicy: "BUILTIN_IF_ACTIVE_INELIGIBLE",
  generation: 10,
  releases,
  rollbackReleases: releases,
  schemaVersion: 1,
  scopeKey: "v1:app-version:ios:production",
  ...overrides,
});

describe("selectDesiredRelease", () => {
  it("uses Release identity for rollout while keeping Bundle identity for bytes", () => {
    const newestReleaseId = releaseId(3);
    const includedCohort = String(
      getRolledOutNumericCohorts(newestReleaseId, 100)[0],
    );

    const desired = selectDesiredRelease(
      catalog([
        descriptor(3, {
          bundleId: bundleId(1),
          rolloutCohortCount: 100,
        }),
        descriptor(2),
      ]),
      {
        builtInBundleId: bundleId(0),
        cohort: includedCohort,
        crashedBundleIds: [],
        currentBundleId: bundleId(0),
        minBundleId: bundleId(1),
      },
    );

    expect(desired).toEqual({
      bundleId: bundleId(1),
      kind: "BUNDLE",
      release: expect.objectContaining({ releaseId: newestReleaseId }),
      releaseId: newestReleaseId,
      shouldForceUpdate: false,
      status: "UPDATE",
    });
  });

  it("selects a named target locally and falls through for another cohort", () => {
    const releases = [
      descriptor(3, { rolloutCohortCount: 0, targetCohorts: ["qa"] }),
      descriptor(2),
    ];

    expect(
      selectDesiredRelease(catalog(releases), {
        builtInBundleId: bundleId(0),
        cohort: "qa",
        crashedBundleIds: [],
        currentBundleId: bundleId(0),
        minBundleId: bundleId(1),
      })?.releaseId,
    ).toBe(releaseId(3));
    expect(
      selectDesiredRelease(catalog(releases), {
        builtInBundleId: bundleId(0),
        cohort: "design",
        crashedBundleIds: [],
        currentBundleId: bundleId(0),
        minBundleId: bundleId(1),
      })?.releaseId,
    ).toBe(releaseId(2));
  });

  it("skips every Release that points at a crashed Bundle", () => {
    const crashedBundleId = bundleId(9);
    const desired = selectDesiredRelease(
      catalog([
        descriptor(4, { bundleId: crashedBundleId }),
        descriptor(3, { bundleId: crashedBundleId }),
        descriptor(2),
      ]),
      {
        builtInBundleId: bundleId(0),
        cohort: "1",
        crashedBundleIds: [crashedBundleId],
        currentBundleId: bundleId(0),
        minBundleId: bundleId(1),
      },
    );

    expect(desired?.releaseId).toBe(releaseId(2));
    expect(desired?.bundleId).toBe(bundleId(2));
  });

  it("synthesizes BUILTIN only from an explicit complete-catalog fallback", () => {
    const desired = selectDesiredRelease(catalog([descriptor(1)]), {
      builtInBundleId: bundleId(0),
      cohort: "1",
      crashedBundleIds: [],
      currentBundleId: bundleId(0),
      minBundleId: bundleId(2),
    });

    expect(desired).toEqual({
      bundleId: bundleId(0),
      kind: "BUILTIN",
      release: null,
      releaseId: null,
      shouldForceUpdate: true,
      status: "ROLLBACK",
    });
  });

  it("rolls an ineligible active Release back past a predecessor the device is not eligible for", () => {
    const desired = selectDesiredRelease(
      catalog([descriptor(4, { rolloutCohortCount: 0 })], {
        rollbackReleases: [
          descriptor(4, { rolloutCohortCount: 0 }),
          descriptor(3, { rolloutCohortCount: 0 }),
        ],
      }),
      {
        activeReleaseId: releaseId(4),
        builtInBundleId: bundleId(0),
        cohort: "not-targeted",
        crashedBundleIds: [],
        currentBundleId: bundleId(4),
        minBundleId: bundleId(1),
      },
    );

    expect(desired).toMatchObject({
      kind: "BUILTIN",
      shouldForceUpdate: true,
      status: "ROLLBACK",
    });
  });

  it("does not roll an active Release at the native minimum floor to BUILTIN", () => {
    const desired = selectDesiredRelease(
      catalog([], { rollbackReleases: [descriptor(3)] }),
      {
        activeReleaseId: releaseId(4),
        builtInBundleId: bundleId(0),
        cohort: "1",
        crashedBundleIds: [],
        currentBundleId: bundleId(4),
        minBundleId: bundleId(4),
      },
    );

    expect(desired).toBeNull();
  });

  it("prefers a newer eligible Release before considering rollback", () => {
    const desired = selectDesiredRelease(
      catalog([descriptor(5), descriptor(4)], {
        rollbackReleases: [descriptor(5), descriptor(4), descriptor(3)],
      }),
      {
        activeReleaseId: releaseId(4),
        builtInBundleId: bundleId(0),
        cohort: "1",
        crashedBundleIds: [],
        currentBundleId: bundleId(4),
        minBundleId: bundleId(1),
      },
    );

    expect(desired).toMatchObject({
      releaseId: releaseId(5),
      status: "UPDATE",
    });
  });

  it("never installs a Bundle below the native minimum floor", () => {
    const desired = selectDesiredRelease(
      catalog([descriptor(5, { bundleId: bundleId(2) })], {
        rollbackReleases: [descriptor(5, { bundleId: bundleId(2) })],
      }),
      {
        activeReleaseId: releaseId(4),
        builtInBundleId: bundleId(3),
        cohort: "1",
        crashedBundleIds: [],
        currentBundleId: bundleId(4),
        minBundleId: bundleId(3),
      },
    );

    expect(desired).toMatchObject({ kind: "BUILTIN", status: "ROLLBACK" });
  });

  it("rolls back past an older Release the device's cohort is not eligible for", () => {
    const desired = selectDesiredRelease(
      catalog([], {
        rollbackReleases: [
          descriptor(4, { rolloutCohortCount: 0, targetCohorts: ["qa"] }),
          descriptor(3),
        ],
      }),
      {
        activeReleaseId: releaseId(5),
        builtInBundleId: bundleId(0),
        cohort: "1",
        crashedBundleIds: [],
        currentBundleId: bundleId(5),
        minBundleId: bundleId(1),
      },
    );

    expect(desired).toMatchObject({
      releaseId: releaseId(3),
      status: "ROLLBACK",
    });
  });

  it("rolls back to an older Release that targets the device's cohort", () => {
    const desired = selectDesiredRelease(
      catalog([], {
        rollbackReleases: [
          descriptor(4, { rolloutCohortCount: 0, targetCohorts: ["qa"] }),
          descriptor(3),
        ],
      }),
      {
        activeReleaseId: releaseId(5),
        builtInBundleId: bundleId(0),
        cohort: "qa",
        crashedBundleIds: [],
        currentBundleId: bundleId(5),
        minBundleId: bundleId(1),
      },
    );

    expect(desired).toMatchObject({
      releaseId: releaseId(4),
      status: "ROLLBACK",
    });
  });

  it("falls back to the built-in bundle when no older Release is eligible", () => {
    const desired = selectDesiredRelease(
      catalog([], {
        rollbackReleases: [
          descriptor(4, { rolloutCohortCount: 0, targetCohorts: ["qa"] }),
        ],
      }),
      {
        activeReleaseId: releaseId(5),
        builtInBundleId: bundleId(0),
        cohort: "1",
        crashedBundleIds: [],
        currentBundleId: bundleId(5),
        minBundleId: bundleId(1),
      },
    );

    expect(desired).toMatchObject({ kind: "BUILTIN", status: "ROLLBACK" });
  });

  it("keeps an eligible Release of currentBundleId when a newer ineligible Release shares it", () => {
    const releases = [
      descriptor(3, {
        bundleId: bundleId(2),
        rolloutCohortCount: 0,
        targetCohorts: ["qa"],
      }),
      descriptor(2, { bundleId: bundleId(2) }),
      descriptor(1, { bundleId: bundleId(1) }),
    ];
    const desired = selectDesiredRelease(catalog(releases), {
      activeReleaseId: null,
      builtInBundleId: bundleId(0),
      cohort: "1",
      crashedBundleIds: [],
      currentBundleId: bundleId(2),
      minBundleId: bundleId(0),
    });

    expect(desired).toMatchObject({
      bundleId: bundleId(2),
      releaseId: releaseId(2),
      shouldForceUpdate: false,
      status: "UPDATE",
    });
  });

  it("clears a disabled staged Release while still running the built-in bundle", () => {
    const desired = selectDesiredRelease(
      catalog([], { rollbackReleases: [] }),
      {
        activeReleaseId: releaseId(2),
        builtInBundleId: bundleId(1),
        cohort: "1",
        crashedBundleIds: [],
        currentBundleId: bundleId(1),
        minBundleId: bundleId(1),
        runningReleaseId: null,
      },
    );

    expect(desired).toMatchObject({
      bundleId: bundleId(1),
      kind: "BUILTIN",
      releaseId: null,
      shouldForceUpdate: true,
      status: "ROLLBACK",
    });
  });

  it("advances a bare bundle directly to a newer promoted Release reusing an older bundle", () => {
    const releases = [
      descriptor(4, { bundleId: bundleId(11), shouldForceUpdate: true }),
      descriptor(3, { bundleId: bundleId(13) }),
      descriptor(2, { bundleId: bundleId(12) }),
      descriptor(1, { bundleId: bundleId(11) }),
    ];
    const desired = selectDesiredRelease(catalog(releases), {
      activeReleaseId: null,
      builtInBundleId: bundleId(0),
      cohort: "1",
      crashedBundleIds: [],
      currentBundleId: bundleId(12),
      minBundleId: bundleId(0),
    });

    expect(desired).toMatchObject({
      bundleId: bundleId(11),
      releaseId: releaseId(4),
      shouldForceUpdate: true,
      status: "UPDATE",
    });
  });

  it("rolls back a disabled bare bundle directly to the newest promoted Release without hopping", () => {
    const releases = [
      descriptor(4, { bundleId: bundleId(11) }),
      descriptor(3, { bundleId: bundleId(13) }),
    ];
    const desired = selectDesiredRelease(catalog(releases), {
      activeReleaseId: null,
      builtInBundleId: bundleId(0),
      cohort: "1",
      crashedBundleIds: [],
      currentBundleId: bundleId(12),
      minBundleId: bundleId(0),
    });

    expect(desired).toMatchObject({
      bundleId: bundleId(11),
      releaseId: releaseId(4),
      shouldForceUpdate: true,
      status: "ROLLBACK",
    });
  });
});

describe("selectDesiredRelease idempotency", () => {
  const createRandom = (seed: number) => {
    let state = seed >>> 0;
    return () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 0x1_0000_0000;
    };
  };

  it("reaches a 1-hop fixed point across randomized compiled catalogs", () => {
    const random = createRandom(2119);
    const pick = <T>(values: readonly T[]): T =>
      values[Math.floor(random() * values.length)]!;
    const cohorts = [null, "1", "42", "133", "500", "dogfood", "qa", "beta"];
    const nativeKeys = [undefined, "framework-a", "framework-b"] as const;

    for (let index = 0; index < 1000; index += 1) {
      const count = 1 + Math.floor(random() * 7);
      const allReleases = Array.from({ length: count }, (_, position) => {
        const sequence = position + 1;
        // Reuse bundleIds occasionally to exercise re-releases and promotions.
        const bundleSequence =
          random() < 0.25 && position > 0
            ? 1 + Math.floor(random() * position)
            : sequence;
        const nativeCompatibilityKey = pick(nativeKeys);
        return descriptor(sequence, {
          bundleId: bundleId(bundleSequence + 10),
          rolloutCohortCount: pick([0, 0, 10, 250, 500, 1000, 1000]),
          shouldForceUpdate: random() < 0.3,
          targetCohorts: pick([[], ["dogfood"], ["qa"], ["qa", "beta"]]),
          ...(nativeCompatibilityKey !== undefined
            ? { nativeCompatibilityKey }
            : {}),
        });
      }).reverse();

      const compiled = catalog(
        allReleases.filter(() => random() < 0.8),
        { rollbackReleases: allReleases },
      );
      const minSequence = pick([0, 10, 12]);
      const builtIn = bundleId(minSequence);
      const activeMode = pick([
        "builtin",
        "existing",
        "disabled",
        "bare",
        "bare-disabled",
        "staged",
      ]);
      const cohort = pick(cohorts);
      const crashedBundleIds = allReleases
        .filter(() => random() < 0.15)
        .map((release) => release.bundleId!)
        .slice(0, 2);
      const deviceNativeKey = pick([null, "framework-a", "framework-b"]);

      let input: Parameters<typeof selectDesiredRelease>[1];
      if (activeMode === "builtin") {
        input = {
          activeReleaseId: null,
          builtInBundleId: builtIn,
          cohort,
          crashedBundleIds,
          currentBundleId: builtIn,
          minBundleId: builtIn,
          nativeCompatibilityKey: deviceNativeKey,
        };
      } else if (activeMode === "existing") {
        const current = pick(allReleases);
        input = {
          activeReleaseId: current.releaseId,
          builtInBundleId: builtIn,
          cohort,
          crashedBundleIds,
          currentBundleId: current.bundleId!,
          minBundleId: builtIn,
          nativeCompatibilityKey: deviceNativeKey,
        };
      } else if (activeMode === "disabled") {
        const disabledSeq = count + 2;
        input = {
          activeReleaseId: releaseId(disabledSeq),
          builtInBundleId: builtIn,
          cohort,
          crashedBundleIds,
          currentBundleId: bundleId(disabledSeq + 10),
          minBundleId: builtIn,
          nativeCompatibilityKey: deviceNativeKey,
        };
      } else if (activeMode === "bare") {
        const current = pick(allReleases);
        input = {
          activeReleaseId: null,
          builtInBundleId: builtIn,
          cohort,
          crashedBundleIds,
          currentBundleId: current.bundleId!,
          minBundleId: builtIn,
          nativeCompatibilityKey: deviceNativeKey,
        };
      } else if (activeMode === "bare-disabled") {
        const disabledBundleSeq = pick([10 + count + 2, 12, 13]);
        input = {
          activeReleaseId: null,
          builtInBundleId: builtIn,
          cohort,
          crashedBundleIds,
          currentBundleId: bundleId(disabledBundleSeq),
          minBundleId: builtIn,
          nativeCompatibilityKey: deviceNativeKey,
        };
      } else {
        // Staged release while still running built-in (including disabled ones).
        const stagedSeq =
          random() < 0.5 ? count + 2 : pick(allReleases).releaseId;
        input = {
          activeReleaseId:
            typeof stagedSeq === "number" ? releaseId(stagedSeq) : stagedSeq,
          builtInBundleId: builtIn,
          cohort,
          crashedBundleIds,
          currentBundleId: builtIn,
          minBundleId: builtIn,
          nativeCompatibilityKey: deviceNativeKey,
          runningReleaseId: null,
        };
      }

      const first = selectDesiredRelease(compiled, input);
      if (first === null) continue;

      const settled = selectDesiredRelease(compiled, {
        ...input,
        activeReleaseId: first.releaseId,
        currentBundleId: first.bundleId,
        runningReleaseId: first.releaseId,
      });

      if (first.kind === "BUNDLE") {
        expect(settled, `case ${index} must settle after BUNDLE`).toMatchObject(
          {
            bundleId: first.bundleId,
            kind: "BUNDLE",
            releaseId: first.releaseId,
            shouldForceUpdate: false,
            status: "UPDATE",
          },
        );

        // Before reload (staged), repeating selection must stay on the same release.
        const whileStaged = selectDesiredRelease(compiled, {
          ...input,
          activeReleaseId: first.releaseId,
          runningReleaseId:
            input.runningReleaseId === undefined
              ? input.activeReleaseId
              : input.runningReleaseId,
        });
        expect(
          whileStaged,
          `case ${index} must stay on staged release before reload`,
        ).toMatchObject({
          bundleId: first.bundleId,
          kind: "BUNDLE",
          releaseId: first.releaseId,
          status: "UPDATE",
        });
      } else {
        expect(
          settled === null || settled.kind === "BUILTIN",
          `case ${index} must stay on BUILTIN instead of bouncing to ${settled?.releaseId}`,
        ).toBe(true);
      }
    }
  });
});

describe("selectDesiredRelease force update", () => {
  const fromRelease = (sequence: number) => ({
    activeReleaseId: releaseId(sequence),
    builtInBundleId: bundleId(0),
    cohort: "1",
    crashedBundleIds: [] as string[],
    currentBundleId: bundleId(sequence),
    minBundleId: bundleId(0),
  });

  it("keeps a skipped forced Release's requirement on the newer selected Release", () => {
    const desired = selectDesiredRelease(
      catalog([
        descriptor(3),
        descriptor(2, { shouldForceUpdate: true }),
        descriptor(1),
      ]),
      fromRelease(1),
    );

    expect(desired).toMatchObject({
      releaseId: releaseId(3),
      shouldForceUpdate: true,
      status: "UPDATE",
    });
  });

  it("uses the selected Release's own flag when nothing forced was skipped", () => {
    expect(
      selectDesiredRelease(
        catalog([descriptor(3, { shouldForceUpdate: true }), descriptor(2)]),
        fromRelease(1),
      )?.shouldForceUpdate,
    ).toBe(true);
    expect(
      selectDesiredRelease(
        catalog([descriptor(3), descriptor(2)]),
        fromRelease(1),
      )?.shouldForceUpdate,
    ).toBe(false);
  });

  it("does not force a device that already runs the forced Release", () => {
    const desired = selectDesiredRelease(
      catalog([descriptor(3), descriptor(2, { shouldForceUpdate: true })]),
      fromRelease(2),
    );

    expect(desired).toMatchObject({
      releaseId: releaseId(3),
      shouldForceUpdate: false,
    });
  });

  it("forces a built-in device past a forced Release published after its binary", () => {
    const desired = selectDesiredRelease(
      catalog([descriptor(3), descriptor(2, { shouldForceUpdate: true })]),
      {
        builtInBundleId: bundleId(1),
        cohort: "1",
        crashedBundleIds: [],
        currentBundleId: bundleId(1),
        minBundleId: bundleId(1),
      },
    );

    expect(desired).toMatchObject({
      releaseId: releaseId(3),
      shouldForceUpdate: true,
    });
  });

  it("measures an explicit channel switch from the built-in bundle", () => {
    // checkForUpdate selects for a switched channel from the native minimum,
    // so the target channel's forced Releases after the binary still count.
    const desired = selectDesiredRelease(
      catalog([descriptor(4), descriptor(3, { shouldForceUpdate: true })]),
      {
        builtInBundleId: bundleId(1),
        cohort: "1",
        crashedBundleIds: [],
        currentBundleId: bundleId(1),
        minBundleId: bundleId(1),
      },
    );

    expect(desired).toMatchObject({
      releaseId: releaseId(4),
      shouldForceUpdate: true,
    });
  });

  it("ignores a forced Release older than the built-in bundle", () => {
    const desired = selectDesiredRelease(
      catalog([descriptor(3), descriptor(1, { shouldForceUpdate: true })]),
      {
        builtInBundleId: bundleId(2),
        cohort: "1",
        crashedBundleIds: [],
        currentBundleId: bundleId(2),
        minBundleId: bundleId(2),
      },
    );

    expect(desired).toMatchObject({
      releaseId: releaseId(3),
      shouldForceUpdate: false,
    });
  });

  it("ignores a skipped forced Release the device's cohort was not eligible for", () => {
    const desired = selectDesiredRelease(
      catalog([
        descriptor(3),
        descriptor(2, {
          rolloutCohortCount: 0,
          shouldForceUpdate: true,
          targetCohorts: ["qa"],
        }),
      ]),
      fromRelease(1),
    );

    expect(desired).toMatchObject({
      releaseId: releaseId(3),
      shouldForceUpdate: false,
    });
  });

  it("ignores a forced Release newer than the selected one", () => {
    const crashedBundleId = bundleId(9);
    const desired = selectDesiredRelease(
      catalog([
        descriptor(3, { bundleId: crashedBundleId, shouldForceUpdate: true }),
        descriptor(2),
      ]),
      { ...fromRelease(1), crashedBundleIds: [crashedBundleId] },
    );

    expect(desired).toMatchObject({
      releaseId: releaseId(2),
      shouldForceUpdate: false,
    });
  });

  it("finds a forced Release the forward frontier dropped", () => {
    // The compiler keeps only the newest Bundles in `releases`; the complete
    // history stays in `rollbackReleases`.
    const history = Array.from({ length: 14 }, (_, offset) =>
      descriptor(15 - offset, { shouldForceUpdate: 15 - offset === 3 }),
    );
    const desired = selectDesiredRelease(
      catalog(history.slice(0, 11), { rollbackReleases: history }),
      fromRelease(2),
    );

    expect(desired).toMatchObject({
      releaseId: releaseId(15),
      shouldForceUpdate: true,
    });
  });

  it("counts from the running Release while a newer one is staged", () => {
    const releases = [
      descriptor(3),
      descriptor(2, { shouldForceUpdate: true }),
      descriptor(1),
    ];

    expect(
      selectDesiredRelease(catalog(releases), {
        ...fromRelease(3),
        currentBundleId: bundleId(1),
        runningReleaseId: releaseId(1),
      }),
    ).toMatchObject({
      releaseId: releaseId(3),
      shouldForceUpdate: true,
      status: "UPDATE",
    });
    expect(
      selectDesiredRelease(catalog(releases), {
        ...fromRelease(3),
        runningReleaseId: releaseId(3),
      })?.shouldForceUpdate,
    ).toBe(false);
  });

  it("treats a forced Release of the running bundle as satisfied", () => {
    // Release 2 re-releases the running bundle 1 as forced; whether the device
    // adopted it before Release 3 arrived must not change the outcome.
    const releases = [
      descriptor(3),
      descriptor(2, { bundleId: bundleId(1), shouldForceUpdate: true }),
      descriptor(1),
    ];

    expect(
      selectDesiredRelease(catalog(releases), fromRelease(1)),
    ).toMatchObject({ releaseId: releaseId(3), shouldForceUpdate: false });
    expect(
      selectDesiredRelease(catalog(releases), {
        ...fromRelease(2),
        currentBundleId: bundleId(1),
      }),
    ).toMatchObject({ releaseId: releaseId(3), shouldForceUpdate: false });
  });

  it("ignores a newer forced Release whose bundle is below the native floor", () => {
    // Release 2 promotes bundle 1, which the binary's floor (bundle 2)
    // already supersedes, so the device could never select it.
    const desired = selectDesiredRelease(
      catalog([
        descriptor(3),
        descriptor(2, { bundleId: bundleId(1), shouldForceUpdate: true }),
      ]),
      {
        ...fromRelease(1),
        builtInBundleId: bundleId(2),
        currentBundleId: bundleId(2),
        minBundleId: bundleId(2),
      },
    );

    expect(desired).toMatchObject({
      releaseId: releaseId(3),
      shouldForceUpdate: false,
    });
  });

  it("does not force re-adopting the running bundle", () => {
    const desired = selectDesiredRelease(
      catalog([descriptor(2, { shouldForceUpdate: true })]),
      { ...fromRelease(2), activeReleaseId: null },
    );

    expect(desired).toMatchObject({
      releaseId: releaseId(2),
      shouldForceUpdate: false,
      status: "UPDATE",
    });
  });
});

describe("selectDesiredRelease native target", () => {
  const framework = "sha256-framework-a";
  const other = "sha256-framework-b";
  const builtIn = {
    builtInBundleId: bundleId(0),
    cohort: "1",
    crashedBundleIds: [] as string[],
    currentBundleId: bundleId(0),
    minBundleId: bundleId(0),
  };
  const fromRelease = (sequence: number) => ({
    ...builtIn,
    activeReleaseId: releaseId(sequence),
    currentBundleId: bundleId(sequence),
  });
  const targeted = (
    sequence: number,
    overrides: Partial<ReleaseCatalogDescriptor> = {},
  ) =>
    descriptor(sequence, { nativeCompatibilityKey: framework, ...overrides });
  /** The catalog with every release `nativeCompatibilityKey` can't run left out. */
  const without = (
    releases: readonly ReleaseCatalogDescriptor[],
    nativeCompatibilityKey: string | null,
  ) =>
    catalog(
      releases.filter((release) =>
        isNativeCompatibilityKeyRunnable(
          release.nativeCompatibilityKey,
          nativeCompatibilityKey,
        ),
      ),
    );

  const cases: readonly {
    readonly name: string;
    readonly releases: readonly ReleaseCatalogDescriptor[];
    readonly input: Parameters<typeof selectDesiredRelease>[1];
  }[] = [
    {
      name: "keeps the built-in bundle when every release is targeted",
      releases: [targeted(2), targeted(1)],
      input: builtIn,
    },
    {
      name: "updates to the newest untargeted release past a targeted one",
      releases: [targeted(3), descriptor(2), descriptor(1)],
      input: fromRelease(1),
    },
    {
      name: "keeps its active release under a newer targeted one",
      releases: [targeted(3), descriptor(2)],
      input: fromRelease(2),
    },
    {
      name: "rolls an active targeted release back to an untargeted one",
      releases: [targeted(3), descriptor(2)],
      input: fromRelease(3),
    },
    {
      name: "falls back to the built-in bundle from an active targeted release",
      releases: [targeted(3), targeted(2)],
      input: fromRelease(3),
    },
    {
      name: "isn't forced by a targeted forced release it skips",
      releases: [
        descriptor(4),
        targeted(3, { shouldForceUpdate: true }),
        descriptor(2),
      ],
      input: fromRelease(2),
    },
  ];

  it.each(cases)(
    "without a native target, $name, as if the targeted releases were absent",
    ({ releases, input }) => {
      const desired = selectDesiredRelease(catalog(releases), input);
      expect(desired).toEqual(
        selectDesiredRelease(without(releases, null), input),
      );
      expect(
        selectDesiredRelease(catalog(releases), {
          ...input,
          nativeCompatibilityKey: null,
        }),
      ).toEqual(desired);
    },
  );

  it.each(cases)(
    "with another native target, $name, as if the targeted releases were absent",
    ({ releases, input }) => {
      expect(
        selectDesiredRelease(catalog(releases), {
          ...input,
          nativeCompatibilityKey: other,
        }),
      ).toEqual(selectDesiredRelease(without(releases, other), input));
    },
  );

  it("keeps the built-in bundle when the only release is targeted", () => {
    expect(selectDesiredRelease(catalog([targeted(1)]), builtIn)).toMatchObject(
      { kind: "BUILTIN", bundleId: builtIn.builtInBundleId },
    );
  });

  it("selects a targeted release on a device with the same native target", () => {
    expect(
      selectDesiredRelease(catalog([targeted(2), descriptor(1)]), {
        ...builtIn,
        nativeCompatibilityKey: framework,
      }),
    ).toMatchObject({ releaseId: releaseId(2), status: "UPDATE" });
  });

  it("keeps an active targeted release on a device with the same native target", () => {
    expect(
      selectDesiredRelease(catalog([targeted(2), descriptor(1)]), {
        ...fromRelease(2),
        nativeCompatibilityKey: framework,
      }),
    ).toMatchObject({ releaseId: releaseId(2), status: "UPDATE" });
  });

  it("rolls back past a targeted release it can't run to one it can", () => {
    const releases = [
      targeted(3, { nativeCompatibilityKey: other }),
      targeted(2),
    ];
    expect(
      selectDesiredRelease(catalog([], { rollbackReleases: releases }), {
        ...fromRelease(4),
        nativeCompatibilityKey: framework,
      }),
    ).toMatchObject({ releaseId: releaseId(2), status: "ROLLBACK" });
  });

  it("counts a targeted forced release it passes on a device that runs it", () => {
    expect(
      selectDesiredRelease(
        catalog([
          descriptor(4),
          targeted(3, { shouldForceUpdate: true }),
          descriptor(2),
        ]),
        { ...fromRelease(2), nativeCompatibilityKey: framework },
      ),
    ).toMatchObject({ releaseId: releaseId(4), shouldForceUpdate: true });
  });
});

describe("isNativeCompatibilityKey", () => {
  it.each(["a", "sha256:0f", "Framework_1.2-x", "x".repeat(128)])(
    "accepts %s",
    (value) => {
      expect(isNativeCompatibilityKey(value)).toBe(true);
    },
  );

  it.each<unknown>(["", "x".repeat(129), "a b", "a/b", "한", null, 1])(
    "refuses %s",
    (value) => {
      expect(isNativeCompatibilityKey(value)).toBe(false);
    },
  );
});

describe("isNativeCompatibilityKeyRunnable", () => {
  it("adds no native compatibility restriction when a release omits its key", () => {
    expect(
      isNativeCompatibilityKeyRunnable(undefined, "runtime-a.v1:AbC"),
    ).toBe(true);
    expect(isNativeCompatibilityKeyRunnable(null, null)).toBe(true);
  });

  it("compares opaque keys without normalizing case or interpreting a prefix", () => {
    const required = "runtime-a.v1:AbC";

    expect(isNativeCompatibilityKeyRunnable(required, required)).toBe(true);
    expect(isNativeCompatibilityKeyRunnable(required, null)).toBe(false);
    expect(isNativeCompatibilityKeyRunnable(required, "runtime-a.v1:abc")).toBe(
      false,
    );
    expect(isNativeCompatibilityKeyRunnable(required, "runtime-b.v1:AbC")).toBe(
      false,
    );
  });
});

describe("createReleaseSelectionContextHash", () => {
  it("is stable across crash-history ordering and changes with selector inputs", () => {
    const base = {
      cohort: " qa ",
      crashedBundleIds: ["bundle-b", "bundle-a", "bundle-a"],
      minBundleId: bundleId(1),
      strategy: "APP_VERSION" as const,
      strategyValue: "1.2.3",
    };

    expect(createReleaseSelectionContextHash(base)).toBe(
      createReleaseSelectionContextHash({
        ...base,
        crashedBundleIds: ["bundle-a", "bundle-b"],
        cohort: "qa",
      }),
    );
    expect(
      createReleaseSelectionContextHash({
        ...base,
        crashedBundleIds: ["bundle-a", "bundle-c"],
      }),
    ).not.toBe(createReleaseSelectionContextHash(base));
    expect(
      createReleaseSelectionContextHash({
        ...base,
        minBundleId: bundleId(2),
      }),
    ).not.toBe(createReleaseSelectionContextHash(base));
    expect(
      createReleaseSelectionContextHash({
        ...base,
        activeBundleId: bundleId(2),
        activeReleaseId: releaseId(2),
      }),
    ).not.toBe(createReleaseSelectionContextHash(base));
  });

  it("hashes the same canonical JSON every released SDK and native build hashes", () => {
    // Receipts keep this hash on the device, and JavaScript and native from
    // different patches compare it, so its keys never change with a rename.
    expect(
      createReleaseSelectionContextHash({
        activeBundleId: "01900000-0000-7000-8000-000000000002",
        activeReleaseId: "01900000-0000-7000-8000-000000000102",
        cohort: "42",
        crashedBundleIds: ["01900000-0000-7000-8000-000000000003"],
        minBundleId: "01900000-0000-7000-8000-000000000001",
        strategy: "APP_VERSION",
        strategyValue: "1.2.3",
      }),
    ).toBe("v1:34df0c0a615b91b6");
  });
});

describe("assessCatalogAcceptance", () => {
  it("rejects an older generation and a same-generation hash mismatch", () => {
    expect(
      assessCatalogAcceptance(
        { catalogHash: "old", generation: 9 },
        { catalogHash: "hash-10", generation: 10 },
      ),
    ).toEqual({ accepted: false, reason: "STALE_GENERATION" });

    expect(
      assessCatalogAcceptance(
        { catalogHash: "different", generation: 10 },
        { catalogHash: "hash-10", generation: 10 },
      ),
    ).toEqual({ accepted: false, reason: "GENERATION_HASH_MISMATCH" });
  });

  it("accepts the same immutable generation and advances a newer generation", () => {
    expect(
      assessCatalogAcceptance(
        { catalogHash: "hash-10", generation: 10 },
        { catalogHash: "hash-10", generation: 10 },
      ),
    ).toEqual({ accepted: true, shouldAdvanceHighWater: false });

    expect(
      assessCatalogAcceptance(
        { catalogHash: "hash-11", generation: 11 },
        { catalogHash: "hash-10", generation: 10 },
      ),
    ).toEqual({ accepted: true, shouldAdvanceHighWater: true });
  });
});

const receipt = (
  releaseSequence: number,
  overrides: Partial<PersistedSelectionReceipt> = {},
): PersistedSelectionReceipt => ({
  catalogId: "project-a",
  bundleId: bundleId(releaseSequence),
  catalogHash: "hash-10",
  channel: "production",
  generation: 10,
  kind: "BUNDLE",
  releaseId: releaseId(releaseSequence),
  scopeKey: "scope-production",
  selectionContextHash: "cohort=1;crash=none",
  ...overrides,
});

describe("authorizeReleaseTransition", () => {
  it("authorizes a lower Release for a newer canonical generation", () => {
    expect(
      authorizeReleaseTransition({
        active: receipt(3),
        desired: receipt(2, {
          catalogHash: "hash-11",
          generation: 11,
        }),
        explicitScopeSwitch: false,
      }),
    ).toEqual({ authorized: true, reason: "NEWER_POLICY" });
  });

  it("authorizes same-generation switchback only when selection context changed", () => {
    expect(
      authorizeReleaseTransition({
        active: receipt(3),
        desired: receipt(2, {
          selectionContextHash: "cohort=qa;crash=none",
        }),
        explicitScopeSwitch: false,
      }),
    ).toEqual({ authorized: true, reason: "CONTEXT_RESELECTION" });

    expect(
      authorizeReleaseTransition({
        active: receipt(3),
        desired: receipt(2),
        explicitScopeSwitch: false,
      }),
    ).toEqual({ authorized: false, reason: "BACKWARD_NOT_AUTHORIZED" });
  });

  it("treats crash-history change as a same-generation reselection context", () => {
    expect(
      authorizeReleaseTransition({
        active: receipt(3),
        desired: receipt(2, {
          selectionContextHash: "cohort=1;crash=bundle-3",
        }),
        explicitScopeSwitch: false,
      }),
    ).toEqual({ authorized: true, reason: "CONTEXT_RESELECTION" });
  });

  it("never lets an old generation or unsolicited scope overwrite active state", () => {
    expect(
      authorizeReleaseTransition({
        active: receipt(3),
        desired: receipt(4, { generation: 9 }),
        explicitScopeSwitch: false,
      }),
    ).toEqual({ authorized: false, reason: "STALE_GENERATION" });

    expect(
      authorizeReleaseTransition({
        active: receipt(3),
        desired: receipt(4, { scopeKey: "scope-beta" }),
        explicitScopeSwitch: false,
      }),
    ).toEqual({ authorized: false, reason: "UNSOLICITED_SCOPE" });
  });

  it("allows an explicit target scope only when it selected a real Release", () => {
    expect(
      authorizeReleaseTransition({
        active: receipt(3),
        desired: receipt(4, { channel: "beta", scopeKey: "scope-beta" }),
        explicitScopeSwitch: true,
      }),
    ).toEqual({ authorized: true, reason: "EXPLICIT_SCOPE_SWITCH" });

    expect(
      authorizeReleaseTransition({
        active: receipt(3),
        desired: receipt(0, {
          channel: "beta",
          kind: "BUILTIN",
          releaseId: null,
          scopeKey: "scope-beta",
        }),
        explicitScopeSwitch: true,
      }),
    ).toEqual({ authorized: false, reason: "EMPTY_TARGET_SCOPE" });

    for (const unauthenticated of [
      null,
      receipt(3, { generation: null, scopeKey: null }),
    ]) {
      expect(
        authorizeReleaseTransition({
          active: unauthenticated,
          desired: receipt(0, {
            channel: "beta",
            kind: "BUILTIN",
            releaseId: null,
            scopeKey: "scope-beta",
          }),
          explicitScopeSwitch: true,
        }),
      ).toEqual({ authorized: false, reason: "EMPTY_TARGET_SCOPE" });
    }
  });
});
