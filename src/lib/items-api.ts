import { fetchItemGrnHeldMap, type ItemGrnHeld } from "@/lib/stock-free-api";
import { supabase } from "@/integrations/supabase/client";
import { getCompanyId, sanitizeSearchTerm } from "@/lib/auth-helpers";
import { normalizeItemType, normalizeUnit, type SkipReason } from "@/lib/import-utils";
import { logAudit } from "@/lib/audit-api";

export interface ItemClassification {
  id: string;
  company_id: string | null;
  name: string;
  description: string | null;
  affects_stock: boolean;
  affects_reorder: boolean;
  affects_bom: boolean;
  is_system: boolean;
  color: string;
  created_at: string;
  updated_at: string;
}

export async function fetchItemClassifications(): Promise<ItemClassification[]> {
  const companyId = await getCompanyId();
  const { data, error } = await (supabase as any)
    .from("item_classifications")
    .select("*")
    .or(`is_system.eq.true,company_id.eq.${companyId}`)
    .order("name", { ascending: true });
  if (error) throw error;
  return (data ?? []) as ItemClassification[];
}

export async function createItemClassification(
  payload: Pick<ItemClassification, "name" | "description" | "affects_stock" | "affects_reorder" | "affects_bom">
): Promise<ItemClassification> {
  const companyId = await getCompanyId();
  const { data, error } = await (supabase as any)
    .from("item_classifications")
    .insert({ ...payload, company_id: companyId, is_system: false, color: "64748B" })
    .select()
    .single();
  if (error) throw error;
  return data as ItemClassification;
}

export interface Item {
  id: string;
  item_code: string;
  description: string;
  drawing_number: string | null;
  drawing_revision: string | null;
  item_type: string;
  unit: string;
  hsn_sac_code: string | null;
  sale_price: number;
  purchase_price: number;
  gst_rate: number;
  min_stock: number;
  current_stock: number;
  notes: string | null;
  status: string;
  created_at: string;
  updated_at: string;
  standard_cost: number;
  min_stock_override: number | null;
  aimed_stock: number;
  parent_item_id: string | null;
  production_batch_size: number;
  // Phase 13: Stock Buckets
  stock_free: number;
  stock_in_process: number;
  // Made but not finished: waiting for its next outside process (ledger-owned,
  // bucket awaiting_process). Not Store stock; sub-assembly never draws it.
  stock_awaiting_process?: number;
  stock_in_subassembly_wip: number;
  stock_in_fg_wip: number;
  stock_in_fg_ready: number;
  stock_alert_level: 'critical' | 'warning' | 'watch' | 'locked' | 'healthy';
  custom_classification_id: string | null;
  // RM Conversion — alternate UOM for raw materials. Nullable as a group:
  // all three null, or all three set together (items_alt_uom_consistency
  // CHECK constraint; alt_unit FKs to uom_master(code)).
  alt_unit?: string | null;
  alt_factor?: number | null;
  alt_factor_mode?: 'fixed' | 'variable' | null;
  // GRN/vendor traceability on DC issue — see rpc_dc_source_options /
  // rpc_set_dc_line_sources. Off (default) = automatic sourcing, unchanged.
  track_source?: boolean;
  // How the item is sourced (OTP/DP/RMP/INN/FINI, route order) — see
  // src/lib/procurement-category.ts. DB default '{}' = not set.
  procurement_category?: string[];
}

export type StockBucket = 'free' | 'in_process' | 'in_subassembly_wip' | 'in_fg_wip' | 'in_fg_ready';

export interface StockStatusRow {
  id: string;
  item_code: string;
  description: string;
  drawing_number?: string | null;
  unit: string;
  item_type: string;
  hsn_sac_code?: string | null;
  current_stock: number;
  min_stock: number;
  min_stock_override: number | null;
  aimed_stock: number;
  standard_cost: number;
  parent_item_id: string | null;
  effective_min_stock: number;
  stock_status: "green" | "amber" | "red";
  company_id: string;
  stock_alert_level: 'critical' | 'warning' | 'watch' | 'locked' | 'healthy';
  // Phase 13 stock buckets (fetched from items table)
  stock_free: number;
  // At Vendor as displayed: ledger stock_in_process minus DC returns already back
  // in the factory on a GRN line (those are shown under stock_on_grn instead).
  stock_in_process: number;
  stock_in_process_ledger: number;
  // Made but not finished — waiting for the next outside process (Dec 2026).
  // Not closing stock; never used by a work order; the next DC sends it out.
  stock_awaiting_process: number;
  stock_in_subassembly_wip: number;
  stock_in_fg_wip: number;
  stock_in_fg_ready: number;
  // Back in the factory on a GRN line, QC done, not posted to Store (v_item_grn_held).
  // Not closing stock. stock_on_grn_unfinished = still has an outside process left.
  stock_on_grn: number;
  stock_on_grn_unfinished: number;
  on_grn_next_processes: string | null;
  on_grn_grns: string | null;
  cost_on_grn: number;
  // Per-bucket stock value = bucket qty × standard_cost. Computed in
  // fetchStockStatus so the page and any export read from one source.
  // The AWO-derived fields below are intentionally excluded — costs
  // reflect the 5 physical buckets.
  // Unit cost the row is valued at: BOM roll-up for sub-assembly / FG
  // (unit_cost_source 'bom_rollup' | 'standard_cost' | 'unpriced' | 'error'),
  // items.standard_cost for every other type. unpriced_parts > 0 = partial.
  unit_cost: number;
  unit_cost_source: string;
  unpriced_parts: number;
  cost_free: number;
  cost_in_process: number;
  cost_awaiting_process: number;
  cost_in_subassembly_wip: number;
  cost_in_fg_wip: number;
  cost_in_fg_ready: number;
  cost_total: number;
  // Calculated from active AWOs — not stored in DB, computed in fetchStockStatus.
  // Kept as separate figures rather than one merged awo_qty:
  //   wip_qty      — this item's own AWOs currently in_progress
  //   queued_qty   — this item's own AWOs still pending_materials
  //   queued_for_other_builds_qty — this item as a BOM component of some
  //     OTHER item's AWO that is still pending_materials: projected demand,
  //     material not yet issued
  //   consumed_by_other_builds_qty — stock_in_subassembly_wip +
  //     stock_in_fg_wip: this item's own physical WIP buckets, i.e. material
  //     already issued to some build (this item's own, or another's). Not
  //     AWO-derived — re-surfaced from the bucket columns above.
  wip_qty: number;
  queued_qty: number;
  queued_for_other_builds_qty: number;
  consumed_by_other_builds_qty: number;
  // Pending-verification overlay from v_stock_pending_verification (see
  // fetchStockPendingVerification below). false/0 when the item has no live
  // discrepancy or the overlay query failed — display-only, never blocks the
  // rest of the register from loading.
  needs_verification: boolean;
  variance_qty: number;
  value_at_stake: number;
}

export interface ItemFilters {
  search?: string;
  type?: string;
  types?: string[];
  status?: string;
  page?: number;
  pageSize?: number;
}

