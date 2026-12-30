import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import type { OverviewBuild } from "@/lib/build-overview";

import { BuildComparison } from "./BuildComparison";

const build: OverviewBuild = {
  id: "a",
  platform: "ios",
  artifact: "IPA",
  channel: "beta",
  version: "2.0.0 (12)",
  byteSize: 100,
  createdAtMs: 0,
  submittedTo: null,
  submittedAtMs: null,
  fingerprintHash: "fingerprint-one",
  buildKey: null,
  isSandbox: false,
};

const show = (...builds: OverviewBuild[]) =>
  render(
    <TooltipProvider>
      <BuildComparison builds={builds} hasAnyBuilds={builds.length > 0} />
    </TooltipProvider>,
  );

afterEach(cleanup);

describe("BuildComparison", () => {
  it("needs two builds of one platform", () => {
    show(build, { ...build, id: "b", platform: "android" });
    expect(screen.getByText(/at least two builds/)).toBeDefined();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("asks for a build, not another period, when there is none at all", () => {
    show();
    expect(screen.getByText(/No native builds yet/)).toBeDefined();
    expect(screen.queryByText(/at least two builds/)).toBeNull();
  });

  it("opens on the newest build that has another of its platform", () => {
    show({ ...build, id: "android", platform: "android" }, build, {
      ...build,
      id: "b",
      version: "1.0.0 (11)",
    });
    expect(
      screen.getByRole("combobox", { name: "First build" }).textContent,
    ).toContain("iOS · 2.0.0 (12) · IPA · beta");
    expect(
      screen.getByRole("combobox", { name: "Second build" }).textContent,
    ).toContain("iOS · 1.0.0 (11) · IPA · beta");
  });

  it("tells a match, a difference and a missing hash apart", () => {
    const keyed = { ...build, buildKey: "nbk1:one" };
    const view = show(build, { ...build, id: "b" });
    expect(screen.getByText("Fingerprint · Match")).toBeDefined();
    expect(screen.getByText("Build key · Unknown")).toBeDefined();
    expect(screen.getAllByText("Not recorded")).toHaveLength(2);
    view.unmount();

    show(keyed, {
      ...keyed,
      id: "b",
      buildKey: "nbk1:two",
      fingerprintHash: "fingerprint-two",
    });
    expect(screen.getByText("Fingerprint · Different")).toBeDefined();
    expect(screen.getByText("Build key · Different")).toBeDefined();
  });
});
