// Work queue — read-only. Never writes, never calls an RPC.
//
// The home page of the new layout: what is waiting, one tab per kind of work,
// each row opening the existing page where that work is done. Every tab comes
// from one named source and is shown as read:
//   Waiting for QC / for Store → v_grn_pending_ageing (the dashboard's own GRN
//                                ageing read; age and action words are the view's)
//   POs pending                → purchase_orders: waiting for approval, approved,
//                                issued or part received
//   DCs to receive back        → delivery_challans, issued / partially_returned
//                                (same rule as the Controls page; "late" is
//                                return_due_date before today, IST)
//   Open work orders           → assembly_work_orders not complete, cancelled or deleted
//   Stock alerts               → stock_alerts, same item types as the board
// The Next step column names the action the page itself offers; it links to
// that page and does nothing else. Company-scoped, paginated, each read throws.

import { supabase } from "@/integrations/supabase/client";
import { chunk, fetchAllPages, ID_CHUNK } from "@/lib/paged-read";
import { fetchGrnPendingAgeing, type GrnPendingAgeingRow } from "@/lib/grn-api";
import { OPEN_DC_STATUSES } from "@/lib/item-flow-api";
import { daysBetween } from "@/lib/controls-api";
import { formatDateIN, todayIST } from "@/lib/date-ist";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

/** The PO statuses for which the PO page itself offers "Record Receipt". */
export const PO_RECEIVABLE_STATUSES = ["approved", "issued", "partially_received"] as const;
/** POs still to be worked: waiting for approval, or material still to come. */
export const PO_PENDING_STATUSES = ["pending_approval", ...PO_RECEIVABLE_STATUSES] as const;
/** Work orders not yet finished. */
export const WO_OPEN_STATUSES = ["draft", "pending_materials", "in_progress"] as const;
/** Item types the Stock Alerts board leaves out. */
const ALERT_HIDDEN_TYPES = ["service", "finished_good", "asset"];

export interface QueueRow {
  key: string;
  doc: string;
  href: string;
  party: string;
  detail: string;
  waiting: string;
  status: { kind: "grn" | "dc" | "po" | "wo"; value: string } | null;
  /** A chip that is not a document status (stock alerts). */
  chip?: { tone: "waiting" | "partial" | "problem"; label: string };
  late: boolean;
  /** The action the page itself offers, in its own words. */
  next: string;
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
      detail: lines === 1 ? first.description ?? "1 line" : `${lines} lines`,
      next: labels.join(", ") || "Open GRN",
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

/** The button the PO page shows for this status, for this login. */
export function poNextStep(status: string | null, canApprove: boolean): string {
  if (status === "pending_approval") return canApprove ? "Approve" : "Waiting for approval";
  if (status === "approved") return "Issue PO";
  if (status === "issued" || status === "partially_received") return "Record receipt";
  return "Open PO";
}

/** Purchase orders at the given statuses, oldest first. */
export async function fetchPoQueue(companyId: string, statuses: readonly string[], canApprove = false): Promise<QueueRow[]> {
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
    next: poNextStep(r.status, canApprove),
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
        next: "Record return",
      };
    });
}

interface WoRow {
  id: string; awo_number: string | null; awo_type: string | null; item_code: string | null;
  item_description: string | null; quantity_to_build: number | string | null; status: string | null; created_at: string | null;
}

const WO_PAGE: Record<string, string> = {
  sub_assembly: "/sub-assembly-work-orders",
  finished_good: "/finished-good-work-orders",
};

