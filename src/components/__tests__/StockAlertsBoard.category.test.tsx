import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { createFakeSupabase, hasCall, WRITE_METHODS } from "@/test/fake-supabase";

// Procurement category on Reorder Alerts: shown on each row (both layouts),
// a pill row filters by it, the default shows every row, and nothing is written.

const COMPANY = "company-1";

const DATA: Record<string, unknown[]> = {
  stock_alerts: [
    {
      id: "item-1", company_id: COMPANY, item_code: "ITEM-1", description: "TEST PIVOT", item_type: "component",
      min_stock: 50, aimed_stock: 80, stock_free: 12, effective_stock: 12, shortage: 38,
      on_order_qty: 0, net_shortage: 38, severity: "low", suggested_reorder_qty: 68,
      procurement_category: ["RMP", "INN", "FINI"],
    },
    {
      id: "item-2", company_id: COMPANY, item_code: "BO-2", description: "TEST SPRING", item_type: "bought_out",
      min_stock: 100, aimed_stock: 0, stock_free: 0, effective_stock: 0, shortage: 100,
      on_order_qty: 0, net_shortage: 100, severity: "zero", suggested_reorder_qty: 100,
      procurement_category: ["DP"],
    },
    {
      id: "item-3", company_id: COMPANY, item_code: "BO-3", description: "TEST WASHER", item_type: "bought_out",
      min_stock: 10, aimed_stock: 0, stock_free: 4, effective_stock: 4, shortage: 6,
      on_order_qty: 0, net_shortage: 6, severity: "low", suggested_reorder_qty: 6,
      procurement_category: [],
    },
  ],
  items: [
    { id: "item-1", unit: "NOS", aimed_stock: 80, stock_free: 12 },
    { id: "item-2", unit: "NOS", aimed_stock: 0, stock_free: 0 },
    { id: "item-3", unit: "NOS", aimed_stock: 0, stock_free: 4 },
  ],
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
vi.mock("@sentry/react", () => ({ captureException: vi.fn() }));

import { StockAlertsBoard } from "@/components/StockAlertsBoard";

function renderBoard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/reorder"]}>
        <Routes>
          <Route path="/reorder" element={<StockAlertsBoard companyId={COMPANY} fullHeight />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const categoryPills = () => within(screen.getByRole("group", { name: "Filter by category" }));

describe("StockAlertsBoard — procurement category", () => {
  const original = window.matchMedia;
  beforeEach(() => {
    localStorage.clear();
    window.matchMedia = ((query: string) => ({
      matches: true, media: query, onchange: null,
      addListener: () => {}, removeListener: () => {},
      addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    fake = createFakeSupabase((q) => ({ data: DATA[q.table] ?? [] }));
  });
  afterEach(() => {
    window.matchMedia = original;
    vi.restoreAllMocks();
  });

  it("shows every row by default, with counts on each category pill", async () => {
    renderBoard();
    await screen.findByText("TEST PIVOT");
    expect(screen.getByText("TEST SPRING")).toBeInTheDocument();
    expect(screen.getByText("TEST WASHER")).toBeInTheDocument();
    const pills = categoryPills();
    expect(pills.getByRole("button", { name: "All (3)" })).toHaveAttribute("aria-pressed", "true");
    expect(pills.getByRole("button", { name: "Direct Purchase (1)" })).toBeInTheDocument();
    expect(pills.getByRole("button", { name: "Raw Material Purchase (1)" })).toBeInTheDocument();
    expect(pills.getByRole("button", { name: "In-house (1)" })).toBeInTheDocument();
    expect(pills.getByRole("button", { name: "Not set (1)" })).toBeInTheDocument();
  });

  it("new layout: tags under the item and the route under the action", async () => {
    renderBoard();
    const row = (await screen.findByText("TEST PIVOT")).closest('[role="row"]') as HTMLElement;
    expect(within(row).getByText("RMP")).toBeInTheDocument();
    expect(within(row).getByText("FINI")).toBeInTheDocument();
    expect(within(row).getByTestId("category-route").textContent)
      .toBe("Buy raw material → Make in-house → Send for finishing");
    const unset = screen.getByText("TEST WASHER").closest('[role="row"]') as HTMLElement;
    expect(within(unset).queryByTestId("category-route")).toBeNull();
  });

  it("a category pill narrows the list; All brings every row back", async () => {
    renderBoard();
    await screen.findByText("TEST PIVOT");
    fireEvent.click(categoryPills().getByRole("button", { name: "Direct Purchase (1)" }));
    expect(screen.getByText("TEST SPRING")).toBeInTheDocument();
    expect(screen.queryByText("TEST PIVOT")).toBeNull();
    expect(screen.queryByText("TEST WASHER")).toBeNull();

    fireEvent.click(categoryPills().getByRole("button", { name: "Not set (1)" }));
    expect(screen.getByText("TEST WASHER")).toBeInTheDocument();
    expect(screen.queryByText("TEST SPRING")).toBeNull();

    fireEvent.click(categoryPills().getByRole("button", { name: "All (3)" }));
    expect(screen.getByText("TEST PIVOT")).toBeInTheDocument();
    expect(screen.getByText("TEST SPRING")).toBeInTheDocument();
  });

  it("old table: a Category column with the tags", async () => {
    localStorage.setItem("bizdocs_flag_newux", "off");
    renderBoard();
    await screen.findByText("TEST PIVOT");
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toContain("Category");
    const tr = screen.getByText("TEST SPRING").closest("tr") as HTMLElement;
    expect(within(tr).getByText("DP")).toBeInTheDocument();
  });

  it("makes no write", async () => {
    renderBoard();
    await screen.findByText("TEST PIVOT");
    fireEvent.click(categoryPills().getByRole("button", { name: "In-house (1)" }));
    for (const q of fake.queries) for (const m of WRITE_METHODS) expect(hasCall(q, m), `${q.table}.${m}`).toBe(false);
    expect(fake.queries.length).toBeGreaterThan(0);
  });
});
