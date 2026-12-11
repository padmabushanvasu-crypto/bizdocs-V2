import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { createFakeSupabase, hasCall, WRITE_METHODS } from "@/test/fake-supabase";

// Reorder Alerts streamlining (11 Dec 2026):
//  - the view's action_status decides PO Raised / In production / Needs Action
//  - a PO line only counts when it is linked to the item (no description match)
//  - a PO awaiting approval counts as raised
//  - Raise PO pre-fills the suggested qty in the item's own unit

const COMPANY = "company-1";

const base = {
  company_id: COMPANY, min_stock: 50, aimed_stock: 0, stock_free: 10, effective_stock: 10, shortage: 40,
  on_order_qty: 0, net_shortage: 40, severity: "low", suggested_reorder_qty: 40,
};

const VIEW_ROWS = [
  { ...base, id: "a", item_code: "A-1", description: "ALPHA", item_type: "bought_out", action_status: "needs_action",
    open_po_numbers: null, unit: "KGS", suggested_reorder_qty: 25.5 },
  { ...base, id: "b", item_code: "B-1", description: "BRAVO", item_type: "bought_out", action_status: "po_raised",
    open_po_numbers: "PO-26-27/900", po_awaiting_approval_qty: 40 },
  { ...base, id: "c", item_code: "C-1", description: "CHARLIE", item_type: "component", action_status: "in_production",
    open_po_numbers: null, at_vendor_qty: 300, suggested_reorder_qty: 0 },
];

// Old view (no action_status): fallback detection. "3MM" appears in another
// item's PO description; that must NOT mark it raised.
const OLD_VIEW_ROWS = [
  { ...base, id: "d", item_code: "3MM", description: "DELTA", item_type: "bought_out" },
  { ...base, id: "e", item_code: "E-1", description: "ECHO", item_type: "bought_out" },
];

let data: Record<string, unknown[]> = {};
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
vi.mock("@sentry/react", () => ({ captureException: vi.fn() }));

import { StockAlertsBoard } from "@/components/StockAlertsBoard";

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname + "|" + JSON.stringify(loc.state)}</div>;
}

function renderBoard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/reorder"]}>
        <Routes>
          <Route path="/reorder" element={<StockAlertsBoard companyId={COMPANY} fullHeight />} />
          <Route path="/purchase-orders/new" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const rowOf = async (text: string) => (await screen.findByText(text)).closest('[role="row"]') as HTMLElement;

describe("StockAlertsBoard — streamlined action status", () => {
  const original = window.matchMedia;
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("bizdocs_flag_newux", "on");
    window.matchMedia = ((query: string) => ({
      matches: true, media: query, onchange: null,
      addListener: () => {}, removeListener: () => {},
      addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    fake = createFakeSupabase((q) => ({ data: data[q.table] ?? [] }));
  });
  afterEach(() => {
    window.matchMedia = original;
    vi.restoreAllMocks();
  });

  it("the view's action status decides the row's status", async () => {
    data = { stock_alerts: VIEW_ROWS, items: [], purchase_orders: [], po_line_items: [] };
    renderBoard();
    expect(within(await rowOf("ALPHA")).getByRole("button", { name: "Raise PO" })).toBeInTheDocument();
    expect(within(await rowOf("BRAVO")).getByText("PO Raised")).toBeInTheDocument();
    expect(within(await rowOf("CHARLIE")).getByText("In Production")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Needs Action \(1\)/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /PO Raised \(1\)/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /In production \(1\)/ })).toBeInTheDocument();
  });

  it("Raise PO pre-fills the suggested qty in the item's own unit", async () => {
    data = { stock_alerts: VIEW_ROWS, items: [], purchase_orders: [], po_line_items: [] };
    renderBoard();
    fireEvent.click(within(await rowOf("ALPHA")).getByRole("button", { name: "Raise PO" }));
    expect((await screen.findByTestId("where")).textContent).toBe(
      '/purchase-orders/new|{"prefill_items":[{"item_id":"a","description":"ALPHA","qty":26,"unit":"KGS"}]}'
    );
  });

  it("old view: a code inside another item's PO description does not count; a linked PO awaiting approval does", async () => {
    data = {
      stock_alerts: OLD_VIEW_ROWS,
      items: [],
      purchase_orders: [
        { id: "po1", po_number: "PO-1" },
        { id: "po2", po_number: "PO-2" },
      ],
      po_line_items: [
        { po_id: "po1", item_id: "other", description: "GLAND PLATE (3MM THICK)", quantity: 5, received_quantity: 0, pending_quantity: 5 },
        { po_id: "po2", item_id: "e", description: "ECHO", quantity: 40, received_quantity: 0, pending_quantity: 40 },
      ],
    };
    renderBoard();
    expect(within(await rowOf("DELTA")).getByRole("button", { name: "Raise PO" })).toBeInTheDocument();
    expect(within(await rowOf("ECHO")).getByText("PO Raised")).toBeInTheDocument();
    const poQuery = fake.queries.find((q) => q.table === "purchase_orders");
    const statusCall = poQuery?.calls.find((c) => c.method === "in" && c.args[0] === "status");
    expect(statusCall?.args[1]).toContain("pending_approval");
  });

  it("makes no write", async () => {
    data = { stock_alerts: VIEW_ROWS, items: [], purchase_orders: [], po_line_items: [] };
    renderBoard();
    await screen.findByText("ALPHA");
    for (const q of fake.queries) for (const m of WRITE_METHODS) expect(hasCall(q, m), `${q.table}.${m}`).toBe(false);
  });
});
