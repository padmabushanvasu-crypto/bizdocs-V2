import { describe, it, expect, vi, beforeEach } from "vitest";
import { createFakeSupabase, hasCall, WRITE_METHODS, type FakeHandler } from "@/test/fake-supabase";

const COMPANY = "company-1";
let fake = createFakeSupabase(() => ({ data: [] }));
const negative = vi.fn(async (_companyId: string) => [] as unknown[]);

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => fake.client.from(table),
    rpc: (name: string) => fake.client.rpc(name),
  },
}));
vi.mock("@/lib/auth-helpers", () => ({ getCompanyId: vi.fn(async () => COMPANY) }));
vi.mock("@/lib/negative-stock-api", () => ({ fetchNegativeAssemblyStock: (companyId: string) => negative(companyId) }));

import { CONTROLS, daysBetween, NIGHTLY_RUN_MAX_AGE_HOURS, resolveControlsCompany } from "@/lib/controls-api";
import { getCompanyId } from "@/lib/auth-helpers";

const NOW = new Date("2026-12-03T06:00:00Z"); // 11:30 IST on 3 Dec
const use = (handler: FakeHandler) => { fake = createFakeSupabase(handler); };
const control = (id: string) => CONTROLS.find((c) => c.id === id)!;
const run = (id: string) => control(id).run(COMPANY, NOW);

const RUN = {
  run_at: "2026-12-02T22:30:00Z", items_checked: 2363, items_drifting: 0, new_drifting: 0,
  dc_drift_pairs: 3, sale_recon_mismatches: 0, sale_shortfalls_open: 0,
};

