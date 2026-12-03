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

import { fetchDocLinks, fetchDocStockEntries, flattenLinks, type DocLink } from "@/lib/document-flow-api";
import type { TraceNode } from "@/lib/trace-api";

const grn = (id: string, number: string, over: Row = {}): Row => ({
  id, company_id: CO, grn_number: number, grn_date: "2026-11-20", grn_type: "po_grn", vendor_name: null,
  po_id: null, po_number: null, status: "recorded", grn_stage: "closed", ...over,
});
const grnLine = (id: string, grn_id: string, over: Row = {}): Row => ({
  id, company_id: CO, grn_id, item_id: "I1", description: "Test gear", drawing_number: "DRG-1", unit: "NOS",
  received_qty: 0, accepted_qty: 0, store_confirmed_qty: 0, dc_line_item_id: null, ...over,
});
const ledger = (id: string, over: Row = {}): Row => ({
  id, company_id: CO, item_id: "I1", item_code: "ITEM-1", item_description: "Test gear",
  transaction_type: "grn_receipt", transaction_date: "2026-11-21", created_at: "2026-11-21T05:00:00Z",
  qty_in: 0, qty_out: 0, from_state: null, to_state: null, reference_type: "grn", reference_id: "G1",
  reverses_ledger_id: null, balance_qty: 12345, ...over,
});

function baseData(): Record<string, Row[]> {
  return {
    items: [{ id: "I1", company_id: CO, item_code: "ITEM-1", unit: "NOS" }, { id: "I2", company_id: CO, item_code: "ITEM-2", unit: "KGS" }],
    grns: [
      grn("G1", "GRN-1", { po_id: "P1", po_number: "PO-1", vendor_name: "Supplier S", grn_stage: "awaiting_store" }),
      grn("G2", "GRN-2", { grn_type: "dc_grn", vendor_name: "Vendor A", grn_stage: "quality_pending" }),
      grn("G3", "GRN-3", { grn_type: "dc_grn", status: "deleted" }),
      grn("G5", "GRN-5", { po_id: "P1", po_number: "PO-1", grn_date: "2026-11-10" }),
      grn("G6", "GRN-6", { po_id: "P1", po_number: "PO-1", status: "deleted", grn_stage: "draft" }),
      grn("GX", "GRN-X", { company_id: OTHER, po_id: "P1", po_number: "PO-1" }),
    ],
    grn_line_items: [
      grnLine("L1", "G1", { received_qty: 100, accepted_qty: 100, store_confirmed_qty: 40 }),
      grnLine("L1b", "G1", { item_id: "I2", description: "Test rod", drawing_number: "DRG-2", unit: "KGS", received_qty: 10, accepted_qty: 10 }),
      grnLine("L2", "G2", { received_qty: 50, accepted_qty: 48, dc_line_item_id: "DL1" }),
      grnLine("L3", "G3", { received_qty: 5, accepted_qty: 5, dc_line_item_id: "DL1" }),
      grnLine("LX", "GX", { company_id: OTHER, received_qty: 999 }),
    ],
    delivery_challans: [
      { id: "D1", company_id: CO, dc_number: "DC-1", dc_date: "2026-11-22", party_name: "Vendor A", status: "partially_returned", return_due_date: "2026-12-10" },
      { id: "D4", company_id: CO, dc_number: "DC-4", dc_date: "2026-11-23", party_name: "Vendor D", status: "issued", return_due_date: null },
    ],
    dc_line_items: [
      { id: "DL1", company_id: CO, dc_id: "D1", item_id: "I1", item_code: "ITEM-1", description: "Test gear", quantity: 60, unit: "NOS", nature_of_process: "Turning - CNC" },
      { id: "DL4", company_id: CO, dc_id: "D4", item_id: "I2", item_code: "ITEM-2", description: "Test rod", quantity: 7, unit: "KGS", nature_of_process: "Cutting" },
    ],
    dc_grn_allocations: [
      { id: "A1", company_id: CO, dc_id: "D1", grn_line_item_id: "L1", item_id: "I1", qty_allocated: 60, reversed_at: null },
      { id: "A9", company_id: CO, dc_id: "D4", grn_line_item_id: "L1", item_id: "I1", qty_allocated: 30, reversed_at: "2026-11-25T00:00:00Z" },
    ],
    v_dc_line_return_position: [
      { dc_line_item_id: "DL1", sent_qty: 60, returned_direct_qty: 50, consumed_in_weldment_qty: 0, pending_qty: 10 },
      { dc_line_item_id: "DL4", sent_qty: 7, returned_direct_qty: 0, consumed_in_weldment_qty: 0, pending_qty: 7 },
    ],
    v_grn_line_next_action: [
      { company_id: CO, grn_id: "G1", grn_line_item_id: "L1b", held_available: 10, next_action: "post_to_store", action_label: "Post to Store", after_message: "Stock will be added to free stock." },
      { company_id: CO, grn_id: "G1", grn_line_item_id: "L1", held_available: 0, next_action: "issued_on_dc", action_label: "Used on DC-1 (60)", after_message: null },
    ],
    rm_conversion_grn_allocations: [],
    awo_grn_allocations: [],
    awo_line_items: [],
    assembly_work_orders: [],
    job_card_grn_allocations: [],
    job_cards: [],
    stock_ledger: [
      ledger("S2", { created_at: "2026-11-21T06:00:00Z", qty_in: 40, from_state: "incoming", to_state: "free" }),
      ledger("S1", { created_at: "2026-11-21T05:00:00Z", transaction_type: "rejection_writeoff", qty_out: 2, from_state: "incoming", to_state: "scrap" }),
      ledger("S3", { created_at: "2026-11-22T05:00:00Z", reference_type: "grn_line", reference_id: "L1b", item_id: "I2", item_code: "ITEM-2", item_description: "Test rod", qty_in: 10, from_state: "incoming", to_state: "free", reverses_ledger_id: "S0" }),
      ledger("S4", { reference_type: "delivery_challan", reference_id: "D1", transaction_type: "dc_issue", qty_out: 60, from_state: "free", to_state: "in_process" }),
      ledger("S5", { reference_type: "dc_line_conversion", reference_id: "DL1", transaction_type: "manual_adjustment", qty_in: 1, qty_out: 1 }),
      ledger("S6", { reference_type: "physical_count", reference_id: "G1", qty_in: 500 }),
      ledger("S7", { reference_type: "grn", reference_id: "G2", qty_in: 48 }),
      ledger("SX", { company_id: OTHER, qty_in: 999 }),
    ],
  };
}

