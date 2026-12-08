import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type { QueueRow } from "@/lib/work-queue-api";

let role: string | null = "admin";
const row = (doc: string, href: string, over: Partial<QueueRow> = {}): QueueRow => ({
  key: doc, doc, href, party: "Vendor A", detail: "Test gear", waiting: "3 days", status: null, late: false, next: "Open", ...over,
});
const api = {
  fetchGrnQueues: vi.fn(),
  fetchPoQueue: vi.fn(),
  fetchDcQueue: vi.fn(),
  fetchWorkOrderQueue: vi.fn(),
  fetchAlertQueue: vi.fn(),
};

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ role }) }));
vi.mock("@/lib/auth-helpers", () => ({ getCompanyId: vi.fn(async () => "company-1") }));
vi.mock("@/lib/work-queue-api", () => ({
  PO_PENDING_STATUSES: ["pending_approval", "approved", "issued", "partially_received"],
  fetchGrnQueues: (...a: unknown[]) => api.fetchGrnQueues(...a),
  fetchPoQueue: (...a: unknown[]) => api.fetchPoQueue(...a),
  fetchDcQueue: (...a: unknown[]) => api.fetchDcQueue(...a),
  fetchWorkOrderQueue: (...a: unknown[]) => api.fetchWorkOrderQueue(...a),
  fetchAlertQueue: (...a: unknown[]) => api.fetchAlertQueue(...a),
}));

import WorkQueue from "@/pages/WorkQueue";
import { QUEUE_ROW_CAP } from "@/components/WorkQueueTable";

function draw(url = "/") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <WorkQueue />
      </MemoryRouter>
    </QueryClientProvider>
  );
}
const tabNames = () => screen.getAllByRole("tab").map((t) => t.textContent?.replace(/\d+|…|!/g, "").trim());
const panel = () => screen.getByRole("tabpanel");

