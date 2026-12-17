import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  events: vi.fn(),
  history: vi.fn(),
  installation: vi.fn(),
  matches: vi.fn(),
  navigate: vi.fn(),
  retention: vi.fn(() => ({ rawDays: 90, dailyDays: 400 })),
  search: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({
    ...options,
    useNavigate: () => mocks.navigate,
    useSearch: mocks.search,
  }),
  Link: ({
    children,
    to,
  }: {
    readonly children: ReactNode;
    readonly to: string;
  }) => <a href={to}>{children}</a>,
  useElementScrollRestoration: () => undefined,
  useLocation: () => undefined,
}));

vi.mock("@/components/ui/sidebar", () => ({
  SidebarTrigger: () => null,
}));

vi.mock("@/lib/console-features-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/console-features-api")>()),
  useConsoleFeature: () => true,
}));

vi.mock("@/lib/insights-api", () => ({
  useInsightsEventsQuery: mocks.events,
  useInsightsInstallationEventsQuery: mocks.history,
  useInsightsInstallationQuery: mocks.installation,
  useInsightsInstallationsQuery: mocks.matches,
  useInsightsRetention: () => mocks.retention(),
}));

import { Route } from "./installations";

const InstallationsPage = (
  Route as unknown as { readonly component: ComponentType }
).component;

const DAY_MS = 86_400_000;
const END = Date.UTC(2026, 6, 18, 12);

const installation = {
  appVersion: "1.4.2",
  channel: "production",
  cohort: "cohort-a",
  installId: "install-1",
  lastKnownBundleId: "bundle-b",
  latestStatus: "UPDATE_APPLIED" as const,
  platform: "ios" as const,
  receivedAtMs: Date.UTC(2026, 6, 18, 10),
  userId: "user-1",
};

const event = (
  type: "UPDATE_APPLIED" | "RECOVERED" | "UNCHANGED",
  id: string,
) => ({
  appVersion: "1.4.2",
  channel: "production",
  cohort: "cohort-a",
  fromBundleId: type === "UNCHANGED" ? null : "bundle-a",
  id,
  installId: `install-${id}`,
  platform: "ios" as const,
  receivedAtMs: Date.UTC(2026, 6, 18, 10),
  toBundleId: "bundle-b",
  type,
  userId: `user-${id}`,
});

