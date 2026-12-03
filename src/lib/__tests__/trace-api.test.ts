import { describe, it, expect, vi, beforeEach } from "vitest";
import { applyFilters, createFakeSupabase, hasCall, WRITE_METHODS, type RecordedQuery } from "@/test/fake-supabase";

const CO = "company-1";
const OTHER = "company-2";
type Row = Record<string, unknown>;
let DB: Record<string, Row[]> = {};
let fake = createFakeSupabase(() => ({ data: [] }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => fake.client.from(table),
    rpc: (name: string) => fake.client.rpc(name),
  },
}));
vi.mock("@/lib/auth-helpers", () => ({ getCompanyId: vi.fn(async () => CO) }));

import { fetchTrace, findTraceDocuments, statusText, TRACE_MAX_DEPTH, type TraceNode } from "@/lib/trace-api";

const grn = (id: string, number: string, over: Row = {}): Row => ({
  id, company_id: CO, grn_number: number, grn_date: "2026-11-20", grn_type: "po_grn", vendor_name: null,
  po_id: null, po_number: null, status: "recorded", grn_stage: "closed", ...over,
});
const grnLine = (id: string, grn_id: string, over: Row = {}): Row => ({
  id, company_id: CO, grn_id, item_id: "I1", description: "Test gear", drawing_number: "DRG-1", unit: "NOS",
  received_qty: 0, accepted_qty: 0, store_confirmed_qty: 0, dc_line_item_id: null, ...over,
});
const dc = (id: string, number: string, party: string, over: Row = {}): Row => ({
  id, company_id: CO, dc_number: number, dc_date: "2026-11-22", party_name: party, status: "issued", return_due_date: "2026-12-10", ...over,
});
const dcLine = (id: string, dc_id: string, quantity: number, process: string, over: Row = {}): Row => ({
  id, company_id: CO, dc_id, item_id: "I1", item_code: "ITEM-1", description: "Test gear", quantity, unit: "NOS", nature_of_process: process, ...over,
});
const alloc = (id: string, dc_id: string, grn_line_item_id: string, qty: number, over: Row = {}): Row => ({
  id, company_id: CO, dc_id, grn_line_item_id, item_id: "I1", qty_allocated: qty, reversed_at: null, ...over,
});
const pos = (dc_line_item_id: string, sent: number, returned: number, pending: number): Row => ({
  dc_line_item_id, sent_qty: sent, returned_direct_qty: returned, consumed_in_weldment_qty: 0, pending_qty: pending,
});

