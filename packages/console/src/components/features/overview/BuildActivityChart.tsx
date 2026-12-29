import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  XAxis,
  YAxis,
} from "recharts";

import {
  type ChartConfig,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { DailyBuildActivity } from "@/lib/build-overview";

const dates = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

const DASH = "5 4";

/** A series' line as its key, so the two differ by more than color. */
const lineKey = (color: string, dash?: string) =>
  function LineKey() {
    return (
      <svg aria-hidden="true" viewBox="0 0 14 10">
        <line
          x2="14"
          y1="5"
          y2="5"
          stroke={color}
          strokeDasharray={dash}
          strokeWidth="2.5"
        />
      </svg>
    );
  };

const config = {
  builds: {
    label: "Builds",
    color: "var(--primary)",
    icon: lineKey("var(--primary)"),
  },
  submissions: {
    label: "Submissions",
    color: "var(--muted-foreground)",
    icon: lineKey("var(--muted-foreground)", DASH),
  },
} satisfies ChartConfig;

/**
 * Native builds registered and submissions recorded per UTC day: builds as a
 * solid line over a tint, submissions dashed. The table under it holds the
 * same counts for screen readers and exact reading.
 */
export function BuildActivityChart({
  daily,
}: {
  readonly daily: readonly DailyBuildActivity[];
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <ChartContainer
        aria-label="Builds and submissions per day"
        className="aspect-auto h-56 w-full"
        config={config}
      >
        <ComposedChart
          accessibilityLayer
          data={[...daily]}
          margin={{ right: 12, top: 8 }}
        >
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="startMs"
            tickFormatter={(ms: number) => dates.format(ms)}
            axisLine={false}
            tickLine={false}
            minTickGap={32}
          />
          <YAxis
            allowDecimals={false}
            axisLine={false}
            tickLine={false}
            width="auto"
          />
          <ChartTooltip
            content={
              <ChartTooltipContent
                labelFormatter={(_, payload) => {
                  const day = payload[0]?.payload as
                    | DailyBuildActivity
                    | undefined;
                  return day ? `${dates.format(day.startMs)} · UTC` : "";
                }}
              />
            }
          />
          <ChartLegend content={<ChartLegendContent />} />
          <Area
            dataKey="builds"
            type="linear"
            stroke="var(--color-builds)"
            strokeWidth={2.5}
            fill="var(--color-builds)"
            fillOpacity={0.1}
            activeDot={{ r: 4 }}
            isAnimationActive={false}
          />
          <Line
            dataKey="submissions"
            type="linear"
            stroke="var(--color-submissions)"
            strokeDasharray={DASH}
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 4 }}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ChartContainer>
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer py-3.5 sm:py-2">
          View activity data
        </summary>
        <Table aria-label="Build activity by day">
          <TableHeader>
            <TableRow>
              <TableHead>Day · UTC</TableHead>
              <TableHead className="text-right">Builds</TableHead>
              <TableHead className="text-right">Submissions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {daily.map((day) => (
              <TableRow key={day.startMs}>
                <TableCell>{dates.format(day.startMs)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {day.builds}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {day.submissions}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </details>
    </div>
  );
}
