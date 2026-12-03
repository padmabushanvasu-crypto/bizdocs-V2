// Document flow — read-only. Never writes, never calls an RPC.
//
// For one PO, GRN or DC this reads three things and shows them as recorded:
//   1. The documents directly linked to it, one step back and one step
//      forward. GRN and DC use the Trace page's own walk (fetchDirectLinks),
//      so the two can never disagree. A PO's forward links are the GRNs that
//      carry its id (grns.po_id).
//   2. The stock entries posted against it: stock_ledger rows whose reference
//      is this document or one of its lines. Shown row by row; nothing is
//      added up and no balance is read (balances come only from v_stock_ledger
//      and v_stock_current — inventory-ledger-api.ts).
//   3. What the database says is still to be done, in its own words
//      (v_grn_line_next_action), where it says anything.
// Every query is company-scoped, paginated, and throws on any error.

import { supabase } from "@/integrations/supabase/client";
import { getCompanyId } from "@/lib/auth-helpers";
import { chunk, fetchAllPages, ID_CHUNK } from "@/lib/paged-read";
import { formatFlowQty } from "@/lib/item-flow";
import { formatDateIN } from "@/lib/date-ist";
import { ledgerTypeFlow, ledgerTypeLabel, stateLabel, type LedgerFlow } from "@/lib/inventory-ledger-api";
import { fetchDirectLinks, statusText, type TraceNode } from "@/lib/trace-api";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export type DocFlowType = "po" | "grn" | "dc";

export interface DocLink {
  key: string;
  kind: TraceNode["kind"];
  title: string;
  /** Date · party, for a linked GRN or DC. */
  subtitle: string;
  status?: { kind: "grn" | "dc"; value: string };
  href?: string;
  /** One line per item on this document that the link applies to. */
  details: string[];
  /** What the database says is still to be done here, in its own words. */
  action?: string;
  note?: string;
}

export interface DocLinks {
  before: DocLink[];
  after: DocLink[];
  /** Not finished yet: still on the GRN, still out on the DC, or nothing recorded. */
  open: DocLink[];
}

export interface DocStockEntry {
  id: string;
  date: string;
  entry: string;
  flow: LedgerFlow;
  moved: string;
  item: string;
  qty: string;
  reversal: boolean;
}

/** GRNs that are not counted anywhere (same rule as v_dc_line_return_position). */
const DEAD_GRN_STATUSES = ["deleted", "cancelled"];

/** Which stock_ledger reference types belong to each document, and whether they point at the document or at one of its lines. */
const LEDGER_REFS: Record<Exclude<DocFlowType, "po">, { header: string[]; line: string[]; lineTable: string; lineFk: string }> = {
  grn: { header: ["grn"], line: ["grn_line"], lineTable: "grn_line_items", lineFk: "grn_id" },
  dc: { header: ["delivery_challan"], line: ["dc_line_conversion"], lineTable: "dc_line_items", lineFk: "dc_id" },
};

// ── Linked documents ────────────────────────────────────────────────────────

/** "date · party · Status" → "date · party": the status is shown as a chip instead. */
function withoutStatus(line: string, status: string | undefined): string {
  if (!status) return line;
  const tail = ` · ${statusText(status)}`;
  if (line.endsWith(tail)) return line.slice(0, -tail.length);
  return line === statusText(status) ? "" : line;
}

function briefOf(node: TraceNode): string {
  if (node.brief !== undefined) return node.brief;
  return node.lines.filter(Boolean).join(" · ");
}

/**
 * Turns the walk's one-step tree into a flat list of linked documents.
 * A node that is a document (PO, GRN, DC) or a gap at the top level is its own
 * entry. A line node contributes each of its children, with the line's item
 * as a prefix; the same document reached from several lines is listed once.
 */
export function flattenLinks(nodes: TraceNode[]): DocLink[] {
  const out: DocLink[] = [];
  const byKey = new Map<string, DocLink>();

  const add = (node: TraceNode, itemLabel: string | null) => {
    const isDoc = node.kind === "grn" || node.kind === "dc" || node.kind === "po";
    const groupKey = isDoc
      ? `${node.kind}:${node.href ?? node.title}`
      : `${node.kind}:${node.title}:${node.action?.label ?? ""}`;
    let link = byKey.get(groupKey);
    if (!link) {
      link = {
        key: groupKey,
        kind: node.kind,
        title: node.title,
        subtitle: isDoc ? withoutStatus(node.lines[0] ?? "", node.status?.value) : "",
        status: node.status,
        href: node.href,
        details: [],
        action: node.action?.label,
        note: node.action?.note || undefined,
      };
      byKey.set(groupKey, link);
      out.push(link);
    }
    const brief = isDoc && node.brief === undefined ? node.lines.slice(1).filter(Boolean).join(" · ") : briefOf(node);
    const detail = [itemLabel, brief].filter(Boolean).join(": ");
    if (detail && !link.details.includes(detail)) link.details.push(detail);
  };

  for (const node of nodes) {
    const isLine = node.kind === "use" && node.children.length > 0;
    if (isLine) for (const child of node.children) add(child, node.title);
    else add(node, null);
  }
  return out;
}

interface PoGrnRow { id: string; grn_number: string | null; grn_date: string | null; grn_stage: string | null; status: string | null }