export async function fetchItems(filters: ItemFilters = {}) {
  const companyId = await getCompanyId();
  if (!companyId) return { data: [], count: 0 };
  const { search, type = "all", types, status = "active" } = filters;

  // Build a fresh, identically-filtered query per page — Supabase query builders
  // are single-use, so filters must be re-applied every iteration.
  const buildQuery = () => {
    let query = supabase
      .from("items")
      .select("*")
      .order("item_code", { ascending: true });

    if (status !== "all") query = query.eq("status", status);
    if (types && types.length > 0) {
      query = query.in("item_type", types);
    } else if (type && type !== "all") {
      query = query.eq("item_type", type);
    }

    if (search?.trim()) {
      const sanitized = sanitizeSearchTerm(search);
      if (sanitized) {
        const term = `%${sanitized}%`;
        query = query.or(`item_code.ilike.${term},description.ilike.${term},drawing_number.ilike.${term},drawing_revision.ilike.${term},hsn_sac_code.ilike.${term}`);
      }
    }
    return query;
  };

  // PostgREST caps a single response at ~1000 rows. Page via .range() and
  // concatenate so callers always receive the FULL list. Hard ceiling of
  // 20 pages (20k rows) guards against an infinite loop.
  const PAGE = 1000;
  const MAX_PAGES = 20;
  const all: Item[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const from = page * PAGE;
    const { data, error } = await buildQuery().range(from, from + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as Item[];
    all.push(...rows);
    if (rows.length < PAGE) break;
  }

  return { data: all, count: all.length };
}

// Fetch EVERY items row for a company, paging past PostgREST's ~1000-row cap
// (same pattern as fetchItems). Then verify the snapshot against an exact row
// count and FAIL LOUD on any shortfall: a truncated snapshot silently breaks
// import matching — existing items look "new" and get duplicated — so an
// incomplete load must abort the import rather than proceed on partial data.
// `columns` is the caller's own select list (kept identical per call site).
async function fetchAllCompanyItems(companyId: string, columns: string): Promise<any[]> {
  const PAGE = 1000;
  const MAX_PAGES = 20;
  const all: any[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const from = page * PAGE;
    const { data, error } = await (supabase as any)
      .from("items")
      .select(columns)
      .eq("company_id", companyId)
      .range(from, from + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as any[];
    all.push(...rows);
    if (rows.length < PAGE) break;
  }

  // Loud completeness guard: compare the paged snapshot to the authoritative
  // row count. A mismatch means we did not load every item — abort so unseen
  // existing items are never treated as new and duplicated.
  const { count, error: countErr } = await supabase
    .from("items")
    .select("id", { count: "exact", head: true })
    .eq("company_id", companyId);
  if (countErr) throw countErr;
  if (count != null && all.length !== count) {
    throw new Error(
      `item snapshot incomplete — import aborted (loaded ${all.length} of ${count} items). Please retry.`
    );
  }

  return all;
}

export async function fetchItem(id: string) {
  const { data, error } = await supabase.from("items").select("*").eq("id", id).single();
  if (error) throw error;
  return data as Item;
}

/** item_id -> track_source, for a batch of items — e.g. deciding which of a DC's already-saved lines show the source-picker link. */
export async function fetchItemTrackSourceByIds(itemIds: string[]): Promise<Map<string, boolean>> {
  const map = new Map<string, boolean>();
  if (!itemIds.length) return map;
  const { data, error } = await (supabase as any)
    .from("items")
    .select("id, track_source")
    .in("id", itemIds);
  if (error) throw error;
  for (const row of (data ?? []) as any[]) map.set(row.id, !!row.track_source);
  return map;
}

async function generateItemCode(companyId: string, drawingNumber: string | null | undefined): Promise<string> {
  if (drawingNumber?.trim()) {
    const base = drawingNumber
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9\-\.]/g, "")
      .slice(0, 30);
    if (base) {
      // Check if base code is free
      const { count } = await supabase
        .from("items")
        .select("id", { count: "exact", head: true })
        .eq("company_id", companyId)
        .eq("item_code", base);
      if ((count ?? 0) === 0) return base;
      // Try suffixes -01 through -99
      for (let i = 1; i <= 99; i++) {
        const candidate = `${base.slice(0, 27)}-${String(i).padStart(2, "0")}`;
        const { count: c2 } = await supabase
          .from("items")
          .select("id", { count: "exact", head: true })
          .eq("company_id", companyId)
          .eq("item_code", candidate);
        if ((c2 ?? 0) === 0) return candidate;
      }
    }
  }
  // Fallback: ITEM-NNNN sequence
  const { count } = await supabase
    .from("items")
    .select("id", { count: "exact", head: true })
    .eq("company_id", companyId)
    .ilike("item_code", "ITEM-%");
  const seq = String((count ?? 0) + 1).padStart(4, "0");
  return `ITEM-${seq}`;
}

export async function createItem(item: Partial<Item>) {
  const companyId = await getCompanyId();
  const itemCode = item.item_code?.trim()
    ? item.item_code.trim()
    : await generateItemCode(companyId, item.drawing_revision ?? item.drawing_number);
  try {
    const { data, error } = await (supabase as any)
      .from("items")
      .insert({ ...item, item_code: itemCode, company_id: companyId })
      .select()
      .single();
    if (error) {
      console.error("[createItem] error:", error);
      throw new Error(error.message ?? JSON.stringify(error));
    }
    // Audit item creation (item lifecycle was previously unlogged).
    await logAudit("item", (data as Item).id, "created", {
      item_code: itemCode,
      description: item.description ?? null,
      item_type: (item as any).item_type ?? null,
    });
    return data as Item;
  } catch (err: any) {
    console.error("[createItem] caught:", err);
    throw err;
  }
}

export async function updateItem(id: string, item: Partial<Item>) {
  try {
    const { data, error } = await (supabase as any)
      .from("items")
      .update(item)
      .eq("id", id)
      .select()
      .single();
    if (error) {
      console.error("[updateItem] error:", error);
      throw new Error(error.message ?? JSON.stringify(error));
    }
    return data as Item;
  } catch (err: any) {
    console.error("[updateItem] caught:", err);
    throw err;
  }
}

export async function deleteItem(id: string) {
  return updateItem(id, { status: "inactive" } as any);
}

export interface StockPendingVerification {
  item_id: string;
  variance_qty: number;
  value_at_stake: number;
}

// v_stock_pending_verification is owned by `postgres` (rolbypassrls = true),
// so it bypasses items' RLS company_isolation policy entirely and applies no
// company_id filter of its own — same setup as stock_alerts/stock_status.
// The explicit .eq('company_id', ...) below is REQUIRED, not defensive
// belt-and-suspenders: without it this call returns every company's variance
// rows. Matches the pattern at Dashboard.tsx:406, reorder-api.ts:238,
// AppSidebar.tsx:478, StockAlertsBoard.tsx:85.
export async function fetchStockPendingVerification(companyId: string): Promise<StockPendingVerification[]> {
  const { data, error } = await (supabase as any)
    .from("v_stock_pending_verification")
    .select("item_id, variance_qty, value_at_stake")
    .eq("company_id", companyId)
    .eq("needs_verification", true);
  if (error) throw error;
  return (data ?? []) as StockPendingVerification[];
}

// ── BOM roll-up cost (Dec 2026) ───────────────────────────────────────────
// Sub-assemblies and finished goods are valued at the sum of their BOM, all
// levels down (rpc_item_rolled_costs → _item_rolled_cost). Every other type
// keeps items.standard_cost. The roll-up maths lives only in the database.
export const ROLLED_COST_TYPES = new Set(["sub_assembly", "finished_good"]);

export interface RolledCost {
  unit_cost: number;
  unpriced_parts: number;
  cost_source: string; // 'bom_rollup' | 'standard_cost' | 'unpriced'
}

