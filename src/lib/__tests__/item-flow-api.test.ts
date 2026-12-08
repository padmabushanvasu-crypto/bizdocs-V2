import { describe, it, expect, vi, beforeEach } from "vitest";
import { createFakeSupabase, hasCall, WRITE_METHODS, type FakeHandler } from "@/test/fake-supabase";

const COMPANY = "company-1";
let fake = createFakeSupabase(() => ({ data: [] }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => fake.client.from(table),
    rpc: (name: string) => fake.client.rpc(name),
  },
}));
vi.mock("@/lib/auth-helpers", () => ({ getCompanyId: vi.fn(async () => COMPANY) }));

import { fetchItemFlows, OPEN_DC_STATUSES } from "@/lib/item-flow-api";
import { getCompanyId } from "@/lib/auth-helpers";

const ROW = { id: "item-1", item_type: "component", current_stock: 12, on_order_qty: 0, po_numbers: "" };

const DATA: Record<string, unknown[]> = {
  bom_processing_routes: [
    { id: "r1", item_id: "item-1", stage_number: 1, process_name: "Cutting", stage_type: "internal" },
    { id: "r2", item_id: "item-1", stage_number: 2, process_name: "Turning - CNC", stage_type: "external" },
    { id: "r3", item_id: "item-1", stage_number: 3, process_name: "DRILLING", stage_type: "external" },
  ],
  items: [{ id: "item-1", unit: "NOS", stock_awaiting_process: 30 }],
  delivery_challans: [
    { id: "dc-1", dc_number: "DC-1", party_name: "Vendor A", return_due_date: "2026-12-10", status: "issued" },
  ],
  dc_line_items: [
    { id: "l1", dc_id: "dc-1", item_id: "item-1", stage_number: 2, stage_name: "Turning - CNC", nature_of_process: "Turning - CNC", unit: "NOS" },
    { id: "l2", dc_id: "dc-1", item_id: "some-other-item", stage_number: 1, stage_name: "X", nature_of_process: "X", unit: "NOS" },
    { id: "l3", dc_id: "dc-1", item_id: "item-1", stage_number: 3, stage_name: "DRILLING", nature_of_process: "DRILLING", unit: "NOS" },
  ],
  v_dc_line_return_position: [
    { dc_line_item_id: "l1", dc_id: "dc-1", pending_qty: 40 },
    { dc_line_item_id: "l2", dc_id: "dc-1", pending_qty: 99 },
    { dc_line_item_id: "l3", dc_id: "dc-1", pending_qty: 0 },
  ],
  v_item_grn_held: [
    { item_id: "item-1", held_qty: 25, held_from_vendor_qty: 25, held_finished_qty: 25, held_unfinished_qty: 0, unfinished_next_processes: null, grn_numbers: "GRN-9" },
  ],
};

const use = (handler: FakeHandler) => {
  fake = createFakeSupabase(handler);
};

