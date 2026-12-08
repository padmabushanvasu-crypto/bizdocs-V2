// Trace — follows the links already stored between documents. READ-ONLY: this
// file must never insert, update, delete, upsert or call an RPC (enforced by
// trace-readonly.test.ts).
//
// It walks only links that exist in the data:
//   GRN line  → DC            dc_grn_allocations (a DC that drew this GRN lot)
//   DC line   → return GRN    grn_line_items.dc_line_item_id
//   GRN       → PO / vendor   grns.po_number, grns.vendor_name
//   GRN line  → other uses    RM conversion, work order and job card draws
// Where a link does not exist the trail stops and says why. Nothing is
// inferred: no matching by date, quantity or item. Quantities are each
// document's own recorded figures; none are computed here except adding up
// like draws for display.

import { supabase } from "@/integrations/supabase/client";
import { getCompanyId } from "@/lib/auth-helpers";
import { chunk, fetchAllPages, ID_CHUNK } from "@/lib/paged-read";
import { formatFlowQty } from "@/lib/item-flow";
import { formatDateIN } from "@/lib/date-ist";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export const TRACE_MAX_DEPTH = 8;
export const TRACE_MAX_NODES = 250;

export type TraceKind = "grn" | "dc" | "po" | "store" | "use" | "pending" | "gap";
export type TraceDocType = "grn" | "dc";

export interface TraceNode {
  key: string;
  kind: TraceKind;
  title: string;
  lines: string[];
  href?: string;
  children: TraceNode[];
  /** The recorded status of a GRN or DC node, as stored. */
  status?: { kind: "grn" | "dc"; value: string };
  /** A short statement for compact display. When absent, `lines` are used. */
  brief?: string;
  /** What the database says is still to be done here, in its own words. */
  action?: { label: string; note: string };
}

export interface TraceResult {
  start: { type: TraceDocType; number: string; id: string };
  header: TraceNode;
  cameFrom: TraceNode[];
  wentTo: TraceNode[];
  /** Plain statements of where the trail could not continue, and why. */
  gaps: string[];
  truncated: boolean;
}

export interface TraceMatch { type: TraceDocType; id: string; number: string; date: string | null; party: string | null }

interface GrnRow {
  id: string; grn_number: string | null; grn_date: string | null; grn_type: string | null;
  vendor_name: string | null; po_id: string | null; po_number: string | null;
  status: string | null; grn_stage: string | null;
}
interface GrnLineRow {
  id: string; grn_id: string; item_id: string | null; description: string | null; drawing_number: string | null;
  unit: string | null; received_qty: number | string | null; accepted_qty: number | string | null;
  store_confirmed_qty: number | string | null; dc_line_item_id: string | null;
}
interface DcRow {
  id: string; dc_number: string | null; dc_date: string | null; party_name: string | null;
  status: string | null; return_due_date: string | null;
}
interface DcLineRow {
  id: string; dc_id: string; item_id: string | null; item_code: string | null; description: string | null;
  quantity: number | string | null; unit: string | null; nature_of_process: string | null;
}
interface DcAllocRow { id: string; dc_id: string; grn_line_item_id: string; item_id: string | null; qty_allocated: number | string | null }
interface PositionRow {
  dc_line_item_id: string; sent_qty: number | string | null; returned_direct_qty: number | string | null;
  consumed_in_weldment_qty: number | string | null; pending_qty: number | string | null;
}
interface NextActionRow { grn_line_item_id: string; held_available: number | string | null; next_action: string | null; action_label: string | null; after_message: string | null }
interface RmAllocRow { grn_line_item_id: string; qty_allocated: number | string | null }
interface AwoAllocRow { grn_line_item_id: string; awo_line_item_id: string | null; qty_allocated: number | string | null; qty_released: number | string | null }
interface AwoLineRow { id: string; awo_id: string | null }
interface AwoRow { id: string; awo_number: string | null }
interface JcAllocRow { grn_line_item_id: string; job_card_id: string | null; qty_allocated: number | string | null; qty_released: number | string | null }
interface JcRow { id: string; jc_number: string | null }
interface ItemRow { id: string; item_code: string | null }