const handler = (q: RecordedQuery) => ({ data: applyFilters(q, DB[q.table] ?? []) });
const show = (links: DocLink[]) =>
  links.map((l) => `${l.kind}: ${l.title}${l.status ? ` [${l.status.value}]` : ""}${l.subtitle ? ` (${l.subtitle})` : ""}${l.action ? ` <${l.action}>` : ""}${l.details.length ? " | " + l.details.join(" | ") : ""}${l.note ? ` ~ ${l.note}` : ""}`);

describe("fetchDocLinks", () => {
  beforeEach(() => {
    DB = baseData();
    fake = createFakeSupabase(handler);
  });

  it("GRN: PO before; Store and the DC that drew from it after; what is still on the GRN is open, in the database's words", async () => {
    const l = await fetchDocLinks("grn", "G1");
    expect(show(l.before)).toEqual(["po: PO-1 (Supplier: Supplier S)"]);
    expect(l.before[0].href).toBe("/purchase-orders/P1");
    expect(show(l.after)).toEqual([
      "store: Posted to Store | ITEM-1 · Test gear: 40 NOS",
      "dc: DC-1 [partially_returned] (22-Nov-2026 · Vendor A) | ITEM-1 · Test gear: 60 NOS drawn from this GRN line",
    ]);
    expect(l.after[1].href).toBe("/delivery-challans/D1");
    expect(show(l.open)).toEqual([
      "pending: Still on this GRN <Post to Store> | ITEM-2 · Test rod: 10 KGS ~ Stock will be added to free stock.",
    ]);
  });

  it("GRN: a reversed draw is not a link, and it goes one step only", async () => {
    const l = await fetchDocLinks("grn", "G1");
    const all = [...l.before, ...l.after, ...l.open].map((x) => x.title);
    expect(all).not.toContain("DC-4");
    expect(all).not.toContain("GRN-2"); // the return against DC-1 is two steps away
    expect(all).not.toContain("The trail continues");
    expect(fake.queries.some((q) => q.table === "v_dc_line_return_position")).toBe(false);
  });

  it("return GRN: the DC it came back against is before it", async () => {
    const l = await fetchDocLinks("grn", "G2");
    expect(show(l.before)).toEqual(["dc: DC-1 [partially_returned] (22-Nov-2026 · Vendor A) | This GRN is a return against it"]);
    expect(show(l.open)).toEqual(["pending: Nothing recorded after this GRN line yet | ITEM-1 · Test gear"]);
  });

  it("DC: the GRN lot it drew before; the return GRN after; what is still out is open; a deleted GRN is not a return", async () => {
    const l = await fetchDocLinks("dc", "D1");
    expect(show(l.before)).toEqual(["grn: GRN-1 [awaiting_store] (20-Nov-2026 · Supplier S) | ITEM-1 · Test gear: 60 NOS drawn from it"]);
    expect(show(l.after)).toEqual(["grn: GRN-2 [quality_pending] (20-Nov-2026 · Vendor A) | ITEM-1 · Test gear: 50 NOS received back against this DC line"]);
    expect(show(l.open)).toEqual(["pending: Still out at Vendor A | ITEM-1 · Test gear: 10 NOS · due back 10-Dec-2026"]);
    expect([...l.after, ...l.open].map((x) => x.title)).not.toContain("GRN-3");
  });

  it("DC issued from Store with no return: says so", async () => {
    const l = await fetchDocLinks("dc", "D4");
    expect(show(l.before)).toEqual(["store: Issued from Store | ITEM-2 · Test rod"]);
    expect(show(l.after)).toEqual([]);
    expect(show(l.open)).toEqual(["pending: Still out at Vendor D | ITEM-2 · Test rod: 7 KGS"]);
  });

  it("PO: nothing before; its live GRNs after, oldest first, with their stage; deleted and other companies' GRNs left out", async () => {
    const l = await fetchDocLinks("po", "P1");
    expect(l.before).toEqual([]);
    expect(show(l.after)).toEqual(["grn: GRN-5 [closed] (10-Nov-2026)", "grn: GRN-1 [awaiting_store] (20-Nov-2026)"]);
    expect(l.after.map((x) => x.href)).toEqual(["/grn/G5", "/grn/G1"]);
    expect(l.open).toEqual([]);
  });

  it("every read is scoped to the company (the position view is scoped by company-scoped line ids)", async () => {
    await fetchDocLinks("grn", "G1");
    await fetchDocLinks("dc", "D1");
    await fetchDocLinks("po", "P1");
    for (const q of fake.queries) {
      if (q.table === "v_dc_line_return_position") expect(hasCall(q, "in", "dc_line_item_id")).toBe(true);
      else expect(hasCall(q, "eq", "company_id", CO), `${q.table} must be company-scoped`).toBe(true);
    }
  });

  it("fails loudly when a read fails or the document is not this company's", async () => {
    await expect(fetchDocLinks("grn", "GX")).rejects.toThrow("not found for your company");
    fake = createFakeSupabase((q) => (q.table === "dc_grn_allocations" ? { data: null, error: { message: "permission denied" } } : handler(q)));
    await expect(fetchDocLinks("grn", "G1")).rejects.toThrow("permission denied");
  });
});

