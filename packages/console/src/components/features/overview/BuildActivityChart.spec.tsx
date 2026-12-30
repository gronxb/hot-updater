import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { BuildActivityChart } from "./BuildActivityChart";

const DAY = 86_400_000;
const startMs = Date.UTC(2026, 2, 31);

afterEach(cleanup);

describe("BuildActivityChart", () => {
  it("gives each UTC day's exact counts in a table, quiet days included", () => {
    render(
      <BuildActivityChart
        daily={[
          { startMs, builds: 2, submissions: 1 },
          { startMs: startMs + DAY, builds: 0, submissions: 0 },
          { startMs: startMs + 2 * DAY, builds: 8, submissions: 3 },
        ]}
      />,
    );
    const table = screen.getByRole("table", {
      name: "Build activity by day",
      hidden: true,
    });
    const rows = within(table)
      .getAllByRole("row", { hidden: true })
      .map((row) => [...row.children].map((cell) => cell.textContent));
    expect(rows).toEqual([
      ["Day · UTC", "Builds", "Submissions"],
      ["Mar 31", "2", "1"],
      ["Apr 1", "0", "0"],
      ["Apr 2", "8", "3"],
    ]);
  });

  it("draws builds as a solid line and submissions as a dashed one", () => {
    const { container } = render(
      <BuildActivityChart
        daily={[
          { startMs, builds: 2, submissions: 1 },
          { startMs: startMs + DAY, builds: 3, submissions: 0 },
        ]}
      />,
    );
    const dashOf = (selector: string) =>
      container.querySelector(selector)?.getAttribute("stroke-dasharray");
    expect(container.querySelector(".recharts-area-curve")).not.toBeNull();
    expect(dashOf(".recharts-area-curve")).toBeNull();
    expect(dashOf(".recharts-line-curve")).toBe("5 4");
  });
});
