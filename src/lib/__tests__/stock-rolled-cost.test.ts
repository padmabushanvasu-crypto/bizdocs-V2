import { describe, it, expect, vi, beforeEach } from "vitest";
import * as XLSX from "xlsx-js-style";

// Sub-assemblies and finished goods are valued at their BOM roll-up
// (rpc_item_rolled_costs); every other type keeps items.standard_cost.

const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));
vi.mock("@/lib/auth-helpers", () => ({ getCompanyId: async () => "c1", sanitizeSearchTerm: (s: string) => s }));

import { effectiveUnitCost, fetchRolledCostMap } from "@/lib/items-api";
import { buildStockRegisterWorkbook } from "@/lib/export-utils";

const rolled = { unit_cost: 9384.155, unpriced_parts: 14, cost_source: "bom_rollup" };

describe("effectiveUnitCost", () => {
  it("uses the BOM roll-up for a sub-assembly, replacing its standard cost", () => {
    expect(effectiveUnitCost("sub_assembly", 331, rolled)).toEqual({
      unit_cost: 9384.155, unit_cost_source: "bom_rollup", unpriced_parts: 14,
    });
  });
  it("uses the BOM roll-up for a finished good", () => {
    expect(effectiveUnitCost("finished_good", 0, rolled).unit_cost).toBe(9384.155);
  });
  it("keeps standard cost for every other type, even if a roll-up is passed", () => {
    for (const t of ["component", "bought_out", "raw_material", "consumable"]) {
      expect(effectiveUnitCost(t, 42, rolled)).toEqual({ unit_cost: 42, unit_cost_source: "standard_cost", unpriced_parts: 0 });
    }
  });
  it("falls back to standard cost when the item has no roll-up row", () => {
    expect(effectiveUnitCost("sub_assembly", 96, undefined).unit_cost).toBe(96);
  });
});

describe("fetchRolledCostMap", () => {
  beforeEach(() => rpc.mockReset());
  it("maps RPC rows by item id", async () => {
    rpc.mockResolvedValue({ data: [{ item_id: "i1", unit_cost: "10.5", unpriced_parts: 2, cost_source: "bom_rollup" }], error: null });
    const m = await fetchRolledCostMap();
    expect(rpc).toHaveBeenCalledWith("rpc_item_rolled_costs");
    expect(m.get("i1")).toEqual({ unit_cost: 10.5, unpriced_parts: 2, cost_source: "bom_rollup" });
  });
  it("fails loud on an RPC error", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    await expect(fetchRolledCostMap()).rejects.toThrow("boom");
  });
});

describe("Stock Register export", () => {
  it("writes the row's unit cost, not the stored standard cost", () => {
    const { workbook } = buildStockRegisterWorkbook(
      [{ item_code: "SE", description: "Switching Element", item_type: "sub_assembly", unit: "NOS",
         standard_cost: 0, unit_cost: 100, stock_free: 2, cost_free: 200, cost_total: 200 }],
      { companyName: "Test", mode: "all" },
    );
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[workbook.SheetNames[0]], { header: 1 });
    const header = aoa[0] as string[];
    const col = header.indexOf("Unit Cost (₹)");
    expect(col).toBeGreaterThan(-1);
    expect((aoa[1] as unknown[])[col]).toBe(100);
  });
});
