import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { createFakeSupabase, hasCall, WRITE_METHODS } from "@/test/fake-supabase";

// The process-flow column must be inert by default: with the switch off the
// Reorder Alerts board renders exactly as before and makes none of the new
// reads. With it on (full-height page only) the column and panel appear.

const COMPANY = "company-1";

const DATA: Record<string, unknown[]> = {
  stock_alerts: [
    {
      id: "item-1", company_id: COMPANY, item_code: "ITEM-1", description: "TEST PIVOT", item_type: "component",
      unit: "NOS", min_stock: 50, aimed_stock: 80, stock_free: 12, effective_stock: 12, shortage: 38,
      on_order_qty: 0, net_shortage: 38, severity: "low", suggested_reorder_qty: 68,
    },
  ],
  items: [{ id: "item-1", unit: "NOS", aimed_stock: 80, stock_free: 12 }],
  bom_processing_routes: [
    { id: "r1", item_id: "item-1", stage_number: 5, process_name: "Turning - CNC", stage_type: "external" },
    { id: "r2", item_id: "item-1", stage_number: 7, process_name: "DRILLING", stage_type: "external" },
  ],
  delivery_challans: [
    { id: "dc-1", dc_number: "DC-26-27/0602", party_name: "Vendor A", return_due_date: "2026-12-10", status: "issued" },
  ],
  dc_line_items: [
    { id: "l1", dc_id: "dc-1", item_id: "item-1", stage_number: 5, stage_name: "Turning - CNC", nature_of_process: "Turning - CNC", unit: "NOS" },
  ],
  v_dc_line_return_position: [{ dc_line_item_id: "l1", dc_id: "dc-1", pending_qty: 40 }],
};

let fake = createFakeSupabase(() => ({ data: [] }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => fake.client.from(table),
    rpc: (name: string) => fake.client.rpc(name),
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
  },
}));
vi.mock("@/lib/auth-helpers", () => ({ getCompanyId: vi.fn(async () => COMPANY) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import { StockAlertsBoard } from "@/components/StockAlertsBoard";

const NEW_READS = ["bom_processing_routes", "delivery_challans", "dc_line_items", "v_dc_line_return_position", "v_item_grn_held"];

function renderBoard(fullHeight: boolean) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <StockAlertsBoard companyId={COMPANY} fullHeight={fullHeight} />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const headerTexts = () => screen.getAllByRole("columnheader").map((h) => h.textContent);

describe("StockAlertsBoard — process-flow column", () => {
  beforeEach(() => {
    localStorage.clear();
    // These tests are about the old table; the new layout is on by default, so turn it off here.
    localStorage.setItem("bizdocs_flag_newux", "off");
    fake = createFakeSupabase((q) => ({ data: DATA[q.table] ?? [] }));
  });

  it("is off when both switches are off: same 12 columns, none of the new reads", async () => {
    renderBoard(true);
    await screen.findByText("TEST PIVOT");
    expect(headerTexts()).toEqual([
      "Item Code", "Item Name", "Type", "Category", "Severity", "Current Stock", "Min Stock",
      "Aimed Qty", "Shortage", "Suggested Reorder", "On Order", "Action", "PO No.",
    ]);
    expect(screen.queryByText("Process Flow")).toBeNull();
    const tables = fake.queries.map((q) => q.table);
    for (const t of NEW_READS) expect(tables, `${t} must not be read when off`).not.toContain(t);
  });

  it("stays off on the dashboard copy even when this browser has the switch on", async () => {
    localStorage.setItem("bizdocs_flag_itemflow", "on");
    renderBoard(false);
    await screen.findByText("TEST PIVOT");
    expect(screen.queryByText("Process Flow")).toBeNull();
    const tables = fake.queries.map((q) => q.table);
    for (const t of NEW_READS) expect(tables).not.toContain(t);
  });

  it("when switched on, adds one column after On Order and keeps every other column", async () => {
    localStorage.setItem("bizdocs_flag_itemflow", "on");
    renderBoard(true);
    await screen.findByText("TEST PIVOT");
    expect(headerTexts()).toEqual([
      "Item Code", "Item Name", "Type", "Category", "Severity", "Current Stock", "Min Stock",
      "Aimed Qty", "Shortage", "Suggested Reorder", "On Order", "Process Flow", "Action", "PO No.",
    ]);
    await screen.findByText(/40 NOS out on DC-26-27\/0602 for Turning - CNC at Vendor A, due back 10 Dec\. Next after return: DRILLING\./);
  });

  it("opens the full route panel from the row", async () => {
    localStorage.setItem("bizdocs_flag_itemflow", "on");
    renderBoard(true);
    const track = await screen.findByRole("button", { name: /Process flow for ITEM-1 TEST PIVOT/ });
    fireEvent.click(track);
    await screen.findByText("5. Turning - CNC");
    expect(screen.getByText("7. DRILLING")).toBeInTheDocument();
    expect(screen.getByText("12 NOS in Store")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open DC" })).toHaveAttribute("href", "/delivery-challans/dc-1");
  });

  it("makes no write and no RPC call with the switch on", async () => {
    localStorage.setItem("bizdocs_flag_itemflow", "on");
    renderBoard(true);
    await screen.findByText(/Next after return: DRILLING\./);
    expect(fake.rpcCalls).toEqual([]);
    for (const q of fake.queries) for (const m of WRITE_METHODS) expect(hasCall(q, m), `${q.table}.${m}`).toBe(false);
  });

  it("shows the error in the column, and leaves the rest of the board working, if a flow read fails", async () => {
    localStorage.setItem("bizdocs_flag_itemflow", "on");
    fake = createFakeSupabase((q) =>
      q.table === "bom_processing_routes"
        ? { data: null, error: { message: "permission denied for table bom_processing_routes" } }
        : { data: DATA[q.table] ?? [] }
    );
    renderBoard(true);
    await screen.findByText("TEST PIVOT");
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("permission denied"));
    expect(screen.getByRole("button", { name: "Raise PO" })).toBeInTheDocument();
  });
});
