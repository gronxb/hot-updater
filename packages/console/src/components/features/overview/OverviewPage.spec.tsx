import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import type { OverviewPeriod, OverviewPlatform } from "@/lib/build-overview";
import { OVERVIEW_BUILD_LIMIT, type OverviewBuild } from "@/lib/build-overview";

import { OverviewPage } from "./OverviewPage";

const DAY = 86_400_000;
const nowMs = Date.parse("2026-03-10T12:00Z");
const mocks = vi.hoisted(() => ({ query: {} as Record<string, unknown> }));

vi.mock("@/lib/api", () => ({ useBuildOverviewQuery: () => mocks.query }));
vi.mock("@/components/ui/sidebar", () => ({ SidebarTrigger: () => null }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    params,
    to,
  }: {
    children: ReactNode;
    params?: { buildId: string };
    to: string;
  }) => <a href={to.replace("$buildId", params?.buildId ?? "")}>{children}</a>,
}));

const build: OverviewBuild = {
  id: "ios-new",
  platform: "ios",
  artifact: "IPA",
  channel: "production",
  version: "2.0.0 (12)",
  byteSize: 1024,
  createdAtMs: nowMs - DAY,
  submittedTo: "testflight",
  submittedAtMs: nowMs - DAY,
  fingerprintHash: null,
  buildKey: null,
  isSandbox: false,
};
const builds: OverviewBuild[] = [
  build,
  {
    ...build,
    id: "android",
    platform: "android",
    artifact: "AAB",
    createdAtMs: nowMs - 2 * DAY,
    submittedTo: "play-internal",
  },
  {
    ...build,
    id: "ios-old",
    createdAtMs: nowMs - 10 * DAY,
    submittedTo: null,
    submittedAtMs: null,
  },
];
const loaded = (
  rows: readonly OverviewBuild[],
  nextBuildAtMs: number | null = null,
) => ({
  data: { builds: rows, nextBuildAtMs, nowMs },
  isError: false,
  isFetching: false,
  isPending: false,
  refetch: vi.fn(),
});
/** The page as its route drives it: the period and platform kept in state. */
function Harness({
  initialPeriod = "14d",
  initialPlatform = "all",
}: {
  readonly initialPeriod?: OverviewPeriod;
  readonly initialPlatform?: OverviewPlatform;
}) {
  const [period, setPeriod] = useState(initialPeriod);
  const [platform, setPlatform] = useState(initialPlatform);
  return (
    <TooltipProvider>
      <OverviewPage
        onPeriodChange={setPeriod}
        onPlatformChange={setPlatform}
        period={period}
        platform={platform}
      />
    </TooltipProvider>
  );
}
const show = (props: Parameters<typeof Harness>[0] = {}) =>
  render(<Harness {...props} />);
/** Each total by its label, such as `3 2 iOS · 1 Android`. */
const totalOf = (label: string) =>
  screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;
const buildLinks = () =>
  screen
    .getAllByRole("link")
    .map((link) => link.getAttribute("href"))
    .filter((href) => href?.startsWith("/native-builds/"));

beforeEach(() => {
  mocks.query = loaded(builds);
});
afterEach(cleanup);

describe("OverviewPage", () => {
  it("opens on 14 days of builds, each linking to its page", () => {
    show();
    expect(totalOf("Native builds")).toBe("32 iOS · 1 Android");
    expect(totalOf("Submissions")).toBe("21 TestFlight · 1 Google Play");
    expect(buildLinks()).toEqual([
      "/native-builds/ios-new",
      "/native-builds/android",
      "/native-builds/ios-old",
    ]);
  });

  it("narrows every count and list to the period", () => {
    show();
    fireEvent.click(screen.getByRole("tab", { name: "Last 7 days" }));
    expect(totalOf("Native builds")).toBe("21 iOS · 1 Android");
    expect(buildLinks()).not.toContain("/native-builds/ios-old");
  });

  it("lists submissions by their store, and compares builds, on their tabs", () => {
    show();
    fireEvent.click(screen.getByRole("tab", { name: "Submissions (2)" }));
    expect(screen.getByText("TestFlight")).toBeDefined();
    expect(buildLinks()).toEqual([
      "/native-builds/ios-new",
      "/native-builds/android",
    ]);
    fireEvent.click(screen.getByRole("tab", { name: "Compare" }));
    expect(screen.getByRole("combobox", { name: "First build" })).toBeDefined();
  });

  it("says older builds are left out only when the period lost some", () => {
    const hundred = Array.from(
      { length: OVERVIEW_BUILD_LIMIT },
      (_, index) => ({
        ...build,
        id: `build-${index}`,
      }),
    );
    // Exactly 100 builds: nothing is left out.
    mocks.query = loaded(hundred);
    const exact = show();
    expect(screen.queryByText(/older ones are left out/)).toBeNull();
    exact.unmount();

    // 101 builds, the one left out 8 days old: outside 7 days, inside 14.
    mocks.query = loaded(hundred, nowMs - 8 * DAY);
    show();
    expect(screen.getByText(/latest 100 builds/)).toBeDefined();
    fireEvent.click(screen.getByRole("tab", { name: "Last 7 days" }));
    expect(screen.queryByText(/older ones are left out/)).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Last 30 days" }));
    expect(screen.getByText(/latest 100 builds/)).toBeDefined();
  });

  it("marks sandbox builds in the lists and the compare pickers", () => {
    mocks.query = loaded([
      { ...build, channel: "pr-140", isSandbox: true },
      { ...build, id: "ios-older", createdAtMs: nowMs - 2 * DAY },
    ]);
    show();
    expect(screen.getAllByText("Sandbox")).toHaveLength(1);
    fireEvent.click(screen.getByRole("tab", { name: "Compare" }));
    fireEvent.click(screen.getByRole("combobox", { name: "First build" }));
    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).toEqual([
      expect.stringContaining("Sandbox"),
      expect.not.stringContaining("Sandbox"),
    ]);
  });

  it("starts from the period and platform it is given", () => {
    show({ initialPeriod: "7d", initialPlatform: "ios" });
    expect(totalOf("Native builds")).toBe("11 iOS · 0 Android");
  });

  it("shows an empty period without a chart", () => {
    mocks.query = loaded([]);
    show();
    expect(
      screen.getByText("No builds or submissions in this period."),
    ).toBeDefined();
    expect(screen.queryByText("View activity data")).toBeNull();
  });

  it("shows loading, and offers a retry on an error", () => {
    mocks.query = { ...loaded([]), data: undefined, isPending: true };
    const view = show();
    expect(
      screen.getByRole("status", { name: "Loading build activity" }),
    ).toBeDefined();
    view.unmount();

    const refetch = vi.fn();
    mocks.query = { ...loaded([]), data: undefined, isError: true, refetch };
    show();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledOnce();
  });
});