/** Open work orders of the given types, oldest first. Each links to its own list page. */
export async function fetchWorkOrderQueue(companyId: string, types: string[], today: string = todayIST()): Promise<QueueRow[]> {
  const wanted = types.filter((t) => WO_PAGE[t]);
  if (wanted.length === 0) return [];
  const rows = await fetchAllPages<WoRow>("open work orders", () =>
    db.from("assembly_work_orders")
      .select("id, awo_number, awo_type, item_code, item_description, quantity_to_build, status, created_at")
      .eq("company_id", companyId).is("deleted_at", null)
      .in("status", [...WO_OPEN_STATUSES]).in("awo_type", wanted)
      .order("created_at", { ascending: true }).order("id", { ascending: true })
  );
  return rows.map((r) => {
    const age = r.created_at ? daysBetween(todayIST(new Date(r.created_at)), today) : null;
    const qty = r.quantity_to_build != null ? ` · ${Number(r.quantity_to_build)} to build` : "";
    return {
      key: `wo-${r.id}`,
      doc: r.awo_number ?? "(work order without number)",
      href: WO_PAGE[r.awo_type ?? ""] ?? "/",
      party: r.awo_type === "finished_good" ? "Finished goods" : "Sub-assembly",
      detail: `${[r.item_code, r.item_description].filter(Boolean).join(" ")}${qty}`,
      waiting: age == null ? "" : age <= 0 ? "Today" : `${age} day${age === 1 ? "" : "s"}`,
      status: r.status ? { kind: "wo" as const, value: r.status } : null,
      late: false,
      next: "Open work order",
    };
  });
}

interface AlertRow {
  id: string; item_code: string | null; description: string | null; item_type: string | null;
  shortage: number | string | null; severity: string | null; on_order_qty: number | string | null;
}
interface UnitRow { id: string; unit: string | null }

const SEVERITY_RANK: Record<string, number> = { negative: 0, zero: 1, low: 2, covered_by_po: 3 };
const SEVERITY_CHIP: Record<string, QueueRow["chip"]> = {
  negative: { tone: "problem", label: "Negative stock" },
  zero: { tone: "problem", label: "Out of stock" },
  low: { tone: "waiting", label: "Below minimum" },
  covered_by_po: { tone: "partial", label: "PO raised" },
};
const TYPE_LABEL: Record<string, string> = {
  raw_material: "Raw material", component: "Component", sub_assembly: "Sub-assembly",
  bought_out: "Bought-out", consumable: "Consumable",
};

const qtyFmt = (n: number) => new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 }).format(n);

/**
 * The items on the Stock Alerts board, most urgent first (same order as the
 * board). Figures are the view's own; each row opens the board.
 */
export async function fetchAlertQueue(companyId: string): Promise<QueueRow[]> {
  const all = await fetchAllPages<AlertRow>("stock alerts", () =>
    db.from("stock_alerts").select("id, item_code, description, item_type, shortage, severity, on_order_qty")
      .eq("company_id", companyId).order("id", { ascending: true })
  );
  const rows = all.filter((r) => !ALERT_HIDDEN_TYPES.includes(r.item_type ?? ""));
  const units = new Map<string, string>();
  for (const ids of chunk(rows.map((r) => r.id), ID_CHUNK)) {
    const found = await fetchAllPages<UnitRow>("item units", () =>
      db.from("items").select("id, unit").eq("company_id", companyId).in("id", ids).order("id", { ascending: true })
    );
    for (const u of found) units.set(u.id, (u.unit ?? "").trim());
  }
  return rows
    .map((r) => ({ r, rank: SEVERITY_RANK[r.severity ?? ""] ?? 4, short: Number(r.shortage ?? 0) }))
    .sort((a, b) => a.rank - b.rank || b.short - a.short || (a.r.item_code ?? "").localeCompare(b.r.item_code ?? ""))
    .map(({ r, short }) => {
      const unit = units.get(r.id) ?? "";
      const onOrder = Number(r.on_order_qty ?? 0);
      return {
        key: `alert-${r.id}`,
        doc: r.item_code ?? "",
        href: "/reorder-intelligence",
        party: TYPE_LABEL[r.item_type ?? ""] ?? (r.item_type ?? ""),
        detail: `${r.description ?? ""} · Short by ${qtyFmt(short)}${unit ? ` ${unit}` : ""}`,
        waiting: onOrder > 0 ? `${qtyFmt(onOrder)}${unit ? ` ${unit}` : ""} on order` : "",
        status: null,
        chip: SEVERITY_CHIP[r.severity ?? ""],
        late: false,
        next: "See process flow",
      };
    });
}
