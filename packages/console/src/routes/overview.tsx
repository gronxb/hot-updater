import { createFileRoute } from "@tanstack/react-router";

import { OverviewPage } from "@/components/features/overview/OverviewPage";

import { validateOverviewSearch } from "./-overview-search";

export const Route = createFileRoute("/overview")({
  component: OverviewRoute,
  validateSearch: validateOverviewSearch,
});

function OverviewRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <OverviewPage
      onPeriodChange={(period) =>
        void navigate({
          search: (prev) => ({
            ...prev,
            period: period === "14d" ? undefined : period,
          }),
        })
      }
      onPlatformChange={(platform) =>
        void navigate({
          search: (prev) => ({
            ...prev,
            platform: platform === "all" ? undefined : platform,
          }),
        })
      }
      period={search.period ?? "14d"}
      platform={search.platform ?? "all"}
    />
  );
}
