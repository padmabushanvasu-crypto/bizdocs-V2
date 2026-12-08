import { describe, it, expect } from "vitest";
import * as XLSX from "xlsx-js-style";
import { buildStockRegisterWorkbook } from "./export-utils";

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
