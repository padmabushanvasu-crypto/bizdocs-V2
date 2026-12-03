import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const runs: Record<string, () => Promise<unknown>> = {};

vi.mock("@/lib/controls-api", () => {
  const def = (id: string, title: string) => ({
    id, title, meaning: `meaning of ${id}`, fix: `fix for ${id}`, source: `source of ${id}`,
    run: () => runs[id](),
  });
  return {
    CONTROLS: [def("a", "Check A"), def("b", "Check B"), def("c", "Check C")],
    resolveControlsCompany: async () => "company-1",
  };
});

import Controls from "@/pages/Controls";

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Controls />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const rows = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ key: `k${i}`, primary: `DOC-${i}`, secondary: "detail", value: `${i}`, href: `/x/${i}` }));

describe("Controls page", () => {
  beforeEach(() => {
    runs.a = async () => ({ status: "clean", found: "0 items", detail: "Last ran today.", rows: [] });
    runs.b = async () => ({ status: "attention", found: "60 DCs", detail: null, rows: rows(60) });
    runs.c = async () => { throw new Error("permission denied for view v_x"); };
  });

  it("shows each check's own result; a failed read is 'Could not check', never clean", async () => {
    renderPage();
    const a = await screen.findByRole("region", { name: "Check A" });
    expect(await within(a).findByText("Clean")).toBeInTheDocument();
    expect(within(a).getByText("Last ran today.")).toBeInTheDocument();
    const b = screen.getByRole("region", { name: "Check B" });
    expect(await within(b).findByText("Needs attention")).toBeInTheDocument();
    expect(within(b).getByText("60 DCs")).toBeInTheDocument();
    const c = screen.getByRole("region", { name: "Check C" });
    expect(await within(c).findByText("Could not check")).toBeInTheDocument();
    expect(within(c).getByRole("alert").textContent).toContain("permission denied");
    expect(screen.getByText(/checks clean/).textContent).toContain("1 of 3");
  });

  it("opens the rows for a check and says when the list is cut for display", async () => {
    renderPage();
    const b = await screen.findByRole("region", { name: "Check B" });
    fireEvent.click(await within(b).findByRole("button", { name: "Show" }));
    expect(within(b).getByRole("link", { name: "DOC-0" })).toHaveAttribute("href", "/x/0");
    expect(within(b).queryByRole("link", { name: "DOC-50" })).toBeNull();
    expect(within(b).getByText(/Showing 50 of 60\./)).toBeInTheDocument();
    expect(within(b).getByText(/fix for b/)).toBeInTheDocument();
  });

  it("offers Refresh and Back only — no button that posts or runs anything", async () => {
    renderPage();
    await screen.findByText("Clean");
    const names = screen.getAllByRole("button").map((b) => b.textContent?.trim());
    expect(names.sort()).toEqual(["Back", "Refresh", "Show"]);
  });
});
