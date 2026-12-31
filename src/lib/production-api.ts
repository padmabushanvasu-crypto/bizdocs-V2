import { supabase } from "@/integrations/supabase/client";
import { fetchFreeStockMap } from "@/lib/stock-free-api";
import { createNotification } from "@/lib/notifications-api";
// Shared, session-cached company-id resolver (30-min module cache, warmed on
// sign-in and cleared on auth change via useAuth). The storekeeper Assembly
// Issue path uses this instead of the private uncached getCompanyId() below,
// which re-runs getUser()+profiles on every call.
import { getCompanyId as getCompanyIdShared } from "@/lib/auth-helpers";

async function getCompanyId(): Promise<string | null> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data } = await supabase.from("profiles").select("company_id").eq("id", user.id).single();
  return (data as any)?.company_id ?? null;
}

async function getCurrentUserName(): Promise<string> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return "Unknown";
  const { data } = await supabase.from("profiles").select("full_name").eq("id", user.id).single();
  return (data as any)?.full_name ?? user.email ?? "Unknown";
}

// ── Interfaces ────────────────────────────────────────────────────────────────

export interface AssemblyWorkOrder {
  id: string;
  company_id: string;
  awo_number: string;
  awo_type: 'sub_assembly' | 'finished_good' | 'component';
  awo_date: string;
  item_id: string | null;
  item_code: string | null;
  item_description: string | null;
  quantity_to_build: number;
  bom_variant_id: string | null;
  status: 'draft' | 'pending_materials' | 'in_progress' | 'awaiting_store' | 'complete' | 'cancelled';
  serial_number: string | null;
  raised_by: string | null;
  raised_by_user_id: string | null;
  issued_by: string | null;
  issued_by_user_id: string | null;
  planned_date: string | null;
  work_order_ref: string | null;
  notes: string | null;
  completed_at: string | null;
  // Store acceptance (A4) — set when the storekeeper accepts the output into stock.
  store_location: string | null;
  accepted_at: string | null;
  accepted_by: string | null;
  // Soft-delete (rpc_delete_awo). deleted_at set => the WO is deleted; the
  // disposition/notes record how outstanding WIP or produced stock was handled.
  deleted_at: string | null;
  deleted_by: string | null;
  delete_disposition: string | null;
  delete_notes: string | null;
  created_at: string;
  updated_at: string;
  line_items?: AwoLineItem[];
}

export interface AwoLineItem {
  id: string;
  company_id: string;
  awo_id: string;
  item_id: string | null;
  item_code: string | null;
  item_description: string | null;
  drawing_number: string | null;
  required_qty: number;
  issued_qty: number;
  returned_qty?: number;
  unit: string;
  is_critical: boolean;
  shortage_qty: number;
  notes: string | null;
  // Damage handling (A3): SCRAP leaves WIP (scrapped_qty); USE-AS-IS stays in WIP
  // and is consumed normally (concession_qty). damage_qty is kept in sync as the
  // legacy total-damaged input still read by the completion guard.
  damage_qty?: number;
  damage_reason?: string | null;
  disposition?: 'scrap' | 'use_as_is' | 'return_to_vendor' | null;
  // Damage disposition (A2): cumulative qty of damage_qty already dispositioned
  // via rpc_disposition_damage. Pending disposition = damage_qty - damage_resolved_qty.
  damage_resolved_qty?: number;
  scrapped_qty?: number;
  // Set at acceptAssemblyWorkOrder when the real WIP is consumed. NULL on
  // historical rows (pre-migration) — always read as `consumed_qty ?? 0`.
  consumed_qty?: number | null;
  concession_qty?: number;
  concession_note?: string | null;
  concession_by?: string | null;
  concession_at?: string | null;
  // enriched from items table
  stock_free?: number;
  item_type?: string | null;
  created_at: string;
}

export interface MaterialIssueRequest {
  id: string;
  company_id: string;
  mir_number: string;
  awo_id: string;
  requested_by: string | null;
  requested_by_user_id: string | null;
  issued_by: string | null;
  issued_by_user_id: string | null;
  status: 'pending' | 'partially_issued' | 'issued' | 'cancelled';
  request_date: string;
  issue_date: string | null;
  notes: string | null;
  created_at: string;
  line_items?: MirLineItem[];
  awo?: AssemblyWorkOrder;
}

export interface MirLineItem {
  id: string;
  company_id: string;
  mir_id: string;
  awo_line_item_id: string | null;
  item_id: string | null;
  item_code: string | null;
  item_description: string | null;
  drawing_number: string | null;
  requested_qty: number;
  issued_qty: number;
  shortage_qty: number;
  shortage_notes: string | null;
  unit: string;
  // enriched
  stock_free?: number;
  created_at: string;
}

// ── fetchAssemblyWorkOrders ───────────────────────────────────────────────────

export async function fetchAssemblyWorkOrders(filters: {
  type?: string;
  status?: string;
  search?: string;
  month?: string;
  showDeleted?: boolean;
} = {}): Promise<AssemblyWorkOrder[]> {
  const companyId = await getCompanyId();
  if (!companyId) return [];

  let query = (supabase as any)
    .from("assembly_work_orders")
    .select("*")
    .eq("company_id", companyId)
    .order("created_at", { ascending: false });

  // Default hides soft-deleted WOs; showDeleted flips to ONLY deleted.
  if (filters.showDeleted) {
    query = query.not("deleted_at", "is", null);
  } else {
    query = query.is("deleted_at", null);
  }

  if (filters.type) {
    query = query.eq("awo_type", filters.type);
  }
  if (filters.status) {
    query = query.eq("status", filters.status);
  }
  if (filters.search) {
    query = query.or(
      `awo_number.ilike.%${filters.search}%,item_description.ilike.%${filters.search}%`
    );
  }
  if (filters.month) {
    const start = `${filters.month}-01`;
    const [y, m] = filters.month.split("-").map(Number);
    const end = `${filters.month}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`;
    query = query.gte("awo_date", start).lte("awo_date", end);
  }

  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as AssemblyWorkOrder[];
}

// ── fetchAssemblyWorkOrder ────────────────────────────────────────────────────

