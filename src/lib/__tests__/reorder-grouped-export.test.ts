import { describe, it, expect, vi } from "vitest";
import * as XLSX from "xlsx-js-style";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/lib/auth-helpers", () => ({ getCompanyId: vi.fn() }));

import { DIRECT_TO_FG, NO_PARENT, OTHER_PARENT, groupAlertsBySubAssembly } from "@/lib/reorder-grouped-export";
import { buildReorderGroupedWorkbook } from "@/lib/export-utils";
import type { BomStructure } from "@/lib/stock-period-scope";

const parent = (id: string, item_code: string, item_type: string) => ({ id, item_code, item_type, description: item_code });
const line = (parent_item_id: string, child_item_id: string) => ({ parent_item_id, child_item_id });

const bom: BomStructure = {
  parents: [parent("sb", "SA-B", "sub_assembly"), parent("sa", "SA-A", "sub_assembly"), parent("fg", "FG-1", "finished_good")],
  lines: [
    line("sb", "shared"), line("sa", "shared"), line("sa", "shared"), // variant repeat
    line("fg", "shared"), line("sa", "single"), line("fg", "fgonly"), line("comp", "blank"), line("sa", "not-an-alert"),
  ],
};
const rows = ["shared", "single", "fgonly", "blank", "loose"].map((id) => ({ id, item_code: id.toUpperCase() }));

describe("groupAlertsBySubAssembly", () => {
  const out = groupAlertsBySubAssembly(rows, bom);

  it("lists a shared item under each sub-assembly, once per parent, quantities on the first only", () => {
    expect(out.filter((o) => o.row.id === "shared").map((o) => [o.group, o.usedIn, o.seeParent])).toEqual([
      ["SA-A", 2, null],
      ["SA-B", 2, "SA-A"],
    ]);
  });

  it("keeps every alert and adds nothing that is not an alert", () => {
    expect(new Set(out.map((o) => o.row.id))).toEqual(new Set(rows.map((r) => r.id)));
    expect(out.filter((o) => o.seeParent === null)).toHaveLength(rows.length);
  });

  it("puts items without a sub-assembly in named groups at the end", () => {
    expect(out.slice(-3).map((o) => [o.row.id, o.group])).toEqual([
      ["fgonly", DIRECT_TO_FG], ["blank", OTHER_PARENT], ["loose", NO_PARENT],
    ]);
  });
});

describe("buildReorderGroupedWorkbook", () => {
  it("writes shortage and suggested qty once per item, with no TOTAL row", () => {
    const base = {
      item_code: "X", item_name: "X", type: "Component", category: "", severity: "Low Stock", used_in: 2,
      current_stock: 1, min_stock: 5, aimed_qty: 9, shortage: 4.125, suggested_order: 8, on_order: 0, status: "Needs Action", po_no: "",
    };
    const { workbook } = buildReorderGroupedWorkbook(
      [{ ...base, group: "SA-A", see_parent: null }, { ...base, group: "SA-B", see_parent: "SA-A" }],
      { companyName: "Test Co", generatedAt: "now", filters: "Status: All", date: "2026-12-31" },
    );
    // Round-trip through a real file.
    const wb = XLSX.read(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }), { type: "buffer" });
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1 });
    const h = aoa.findIndex((r) => r[0] === "Sub-assembly");
    const [s, q] = [aoa[h].indexOf("Shortage"), aoa[h].indexOf("Suggested Reorder")];
    expect(aoa.slice(h + 1).map((r) => [r[0], r[s], r[q]])).toEqual([
      ["SA-A", 4.125, 8],
      ["SA-B", "See SA-A", "See SA-A"],
    ]);
  });
});
