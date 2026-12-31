import { describe, it, expect, vi } from "vitest";

const tables: Record<string, any[]> = {
  bom_lines: [
    { id: "1", company_id: "c1", parent_item_id: "old", child_item_id: "m" },
    { id: "2", company_id: "c1", parent_item_id: "new", child_item_id: "m" },
  ],
  items: [
    { id: "old", company_id: "c1", item_code: "OLD PLATE", description: "OLD PLATE", item_type: "sub_assembly", status: "inactive" },
    { id: "new", company_id: "c1", item_code: "NEW PLATE", description: "NEW PLATE", item_type: "sub_assembly", status: "active" },
  ],
};

// Minimal query builder that really applies the filters.
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => {
      let rows = tables[table];
      const q: any = {
        select: () => q,
        order: () => q,
        eq: (col: string, v: unknown) => { rows = rows.filter((r) => r[col] === v); return q; },
        in: (col: string, v: unknown[]) => { rows = rows.filter((r) => v.includes(r[col])); return q; },
        range: async (a: number, b: number) => ({ data: rows.slice(a, b + 1), error: null }),
      };
      return q;
    },
  },
}));
vi.mock("@/lib/auth-helpers", () => ({ getCompanyId: async () => "c1" }));

import { applyPeriodScope, fetchBomStructure } from "@/lib/stock-period-scope";

describe("BD-0017: retired sub-assemblies in the grouped export", () => {
  it("lists only active parents, and still lists the shared component under the active one", async () => {
    const bom = await fetchBomStructure();
    expect(bom.parents.map((p) => p.item_code)).toEqual(["NEW PLATE"]);
    const out = applyPeriodScope(
      [{ item_id: "m", item_code: "MOTOR", item_type: "component" }],
      { kind: "bom", parentType: "sub_assembly", parentId: null },
      bom,
    );
    expect(out.groupLabels).toEqual(["NEW PLATE"]);
  });
});