const GRN_COLS = "id, grn_number, grn_date, grn_type, vendor_name, po_id, po_number, status, grn_stage";
const GRN_LINE_COLS = "id, grn_id, item_id, description, drawing_number, unit, received_qty, accepted_qty, store_confirmed_qty, dc_line_item_id";
const DC_COLS = "id, dc_number, dc_date, party_name, status, return_due_date";
const DC_LINE_COLS = "id, dc_id, item_id, item_code, description, quantity, unit, nature_of_process";
/** A return on a deleted or cancelled GRN is not a return (same rule as v_dc_line_return_position). */
const DEAD_GRN_STATUSES = ["deleted", "cancelled"];

const num = (v: number | string | null | undefined) => Number(v ?? 0);
const qty = (v: number | string | null | undefined, unit: string | null | undefined) =>
  `${formatFlowQty(num(v))}${unit ? ` ${unit}` : ""}`;
const dateText = (d: string | null) => (d ? formatDateIN(d) : "");
/** The recorded status, made readable. Not a new vocabulary: "partially_returned" → "Partially returned". */
export function statusText(s: string | null | undefined): string {
  const t = (s ?? "").replace(/_/g, " ").trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : "";
}

async function byIds<T>(label: string, table: string, cols: string, companyId: string, col: string, ids: string[]): Promise<T[]> {
  const unique = [...new Set(ids.filter(Boolean))];
  const out: T[] = [];
  for (const part of chunk(unique, ID_CHUNK)) {
    out.push(
      ...(await fetchAllPages<T>(label, () =>
        db.from(table).select(cols).eq("company_id", companyId).in(col, part).order("id", { ascending: true })
      ))
    );
  }
  return out;
}

/** Finds documents by number: exact first, then "ends with" so a bare serial like 2914 works. */
export async function findTraceDocuments(type: TraceDocType, input: string): Promise<TraceMatch[]> {
  const text = input.trim();
  if (!text) return [];
  const companyId = await getCompanyId();
  if (!companyId) throw new Error("Trace: no company for this login.");
  const table = type === "grn" ? "grns" : "delivery_challans";
  const numberCol = type === "grn" ? "grn_number" : "dc_number";
  const cols = type === "grn" ? GRN_COLS : DC_COLS;
  type Row = GrnRow & DcRow;
  const label = `${type === "grn" ? "GRNs" : "DCs"} by number`;
  let rows = await fetchAllPages<Row>(label, () =>
    db.from(table).select(cols).eq("company_id", companyId).eq(numberCol, text).order("id", { ascending: true })
  );
  if (rows.length === 0) {
    // "Ends with", so a bare serial such as 2914 finds GRN-26-27/2914. Wildcard
    // characters typed by the user are removed first.
    const safe = text.replace(/[%_\\,()]/g, "");
    if (safe) {
      rows = await fetchAllPages<Row>(label, () =>
        db.from(table).select(cols).eq("company_id", companyId).ilike(numberCol, `%${safe}`)
          .order(numberCol, { ascending: false }).order("id", { ascending: true })
      );
    }
  }
  return rows.slice(0, 20).map((r) => ({
    type,
    id: r.id,
    number: (type === "grn" ? r.grn_number : r.dc_number) ?? "",
    date: (type === "grn" ? r.grn_date : r.dc_date) ?? null,
    party: (type === "grn" ? r.vendor_name : r.party_name) ?? null,
  }));
}

class Walk {
  nodes = 0;
  truncated = false;
  gaps = new Set<string>();
  seen = new Set<string>();
  itemCodes = new Map<string, string>();
  dcAllocCache = new Map<string, DcAllocRow[]>();
  /**
   * directOnly: stop after the documents directly linked to the start (one
   * step each way) and say nothing about the rest. Used by the Document flow
   * panel on a PO / GRN / DC page; the Trace page walks the whole trail.
   */
  constructor(readonly companyId: string, readonly directOnly = false) {}