describe("fetchItemFlows", () => {
  beforeEach(() => {
    vi.mocked(getCompanyId).mockResolvedValue(COMPANY);
    use((q) => ({ data: DATA[q.table] ?? [] }));
  });

  it("builds a flow from the route, open DC lines, GRN-held and the alert row", async () => {
    const { flows, asOf } = await fetchItemFlows([ROW]);
    expect(asOf).toBeInstanceOf(Date);
    const flow = flows.get("item-1")!;
    expect(flow.steps.map((s) => s.label)).toEqual(["Cutting", "Turning - CNC", "DRILLING", "Store"]);
    expect(flow.steps[1].positions.map((p) => p.qty)).toEqual([40]);
    // zero-pending line is not shown; another item's line is ignored
    expect(flow.steps[2].positions).toHaveLength(0);
    expect(flow.steps[3].positions.map((p) => [p.source, p.qty])).toEqual([["grn", 25], ["store", 12]]);
    expect(flow.summary).toContain("Next after return: DRILLING.");
    // Awaiting next process is read from the item and shown on its own, never in Store.
    expect(flow.other.map((p) => [p.source, p.qty])).toEqual([["awaiting", 30]]);
  });

  it("reads only — no insert, update, delete, upsert or RPC", async () => {
    await fetchItemFlows([ROW]);
    expect(fake.rpcCalls).toEqual([]);
    for (const q of fake.queries) {
      for (const m of WRITE_METHODS) expect(hasCall(q, m), `${q.table}.${m}`).toBe(false);
      expect(hasCall(q, "select"), `${q.table} select`).toBe(true);
    }
  });

  it("reads only the expected tables and views", async () => {
    await fetchItemFlows([ROW]);
    expect([...new Set(fake.queries.map((q) => q.table))].sort()).toEqual([
      "bom_processing_routes",
      "dc_line_items",
      "delivery_challans",
      "items",
      "v_dc_line_return_position",
      "v_item_grn_held",
    ]);
  });

  it("scopes every read to the company; the one view without company_id is scoped by company DC ids", async () => {
    await fetchItemFlows([ROW]);
    for (const q of fake.queries) {
      if (q.table === "v_dc_line_return_position") {
        const inCall = q.calls.find((c) => c.method === "in" && c.args[0] === "dc_id");
        expect(inCall?.args[1]).toEqual(["dc-1"]);
      } else {
        expect(hasCall(q, "eq", "company_id", COMPANY), `${q.table} company filter`).toBe(true);
      }
    }
  });

  it("asks only for DCs that are out: issued or partially returned", async () => {
    await fetchItemFlows([ROW]);
    const dcQuery = fake.queries.find((q) => q.table === "delivery_challans")!;
    const statusCall = dcQuery.calls.find((c) => c.method === "in" && c.args[0] === "status");
    expect(statusCall?.args[1]).toEqual(["issued", "partially_returned"]);
    expect([...OPEN_DC_STATUSES]).toEqual(["issued", "partially_returned"]);
  });

  it("pages every read with .range() in a stable order", async () => {
    await fetchItemFlows([ROW]);
    for (const q of fake.queries.filter((x) => x.table !== "v_item_grn_held")) {
      expect(hasCall(q, "range"), `${q.table} range`).toBe(true);
      expect(hasCall(q, "order"), `${q.table} order`).toBe(true);
    }
  });

  it("keeps reading past 1,000 rows instead of cutting the list short", async () => {
    const manyRoutes = Array.from({ length: 1500 }, (_, i) => ({
      id: `r${i}`, item_id: "item-1", stage_number: i + 1, process_name: `P${i + 1}`, stage_type: "external",
    }));
    use((q) => ({ data: q.table === "bom_processing_routes" ? manyRoutes : DATA[q.table] ?? [] }));
    const { flows } = await fetchItemFlows([ROW]);
    expect(flows.get("item-1")!.steps).toHaveLength(1501); // 1,500 stages + Store
    expect(fake.queries.filter((q) => q.table === "bom_processing_routes")).toHaveLength(2);
  });

  it("fails loudly when a read errors — never an empty result", async () => {
    use((q) =>
      q.table === "dc_line_items" ? { data: null, error: { message: "column dc_line_items.nope does not exist" } } : { data: DATA[q.table] ?? [] }
    );
    await expect(fetchItemFlows([ROW])).rejects.toThrow(/Could not read delivery challan lines.*does not exist/);
  });

  it("refuses to guess a pending quantity when a DC line has no return position", async () => {
    use((q) => ({ data: q.table === "v_dc_line_return_position" ? [] : DATA[q.table] ?? [] }));
    await expect(fetchItemFlows([ROW])).rejects.toThrow(/has no return position/);
  });

  it("fails loudly when the company cannot be resolved", async () => {
    vi.mocked(getCompanyId).mockResolvedValue(null);
    await expect(fetchItemFlows([ROW])).rejects.toThrow(/no company/);
  });

  it("makes no reads at all for an empty alert list", async () => {
    const { flows } = await fetchItemFlows([]);
    expect(flows.size).toBe(0);
    expect(fake.queries).toHaveLength(0);
  });

  it("gives an item with no route and nothing moving the standard line", async () => {
    use((q) => ({ data: q.table === "items" ? [{ id: "item-2", unit: "KGS" }] : [] }));
    const { flows } = await fetchItemFlows([{ id: "item-2", item_type: "raw_material", current_stock: 0, on_order_qty: 0, po_numbers: "" }]);
    const flow = flows.get("item-2")!;
    expect(flow.steps.map((s) => s.label)).toEqual(["Purchase order", "GRN and QC", "Store"]);
    expect(flow.summary).toBe("Nothing on order or in process.");
  });
});