describe("InstallationsPage", () => {
  beforeEach(() => {
    mocks.retention.mockReturnValue({ rawDays: 90, dailyDays: 400 });
    mocks.search.mockReturnValue({ eventsBefore: 100 });
    mocks.events.mockReturnValue({
      data: {
        beforeReceivedAtMs: 100,
        data: [
          event("UNCHANGED", "activity"),
          event("UPDATE_APPLIED", "applied"),
          event("RECOVERED", "recovered"),
        ],
        nextCursor: "next-events",
      },
      error: null,
      isFetching: false,
      isLoading: false,
    });
    mocks.matches.mockReturnValue({
      data: undefined,
      error: null,
      isLoading: false,
    });
    mocks.installation.mockReturnValue({
      data: undefined,
      error: null,
      isLoading: false,
    });
    mocks.history.mockReturnValue({
      data: undefined,
      error: null,
      isLoading: false,
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it("opens on 20 filter-free events of the last 7 days and advances with an opaque cursor", () => {
    mocks.search.mockReturnValue({ eventsBefore: END });
    render(<InstallationsPage />);

    expect(mocks.events).toHaveBeenCalledWith(
      {
        beforeReceivedAtMs: END,
        cursor: undefined,
        limit: 20,
        sinceMs: END - 7 * DAY_MS,
      },
      true,
    );
    expect(
      screen.getByRole("tab", { name: "Last 7 days", selected: true }),
    ).toBeDefined();
    expect(screen.getByRole("heading", { name: "All events" })).toBeDefined();
    expect(
      screen.getByText(
        "Downloads, launches, crashes, update failures, and other changes to what an installation runs, newest first, kept for 90 days. Launches that change nothing aren't listed.",
      ),
    ).toBeDefined();
    // A kept report without a change shows as a launch.
    for (const label of ["Launch", "Launched", "Crashed"]) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }

    fireEvent.click(
      within(
        screen.getByRole("navigation", {
          name: "All events pagination",
        }),
      ).getByRole("button", { name: "Next" }),
    );
    expect(mocks.navigate).toHaveBeenLastCalledWith({
      replace: true,
      search: {
        eventsBefore: END,
        eventsCursor: "next-events",
      },
      state: expect.any(Function),
      to: "/installations",
    });
  });

  it("reads every page of the chosen range from the same fixed end", () => {
    mocks.search.mockReturnValue({
      eventsBefore: END,
      eventsCursor: "events-2",
      eventsRange: "30d",
    });
    render(<InstallationsPage />);

    expect(mocks.events).toHaveBeenCalledWith(
      {
        beforeReceivedAtMs: END,
        cursor: "events-2",
        limit: 20,
        sinceMs: END - 30 * DAY_MS,
      },
      true,
    );
    expect(
      screen.getByRole("tab", { name: "Last 30 days", selected: true }),
    ).toBeDefined();
  });

  it("fixes a new end and returns to the first page when the range changes", () => {
    const now = END + 60_000;
    vi.spyOn(Date, "now").mockReturnValue(now);
    mocks.search.mockReturnValue({
      eventsBefore: END,
      eventsCursor: "events-3",
    });
    render(<InstallationsPage />);

    fireEvent.click(screen.getByRole("tab", { name: "Last 90 days" }));

    expect(mocks.navigate).toHaveBeenLastCalledWith({
      replace: false,
      search: {
        eventsBefore: now,
        eventsCursor: undefined,
        eventsRange: "90d",
      },
      state: expect.any(Function),
      to: "/installations",
    });
    const { state } = mocks.navigate.mock.lastCall![0];
    expect(
      state({ insightsPagination: { eventsBack: ["", "events-2"] } }),
    ).toEqual({ insightsPagination: { eventsBack: [] } });
  });

  it("performs an exact identity lookup and selects its first installation", async () => {
    mocks.search.mockReturnValue({
      eventsBefore: 100,
      query: "user-1",
    });
    mocks.matches.mockReturnValue({
      data: {
        data: [installation, { ...installation, installId: "install-2" }],
        nextCursor: null,
      },
      error: null,
      isLoading: false,
    });

    render(<InstallationsPage />);

    expect(mocks.matches).toHaveBeenCalledWith(
      { cursor: undefined, identity: "user-1", limit: 20 },
      true,
    );
    expect(mocks.events).toHaveBeenCalledWith(expect.anything(), false);
    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith({
        replace: true,
        search: expect.objectContaining({
          eventsBefore: 100,
          historyCursor: undefined,
          installId: "install-1",
          query: "user-1",
        }),
        state: expect.any(Function),
        to: "/installations",
      }),
    );
  });

  it("pages the selected installation's movement history independently", () => {
    mocks.search.mockReturnValue({
      eventsBefore: 100,
      historyBefore: 200,
      installId: "install-1",
      query: "user-1",
    });
    mocks.matches.mockReturnValue({
      data: { data: [installation], nextCursor: null },
      error: null,
      isLoading: false,
    });
    mocks.installation.mockReturnValue({
      data: installation,
      error: null,
      isLoading: false,
    });
    mocks.history.mockReturnValue({
      data: {
        beforeReceivedAtMs: 200,
        data: [event("UPDATE_APPLIED", "movement")],
        nextCursor: "next-history",
      },
      error: null,
      isLoading: false,
    });

    render(<InstallationsPage />);

    expect(mocks.history).toHaveBeenCalledWith(
      {
        beforeReceivedAtMs: 200,
        cursor: undefined,
        installId: "install-1",
        limit: 50,
      },
      true,
    );
    fireEvent.click(
      within(
        screen.getByRole("navigation", {
          name: "Installation history pagination",
        }),
      ).getByRole("button", { name: "Next" }),
    );
    expect(mocks.navigate).toHaveBeenLastCalledWith({
      replace: true,
      search: {
        eventsBefore: 100,
        historyBefore: 200,
        historyCursor: "next-history",
        installId: "install-1",
        query: "user-1",
      },
      state: expect.any(Function),
      to: "/installations",
    });
  });

  it("clamps a stale 90d URL range to the server's 30-day raw retention and drops its stale cursor", () => {
    mocks.retention.mockReturnValue({ rawDays: 30, dailyDays: 400 });
    mocks.search.mockReturnValue({
      eventsBefore: END,
      eventsCursor: "stale-90d-cursor",
      eventsRange: "90d",
    });
    render(<InstallationsPage />);

    expect(mocks.events).toHaveBeenCalledWith(
      {
        beforeReceivedAtMs: END,
        cursor: undefined,
        limit: 20,
        sinceMs: END - 30 * DAY_MS,
      },
      true,
    );
    expect(
      screen.getByRole("tab", { name: "Last 30 days", selected: true }),
    ).toBeDefined();
    expect(screen.queryByRole("tab", { name: "Last 90 days" })).toBeNull();
  });
});
