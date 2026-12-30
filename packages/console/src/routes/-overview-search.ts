import type { OverviewPeriod, OverviewPlatform } from "@/lib/build-overview";

/**
 * The overview's URL: the period and the platform it shows. The defaults, 14
 * days and every platform, stay out of the URL.
 */
export type OverviewSearch = {
  readonly period?: Exclude<OverviewPeriod, "14d">;
  readonly platform?: Exclude<OverviewPlatform, "all">;
};

export const validateOverviewSearch = (
  search: Record<string, unknown>,
): OverviewSearch => ({
  ...(search.period === "7d" || search.period === "30d"
    ? { period: search.period }
    : {}),
  ...(search.platform === "ios" || search.platform === "android"
    ? { platform: search.platform }
    : {}),
});