  /** A document reached a second time is not walked again; it is pointed at instead of left blank. */
  seenNode(key: string): TraceNode {
    return this.node("use", `seen-${key}-${this.nodes}`, "Shown above", ["This part of the trail is already on this page."]);
  }

  node(kind: TraceKind, key: string, title: string, lines: string[], href?: string): TraceNode {
    this.nodes++;
    return { key, kind, title, lines: lines.filter(Boolean), href, children: [] };
  }
  /** False once the page is as large as it is allowed to get; records that it stopped. */
  room(depth: number): boolean {
    if (this.directOnly && depth > 1) return false;
    if (depth > TRACE_MAX_DEPTH || this.nodes >= TRACE_MAX_NODES) {
      this.truncated = true;
      return false;
    }
    return true;
  }
  stopNode(key: string): TraceNode {
    return this.node("gap", `stop-${key}`, "The trail continues", ["It is longer than this page shows. Start a new trace from the last document above."]);
  }
  /** What to return where the walk stops: nothing when only direct links were asked for. */
  stop(key: string): TraceNode[] {
    return this.directOnly ? [] : [this.stopNode(key)];
  }

  async loadItemCodes(itemIds: (string | null)[]) {
    const missing = [...new Set(itemIds.filter((i): i is string => !!i && !this.itemCodes.has(i)))];
    if (missing.length === 0) return;
    const rows = await byIds<ItemRow>("items", "items", "id, item_code", this.companyId, "id", missing);
    for (const r of rows) this.itemCodes.set(r.id, r.item_code ?? "");
  }
  itemLabel(line: { item_id: string | null; description: string | null; drawing_number?: string | null; item_code?: string | null }): string {
    const code = line.item_code || (line.item_id ? this.itemCodes.get(line.item_id) : "") || line.drawing_number || "";
    return [code, line.description ?? ""].filter(Boolean).join(" · ") || "(item not recorded)";
  }

  grnNode(g: GrnRow, extra: string[] = []): TraceNode {
    const n = this.node(
      "grn",
      `grn-${g.id}-${this.nodes}`,
      g.grn_number ?? "(GRN without number)",
      [[dateText(g.grn_date), g.vendor_name ?? "", statusText(g.grn_stage)].filter(Boolean).join(" · "), ...extra],
      `/grn/${g.id}`
    );
    if (g.grn_stage) n.status = { kind: "grn", value: g.grn_stage };
    n.brief = extra.filter(Boolean).join(" · ");
    return n;
  }
  dcNode(d: DcRow, extra: string[] = []): TraceNode {
    const n = this.node(
      "dc",
      `dc-${d.id}-${this.nodes}`,
      d.dc_number ?? "(DC without number)",
      [[dateText(d.dc_date), d.party_name ?? "", statusText(d.status)].filter(Boolean).join(" · "), ...extra],
      `/delivery-challans/${d.id}`
    );
    if (d.status) n.status = { kind: "dc", value: d.status };
    n.brief = extra.filter(Boolean).join(" · ");
    return n;
  }

  async grnLines(grnId: string): Promise<GrnLineRow[]> {
    const rows = await fetchAllPages<GrnLineRow>("GRN lines", () =>
      db.from("grn_line_items").select(GRN_LINE_COLS).eq("company_id", this.companyId).eq("grn_id", grnId).order("id", { ascending: true })
    );
    await this.loadItemCodes(rows.map((r) => r.item_id));
    return rows;
  }
  async dcLines(dcId: string): Promise<DcLineRow[]> {
    return fetchAllPages<DcLineRow>("DC lines", () =>
      db.from("dc_line_items").select(DC_LINE_COLS).eq("company_id", this.companyId).eq("dc_id", dcId).order("id", { ascending: true })
    );
  }

  // ── Where it went ────────────────────────────────────────────────────────