export async function fetchAssemblyWorkOrder(id: string): Promise<AssemblyWorkOrder | null> {
  const companyId = await getCompanyId();
  if (!companyId) return null;

  const { data: awoData, error: awoError } = await (supabase as any)
    .from("assembly_work_orders")
    .select("*")
    .eq("id", id)
    .eq("company_id", companyId)
    .single();

  if (awoError) throw awoError;
  if (!awoData) return null;

  const awo = awoData as AssemblyWorkOrder;

  // Fetch line items
  const { data: lineData, error: lineError } = await (supabase as any)
    .from("awo_line_items")
    .select("*")
    .eq("awo_id", id)
    .eq("company_id", companyId)
    .order("created_at", { ascending: true });

  if (lineError) throw lineError;

  const lineItems = (lineData ?? []) as AwoLineItem[];

  // Enrich item identity from items; AVAILABILITY (stock_free) comes from
  // v_stock_free (ledger-truth for counted items, bucket fallback otherwise).
  const itemIds = lineItems
    .map((li) => li.item_id)
    .filter((id): id is string => id !== null);

  const stockMap: Record<string, number> = {};
  const itemsInfoMap: Record<string, { item_code: string | null; description: string | null; unit: string | null; item_type: string | null }> = {};

  if (itemIds.length > 0) {
    const { data: itemsData } = await supabase
      .from("items")
      .select("id, stock_free, item_code, description, unit, item_type, alt_unit, alt_factor, alt_factor_mode")
      .in("id", itemIds);

    if (itemsData) {
      for (const item of itemsData as any[]) {
        stockMap[item.id] = item.stock_free ?? 0;
        itemsInfoMap[item.id] = {
          item_code: item.item_code ?? null,
          description: item.description ?? null,
          unit: item.unit ?? null,
          item_type: item.item_type ?? null,
        };
      }
    }
  }
  const freeMap = await fetchFreeStockMap(itemIds);

  awo.line_items = lineItems.map((li) => ({
    ...li,
    stock_free: li.item_id ? (freeMap.get(li.item_id) ?? stockMap[li.item_id] ?? 0) : 0,
    drawing_number: li.item_id ? (itemsInfoMap[li.item_id]?.item_code ?? li.drawing_number ?? null) : li.drawing_number,
    item_description: li.item_description ?? (li.item_id ? (itemsInfoMap[li.item_id]?.description ?? null) : null),
    unit: li.unit || (li.item_id ? (itemsInfoMap[li.item_id]?.unit ?? 'NOS') : 'NOS'),
    item_type: li.item_id ? (itemsInfoMap[li.item_id]?.item_type ?? null) : null,
  }));

  return awo;
}

// ── createAssemblyWorkOrder ───────────────────────────────────────────────────

export async function createAssemblyWorkOrder(data: {
  awo_type: 'sub_assembly' | 'finished_good' | 'component';
  item_id: string;
  item_code: string;
  item_description: string;
  quantity_to_build: number;
  bom_variant_id?: string;
  planned_date?: string;
  work_order_ref?: string;
  notes?: string;
  serial_number?: string;
  /** User-entered qty lines (BOM lines with qty_group): { child item_id: total qty for the WO }. */
  user_qtys?: Record<string, number>;
}): Promise<string> {
  const companyId = await getCompanyId();
  if (!companyId) throw new Error("Not authenticated");

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  // Atomic header + line-item creation in one guarded RPC (dedup window prevents
  // duplicate WOs on rapid double-submit; returns the existing row if within it).
  // item_code/description and raised_by are resolved server-side from the join.
  const { data: rows, error } = await (supabase as any).rpc("rpc_create_awo", {
    p_company_id: companyId,
    p_awo_type: data.awo_type,
    p_item_id: data.item_id,
    p_quantity_to_build: data.quantity_to_build,
    p_bom_variant_id: data.bom_variant_id ?? null,
    p_planned_date: data.planned_date ?? null,
    p_work_order_ref: data.work_order_ref ?? null,
    p_notes: data.notes ?? null,
    p_serial_number: data.serial_number ?? null,
    p_raised_by_user_id: user.id,
    p_user_qtys: data.user_qtys && Object.keys(data.user_qtys).length > 0 ? data.user_qtys : null,
  });

  if (error) throw new Error(error.message);

  const awoId = (rows as { awo_id: string }[] | null)?.[0]?.awo_id;
  if (!awoId) throw new Error("rpc_create_awo returned no awo_id");

  return awoId;
}

// ── User-entered quantity lines (e.g. vacuum bottles: Import vs CG Power) ─────
// A BOM line with qty_group set has no fixed qty: whoever raises the WO enters the
// total qty for each line in the group (0 allowed, group total > 0). The DB
// (rpc_create_awo / rpc_set_awo_user_qty) enforces this; the screen mirrors it.

export interface BomUserQtyLine {
  qty_group: string;
  item_id: string;
  item_code: string;
  description: string;
  unit: string;
  bom_qty: number;
}

export async function fetchBomUserQtyLines(itemId: string, bomVariantId?: string | null): Promise<BomUserQtyLine[]> {
  const { data, error } = await (supabase as any).rpc("rpc_get_bom_user_qty_lines", {
    p_item_id: itemId,
    p_bom_variant_id: bomVariantId || null,
  });
  if (error) throw new Error(error.message);
  return ((data ?? []) as any[]).map((r) => ({ ...r, bom_qty: Number(r.bom_qty ?? 0) })) as BomUserQtyLine[];
}

/** Change the user-entered qty of one line on a draft / pending-materials WO. Also updates the open material request. */
export async function setAwoUserQty(awoId: string, itemId: string, qty: number): Promise<void> {
  const { error } = await (supabase as any).rpc("rpc_set_awo_user_qty", {
    p_awo_id: awoId,
    p_item_id: itemId,
    p_qty: qty,
  });
  if (error) throw new Error(error.message);
}

// ── updateAssemblyWorkOrder ───────────────────────────────────────────────────

