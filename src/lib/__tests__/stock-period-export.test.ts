import { describe, it, expect } from "vitest";
import * as XLSX from "xlsx-js-style";
import { buildStockPeriodWorkbook, buildStockTotalHeldWorkbook, TOTAL_HELD_FORMULA } from "@/lib/export-utils";
import { validatePeriod } from "@/components/StockPeriodExportModal";

const row = (o: Partial<Record<string, any>> = {}) => ({
  item_code: "A-1", drawing_number: "D-1", description: "Gear", item_type: "bought_out", unit: "NOS",
  opening: 10, inward: 5, outward: 3, adjustment: -1, closing: 11, ...o,
});

describe("buildStockPeriodWorkbook", () => {
  const { workbook, filename } = buildStockPeriodWorkbook(
    [
      { sheetName: "In Store", title: "Stock Register — In Store", rows: [row(), row({ item_code: "B-2", opening: 0.1, inward: 0.2, outward: 0, adjustment: 0, closing: 0.3 })] },
      { sheetName: "At Vendor", title: "Stock Register — At Vendor", rows: [] },
    ],
    { companyName: "Acme Works Pvt", from: "2026-10-01", to: "2026-10-07", generatedAt: "07-Oct-2026 10:00 IST" },
  );
  const aoa = XLSX.utils.sheet_to_json<any[]>(workbook.Sheets["In Store"], { header: 1, blankrows: true });

  it("names the file and sheets", () => {
    expect(filename).toBe("Stock-Register_acme-works-pvt_2026-10-01_to_2026-10-07.xlsx");
    expect(workbook.SheetNames).toEqual(["In Store", "At Vendor"]);
  });
  it("writes header lines, columns, totals and footnote", () => {
    expect(aoa[0][0]).toBe("Acme Works Pvt");
    expect(aoa[1][0]).toBe("Stock Register — In Store");
    expect(aoa[2][0]).toBe("Period: 01-Oct-2026 to 07-Oct-2026");
    expect(aoa[3][0]).toBe("Generated: 07-Oct-2026 10:00 IST");
    expect(aoa[5]).toEqual(["S.No", "Item Code", "Drawing No", "Description", "Type", "UOM", "Opening", "Inward", "Outward", "Adjustment", "Closing"]);
    expect(aoa[6].slice(0, 6)).toEqual([1, "A-1", "D-1", "Gear", "Bought Out", "NOS"]);
    const totals = aoa[8];
    expect(totals[1]).toBe("TOTAL");
    expect(totals[6]).toBeCloseTo(10.1, 6);
    expect(totals[10]).toBeCloseTo(11.3, 6);
    expect(aoa[10][0]).toContain("Opening + Inward − Outward + Adjustment = Closing");
  });
  it("uses #,##0.### on quantity cells", () => {
    expect(workbook.Sheets["In Store"]["G7"].z).toBe("#,##0.###");
  });
});

describe("buildStockPeriodWorkbook — values", () => {
  const rows = [
    row({ standard_cost: 12.5 }),
    row({ item_code: "B-2", opening: 0.1, inward: 0.2, outward: 0, adjustment: 0, closing: 0.3, standard_cost: 100 }),
    row({ item_code: "C-3", opening: 4, inward: 0, outward: 0, adjustment: 0, closing: 4, standard_cost: 0 }),
  ];
  const mk = (includeValues: boolean) =>
    buildStockPeriodWorkbook([{ sheetName: "In Store", title: "T", rows, includeValues }], {
      companyName: "Acme", from: "2026-10-01", to: "2026-10-07", generatedAt: "x",
    }).workbook;
  const aoa = XLSX.utils.sheet_to_json<any[]>(mk(true).Sheets["In Store"], { header: 1, blankrows: true });

  it("adds cost and value columns", () => {
    expect(aoa[5].slice(11)).toEqual(["Standard Cost (₹)", "Opening Value (₹)", "Inward Value (₹)", "Outward Value (₹)", "Adjustment Value (₹)", "Closing Value (₹)"]);
    expect(aoa[6].slice(11)).toEqual([12.5, 125, 62.5, 37.5, -12.5, 137.5]);
  });
  it("totals sum full-precision values and flags unpriced items", () => {
    const t = aoa[9];
    expect(t[1]).toBe("TOTAL");
    expect(t[12]).toBeCloseTo(125 + 10, 6);
    expect(t[16]).toBeCloseTo(137.5 + 30, 6);
    expect(aoa[11][0]).toContain("1 item(s)");
  });
  it("omits value columns when not requested (cost-hidden roles)", () => {
    const plain = XLSX.utils.sheet_to_json<any[]>(mk(false).Sheets["In Store"], { header: 1, blankrows: true });
    expect(plain[5]).toHaveLength(11);
  });
});