  /** Children for a GRN: one node per line, each with what happened to that line. */
  async grnWentTo(g: GrnRow, depth: number, onlyLineIds?: Set<string>): Promise<TraceNode[]> {
    if (!this.room(depth)) return this.stop(`grn-${g.id}`);
    const visitKey = `down:grn:${g.id}:${onlyLineIds ? [...onlyLineIds].sort().join(",") : "*"}`;
    if (this.seen.has(visitKey)) return [this.seenNode(visitKey)];
    this.seen.add(visitKey);

    const lines = (await this.grnLines(g.id)).filter((l) => !onlyLineIds || onlyLineIds.has(l.id));
    if (lines.length === 0) return [];
    const lineIds = lines.map((l) => l.id);

    const [dcAllocs, rmAllocs, awoAllocs, jcAllocs, nextActions] = await Promise.all([
      this.liveDcAllocs("grn_line_item_id", lineIds),
      fetchAllPages<RmAllocRow>("RM conversion draws", () =>
        db.from("rm_conversion_grn_allocations").select("id, grn_line_item_id, qty_allocated")
          .eq("company_id", this.companyId).in("grn_line_item_id", lineIds).is("reversed_at", null).order("id", { ascending: true })
      ),
      fetchAllPages<AwoAllocRow>("work order draws", () =>
        db.from("awo_grn_allocations").select("id, grn_line_item_id, awo_line_item_id, qty_allocated, qty_released")
          .eq("company_id", this.companyId).in("grn_line_item_id", lineIds).order("id", { ascending: true })
      ),
      fetchAllPages<JcAllocRow>("job card draws", () =>
        db.from("job_card_grn_allocations").select("id, grn_line_item_id, job_card_id, qty_allocated, qty_released")
          .eq("company_id", this.companyId).in("grn_line_item_id", lineIds).order("id", { ascending: true })
      ),
      fetchAllPages<NextActionRow>("GRN line next action", () =>
        db.from("v_grn_line_next_action").select("grn_line_item_id, held_available, next_action, action_label, after_message")
          .eq("company_id", this.companyId).eq("grn_id", g.id).order("grn_line_item_id", { ascending: true })
      ),
    ]);

    const dcs = new Map((await byIds<DcRow>("DCs", "delivery_challans", DC_COLS, this.companyId, "id", dcAllocs.map((a) => a.dc_id))).map((d) => [d.id, d]));
    const awoNumbers = await this.awoNumbers(awoAllocs);
    const jcNumbers = new Map(
      (await byIds<JcRow>("job cards", "job_cards", "id, jc_number", this.companyId, "id", jcAllocs.map((a) => a.job_card_id ?? ""))).map((j) => [j.id, j.jc_number ?? ""])
    );
    const nextByLine = new Map(nextActions.map((n) => [n.grn_line_item_id, n]));

    const out: TraceNode[] = [];
    for (const line of lines) {
      const lineNode = this.node("use", `grnline-${line.id}`, this.itemLabel(line), [
        `Received ${qty(line.received_qty, line.unit)} · QC accepted ${qty(line.accepted_qty, line.unit)}`,
      ]);

      if (num(line.store_confirmed_qty) > 0) {
        const storeNode = this.node("store", `store-${line.id}`, "Posted to Store", [
          qty(line.store_confirmed_qty, line.unit),
          "Store stock is pooled, not kept by lot. The trail for this quantity ends here.",
        ]);
        storeNode.brief = qty(line.store_confirmed_qty, line.unit);
        lineNode.children.push(storeNode);
        this.gaps.add("Material posted to Store joins free stock, which is not tracked by lot. A trail cannot continue through Store.");
      }

      for (const a of dcAllocs.filter((x) => x.grn_line_item_id === line.id)) {
        const d = dcs.get(a.dc_id);
        if (!d) {
          lineNode.children.push(this.node("gap", `nodc-${a.id}`, "A DC that could not be read", [`${qty(a.qty_allocated, line.unit)} was drawn onto it.`]));
          this.gaps.add("A draw points to a DC that could not be read for this company.");
          continue;
        }
        const dcNode = this.dcNode(d, [`${qty(a.qty_allocated, line.unit)} drawn from this GRN line`]);
        dcNode.children = await this.dcWentTo(d, depth + 1, a.item_id ?? line.item_id);
        lineNode.children.push(dcNode);
      }

      for (const a of rmAllocs.filter((x) => x.grn_line_item_id === line.id)) {
        lineNode.children.push(this.node("use", `rm-${line.id}-${lineNode.children.length}`, "Used in an RM conversion", [qty(a.qty_allocated, line.unit)]));
      }
      for (const a of awoAllocs.filter((x) => x.grn_line_item_id === line.id)) {
        const number = a.awo_line_item_id ? awoNumbers.get(a.awo_line_item_id) : "";
        lineNode.children.push(
          this.node("use", `awo-${line.id}-${lineNode.children.length}`, `Work order${number ? ` ${number}` : ""}`, [
            `${qty(a.qty_allocated, line.unit)} drawn${num(a.qty_released) > 0 ? ` · ${qty(a.qty_released, line.unit)} released back` : ""}`,
          ])
        );
      }
      for (const a of jcAllocs.filter((x) => x.grn_line_item_id === line.id)) {
        const number = a.job_card_id ? jcNumbers.get(a.job_card_id) : "";
        lineNode.children.push(
          this.node("use", `jc-${line.id}-${lineNode.children.length}`, `Job card${number ? ` ${number}` : ""}`, [
            `${qty(a.qty_allocated, line.unit)} drawn${num(a.qty_released) > 0 ? ` · ${qty(a.qty_released, line.unit)} released back` : ""}`,
          ])
        );
      }

      // What is still on the GRN line, in the database's own words.
      const next = nextByLine.get(line.id);
      if (next && num(next.held_available) > 0 && (next.next_action === "post_to_store" || next.next_action === "post_goods_receipt")) {
        const heldNode = this.node("pending", `held-${line.id}`, "Still on this GRN", [
          `${qty(next.held_available, line.unit)} · ${next.action_label ?? ""}`,
          next.after_message ?? "",
        ]);
        heldNode.brief = qty(next.held_available, line.unit);
        if (next.action_label) heldNode.action = { label: next.action_label, note: next.after_message ?? "" };
        lineNode.children.push(heldNode);
      }
      if (lineNode.children.length === 0) {
        lineNode.children.push(this.node("pending", `none-${line.id}`, "Nothing recorded after this GRN line yet", []));
      }
      out.push(lineNode);
    }
    return out;
  }

