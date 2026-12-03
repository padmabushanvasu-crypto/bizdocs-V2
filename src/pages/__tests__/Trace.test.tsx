import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const find = vi.fn();
const trace = vi.fn();
vi.mock("@/lib/trace-api", () => ({
  findTraceDocuments: (...a: unknown[]) => find(...a),
  fetchTrace: (...a: unknown[]) => trace(...a),
}));

import Trace from "@/pages/Trace";

const node = (kind: string, title: string, lines: string[] = [], children: unknown[] = [], href?: string) =>
  ({ key: `${kind}-${title}`, kind, title, lines, children, href });

const RESULT = {
  start: { type: "grn", number: "GRN-1", id: "G1" },
  header: node("grn", "GRN-1", ["20-Nov-2026 · Supplier S · Closed"], [], "/grn/G1"),
  cameFrom: [node("po", "PO-1", ["Supplier: Supplier S"], [], "/purchase-orders/P1")],
  wentTo: [node("use", "ITEM-1 · Test gear", ["Received 100 NOS"], [
    node("store", "Posted to Store", ["40 NOS"]),
    node("dc", "DC-1", ["60 NOS drawn from this GRN line"], [node("pending", "Still out at Vendor A", ["10 NOS"])], "/delivery-challans/D1"),
  ])],
  gaps: ["Material posted to Store joins free stock, which is not tracked by lot. A trail cannot continue through Store."],
  truncated: false,
};

function renderPage(url = "/trace") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <Trace />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("Trace page", () => {
  beforeEach(() => {
    find.mockReset();
    trace.mockReset();
    find.mockResolvedValue([{ type: "grn", id: "G1", number: "GRN-1", date: "2026-11-20", party: "Supplier S" }]);
    trace.mockResolvedValue(RESULT);
  });

  it("makes no reads until a number is entered", () => {
    renderPage();
    expect(find).not.toHaveBeenCalled();
    expect(trace).not.toHaveBeenCalled();
  });

  it("traces the document typed in and shows both directions and the gaps", async () => {
    renderPage();
    fireEvent.change(screen.getByLabelText("Document number"), { target: { value: "GRN-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Trace" }));
    const from = await screen.findByRole("region", { name: "Came from" });
    expect(find).toHaveBeenCalledWith("grn", "GRN-1");
    expect(trace).toHaveBeenCalledWith("grn", "G1");
    expect(within(from).getByRole("link", { name: "PO-1" })).toHaveAttribute("href", "/purchase-orders/P1");
    const to = screen.getByRole("region", { name: "Went to" });
    expect(within(to).getByText("Posted to Store")).toBeInTheDocument();
    expect(within(to).getByRole("link", { name: "DC-1" })).toHaveAttribute("href", "/delivery-challans/D1");
    expect(within(to).getByText("Still out at Vendor A")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Where the trail stops" })).getByText(/not tracked by lot/)).toBeInTheDocument();
  });

  it("searches DCs when DC is chosen", async () => {
    find.mockResolvedValue([{ type: "dc", id: "D1", number: "DC-1", date: null, party: "Vendor A" }]);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "DC" }));
    fireEvent.change(screen.getByLabelText("Document number"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Trace" }));
    await screen.findByRole("region", { name: "Went to" });
    expect(find).toHaveBeenCalledWith("dc", "1");
    expect(trace).toHaveBeenCalledWith("dc", "D1");
  });

  it("asks which one when several documents match, and does not guess", async () => {
    find.mockResolvedValue([
      { type: "grn", id: "G1", number: "GRN-26-27/14", date: "2026-11-20", party: "Supplier S" },
      { type: "grn", id: "G2", number: "GRN-25-26/14", date: "2025-11-20", party: "Supplier T" },
    ]);
    renderPage("/trace?type=grn&number=14");
    await screen.findByText(/2 documents end with/);
    expect(trace).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "GRN-25-26/14" }));
    await screen.findByRole("region", { name: "Went to" });
    expect(trace).toHaveBeenCalledWith("grn", "G2");
  });

  it("says when nothing matches", async () => {
    find.mockResolvedValue([]);
    renderPage("/trace?type=dc&number=nope");
    expect(await screen.findByText(/No DC found with number/)).toBeInTheDocument();
    expect(trace).not.toHaveBeenCalled();
  });

  it("shows the error instead of an empty trail", async () => {
    trace.mockRejectedValue(new Error("Could not read GRN lines: permission denied"));
    renderPage("/trace?type=grn&number=GRN-1");
    expect((await screen.findByRole("alert")).textContent).toContain("permission denied");
    expect(screen.queryByRole("region", { name: "Went to" })).toBeNull();
  });
});
