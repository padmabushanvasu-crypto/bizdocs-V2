import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, within, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { createFakeSupabase, hasCall, WRITE_METHODS } from "@/test/fake-supabase";

// New layout for stock alerts (?newux=on). It must be off by default, show the
// same rows and the same actions as the table, make no write, and fall back to
// the table if it ever fails to draw.

const COMPANY = "company-1";

const DATA: Record<string, unknown[]> = {
  stock_alerts: [
    {
      id: "item-1", company_id: COMPANY, item_code: "ITEM-1", description: "TEST PIVOT", item_type: "component",
      min_stock: 50, aimed_stock: 80, stock_free: 12, effective_stock: 12, shortage: 38,
      on_order_qty: 0, net_shortage: 38, severity: "low", suggested_reorder_qty: 68,
    },
    {
      id: "item-2", company_id: COMPANY, item_code: "SUB-2", description: "TEST GEAR BOX", item_type: "sub_assembly",
      min_stock: 5, aimed_stock: 0, stock_free: -2, effective_stock: -2, shortage: 7,
      on_order_qty: 0, net_shortage: 7, severity: "negative", suggested_reorder_qty: 7,
    },
    {
      id: "item-3", company_id: COMPANY, item_code: "RM-3", description: "TEST ROD", item_type: "raw_material",
      min_stock: 300, aimed_stock: 0, stock_free: 182.5, effective_stock: 182.5, shortage: 117.5,
      on_order_qty: 240, net_shortage: 0, severity: "covered_by_po", suggested_reorder_qty: 0,
    },
  ],
  items: [
    { id: "item-1", unit: "NOS", aimed_stock: 80, stock_free: 12 },
    { id: "item-2", unit: "NOS", aimed_stock: 0, stock_free: -2 },
    { id: "item-3", unit: "KGS", aimed_stock: 0, stock_free: 182.5 },
  ],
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
let breakTrack = false;

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => fake.client.from(table),
    rpc: (name: string) => fake.client.rpc(name),
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
  },
}));
vi.mock("@/lib/auth-helpers", () => ({ getCompanyId: vi.fn(async () => COMPANY) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@sentry/react", () => ({ captureException: vi.fn() }));
vi.mock("@/components/ItemFlowBody", async (orig) => {
  const real = await orig<typeof import("@/components/ItemFlowBody")>();
  return {
    ItemFlowBody: (props: Parameters<typeof real.ItemFlowBody>[0]) => {
      if (breakTrack) throw new Error("boom");
      return real.ItemFlowBody(props);
    },
  };
});

import { StockAlertsBoard } from "@/components/StockAlertsBoard";

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname}|{JSON.stringify(loc.state)}</div>;
}

function renderBoard(fullHeight = true, url = "/reorder") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/reorder" element={<StockAlertsBoard companyId={COMPANY} fullHeight={fullHeight} />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function setWide(wide: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: wide, media: query, onchange: null,
    addListener: () => {}, removeListener: () => {},
    addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

const headerTexts = () => screen.getAllByRole("columnheader").map((h) => h.textContent);
const OLD_HEADERS = [
  "Item Code", "Item Name", "Type", "Category", "Severity", "Current Stock", "Min Stock",
  "Aimed Qty", "Shortage", "Suggested Reorder", "On Order", "Action", "PO No.",
];

describe("StockAlertsBoard — new layout", () => {
  const original = window.matchMedia;
  beforeEach(() => {
    localStorage.clear();
    breakTrack = false;
    setWide(true);
    fake = createFakeSupabase((q) => ({ data: DATA[q.table] ?? [] }));
  });
  afterEach(() => {
    window.matchMedia = original;
    vi.restoreAllMocks();
  });

  it("is on by default", async () => {
    renderBoard(true);
    await screen.findByText("TEST PIVOT");
    expect(headerTexts()).toEqual(["Item", "Short by", "Process flow", "What to do"]);
  });

  it("when turned off, the table is exactly as before", async () => {
    localStorage.setItem("bizdocs_flag_newux", "off");
    renderBoard();
    await screen.findByText("TEST PIVOT");
    expect(headerTexts()).toEqual(OLD_HEADERS);
    expect(screen.queryByTestId("alerts-flow-view")).toBeNull();
    expect(fake.queries.map((q) => q.table)).not.toContain("bom_processing_routes");
  });

  it("stays off on the dashboard copy even with the switch on", async () => {
    localStorage.setItem("bizdocs_flag_newux", "on");
    renderBoard(false);
    await screen.findByText("TEST PIVOT");
    expect(headerTexts()).toEqual(OLD_HEADERS);
    expect(screen.queryByTestId("alerts-flow-view")).toBeNull();
    expect(fake.queries.map((q) => q.table)).not.toContain("bom_processing_routes");
  });

  it("with the switch on, shows four columns and the same rows", async () => {
    renderBoard(true, "/reorder?newux=on");
    await screen.findByText("TEST PIVOT");
    expect(headerTexts()).toEqual(["Item", "Short by", "Process flow", "What to do"]);
    expect(screen.getByText("TEST GEAR BOX")).toBeInTheDocument();
    // Covered-by-PO rows stay folded, as in the table.
    expect(screen.queryByText("TEST ROD")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Show 1 item covered by an open PO/ }));
    expect(screen.getByText("TEST ROD")).toBeInTheDocument();
  });

  it("shows each row's own numbers as recorded, and flags a negative balance for a count", async () => {
    localStorage.setItem("bizdocs_flag_newux", "on");
    renderBoard();
    const row1 = (await screen.findByText("TEST PIVOT")).closest('[role="row"]') as HTMLElement;
    await within(row1).findByText("38 NOS");
    expect(within(row1).getByText("12 free · min 50")).toBeInTheDocument();
    const row2 = screen.getByText("TEST GEAR BOX").closest('[role="row"]') as HTMLElement;
    expect(within(row2).getByText("-2 free · min 5")).toBeInTheDocument();
    expect(within(row2).getByText(/Count Required/)).toBeInTheDocument();
    expect(within(row1).queryByText(/Count Required/)).toBeNull();
  });

  it("the fixed panel shows the first row, then whichever item is picked", async () => {
    localStorage.setItem("bizdocs_flag_newux", "on");
    renderBoard();
    const panel = await screen.findByRole("complementary", { name: "Process flow for the selected item" });
    // Nothing picked yet: the panel shows the first row on the board.
    await screen.findByText("TEST PIVOT");
    const firstRow = screen.getAllByRole("row")[1];
    expect(firstRow).toHaveAttribute("aria-selected", "true");
    const firstCode = firstRow.querySelector(".font-mono")?.textContent ?? "";
    expect(within(panel).getByRole("heading").textContent).toContain(firstCode);

    fireEvent.click(screen.getByRole("button", { name: /ITEM-1 TEST PIVOT\. Show process flow\./ }));
    await within(panel).findByText("5. Turning - CNC");
    expect(within(panel).getByText("7. DRILLING")).toBeInTheDocument();
    expect(within(panel).getByText("12 NOS in Store")).toBeInTheDocument();
    expect(within(panel).getByRole("link", { name: "Open DC" })).toHaveAttribute("href", "/delivery-challans/dc-1");
    // The numbers the table used to show are all still here.
    expect(within(panel).getByText("Suggested reorder").nextSibling?.textContent).toBe("68 NOS");
    expect(within(panel).getByText("Aimed qty").nextSibling?.textContent).toBe("80 NOS");
    expect(within(panel).getByText("Min stock").nextSibling?.textContent).toBe("50 NOS");

    fireEvent.click(screen.getByRole("button", { name: /SUB-2 TEST GEAR BOX\. Show process flow\./ }));
    await within(panel).findByText("Sub-Assembly work order");
    expect(within(panel).getByText("-2 NOS in Store")).toBeInTheDocument();
    expect(within(panel).queryByText("5. Turning - CNC")).toBeNull();
  });

  it("on a narrow screen there is no fixed panel; picking an item opens the sheet", async () => {
    setWide(false);
    localStorage.setItem("bizdocs_flag_newux", "on");
    renderBoard();
    await screen.findByText("TEST PIVOT");
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(screen.queryByText("5. Turning - CNC")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /ITEM-1 TEST PIVOT\. Show process flow\./ }));
    await screen.findByText("5. Turning - CNC");
    expect(screen.getByText("Suggested reorder")).toBeInTheDocument();
  });

  // Dec 2026: Raise PO pre-fills the "Suggested reorder" figure (up to aimed qty), not the bare shortage.
  it("Raise PO is the board's own action and carries the same details as the table", async () => {
    localStorage.setItem("bizdocs_flag_newux", "on");
    renderBoard();
    const row1 = (await screen.findByText("TEST PIVOT")).closest('[role="row"]') as HTMLElement;
    fireEvent.click(within(row1).getByRole("button", { name: "Raise PO" }));
    const where = await screen.findByTestId("where");
    expect(where.textContent).toBe(
      '/purchase-orders/new|{"prefill_items":[{"item_id":"item-1","description":"TEST PIVOT","qty":68,"unit":"NOS"}]}'
    );
  });

  it("Start Production opens the board's own work order dialog", async () => {
    localStorage.setItem("bizdocs_flag_newux", "on");
    renderBoard();
    const row2 = (await screen.findByText("TEST GEAR BOX")).closest('[role="row"]') as HTMLElement;
    fireEvent.click(within(row2).getByRole("button", { name: "Start Production" }));
    await screen.findByRole("dialog");
    expect(screen.getByRole("button", { name: "Raise Work Order" })).toBeInTheDocument();
  });

  it("the filter pills still work", async () => {
    localStorage.setItem("bizdocs_flag_newux", "on");
    renderBoard();
    await screen.findByText("TEST PIVOT");
    fireEvent.click(screen.getByRole("button", { name: /PO Raised \(/ }));
    await waitFor(() => expect(screen.queryByText("TEST PIVOT")).toBeNull());
  });

  it("makes no write and no RPC call", async () => {
    localStorage.setItem("bizdocs_flag_newux", "on");
    renderBoard();
    await screen.findByText(/Next after return: DRILLING\./);
    expect(fake.rpcCalls).toEqual([]);
    for (const q of fake.queries) for (const m of WRITE_METHODS) expect(hasCall(q, m), `${q.table}.${m}`).toBe(false);
  });

  it("if the new layout fails to draw, the old table comes back with its actions", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    breakTrack = true;
    localStorage.setItem("bizdocs_flag_newux", "on");
    renderBoard();
    await screen.findByRole("note");
    expect(screen.getByRole("note").textContent).toContain("new stock alerts layout panel could not be shown");
    await waitFor(() => expect(headerTexts()).toContain("Item Code"));
    expect(screen.getByText("TEST PIVOT")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Raise PO" })).toBeInTheDocument();
  });
});
