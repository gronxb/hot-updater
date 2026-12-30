import { Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  ChevronRight,
  LayoutDashboard,
  RefreshCw,
} from "lucide-react";
import type { ReactNode } from "react";

import { ChannelBadge } from "@/components/ChannelBadge";
import { PeriodSelector } from "@/components/features/insights/InsightsPeriodSelector";
import { SandboxBadge } from "@/components/features/native-builds/SandboxBadge";
import { storeTrackLabels } from "@/components/features/native-builds/StoreSubmission";
import { PlatformLabel } from "@/components/PlatformIcon";
import { RelativeTime } from "@/components/RelativeTime";
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useBuildOverviewQuery } from "@/lib/api";
import {
  buildActivity,
  OVERVIEW_BUILD_LIMIT,
  overviewTruncated,
  type OverviewBuild,
  type OverviewPeriod,
  overviewPeriods,
  type OverviewPlatform,
} from "@/lib/build-overview";
import { formatByteSize } from "@/lib/native-builds";

import { BuildActivityChart } from "./BuildActivityChart";
import { BuildComparison } from "./BuildComparison";

const periods = (Object.keys(overviewPeriods) as OverviewPeriod[]).map(
  (value) => ({ value, name: overviewPeriods[value].name }),
);
const platformItems = [
  { value: "all", label: "All platforms" },
  { value: "ios", label: "iOS" },
  { value: "android", label: "Android" },
] as const satisfies readonly {
  readonly value: OverviewPlatform;
  readonly label: string;
}[];

/** One total of the period and what it is made of. */
function Total({
  label,
  value,
  children,
}: {
  readonly label: string;
  readonly value: number;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1 p-4 sm:px-6">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="flex flex-wrap items-baseline gap-x-3">
        <span className="text-2xl font-semibold tracking-tight tabular-nums">
          {value}
        </span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {children}
        </span>
      </dd>
    </div>
  );
}