function baseData(): Record<string, Row[]> {
  return {
    items: [{ id: "I1", company_id: CO, item_code: "ITEM-1" }],
    grns: [
      grn("G1", "GRN-1", { po_id: "P1", po_number: "PO-1", vendor_name: "Supplier S" }),
      grn("G2", "GRN-2", { grn_type: "dc_grn", vendor_name: "Vendor A", grn_stage: "awaiting_store" }),
      grn("G3", "GRN-3", { grn_type: "dc_grn", status: "deleted" }),
      grn("G4", "GRN-4", { grn_stage: "awaiting_store" }),
      grn("GX", "GRN-1", { company_id: OTHER, po_number: "PO-OTHER", vendor_name: "Someone else" }),
    ],
    grn_line_items: [
      grnLine("L1", "G1", { received_qty: 100, accepted_qty: 100, store_confirmed_qty: 40 }),
      grnLine("L2", "G2", { received_qty: 50, accepted_qty: 48, dc_line_item_id: "DL1" }),
      grnLine("L3", "G3", { received_qty: 5, accepted_qty: 5, dc_line_item_id: "DL1" }),
      grnLine("L4", "G4", { received_qty: 20, accepted_qty: 20 }),
      grnLine("LX", "GX", { company_id: OTHER, received_qty: 999, accepted_qty: 999, store_confirmed_qty: 999 }),
    ],
    delivery_challans: [
      dc("D1", "DC-1", "Vendor A", { status: "partially_returned" }),
      dc("D2", "DC-2", "Vendor B"),
      dc("D3", "DC-3", "Vendor C"),
    ],
    dc_line_items: [
      dcLine("DL1", "D1", 60, "Turning - CNC"),
      dcLine("DL2", "D2", 80, "Plating"),
      dcLine("DL3", "D3", 30, "Drilling"),
    ],
    dc_grn_allocations: [
      alloc("A1", "D1", "L1", 60),
      alloc("A2", "D2", "L2", 48),
      alloc("A9", "D3", "L1", 30, { reversed_at: "2026-11-25T00:00:00Z" }),
    ],
    v_dc_line_return_position: [pos("DL1", 60, 50, 10), pos("DL2", 80, 0, 80), pos("DL3", 30, 0, 30)],
    v_grn_line_next_action: [
      { company_id: CO, grn_id: "G4", grn_line_item_id: "L4", held_available: 3, next_action: "post_to_store", action_label: "Post to Store", after_message: null },
      { company_id: CO, grn_id: "G1", grn_line_item_id: "L1", held_available: 0, next_action: "done", action_label: "Done", after_message: null },
    ],
    rm_conversion_grn_allocations: [{ id: "R1", company_id: CO, grn_line_item_id: "L4", qty_allocated: 5, reversed_at: null }],
    awo_grn_allocations: [{ id: "W1", company_id: CO, grn_line_item_id: "L4", awo_line_item_id: "WL1", qty_allocated: 6, qty_released: 2 }],
    awo_line_items: [{ id: "WL1", company_id: CO, awo_id: "AWO1" }],
    assembly_work_orders: [{ id: "AWO1", company_id: CO, awo_number: "SA-WO-1" }],
    job_card_grn_allocations: [{ id: "J1", company_id: CO, grn_line_item_id: "L4", job_card_id: "JC1", qty_allocated: 4, qty_released: 0 }],
    job_cards: [{ id: "JC1", company_id: CO, jc_number: "JW-1" }],
  };
}

const handler = (q: RecordedQuery) => ({ data: applyFilters(q, DB[q.table] ?? []) });
const flat = (nodes: TraceNode[], depth = 0): string[] =>
  nodes.flatMap((n) => [`${"  ".repeat(depth)}${n.kind}: ${n.title}${n.lines.length ? " | " + n.lines.join(" | ") : ""}`, ...flat(n.children, depth + 1)]);
const titles = (nodes: TraceNode[]): string[] => nodes.flatMap((n) => [n.title, ...titles(n.children)]);

