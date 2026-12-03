// Controls — read-only health checks. READ-ONLY: this file must never insert,
// update, delete, upsert or call an RPC (enforced by controls-readonly.test.ts).
// In particular it never runs the nightly drift check or any reconciler; it
// only reads what they and the existing check views already produced.
//
// Each check reads one named source and reports what it finds. No stock math
// here (STOCK_REGISTER_STANDARDS.md §1.3): "found" is a row count, and the
// figures shown are the source's own columns.

import { supabase } from "@/integrations/supabase/client";
import { getCompanyId } from "@/lib/auth-helpers";
import { fetchAllPages } from "@/lib/paged-read";
import { fetchNegativeAssemblyStock } from "@/lib/negative-stock-api";
import { formatDateIN, todayIST } from "@/lib/date-ist";
import { formatFlowQty } from "@/lib/item-flow";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export type ControlStatus = "clean" | "attention" | "unknown";

export interface ControlRow {
  key: string;
  primary: string;
  secondary: string;
  value: string;
  href?: string;
}

export interface ControlResult {
  status: ControlStatus;
  /** Short result, e.g. "0 items" or "3 DC lines". */
  found: string;
  /** One line of context, e.g. when the nightly check last ran. */
  detail: string | null;
  rows: ControlRow[];
}

export interface ControlDefinition {
  id: string;
  title: string;
  meaning: string;
  /** What to do when the check is not clean. Existing screens only. */
  fix: string;
  /** Where the answer comes from. */
  source: string;
  run: (companyId: string, now: Date) => Promise<ControlResult>;
}

/** A nightly run older than this is itself a finding: the check may have stopped. */
export const NIGHTLY_RUN_MAX_AGE_HOURS = 36;

const OPEN_DC_STATUSES = ["issued", "partially_returned"];

function plural(n: number, one: string, many: string): string {
  return `${formatFlowQty(n)} ${n === 1 ? one : many}`;
}

function istStamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const date = formatDateIN(todayIST(d));
  const time = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(d);
  return `${date} ${time} IST`;
}

/** Whole days between two YYYY-MM-DD dates (b − a). Calendar arithmetic, no timezone. */
export function daysBetween(a: string, b: string): number {
  const parse = (s: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : NaN;
  };
  return Math.round((parse(b) - parse(a)) / 86_400_000);
}

interface DriftRun {
  run_at: string; items_checked: number | null; items_drifting: number | null;
  new_drifting: number | null; dc_drift_pairs: number | null;
  sale_recon_mismatches: number | null; sale_shortfalls_open: number | null;
}

async function runNightlyCheck(companyId: string, now: Date): Promise<ControlResult> {
  const { data, error } = await db
    .from("stock_drift_runs")
    .select("run_at, items_checked, items_drifting, new_drifting, dc_drift_pairs, sale_recon_mismatches, sale_shortfalls_open")
    .eq("company_id", companyId)
    .order("run_at", { ascending: false })
    .limit(1);
  if (error) throw new Error(`Could not read the nightly check: ${error.message}`);
  const run = ((data ?? []) as DriftRun[])[0];
  if (!run) {
    return { status: "unknown", found: "No run recorded", detail: "The nightly stock check has never recorded a result.", rows: [] };
  }
  const ageHours = (now.getTime() - new Date(run.run_at).getTime()) / 3_600_000;
  const drifting = Number(run.items_drifting ?? 0);
  const checked = Number(run.items_checked ?? 0);
  const stale = !(ageHours <= NIGHTLY_RUN_MAX_AGE_HOURS);
  const rows: ControlRow[] = [
    { key: "checked", primary: "Items checked", secondary: "", value: formatFlowQty(checked) },
    { key: "drifting", primary: "Items where Store and ledger differ", secondary: "", value: formatFlowQty(drifting) },
    { key: "new", primary: "New since the previous run", secondary: "a posting path broke that day if above 0", value: formatFlowQty(Number(run.new_drifting ?? 0)) },
    { key: "dc", primary: "DC and item pairs out of step with the ledger", secondary: "", value: formatFlowQty(Number(run.dc_drift_pairs ?? 0)) },
    { key: "sale", primary: "Sales invoices that do not reconcile", secondary: "", value: formatFlowQty(Number(run.sale_recon_mismatches ?? 0)) },
    { key: "short", primary: "Open sale shortfalls", secondary: "", value: formatFlowQty(Number(run.sale_shortfalls_open ?? 0)) },
  ];
  return {
    status: stale || drifting > 0 ? "attention" : "clean",
    found: `${formatFlowQty(drifting)} of ${plural(checked, "item", "items")}`,
    detail: stale
      ? `Last ran ${istStamp(run.run_at)}. That is more than ${NIGHTLY_RUN_MAX_AGE_HOURS} hours ago, so the nightly check may have stopped.`
      : `Last ran ${istStamp(run.run_at)}.`,
    rows,
  };
}

