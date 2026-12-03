// Item flow — data reads. READ-ONLY: this file must never insert, update,
// delete, upsert or call an RPC (enforced by item-flow-readonly.test.ts).
//
// Every read is company-scoped, chunked (bounded .in() lists), paginated with
// .range(), and aborts loudly on truncation or error — a silent empty result is
// how the old Component Journey page hid a wrong column name for months.
// The whole alert list is loaded in a handful of batched queries, never one
// query per row (the database statement timeout is 8 seconds).

import { supabase } from "@/integrations/supabase/client";
import { getCompanyId } from "@/lib/auth-helpers";
import { fetchItemGrnHeldMap } from "@/lib/stock-free-api";
import { buildItemFlow, type ItemFlow, type OpenDcLine, type RouteStage } from "@/lib/item-flow";

const PAGE = 1000;
const MAX_PAGES = 20;
const ID_CHUNK = 100;

/** Only DCs that are out and not fully back. Drafts, cancelled, deleted and closed DCs are not "out". */
export const OPEN_DC_STATUSES = ["issued", "partially_returned"] as const;

export interface ItemFlowAlertRow {
  id: string;
  item_type: string;
  current_stock: number;
  on_order_qty: number;
  po_numbers: string;
}

export interface ItemFlowResult {
  flows: Map<string, ItemFlow>;
  asOf: Date;
}

function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

interface RouteRow { id: string; item_id: string; stage_number: number; process_name: string | null; stage_type: string | null }
interface UnitRow { id: string; unit: string | null }
interface DcRow { id: string; dc_number: string | null; party_name: string | null; return_due_date: string | null; status: string }
interface DcLineRow {
  id: string; dc_id: string; item_id: string | null; stage_number: number | null;
  stage_name: string | null; nature_of_process: string | null; unit: string | null;
}
interface PositionRow { dc_line_item_id: string; dc_id: string; pending_qty: number | string | null }

// The generated Supabase types do not cover these views, so the client is used
// untyped (the codebase convention) and each result is given a row type here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Query = any;

/** Runs a query page by page. Throws on any error, and if the page cap is hit. */
async function fetchAllPages<T>(label: string, build: () => Query): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const from = page * PAGE;
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw new Error(`Item flow: could not read ${label}: ${error.message}`);
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < PAGE) return rows;
  }
  throw new Error(`Item flow: ${label} has more than ${PAGE * MAX_PAGES} rows; refusing to show a partial list.`);
}

async function fetchRoutes(companyId: string, itemIds: string[]): Promise<Map<string, RouteStage[]>> {
  const map = new Map<string, RouteStage[]>();
  for (const ids of chunk(itemIds, ID_CHUNK)) {
    const rows = await fetchAllPages<RouteRow>("processing routes", () =>
      db
        .from("bom_processing_routes")
        .select("id, item_id, stage_number, process_name, stage_type")
        .eq("company_id", companyId)
        .eq("is_active", true)
        .in("item_id", ids)
        .order("item_id", { ascending: true })
        .order("stage_number", { ascending: true })
        .order("id", { ascending: true })
    );
    for (const r of rows) {
      const list = map.get(r.item_id) ?? [];
      list.push({ stage_number: Number(r.stage_number), process_name: r.process_name ?? "", stage_type: r.stage_type ?? null });
      map.set(r.item_id, list);
    }
  }
  return map;
}

async function fetchItemUnits(companyId: string, itemIds: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (const ids of chunk(itemIds, ID_CHUNK)) {
    const rows = await fetchAllPages<UnitRow>("item units", () =>
      db
        .from("items")
        .select("id, unit")
        .eq("company_id", companyId)
        .in("id", ids)
        .order("id", { ascending: true })
    );
    for (const r of rows) map.set(r.id, r.unit ?? "");
  }
  return map;
}