describe("flattenLinks", () => {
  const n = (over: Partial<TraceNode>): TraceNode => ({ key: "k", kind: "use", title: "t", lines: [], children: [], ...over });
  it("lists a document reached from two lines once, with both lines", () => {
    const dcA = (brief: string) => n({ kind: "dc", title: "DC-9", href: "/delivery-challans/9", lines: ["1-Dec-2026 · V · Issued", brief], brief, status: { kind: "dc", value: "issued" } });
    const out = flattenLinks([
      n({ title: "ITEM-A", children: [dcA("5 NOS drawn from this GRN line")] }),
      n({ title: "ITEM-B", children: [dcA("7 NOS drawn from this GRN line")] }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].subtitle).toBe("1-Dec-2026 · V");
    expect(out[0].details).toEqual(["ITEM-A: 5 NOS drawn from this GRN line", "ITEM-B: 7 NOS drawn from this GRN line"]);
  });
  it("keeps different open actions apart", () => {
    const held = (label: string) => n({ kind: "pending", title: "Still on this GRN", brief: "1 NOS", action: { label, note: "" } });
    const out = flattenLinks([n({ title: "A", children: [held("Post to Store")] }), n({ title: "B", children: [held("Post Goods Receipt")] })]);
    expect(out.map((o) => o.action)).toEqual(["Post to Store", "Post Goods Receipt"]);
  });
});

describe("fetchDocStockEntries", () => {
  beforeEach(() => {
    DB = baseData();
    fake = createFakeSupabase(handler);
  });

  it("GRN: the entries posted against the GRN and its lines, oldest first, as posted", async () => {
    const e = await fetchDocStockEntries("grn", "G1");
    expect(e.map((x) => `${x.id} ${x.date} ${x.entry} | ${x.item} | ${x.moved} | ${x.qty}${x.reversal ? " (reversal)" : ""}`)).toEqual([
      "S1 21-Nov-2026 Rejection Write-Off | ITEM-1 · Test gear | Incoming → scrap | −2 NOS",
      "S2 21-Nov-2026 GRN Receipt | ITEM-1 · Test gear | Incoming → Free | +40 NOS",
      "S3 21-Nov-2026 GRN Receipt | ITEM-2 · Test rod | Incoming → Free | +10 KGS (reversal)",
    ]);
  });

  it("does not pick up another document's entries, another reference type with the same id, or another company", async () => {
    const ids = (await fetchDocStockEntries("grn", "G1")).map((x) => x.id);
    expect(ids).not.toContain("S6");
    expect(ids).not.toContain("S7");
    expect(ids).not.toContain("SX");
    expect(ids).not.toContain("S4");
  });

  it("DC: its own entries and its line conversions; in and out on one row are both shown", async () => {
    const e = await fetchDocStockEntries("dc", "D1");
    expect(e.map((x) => `${x.id} ${x.entry} | ${x.moved} | ${x.qty}`)).toEqual([
      "S4 DC Issue | Free → In Process | −60 NOS",
      "S5 Manual Adjustment |  | +1 / −1 NOS",
    ]);
  });

  it("a purchase order has none and reads nothing", async () => {
    expect(await fetchDocStockEntries("po", "P1")).toEqual([]);
    expect(fake.queries).toEqual([]);
  });

  it("never reads a balance column, is company-scoped, and writes nothing", async () => {
    await fetchDocStockEntries("grn", "G1");
    await fetchDocStockEntries("dc", "D1");
    for (const q of fake.queries) {
      expect(hasCall(q, "eq", "company_id", CO), `${q.table} must be company-scoped`).toBe(true);
      for (const m of WRITE_METHODS) expect(hasCall(q, m)).toBe(false);
      if (q.table === "stock_ledger") {
        const cols = String(q.calls.find((c) => c.method === "select")?.args[0]);
        expect(cols).not.toContain("balance");
        expect(cols).not.toContain("*");
        expect(hasCall(q, "in", "reference_type")).toBe(true);
      }
    }
    expect(fake.rpcCalls).toEqual([]);
  });

  it("fails loudly when the ledger cannot be read", async () => {
    fake = createFakeSupabase((q) => (q.table === "stock_ledger" ? { data: null, error: { message: "permission denied for table stock_ledger" } } : handler(q)));
    await expect(fetchDocStockEntries("grn", "G1")).rejects.toThrow("permission denied for table stock_ledger");
  });
});