// The generated Supabase types predate these RPCs; call them through a narrow shape.
type RpcResult<T> = Promise<{ data: T[] | null; error: { message?: string } | null }>;
const rpcCall = <T>(fn: string, args?: Record<string, unknown>): RpcResult<T> => {
  const client = supabase as unknown as { rpc: (f: string, a?: Record<string, unknown>) => RpcResult<T> };
  return args === undefined ? client.rpc(fn) : client.rpc(fn, args);
};

interface RolledCostRow { item_id: string; unit_cost: number | string | null; unpriced_parts: number | null; cost_source: string | null }

export async function fetchRolledCostMap(): Promise<Map<string, RolledCost>> {
  const { data, error } = await rpcCall<RolledCostRow>("rpc_item_rolled_costs");
  if (error) throw new Error(error.message ?? "rpc_item_rolled_costs failed");
  const map = new Map<string, RolledCost>();
  for (const r of data ?? []) {
    map.set(r.item_id, {
      unit_cost: Number(r.unit_cost ?? 0) || 0,
      unpriced_parts: Number(r.unpriced_parts ?? 0) || 0,
      cost_source: String(r.cost_source ?? ""),
    });
  }
  return map;
}

/** Unit cost a register values an item at. Sub-assembly / FG → BOM roll-up; others → standard_cost. */
export function effectiveUnitCost(
  itemType: string | null | undefined,
  standardCost: number | null | undefined,
  rolled: RolledCost | undefined,
): { unit_cost: number; unit_cost_source: string; unpriced_parts: number } {
  if (ROLLED_COST_TYPES.has(String(itemType ?? "")) && rolled) {
    return { unit_cost: rolled.unit_cost, unit_cost_source: rolled.cost_source, unpriced_parts: rolled.unpriced_parts };
  }
  return { unit_cost: Number(standardCost ?? 0) || 0, unit_cost_source: "standard_cost", unpriced_parts: 0 };
}

export interface UnpricedPart {
  part_item_id: string;
  item_code: string;
  description: string | null;
  qty_per_unit: number;
  via_item_code: string | null;
}

export async function fetchUnpricedParts(itemId: string): Promise<UnpricedPart[]> {
  const { data, error } = await rpcCall<UnpricedPart>("rpc_item_unpriced_parts", { p_item_id: itemId });
  if (error) throw new Error(error.message ?? "rpc_item_unpriced_parts failed");
  return (data ?? []).map((r) => ({ ...r, qty_per_unit: Number(r.qty_per_unit ?? 0) }));
}