interface PendingRow {
  item_id: string; item_code: string | null; description: string | null;
  stored_free: number | string | null; ledger_free: number | string | null; variance_qty: number | string | null;
}

async function runStoreVsLedger(companyId: string): Promise<ControlResult> {
  const rows = await fetchAllPages<PendingRow>("items pending verification", () =>
    db
      .from("v_stock_pending_verification")
      .select("item_id, item_code, description, stored_free, ledger_free, variance_qty")
      .eq("company_id", companyId)
      .eq("needs_verification", true)
      .order("item_id", { ascending: true })
  );
  return {
    status: rows.length === 0 ? "clean" : "attention",
    found: plural(rows.length, "item", "items"),
    detail: null,
    rows: rows.map((r) => ({
      key: r.item_id,
      primary: r.item_code ?? "",
      secondary: `${r.description ?? ""} · Store ${formatFlowQty(Number(r.stored_free ?? 0))}, ledger ${formatFlowQty(Number(r.ledger_free ?? 0))}`,
      value: formatFlowQty(Number(r.variance_qty ?? 0)),
      href: `/physical-count?item=${r.item_id}`,
    })),
  };
}

async function runNegativeStock(companyId: string): Promise<ControlResult> {
  // Same read the dashboard uses, so both screens always agree.
  const rows = await fetchNegativeAssemblyStock(companyId);
  return {
    status: rows.length === 0 ? "clean" : "attention",
    found: plural(rows.length, "item", "items"),
    detail: null,
    rows: rows.map((r) => ({
      key: r.item_id,
      primary: r.item_code,
      secondary: `${r.description}${r.open_po_qty > 0 ? ` · ${formatFlowQty(r.open_po_qty)} on open POs` : ""}`,
      value: formatFlowQty(r.negative_qty),
      href: `/physical-count?item=${r.item_id}`,
    })),
  };
}

interface DcDriftRow {
  dc_id: string; dc_number: string | null; item_id: string; item_code: string | null;
  target_qty: number | string | null; posted: number | string | null; gap: number | string | null;
}

async function runDcVsLedger(companyId: string): Promise<ControlResult> {
  const rows = await fetchAllPages<DcDriftRow>("DC ledger check", () =>
    db
      .from("v_dc_ledger_drift")
      .select("dc_id, dc_number, item_id, item_code, target_qty, posted, gap")
      .eq("company_id", companyId)
      .order("dc_number", { ascending: true })
      .order("item_id", { ascending: true })
  );
  return {
    status: rows.length === 0 ? "clean" : "attention",
    found: plural(rows.length, "DC line", "DC lines"),
    detail: null,
    rows: rows.map((r) => ({
      key: `${r.dc_id}-${r.item_id}`,
      primary: r.dc_number ?? "",
      secondary: `${r.item_code ?? ""} · DC says ${formatFlowQty(Number(r.target_qty ?? 0))}, ledger has ${formatFlowQty(Number(r.posted ?? 0))}`,
      value: formatFlowQty(Number(r.gap ?? 0)),
      href: `/delivery-challans/${r.dc_id}`,
    })),
  };
}

interface SaleRow { invoice_id: string; invoice_number: string | null; invoice_date: string | null; status: string | null }

