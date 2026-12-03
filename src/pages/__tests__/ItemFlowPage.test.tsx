import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { createFakeSupabase, hasCall, WRITE_METHODS } from "@/test/fake-supabase";

const COMPANY = "company-1";

const DATA: Record<string, unknown[]> = {
  items: [{ id: "item-1", item_code: "ITEM-1", description: "TEST PIVOT", item_type: "component", unit: "NOS", stock_free: 12 }],
  stock_alerts: [{ id: "item-1", on_order_qty: 30 }],
  bom_processing_routes: [
    { id: "r1", item_id: "item-1", stage_number: 1, process_name: "Cutting", stage_type: "internal" },
    { id: "r2", item_id: "item-1", stage_number: 2, process_name: "Turning - CNC", stage_type: "external" },
  ],
  delivery_challans: [{ id: "dc-1", dc_number: "DC-1", party_name: "Vendor A", return_due_date: null, status: "issued" }],
  dc_line_items: [
    { id: "l1", dc_id: "dc-1", item_id: "item-1", stage_number: 2, stage_name: "Turning - CNC", nature_of_process: "Turning - CNC", unit: "NOS" },
  ],
  v_dc_line_return_position: [{ dc_line_item_id: "l1", dc_id: "dc-1", pending_qty: 40 }],
};

let fake = createFakeSupabase(() => ({ data: [] }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => fake.client.from(table),
    rpc: (name: string) => fake.client.rpc(name),
  },
}));
vi.mock("@/lib/auth-helpers", () => ({ getCompanyId: vi.fn(async () => COMPANY) }));

import ItemFlowPage from "@/pages/ItemFlowPage";

function renderPage(url: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <ItemFlowPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("ItemFlowPage", () => {
  beforeEach(() => {
    fake = createFakeSupabase((q) => ({ data: DATA[q.table] ?? [] }));
  });

  it("shows the item's full route, including in-house steps, with where the material is", async () => {
    renderPage("/component-journey?item_id=item-1&dc_ref=DC-1");
    await screen.findByText("TEST PIVOT", { exact: false });
    expect(screen.getByText("1. Cutting")).toBeInTheDocument();
    expect(screen.getByText("2. Turning - CNC")).toBeInTheDocument();
    expect(screen.getByText("Internal")).toBeInTheDocument();
    expect(screen.getByText("External")).toBeInTheDocument();
    expect(screen.getByText("12 NOS in Store")).toBeInTheDocument();
    expect(screen.getByText(/40 NOS out on DC-1 for Turning - CNC at Vendor A/, { selector: "div.inline-block" })).toBeInTheDocument();
    expect(screen.getByText(/30 NOS on order/)).toBeInTheDocument();
    expect(screen.getByText(/Opened from DC-1\./)).toBeInTheDocument();
  });

  it("scopes the item read to the company and writes nothing", async () => {
    renderPage("/component-journey?item_id=item-1");
    await screen.findByText("12 NOS in Store");
    const itemQuery = fake.queries.find((q) => q.table === "items")!;
    expect(hasCall(itemQuery, "eq", "company_id", COMPANY)).toBe(true);
    expect(hasCall(itemQuery, "eq", "id", "item-1")).toBe(true);
    expect(fake.rpcCalls).toEqual([]);
    for (const q of fake.queries) for (const m of WRITE_METHODS) expect(hasCall(q, m), `${q.table}.${m}`).toBe(false);
  });

  it("says so when the item is not in this company, instead of showing an empty route", async () => {
    fake = createFakeSupabase((q) => ({ data: q.table === "items" ? [] : DATA[q.table] ?? [] }));
    renderPage("/component-journey?item_id=someone-elses-item");
    expect((await screen.findByRole("alert")).textContent).toContain("not found for your company");
  });

  it("shows the database error when a read fails", async () => {
    fake = createFakeSupabase((q) =>
      q.table === "bom_processing_routes" ? { data: null, error: { message: "boom" } } : { data: DATA[q.table] ?? [] }
    );
    renderPage("/component-journey?item_id=item-1");
    expect((await screen.findByRole("alert")).textContent).toContain("boom");
  });

  it("asks for an item when none is given and makes no reads", async () => {
    renderPage("/component-journey");
    expect(screen.getByText(/No item was given/)).toBeInTheDocument();
    expect(fake.queries).toHaveLength(0);
  });
});
