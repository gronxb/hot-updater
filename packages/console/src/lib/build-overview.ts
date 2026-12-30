import {
  extractTimestampFromUUIDv7,
  type NativeBuildRow,
} from "@hot-updater/plugin-core";

import {
  nativeBuildArtifacts,
  nativeBuildChannel,
  nativeBuildVersionLabel,
} from "./native-builds";

/** How many of the newest native builds the overview reads: one page. */
export const OVERVIEW_BUILD_LIMIT = 100;

/** The periods the overview offers, in UTC days that end today. */
export const overviewPeriods = {
  "7d": { days: 7, name: "Last 7 days" },
  "14d": { days: 14, name: "Last 14 days" },
  "30d": { days: 30, name: "Last 30 days" },
} as const;

export type OverviewPeriod = keyof typeof overviewPeriods;
export type OverviewPlatform = "all" | NativeBuildRow["platform"];

/** The fields of a native build the overview shows. */
export const overviewBuild = (row: NativeBuildRow) => ({
  id: row.id,
  platform: row.platform,
  artifact: nativeBuildArtifacts[row.artifact_kind].label,
  channel: nativeBuildChannel(row),
  version:
    nativeBuildVersionLabel(row) ??
    row.native_app_version ??
    row.app_version ??
    null,
  byteSize: row.byte_size,
  /** When the build was registered, from its ID, as Native builds shows it. */
  createdAtMs: extractTimestampFromUUIDv7(row.id),
  submittedTo: row.submitted_to,
  submittedAtMs: row.submitted_at_ms,
  fingerprintHash: row.fingerprint_hash,
  buildKey: row.build_key,
  /** A sandbox or pull request build, as Native builds marks it. */
  isSandbox: row.is_sandbox,
});

export type OverviewBuild = ReturnType<typeof overviewBuild>;

export type DailyBuildActivity = {
  /** The UTC day's midnight. */
  readonly startMs: number;
  readonly builds: number;
  readonly submissions: number;
};

const DAY = 86_400_000;

/** The UTC midnight a period starts on, `days - 1` days before today. */
export const overviewPeriodStartMs = (period: OverviewPeriod, nowMs: number) =>
  (Math.floor(nowMs / DAY) - overviewPeriods[period].days + 1) * DAY;

/**
 * Whether the latest-100 read left out builds of the period. It did only when
 * a build past the limit exists and that build, the newest one left out, is
 * still in the period; with exactly 100 builds, or when every build left out
 * is older than the period, the counts are complete.
 */
export function overviewTruncated(
  {
    builds,
    nextBuildAtMs,
  }: {
    readonly builds: readonly OverviewBuild[];
    /** When the build just past the limit was registered, or null if none. */
    readonly nextBuildAtMs: number | null;
  },
  period: OverviewPeriod,
  nowMs: number,
) {
  return (
    builds.length >= OVERVIEW_BUILD_LIMIT &&
    nextBuildAtMs !== null &&
    nextBuildAtMs >= overviewPeriodStartMs(period, nowMs)
  );
}

/**
 * The builds registered and the submissions recorded in a period, newest
 * first, with one count of each per UTC day, quiet days included. A submission
 * counts on its own day, which may be later than its build's; one without a
 * recorded time is left out rather than guessed.
 */
export function buildActivity(
  rows: readonly OverviewBuild[],
  {
    period,
    platform,
    nowMs,
  }: {
    readonly period: OverviewPeriod;
    readonly platform: OverviewPlatform;
    readonly nowMs: number;
  },
) {
  const { days } = overviewPeriods[period];
  const startMs = overviewPeriodStartMs(period, nowMs);
  const daily = Array.from({ length: days }, (_, index) => ({
    startMs: startMs + index * DAY,
    builds: 0,
    submissions: 0,
  }));
  const dayOf = (ms: number | null) =>
    ms === null || ms < startMs || ms > nowMs
      ? undefined
      : daily[Math.floor((ms - startMs) / DAY)];

  const builds: OverviewBuild[] = [];
  const submissions: OverviewBuild[] = [];
  for (const row of rows) {
    if (platform !== "all" && platform !== row.platform) continue;
    const built = dayOf(row.createdAtMs);
    if (built) {
      built.builds += 1;
      builds.push(row);
    }
    const submitted = row.submittedTo ? dayOf(row.submittedAtMs) : undefined;
    if (submitted) {
      submitted.submissions += 1;
      submissions.push(row);
    }
  }
  return {
    daily: daily as readonly DailyBuildActivity[],
    builds: builds.sort((a, b) => b.createdAtMs - a.createdAtMs),
    submissions: submissions.sort(
      (a, b) => (b.submittedAtMs ?? 0) - (a.submittedAtMs ?? 0),
    ),
  };
}