/** Builds as rows that open their page: their size, or where they were submitted. */
function BuildList({
  builds,
  empty,
  submissions = false,
}: {
  readonly builds: readonly OverviewBuild[];
  readonly empty: string;
  readonly submissions?: boolean;
}) {
  if (builds.length === 0) {
    return <p className="p-6 text-center text-muted-foreground">{empty}</p>;
  }
  return (
    <ul className="divide-y">
      {builds.map((build) => (
        <li key={build.id}>
          <Link
            className="grid min-h-11 grid-cols-2 items-center gap-x-3 gap-y-1 px-4 py-3 transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset sm:grid-cols-5 sm:px-6"
            params={{ buildId: build.id }}
            to="/native-builds/$buildId"
          >
            <PlatformLabel platform={build.platform} />
            <span
              className="truncate font-mono tabular-nums max-sm:text-right"
              translate="no"
            >
              {build.version ?? "-"}
            </span>
            <span className="flex min-w-0 items-center gap-1.5 justify-self-start">
              <ChannelBadge
                channel={build.channel}
                className="block max-w-full truncate"
              />
              <SandboxBadge build={{ is_sandbox: build.isSandbox }} />
            </span>
            <span className="truncate max-sm:text-right">
              {submissions && build.submittedTo
                ? storeTrackLabels[build.submittedTo]
                : `${build.artifact} · ${formatByteSize(build.byteSize)}`}
            </span>
            <span className="text-muted-foreground sm:text-right">
              <RelativeTime
                ms={
                  submissions
                    ? (build.submittedAtMs ?? build.createdAtMs)
                    : build.createdAtMs
                }
              />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function BuildActivity({
  builds: rows,
  nextBuildAtMs,
  nowMs,
  period,
  platform,
}: {
  readonly builds: readonly OverviewBuild[];
  readonly nextBuildAtMs: number | null;
  readonly nowMs: number;
  readonly period: OverviewPeriod;
  readonly platform: OverviewPlatform;
}) {
  const { daily, builds, submissions } = buildActivity(rows, {
    period,
    platform,
    nowMs,
  });
  const ios = builds.filter((build) => build.platform === "ios").length;
  const testFlight = submissions.filter(
    (build) => build.submittedTo === "testflight",
  ).length;
  return (
    <>
      <Card aria-label="Build activity" role="region" className="shadow-sm">
        <dl className="grid grid-cols-2 divide-x border-b">
          <Total label="Native builds" value={builds.length}>
            {ios} iOS · {builds.length - ios} Android
          </Total>
          <Total label="Submissions" value={submissions.length}>
            {testFlight} TestFlight · {submissions.length - testFlight} Google
            Play
          </Total>
        </dl>
        <CardContent className="flex flex-col gap-2 p-4 sm:p-6">
          {builds.length + submissions.length > 0 ? (
            <BuildActivityChart daily={daily} />
          ) : (
            <p className="py-12 text-center text-sm text-muted-foreground">
              No builds or submissions in this period.
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            {overviewTruncated({ builds: rows, nextBuildAtMs }, period, nowMs)
              ? `Counts cover the latest ${OVERVIEW_BUILD_LIMIT} builds; older ones are left out.`
              : "Counts cover every channel."}
          </p>
        </CardContent>
      </Card>
      <Card className="shadow-sm">
        <Tabs className="gap-0" defaultValue="builds">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 sm:px-6">
            <TabsList
              aria-label="Builds in this period"
              className="min-h-11 sm:min-h-8"
              variant="line"
            >
              <TabsTrigger value="builds">Builds ({builds.length})</TabsTrigger>
              <TabsTrigger value="submissions">
                Submissions ({submissions.length})
              </TabsTrigger>
              <TabsTrigger value="compare">Compare</TabsTrigger>
            </TabsList>
            <Link
              className="inline-flex min-h-11 items-center gap-1 rounded-sm text-xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:min-h-8"
              search={{}}
              to="/native-builds"
            >
              All native builds
              <ChevronRight aria-hidden="true" className="size-3.5" />
            </Link>
          </div>
          <TabsContent value="builds">
            <BuildList builds={builds} empty="No builds in this period." />
          </TabsContent>
          <TabsContent value="submissions">
            <p className="border-b px-4 py-3 text-muted-foreground sm:px-6">
              A submission records an upload. Check the store for its review and
              availability.
            </p>
            <BuildList
              builds={submissions}
              empty="No submissions in this period."
              submissions
            />
          </TabsContent>
          <TabsContent value="compare">
            <BuildComparison builds={builds} hasAnyBuilds={rows.length > 0} />
          </TabsContent>
        </Tabs>
      </Card>
    </>
  );
}

/**
 * The native builds of a period at a glance: how many were registered and
 * submitted each day, which ones, and how two of them compare.
 */
export function OverviewPage({
  onPlatformChange,
  onPeriodChange,
  period,
  platform,
}: {
  readonly period: OverviewPeriod;
  readonly platform: OverviewPlatform;
  readonly onPeriodChange: (period: OverviewPeriod) => void;
  readonly onPlatformChange: (platform: OverviewPlatform) => void;
}) {
  const query = useBuildOverviewQuery();

  return (
    <div className="flex h-svh min-h-0 min-w-0 flex-col">
      <header className="sticky top-0 z-10 flex min-h-12 shrink-0 items-center gap-3 border-b bg-background px-3 sm:bg-card/70 sm:px-4 sm:backdrop-blur-sm">
        <SidebarTrigger className="-ml-1 size-11 lg:size-7" />
        <div className="flex items-center gap-1.5">
          <LayoutDashboard
            aria-hidden="true"
            className="size-3.5 text-muted-foreground"
          />
          <h1 className="text-sm font-medium">Overview</h1>
        </div>
      </header>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto bg-muted/5 p-3 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <PeriodSelector
            label="Period"
            onPeriodChange={onPeriodChange}
            period={period}
            periods={periods}
          />
          <Select
            items={platformItems}
            onValueChange={(value) => {
              if (value) onPlatformChange(value);
            }}
            value={platform}
          >
            <SelectTrigger
              aria-label="Platform"
              className="text-sm data-[size=default]:h-11 sm:text-xs sm:data-[size=default]:h-8"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {platformItems.map(({ value, label }) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          <Button
            aria-label="Refresh overview"
            className="ml-auto size-11 sm:size-7"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
            size="icon-sm"
            variant="ghost"
          >
            <RefreshCw aria-hidden="true" />
          </Button>
        </div>
        {query.isError ? (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertTitle>Build activity couldn't be loaded</AlertTitle>
            <AlertDescription>
              Check your connection and try again.
            </AlertDescription>
            <AlertAction>
              <Button
                className="min-h-11 sm:min-h-7"
                onClick={() => void query.refetch()}
                size="xs"
                variant="outline"
              >
                <RefreshCw data-icon="inline-start" />
                Retry
              </Button>
            </AlertAction>
          </Alert>
        ) : query.isPending ? (
          <>
            <Skeleton
              aria-label="Loading build activity"
              className="h-96 shrink-0"
              role="status"
            />
            <Skeleton className="h-64 shrink-0" />
          </>
        ) : (
          <BuildActivity
            builds={query.data.builds}
            nextBuildAtMs={query.data.nextBuildAtMs}
            nowMs={query.data.nowMs}
            period={period}
            platform={platform}
          />
        )}
      </div>
    </div>
  );
}