describe("WorkQueue", () => {
  beforeEach(() => {
    role = "admin";
    api.fetchGrnQueues.mockReset().mockResolvedValue({
      qc_pending: [row("GRN-3", "/grn/G3", { status: { kind: "grn", value: "quality_pending" }, next: "QC pending" })],
      store_pending: [row("GRN-2", "/grn/G2", { status: { kind: "grn", value: "awaiting_store" }, next: "Post to Store" })],
    });
    api.fetchPoQueue.mockReset().mockResolvedValue([row("PO-1", "/purchase-orders/P1", { next: "Record receipt" })]);
    api.fetchDcQueue.mockReset().mockResolvedValue([
      row("DC-2", "/delivery-challans/D2", { waiting: "Due 28-Nov-2026 · 5 days late", late: true, status: { kind: "dc", value: "partially_returned" }, next: "Record return" }),
    ]);
    api.fetchWorkOrderQueue.mockReset().mockResolvedValue([row("SA-WO-1", "/sub-assembly-work-orders", { status: { kind: "wo", value: "pending_materials" }, next: "Open work order" })]);
    api.fetchAlertQueue.mockReset().mockResolvedValue([row("230043", "/reorder-intelligence", { chip: { tone: "problem", label: "Negative stock" }, next: "See process flow" })]);
  });

  it("admin sees every tab, one table at a time, with counts", async () => {
    draw();
    await screen.findByRole("link", { name: "GRN-3" });
    expect(tabNames()).toEqual(["Waiting for QC", "Waiting for Store", "DCs to receive back", "POs pending", "Open work orders", "Stock alerts"]);
    expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
    expect(screen.getByRole("tab", { name: /Waiting for QC/ })).toHaveAttribute("aria-selected", "true");
    expect(within(panel()).queryByText("DC-2")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Work queue · Admin");
    expect(screen.getByRole("link", { name: "Old dashboard" })).toHaveAttribute("href", "/dashboard");
  });

  it("each row opens the existing page, and Next step names the page's own action", async () => {
    draw();
    fireEvent.click(await screen.findByRole("tab", { name: /DCs to receive back/ }));
    const p = panel();
    await within(p).findByRole("link", { name: "DC-2" });
    expect(within(p).getByRole("link", { name: "DC-2" })).toHaveAttribute("href", "/delivery-challans/D2");
    expect(within(p).getByRole("link", { name: "Record return →" })).toHaveAttribute("href", "/delivery-challans/D2");
    expect(within(p).getByText("Late")).toBeInTheDocument();
    expect(within(p).getByText("Partially returned")).toBeInTheDocument();
  });

  it("opens the tab named in the address", async () => {
    draw("/?tab=alerts");
    const p = panel();
    await within(p).findByRole("link", { name: "230043" });
    expect(within(p).getByText("Negative stock")).toBeInTheDocument();
    expect(within(p).getByRole("columnheader", { name: "Item" })).toBeInTheDocument();
  });

  it("has no button that changes anything: tabs and Refresh only", async () => {
    draw();
    await screen.findByRole("link", { name: "GRN-3" });
    const buttons = screen.getAllByRole("button").filter((b) => b.getAttribute("role") !== "tab");
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(["Refresh"]);
  });

  it("asks for approval-aware next steps only for a login that can approve", async () => {
    draw();
    await screen.findByRole("link", { name: "GRN-3" });
    expect(api.fetchPoQueue.mock.calls[0][1]).toEqual(["pending_approval", "approved", "issued", "partially_received"]);
    expect(api.fetchPoQueue.mock.calls[0][2]).toBe(true);
  });

  it("storekeeper sees only the store tab, and its rows open the queue page it already uses", async () => {
    role = "storekeeper";
    api.fetchGrnQueues.mockResolvedValue({ qc_pending: [], store_pending: [row("GRN-2", "/grn/G2", { next: "Post to Store" })] });
    draw();
    const link = await screen.findByRole("link", { name: "GRN-2" });
    expect(tabNames()).toEqual(["Waiting for Store"]);
    expect(link).toHaveAttribute("href", "/storekeeper-queue");
    expect(api.fetchPoQueue).not.toHaveBeenCalled();
    expect(api.fetchDcQueue).not.toHaveBeenCalled();
    expect(api.fetchWorkOrderQueue).not.toHaveBeenCalled();
    expect(api.fetchAlertQueue).not.toHaveBeenCalled();
  });

  it("purchase team: no work orders tab, and PO next steps are asked without approval", async () => {
    role = "purchase_team";
    draw();
    await screen.findByRole("link", { name: "GRN-3" });
    expect(tabNames()).toEqual(["Waiting for QC", "Waiting for Store", "DCs to receive back", "POs pending", "Stock alerts"]);
    expect(api.fetchPoQueue.mock.calls[0][2]).toBe(false);
  });

  it("assembly team sees its work orders, of the types it may open", async () => {
    role = "assembly_team";
    draw();
    await screen.findByRole("tab", { name: /Open work orders/ });
    expect(api.fetchWorkOrderQueue.mock.calls[0][1]).toEqual(["sub_assembly", "finished_good"]);
  });

  it("a login with no role sees no queue and reads nothing", async () => {
    role = null;
    draw();
    await screen.findByText(/There is no queue for this login/);
    expect(api.fetchGrnQueues).not.toHaveBeenCalled();
  });

  it("one list failing is shown as a failure on its tab; the other tabs still work", async () => {
    api.fetchDcQueue.mockRejectedValue(new Error("permission denied for table delivery_challans"));
    draw("/?tab=dc");
    await waitFor(() => expect(within(panel()).getByRole("alert").textContent).toContain("permission denied for table delivery_challans"));
    expect(within(panel()).queryByText("Nothing waiting.")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /POs pending/ }));
    await within(panel()).findByRole("link", { name: "PO-1" });
  });

  it("an empty list says nothing is waiting", async () => {
    api.fetchDcQueue.mockResolvedValue([]);
    draw("/?tab=dc");
    await within(panel()).findByText("Nothing waiting.");
  });

  it("a long list shows the first rows, says how many there are, and links to the full list", async () => {
    api.fetchDcQueue.mockResolvedValue(Array.from({ length: QUEUE_ROW_CAP + 70 }, (_, i) => row(`DC-${i}`, `/delivery-challans/${i}`)));
    draw("/?tab=dc");
    await within(panel()).findByText(`Showing the first ${QUEUE_ROW_CAP} of ${QUEUE_ROW_CAP + 70}.`, { exact: false });
    expect(within(panel()).getAllByRole("row")).toHaveLength(QUEUE_ROW_CAP + 1);
    expect(within(panel()).getByRole("link", { name: "Open DC / Job Work Orders" })).toHaveAttribute("href", "/delivery-challans");
  });
});
