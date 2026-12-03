import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

let role: string | null = "admin";
const fetchDocLinks = vi.fn();
const fetchDocStockEntries = vi.fn();

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ role }) }));
vi.mock("@/lib/document-flow-api", () => ({
  fetchDocLinks: (...a: unknown[]) => fetchDocLinks(...a),
  fetchDocStockEntries: (...a: unknown[]) => fetchDocStockEntries(...a),
}));

import { DocumentFlowPanel } from "@/components/DocumentFlowPanel";

function draw(props: React.ComponentProps<typeof DocumentFlowPanel>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = (p: typeof props) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <DocumentFlowPanel {...p} />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const r = render(ui(props));
  return { ...r, redraw: (p: typeof props) => r.rerender(ui(p)) };
}

describe("DocumentFlowPanel", () => {
  beforeEach(() => {
    role = "admin";
    fetchDocLinks.mockReset().mockResolvedValue({ before: [], after: [], open: [] });
    fetchDocStockEntries.mockReset().mockResolvedValue([]);
  });

  it("reads the links and the entries for this document", async () => {
    draw({ type: "grn", id: "G1", status: "closed", refreshKey: 1 });
    await screen.findByText("No stock entry has been posted against this GRN.");
    expect(fetchDocLinks).toHaveBeenCalledWith("grn", "G1");
    expect(fetchDocStockEntries).toHaveBeenCalledWith("grn", "G1");
  });

  it("reads again when the page reloads its document", async () => {
    const { redraw } = draw({ type: "dc", id: "D1", status: "issued", refreshKey: 1 });
    await waitFor(() => expect(fetchDocLinks).toHaveBeenCalledTimes(1));
    redraw({ type: "dc", id: "D1", status: "issued", refreshKey: 1 });
    redraw({ type: "dc", id: "D1", status: "partially_returned", refreshKey: 2 });
    await waitFor(() => expect(fetchDocLinks).toHaveBeenCalledTimes(2));
    expect(fetchDocStockEntries).toHaveBeenCalledTimes(2);
  });

  it("a PO never asks for stock entries", async () => {
    draw({ type: "po", id: "P1", status: "issued" });
    await screen.findByText("No GRN has been made against this PO yet.");
    expect(fetchDocStockEntries).not.toHaveBeenCalled();
    expect(screen.queryByRole("link", { name: "Open the full trail" })).toBeNull();
  });

  it("offers the full trail only to a login that may open the Trace page", async () => {
    const first = draw({ type: "grn", id: "G1", status: "closed" });
    expect(await screen.findByRole("link", { name: "Open the full trail" })).toHaveAttribute("href", "/trace?type=grn&id=G1");
    first.unmount();
    role = "inward_team";
    draw({ type: "grn", id: "G1", status: "closed" });
    await screen.findByText("No stock entry has been posted against this GRN.");
    expect(screen.queryByRole("link", { name: "Open the full trail" })).toBeNull();
  });

  it("shows a failed read as a failure, not as nothing", async () => {
    fetchDocStockEntries.mockRejectedValue(new Error("permission denied for table stock_ledger"));
    draw({ type: "grn", id: "G1", status: "closed" });
    expect((await screen.findByRole("alert")).textContent).toContain("permission denied for table stock_ledger");
  });
});
