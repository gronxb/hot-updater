/** How long the server's `insights()` keeps rows, in days. */
export interface InsightsRetentionDays {
  /** Raw events and hourly totals. */
  readonly rawDays: number;
  /** Daily totals, distributions, and each installation's latest report. */
  readonly dailyDays: number;
}

/**
 * Fallback retention for older servers that do not expose `GET /retention`
 * (which kept raw events for 90 days by default). Current servers always report
 * their configured periods via `GET /retention`.
 */
export const DEFAULT_INSIGHTS_RETENTION: InsightsRetentionDays = {
  rawDays: 90,
  dailyDays: 400,
};

export const formatDays = (days: number): string =>
  `${days.toLocaleString("en")} ${days === 1 ? "day" : "days"}`;

/** Whether daily totals cover App usage's 12-month period: 52 weeks. */
export const keepsTwelveMonths = ({
  dailyDays,
}: InsightsRetentionDays): boolean => dailyDays >= 364;
