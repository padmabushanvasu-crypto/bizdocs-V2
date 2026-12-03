import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type { QueueRow } from "@/lib/work-queue-api";

let role: string | null = "admin";
const row = (doc: string, href: string, over: Partial<QueueRow> = {}): QueueRow => ({
  key: doc, doc, href, party: "Vendor A", detail: "Test gear", waiting: "3 days", status: null, late: false, ...over,
});
const api = {
  fetchGrnQueues: vi.fn(),
  fetchPoQueue: vi.fn(),
  fetchDcQueue: vi.fn(),
  fetchAlertCount: vi.fn(),
};

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ role }) }));
vi.mock("@/lib/auth-helpers", () => ({ getCompanyId: vi.fn(async () => "company-1") }));
vi.mock("@/lib/work-queue-api", () => ({
  PO_RECEIVABLE_STATUSES: ["approved", "issued", "partially_received"],
  fetchGrnQueues: (...a: unknown[]) => api.fetchGrnQueues(...a),
  fetchPoQueue: (...a: unknown[]) => api.fetchPoQueue(...a),
  fetchDcQueue: (...a: unknown[]) => api.fetchDcQueue(...a),
  fetchAlertCount: (...a: unknown[]) => api.fetchAlertCount(...a),
}));

import WorkQueue from "@/pages/WorkQueue";
import { QUEUE_ROW_CAP } from "@/components/WorkQueueSection";

function draw() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <WorkQueue />
      </MemoryRouter>
    </QueryClientProvider>
  );
}
const sections = () => screen.getAllByRole("region").map((s) => s.getAttribute("aria-label"));

describe("WorkQueue", () => {
  beforeEach(() => {
    role = "admin";
    api.fetchGrnQueues.mockReset().mockResolvedValue({
      qc_pending: [row("GRN-3", "/grn/G3", { status: { kind: "grn", value: "quality_pending" } })],
      store_pending: [row("GRN-2", "/grn/G2", { status: { kind: "grn", value: "awaiting_store" } })],
    });
    api.fetchPoQueue.mockReset().mockImplementation(async (_c: string, statuses: string[]) =>
      statuses.includes("pending_approval") ? [row("PO-3", "/purchase-orders/P3")] : [row("PO-1", "/purchase-orders/P1")]
    );
    api.fetchDcQueue.mockReset().mockResolvedValue([row("DC-2", "/delivery-challans/D2", { waiting: "Due 28-Nov-2026 · 5 days late", late: true, status: { kind: "dc", value: "partially_returned" } })]);
    api.fetchAlertCount.mockReset().mockResolvedValue(260);
  });

  it("admin sees every section, and each row opens the existing page for that document", async () => {
    draw();
    await screen.findByRole("link", { name: "DC-2" });
    expect(sections()).toEqual([
      "Waiting for QC", "Waiting for Store", "POs waiting for approval", "Open POs, material to come", "Out at job workers", "Below minimum stock",
    ]);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Work queue · Admin");
    expect(screen.getByRole("link", { name: "GRN-3" })).toHaveAttribute("href", "/grn/G3");
    expect(screen.getByRole("link", { name: "GRN-2" })).toHaveAttribute("href", "/grn/G2");
    expect(screen.getByRole("link", { name: "PO-1" })).toHaveAttribute("href", "/purchase-orders/P1");
    const dc = screen.getByRole("region", { name: "Out at job workers" });
    expect(within(dc).getByText("Late")).toBeInTheDocument();
    expect(within(dc).getByText("Partially returned")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Below minimum stock" })).getByText("260")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Old dashboard" })).toHaveAttribute("href", "/dashboard");
  });

  it("has one button, Refresh, and it changes nothing", async () => {
    draw();
    await screen.findByRole("link", { name: "DC-2" });
    expect(screen.getAllByRole("button").map((b) => b.textContent?.trim())).toEqual(["Refresh"]);
  });

  it("storekeeper sees only the store queue, and its rows open the store queue page it already uses", async () => {
    role = "storekeeper";
    draw();
    const link = await screen.findByRole("link", { name: "GRN-2" });
    expect(sections()).toEqual(["Waiting for Store"]);
    expect(link).toHaveAttribute("href", "/storekeeper-queue");
    expect(api.fetchPoQueue).not.toHaveBeenCalled();
    expect(api.fetchDcQueue).not.toHaveBeenCalled();
    expect(api.fetchAlertCount).not.toHaveBeenCalled();
  });

  it("purchase team sees its sections but not PO approval", async () => {
    role = "purchase_team";
    draw();
    await screen.findByRole("link", { name: "PO-1" });
    expect(sections()).toEqual(["Waiting for QC", "Waiting for Store", "Open POs, material to come", "Out at job workers", "Below minimum stock"]);
    expect(api.fetchPoQueue).toHaveBeenCalledTimes(1);
    expect(api.fetchPoQueue.mock.calls[0][1]).toEqual(["approved", "issued", "partially_received"]);
  });

  it("QC team sees the two GRN queues only", async () => {
    role = "qc_team";
    draw();
    await screen.findByRole("link", { name: "GRN-3" });
    expect(sections()).toEqual(["Waiting for QC", "Waiting for Store"]);
  });

  it("a login with no role sees no queue and reads nothing", async () => {
    role = null;
    draw();
    await screen.findByText(/There is no queue for this login/);
    expect(api.fetchGrnQueues).not.toHaveBeenCalled();
  });

  it("one list failing is shown as a failure there; the other lists still show", async () => {
    api.fetchDcQueue.mockRejectedValue(new Error("permission denied for table delivery_challans"));
    draw();
    await screen.findByRole("link", { name: "PO-1" });
    const dc = screen.getByRole("region", { name: "Out at job workers" });
    await waitFor(() => expect(within(dc).getByRole("alert").textContent).toContain("permission denied for table delivery_challans"));
    expect(within(dc).queryByText("Nothing waiting.")).toBeNull();
    expect(screen.getByRole("link", { name: "GRN-2" })).toBeInTheDocument();
  });

  it("an empty list says nothing is waiting", async () => {
    api.fetchDcQueue.mockResolvedValue([]);
    draw();
    const dc = await screen.findByRole("region", { name: "Out at job workers" });
    await within(dc).findByText("Nothing waiting.");
  });

  it("a long list shows the first rows, says how many there are, and links to the full list", async () => {
    api.fetchDcQueue.mockResolvedValue(Array.from({ length: QUEUE_ROW_CAP + 70 }, (_, i) => row(`DC-${i}`, `/delivery-challans/${i}`)));
    draw();
    const dc = await screen.findByRole("region", { name: "Out at job workers" });
    await within(dc).findByText(`Showing the first ${QUEUE_ROW_CAP} of ${QUEUE_ROW_CAP + 70}.`, { exact: false });
    expect(within(dc).getAllByRole("row")).toHaveLength(QUEUE_ROW_CAP + 1);
    expect(within(dc).getByRole("link", { name: "Open DC / Job Work Orders" })).toHaveAttribute("href", "/delivery-challans");
  });
});