export async function fetchStockStatus() {
  // Query items table directly so stock_alert_level is always available.
  // The stock_status view may not expose this column.
  const companyId = await getCompanyId();
  if (!companyId) return [] as StockStatusRow[];
  // PostgREST caps a single response at ~1000 rows; page via .range() so all
  // active items are included. Hard ceiling of 20 pages (20k rows). Column
  // subset unchanged.
  const ITEM_COLS =
    "id, item_code, description, drawing_number, unit, item_type, hsn_sac_code, current_stock, min_stock, min_stock_override, aimed_stock, standard_cost, parent_item_id, company_id, stock_free, stock_in_process, stock_awaiting_process, stock_in_subassembly_wip, stock_in_fg_wip, stock_in_fg_ready, stock_alert_level";
  const PAGE = 1000;
  const MAX_PAGES = 20;
  const itemRows: any[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const from = page * PAGE;
    const { data: pageData, error } = await (supabase as any)
      .from("items")
      .select(ITEM_COLS)
      .eq("company_id", companyId)
      .eq("status", "active")
      .order("item_code", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    const rowsPage = (pageData ?? []) as any[];
    itemRows.push(...rowsPage);
    if (rowsPage.length < PAGE) break;
  }

  // ── Active AWO overlay ────────────────────────────────────────────────────
  // Two separate queries because assembly_work_orders → bom_lines have no
  // direct FK (both reference items.id independently), so nested select fails.
  // Column is quantity_to_build (not qty_to_build).
  // Valid statuses: draft | pending_materials | in_progress | complete | cancelled
  const { data: awoData, error: awoError } = await (supabase as any)
    .from("assembly_work_orders")
    .select("id, item_id, quantity_to_build, status")
    .eq("company_id", companyId)
    .in("status", ["pending_materials", "in_progress"])
    .is("deleted_at", null);

  if (awoError) console.error("[fetchStockStatus] AWO query error:", awoError);

  const activeAwos = (awoData ?? []) as Array<{
    id: string;
    item_id: string;
    quantity_to_build: number;
    status: "pending_materials" | "in_progress";
  }>;

  // For each active AWO, fetch its BOM lines (parent_item_id = item being built, child_item_id = component)
  let bomLines: Array<{ parent_item_id: string; child_item_id: string; quantity: number }> = [];
  if (activeAwos.length > 0) {
    const awoItemIds = [...new Set(activeAwos.map((a) => a.item_id))];
    const { data: bomData, error: bomError } = await (supabase as any)
      .from("bom_lines")
      .select("parent_item_id, child_item_id, quantity")
      .eq("company_id", companyId)
      .in("parent_item_id", awoItemIds);
    if (bomError) console.error("[fetchStockStatus] bom_lines query error:", bomError);
    bomLines = (bomData ?? []) as typeof bomLines;
  }

  // Build per-item maps instead of one merged awo_qty:
  //   - wip_qty: the sub-assembly's own AWOs currently in_progress
  //   - queued_qty: the sub-assembly's own AWOs still pending_materials
  //   - queued_for_other_builds_qty: this item as a BOM component
  //     (bom_qty × quantity_to_build) of some OTHER item's AWO that is
  //     still pending_materials — projected demand, material not yet
  //     issued. Once that parent AWO moves to in_progress, the issue
  //     shows up as this item's own stock_in_subassembly_wip/stock_in_fg_wip
  //     (consumed_by_other_builds_qty below) instead — so in_progress
  //     parents are deliberately excluded here to avoid double-counting.
  const wipQtyMap = new Map<string, number>();
  const queuedQtyMap = new Map<string, number>();
  const queuedForOtherBuildsMap = new Map<string, number>();
  for (const awo of activeAwos) {
    const qtyToBuild = awo.quantity_to_build ?? 0;
    // Sub-assembly being built, by the AWO's own status
    const ownMap = awo.status === "in_progress" ? wipQtyMap : queuedQtyMap;
    ownMap.set(awo.item_id, (ownMap.get(awo.item_id) ?? 0) + qtyToBuild);
    // Components of a still-pending_materials parent AWO only — material
    // not yet issued. Never merged into the built item's own wip/queued
    // figures.
    if (awo.status !== "pending_materials") continue;
    for (const line of bomLines.filter((l) => l.parent_item_id === awo.item_id)) {
      const componentQty = (line.quantity ?? 0) * qtyToBuild;
      queuedForOtherBuildsMap.set(
        line.child_item_id,
        (queuedForOtherBuildsMap.get(line.child_item_id) ?? 0) + componentQty
      );
    }
  }
  // ── Pending-verification overlay ─────────────────────────────────────────
  // Additive, display-only flag. A failure here must not take down the whole
  // Stock Register (same posture as the AWO overlay above) — log and continue
  // with an empty map so every item just shows no pending-verification badge.
  let pendingVerification: StockPendingVerification[] = [];
  try {
    pendingVerification = await fetchStockPendingVerification(companyId);
  } catch (pvError) {
    console.error("[fetchStockStatus] pending-verification query error:", pvError);
  }
  const pendingVerificationMap = new Map<string, StockPendingVerification>(
    pendingVerification.map((row) => [row.item_id, row])
  );
  // ── GRN-held overlay (v_item_grn_held) ─────────────────────────────────────
  // Material back on a GRN line and not posted to Store. Display-only; a failure
  // must not take the register down, but is logged loudly.
  let grnHeldMap = new Map<string, ItemGrnHeld>();
  try {
    grnHeldMap = await fetchItemGrnHeldMap();
  } catch (ghError) {
    console.error("[fetchStockStatus] GRN-held query error:", ghError);
  }

  // BOM roll-up cost for sub-assemblies / FG. If it cannot load, those rows are
  // marked cost_source 'error' (value 0) and the page says so — never a silent
  // fall-back to standard_cost.
  let rolledMap: Map<string, RolledCost> | null = null;
  let rolledError: string | null = null;
  try {
    rolledMap = await fetchRolledCostMap();
  } catch (e) {
    rolledError = e instanceof Error ? e.message : "rolled cost failed";
    console.error("[fetchStockStatus] rolled cost error:", e);
  }

  // Compute stock_status and effective_min_stock client-side (same logic as the view)
  const rows = itemRows.map((item: any) => {
    // Use || not ?? so that a stored value of 0 is treated as "not set"
    // and falls through to min_stock (??  would short-circuit on 0)
    const effectiveMin = item.min_stock_override || item.min_stock || 0;
    let stock_status: "green" | "amber" | "red" = "green";
    if (item.current_stock <= 0) stock_status = "red";
    else if (effectiveMin > 0 && item.current_stock <= effectiveMin) stock_status = "amber";
    // Per-bucket stock value (qty × unit cost) — physical buckets only.
    // Unit cost: BOM roll-up for sub-assembly / FG, standard_cost otherwise.
    const isRolled = ROLLED_COST_TYPES.has(String(item.item_type ?? ""));
    const eff = isRolled && rolledError
      ? { unit_cost: 0, unit_cost_source: "error", unpriced_parts: 0 }
      : effectiveUnitCost(item.item_type, item.standard_cost, rolledMap?.get(item.id));
    const cost = eff.unit_cost;
    const held = grnHeldMap.get(item.id);
    const stock_on_grn = held?.held_qty ?? 0;
    const stock_in_process_ledger = Number(item.stock_in_process ?? 0);
    const stock_in_process = stock_in_process_ledger - (held?.held_from_vendor_qty ?? 0);
    const cost_free                = Number(item.stock_free ?? 0)                * cost;
    const cost_in_process          = stock_in_process                            * cost;
    const stock_awaiting_process   = Number(item.stock_awaiting_process ?? 0);
    const cost_awaiting_process    = stock_awaiting_process                      * cost;
    const cost_on_grn              = stock_on_grn                                * cost;
    const cost_in_subassembly_wip  = Number(item.stock_in_subassembly_wip ?? 0)  * cost;
    const cost_in_fg_wip           = Number(item.stock_in_fg_wip ?? 0)           * cost;
    const cost_in_fg_ready         = Number(item.stock_in_fg_ready ?? 0)         * cost;
    const cost_total =
      cost_free + cost_in_process + cost_awaiting_process + cost_on_grn + cost_in_subassembly_wip + cost_in_fg_wip + cost_in_fg_ready;
    return {
      ...item,
      stock_in_process,
      stock_in_process_ledger,
      stock_awaiting_process,
      cost_awaiting_process,
      stock_on_grn,
      stock_on_grn_unfinished: held?.held_unfinished_qty ?? 0,
      on_grn_next_processes: held?.unfinished_next_processes ?? null,
      on_grn_grns: held?.grn_numbers ?? null,
      cost_on_grn,
      effective_min_stock: effectiveMin,
      stock_status,
      stock_alert_level: item.stock_alert_level ?? 'healthy',
      cost_free,
      cost_in_process,
      cost_in_subassembly_wip,
      cost_in_fg_wip,
      cost_in_fg_ready,
      cost_total,
      unit_cost: eff.unit_cost,
      unit_cost_source: eff.unit_cost_source,
      unpriced_parts: eff.unpriced_parts,
      wip_qty: wipQtyMap.get(item.id) ?? 0,
      queued_qty: queuedQtyMap.get(item.id) ?? 0,
      queued_for_other_builds_qty: queuedForOtherBuildsMap.get(item.id) ?? 0,
      consumed_by_other_builds_qty:
        Number(item.stock_in_subassembly_wip ?? 0) + Number(item.stock_in_fg_wip ?? 0),
      needs_verification: pendingVerificationMap.has(item.id),
      variance_qty: pendingVerificationMap.get(item.id)?.variance_qty ?? 0,
      value_at_stake: pendingVerificationMap.get(item.id)?.value_at_stake ?? 0,
    } as StockStatusRow;
  });
  return rows;
}

export interface StockMovement {
  id: string;
  movement_date: string;
  movement_type: 'in' | 'out';
  document_type: 'grn' | 'dc' | 'assembly_order' | 'adjustment' | 'opening_stock';
  document_number: string;
  document_id: string | null;
  quantity: number;
  running_balance: number;
  party_name: string | null;
  performed_by: string | null;
  notes: string | null;
}

function mapTransactionType(type: string): StockMovement['document_type'] {
  if (type === 'grn_receipt') return 'grn';
  if (type === 'opening_stock') return 'opening_stock';
  if (type === 'assembly_consumption' || type === 'assembly_output') return 'assembly_order';
  if (type === 'manual_adjustment' || type === 'rejection_writeoff') return 'adjustment';
  return 'dc';
}

export async function fetchStockMovements(itemId: string): Promise<StockMovement[]> {
  const companyId = await getCompanyId();
  if (!companyId) return [];
  // running_balance is computed at read time, not from the stored balance_qty
  // column. Historical callers pass 0 or inconsistent values for the stored
  // column, so we recompute the running balance from qty_in / qty_out across
  // this item's ledger rows in chronological order. Stored balance_qty column
  // is effectively legacy — see B-side tech-debt for eventual removal.
  const { data, error } = await (supabase as any)
    .from('stock_ledger')
    .select('id, transaction_date, transaction_type, qty_in, qty_out, balance_qty, reference_id, reference_number, notes, created_by')
    .eq('company_id', companyId)
    .eq('item_id', itemId)
    .order('transaction_date', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) throw error;
  let running = 0;
  return ((data ?? []) as any[]).map((row) => {
    const isIn = (row.qty_in ?? 0) > 0;
    running += Number(row.qty_in ?? 0) - Number(row.qty_out ?? 0);
    return {
      id: row.id,
      movement_date: row.transaction_date,
      movement_type: isIn ? 'in' as const : 'out' as const,
      document_type: mapTransactionType(row.transaction_type),
      document_number: row.reference_number ?? '—',
      document_id: row.reference_id ?? null,
      quantity: isIn ? (row.qty_in ?? 0) : (row.qty_out ?? 0),
      running_balance: running,
      party_name: null,
      performed_by: row.created_by ?? null,
      notes: row.notes ?? null,
    };
  });
}

export async function bulkUpdateItemStatus(ids: string[], status: string) {
  const { error } = await supabase.from("items").update({ status } as any).in("id", ids);
  if (error) throw error;
}

export async function bulkDeleteItems(ids: string[]): Promise<{ deleted: number; deactivated: number; errors: number }> {
  let deleted = 0, deactivated = 0, errors = 0;
  for (const id of ids) {
    try {
      const [
        { count: stockCount },
        { count: bomCount },
        { count: poLineCount },
        { count: dcLineCount },
        { count: invoiceLineCount },
        { count: grnLineCount },
      ] = await Promise.all([
        (supabase as any).from("stock_ledger").select("id", { count: "exact", head: true }).eq("item_id", id),
        (supabase as any).from("bom_lines").select("id", { count: "exact", head: true }).or(`parent_item_id.eq.${id},child_item_id.eq.${id}`),
        (supabase as any).from("po_line_items").select("id", { count: "exact", head: true }).eq("item_id", id),
        (supabase as any).from("dc_line_items").select("id", { count: "exact", head: true }).eq("item_id", id),
        (supabase as any).from("invoice_line_items").select("id", { count: "exact", head: true }).eq("item_id", id),
        (supabase as any).from("grn_line_items").select("id", { count: "exact", head: true }).eq("item_id", id),
      ]);
      const hasRefs =
        (stockCount ?? 0) > 0 ||
        (bomCount ?? 0) > 0 ||
        (poLineCount ?? 0) > 0 ||
        (dcLineCount ?? 0) > 0 ||
        (invoiceLineCount ?? 0) > 0 ||
        (grnLineCount ?? 0) > 0;
      if (hasRefs) {
        await updateItem(id, { status: "inactive" } as any);
        deactivated++;
      } else {
        const { error } = await supabase.from("items").delete().eq("id", id);
        if (error) throw error;
        deleted++;
      }
    } catch {
      errors++;
    }
  }
  return { deleted, deactivated, errors };
}

// ── Bulk import batch function (shared by DataImport and BackgroundImportDialog) ──

export async function importItemsBatch(
  rows: Record<string, string>[],
  rowNums: number[],
  onProgress?: (pct: number) => void
): Promise<{ imported: number; skipped: number; errors: string[]; skipReasons: SkipReason[]; updated?: number }> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error("Import failed: session expired. Please sign out and sign in again.");
  const companyId = await getCompanyId();
  if (!companyId) throw new Error("Import failed: company ID is missing. Please complete company setup.");

  // Paged + completeness-guarded snapshot (PostgREST caps unbounded selects at
  // ~1000 rows; a truncated snapshot would make existing items look new and get
  // duplicated). Throws "item snapshot incomplete — import aborted" on shortfall.
  const existingItems = await fetchAllCompanyItems(companyId, "id, item_code, drawing_revision");

  const normalizeItemCode = (s: string) => s.toUpperCase().replace(/[\s.]/g, "");

  const byCode = new Map<string, string>(
    (existingItems ?? []).filter((i: any) => i.item_code)
      .map((i: any) => [(i.item_code as string).toLowerCase(), i.id as string])
  );
  const byNormCode = new Map<string, string>(
    (existingItems ?? []).filter((i: any) => i.item_code)
      .map((i: any) => [normalizeItemCode(i.item_code as string), i.id as string])
  );
  const byDrawing = new Map<string, { id: string; item_code: string }>(
    (existingItems ?? []).filter((i: any) => i.drawing_revision)
      .map((i: any) => [(i.drawing_revision as string).toLowerCase(), { id: i.id as string, item_code: i.item_code as string }])
  );

  let imported = 0;
  let newCount = 0;
  let updatedCount = 0;
  let skipped = 0;
  let autoCodeIndex = 1;
  // Item codes actually inserted this batch — kept in sync with newCount so the
  // audit entry (below) reflects real creations across all insert branches.
  const insertedCodes: string[] = [];
  const errors: string[] = [];
  const skipReasons: SkipReason[] = [];
  const toInsert: any[] = [];
  const toUpdate: any[] = [];
  const codeToRow = new Map<string, number>();
  const insertErrors = new Map<string, string>(); // item_code.toLowerCase() → DB error reason
  const insertingNormCodes = new Map<string, number>(); // normCode → index in toInsert

  const VALID_TYPES = ["raw_material", "component", "sub_assembly", "bought_out", "finished_good", "product", "consumable", "service", "asset"];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const excelRow = rowNums[i] ?? (i + 2);
    const code = row["item_code"]?.trim() || "";
    const drawingNum = row["drawing_revision"]?.trim() || "";
    const desc = row["description"]?.trim() || "";
    const displayKey = code || drawingNum || "";

    if (!desc) {
      skipped++;
      errors.push(`Row ${excelRow}${displayKey ? ` (${displayKey})` : ""}: Description was blank`);
      skipReasons.push({ row: excelRow, value: displayKey, reason: "Description was blank" });
      continue;
    }

    let existingId: string | null = null;
    let resolvedCode = code;

    if (code) {
      existingId = byCode.get(code.toLowerCase()) ?? byNormCode.get(normalizeItemCode(code)) ?? null;
    } else if (drawingNum) {
      const match = byDrawing.get(drawingNum.toLowerCase());
      if (match) { existingId = match.id; resolvedCode = match.item_code || drawingNum; }
      else resolvedCode = drawingNum;
    } else {
      const words = desc.trim().split(/\s+/).slice(0, 3)
        .map((w) => w.toUpperCase().replace(/[^A-Z0-9]/g, "")).filter(Boolean);
      resolvedCode = `${words.join("-")}-${String(autoCodeIndex).padStart(4, "0")}`;
      autoCodeIndex++;
      existingId = byCode.get(resolvedCode.toLowerCase()) ?? null;
    }

    const itemData: any = {
      company_id: companyId,
      item_code: resolvedCode || null,
      description: desc,
      item_type: normalizeItemType(row["item_type"] || ""),
      unit: normalizeUnit(row["unit"] || "NOS"),
      hsn_sac_code: row["hsn_sac_code"] || null,
      sale_price: parseFloat(row["sale_price"] || "0") || 0,
      purchase_price: parseFloat(row["purchase_price"] || "0") || 0,
      gst_rate: parseFloat(row["gst_rate"] || "18") || 18,
      min_stock: parseFloat(row["min_stock"] || "0") || 0,
      aimed_stock: parseFloat(row["aimed_stock"] || "0") || 0,
      // is_consumable: accept Yes/No/True/False/1/0 (case-insensitive). Default false.
      is_consumable: ["true", "yes", "1", "y"].includes((row["is_consumable"] || "").toLowerCase().trim()),
      is_critical: ["true", "yes", "1", "y"].includes((row["is_critical"] || "").toLowerCase().trim()),
      notes: row["notes"] || null,
      drawing_number: drawingNum || null,
      drawing_revision: drawingNum || null,
      standard_cost: parseFloat(row["standard_cost"] || "0") || 0,
    };

    if (resolvedCode) codeToRow.set(resolvedCode.toLowerCase(), excelRow);

    if (existingId) {
      toUpdate.push({ id: existingId, ...itemData });
    } else {
      // Check for within-batch duplicate by normalized code
      const normCode = resolvedCode ? normalizeItemCode(resolvedCode) : "";
      if (normCode && insertingNormCodes.has(normCode)) {
        skipped++;
        const reason = `Duplicate of a row already queued for insert (normalized code "${normCode}")`;
        errors.push(`Row ${excelRow}${displayKey ? ` (${displayKey})` : ""}: ${reason}`);
        skipReasons.push({ row: excelRow, value: displayKey, reason });
      } else {
        if (normCode) insertingNormCodes.set(normCode, toInsert.length);
        toInsert.push(itemData);
      }
    }
  }

  const totalOps = toInsert.length + toUpdate.length;

  // Bulk insert new items — parallel chunks of 500
  if (toInsert.length > 0) {
    const CHUNK = 500;
    const bulkInsert = async (items: any[]) => {
      const chunks = Array.from({ length: Math.ceil(items.length / CHUNK) }, (_, i) =>
        items.slice(i * CHUNK, (i + 1) * CHUNK)
      );
      await Promise.all(chunks.map(async (chunk) => {
        const { error } = await supabase.from("items").insert(chunk);
        if (error) throw error;
        imported += chunk.length;
        newCount += chunk.length;
        insertedCodes.push(...(chunk.map((c: any) => c.item_code).filter(Boolean) as string[]));
      }));
      if (totalOps > 0) onProgress?.(Math.round((imported / totalOps) * 100));
    };
    try {
      await bulkInsert(toInsert);
    } catch {
      const validInsert = toInsert.filter((item) => VALID_TYPES.includes(item.item_type));
      const invalidInsert = toInsert.filter((item) => !VALID_TYPES.includes(item.item_type));
      for (const item of invalidInsert) {
        skipped++;
        const rowNum = codeToRow.get((item.item_code || "").toLowerCase()) ?? 0;
        const reason = `Item Type not recognised: "${item.item_type}"`;
        errors.push(`Row ${rowNum} (${item.item_code || item.description}): ${reason}`);
        skipReasons.push({ row: rowNum, value: item.item_code || "", reason });
      }
      if (validInsert.length > 0) {
        try {
          imported = 0; newCount = 0; insertedCodes.length = 0;
          await bulkInsert(validInsert);
        } catch {
          imported = 0; newCount = 0; insertedCodes.length = 0;
          for (const itemData of validInsert) {
            try {
              const { error } = await supabase.from("items").insert(itemData);
              if (error) throw error;
              imported++; newCount++;
              if (itemData.item_code) insertedCodes.push(itemData.item_code as string);
            } catch (err: any) {
              skipped++;
              const isDup = err?.code === "23505" || String(err?.message ?? "").toLowerCase().includes("duplicate");
              const reason = isDup ? "Duplicate already exists" : `DB error: ${err?.message ?? "unknown"}`;
              const rowNum = codeToRow.get((itemData.item_code || "").toLowerCase()) ?? 0;
              errors.push(`Row ${rowNum} (${itemData.item_code || itemData.description}): ${reason}`);
              skipReasons.push({ row: rowNum, value: itemData.item_code || "", reason });
              if (itemData.item_code) insertErrors.set((itemData.item_code as string).toLowerCase(), reason);
            }
          }
        }
      }
    }
  }

  // Bulk upsert updates — parallel chunks of 500
  if (toUpdate.length > 0) {
    const UPDATE_CHUNK = 500;
    const updateChunks = Array.from({ length: Math.ceil(toUpdate.length / UPDATE_CHUNK) }, (_, i) =>
      toUpdate.slice(i * UPDATE_CHUNK, (i + 1) * UPDATE_CHUNK)
    );
    await Promise.all(updateChunks.map(async (chunk) => {
      try {
        const { error } = await supabase.from("items").upsert(chunk, { onConflict: "id" });
        if (error) throw error;
        imported += chunk.length;
        updatedCount += chunk.length;
      } catch {
        for (const itemData of chunk) {
          const { id, ...rest } = itemData;
          try {
            const { error } = await supabase.from("items").update(rest).eq("id", id);
            if (error) throw error;
            imported++; updatedCount++;
          } catch (err: any) {
            skipped++;
            const rowNum = codeToRow.get((rest.item_code || "").toLowerCase()) ?? 0;
            const reason = `DB error: ${err?.message ?? "unknown"}`;
            errors.push(`Row ${rowNum} (${rest.item_code || rest.description}): ${reason}`);
            skipReasons.push({ row: rowNum, value: rest.item_code || "", reason });
          }
        }
      }
    }));
    if (totalOps > 0) onProgress?.(Math.round((imported / totalOps) * 100));
  }

  // Post-import verification: ask the DB which of the inserted codes actually
  // landed.  Uses an RPC so the code list is passed as a JSON array — no
  // PostgREST URL encoding issues with special characters (/, (, ), :, &).
  if (toInsert.length > 0) {
    try {
      const codesToCheck = toInsert.map((i: any) => i.item_code).filter(Boolean) as string[];
      const { data: foundCodes } = await (supabase as any).rpc("verify_item_codes_exist", {
        p_company_id: companyId,
        p_codes: codesToCheck,
      });
      const inDBCodes = new Set<string>(foundCodes ?? []);
      for (const item of toInsert) {
        if (item.item_code && !inDBCodes.has(item.item_code)) {
          const rowNum = codeToRow.get((item.item_code as string).toLowerCase()) ?? 0;
          const storedError = insertErrors.get((item.item_code as string).toLowerCase());
          const reason = storedError ?? "Not persisted — insert appeared to succeed but item is absent from DB";
          // Only surface if not already logged by the row-by-row error path
          if (!storedError) {
            errors.push(`Row ${rowNum} (${item.item_code}): ${reason}`);
            skipReasons.push({ row: rowNum, value: item.item_code as string, reason });
            skipped++;
            if (imported > 0) { imported--; newCount--; }
            // Drop the non-persisted code so the audit reflects real creations.
            const ci = insertedCodes.indexOf(item.item_code as string);
            if (ci !== -1) insertedCodes.splice(ci, 1);
          }
        }
      }
    } catch {
      // Verification query failed — don't block the import result
    }
  }

  // Audit item creation — one batch-level entry (not per row) with the count
  // and the created item codes. document_id is a per-batch marker (imports have
  // no single item id). Only when this batch actually created items.
  if (insertedCodes.length > 0) {
    await logAudit("item", crypto.randomUUID(), "imported", {
      source: "importItemsBatch",
      inserted_count: newCount,
      updated_count: updatedCount,
      item_codes: insertedCodes,
    });
  }

  return { imported, skipped, errors, skipReasons, updated: updatedCount };
}