  /** Children for a DC (optionally one item): returns received on GRNs, and what is still out. */
  async dcWentTo(d: DcRow, depth: number, itemId?: string | null): Promise<TraceNode[]> {
    if (!this.room(depth)) return this.stop(`dc-${d.id}`);
    const visitKey = `down:dc:${d.id}:${itemId ?? "*"}`;
    if (this.seen.has(visitKey)) return [this.seenNode(visitKey)];
    this.seen.add(visitKey);

    const lines = (await this.dcLines(d.id)).filter((l) => !itemId || l.item_id === itemId);
    if (lines.length === 0) return [];
    const lineIds = lines.map((l) => l.id);

    const [positions, returnLines] = await Promise.all([
      // No company_id on this view: scoped by line ids read company-scoped above.
      fetchAllPages<PositionRow>("DC return positions", () =>
        db.from("v_dc_line_return_position").select("dc_line_item_id, sent_qty, returned_direct_qty, consumed_in_weldment_qty, pending_qty")
          .in("dc_line_item_id", lineIds).order("dc_line_item_id", { ascending: true })
      ),
      fetchAllPages<GrnLineRow>("return GRN lines", () =>
        db.from("grn_line_items").select(GRN_LINE_COLS).eq("company_id", this.companyId).in("dc_line_item_id", lineIds).order("id", { ascending: true })
      ),
    ]);
    const posByLine = new Map(positions.map((p) => [p.dc_line_item_id, p]));
    const grns = new Map(
      (await byIds<GrnRow>("GRNs", "grns", GRN_COLS, this.companyId, "id", returnLines.map((r) => r.grn_id)))
        .filter((g) => !DEAD_GRN_STATUSES.includes(g.status ?? ""))
        .map((g) => [g.id, g])
    );

    const out: TraceNode[] = [];
    for (const line of lines) {
      const pos = posByLine.get(line.id);
      const lineNode = this.node("use", `dcline-${line.id}`, this.itemLabel(line), [
        [line.nature_of_process ?? "", `DC line quantity ${qty(line.quantity, line.unit)}`].filter(Boolean).join(" · "),
        pos
          ? `Sent ${qty(pos.sent_qty, line.unit)} · returned ${qty(pos.returned_direct_qty, line.unit)}${num(pos.consumed_in_weldment_qty) > 0 ? ` · used in a weldment ${qty(pos.consumed_in_weldment_qty, line.unit)}` : ""}`
          : "",
      ]);

      const returnsHere = returnLines.filter((r) => r.dc_line_item_id === line.id && grns.has(r.grn_id));
      const byGrn = new Map<string, GrnLineRow[]>();
      for (const r of returnsHere) byGrn.set(r.grn_id, [...(byGrn.get(r.grn_id) ?? []), r]);
      for (const [grnId, rl] of byGrn) {
        const g = grns.get(grnId)!;
        const received = rl.reduce((s, r) => s + num(r.received_qty), 0);
        const grnNode = this.grnNode(g, [`${qty(received, line.unit)} received back against this DC line`]);
        grnNode.children = await this.grnWentTo(g, depth + 1, new Set(rl.map((r) => r.id)));
        lineNode.children.push(grnNode);
      }
      if (returnsHere.length > 0) {
        this.gaps.add("Returns are shown for the whole DC line. If a DC line was filled from more than one source, the trail cannot say which returned pieces came from which source.");
      }
      if (pos && num(pos.pending_qty) > 0) {
        lineNode.children.push(
          this.node("pending", `out-${line.id}`, `Still out${d.party_name ? ` at ${d.party_name}` : ""}`, [
            `${qty(pos.pending_qty, line.unit)}${d.return_due_date ? ` · due back ${dateText(d.return_due_date)}` : ""}`,
          ])
        );
      }
      if (lineNode.children.length === 0) {
        lineNode.children.push(this.node("pending", `noret-${line.id}`, "No return recorded for this DC line", []));
      }
      out.push(lineNode);
    }
    return out;
  }

