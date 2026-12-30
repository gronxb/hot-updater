import { describe, expect, it } from "vitest";

import { validateOverviewSearch } from "./-overview-search";

describe("overview search", () => {
  it("keeps a period and a platform the overview offers", () => {
    expect(validateOverviewSearch({ period: "7d", platform: "ios" })).toEqual({
      period: "7d",
      platform: "ios",
    });
    expect(
      validateOverviewSearch({ period: "30d", platform: "android" }),
    ).toEqual({ period: "30d", platform: "android" });
  });

  it("drops the defaults and anything else, so the overview opens on 14 days of every platform", () => {
    expect(validateOverviewSearch({})).toEqual({});
    expect(validateOverviewSearch({ period: "14d", platform: "all" })).toEqual(
      {},
    );
    expect(validateOverviewSearch({ period: "90d", platform: "web" })).toEqual(
      {},
    );
    expect(validateOverviewSearch({ period: 7 })).toEqual({});
  });
});
