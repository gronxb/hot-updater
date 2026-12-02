import type { Bundle, ReleaseRow } from "@hot-updater/plugin-core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CONSOLE_GIT_URL_GUIDE_URL } from "@/lib/constants";

import { BundleMetadata } from "./BundleMetadata";

const mockUseConfigQuery = vi.fn();

vi.mock("@/lib/api", () => ({
  useConfigQuery: () => mockUseConfigQuery(),
}));

const release = {
  bundle_id: "bundle-1",
  channel_id: "channel-1",
  created_at_ms: 1,
  enabled: true,
  fingerprint_hash: null,
  id: "release-1",
  kind: "BUNDLE",
  message: null,
  operation: "DEPLOY",
  platform: "ios",
  revision: 1,
  rollout_cohort_count: 1_000,
  scope_key: "scope-1",
  should_force_update: false,
  source_release_id: null,
  strategy: "APP_VERSION",
  target_app_version: "1.0.0",
  target_cohorts: [],
  updated_at_ms: 1,
} as ReleaseRow;

const bundle = {
  assetBaseStorageUri: "storage://assets",
  gitCommitHash: "abc123def4567890",
  id: "bundle-1",
  manifestFileHash: "manifest-hash",
  manifestStorageUri: "storage://manifest",
  patches: [],
  platform: "ios",
} as Bundle;

const COPY_COMMIT = "Copy full value: abc123def4567890";

describe("BundleMetadata", () => {
  beforeEach(() => {
    mockUseConfigQuery.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it("shows the artifact’s recorded build adapter and handles older bundles", () => {
    mockUseConfigQuery.mockReturnValue({ data: undefined, isFetched: false });
    const { rerender } = render(
      <BundleMetadata
        bundle={{ ...bundle, metadata: { build_adapter: "team-bundler" } }}
        release={release}
      />,
    );

    expect(screen.getByText("Build adapter")).toBeDefined();
    expect(screen.getByText("team-bundler")).toBeDefined();

    rerender(<BundleMetadata bundle={bundle} release={release} />);
    expect(screen.getByText("Not recorded")).toBeDefined();

    rerender(<BundleMetadata bundle={null} release={release} />);
    expect(screen.queryByText("Build adapter")).toBeNull();
  });

  it("links git commits when console.gitUrl is configured", () => {
    mockUseConfigQuery.mockReturnValue({
      data: { console: { gitUrl: "https://github.com/acme/app" } },
      isFetched: true,
    });

    render(<BundleMetadata bundle={bundle} release={release} />);

    const link = screen.getByRole("link", { name: "Open git commit" });
    expect(link.getAttribute("href")).toBe(
      "https://github.com/acme/app/commit/abc123def4567890",
    );
    fireEvent.click(screen.getByRole("button", { name: COPY_COMMIT }));
    expect(screen.queryByText(/console\.gitUrl/)).toBeNull();
  });

  it("hints on the commit hash when console.gitUrl is missing", () => {
    mockUseConfigQuery.mockReturnValue({
      data: { console: {} },
      isFetched: true,
    });

    render(<BundleMetadata bundle={bundle} release={release} />);

    expect(screen.queryByRole("link", { name: "Open git commit" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: COPY_COMMIT }));

    // The truncated hash keeps its full value above the hint.
    expect(screen.getByText("abc123def4567890")).toBeDefined();
    expect(screen.getByText(/console\.gitUrl/)).toBeDefined();
    const guide = screen.getByRole("link", { name: "Learn more" });
    expect(guide.getAttribute("href")).toBe(CONSOLE_GIT_URL_GUIDE_URL);
  });

  it("waits for config before hinting on the commit hash", () => {
    mockUseConfigQuery.mockReturnValue({
      data: undefined,
      isFetched: false,
    });

    render(<BundleMetadata bundle={bundle} release={release} />);

    fireEvent.click(screen.getByRole("button", { name: COPY_COMMIT }));
    expect(screen.queryByText(/console\.gitUrl/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Open git commit" })).toBeNull();
  });
});
