import { describe, it, expect, vi } from "vitest";
import * as XLSX from "xlsx-js-style";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/lib/auth-helpers", () => ({ getCompanyId: async () => "c1" }));

import { applyPeriodScope, scopeSuffix, type BomStructure } from "@/lib/stock-period-scope";
import { buildScope } from "@/components/StockPeriodExportModal";
import { buildStockPeriodWorkbook } from "@/lib/export-utils";

const r = (item_id: string, item_code: string, item_type: string, closing = 1) => ({
  item_id, item_code, item_type, drawing_number: null, description: item_code + " d", unit: "NOS",
  opening: closing, inward: 0, outward: 0, adjustment: 0, closing,
});
const rows = [
  r("c2", "C2", "component", 7),
  r("c1", "C1", "component", 5),
  r("rm", "RM", "raw_material", 9),
  r("se", "SE", "sub_assembly", 2),
];
const bom: BomStructure = {
  parents: [
    { id: "se", item_code: "SE", description: "SWITCHING ELEMENT", item_type: "sub_assembly" },
    { id: "ab", item_code: "AB", description: "AIR BRAKE", item_type: "sub_assembly" },
    { id: "fg", item_code: "FG", description: "OLTC", item_type: "finished_good" },
    { id: "empty", item_code: "ZZ", description: "NO STOCK ROWS", item_type: "sub_assembly" },
  ],
  lines: [
    { parent_item_id: "se", child_item_id: "c1" },
    { parent_item_id: "se", child_item_id: "c2" },
    { parent_item_id: "ab", child_item_id: "c1" },
    { parent_item_id: "fg", child_item_id: "se" },
    { parent_item_id: "empty", child_item_id: "missing" },
  ],
};

describe("applyPeriodScope", () => {
  it("all items: rows unchanged, same order, no grouping", () => {
    const out = applyPeriodScope(rows, { kind: "all" });
    expect(out.rows).toBe(rows);
    expect(out.groupLabels).toBeUndefined();
  });
  it("one item type: filters only", () => {
    expect(applyPeriodScope(rows, { kind: "type", itemType: "component" }).rows.map((x) => x.item_code)).toEqual(["C2", "C1"]);
  });
  it("sub-assembly wise: direct components under each, shared ones repeated, sorted, figures untouched", () => {
    const out = applyPeriodScope(rows, { kind: "bom", parentType: "sub_assembly", parentId: null }, bom);
    expect(out.rows.map((x) => x.item_code)).toEqual(["C1", "C1", "C2"]);
    expect(out.groupLabels).toEqual(["AB — AIR BRAKE", "SE — SWITCHING ELEMENT", "SE — SWITCHING ELEMENT"]);
    expect(out.rows[0]).toBe(rows[1]);
  });
  it("one chosen sub-assembly only", () => {
    const out = applyPeriodScope(rows, { kind: "bom", parentType: "sub_assembly", parentId: "ab" }, bom);
    expect(out.rows.map((x) => x.item_code)).toEqual(["C1"]);
  });
  it("finished good wise uses the finished good's own BOM", () => {
    const out = applyPeriodScope(rows, { kind: "bom", parentType: "finished_good", parentId: null }, bom);
    expect(out.rows.map((x) => x.item_code)).toEqual(["SE"]);
    expect(out.groupLabels).toEqual(["FG — OLTC"]);
  });
  it("refuses a grouped scope without the BOM", () => {
    expect(() => applyPeriodScope(rows, { kind: "bom", parentType: "sub_assembly", parentId: null })).toThrow();
  });
});

describe("buildScope / scopeSuffix", () => {
  it("maps modal choices", () => {
    expect(buildScope("all", "component", "__all__")).toEqual({ kind: "all" });
    expect(buildScope("type", "component", "__all__")).toEqual({ kind: "type", itemType: "component" });
    expect(buildScope("sub_assembly", "x", "__all__")).toEqual({ kind: "bom", parentType: "sub_assembly", parentId: null });
    expect(buildScope("finished_good", "x", "fg")).toEqual({ kind: "bom", parentType: "finished_good", parentId: "fg" });
  });
  it("names the file and title", () => {
    expect(scopeSuffix({ kind: "all" })).toEqual({ title: "", file: "" });
    expect(scopeSuffix({ kind: "type", itemType: "raw_material" }).file).toBe("_raw-material");
    expect(scopeSuffix({ kind: "bom", parentType: "sub_assembly", parentId: null }, bom).file).toBe("_sub-assembly-wise");
    expect(scopeSuffix({ kind: "bom", parentType: "sub_assembly", parentId: "se" }, bom)).toEqual({
      title: " · Sub-assembly: SE — SWITCHING ELEMENT",
      file: "_sub-assembly-wise_se",
    });
  });
});

describe("grouped period sheet", () => {
  const scoped = applyPeriodScope(rows, { kind: "bom", parentType: "sub_assembly", parentId: null }, bom);
  const mk = (includeValues: boolean) =>
    buildStockPeriodWorkbook(
      [{
        sheetName: "In Store", title: "T", includeValues,
        rows: scoped.rows.map((x) => ({ ...x, standard_cost: 10 })),
        group: { columnTitle: "Sub-assembly", labels: scoped.groupLabels! },
      }],
      { companyName: "Acme", from: "2026-11-01", to: "2026-11-30", generatedAt: "x", fileSuffix: "_sub-assembly-wise" },
    );
  const { workbook, filename } = mk(true);
  const ws = workbook.Sheets["In Store"];
  const aoa = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, blankrows: true });

  it("adds the parent column first, keeps the period columns, has no TOTAL row", () => {
    expect(filename).toBe("Stock-Register_acme_2026-11-01_to_2026-11-30_sub-assembly-wise.xlsx");
    expect(aoa[5].slice(0, 12)).toEqual(["Sub-assembly", "S.No", "Item Code", "Drawing No", "Description", "Type", "UOM", "Opening", "Inward", "Outward", "Adjustment", "Closing"]);
    expect(aoa[6].slice(0, 3)).toEqual(["AB — AIR BRAKE", 1, "C1"]);
    expect(aoa[6][11]).toBe(5);
    expect(aoa[6][17]).toBe(50);
    expect(aoa.some((row) => row?.includes("TOTAL"))).toBe(false);
    expect(aoa[10][0]).toContain("no grand total");
  });
  it("formats shifted quantity and value columns", () => {
    expect(ws["H7"].z).toBe("#,##0.###");
    expect(ws["G7"].z).toBeUndefined();
    expect(ws["M7"].z).not.toBe("#,##0.###");
  });
  it("rejects mismatched labels", () => {
    expect(() =>
      buildStockPeriodWorkbook([{ sheetName: "S", title: "T", rows: scoped.rows, group: { columnTitle: "X", labels: [] } }],
        { companyName: "A", from: "2026-11-01", to: "2026-11-30", generatedAt: "x" }),
    ).toThrow();
  });
});