describe("validatePeriod", () => {
  it("accepts a valid range", () => expect(validatePeriod("2026-10-01", "2026-10-07", "2026-10-07")).toBeNull());
  it("requires both dates", () => expect(validatePeriod("", "2026-10-07", "2026-10-07")).toMatch(/required/));
  it("rejects from > to", () => expect(validatePeriod("2026-10-08", "2026-10-07", "2026-10-09")).toMatch(/on or before/));
  it("rejects a future To", () => expect(validatePeriod("2026-10-01", "2026-10-08", "2026-10-07")).toMatch(/future/));
});

// ── Total stock held (bank view) ────────────────────────────────────────────────

const held = (o: Partial<Record<string, any>> = {}) => ({
  item_code: "A-1", drawing_number: "D-1", description: "Gear", item_type: "component", unit: "NOS",
  opening: 100, purchased: 50, produced: 0, consumed: 70, despatched: 0, scrapped: 2, adjustment: -3, closing: 75,
  closing_store: 40, closing_at_vendor: 20, closing_awaiting: 5, closing_wip: 10, closing_fg_ready: 0, ...o,
});

describe("buildStockTotalHeldWorkbook", () => {
  const rows = [held({ standard_cost: 2 }), held({ item_code: "B-2", opening: 1, purchased: 0, consumed: 0, scrapped: 0, adjustment: 0, closing: 1, closing_store: -9, closing_at_vendor: 0, closing_awaiting: 0, closing_wip: 10, standard_cost: 0 })];
  const { workbook, filename } = buildStockTotalHeldWorkbook(
    { title: "Stock Register — Total stock held", rows, includeValues: true },
    { companyName: "Acme Works Pvt", from: "2026-11-01", to: "2026-11-30", generatedAt: "x" },
  );
  const aoa = XLSX.utils.sheet_to_json<any[]>(workbook.Sheets["Total Held"], { header: 1, blankrows: true });

  it("names the file and the single sheet", () => {
    expect(filename).toBe("Stock-Total-Held_acme-works-pvt_2026-11-01_to_2026-11-30.xlsx");
    expect(workbook.SheetNames).toEqual(["Total Held"]);
  });
  it("states the formula under the period lines", () => {
    expect(aoa[1][0]).toBe("Stock Register — Total stock held");
    expect(aoa[2][0]).toBe("Period: 01-Nov-2026 to 30-Nov-2026");
    expect(aoa[4][0]).toBe(TOTAL_HELD_FORMULA);
  });
  it("writes the flow and where-it-is columns, then values", () => {
    expect(aoa[6]).toEqual([
      "S.No", "Item Code", "Drawing No", "Description", "Type", "UOM",
      "Opening", "Purchased", "Produced", "Consumed", "Despatched", "Scrapped", "Adjustment", "Closing",
      "In Store", "At Vendor", "Awaiting Process", "WIP", "FG Ready",
      "Standard Cost (₹)", "Opening Value (₹)", "Closing Value (₹)",
    ]);
    expect(aoa[7].slice(6)).toEqual([100, 50, 0, 70, 0, 2, -3, 75, 40, 20, 5, 10, 0, 2, 200, 150]);
  });
  it("shows negatives as given and totals at full precision", () => {
    expect(aoa[8][14]).toBe(-9);
    const t = aoa[9];
    expect(t[1]).toBe("TOTAL");
    expect(t[6]).toBe(101);
    expect(t[13]).toBe(76);
    expect(t[14]).toBe(31);
    expect(t[21]).toBe(150);
  });
  it("says it is not Closing Stock and flags unpriced items", () => {
    const foot = aoa[11][0] as string;
    expect(foot).toContain("not Closing Stock");
    expect(foot).toContain("1 item(s) with stock/movement have no standard cost");
  });
  it("omits value columns for cost-hidden roles", () => {
    const wb = buildStockTotalHeldWorkbook(
      { title: "T", rows, includeValues: false },
      { companyName: "Acme", from: "2026-11-01", to: "2026-11-30", generatedAt: "x" },
    ).workbook;
    const a = XLSX.utils.sheet_to_json<any[]>(wb.Sheets["Total Held"], { header: 1, blankrows: true });
    expect(a[6]).toHaveLength(19);
    expect(a[6][18]).toBe("FG Ready");
  });
  it("adds the parent column and drops the TOTAL row when grouped", () => {
    const wb = buildStockTotalHeldWorkbook(
      { title: "T", rows, group: { columnTitle: "Sub-assembly", labels: ["SA-1", "SA-1"] } },
      { companyName: "Acme", from: "2026-11-01", to: "2026-11-30", generatedAt: "x" },
    ).workbook;
    const a = XLSX.utils.sheet_to_json<any[]>(wb.Sheets["Total Held"], { header: 1, blankrows: true });
    expect(a[6][0]).toBe("Sub-assembly");
    expect(a[7][0]).toBe("SA-1");
    expect(a.some((r) => r?.includes?.("TOTAL"))).toBe(false);
  });
});
