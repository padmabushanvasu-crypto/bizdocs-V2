// Work queue — read-only. Never writes, never calls an RPC.
//
// The home page of the new layout: what is waiting, by the kind of work, each
// row opening the existing page where that work is done. Every section comes
// from one named source and is shown as read:
//   Waiting for QC / for Store → v_grn_pending_ageing (the dashboard's own GRN
//                                ageing read; age and action label are the view's)
//   POs waiting for approval   → purchase_orders, status pending_approval
//   Open POs                   → purchase_orders, the statuses for which the PO
//                                page offers Record Receipt
//   Out at job workers         → delivery_challans, issued / partially_returned
//                                (same rule as the Controls page; "late" is
//                                return_due_date before today, IST)
//   Below minimum stock        → stock_alerts, same item types as the board
// Company-scoped, paginated, and each read throws on error.

import { supabase } from "@/integrations/supabase/client";
import { fetchAllPages } from "@/lib/paged-read";
import { fetchGrnPendingAgeing, type GrnPendingAgeingRow } from "@/lib/grn-api";
import { OPEN_DC_STATUSES } from "@/lib/item-flow-api";
import { daysBetween } from "@/lib/controls-api";
import { formatDateIN, todayIST } from "@/lib/date-ist";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

/** The PO statuses for which the PO page itself offers "Record Receipt". */
export const PO_RECEIVABLE_STATUSES = ["approved", "issued", "partially_received"] as const;
/** Item types the Stock Alerts board leaves out. */
const ALERT_HIDDEN_TYPES = ["service", "finished_good", "asset"];

export interface QueueRow {
  key: string;
  doc: string;
  href: string;
  party: string;
  detail: string;
  waiting: string;
  status: { kind: "grn" | "dc" | "po"; value: string } | null;
  late: boolean;
}

export type GrnStep = GrnPendingAgeingRow["pending_step"];

/**
 * One row per GRN from the view's per-line rows, oldest first. Groups and
 * formats only: the age and the action label are the view's own.
 */
export function groupGrnQueue(rows: GrnPendingAgeingRow[], step: GrnStep): QueueRow[] {
  const byGrn = new Map<string, { first: GrnPendingAgeingRow; lines: number; labels: string[]; age: number }>();
  for (const r of rows) {
    if (r.pending_step !== step) continue;
    const g = byGrn.get(r.grn_id);
    if (!g) {
      byGrn.set(r.grn_id, { first: r, lines: 1, labels: r.action_label ? [r.action_label] : [], age: r.age_days });
    } else {
      g.lines++;
      if (r.action_label && !g.labels.includes(r.action_label)) g.labels.push(r.action_label);
      if (r.age_days > g.age) g.age = r.age_days;
    }
  }
  return [...byGrn.values()]
    .sort((a, b) => b.age - a.age || a.first.grn_number.localeCompare(b.first.grn_number))
    .map(({ first, lines, labels, age }) => ({
      key: `${step}-${first.grn_id}`,
      doc: first.grn_number,
      href: `/grn/${first.grn_id}`,
      party: first.vendor_name ?? "",
      detail: [
        lines === 1 ? first.description ?? "1 line" : `${lines} lines`,
        labels.join(", "),
      ].filter(Boolean).join(" · "),
      waiting: age <= 0 ? "Today" : `${age} day${age === 1 ? "" : "s"}`,
      status: first.grn_stage ? { kind: "grn" as const, value: first.grn_stage } : null,
      late: false,
    }));
}

/** Both GRN queues from one read of the view. */
export async function fetchGrnQueues(companyId: string): Promise<Record<GrnStep, QueueRow[]>> {
  const rows = await fetchGrnPendingAgeing(companyId);
  return { qc_pending: groupGrnQueue(rows, "qc_pending"), store_pending: groupGrnQueue(rows, "store_pending") };
}

interface PoRow { id: string; po_number: string | null; po_date: string | null; vendor_name: string | null; status: string | null }

/** Purchase orders at the given statuses, oldest first. */
export async function fetchPoQueue(companyId: string, statuses: readonly string[]): Promise<QueueRow[]> {
  const rows = await fetchAllPages<PoRow>("purchase orders", () =>
    db.from("purchase_orders").select("id, po_number, po_date, vendor_name, status")
      .eq("company_id", companyId).in("status", [...statuses])
      .order("po_date", { ascending: true }).order("id", { ascending: true })
  );
  return rows.map((r) => ({
    key: `po-${r.id}`,
    doc: r.po_number ?? "(PO without number)",
    href: `/purchase-orders/${r.id}`,
    party: r.vendor_name ?? "",
    detail: "",
    waiting: r.po_date ? `Dated ${formatDateIN(r.po_date)}` : "",
    status: r.status ? { kind: "po" as const, value: r.status } : null,
    late: false,
  }));
}

interface DcRow { id: string; dc_number: string | null; party_name: string | null; return_due_date: string | null; status: string | null }

/** DCs out and not fully back, earliest due date first; no due date last. */
export async function fetchDcQueue(companyId: string, today: string = todayIST()): Promise<QueueRow[]> {
  const rows = await fetchAllPages<DcRow>("open DCs", () =>
    db.from("delivery_challans").select("id, dc_number, party_name, return_due_date, status")
      .eq("company_id", companyId).in("status", [...OPEN_DC_STATUSES])
      .order("return_due_date", { ascending: true, nullsFirst: false }).order("id", { ascending: true })
  );
  return [...rows]
    .sort((a, b) => (a.return_due_date ?? "9999").localeCompare(b.return_due_date ?? "9999") || a.id.localeCompare(b.id))
    .map((r) => {
      const late = !!r.return_due_date && r.return_due_date < today;
      const days = late ? daysBetween(r.return_due_date!, today) : 0;
      return {
        key: `dc-${r.id}`,
        doc: r.dc_number ?? "(DC without number)",
        href: `/delivery-challans/${r.id}`,
        party: r.party_name ?? "",
        detail: "",
        waiting: !r.return_due_date
          ? "No due date"
          : late
          ? `Due ${formatDateIN(r.return_due_date)} · ${days} day${days === 1 ? "" : "s"} late`
          : `Due ${formatDateIN(r.return_due_date)}`,
        status: r.status ? { kind: "dc" as const, value: r.status } : null,
        late,
      };
    });
}

interface AlertIdRow { id: string; item_type: string | null }

/** How many items the Stock Alerts board lists. The board itself is where they are worked. */
export async function fetchAlertCount(companyId: string): Promise<number> {
  const rows = await fetchAllPages<AlertIdRow>("stock alerts", () =>
    db.from("stock_alerts").select("id, item_type").eq("company_id", companyId).order("id", { ascending: true })
  );
  return rows.filter((r) => !ALERT_HIDDEN_TYPES.includes(r.item_type ?? "")).length;
}
