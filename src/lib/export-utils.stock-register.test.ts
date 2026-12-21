import { describe, it, expect } from "vitest";
import * as XLSX from "xlsx-js-style";
import {
  buildStockRegisterWorkbook,
  buildStockBySubAssemblyWorkbook,
  groupStockBySubAssembly,
} from "./export-utils";

describe("sub-assembly wise stock export", () => {
  const mk = (id: string, code: string, type: string, free: number) => ({
    id, item_code: code, description: code + " d", item_type: type, stock_free: free,
  });
  const rows = [
    mk("s1", "SE", "sub_assembly", 0),
    mk("s2", "AB", "sub_assembly", 0),
    mk("c1", "C1", "component", 5),
    mk("c2", "C2", "component", 7),
  ];
  const bom = [
    { parent_item_id: "s1", child_item_id: "c1" },
    { parent_item_id: "s1", child_item_id: "c2" },
    { parent_item_id: "s2", child_item_id: "c1" },
  ];
  it("lists shared components under each sub-assembly, no grand total", () => {
    const groups = groupStockBySubAssembly(rows, bom);
    expect(groups.map((g) => g.rows.length)).toEqual([1, 2]);
    const { workbook } = buildStockBySubAssemblyWorkbook(groups, { companyName: "T" });
    const aoa = XLSX.utils.sheet_to_json<any[]>(workbook.Sheets[workbook.SheetNames[0]], { header: 1 });
    expect(aoa.length).toBe(1 + 3);
    expect(aoa[0][0]).toBe("Sub-assembly");
    expect(aoa[0][1]).toBe("Item Code");
    expect(aoa[1][0]).toContain("AB");
    expect(aoa[1][1]).toBe("C1");
    expect(aoa[3][0]).toContain("SE");
  });
});

// Awaiting Next Process (Dec 2026) is its own column, never folded into
// In Store or Closing Stock, and every row stays aligned with the header.
describe("buildStockRegisterWorkbook — Awaiting Next Process", () => {
  const row = {
    item_code: "230206",
    description: "FIXED CONTACT -I4",
    item_type: "component",
    unit: "NOS",
    standard_cost: 10,
    stock_free: -715,
    stock_awaiting_process: 400,
    stock_in_process: 0,
    stock_on_grn: 0,
    stock_in_subassembly_wip: 702,
    stock_in_fg_wip: 0,
    stock_in_fg_ready: 0,
    cost_free: -7150,
    cost_awaiting_process: 4000,
    cost_in_process: 0,
    cost_on_grn: 0,
    cost_in_subassembly_wip: 7020,
    cost_in_fg_wip: 0,
    cost_in_fg_ready: 0,
    cost_total: 3870,
  };

  it("puts awaiting qty and cost in their own columns and keeps closing stock = In Store", () => {
    const { workbook } = buildStockRegisterWorkbook([row], { companyName: "Test", mode: "all" });
    const ws = workbook.Sheets[workbook.SheetNames[0]];
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1 });
    const header = aoa[0] as string[];
    const data = aoa[1] as unknown[];
    const total = aoa[2] as unknown[];

    expect(data.length).toBe(header.length);
    expect(total.length).toBe(header.length);

    const col = (label: string) => header.indexOf(label);
    expect(data[col("Stock — In Store")]).toBe(-715);
    expect(data[col("Stock — Awaiting Next Process (not in Store)")]).toBe(400);
    expect(data[col("Stock — Closing Stock")]).toBe(-715);
    expect(data[col("Cost — Awaiting Next Process (₹)")]).toBe(4000);
    expect(data[col("Cost — TOTAL (₹)")]).toBe(3870);
    expect(total[col("Stock — Awaiting Next Process (not in Store)")]).toBe(400);
  });
});
