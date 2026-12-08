import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

let breakQueue = false;
vi.mock("@/pages/Dashboard", () => ({ default: () => <h1>Old dashboard page</h1> }));
vi.mock("@/pages/WorkQueue", () => ({
  default: () => {
    if (breakQueue) throw new Error("boom");
    return <h1>Work queue page</h1>;
  },
}));
vi.mock("@sentry/react", () => ({ captureException: vi.fn() }));

import HomeRoute from "@/pages/HomeRoute";

const draw = (url = "/") => render(<MemoryRouter initialEntries={[url]}><HomeRoute /></MemoryRouter>);

describe("Home", () => {
  beforeEach(() => {
    localStorage.clear();
    breakQueue = false;
  });
  afterEach(() => vi.restoreAllMocks());

  it("is the work queue by default", () => {
    draw();
    expect(screen.getByText("Work queue page")).toBeInTheDocument();
    expect(screen.queryByText("Old dashboard page")).toBeNull();
  });

  it("is the dashboard when the new layout is turned off, even with item flow on", () => {
    localStorage.setItem("bizdocs_flag_newux", "off");
    localStorage.setItem("bizdocs_flag_itemflow", "on");
    draw();
    expect(screen.getByText("Old dashboard page")).toBeInTheDocument();
  });

  it("is the work queue with the new layout on, and the dashboard again when it is turned off", () => {
    const first = draw("/?newux=on");
    expect(screen.getByText("Work queue page")).toBeInTheDocument();
    expect(screen.queryByText("Old dashboard page")).toBeNull();
    first.unmount();
    draw("/?newux=off");
    expect(screen.getByText("Old dashboard page")).toBeInTheDocument();
  });

  it("shows the dashboard if the work queue fails to draw", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    breakQueue = true;
    localStorage.setItem("bizdocs_flag_newux", "on");
    draw();
    expect(screen.getByRole("note").textContent).toContain("work queue panel could not be shown");
    expect(screen.getByText("Old dashboard page")).toBeInTheDocument();
  });

  it("the route table sends / to Home and keeps the dashboard at /dashboard", () => {
    const app = readFileSync(resolve(process.cwd(), "src/App.tsx"), "utf-8");
    expect(app).toContain('<Route path="/" element={<HomeRoute />} />');
    expect(app).toContain('<Route path="/dashboard" element={<Dashboard />} />');
  });
});