// ── importItemsPatchBatch ──────────────────────────────────────────────────────
// Patch mode: match rows by item_code, only fill fields that are NULL/empty/0
// in the database. Never overwrites existing data. New item_codes are inserted.
export async function importItemsPatchBatch(
  rows: Record<string, string>[],
  rowNums: number[],
  onProgress?: (pct: number) => void
): Promise<{ imported: number; skipped: number; errors: string[]; skipReasons: SkipReason[]; updated?: number }> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error("Import failed: session expired. Please sign out and sign in again.");
  const companyId = await getCompanyId();
  if (!companyId) throw new Error("Import failed: company ID is missing. Please complete company setup.");

  // Fetch existing items with all patchable fields — paged + completeness-guarded
  // (see fetchAllCompanyItems). Throws "item snapshot incomplete — import aborted"
  // if the snapshot is short, so existing items are never duplicated as new.
  const existingItems = await fetchAllCompanyItems(
    companyId,
    "id, item_code, drawing_revision, description, drawing_number, unit, item_type, min_stock, aimed_stock, standard_cost"
  ) as Array<{
    id: string;
    item_code: string | null;
    drawing_revision: string | null;
    description: string | null;
    drawing_number: string | null;
    unit: string | null;
    item_type: string | null;
    min_stock: number | null;
    aimed_stock: number | null;
    standard_cost: number | null;
  }>;

  const normalizeItemCode = (s: string) => s.toUpperCase().replace(/[\s.]/g, "");

  type ExistingItem = NonNullable<typeof existingItems>[number];

  // Deduplicate by item_code — DB may contain duplicate rows if items is a view or re-imports occurred
  const seen = new Set<string>();
  const uniqueItems = (existingItems ?? []).filter(item => {
    if (!item.item_code) return true; // keep items without item_code (matched by drawing)
    const key = item.item_code.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // Two separate maps so size = actual unique item count
  const byCode = new Map<string, ExistingItem>();       // key: item_code.toLowerCase()
  const byCodeNorm = new Map<string, ExistingItem>();   // key: normalizeItemCode(item_code)
  const byDrawing = new Map<string, ExistingItem>();    // key: drawing_revision.toLowerCase()

  for (const item of uniqueItems) {
    if (item.item_code) {
      byCode.set(item.item_code.toLowerCase(), item);
      byCodeNorm.set(normalizeItemCode(item.item_code), item);
    }
    if (item.drawing_revision) byDrawing.set(item.drawing_revision.toLowerCase(), item);
  }

  let imported = 0;
  let updatedCount = 0;
  let skipped = 0;
  let autoCodeIndex = 1;
  const errors: string[] = [];
  const skipReasons: SkipReason[] = [];
  const toInsert: any[] = [];
  // Item codes actually inserted this batch, for the audit entry below.
  const insertedCodes: string[] = [];
  const patchOps: Array<{ id: string; patch: Record<string, unknown> }> = [];
  const codeToRow = new Map<string, number>();
  const VALID_TYPES = ["raw_material", "component", "sub_assembly", "bought_out", "finished_good", "product", "consumable", "service", "asset"];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const excelRow = rowNums[i] ?? (i + 2);
    const code = row["item_code"]?.trim() || "";
    const drawingNum = row["drawing_revision"]?.trim() || "";
    const desc = row["description"]?.trim() || "";
    const displayKey = code || drawingNum || desc.slice(0, 30);

    if (!code && !drawingNum && !desc) {
      skipped++;
      skipReasons.push({ row: excelRow, value: "", reason: "Row entirely blank — skipped" });
      continue;
    }

    // Resolve existing item
    let existing: NonNullable<typeof existingItems>[number] | undefined;
    let resolvedCode = code;

    if (code) {
      existing = byCode.get(code.toLowerCase()) ?? byCodeNorm.get(normalizeItemCode(code));
    } else if (drawingNum) {
      existing = byDrawing.get(drawingNum.toLowerCase());
      if (existing) resolvedCode = existing.item_code ?? drawingNum;
      else resolvedCode = drawingNum;
    } else {
      const words = desc.trim().split(/\s+/).slice(0, 3)
        .map((w) => w.toUpperCase().replace(/[^A-Z0-9]/g, "")).filter(Boolean);
      resolvedCode = `${words.join("-")}-${String(autoCodeIndex).padStart(4, "0")}`;
      autoCodeIndex++;
    }

    if (resolvedCode) codeToRow.set(resolvedCode.toLowerCase(), excelRow);

    if (!existing) {
      // New item — insert normally (description required for new items)
      if (!desc) {
        skipped++;
        errors.push(`Row ${excelRow} (${displayKey}): Description is required for new items`);
        skipReasons.push({ row: excelRow, value: displayKey, reason: "Description required for new items" });
        continue;
      }
      toInsert.push({
        company_id: companyId,
        item_code: resolvedCode || null,
        description: desc,
        item_type: normalizeItemType(row["item_type"] || ""),
        unit: normalizeUnit(row["unit"] || "NOS"),
        drawing_number: drawingNum || null,
        drawing_revision: drawingNum || null,
        min_stock: parseFloat(row["min_stock"] || "0") || 0,
        aimed_stock: parseFloat(row["aimed_stock"] || "0") || 0,
        standard_cost: parseFloat(row["standard_cost"] || "0") || 0,
        hsn_sac_code: row["hsn_sac_code"] || null,
        notes: row["notes"] || null,
      });
    } else {
      // Existing item — only patch NULL/empty/zero fields
      const patch: Record<string, unknown> = {};

      if (desc && (!existing.description || existing.description.trim() === "")) {
        patch.description = desc;
      }
      if (drawingNum && (!existing.drawing_number || existing.drawing_number.trim() === "")) {
        patch.drawing_number = drawingNum;
        patch.drawing_revision = drawingNum;
      }
      const newUnit = normalizeUnit(row["unit"] || "");
      if (newUnit && newUnit !== "NOS" && (!existing.unit || existing.unit.trim() === "")) {
        patch.unit = newUnit;
      } else if (newUnit && !existing.unit) {
        patch.unit = newUnit;
      }
      const newType = normalizeItemType(row["item_type"] || "");
      if (newType && (!existing.item_type || existing.item_type.trim() === "")) {
        patch.item_type = newType;
      }
      // min_stock: try all possible keys — ITEM_FIELD_MAP may not have mapped the column
      const rawMinStock =
        row["min_stock"] ??
        row["Minimum Quantity"] ??
        row["minimum quantity"] ??
        row["Min Stock"] ??
        row["min stock"] ??
        row["MinStock"] ??
        row["minimum_quantity"] ??
        undefined;
      const newMinStock = parseFloat(String(rawMinStock ?? "")) || 0;
      if (newMinStock > 0 && (!existing.min_stock && existing.min_stock !== undefined)) {
        patch.min_stock = newMinStock;
      }
      const rawAimed =
        row["aimed_stock"] ??
        row["Aimed Stock"] ??
        row["aimed_qty"] ??
        row["Aimed Qty"] ??
        row["max_stock"] ??
        row["Max Stock"] ??
        undefined;
      const newAimed = parseFloat(String(rawAimed ?? "")) || 0;
      if (newAimed > 0 && (!existing.aimed_stock || existing.aimed_stock === 0)) {
        patch.aimed_stock = newAimed;
      }
      const newCost = parseFloat(row["standard_cost"] as string) || 0;
      if (newCost > 0 && (!existing.standard_cost && existing.standard_cost !== undefined)) {
        patch.standard_cost = newCost;
      }

      if (Object.keys(patch).length > 0) {
        patchOps.push({ id: existing.id, patch });
      } else {
        skipped++;
        const missingFields = [];
        if (!row["min_stock"]) missingFields.push("min_stock not in file");
        if (existing.min_stock && existing.min_stock > 0) missingFields.push(`min_stock already ${existing.min_stock}`);
        skipReasons.push({ row: excelRow, value: displayKey, reason: `All fields already populated — nothing to patch${missingFields.length ? ` (${missingFields.join(", ")})` : ""}` });
      }
    }
  }

  const totalOps = toInsert.length + patchOps.length;

  // Insert new items
  for (const itemData of toInsert) {
    try {
      const { error } = await supabase.from("items").insert(itemData);
      if (error) throw error;
      imported++;
      if (itemData.item_code) insertedCodes.push(itemData.item_code as string);
    } catch (err: any) {
      skipped++;
      const isDup = err?.code === "23505" || String(err?.message ?? "").toLowerCase().includes("duplicate");
      const reason = isDup ? "Duplicate already exists" : `DB error: ${err?.message ?? "unknown"}`;
      const rowNum = codeToRow.get((itemData.item_code || "").toLowerCase()) ?? 0;
      errors.push(`Row ${rowNum} (${itemData.item_code || itemData.description}): ${reason}`);
      skipReasons.push({ row: rowNum, value: itemData.item_code || "", reason });
    }
    if (totalOps > 0) onProgress?.(Math.round((imported / totalOps) * 100));
  }

  // Patch existing items (one by one — each patch set is different)
  for (const { id, patch } of patchOps) {
    try {
      const { error } = await supabase.from("items").update(patch).eq("id", id);
      if (error) throw error;
      imported++;
      updatedCount++;
    } catch (err: any) {
      skipped++;
      const reason = `DB error: ${err?.message ?? "unknown"}`;
      errors.push(`Patch failed for item id ${id}: ${reason}`);
      skipReasons.push({ row: 0, value: id, reason });
    }
    if (totalOps > 0) onProgress?.(Math.round((imported / totalOps) * 100));
  }

  // Audit item creation — one batch-level entry with the count and created
  // item codes (patches are updates, excluded). Per-batch marker document_id.
  if (insertedCodes.length > 0) {
    await logAudit("item", crypto.randomUUID(), "imported", {
      source: "importItemsPatchBatch",
      inserted_count: insertedCodes.length,
      updated_count: updatedCount,
      item_codes: insertedCodes,
    });
  }

  return { imported, skipped, errors, skipReasons, updated: updatedCount };
}