  // ── Where it came from ───────────────────────────────────────────────────

  async grnCameFrom(g: GrnRow, depth: number, onlyLineIds?: Set<string>): Promise<TraceNode[]> {
    if (!this.room(depth)) return this.stop(`grn-up-${g.id}`);
    const visitKey = `up:grn:${g.id}:${onlyLineIds ? [...onlyLineIds].sort().join(",") : "*"}`;
    if (this.seen.has(visitKey)) return [this.seenNode(visitKey)];
    this.seen.add(visitKey);

    const out: TraceNode[] = [];
    if (g.po_id || g.po_number) {
      out.push(this.node("po", `po-${g.id}`, g.po_number ?? "(PO without number)", [g.vendor_name ? `Supplier: ${g.vendor_name}` : ""], g.po_id ? `/purchase-orders/${g.po_id}` : undefined));
    }

    const lines = (await this.grnLines(g.id)).filter((l) => !onlyLineIds || onlyLineIds.has(l.id));
    const dcLineIds = lines.map((l) => l.dc_line_item_id).filter((x): x is string => !!x);
    if (dcLineIds.length > 0) {
      const dcLines = await byIds<DcLineRow>("DC lines", "dc_line_items", DC_LINE_COLS, this.companyId, "id", dcLineIds);
      const dcs = new Map((await byIds<DcRow>("DCs", "delivery_challans", DC_COLS, this.companyId, "id", dcLines.map((l) => l.dc_id))).map((d) => [d.id, d]));
      const byDc = new Map<string, DcLineRow[]>();
      for (const l of dcLines) byDc.set(l.dc_id, [...(byDc.get(l.dc_id) ?? []), l]);
      for (const [dcId, dls] of byDc) {
        const d = dcs.get(dcId);
        if (!d) continue;
        const dcNode = this.dcNode(d, ["This GRN is a return against it"]);
        for (const dl of dls) dcNode.children.push(...(await this.dcLineCameFrom(d, dl, depth + 1)));
        out.push(dcNode);
      }
      const found = new Set(dcLines.map((l) => l.id));
      if (dcLineIds.some((id) => !found.has(id))) {
        out.push(this.node("gap", `lostdcline-${g.id}`, "A DC line this GRN points to no longer exists", ["The DC was edited after this GRN was made, which replaced its lines."]));
        this.gaps.add("A GRN points to a DC line that no longer exists (the DC was edited after the GRN was made).");
      }
    }
    if (out.length === 0) {
      out.push(this.node("gap", `nosrc-${g.id}`, "No PO or DC is linked to this GRN", []));
      this.gaps.add("A GRN on this trail has no PO or DC link recorded.");
    }
    return out;
  }