async function fetchOpenDcLines(companyId: string, itemIds: Set<string>): Promise<Map<string, OpenDcLine[]>> {
  const map = new Map<string, OpenDcLine[]>();

  const dcs = await fetchAllPages<DcRow>("open delivery challans", () =>
    db
      .from("delivery_challans")
      .select("id, dc_number, party_name, return_due_date, status")
      .eq("company_id", companyId)
      .in("status", [...OPEN_DC_STATUSES])
      .order("id", { ascending: true })
  );
  if (dcs.length === 0) return map;
  const dcById = new Map<string, DcRow>(dcs.map((d) => [d.id, d]));

  for (const dcIds of chunk([...dcById.keys()], ID_CHUNK)) {
    const lines = await fetchAllPages<DcLineRow>("delivery challan lines", () =>
      db
        .from("dc_line_items")
        .select("id, dc_id, item_id, stage_number, stage_name, nature_of_process, unit")
        .eq("company_id", companyId)
        .in("dc_id", dcIds)
        .order("id", { ascending: true })
    );
    const wanted = lines.filter((l): l is DcLineRow & { item_id: string } => !!l.item_id && itemIds.has(l.item_id));
    if (wanted.length === 0) continue;

    // Pending quantity comes from the app's own named view (sent − received on a
    // GRN − consumed in a weldment). The view has no company_id column: it is
    // filtered by DC ids already scoped to this company above, and runs under
    // the signed-in user's row-level access.
    const positions = await fetchAllPages<PositionRow>("DC return positions", () =>
      db
        .from("v_dc_line_return_position")
        .select("dc_line_item_id, dc_id, pending_qty")
        .in("dc_id", dcIds)
        .order("dc_line_item_id", { ascending: true })
    );
    const pendingByLine = new Map<string, number>(
      positions.map((p) => [p.dc_line_item_id, Number(p.pending_qty ?? 0)])
    );

    for (const l of wanted) {
      if (!pendingByLine.has(l.id)) {
        throw new Error(`Item flow: DC line ${l.id} has no return position; refusing to guess its pending quantity.`);
      }
      const pending = pendingByLine.get(l.id) ?? 0;
      if (!(pending > 0)) continue;
      const dc = dcById.get(l.dc_id);
      const list = map.get(l.item_id) ?? [];
      list.push({
        dcId: l.dc_id,
        dcNumber: dc?.dc_number ?? "",
        partyName: dc?.party_name ?? null,
        dueDate: dc?.return_due_date ?? null,
        stageNumber: l.stage_number == null ? null : Number(l.stage_number),
        stageName: l.stage_name ?? null,
        natureOfProcess: l.nature_of_process ?? null,
        pendingQty: pending,
        unit: l.unit ?? null,
      });
      map.set(l.item_id, list);
    }
  }
  return map;
}

/**
 * Builds the flow for every alert row passed in. Throws if the company cannot
 * be resolved or if any read fails — the caller shows the error; nothing is
 * swallowed.
 */
export async function fetchItemFlows(rows: ItemFlowAlertRow[]): Promise<ItemFlowResult> {
  const asOf = new Date();
  const flows = new Map<string, ItemFlow>();
  const itemIds = [...new Set(rows.map((r) => r.id).filter(Boolean))];
  if (itemIds.length === 0) return { flows, asOf };

  const companyId = await getCompanyId();
  if (!companyId) throw new Error("Item flow: no company for this login.");

  const [routes, units, dcLines, grnHeld] = await Promise.all([
    fetchRoutes(companyId, itemIds),
    fetchItemUnits(companyId, itemIds),
    fetchOpenDcLines(companyId, new Set(itemIds)),
    fetchItemGrnHeldMap(itemIds),
  ]);

  for (const row of rows) {
    if (!row.id || flows.has(row.id)) continue;
    flows.set(
      row.id,
      buildItemFlow({
        itemType: row.item_type,
        unit: units.get(row.id) ?? null,
        stockFree: Number(row.current_stock ?? 0),
        onOrderQty: Number(row.on_order_qty ?? 0),
        poNumbers: row.po_numbers ?? "",
        route: routes.get(row.id) ?? [],
        dcLines: dcLines.get(row.id) ?? [],
        grnHeld: grnHeld.get(row.id) ?? null,
      })
    );
  }
  return { flows, asOf };
}