describe("fetchTrace", () => {
  beforeEach(() => {
    DB = baseData();
    fake = createFakeSupabase(handler);
  });

  it("from a PO GRN: came from the PO; went to Store and on through DC, return GRN and the next DC", async () => {
    const t = await fetchTrace("grn", "G1");
    expect(t.start).toEqual({ type: "grn", number: "GRN-1", id: "G1" });
    expect(flat(t.cameFrom)).toEqual(["po: PO-1 | Supplier: Supplier S"]);
    expect(flat(t.wentTo)).toEqual([
      "use: ITEM-1 · Test gear | Received 100 NOS · QC accepted 100 NOS",
      "  store: Posted to Store | 40 NOS | Store stock is pooled, not kept by lot. The trail for this quantity ends here.",
      "  dc: DC-1 | 22-Nov-2026 · Vendor A · Partially returned | 60 NOS drawn from this GRN line",
      "    use: ITEM-1 · Test gear | Turning - CNC · DC line quantity 60 NOS | Sent 60 NOS · returned 50 NOS",
      "      grn: GRN-2 | 20-Nov-2026 · Vendor A · Awaiting store | 50 NOS received back against this DC line",
      "        use: ITEM-1 · Test gear | Received 50 NOS · QC accepted 48 NOS",
      "          dc: DC-2 | 22-Nov-2026 · Vendor B · Issued | 48 NOS drawn from this GRN line",
      "            use: ITEM-1 · Test gear | Plating · DC line quantity 80 NOS | Sent 80 NOS · returned 0 NOS",
      "              pending: Still out at Vendor B | 80 NOS · due back 10-Dec-2026",
      "      pending: Still out at Vendor A | 10 NOS · due back 10-Dec-2026",
    ]);
    expect(t.truncated).toBe(false);
  });

  it("ignores a reversed draw and a return on a deleted GRN", async () => {
    const all = titles((await fetchTrace("grn", "G1")).wentTo);
    expect(all).not.toContain("DC-3");
    expect(all).not.toContain("GRN-3");
  });

  it("from a DC: walks back through the GRN lots it drew to the PO", async () => {
    const t = await fetchTrace("dc", "D2");
    expect(flat(t.cameFrom)).toEqual([
      "use: ITEM-1 · Test gear | Plating · DC line quantity 80 NOS | Drawn from GRN lots: 48 NOS. Any remainder came from Store.",
      "  grn: GRN-2 | 20-Nov-2026 · Vendor A · Awaiting store | 48 NOS drawn from it",
      "    dc: DC-1 | 22-Nov-2026 · Vendor A · Partially returned | This GRN is a return against it",
      "      use: ITEM-1 · Test gear | Turning - CNC · DC line quantity 60 NOS | Drawn from GRN lots: 60 NOS. Any remainder came from Store.",
      "        grn: GRN-1 | 20-Nov-2026 · Supplier S · Closed | 60 NOS drawn from it",
      "          po: PO-1 | Supplier: Supplier S",
    ]);
  });

  it("stops at Store, and says so, when a DC line drew no GRN lot", async () => {
    const t = await fetchTrace("dc", "D3");
    expect(flat(t.cameFrom)).toEqual([
      "use: ITEM-1 · Test gear | Drilling · DC line quantity 30 NOS",
      "  store: Issued from Store | Store stock is pooled, not kept by lot. The trail stops here.",
    ]);
    expect(t.gaps.some((g) => g.includes("issued from Store cannot be traced further back"))).toBe(true);
    expect(flat(t.wentTo)[1]).toBe("  pending: Still out at Vendor C | 30 NOS · due back 10-Dec-2026");
  });

  it("lists other uses of a GRN line and what is still on it, in the database's own words", async () => {
    const t = await fetchTrace("grn", "G4");
    expect(flat(t.wentTo)).toEqual([
      "use: ITEM-1 · Test gear | Received 20 NOS · QC accepted 20 NOS",
      "  use: Used in an RM conversion | 5 NOS",
      "  use: Work order SA-WO-1 | 6 NOS drawn · 2 NOS released back",
      "  use: Job card JW-1 | 4 NOS drawn",
      "  pending: Still on this GRN | 3 NOS · Post to Store",
    ]);
    expect(flat(t.cameFrom)).toEqual(["gap: No PO or DC is linked to this GRN"]);
    expect(t.gaps).toContain("A GRN on this trail has no PO or DC link recorded.");
  });

  it("records each kind of gap once, however many times it is met", async () => {
    const t = await fetchTrace("grn", "G1");
    expect(t.gaps.filter((g) => g.includes("posted to Store"))).toHaveLength(1);
    expect(t.gaps.some((g) => g.includes("whole DC line"))).toBe(true);
  });

  it("never returns another company's document, even with the same number", async () => {
    const t = await fetchTrace("grn", "G1");
    expect(JSON.stringify(t)).not.toContain("999");
    expect(JSON.stringify(t)).not.toContain("PO-OTHER");
    await expect(fetchTrace("grn", "GX")).rejects.toThrow(/not found for your company/);
  });

  it("scopes every read to the company; the one view without company_id is scoped by line ids", async () => {
    await fetchTrace("grn", "G1");
    await fetchTrace("dc", "D2");
    expect(fake.queries.length).toBeGreaterThan(10);
    for (const q of fake.queries) {
      if (q.table === "v_dc_line_return_position") expect(hasCall(q, "in", "dc_line_item_id")).toBe(true);
      else expect(hasCall(q, "eq", "company_id", CO), `${q.table} company filter`).toBe(true);
    }
  });

  it("reads only — no insert, update, delete, upsert or RPC; every read is paged", async () => {
    await fetchTrace("grn", "G1");
    await fetchTrace("dc", "D2");
    expect(fake.rpcCalls).toEqual([]);
    for (const q of fake.queries) {
      for (const m of WRITE_METHODS) expect(hasCall(q, m), `${q.table}.${m}`).toBe(false);
      expect(hasCall(q, "range"), `${q.table} range`).toBe(true);
    }
  });

  it("fails loudly when a read errors", async () => {
    fake = createFakeSupabase((q) =>
      q.table === "dc_grn_allocations" ? { data: null, error: { message: "permission denied" } } : handler(q)
    );
    await expect(fetchTrace("grn", "G1")).rejects.toThrow(/Could not read DC draws from GRN lots: permission denied/);
  });

  it("stops a very long trail at the depth limit and says it stopped", async () => {
    DB = { items: [{ id: "I1", company_id: CO, item_code: "ITEM-1" }], grns: [], grn_line_items: [], delivery_challans: [], dc_line_items: [], dc_grn_allocations: [], v_dc_line_return_position: [] };
    const hops = TRACE_MAX_DEPTH + 4;
    for (let k = 0; k < hops; k++) {
      DB.grns.push(grn(`G${k}`, `GRN-${k}`, { grn_type: k === 0 ? "po_grn" : "dc_grn" }));
      DB.grn_line_items.push(grnLine(`L${k}`, `G${k}`, { received_qty: 10, accepted_qty: 10, dc_line_item_id: k === 0 ? null : `DL${k - 1}` }));
      DB.delivery_challans.push(dc(`D${k}`, `DC-${k}`, "Vendor A", { status: "fully_returned" }));
      DB.dc_line_items.push(dcLine(`DL${k}`, `D${k}`, 10, "Step"));
      DB.dc_grn_allocations.push(alloc(`A${k}`, `D${k}`, `L${k}`, 10));
      DB.v_dc_line_return_position.push(pos(`DL${k}`, 10, 10, 0));
    }
    const t = await fetchTrace("grn", "G0");
    expect(t.truncated).toBe(true);
    expect(titles(t.wentTo)).toContain("The trail continues");
    expect(titles(t.wentTo)).not.toContain(`GRN-${hops - 1}`);
  });
});

describe("findTraceDocuments", () => {
  beforeEach(() => {
    DB = baseData();
    fake = createFakeSupabase(handler);
  });

  it("finds by exact number within the company only", async () => {
    const m = await findTraceDocuments("grn", " GRN-1 ");
    expect(m).toEqual([{ type: "grn", id: "G1", number: "GRN-1", date: "2026-11-20", party: "Supplier S" }]);
  });

  it("falls back to 'ends with' so a bare serial works, and strips wildcards", async () => {
    const m = await findTraceDocuments("dc", "%2");
    expect(m.map((x) => x.number)).toEqual(["DC-2"]);
    const like = fake.queries.find((q) => hasCall(q, "ilike"))!;
    expect(like.calls.find((c) => c.method === "ilike")?.args).toEqual(["dc_number", "%2"]);
  });

  it("returns nothing for an empty search without reading", async () => {
    expect(await findTraceDocuments("grn", "   ")).toEqual([]);
    expect(fake.queries).toHaveLength(0);
  });
});

describe("statusText", () => {
  it("makes the recorded status readable without renaming it", () => {
    expect(statusText("partially_returned")).toBe("Partially returned");
    expect(statusText(null)).toBe("");
  });
});