export async function updateMinStockOverride(id: string, value: number | null) {
  const { data, error } = await supabase
    .from("items")
    .update({ min_stock_override: value } as any)
    .eq("id", id)
    .select()
    .single();
  if (error) throw error;
  return data as Item;
}

// ── Phase 13: Stock Buckets ───────────────────────────────────────────────────

/**
 * Adjusts one stock bucket via rpc_update_stock_bucket, which row-locks the
 * item and RAISEs if the delta would drive the bucket negative — replacing
 * the old Math.max(0, ...) clamp that silently absorbed over-issue/over-return
 * deficits instead of blocking them (INVENTORY_CONTROL_BLUEPRINT.md, 6 Sep 2026).
 */
export async function updateStockBucket(
  itemId: string,
  bucket: StockBucket,
  delta: number,
  options?: { skipAlertUpdate?: boolean }
): Promise<void> {
  const { error } = await (supabase as any).rpc('rpc_update_stock_bucket', {
    p_item_id: itemId,
    p_bucket: bucket,
    p_delta: delta,
    p_skip_alert_update: options?.skipAlertUpdate ?? false,
  });
  if (error) throw error;
}


// ── Stock Register — period report (opening / inward / outward / adjustment / closing) ──
// Backed by rpc_stock_register_range (whole IST days, ordered by item_code, item_id;
// raises invalid_parameter_value when from > to). The RPC derives the figures from
// the ledger — this layer only pages, coerces and filters, it never recomputes.