async function fetchPoLinks(companyId: string, poId: string): Promise<DocLinks> {
  const rows = await fetchAllPages<PoGrnRow>("GRNs for this PO", () =>
    db.from("grns").select("id, grn_number, grn_date, grn_stage, status")
      .eq("company_id", companyId).eq("po_id", poId)
      .order("grn_date", { ascending: true }).order("id", { ascending: true })
  );
  const after: DocLink[] = rows
    .filter((g) => !DEAD_GRN_STATUSES.includes(g.status ?? ""))
    .sort((a, b) => (a.grn_date ?? "").localeCompare(b.grn_date ?? "") || a.id.localeCompare(b.id))
    .map((g) => ({
      key: `grn:${g.id}`,
      kind: "grn" as const,
      title: g.grn_number ?? "(GRN without number)",
      subtitle: g.grn_date ? formatDateIN(g.grn_date) : "",
      status: g.grn_stage ? { kind: "grn" as const, value: g.grn_stage } : undefined,
      href: `/grn/${g.id}`,
      details: [],
    }));
  return { before: [], after, open: [] };
}

/** The documents directly before and after this one, and what is still to be done. */
export async function fetchDocLinks(type: DocFlowType, id: string): Promise<DocLinks> {
  if (type === "po") {
    const companyId = await getCompanyId();
    if (!companyId) throw new Error("Document flow: no company for this login.");
    return fetchPoLinks(companyId, id);
  }
  const direct = await fetchDirectLinks(type, id);
  const forward = flattenLinks(direct.wentTo);
  return {
    before: flattenLinks(direct.cameFrom),
    after: forward.filter((l) => l.kind !== "pending"),
    open: forward.filter((l) => l.kind === "pending"),
  };
}

// ── Stock entries ───────────────────────────────────────────────────────────

interface LedgerRow {
  id: string; item_id: string | null; item_code: string | null; item_description: string | null;
  transaction_type: string | null; transaction_date: string | null; created_at: string | null;
  qty_in: number | string | null; qty_out: number | string | null;
  from_state: string | null; to_state: string | null;
  reference_type: string | null; reverses_ledger_id: string | null;
}
interface IdRow { id: string }
interface UnitRow { id: string; unit: string | null }

const LEDGER_COLS =
  "id, item_id, item_code, item_description, transaction_type, transaction_date, created_at, qty_in, qty_out, from_state, to_state, reference_type, reverses_ledger_id";

const num = (v: number | string | null | undefined) => Number(v ?? 0);

function movedText(row: LedgerRow): string {
  const from = stateLabel(row.from_state);
  const to = stateLabel(row.to_state);
  if (from && to) return `${from} → ${to}`;
  if (to) return `→ ${to}`;
  if (from) return `${from} →`;
  return "";
}

/** Signed quantity exactly as posted: in is +, out is −. Both present is shown as both. */
function qtyText(row: LedgerRow, unit: string): string {
  const u = unit ? ` ${unit}` : "";
  const qin = num(row.qty_in);
  const qout = num(row.qty_out);
  if (qin !== 0 && qout !== 0) return `+${formatFlowQty(qin)} / −${formatFlowQty(qout)}${u}`;
  if (qin !== 0) return `+${formatFlowQty(qin)}${u}`;
  if (qout !== 0) return `−${formatFlowQty(qout)}${u}`;
  return `0${u}`;
}

/**
 * Stock entries posted against one GRN or DC, oldest first. A purchase order
 * posts none. Rows are shown one by one; this adds nothing up.
 */
export async function fetchDocStockEntries(type: DocFlowType, id: string): Promise<DocStockEntry[]> {
  if (type === "po") return [];
  const companyId = await getCompanyId();
  if (!companyId) throw new Error("Document flow: no company for this login.");
  const refs = LEDGER_REFS[type];

  const lineIds = (
    await fetchAllPages<IdRow>("document lines", () =>
      db.from(refs.lineTable).select("id").eq("company_id", companyId).eq(refs.lineFk, id).order("id", { ascending: true })
    )
  ).map((r) => r.id);

  const rows: LedgerRow[] = await fetchAllPages<LedgerRow>("stock entries", () =>
    db.from("stock_ledger").select(LEDGER_COLS)
      .eq("company_id", companyId).eq("reference_id", id).in("reference_type", refs.header)
      .order("created_at", { ascending: true }).order("id", { ascending: true })
  );
  for (const part of chunk(lineIds, ID_CHUNK)) {
    rows.push(
      ...(await fetchAllPages<LedgerRow>("stock entries on lines", () =>
        db.from("stock_ledger").select(LEDGER_COLS)
          .eq("company_id", companyId).in("reference_id", part).in("reference_type", refs.line)
          .order("created_at", { ascending: true }).order("id", { ascending: true })
      ))
    );
  }
  rows.sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? "") || a.id.localeCompare(b.id));

  const itemIds = [...new Set(rows.map((r) => r.item_id).filter((x): x is string => !!x))];
  const units = new Map<string, string>();
  for (const part of chunk(itemIds, ID_CHUNK)) {
    const found = await fetchAllPages<UnitRow>("item units", () =>
      db.from("items").select("id, unit").eq("company_id", companyId).in("id", part).order("id", { ascending: true })
    );
    for (const u of found) units.set(u.id, (u.unit ?? "").trim());
  }

  return rows.map((r) => ({
    id: r.id,
    date: r.transaction_date ? formatDateIN(r.transaction_date) : "",
    entry: ledgerTypeLabel(r.transaction_type ?? ""),
    flow: ledgerTypeFlow(r.transaction_type ?? ""),
    moved: movedText(r),
    item: [r.item_code ?? "", r.item_description ?? ""].filter(Boolean).join(" · "),
    qty: qtyText(r, r.item_id ? units.get(r.item_id) ?? "" : ""),
    reversal: !!r.reverses_ledger_id,
  }));
}
