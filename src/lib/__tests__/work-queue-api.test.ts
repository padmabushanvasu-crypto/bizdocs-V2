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

import { fetchAlertCount, fetchDcQueue, fetchGrnQueues, fetchPoQueue, groupGrnQueue, PO_RECEIVABLE_STATUSES } from "@/lib/work-queue-api";
import type { GrnPendingAgeingRow } from "@/lib/grn-api";

const line = (over: Partial<GrnPendingAgeingRow> & { company_id?: string }): Row => ({
  company_id: CO, grn_id: "G1", grn_number: "GRN-1", grn_type: "po_grn", grn_stage: "awaiting_store", vendor_name: "Supplier S",
  received_by: null, recorded_at: "2026-11-20T05:00:00Z", age_days: 3, grn_line_item_id: "L1", item_id: "I1",
  description: "Test gear", received_qty: 10, pending_step: "store_pending", action_label: "Post to Store", ...over,
});

function baseData(): Record<string, Row[]> {
  return {
    v_grn_pending_ageing: [
      line({ grn_id: "G1", grn_number: "GRN-1", grn_line_item_id: "L1", age_days: 3 }),
      line({ grn_id: "G1", grn_number: "GRN-1", grn_line_item_id: "L2", age_days: 3, description: "Test rod", action_label: "Post Goods Receipt" }),
      line({ grn_id: "G2", grn_number: "GRN-2", grn_line_item_id: "L3", age_days: 12, vendor_name: "Vendor A" }),
      line({ grn_id: "G3", grn_number: "GRN-3", grn_line_item_id: "L4", age_days: 0, pending_step: "qc_pending", grn_stage: "quality_pending", action_label: "QC pending" }),
      line({ grn_id: "GX", grn_number: "GRN-X", grn_line_item_id: "LX", company_id: OTHER, age_days: 99 }),
    ],
    purchase_orders: [
      { id: "P1", company_id: CO, po_number: "PO-1", po_date: "2026-11-20", vendor_name: "Supplier S", status: "issued" },
      { id: "P2", company_id: CO, po_number: "PO-2", po_date: "2026-11-01", vendor_name: "Supplier T", status: "partially_received" },
      { id: "P3", company_id: CO, po_number: "PO-3", po_date: "2026-11-05", vendor_name: "Supplier U", status: "pending_approval" },
      { id: "P4", company_id: CO, po_number: "PO-4", po_date: "2026-10-01", vendor_name: "Supplier V", status: "fully_received" },
      { id: "P5", company_id: CO, po_number: "PO-5", po_date: "2026-10-02", vendor_name: "Supplier W", status: "draft" },
      { id: "PX", company_id: OTHER, po_number: "PO-X", po_date: "2026-01-01", vendor_name: "Someone else", status: "issued" },
    ],
    delivery_challans: [
      { id: "D1", company_id: CO, dc_number: "DC-1", party_name: "Vendor A", return_due_date: "2026-12-10", status: "issued" },
      { id: "D2", company_id: CO, dc_number: "DC-2", party_name: "Vendor B", return_due_date: "2026-11-28", status: "partially_returned" },
      { id: "D3", company_id: CO, dc_number: "DC-3", party_name: "Vendor C", return_due_date: null, status: "issued" },
      { id: "D4", company_id: CO, dc_number: "DC-4", party_name: "Vendor D", return_due_date: "2026-12-03", status: "issued" },
      { id: "D5", company_id: CO, dc_number: "DC-5", party_name: "Vendor E", return_due_date: "2026-01-01", status: "fully_returned" },
      { id: "D6", company_id: CO, dc_number: "DC-6", party_name: "Vendor F", return_due_date: "2026-01-01", status: "draft" },
      { id: "DX", company_id: OTHER, dc_number: "DC-X", party_name: "Someone else", return_due_date: "2026-01-01", status: "issued" },
    ],
    stock_alerts: [
      { id: "A1", company_id: CO, item_type: "component" },
      { id: "A2", company_id: CO, item_type: "raw_material" },
      { id: "A3", company_id: CO, item_type: "service" },
      { id: "A4", company_id: CO, item_type: "finished_good" },
      { id: "A5", company_id: CO, item_type: "asset" },
      { id: "AX", company_id: OTHER, item_type: "component" },
    ],
  };
}

const handler = (q: RecordedQuery) => ({ data: applyFilters(q, DB[q.table] ?? []) });