export type StockPeriodBucket = "free" | "in_process";

export interface StockPeriodRow {
  item_id: string;
  item_code: string;
  drawing_number: string | null;
  description: string;
  item_type: string;
  unit: string;
  item_status: string;
  opening: number;
  inward: number;
  outward: number;
  adjustment: number;
  closing: number;
  /** items.standard_cost — the same rate the live register values stock at. */
  standard_cost: number;
}

const STOCK_PERIOD_PAGE = 1000;
const STOCK_PERIOD_MAX_PAGES = 20;

function periodNum(v: unknown, col: string, itemCode: string): number {
  const n = Number(v);
  if (v === null || v === undefined || !Number.isFinite(n)) {
    throw new Error(`rpc_stock_register_range returned a non-numeric ${col} for item ${itemCode}`);
  }
  return n;
}

export const isZeroPeriodRow = (r: StockPeriodRow) =>
  r.opening === 0 && r.inward === 0 && r.outward === 0 && r.adjustment === 0 && r.closing === 0;

// Standard cost per item (all statuses — an inactive item can still hold stock in
// the period). Company-scoped and paged like fetchStockStatus. Fails loud: a missing
// rate would silently under-value the register.
async function fetchStandardCostMap(): Promise<Map<string, number>> {
  const companyId = await getCompanyId();
  if (!companyId) throw new Error("Stock register: no company in session — cannot value stock.");
  const map = new Map<string, number>();
  for (let page = 0; ; page++) {
    if (page >= STOCK_PERIOD_MAX_PAGES) {
      throw new Error("Stock register: item list too large to value — export aborted to avoid a partial valuation.");
    }
    const start = page * STOCK_PERIOD_PAGE;
    const { data, error } = await (supabase as any)
      .from("items")
      .select("id, standard_cost")
      .eq("company_id", companyId)
      .order("id", { ascending: true })
      .range(start, start + STOCK_PERIOD_PAGE - 1);
    if (error) throw new Error(error.message ?? "Could not load standard costs");
    const rows = (data ?? []) as any[];
    for (const r of rows) map.set(r.id, Number(r.standard_cost ?? 0) || 0);
    if (rows.length < STOCK_PERIOD_PAGE) break;
  }
  return map;
}