  /** Where the material on one DC line came from: GRN lots it drew, else Store. */
  async dcLineCameFrom(d: DcRow, line: DcLineRow, depth: number): Promise<TraceNode[]> {
    if (!this.room(depth)) return this.stop(`dc-up-${line.id}`);
    const visitKey = `up:dcline:${line.id}`;
    if (this.seen.has(visitKey)) return [this.seenNode(visitKey)];
    this.seen.add(visitKey);

    const lineNode = this.node("use", `dcline-up-${line.id}`, this.itemLabel(line), [
      [line.nature_of_process ?? "", `DC line quantity ${qty(line.quantity, line.unit)}`].filter(Boolean).join(" · "),
    ]);
    if (!this.dcAllocCache.has(d.id)) this.dcAllocCache.set(d.id, await this.liveDcAllocs("dc_id", [d.id]));
    const allocs = line.item_id ? this.dcAllocCache.get(d.id)!.filter((a) => a.item_id === line.item_id) : [];
    if (allocs.length === 0) {
      const fromStore = this.node("store", `fromstore-${line.id}`, "Issued from Store", ["Store stock is pooled, not kept by lot. The trail stops here."]);
      fromStore.brief = "";
      lineNode.children.push(fromStore);
      this.gaps.add("Material issued from Store cannot be traced further back, because free stock is not tracked by lot.");
      return [lineNode];
    }

    const drawn = allocs.reduce((s, a) => s + num(a.qty_allocated), 0);
    lineNode.lines.push(`Drawn from GRN lots: ${qty(drawn, line.unit)}. Any remainder came from Store.`);
    const grnLines = await byIds<GrnLineRow>("GRN lines", "grn_line_items", GRN_LINE_COLS, this.companyId, "id", allocs.map((a) => a.grn_line_item_id));
    const lineById = new Map(grnLines.map((l) => [l.id, l]));
    const grns = new Map((await byIds<GrnRow>("GRNs", "grns", GRN_COLS, this.companyId, "id", grnLines.map((l) => l.grn_id))).map((g) => [g.id, g]));
    for (const a of allocs) {
      const gl = lineById.get(a.grn_line_item_id);
      const g = gl ? grns.get(gl.grn_id) : undefined;
      if (!gl || !g) {
        lineNode.children.push(this.node("gap", `nogrn-${a.id}`, "A GRN that could not be read", [`${qty(a.qty_allocated, line.unit)} was drawn from it.`]));
        this.gaps.add("A draw points to a GRN line that could not be read for this company.");
        continue;
      }
      const grnNode = this.grnNode(g, [`${qty(a.qty_allocated, line.unit)} drawn from it`]);
      grnNode.children = await this.grnCameFrom(g, depth + 1, new Set([gl.id]));
      lineNode.children.push(grnNode);
    }
    return [lineNode];
  }

  async liveDcAllocs(col: "grn_line_item_id" | "dc_id", ids: string[]): Promise<DcAllocRow[]> {
    const out: DcAllocRow[] = [];
    for (const part of chunk([...new Set(ids)], ID_CHUNK)) {
      out.push(
        ...(await fetchAllPages<DcAllocRow>("DC draws from GRN lots", () =>
          db.from("dc_grn_allocations").select("id, dc_id, grn_line_item_id, item_id, qty_allocated")
            .eq("company_id", this.companyId).in(col, part).is("reversed_at", null).order("id", { ascending: true })
        ))
      );
    }
    return out;
  }