export async function updateAssemblyWorkOrder(
  id: string,
  data: Partial<AssemblyWorkOrder>
): Promise<void> {
  const companyId = await getCompanyId();
  if (!companyId) throw new Error("Not authenticated");

  const { error } = await (supabase as any)
    .from("assembly_work_orders")
    .update({ ...data, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("company_id", companyId);

  if (error) throw error;
}

// ── cancelAssemblyWorkOrder ───────────────────────────────────────────────────

export interface ReturnComponentLine {
  awo_line_item_id: string;
  // CONTRACT: the NEW CUMULATIVE returned total for the line (target), NOT a
  // per-call delta. The server derives delta = target − current returned.
  returned_qty: number;
}

/**
 * Standalone Material Return for an AWO — return unused components from WIP back
 * to free store stock. Same ledger-first, idempotent discipline as
 * confirmMaterialIssue (A1).
 *
 * Per line:
 *  - CAP: available-in-WIP = issued_qty − returned_qty − scrapped_qty (consumed
 *    is 0 until completion; concession units stay in WIP and don't reduce it).
 *    The cumulative target is clamped to [current_returned, issued − scrapped] so
 *    a line can never be over-returned.
 *  - IDEMPOTENT: re-read current returned_qty fresh, delta = max(0, target −
 *    current); a re-submit (same target) yields delta 0 → no-op.
 *  - LEDGER-FIRST: post assembly_return (qty_in = delta, wip → free) with item
 *    identity; only on ledger success move buckets (wip_bucket −delta,
 *    free +delta). A ledger failure aborts that line — no bucket change, returned
 *    left untouched (retryable).
 *  - WIP bucket chosen by awo_type (in_fg_wip vs in_subassembly_wip) — fixes the
 *    legacy hardcoded in_subassembly_wip drift.
 *
 * Returns any per-line warnings (ledger failures, item-less lines) for surfacing.
 */
export async function returnAssemblyComponents(
  awoId: string,
  lines: ReturnComponentLine[]
): Promise<{ returnWarnings: string[] }> {
  const companyId = await getCompanyId();
  if (!companyId) throw new Error("Not authenticated");

  const awo = await fetchAssemblyWorkOrder(awoId);
  if (!awo) throw new Error("Work order not found");

  const awoNumber = awo.awo_number ?? '';
  const returnWarnings: string[] = [];

  await Promise.all(lines.map(async (input) => {
    const snapshot = (awo.line_items ?? []).find((l) => l.id === input.awo_line_item_id);
    if (!snapshot) return;

    // Fresh read of current returned total (for the idempotent delta) + item
    // identity (for warnings). The WIP cap itself is enforced server-side.
    const { data: fresh } = await (supabase as any)
      .from("awo_line_items")
      .select("returned_qty, item_id, item_code, item_description")
      .eq("id", input.awo_line_item_id)
      .eq("company_id", companyId)
      .maybeSingle();
    const currentReturned = Number((fresh as any)?.returned_qty ?? snapshot.returned_qty ?? 0);
    const itemId = (fresh as any)?.item_id ?? snapshot.item_id ?? null;
    const itemCode = (fresh as any)?.item_code ?? snapshot.item_code ?? null;
    const itemDesc = (fresh as any)?.item_description ?? snapshot.item_description ?? null;

    // Delta to move now (target − current). No client cap: rpc_return_or_scrap_wip
    // enforces issued − returned − scrapped − consumed and throws naming the
    // shortfall if exceeded.
    const target = Math.max(Number(input.returned_qty ?? 0), currentReturned);
    const delta = Math.max(0, target - currentReturned);

    if (delta <= 0) return; // no-op: idempotent re-submit, or nothing requested

    if (itemId) {
      // Atomic WIP -> free move + assembly_return ledger, one server-side txn.
      const { error: rpcErr } = await (supabase as any).rpc('rpc_return_or_scrap_wip', {
        p_company_id: companyId,
        p_awo_line_id: input.awo_line_item_id,
        p_qty: delta,
        p_direction: 'return',
        p_notes: `Components returned to store — AWO #${awoNumber}`,
      });
      if (rpcErr) {
        returnWarnings.push(`${itemCode ?? itemDesc ?? input.awo_line_item_id} — ${rpcErr.message}`);
        return; // no bucket/line change — retryable
      }
    } else {
      // No linked item to move stock for — record the returned qty for tracking only.
      returnWarnings.push(`${itemDesc ?? input.awo_line_item_id} — no item linked; recorded return without stock move`);
    }

    await (supabase as any)
      .from("awo_line_items")
      .update({ returned_qty: currentReturned + delta })
      .eq("id", input.awo_line_item_id)
      .eq("company_id", companyId);
  }));

  return { returnWarnings };
}

export interface ScrapComponentLine {
  awo_line_item_id: string;
  // CONTRACT: the NEW CUMULATIVE scrapped total for the line (target), NOT a
  // per-call delta. The server derives delta = target − current scrapped.
  scrapped_qty: number;
}

/**
 * Scrap (write-off) damaged components from an AWO's WIP. Same ledger-first,
 * idempotent discipline as the return path (A2). Scrap leaves WIP entirely.
 *
 * Per line:
 *  - CAP: available-in-WIP = issued_qty − returned_qty − scrapped_qty (concession
 *    units stay in WIP and don't reduce it). Cumulative target clamped to
 *    [current_scrapped, issued − returned]; never over-scrap.
 *  - IDEMPOTENT: re-read current scrapped_qty fresh, delta = max(0, target −
 *    current); a re-submit is a no-op.
 *  - LEDGER-FIRST: post scrap_write_off (qty_out = delta, from_state = wip bucket
 *    by awo_type, to_state = 'scrap', item identity, reason in notes); only on
 *    ledger success reduce the wip bucket by delta. Ledger failure aborts the
 *    line — no bucket change, scrapped_qty untouched (retryable).
 *
 * Returns per-line warnings (ledger failures, item-less lines) for surfacing.
 */
export async function scrapAssemblyComponents(
  awoId: string,
  lines: ScrapComponentLine[],
  reason?: string | null,
  opts?: { autoReissue?: boolean }
): Promise<{ scrapWarnings: string[] }> {
  const companyId = await getCompanyId();
  if (!companyId) throw new Error("Not authenticated");

  const awo = await fetchAssemblyWorkOrder(awoId);
  if (!awo) throw new Error("Work order not found");

  const awoNumber = awo.awo_number ?? '';
  const scrapWarnings: string[] = [];
  // Mid-build scrap (autoReissue) collects the actually-scrapped lines so ONE
  // replacement MIR can be raised after the loop. Cancel-path scrap leaves this
  // empty (no reissue — the AWO is being cancelled).
  const replacements: Array<{
    awo_line_item_id: string;
    item_id: string;
    item_code: string | null;
    item_description: string | null;
    drawing_number: string | null;
    unit: string;
    qty: number;
  }> = [];

  await Promise.all(lines.map(async (input) => {
    const snapshot = (awo.line_items ?? []).find((l) => l.id === input.awo_line_item_id);
    if (!snapshot) return;

    // Fresh read of current scrapped total (for the idempotent delta) + item
    // identity. The WIP cap is enforced server-side.
    const { data: fresh } = await (supabase as any)
      .from("awo_line_items")
      .select("scrapped_qty, item_id, item_code, item_description")
      .eq("id", input.awo_line_item_id)
      .eq("company_id", companyId)
      .maybeSingle();
    const currentScrapped = Number((fresh as any)?.scrapped_qty ?? snapshot.scrapped_qty ?? 0);
    const itemId = (fresh as any)?.item_id ?? snapshot.item_id ?? null;
    const itemCode = (fresh as any)?.item_code ?? snapshot.item_code ?? null;
    const itemDesc = (fresh as any)?.item_description ?? snapshot.item_description ?? null;

    // Delta to write off now (target − current). No client cap:
    // rpc_return_or_scrap_wip enforces the WIP cap and throws the shortfall.
    const target = Math.max(Number(input.scrapped_qty ?? 0), currentScrapped);
    const delta = Math.max(0, target - currentScrapped);

    if (delta <= 0) return; // no-op: idempotent re-submit, or nothing requested

    if (itemId) {
      // Atomic WIP -> scrap write-off + scrap_write_off ledger, one server-side txn.
      const { error: rpcErr } = await (supabase as any).rpc('rpc_return_or_scrap_wip', {
        p_company_id: companyId,
        p_awo_line_id: input.awo_line_item_id,
        p_qty: delta,
        p_direction: 'scrap',
        p_notes: reason ? `Component scrapped — AWO #${awoNumber}: ${reason}` : `Component scrapped — AWO #${awoNumber}`,
      });
      if (rpcErr) {
        scrapWarnings.push(`${itemCode ?? itemDesc ?? input.awo_line_item_id} — ${rpcErr.message}`);
        return; // no bucket/line change — retryable
      }
      // Queue a replacement for this scrapped quantity (mid-build scrap only).
      replacements.push({
        awo_line_item_id: input.awo_line_item_id,
        item_id: itemId,
        item_code: itemCode,
        item_description: itemDesc,
        drawing_number: snapshot.drawing_number ?? null,
        unit: snapshot.unit ?? 'NOS',
        qty: delta,
      });
    } else {
      // No linked item to move stock for — record the scrapped qty for tracking only.
      scrapWarnings.push(`${itemDesc ?? input.awo_line_item_id} — no item linked; recorded scrap without stock move`);
    }

    await (supabase as any)
      .from("awo_line_items")
      .update({ scrapped_qty: currentScrapped + delta })
      .eq("id", input.awo_line_item_id)
      .eq("company_id", companyId);
  }));

  // ── Auto-reissue: one replacement MIR for everything scrapped this call ──
  // Reuses the same material_issue_requests + mir_line_items shapes as
  // createMaterialIssueRequest, but scoped to the scrapped lines (requested_qty =
  // scrapped delta) and WITHOUT flipping the AWO status (it stays in_progress).
  if (opts?.autoReissue && replacements.length > 0) {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      const userName = await getCurrentUserName();
      const mirNumber = 'MIR-' + Date.now().toString().slice(-6);
      const { data: mirData, error: mirErr } = await (supabase as any)
        .from("material_issue_requests")
        .insert({
          company_id: companyId,
          mir_number: mirNumber,
          awo_id: awoId,
          requested_by: userName,
          requested_by_user_id: user?.id ?? null,
          status: 'pending',
          request_date: today,
          notes: `Replacement for scrapped components — AWO #${awoNumber}`,
        })
        .select()
        .single();
      if (mirErr) throw mirErr;
      const mirId = (mirData as MaterialIssueRequest).id;

      const mirLines = replacements.map((r) => ({
        company_id: companyId,
        mir_id: mirId,
        awo_line_item_id: r.awo_line_item_id,
        item_id: r.item_id,
        item_code: r.item_code,
        item_description: r.item_description,
        drawing_number: r.drawing_number,
        requested_qty: r.qty,
        issued_qty: 0,
        shortage_qty: 0,
        unit: r.unit,
      }));
      const { error: mirLineErr } = await (supabase as any).from("mir_line_items").insert(mirLines);
      if (mirLineErr) throw mirLineErr;

      // One notification per replacement MIR (not per line) → store/assembly issue role.
      try {
        const totalQty = replacements.reduce((s, r) => s + r.qty, 0);
        await createNotification({
          company_id: companyId,
          type: 'assembly_replacement_mir',
          title: 'Replacement materials requested',
          message: `${mirNumber}: ${replacements.length} component(s) (${totalQty} unit(s)) scrapped on AWO #${awoNumber} — issue replacements from the Assembly Issue Queue.`,
          category: 'action_required',
          link: '/storekeeper',
          target_role: 'storekeeper',
          reference_type: 'material_issue_request',
          reference_id: mirId,
        });
      } catch (e) { console.error('[production] replacement MIR notification failed (non-fatal):', e); }
    } catch (e) {
      console.error('[production] auto-reissue MIR creation failed (non-fatal):', e);
      scrapWarnings.push('Replacement material request could not be created — raise it manually from the work order.');
    }
  }

  return { scrapWarnings };
}

export async function cancelAssemblyWorkOrder(
  id: string,
  stockAction: 'none' | 'return_all' | 'partial' | 'scrap_all' = 'none',
  partialLines?: Array<{ item_id: string; return_qty: number; scrap_qty: number }>
): Promise<void> {
  const companyId = await getCompanyId();
  if (!companyId) throw new Error("Not authenticated");

  if (stockAction !== 'none') {
    const awo = await fetchAssemblyWorkOrder(id);
    // Status guard: a 'complete' AWO already consumed its WIP at accept, and a
    // 'cancelled' one already ran its reversal. Reversing again would double-credit
    // stock (issued − returned − scrapped − consumed no longer reflects WIP on hand).
    if (awo && (awo.status === 'complete' || awo.status === 'cancelled')) {
      throw new Error(
        `Cannot reverse WIP stock: work order is '${awo.status}'. Its components were already consumed or reversed.`
      );
    }
    const issuedLines = (awo?.line_items ?? []).filter(
      (li) => li.item_id && li.issued_qty > 0
    );

    if (stockAction === 'return_all') {
      // Return everything still in WIP → shared return logic (capped, ledger-first,
      // bucket-by-type). Cumulative target = issued − scrapped per line.
      const returnLines = issuedLines.map((li) => ({
        awo_line_item_id: li.id,
        returned_qty: Math.max(0, li.issued_qty - (li.scrapped_qty ?? 0)),
      }));
      await returnAssemblyComponents(id, returnLines);
    } else if (stockAction === 'scrap_all') {
      // Scrap everything still in WIP → shared scrap logic (capped, ledger-first,
      // bucket-by-type). Cumulative target = issued − returned per line.
      const scrapLines = issuedLines.map((li) => ({
        awo_line_item_id: li.id,
        scrapped_qty: Math.max(0, li.issued_qty - (li.returned_qty ?? 0)),
      }));
      await scrapAssemblyComponents(id, scrapLines, 'AWO cancelled');
    } else if (stockAction === 'partial' && partialLines) {
      // Returns → shared return logic; scrap → shared scrap logic. Cumulative
      // target = this line's current returned/scrapped + the requested qty.
      const returnLines = partialLines
        .filter((pl) => pl.return_qty > 0)
        .map((pl) => {
          const line = (awo?.line_items ?? []).find((l) => l.item_id === pl.item_id);
          if (!line) return null;
          return { awo_line_item_id: line.id, returned_qty: Number(line.returned_qty ?? 0) + pl.return_qty };
        })
        .filter((x): x is ReturnComponentLine => x !== null);
      if (returnLines.length > 0) await returnAssemblyComponents(id, returnLines);

      const scrapLines = partialLines
        .filter((pl) => pl.scrap_qty > 0)
        .map((pl) => {
          const line = (awo?.line_items ?? []).find((l) => l.item_id === pl.item_id);
          if (!line) return null;
          return { awo_line_item_id: line.id, scrapped_qty: Number(line.scrapped_qty ?? 0) + pl.scrap_qty };
        })
        .filter((x): x is ScrapComponentLine => x !== null);
      if (scrapLines.length > 0) await scrapAssemblyComponents(id, scrapLines, 'AWO cancelled');
    }
  }

  // Cascade: cancel any still-open MIRs for this AWO. Left open, a pending /
  // partially_issued MIR could later be confirmed (confirmMaterialIssue) and both
  // move stock into WIP and resurrect the cancelled AWO to in_progress.
  const { error: mirErr } = await (supabase as any)
    .from("material_issue_requests")
    .update({ status: 'cancelled' })
    .eq("awo_id", id)
    .eq("company_id", companyId)
    .in("status", ['pending', 'partially_issued']);
  if (mirErr) throw mirErr;

  const { error } = await (supabase as any)
    .from("assembly_work_orders")
    .update({ status: 'cancelled', updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("company_id", companyId);

  if (error) throw error;
}

// ── deleteAssemblyWorkOrder ───────────────────────────────────────────────────

/**
 * Soft-delete an AWO via the guarded rpc_delete_awo. The RPC owns all stock
 * decisions in one server-side transaction:
 *  - outstanding WIP (in_progress/awaiting_store) is returned or scrapped per
 *    `wipDisposition` ('return' | 'scrap');
 *  - a completed build's produced stock is reversed only when `reverseOutput` is
 *    true AND the RPC confirms the stock hasn't moved on (else it blocks and rolls
 *    back with zero side effects).
 * It stamps deleted_at/deleted_by/delete_disposition/delete_notes.
 *
 * Errors are re-thrown verbatim so the caller can surface exactly what's
 * outstanding or why the delete is blocked.
 */
export async function deleteAssemblyWorkOrder(
  awoId: string,
  opts: { wipDisposition?: 'return' | 'scrap'; reverseOutput?: boolean; notes?: string } = {}
): Promise<{ deleted: boolean; disposition: string | null }> {
  const companyId = await getCompanyId();
  if (!companyId) throw new Error("Not authenticated");
  const { data: { user } } = await supabase.auth.getUser();

  const { data, error } = await (supabase as any).rpc('rpc_delete_awo', {
    p_company_id: companyId,
    p_awo_id: awoId,
    p_wip_disposition: opts.wipDisposition ?? null,
    p_reverse_output: opts.reverseOutput ?? false,
    p_deleted_by: user?.id ?? null,
    p_notes: opts.notes ?? null,
  });
  if (error) throw new Error(error.message);

  const row = Array.isArray(data) ? (data[0] ?? {}) : (data ?? {});
  return { deleted: !!(row as any).deleted, disposition: (row as any).disposition ?? null };
}

// ── createMaterialIssueRequest ────────────────────────────────────────────────

export async function createMaterialIssueRequest(awo_id: string): Promise<string> {
  const companyId = await getCompanyId();
  if (!companyId) throw new Error("Not authenticated");

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const userName = await getCurrentUserName();

  // Fetch AWO and its line items
  const awo = await fetchAssemblyWorkOrder(awo_id);
  if (!awo) throw new Error("Work order not found");

  const mirNumber = 'MIR-' + Date.now().toString().slice(-6);

  // Insert MIR
  const { data: mirData, error: mirError } = await (supabase as any)
    .from("material_issue_requests")
    .insert({
      company_id: companyId,
      mir_number: mirNumber,
      awo_id,
      requested_by: userName,
      requested_by_user_id: user.id,
      status: 'pending',
      request_date: new Date().toISOString().split('T')[0],
    })
    .select()
    .single();

  if (mirError) throw mirError;
  const mirId = (mirData as MaterialIssueRequest).id;

  // Insert MIR line items from AWO line items
  if (awo.line_items && awo.line_items.length > 0) {
    const mirLines = awo.line_items.map((li) => ({
      company_id: companyId,
      mir_id: mirId,
      awo_line_item_id: li.id,
      item_id: li.item_id,
      item_code: li.item_code,
      item_description: li.item_description,
      drawing_number: li.drawing_number,
      requested_qty: li.required_qty,
      issued_qty: 0,
      shortage_qty: 0,
      unit: li.unit,
    }));

    const { error: mirLineError } = await (supabase as any)
      .from("mir_line_items")
      .insert(mirLines);

    if (mirLineError) throw mirLineError;
  }

  // Update AWO status to pending_materials
  const { error: updateError } = await (supabase as any)
    .from("assembly_work_orders")
    .update({ status: 'pending_materials', updated_at: new Date().toISOString() })
    .eq("id", awo_id)
    .eq("company_id", companyId);

  if (updateError) throw updateError;

  return mirId;
}

// ── fetchMaterialIssueRequests ────────────────────────────────────────────────

export async function fetchMaterialIssueRequests(filters: {
  status?: string;
  awo_id?: string;
  month?: string;
  // Issue Queue: drop MIRs whose parent AWO is dead (soft-deleted or cancelled).
  // Off by default so other callers (e.g. the AWO detail page) still see the full
  // history, including MIRs of a cancelled/deleted work order.
  excludeDeadAwo?: boolean;
} = {}): Promise<MaterialIssueRequest[]> {
  const companyId = await getCompanyIdShared();
  if (!companyId) return [];

  // Embed the parent AWO. When excludeDeadAwo, use !inner + server-side filters so
  // dead work orders are dropped BEFORE PostgREST's 1000-row cap — JS post-filtering
  // would silently undercount by discarding rows after the cap. Without the flag the
  // embed is a left join, preserving prior behaviour (MIRs kept even if AWO absent).
  const awoEmbed = filters.excludeDeadAwo
    ? "assembly_work_orders!inner(id, awo_number, item_description, quantity_to_build, deleted_at, status)"
    : "assembly_work_orders(id, awo_number, item_description, quantity_to_build, deleted_at, status)";

  let query = (supabase as any)
    .from("material_issue_requests")
    .select(`*, ${awoEmbed}`)
    .eq("company_id", companyId)
    .order("created_at", { ascending: false });

  if (filters.excludeDeadAwo) {
    query = query
      .is("assembly_work_orders.deleted_at", null)
      .neq("assembly_work_orders.status", "cancelled");
  }
  if (filters.status) {
    query = query.eq("status", filters.status);
  }
  if (filters.awo_id) {
    query = query.eq("awo_id", filters.awo_id);
  }
  if (filters.month) {
    const start = `${filters.month}-01`;
    const [y, m] = filters.month.split("-").map(Number);
    const end = `${filters.month}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`;
    query = query.gte("request_date", start).lte("request_date", end);
  }

  const { data, error } = await query;
  if (error) throw error;

  const rows = (data ?? []) as Array<MaterialIssueRequest & { assembly_work_orders?: AssemblyWorkOrder }>;

  // Lift the embedded AWO onto `awo`; drop the raw join key so the shape is unchanged.
  return rows.map(({ assembly_work_orders, ...mir }) => ({
    ...(mir as MaterialIssueRequest),
    awo: assembly_work_orders ?? undefined,
  }));
}

// ── fetchMaterialIssueRequest ─────────────────────────────────────────────────

export async function fetchMaterialIssueRequest(id: string): Promise<MaterialIssueRequest | null> {
  const companyId = await getCompanyIdShared();
  if (!companyId) return null;

  const { data: mirData, error: mirError } = await (supabase as any)
    .from("material_issue_requests")
    .select("*")
    .eq("id", id)
    .eq("company_id", companyId)
    .single();

  if (mirError) throw mirError;
  if (!mirData) return null;

  const mir = mirData as MaterialIssueRequest;

  // Fetch line items
  const { data: lineData, error: lineError } = await (supabase as any)
    .from("mir_line_items")
    .select("*")
    .eq("mir_id", id)
    .eq("company_id", companyId)
    .order("created_at", { ascending: true });

  if (lineError) throw lineError;

  const lineItems = (lineData ?? []) as MirLineItem[];

  // Enrich AVAILABILITY (stock_free) from v_stock_free (ledger-truth for counted
  // items, bucket fallback otherwise).
  const itemIds = lineItems
    .map((li) => li.item_id)
    .filter((iid): iid is string => iid !== null);

  const stockMap: Record<string, number> = {};
  if (itemIds.length > 0) {
    const { data: itemsData } = await supabase
      .from("items")
      .select("id, stock_free")
      .in("id", itemIds);

    if (itemsData) {
      for (const item of itemsData) {
        stockMap[(item as any).id] = (item as any).stock_free ?? 0;
      }
    }
  }
  const freeMap = await fetchFreeStockMap(itemIds);

  mir.line_items = lineItems.map((li) => ({
    ...li,
    stock_free: li.item_id ? (freeMap.get(li.item_id) ?? stockMap[li.item_id] ?? 0) : 0,
  }));

  // Fetch AWO
  const { data: awoData } = await (supabase as any)
    .from("assembly_work_orders")
    .select("*")
    .eq("id", mir.awo_id)
    .eq("company_id", companyId)
    .single();

  if (awoData) {
    mir.awo = awoData as AssemblyWorkOrder;
  }

  return mir;
}

// ── confirmMaterialIssue ──────────────────────────────────────────────────────

/**
 * Confirm a material issue against a MIR — one atomic server-side call.
 *
 * `lineIssues[].issued_qty` is the NEW CUMULATIVE issued total per line (the
 * target), NOT a delta. rpc_confirm_mir derives delta = target − current inside
 * the transaction (so an idempotent re-submit resolves to delta 0), moves stock
 * free → WIP + writes the assembly_issue ledger for every line via the hardened
 * rpc_confirm_material_issue, updates the mir/awo line accruals, and writes the
 * MIR status + flips the AWO to in_progress — all in one transaction.
 *
 * ALL-OR-NOTHING: if any line's delta exceeds free stock the RPC raises and the
 * whole confirm rolls back (deliberate partial issues — issuing less than
 * requested — are recorded as shortage_qty and never raise). The RPC also
 * enforces the AWO status guard and records the issuer (name resolved from
 * profiles) on the MIR. The old per-line loop wrote issued_by / a shortage note
 * onto the AWO row too; nothing reads those, so the RPC's narrower AWO update
 * (status only) is intentional.
 */
export async function confirmMaterialIssue(
  mir_id: string,
  lineIssues: Array<{ mir_line_item_id: string; issued_qty: number; shortage_notes?: string }>,
  _issued_by?: string, // deprecated: the RPC records the issuer from p_issued_by (auth user id)
): Promise<{ status: 'issued' | 'partially_issued' }> {
  const companyId = await getCompanyIdShared();
  if (!companyId) throw new Error("Not authenticated");

  // Local session read (no network round trip). user.id here only stamps
  // p_issued_by (audit); the RPC + RLS enforce auth server-side against the JWT,
  // so getSession() is sufficient and getUser()'s network validation is redundant.
  const { data: { session } } = await supabase.auth.getSession();
  const user = session?.user;
  if (!user) throw new Error("Not authenticated");

  if (!lineIssues.length) return { status: 'issued' };

  const { data, error } = await (supabase as any).rpc('rpc_confirm_mir', {
    p_company_id: companyId,
    p_mir_id: mir_id,
    p_lines: lineIssues.map((li) => ({
      mir_line_id: li.mir_line_item_id,
      target_issued: li.issued_qty,          // cumulative target (idempotent)
      shortage_notes: li.shortage_notes ?? null,
    })),
    p_issued_by: user.id,
  });
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as Array<{ mir_status: string }>;
  return { status: (rows[0]?.mir_status as 'issued' | 'partially_issued') ?? 'issued' };
}

// ── completeAssemblyWorkOrder ─────────────────────────────────────────────────

/**
 * Mark the build done (production side). NO stock posting happens here anymore —
 * stock is posted when the storekeeper accepts the output (acceptAssemblyWorkOrder),
 * mirroring the GRN store-confirm gate.
 *
 * Keeps the fulfilment guard (reject if a line is short and not covered by
 * use_as_is / scrap). Idempotent: only acts on an in_progress build; on success
 * moves the AWO to 'awaiting_store'.
 */
export async function completeAssemblyWorkOrder(id: string): Promise<void> {
  const companyId = await getCompanyId();
  if (!companyId) throw new Error("Not authenticated");

  const awo = await fetchAssemblyWorkOrder(id);
  if (!awo) throw new Error("Work order not found");

  // Idempotent: only a build in progress can be marked done.
  if (awo.status !== 'in_progress') return;

  // Fulfilment guard — block while any line's available-in-WIP is below required.
  // available-in-WIP = issued − returned − scrapped (concession/use-as-is units
  // stay in WIP and count; only scrapped/returned reduce it). Scrapped material
  // must be re-issued (auto-reissue MIR) before the build can complete.
  const unfulfilledLines = (awo.line_items ?? []).filter((li) => {
    const availableInWip = (li.issued_qty ?? 0) - (li.returned_qty ?? 0) - (li.scrapped_qty ?? 0) - (li.consumed_qty ?? 0);
    return availableInWip < li.required_qty;
  });
  if (unfulfilledLines.length > 0) {
    throw new Error(
      `Cannot complete: ${unfulfilledLines.length} component(s) are short in WIP. ` +
      `Issue the replacement stock (incl. any scrapped components) before marking the build complete.`
    );
  }

  // Build is done — hand off to store. No stock movement here.
  await (supabase as any)
    .from("assembly_work_orders")
    .update({ status: 'awaiting_store', updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("company_id", companyId);
}

/**
 * Store acceptance of a finished build — the gate that actually posts stock.
 * Mirrors GRN store-confirm: consume the real WIP, post the built item to stock,
 * record the rack/location, mark complete.
 *
 * Idempotent: proceeds only when status = 'awaiting_store'; an already-'complete'
 * AWO is a no-op (the status flip is the commit point — re-calls can't double-post).
 *
 * Per line CONSUME = issued_qty − returned_qty − scrapped_qty (the real WIP on
 * hand; concession units are consumed, returned/scrapped already left WIP). This
 * fixes the old full-issued_qty over-consume. Ledger-first throughout; failures
 * are collected as warnings for manual recovery.
 */
export async function acceptAssemblyWorkOrder(
  awoId: string,
  storeLocation: string | null,
  acceptedBy: string,
  actualQuantityProduced?: number | null,
): Promise<{ warnings: string[] }> {
  const companyId = await getCompanyId();
  if (!companyId) throw new Error("Not authenticated");

  const awo = await fetchAssemblyWorkOrder(awoId);
  if (!awo) throw new Error("Work order not found");

  // Idempotency guard: only an awaiting_store build can be accepted.
  if (awo.status === 'complete') return { warnings: [] };
  if (awo.status !== 'awaiting_store') {
    throw new Error(`Cannot accept: work order is '${awo.status}', expected 'awaiting_store'.`);
  }

  const warnings: string[] = [];

  // p_accepted_by is a uuid — resolve the current auth user's id. (The `acceptedBy`
  // display-name arg is no longer written here; the RPC owns accepted_by.)
  const { data: { user } } = await supabase.auth.getUser();

  // Single guarded RPC: consumes the real WIP per line (issued − returned −
  // scrapped), writes awo_line_items.consumed_qty, posts the assembly_consumption
  // and assembly_output ledger rows, credits the output bucket by awo_type, and
  // flips the AWO to 'complete' with accepted_at/accepted_by — one server-side
  // transaction. Throws (naming the failure) on any shortfall; re-throw so the
  // caller's toast shows it and nothing partial is committed here.
  // p_actual_quantity_produced is optional — the RPC falls back to
  // quantity_to_build when omitted (fully backward compatible).
  const { error: rpcErr } = await (supabase as any).rpc('rpc_accept_awo_and_produce', {
    p_company_id: companyId,
    p_awo_id: awoId,
    p_accepted_by: user?.id ?? null,
    p_actual_quantity_produced: actualQuantityProduced ?? null,
  });
  if (rpcErr) throw new Error(rpcErr.message);

  // Finished-good serials: rpc_accept_awo_and_produce moves this work order's
  // per-unit serials (serial_numbers.awo_id) to in_stock in the same transaction
  // and rejects a count that doesn't match the quantity accepted. Nothing to do here.

  // Persist the fields the RPC does NOT own: the storekeeper's rack/location (no
  // RPC param) and completed_at (read by month stats). Deliberately NOT re-writing
  // status / accepted_at / accepted_by — the RPC owns those (no duplicate write).
  await (supabase as any)
    .from("assembly_work_orders")
    .update({
      store_location: storeLocation ?? null,
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", awoId)
    .eq("company_id", companyId);

  return { warnings };
}

// ── reportComponentIssue ─────────────────────────────────────────────────────

/**
 * Explains a SHORT line — a line where issued_qty < required_qty because a
 * partial MIR fell short — by writing off the un-covered gap ('scrap') or
 * recording a concession to proceed without it ('use_as_is').
 *
 * NOT the WIP-damage path (see rpc_report_damage / rpc_disposition_damage
 * below, for units that WERE issued and were later found damaged). This is
 * a distinct, narrower use case kept only for the "Report Issue" action on
 * short lines; the "Report Damage" action on fully-issued lines uses the
 * new RPCs instead.
 *
 * CONTRACT: `target_qty` is the NEW CUMULATIVE total for the chosen disposition
 * (total scrapped, or total concession) for this line — NOT a per-call delta.
 *
 * SCRAP routes through scrapAssemblyComponents (capped, idempotent, ledger-first,
 * bucket-by-type). USE-AS-IS just records the cumulative concession + reason.
 */
export async function reportComponentIssue(
  awo_line_item_id: string,
  target_qty: number,
  disposition: 'scrap' | 'use_as_is',
  reason: string,
  reported_by_user_id: string
): Promise<void> {
  const companyId = await getCompanyId();
  if (!companyId) throw new Error("Not authenticated");

  const { data: awoLine, error: lineError } = await (supabase as any)
    .from("awo_line_items")
    .select("awo_id, issued_qty, returned_qty, scrapped_qty, consumed_qty, concession_qty")
    .eq("id", awo_line_item_id)
    .eq("company_id", companyId)
    .single();
  if (lineError || !awoLine) throw new Error("AWO line item not found");

  if (disposition === 'scrap') {
    // Capped, idempotent, ledger-first scrap (updates scrapped_qty + wip bucket).
    // autoReissue → raise a replacement MIR for the scrapped qty so the store
    // re-issues it and the build can reach required again.
    await scrapAssemblyComponents(
      (awoLine as any).awo_id,
      [{ awo_line_item_id, scrapped_qty: Math.max(0, target_qty) }],
      reason,
      { autoReissue: true },
    );
    // Mirror disposition + reason, and keep the legacy damage_qty input in sync
    // with the now-authoritative cumulative scrapped_qty for the completion guard.
    const { data: after } = await (supabase as any)
      .from("awo_line_items")
      .select("scrapped_qty")
      .eq("id", awo_line_item_id)
      .eq("company_id", companyId)
      .maybeSingle();
    const newScrapped = Number((after as any)?.scrapped_qty ?? 0);
    const { error: updErr } = await (supabase as any)
      .from("awo_line_items")
      .update({ disposition: 'scrap', damage_reason: reason, damage_qty: newScrapped })
      .eq("id", awo_line_item_id)
      .eq("company_id", companyId);
    if (updErr) throw updErr;
  } else {
    // USE-AS-IS (concession): no ledger, no bucket move. Units stay in WIP and are
    // consumed at completion. Cap the cumulative concession to WIP on hand.
    const issued = Number((awoLine as any).issued_qty ?? 0);
    const returned = Number((awoLine as any).returned_qty ?? 0);
    const scrapped = Number((awoLine as any).scrapped_qty ?? 0);
    const consumed = Number((awoLine as any).consumed_qty ?? 0);
    const currentConcession = Number((awoLine as any).concession_qty ?? 0);
    const availableInWip = Math.max(0, issued - returned - scrapped - consumed);
    const target = Math.min(Math.max(Number(target_qty), currentConcession), currentConcession + availableInWip);
    const { error: updErr } = await (supabase as any)
      .from("awo_line_items")
      .update({
        disposition: 'use_as_is',
        concession_qty: target,
        concession_note: reason,
        concession_by: reported_by_user_id,
        concession_at: new Date().toISOString(),
        damage_reason: reason,
        damage_qty: target, // keep legacy completion-guard input in sync
      })
      .eq("id", awo_line_item_id)
      .eq("company_id", companyId);
    if (updErr) throw updErr;
  }
}

// ── Damage disposition (A2) ───────────────────────────────────────────────────
// Two-phase, RPC-owned. Phase 1 (report) only flags damage found on units that
// WERE issued — no stock movement. Phase 2 (disposition) acts on the pending
// amount in parts: scrap / return_to_vendor (both write off stock, feed
// scrap_register with scrap_category='damage') or use_as_is (concession —
// no stock movement, requires a qc_team/admin approver, enforced server-side
// in rpc_disposition_damage). Never reimplement either leg client-side.

/**
 * Flags qty units of an AWO line's issued material as damaged. No stock
 * movement — this only records the damage, pending a later disposition call.
 */
export async function reportDamage(
  awoLineId: string,
  qty: number,
  reason: string,
): Promise<void> {
  const companyId = await getCompanyId();
  if (!companyId) throw new Error("Not authenticated");
  const { error } = await (supabase as any).rpc('rpc_report_damage', {
    p_company_id: companyId,
    p_awo_line_id: awoLineId,
    p_qty: qty,
    p_damage_reason: reason,
  });
  if (error) throw error;
}

/**
 * Dispositions qty units of an AWO line's pending (undispositioned) damage.
 * Per-quantity — a line's damage can be dispositioned across several calls,
 * same as rejected-material disposition in the job-card flow.
 *
 * 'use_as_is' requires concessionBy (a profiles.id with role qc_team/admin);
 * the RPC itself re-validates the role server-side.
 */
export async function dispositionDamage(params: {
  awoLineId: string;
  qty: number;
  disposition: 'scrap' | 'return_to_vendor' | 'use_as_is';
  notes: string;
  concessionBy?: string | null;
}): Promise<void> {
  const companyId = await getCompanyId();
  if (!companyId) throw new Error("Not authenticated");
  const { error } = await (supabase as any).rpc('rpc_disposition_damage', {
    p_company_id: companyId,
    p_awo_line_id: params.awoLineId,
    p_qty: params.qty,
    p_disposition: params.disposition,
    p_notes: params.notes,
    p_concession_by: params.concessionBy ?? null,
  });
  if (error) throw error;
}

/**
 * Lists profiles eligible to approve a 'use_as_is' concession (qc_team or
 * admin, active users only). The picker only offers valid approvers — the
 * RPC's own role check is defense-in-depth, not the primary UX gate.
 */
export async function fetchConcessionApprovers(): Promise<Array<{ id: string; name: string }>> {
  const companyId = await getCompanyId();
  if (!companyId) return [];
  const { data, error } = await (supabase as any)
    .from("profiles")
    .select("id, display_name, full_name, email, role, is_active")
    .eq("company_id", companyId)
    .in("role", ["qc_team", "admin"])
    .eq("is_active", true)
    .order("display_name", { ascending: true });
  if (error) throw error;
  return ((data ?? []) as any[]).map((p) => ({
    id: p.id,
    name: p.display_name || p.full_name || p.email || "Unknown",
  }));
}

// ── fetchAwoStats ─────────────────────────────────────────────────────────────

export async function fetchAwoStats(type: 'sub_assembly' | 'finished_good' | 'component'): Promise<{
  draft: number;
  pending_materials: number;
  in_progress: number;
  complete_this_month: number;
}> {
  const companyId = await getCompanyId();
  if (!companyId) return { draft: 0, pending_materials: 0, in_progress: 0, complete_this_month: 0 };

  const { data, error } = await (supabase as any)
    .from("assembly_work_orders")
    .select("status, completed_at")
    .eq("company_id", companyId)
    .eq("awo_type", type)
    .is("deleted_at", null);

  if (error) throw error;

  const rows = (data ?? []) as Array<{ status: string; completed_at: string | null }>;

  const now = new Date();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();

  return {
    draft: rows.filter((r) => r.status === 'draft').length,
    pending_materials: rows.filter((r) => r.status === 'pending_materials').length,
    in_progress: rows.filter((r) => r.status === 'in_progress').length,
    complete_this_month: rows.filter(
      (r) => r.status === 'complete' && r.completed_at != null && r.completed_at >= startOfMonth
    ).length,
  };
}

// ── Draw from GRN (off-book conversion path) ─────────────────────────────────
// For raw material that was received on a GRN but never physically entered the
// store (the GRN line's "Final GRN" checkbox was left unticked, so it went
// straight to in-house processing/job-work). Lets a raw-material AWO line draw
// directly against such a GRN line instead of going through the normal
// MIR/store-issue path. rpc_allocate_grn_to_conversion is the only write path
// and re-validates everything server-side (is_final_grn, dc_line_item_id,
// available qty) — the view below is for display/selection only.

export interface GrnLineAvailableForConversion {
  grn_line_item_id: string;
  company_id: string;
  grn_id: string;
  grn_number: string;
  po_id: string | null;
  po_number: string | null;
  item_id: string;
  description: string | null;
  drawing_number: string | null;
  unit: string | null;
  accepted_quantity: number;
  store_confirmed_qty: number;
  damaged_qty: number;
  qty_already_converted: number;
  available_qty: number;
}

export async function fetchGrnLinesAvailableForConversion(itemId: string): Promise<GrnLineAvailableForConversion[]> {
  const companyId = await getCompanyId();
  if (!companyId || !itemId) return [];

  const { data, error } = await (supabase as any)
    .from("v_grn_lines_available_for_conversion")
    .select("*")
    .eq("company_id", companyId)
    .eq("item_id", itemId)
    .gt("available_qty", 0)
    .order("grn_number", { ascending: true });
  if (error) throw error;

  return (data ?? []) as GrnLineAvailableForConversion[];
}

export async function allocateGrnToConversion(params: {
  grnLineItemId: string;
  awoLineItemId: string;
  qty: number;
  notes?: string;
}): Promise<{ allocationId: string; newAvailableQty: number }> {
  const companyId = await getCompanyId();
  if (!companyId) throw new Error("Not authenticated");
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const { data, error } = await (supabase as any).rpc("rpc_allocate_grn_to_conversion", {
    p_company_id: companyId,
    p_grn_line_item_id: params.grnLineItemId,
    p_awo_line_item_id: params.awoLineItemId,
    p_qty: params.qty,
    p_allocated_by: user.id,
    p_notes: params.notes ?? null,
  });
  // rpc_allocate_grn_to_conversion raises descriptive exceptions (e.g. "Cannot
  // allocate...") — surface verbatim, don't reword.
  if (error) throw new Error(error.message);

  const row = (Array.isArray(data) ? data[0] : data) as { allocation_id: string; new_available_qty: number } | null;
  return {
    allocationId: row?.allocation_id ?? '',
    newAvailableQty: Number(row?.new_available_qty ?? 0),
  };
}

export interface GrnAllocationSource {
  grn_number: string;
  qty_allocated: number;
}

// Bulk fetch for the "Issued via: GRN-xxxx (qty), GRN-yyyy (qty)" traceability
// indicator — one query for every line on the AWO, keyed by awo_line_item_id.
// Only active (non-reversed) allocations count.
export async function fetchGrnAllocationsForAwoLines(
  awoLineItemIds: string[]
): Promise<Record<string, GrnAllocationSource[]>> {
  const companyId = await getCompanyId();
  if (!companyId || awoLineItemIds.length === 0) return {};

  const { data, error } = await (supabase as any)
    .from("rm_conversion_grn_allocations")
    .select("awo_line_item_id, qty_allocated, grn_line_items(grn_id, grns(grn_number))")
    .eq("company_id", companyId)
    .in("awo_line_item_id", awoLineItemIds)
    .is("reversed_at", null);
  if (error) throw error;

  const map: Record<string, GrnAllocationSource[]> = {};
  for (const row of (data ?? []) as any[]) {
    const lineId = row.awo_line_item_id as string;
    const grnNumber = row.grn_line_items?.grns?.grn_number ?? '—';
    if (!map[lineId]) map[lineId] = [];
    map[lineId].push({ grn_number: grnNumber, qty_allocated: Number(row.qty_allocated ?? 0) });
  }
  return map;
}