export async function fetchStockRegisterPeriod(
  from: string,
  to: string,
  bucket: StockPeriodBucket,
  opts: { includeZeroRows?: boolean } = {},
): Promise<StockPeriodRow[]> {
  const costs = await fetchStandardCostMap();
  // Same unit cost as the live register: BOM roll-up for sub-assembly / FG.
  // Fails loud — a period valuation must not quietly mix two cost rules.
  const rolled = await fetchRolledCostMap();
  const all: StockPeriodRow[] = [];
  for (let page = 0; ; page++) {
    if (page >= STOCK_PERIOD_MAX_PAGES) {
      throw new Error(
        `Stock register (${bucket}) exceeds ${STOCK_PERIOD_MAX_PAGES * STOCK_PERIOD_PAGE} rows — export aborted to avoid a truncated report.`,
      );
    }
    const start = page * STOCK_PERIOD_PAGE;
    const { data, error } = await (supabase as any)
      .rpc("rpc_stock_register_range", { p_from: from, p_to: to, p_bucket: bucket })
      .range(start, start + STOCK_PERIOD_PAGE - 1);
    if (error) throw new Error(error.message ?? "rpc_stock_register_range failed");
    const rows = (data ?? []) as any[];
    for (const r of rows) {
      const code = String(r.item_code ?? r.item_id);
      all.push({
        item_id: r.item_id,
        item_code: r.item_code ?? "",
        drawing_number: r.drawing_number ?? null,
        description: r.description ?? "",
        item_type: r.item_type ?? "",
        unit: r.unit ?? "",
        item_status: r.item_status ?? "",
        opening: periodNum(r.opening, "opening", code),
        inward: periodNum(r.inward, "inward", code),
        outward: periodNum(r.outward, "outward", code),
        adjustment: periodNum(r.adjustment, "adjustment", code),
        closing: periodNum(r.closing, "closing", code),
        standard_cost: effectiveUnitCost(r.item_type, costs.get(r.item_id) ?? 0, rolled.get(r.item_id)).unit_cost,
      });
    }
    if (rows.length < STOCK_PERIOD_PAGE) break;
  }
  // Keep active items, plus any inactive item that still shows a figure. Unless the
  // caller asks for them, rows with no stock and no movement are dropped.
  return all.filter((r) => {
    const zero = isZeroPeriodRow(r);
    if (r.item_status !== "active" && zero) return false;
    return opts.includeZeroRows ? true : !zero;
  });
}