describe("Controls checks", () => {
  beforeEach(() => {
    negative.mockReset();
    negative.mockResolvedValue([]);
    use(() => ({ data: [] }));
  });

  it("covers six checks, each with a source and a fix", () => {
    expect(CONTROLS.map((c) => c.id)).toEqual(["nightly", "store-vs-ledger", "negative", "dc-vs-ledger", "sales", "overdue-dcs"]);
    for (const c of CONTROLS) {
      expect(c.source.length).toBeGreaterThan(0);
      expect(c.fix.length).toBeGreaterThan(0);
    }
  });

  it("nightly: clean when the latest run is recent and nothing differs", async () => {
    use((q) => ({ data: q.table === "stock_drift_runs" ? [RUN] : [] }));
    const r = await run("nightly");
    expect(r.status).toBe("clean");
    expect(r.found).toBe("0 of 2,363 items");
    expect(r.detail).toBe("Last ran 03-Dec-2026 04:00 IST.");
    const q = fake.queries[0];
    expect(hasCall(q, "eq", "company_id", COMPANY)).toBe(true);
    expect(q.calls.find((c) => c.method === "order")?.args).toEqual(["run_at", { ascending: false }]);
  });

  it("nightly: needs attention when items differ", async () => {
    use(() => ({ data: [{ ...RUN, items_drifting: 4 }] }));
    expect((await run("nightly")).status).toBe("attention");
  });

  it("nightly: a run that is too old is itself a finding, even if it was clean", async () => {
    use(() => ({ data: [{ ...RUN, run_at: "2026-11-30T22:30:00Z" }] }));
    const r = await run("nightly");
    expect(r.status).toBe("attention");
    expect(r.detail).toContain(`more than ${NIGHTLY_RUN_MAX_AGE_HOURS} hours ago`);
  });

  it("nightly: no run at all is 'not known', never clean", async () => {
    const r = await run("nightly");
    expect(r.status).toBe("unknown");
  });

  it("store vs ledger: lists items that need verification, with a link to Physical Count", async () => {
    use((q) => ({
      data: q.table === "v_stock_pending_verification"
        ? [{ item_id: "i1", item_code: "ITEM-1", description: "Test part", stored_free: 10, ledger_free: 7, variance_qty: 3 }]
        : [],
    }));
    const r = await run("store-vs-ledger");
    expect(r.status).toBe("attention");
    expect(r.found).toBe("1 item");
    expect(r.rows[0]).toMatchObject({ primary: "ITEM-1", value: "3", href: "/physical-count?item=i1" });
    const q = fake.queries[0];
    expect(hasCall(q, "eq", "company_id", COMPANY)).toBe(true);
    expect(hasCall(q, "eq", "needs_verification", true)).toBe(true);
    expect(hasCall(q, "range")).toBe(true);
  });

  it("negative stock: uses the dashboard's own read and reports its rows", async () => {
    negative.mockResolvedValue([
      { item_id: "i2", item_code: "ITEM-2", description: "Gear", negative_qty: -6, first_negative_at: null, open_po_qty: 10 },
    ]);
    const r = await run("negative");
    expect(negative).toHaveBeenCalledWith(COMPANY);
    expect(r.status).toBe("attention");
    expect(r.rows[0]).toMatchObject({ primary: "ITEM-2", value: "-6", secondary: "Gear · 10 on open POs" });
  });

  it("DC vs ledger: clean when the view is empty, otherwise one row per DC line", async () => {
    expect((await run("dc-vs-ledger")).status).toBe("clean");
    use((q) => ({
      data: q.table === "v_dc_ledger_drift"
        ? [{ dc_id: "d1", dc_number: "DC-1", item_id: "i1", item_code: "ITEM-1", target_qty: 50, posted: 40, gap: 10 }]
        : [],
    }));
    const r = await run("dc-vs-ledger");
    expect(r.found).toBe("1 DC line");
    expect(r.rows[0]).toMatchObject({ primary: "DC-1", value: "10", href: "/delivery-challans/d1" });
    expect(hasCall(fake.queries[0], "eq", "company_id", COMPANY)).toBe(true);
  });

  it("sales: asks only for invoices that do not reconcile", async () => {
    use((q) => ({ data: q.table === "v_sale_reconciliation" ? [{ invoice_id: "v1", invoice_number: "INV-1", invoice_date: "2026-11-30", status: "sale_complete" }] : [] }));
    const r = await run("sales");
    expect(r.status).toBe("attention");
    expect(r.rows[0]).toMatchObject({ primary: "INV-1", secondary: "30-Nov-2026", href: "/invoices/v1" });
    expect(hasCall(fake.queries[0], "eq", "ok", false)).toBe(true);
    expect(hasCall(fake.queries[0], "eq", "company_id", COMPANY)).toBe(true);
  });

  it("overdue DCs: open DCs with a due date before today in IST, oldest first", async () => {
    use((q) => ({ data: q.table === "delivery_challans" ? [{ id: "d9", dc_number: "DC-9", party_name: "Vendor A", return_due_date: "2026-11-28" }] : [] }));
    const r = await run("overdue-dcs");
    expect(r.status).toBe("attention");
    expect(r.rows[0]).toMatchObject({ primary: "DC-9", secondary: "Vendor A · due 28-Nov-2026", value: "5 days late", href: "/delivery-challans/d9" });
    const q = fake.queries[0];
    expect(hasCall(q, "eq", "company_id", COMPANY)).toBe(true);
    expect(q.calls.find((c) => c.method === "in")?.args).toEqual(["status", ["issued", "partially_returned"]]);
    expect(hasCall(q, "lt", "return_due_date", "2026-12-03")).toBe(true);
  });

  it("every check reads only, and fails loudly on a database error", async () => {
    for (const c of CONTROLS) {
      use(() => ({ data: [] }));
      await c.run(COMPANY, NOW);
      expect(fake.rpcCalls, c.id).toEqual([]);
      for (const q of fake.queries) for (const m of WRITE_METHODS) expect(hasCall(q, m), `${c.id} ${q.table}.${m}`).toBe(false);
    }
    for (const c of CONTROLS.filter((x) => x.id !== "negative")) {
      use(() => ({ data: null, error: { message: "permission denied" } }));
      await expect(c.run(COMPANY, NOW), c.id).rejects.toThrow(/permission denied/);
    }
    negative.mockRejectedValue(new Error("ledger read failed"));
    await expect(run("negative")).rejects.toThrow(/ledger read failed/);
  });

  it("daysBetween counts calendar days", () => {
    expect(daysBetween("2026-11-28", "2026-12-03")).toBe(5);
    expect(daysBetween("2026-12-03", "2026-12-03")).toBe(0);
    expect(daysBetween("2026-02-28", "2026-03-01")).toBe(1);
  });

  it("refuses to run without a company", async () => {
    vi.mocked(getCompanyId).mockResolvedValueOnce(null);
    await expect(resolveControlsCompany()).rejects.toThrow(/no company/);
  });
});