async function runSalesReconcile(companyId: string): Promise<ControlResult> {
  const rows = await fetchAllPages<SaleRow>("sales reconciliation", () =>
    db
      .from("v_sale_reconciliation")
      .select("invoice_id, invoice_number, invoice_date, status")
      .eq("company_id", companyId)
      .eq("ok", false)
      .order("invoice_id", { ascending: true })
  );
  return {
    status: rows.length === 0 ? "clean" : "attention",
    found: plural(rows.length, "invoice", "invoices"),
    detail: null,
    rows: rows.map((r) => ({
      key: r.invoice_id,
      primary: r.invoice_number ?? "(no number)",
      secondary: r.invoice_date ? formatDateIN(r.invoice_date) : "",
      value: r.status ?? "",
      href: `/invoices/${r.invoice_id}`,
    })),
  };
}

interface OverdueRow { id: string; dc_number: string | null; party_name: string | null; return_due_date: string }

async function runOverdueDcs(companyId: string, now: Date): Promise<ControlResult> {
  const today = todayIST(now);
  const rows = await fetchAllPages<OverdueRow>("open delivery challans", () =>
    db
      .from("delivery_challans")
      .select("id, dc_number, party_name, return_due_date")
      .eq("company_id", companyId)
      .in("status", OPEN_DC_STATUSES)
      .lt("return_due_date", today)
      .order("return_due_date", { ascending: true })
      .order("id", { ascending: true })
  );
  return {
    status: rows.length === 0 ? "clean" : "attention",
    found: plural(rows.length, "DC", "DCs"),
    detail: null,
    rows: rows.map((r) => {
      const days = daysBetween(r.return_due_date, today);
      return {
        key: r.id,
        primary: r.dc_number ?? "",
        secondary: `${r.party_name ?? ""} · due ${formatDateIN(r.return_due_date)}`,
        value: `${days} day${days === 1 ? "" : "s"} late`,
        href: `/delivery-challans/${r.id}`,
      };
    }),
  };
}

export const CONTROLS: ControlDefinition[] = [
  {
    id: "nightly",
    title: "Nightly stock check ran and found no difference",
    meaning: "Every night the system compares each item's Store figure with its ledger.",
    fix: "If it has not run, or items differ, report it to the admin. Nothing to do on this screen.",
    source: "stock_drift_runs (latest run)",
    run: runNightlyCheck,
  },
  {
    id: "store-vs-ledger",
    title: "Store stock matches the ledger, right now",
    meaning: "Items where the Store figure and the ledger disagree at this moment.",
    fix: "Count the item and enter it in Physical Count. It goes for approval as usual.",
    source: "v_stock_pending_verification",
    run: (companyId) => runStoreVsLedger(companyId),
  },
  {
    id: "negative",
    title: "No item has negative Store stock",
    meaning: "More was issued than the system had in Store.",
    fix: "Count the item and enter it in Physical Count.",
    source: "items.stock_free below zero (same read as the dashboard)",
    run: (companyId) => runNegativeStock(companyId),
  },
  {
    id: "dc-vs-ledger",
    title: "DCs match the ledger",
    meaning: "What each issued DC says went out equals what the ledger recorded for it.",
    fix: "Open the DC to see the line. Report it to the admin; do not edit the DC to force a match.",
    source: "v_dc_ledger_drift",
    run: (companyId) => runDcVsLedger(companyId),
  },
  {
    id: "sales",
    title: "Sales invoices reconcile",
    meaning: "For each completed sale, dispatch, backflush and cancellations add up.",
    fix: "Open the invoice. Report it to the admin.",
    source: "v_sale_reconciliation",
    run: (companyId) => runSalesReconcile(companyId),
  },
  {
    id: "overdue-dcs",
    title: "No DC is past its return due date",
    meaning: "Material out at a vendor after the date it was due back.",
    fix: "Follow up with the vendor, or record the return GRN if the material is back.",
    source: "delivery_challans (issued or partially returned, return due date before today)",
    run: runOverdueDcs,
  },
];

export async function resolveControlsCompany(): Promise<string> {
  const companyId = await getCompanyId();
  if (!companyId) throw new Error("Controls: no company for this login.");
  return companyId;
}