describe("work queue reads", () => {
  beforeEach(() => {
    DB = baseData();
    fake = createFakeSupabase(handler);
  });

  it("GRN queues: one row per GRN, oldest first, with the view's own age and action words", async () => {
    const q = await fetchGrnQueues(CO);
    expect(q.store_pending.map((r) => `${r.doc} | ${r.party} | ${r.detail} | ${r.waiting} | ${r.status?.value} | ${r.href}`)).toEqual([
      "GRN-2 | Vendor A | Test gear · Post to Store | 12 days | awaiting_store | /grn/G2",
      "GRN-1 | Supplier S | 2 lines · Post to Store, Post Goods Receipt | 3 days | awaiting_store | /grn/G1",
    ]);
    expect(q.qc_pending.map((r) => `${r.doc} | ${r.detail} | ${r.waiting} | ${r.status?.value}`)).toEqual([
      "GRN-3 | Test gear · QC pending | Today | quality_pending",
    ]);
  });

  it("grouping never mixes the two steps and reports one day in the singular", () => {
    const rows = [
      line({ grn_id: "G9", grn_number: "GRN-9", grn_line_item_id: "a", age_days: 1 }),
      line({ grn_id: "G9", grn_number: "GRN-9", grn_line_item_id: "b", age_days: 1, pending_step: "qc_pending" }),
    ] as unknown as GrnPendingAgeingRow[];
    expect(groupGrnQueue(rows, "store_pending").map((r) => `${r.detail} | ${r.waiting}`)).toEqual(["Test gear · Post to Store | 1 day"]);
    expect(groupGrnQueue(rows, "qc_pending")).toHaveLength(1);
  });

  it("PO queue: only the statuses asked for, oldest first", async () => {
    expect((await fetchPoQueue(CO, PO_RECEIVABLE_STATUSES)).map((r) => `${r.doc} | ${r.party} | ${r.waiting} | ${r.status?.value}`).sort()).toEqual([
      "PO-1 | Supplier S | Dated 20-Nov-2026 | issued",
      "PO-2 | Supplier T | Dated 01-Nov-2026 | partially_received",
    ]);
    expect((await fetchPoQueue(CO, ["pending_approval"])).map((r) => r.doc)).toEqual(["PO-3"]);
    const q = fake.queries.find((x) => x.table === "purchase_orders")!;
    expect(hasCall(q, "order", "po_date")).toBe(true);
  });

  it("DC queue: issued or partly returned only; earliest due first, no due date last; late is due before today", async () => {
    const rows = await fetchDcQueue(CO, "2026-12-03");
    expect(rows.map((r) => `${r.doc} | ${r.waiting} | ${r.late}`)).toEqual([
      "DC-2 | Due 28-Nov-2026 · 5 days late | true",
      "DC-4 | Due 03-Dec-2026 | false",
      "DC-1 | Due 10-Dec-2026 | false",
      "DC-3 | No due date | false",
    ]);
  });

  it("alert count: the same item types the Stock Alerts board lists", async () => {
    expect(await fetchAlertCount(CO)).toBe(2);
  });

  it("every read is company-scoped and nothing is written", async () => {
    await fetchGrnQueues(CO);
    await fetchPoQueue(CO, PO_RECEIVABLE_STATUSES);
    await fetchDcQueue(CO, "2026-12-03");
    await fetchAlertCount(CO);
    expect(fake.queries.map((q) => q.table).sort()).toEqual(["delivery_challans", "purchase_orders", "stock_alerts", "v_grn_pending_ageing"]);
    for (const q of fake.queries) {
      expect(hasCall(q, "eq", "company_id", CO), `${q.table} must be company-scoped`).toBe(true);
      for (const m of WRITE_METHODS) expect(hasCall(q, m)).toBe(false);
    }
    expect(fake.rpcCalls).toEqual([]);
  });

  it("a failed read throws; it never comes back as an empty list", async () => {
    fake = createFakeSupabase(() => ({ data: null, error: { message: "permission denied" } }));
    await expect(fetchGrnQueues(CO)).rejects.toBeTruthy();
    await expect(fetchPoQueue(CO, ["issued"])).rejects.toThrow("permission denied");
    await expect(fetchDcQueue(CO)).rejects.toThrow("permission denied");
    await expect(fetchAlertCount(CO)).rejects.toThrow("permission denied");
  });
});