  async awoNumbers(allocs: AwoAllocRow[]): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    const lineIds = allocs.map((a) => a.awo_line_item_id ?? "").filter(Boolean);
    if (lineIds.length === 0) return map;
    const lines = await byIds<AwoLineRow>("work order lines", "awo_line_items", "id, awo_id", this.companyId, "id", lineIds);
    const awos = new Map(
      (await byIds<AwoRow>("work orders", "assembly_work_orders", "id, awo_number", this.companyId, "id", lines.map((l) => l.awo_id ?? ""))).map((a) => [a.id, a.awo_number ?? ""])
    );
    for (const l of lines) if (l.awo_id) map.set(l.id, awos.get(l.awo_id) ?? "");
    return map;
  }
}

/** Builds the trail for one GRN or DC. Throws on any read error; never returns a partial trail silently. */
export async function fetchTrace(type: TraceDocType, id: string): Promise<TraceResult> {
  const companyId = await getCompanyId();
  if (!companyId) throw new Error("Trace: no company for this login.");
  const walk = new Walk(companyId);

  if (type === "grn") {
    const g = (await byIds<GrnRow>("the GRN", "grns", GRN_COLS, companyId, "id", [id]))[0];
    if (!g) throw new Error("Trace: this GRN was not found for your company.");
    const header = walk.grnNode(g);
    const cameFrom = await walk.grnCameFrom(g, 1);
    const wentTo = await walk.grnWentTo(g, 1);
    return { start: { type, number: g.grn_number ?? "", id: g.id }, header, cameFrom, wentTo, gaps: [...walk.gaps], truncated: walk.truncated };
  }

  const d = (await byIds<DcRow>("the DC", "delivery_challans", DC_COLS, companyId, "id", [id]))[0];
  if (!d) throw new Error("Trace: this DC was not found for your company.");
  const header = walk.dcNode(d);
  const lines = await walk.dcLines(d.id);
  await walk.loadItemCodes(lines.map((l) => l.item_id));
  const cameFrom: TraceNode[] = [];
  for (const line of lines) cameFrom.push(...(await walk.dcLineCameFrom(d, line, 1)));
  const wentTo = await walk.dcWentTo(d, 1);
  return { start: { type, number: d.dc_number ?? "", id: d.id }, header, cameFrom, wentTo, gaps: [...walk.gaps], truncated: walk.truncated };
}

export interface DirectLinks {
  number: string;
  status: string | null;
  cameFrom: TraceNode[];
  wentTo: TraceNode[];
  gaps: string[];
}

/**
 * The documents directly linked to one GRN or DC: one step back and one step
 * forward, by the same stored links and the same rules as the full trail.
 * Throws on any read error.
 */
export async function fetchDirectLinks(type: TraceDocType, id: string): Promise<DirectLinks> {
  const companyId = await getCompanyId();
  if (!companyId) throw new Error("Document flow: no company for this login.");
  const walk = new Walk(companyId, true);

  if (type === "grn") {
    const g = (await byIds<GrnRow>("the GRN", "grns", GRN_COLS, companyId, "id", [id]))[0];
    if (!g) throw new Error("Document flow: this GRN was not found for your company.");
    const cameFrom = await walk.grnCameFrom(g, 1);
    const wentTo = await walk.grnWentTo(g, 1);
    return { number: g.grn_number ?? "", status: g.grn_stage ?? null, cameFrom, wentTo, gaps: [...walk.gaps] };
  }

  const d = (await byIds<DcRow>("the DC", "delivery_challans", DC_COLS, companyId, "id", [id]))[0];
  if (!d) throw new Error("Document flow: this DC was not found for your company.");
  const lines = await walk.dcLines(d.id);
  await walk.loadItemCodes(lines.map((l) => l.item_id));
  const cameFrom: TraceNode[] = [];
  for (const line of lines) cameFrom.push(...(await walk.dcLineCameFrom(d, line, 1)));
  const wentTo = await walk.dcWentTo(d, 1);
  return { number: d.dc_number ?? "", status: d.status ?? null, cameFrom, wentTo, gaps: [...walk.gaps] };
}
