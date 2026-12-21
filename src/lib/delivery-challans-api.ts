import { supabase } from "@/integrations/supabase/client";
import { getCompanyId, sanitizeSearchTerm } from "@/lib/auth-helpers";
import { addStockLedgerEntry } from "@/lib/assembly-orders-api";
import { getNextDocNumber } from "@/lib/doc-number-utils";
import { logAudit } from "@/lib/audit-api";
import { STOCK_STATE } from "@/lib/stock-states";

/**
 * Resolve the items-master row for a document line, LOUDLY.
 *
 * items.item_code / drawing_revision are NOT unique in this DB (duplicate
 * imports + deliberate category-label/shared-drawing rows), so a text lookup can
 * match 0, 1, or many rows. Rules:
 *   - Prefer the id the line already carries; only fall back to a text lookup
 *     when there is no id upstream.
 *   - In the fallback, fetch up to 2 and treat "2 rows" as an explicit ambiguity
 *     error. Never `.maybeSingle()` (it collapses the multi-row case to a
 *     swallowed error → null) and never silently skip.
 *   - Any error / not-found / ambiguity throws, naming the code — so no stock
 *     movement is ever silently dropped.
 */
export async function resolveLineItemLoud(
  companyId: string,
  ref: { itemId?: string | null; itemCode?: string | null },
  columns: string = "id, item_code, description, current_stock"
): Promise<any> {
  if (ref.itemId) {
    const { data, error } = await supabase
      .from("items").select(columns).eq("id", ref.itemId).limit(2);
    if (error) throw error;
    const rows = (data ?? []) as any[];
    if (rows.length === 0) {
      throw new Error(`Item id ${ref.itemId} not found — cannot post stock movement.`);
    }
    return rows[0];
  }
  const code = ref.itemCode?.trim();
  if (!code) {
    throw new Error("Line has neither an item id nor an item code — cannot post stock movement.");
  }
  const { data, error } = await supabase
    .from("items").select(columns).eq("company_id", companyId).eq("item_code", code).limit(2);
  if (error) throw error;
  const rows = (data ?? []) as any[];
  if (rows.length === 0) {
    throw new Error(`No item found for code "${code}" — cannot post stock movement.`);
  }
  if (rows.length > 1) {
    throw new Error(`Ambiguous item code "${code}" matches multiple items — resolve the duplicate before proceeding. Stock movement aborted.`);
  }
  return rows[0];
}

export interface DCLineItem {
  id?: string;
  serial_number: number;
  item_id?: string | null;
  item_code?: string;
  description: string;
  drawing_number?: string;
  hsn_sac_code?: string;
  unit?: string;
  quantity: number;
  quantity_2?: number | null;
  unit_2?: string | null;
  rate_basis?: 'primary' | 'alternate' | null;
  returned_qty_2?: number | null;
  rate: number;
  amount: number;
  remarks?: string;
  nature_of_process?: string;
  // Jig(s) issued to the vendor for this line (comma-joined jig numbers, jsonb).
  jigs_sent?: string | string[] | null;
  // Quantity in multiple units
  qty_nos?: number;
  qty_kg?: number;
  qty_kgs?: number;
  qty_sft?: number;
  material_type?: string;
  returned_qty_nos?: number;
  returned_qty_kg?: number;
  returned_qty_sft?: number;
  // Per-line Job Work fields
  job_work_id?: string | null;
  job_work_number?: string | null;
  job_work_step_id?: string | null;
  qty_received?: number | null;
  qty_accepted?: number | null;
  qty_rejected?: number | null;
  return_status?: string | null;
  rejection_reason?: string | null;
  stage_number?: number | null;
  stage_name?: string | null;
  is_rework?: boolean;
  rework_cycle?: number;
  parent_dc_line_id?: string | null;
  // Set by rpc_create_nc_rework_dc — must survive the delete+reinsert on draft edit.
  rework_source_grn_line_id?: string | null;
  rejection_action?: string | null;
  // New stage-ledger model (DC_STAGE_FLOW_REDESIGN.md) — separate from the
  // legacy job_work_id / job_work_step_id pair above. Set only for lines
  // linked to a non-legacy job card; rpc_issue_dc reads these two columns.
  job_card_id?: string | null;
  step_number?: number | null;
  // Transient, UI-only — never persisted to dc_line_items. Read by
  // updateDeliveryChallan to pass through to rpc_update_dc_line_qty when
  // this line's quantity changes on an already-issued DC.
  job_card_qty_change_reason?: string | null;
  processing_log_id?: string | null;
}

export interface DeliveryChallan {
  id: string;
  dc_number: string;
  dc_date: string;
  dc_type: string;
  party_id: string | null;
  party_name: string | null;
  party_address: string | null;
  party_gstin: string | null;
  party_state_code: string | null;
  party_phone: string | null;
  party_contact_person?: string | null;
  party_email?: string | null;
  reference_number: string | null;
  approximate_value: number;
  special_instructions: string | null;
  internal_remarks: string | null;
  return_due_date: string | null;
  nature_of_job_work: string | null;
  total_items: number;
  total_qty: number;
  status: string;
  issued_at: string | null;
  cancelled_at: string | null;
  cancellation_reason: string | null;
  closed_at?: string | null;
  closure_reason?: string | null;
  created_at: string;
  updated_at: string;
  vehicle_number?: string | null;
  driver_name?: string | null;
  approx_value?: number | null;
  sub_total?: number;
  cgst_amount?: number;
  sgst_amount?: number;
  igst_amount?: number;
  total_gst?: number;
  grand_total?: number;
  gst_rate?: number;
  po_reference?: string | null;
  po_date?: string | null;
  challan_category?: string;
  prepared_by?: string | null;
  checked_by?: string | null;
  // Approval workflow
  approval_requested_at?: string | null;
  approval_requested_by?: string | null;
  approved_at?: string | null;
  approved_by?: string | null;
  rejection_reason?: string | null;
  rejection_noted?: boolean;
  line_items?: DCLineItem[];
}

export interface DCLineItemWithDC {
  id: string;
  dc_id: string;
  dc_number: string;
  dc_date: string;
  party_name: string | null;
  serial_number: number;
  description: string;
  drawing_number: string | null;
  item_code: string | null;
  quantity: number;
  unit: string | null;
  nature_of_process: string | null;
  job_work_step_id: string | null;
  qty_received: number | null;
  qty_accepted: number | null;
  qty_rejected: number | null;
  return_status: string | null;
}

export interface ComponentProcessingLog {
  id: string;
  company_id: string;
  item_id: string | null;
  drawing_number: string | null;
  batch_ref: string | null;
  total_qty: number;
  accepted_qty: number;
  rejected_qty: number;
  scrapped_qty: number;
  current_stage: number;
  total_stages: number;
  current_status: string;
  last_dc_id: string | null;
  last_return_date: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface EnhancedReturnData {
  qty_returning: number;
  qty_accepted: number;
  qty_rejected: number;
  rejection_reason: string | null;
  accepted_action: string; // 'next_stage'|'hold'|'finished_goods'|'split'
  rejected_action: string | null; // 'rework_same_vendor'|'rework_different_vendor'|'next_stage'|'scrap'|'hold'
  rejected_vendor_id?: string | null;
  rejected_vendor_name?: string | null;
  split_next_stage_qty?: number;
  split_finished_qty?: number;
  split_hold_qty?: number;
  dc_id: string;
  dc_number: string;
  item_id: string | null;
  drawing_number: string | null;
  current_stage_number: number | null;
  current_rework_cycle: number;
  bom_stages: import('@/lib/bom-api').BomProcessingStage[];
}

export interface EnhancedReturnResult {
  /** Non-fatal problems (e.g. scrap register not written) — surface to the user. */
  warnings?: string[];
  nextDCPrefill: null | {
    dc_type: string;
    party_id: string | null;
    party_name: string | null;
    return_before_date: string;
    line_items: Array<{
      item_code: string;
      description: string;
      drawing_number: string;
      quantity: number;
      nature_of_process: string;
      stage_number: number;
      stage_name: string;
      is_rework: boolean;
      rework_cycle: number;
      parent_dc_line_id: string;
    }>;
  };
  reworkDCPrefill: null | {
    dc_type: string;
    party_id: string | null;
    party_name: string | null;
    return_before_date: string;
    line_items: Array<{
      item_code: string;
      description: string;
      drawing_number: string;
      quantity: number;
      nature_of_process: string;
      stage_number: number;
      stage_name: string;
      is_rework: boolean;
      rework_cycle: number;
      parent_dc_line_id: string;
    }>;
  };
}

export interface DCFilters {
  search?: string;
  status?: string;
  drawingNumber?: string;
  page?: number;
  pageSize?: number;
}

export async function fetchDeliveryChallans(filters: DCFilters = {}) {
  const companyId = await getCompanyId();
  if (!companyId) return { data: [], count: 0 };
  const { search, status = "all", drawingNumber, page = 1, pageSize = 20 } = filters;
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let drawingDcIds: string[] | null = null;
  if (drawingNumber?.trim()) {
    const term = sanitizeSearchTerm(drawingNumber);
    if (term) {
      const { data: lineMatches } = await supabase
        .from("dc_line_items")
        .select("dc_id")
        .eq("company_id", companyId)
        .ilike("drawing_number", `%${term}%`);
      drawingDcIds = [...new Set(((lineMatches ?? []) as any[]).map((r) => r.dc_id).filter(Boolean))] as string[];
      if (drawingDcIds.length === 0) return { data: [], count: 0 };
    }
  }

  let query = supabase.from("delivery_challans").select("*", { count: "exact" }).order("created_at", { ascending: false });
  query = query.neq("status", "deleted");
  if (status && status !== "all" && status !== "overdue") query = query.eq("status", status);
  if (search?.trim()) {
    const sanitized = sanitizeSearchTerm(search);
    if (sanitized) {
      const term = `%${sanitized}%`;
      query = query.or(`dc_number.ilike.${term},party_name.ilike.${term}`);
    }
  }
  if (drawingDcIds) query = query.in("id", drawingDcIds);
  query = query.range(from, to);
  const { data, error, count } = await query;
  if (error) throw error;
  let dcs = (data ?? []) as unknown as DeliveryChallan[];
  if (status === "overdue") {
    const today = new Date().toISOString().split("T")[0];
    dcs = dcs.filter((dc) => dc.return_due_date && dc.return_due_date < today && !["fully_returned", "closed_unprocessed", "cancelled"].includes(dc.status));
  }
  return { data: dcs, count: count ?? 0 };
}

// GRN receipt status per DC line, read from v_dc_line_balance (the single
// source of truth shared with the DC Balance screen). Not re-derived here.
export interface DcLineGrnStatus {
  grn_numbers: string | null;
  plan_qty: number;
  received_qty: number;
  accepted_qty: number;
  rejected_qty: number;
  balance_qty: number;
  line_status: "pending" | "partially_received" | "fully_received" | "closed_unprocessed";
}

export type DcExportLine = DCLineItem & { grn: DcLineGrnStatus | null };

type DcLineGrnStatusRow = { dc_line_item_id: string; grn_numbers: string | null } & Record<
  "plan_qty" | "received_qty" | "accepted_qty" | "rejected_qty" | "balance_qty",
  number | string | null
> & { line_status: DcLineGrnStatus["line_status"] };

const GRN_STATUS_CHUNK = 200; // DC ids per .in() call
const GRN_STATUS_PAGE = 1000; // PostgREST default row cap — page past it

async function fetchDcLineGrnStatus(
  companyId: string,
  dcIds: string[]
): Promise<Map<string, DcLineGrnStatus>> {
  const out = new Map<string, DcLineGrnStatus>();
  for (let i = 0; i < dcIds.length; i += GRN_STATUS_CHUNK) {
    const ids = dcIds.slice(i, i + GRN_STATUS_CHUNK);
    for (let from = 0; ; from += GRN_STATUS_PAGE) {
      const { data, error } = await supabase
        .from("v_dc_line_balance" as never)
        .select("dc_line_item_id, grn_numbers, plan_qty, received_qty, accepted_qty, rejected_qty, balance_qty, line_status")
        .eq("company_id", companyId)
        .in("dc_id", ids)
        .order("dc_line_item_id", { ascending: true })
        .range(from, from + GRN_STATUS_PAGE - 1);
      if (error) throw error;
      const rows = (data ?? []) as unknown as DcLineGrnStatusRow[];
      for (const r of rows) {
        out.set(r.dc_line_item_id, {
          grn_numbers: r.grn_numbers ?? null,
          plan_qty: Number(r.plan_qty ?? 0),
          received_qty: Number(r.received_qty ?? 0),
          accepted_qty: Number(r.accepted_qty ?? 0),
          rejected_qty: Number(r.rejected_qty ?? 0),
          balance_qty: Number(r.balance_qty ?? 0),
          line_status: r.line_status,
        });
      }
      if (rows.length < GRN_STATUS_PAGE) break;
    }
  }
  return out;
}

/**
 * Attaches `grn` (view row) to every DC line. Draft / cancelled DCs are not in
 * the view → `grn` stays null and the export labels them. Any other line with
 * no view row is a data problem → throw (never export silently blank GRN cols).
 */
export function mergeGrnStatusOntoDCs(
  dcs: DeliveryChallan[],
  status: Map<string, DcLineGrnStatus>
): DeliveryChallan[] {
  return dcs.map((dc) => ({
    ...dc,
    line_items: (dc.line_items ?? []).map((li): DcExportLine => {
      const grn = (li.id && status.get(li.id)) || null;
      if (!grn && dc.status !== "draft" && dc.status !== "cancelled") {
        throw new Error(
          `GRN status missing for ${dc.dc_number} line ${li.serial_number} (not in v_dc_line_balance)`
        );
      }
      return { ...li, grn };
    }),
  })) as DeliveryChallan[];
}

// Fetch all DCs in a date range (no pagination) for the Export modal —
// embeds full line items plus per-line GRN receipt status.
export async function fetchAllDCsForExport(
  dateFrom: string,
  dateTo: string,
  companyId: string
): Promise<DeliveryChallan[]> {
  const { data, error } = await supabase
    .from("delivery_challans")
    .select(
      `*, line_items:dc_line_items(id, serial_number, description, drawing_number, quantity, unit, rate, amount, nature_of_process, jigs_sent, qty_nos, qty_kg, qty_sft, returned_qty_nos, returned_qty_kg, returned_qty_sft)`
    )
    .eq("company_id", companyId)
    .neq("status", "deleted")
    .gte("dc_date", dateFrom)
    .lte("dc_date", dateTo)
    .order("dc_date", { ascending: true });
  if (error) throw error;
  const dcs = (data ?? []) as unknown as DeliveryChallan[];
  const status = await fetchDcLineGrnStatus(companyId, dcs.map((d) => d.id));
  return mergeGrnStatusOntoDCs(dcs, status);
}

// Fetch DCs that have at least one return — i.e. status partially_returned or
// fully_returned — within the given date range. Includes line items with the
// returned-qty columns so the report can show qty pending per line.
export async function fetchAllDCReturnsForExport(
  dateFrom: string,
  dateTo: string,
  companyId: string
): Promise<DeliveryChallan[]> {
  const { data, error } = await supabase
    .from("delivery_challans")
    .select(
      `*, line_items:dc_line_items(serial_number, description, drawing_number, quantity, unit, rate, amount, nature_of_process, jigs_sent, qty_nos, qty_kg, qty_sft, returned_qty_nos, returned_qty_kg, returned_qty_sft)`
    )
    .eq("company_id", companyId)
    .in("status", ["partially_returned", "fully_returned"])
    .gte("dc_date", dateFrom)
    .lte("dc_date", dateTo)
    .order("dc_date", { ascending: true });
  if (error) throw error;
  return (data ?? []) as unknown as DeliveryChallan[];
}

export async function fetchDeliveryChallan(id: string): Promise<DeliveryChallan> {
  const { data: dc, error } = await supabase.from("delivery_challans").select("*").eq("id", id).single();
  if (error) throw error;
  const { data: items, error: itemsError } = await supabase.from("dc_line_items").select("*").eq("dc_id", id).order("serial_number", { ascending: true });
  if (itemsError) throw itemsError;
  return { ...(dc as unknown as DeliveryChallan), line_items: items as unknown as DCLineItem[] };
}

export interface DcLineReturnPosition {
  dc_line_item_id: string;
  sent_qty: number;
  returned_direct_qty: number;
  consumed_in_weldment_qty: number;
  pending_qty: number;
  // GRN number(s) that received a weldment consuming this line, for the
  // "consumed into weldment via GRN X" note. Empty when nothing was consumed.
  weldment_grn_numbers: string[];
}

/**
 * Per-line return position for a DC — sent vs. returned directly vs. consumed
 * into a weldment vs. still pending, from v_dc_line_return_position. This
 * accounts for job-work weldment receiving (a component can be "accounted
 * for" by being welded into a sub-assembly, not just returned as itself),
 * which a plain sum of grn_line_items.received_qty by dc_line_item_id cannot
 * see. Read-only — never used to gate GRN creation or any write path.
 */
export async function fetchDcLineReturnPositions(dcId: string): Promise<Record<string, DcLineReturnPosition>> {
  const { data, error } = await (supabase as any)
    .from('v_dc_line_return_position')
    .select('dc_line_item_id, sent_qty, returned_direct_qty, consumed_in_weldment_qty, pending_qty')
    .eq('dc_id', dcId);
  if (error) throw error;
  const rows = (data ?? []) as any[];

  const dcLineIds = rows.filter((r) => Number(r.consumed_in_weldment_qty ?? 0) > 0).map((r) => r.dc_line_item_id as string);
  const grnNumbersByDcLine: Record<string, string[]> = {};
  if (dcLineIds.length > 0) {
    const { data: consumption } = await (supabase as any)
      .from('grn_weldment_consumption')
      .select('dc_line_item_id, grn_line_items:grn_line_item_id(grns:grn_id(grn_number))')
      .in('dc_line_item_id', dcLineIds)
      .is('reversed_at', null);
    for (const c of (consumption ?? []) as any[]) {
      const grnNumber = c.grn_line_items?.grns?.grn_number as string | undefined;
      if (!grnNumber) continue;
      const key = c.dc_line_item_id as string;
      if (!grnNumbersByDcLine[key]) grnNumbersByDcLine[key] = [];
      if (!grnNumbersByDcLine[key].includes(grnNumber)) grnNumbersByDcLine[key].push(grnNumber);
    }
  }

  const result: Record<string, DcLineReturnPosition> = {};
  for (const r of rows) {
    result[r.dc_line_item_id] = {
      dc_line_item_id: r.dc_line_item_id,
      sent_qty: Number(r.sent_qty ?? 0),
      returned_direct_qty: Number(r.returned_direct_qty ?? 0),
      consumed_in_weldment_qty: Number(r.consumed_in_weldment_qty ?? 0),
      pending_qty: Number(r.pending_qty ?? 0),
      weldment_grn_numbers: grnNumbersByDcLine[r.dc_line_item_id] ?? [],
    };
  }
  return result;
}

/**
 * @deprecated The DB trigger trg_delivery_challans_assign_number assigns
 *   dc_number on insert. Pass `dc_number: ''` to createDeliveryChallan and
 *   read the value back from the returned row.
 */
export async function getNextDCNumber(): Promise<string> {
  const companyId = await getCompanyId();
  return getNextDocNumber("delivery_challans", "dc_number", companyId, "dc_prefix");
}

interface CreateDCData {
  dc: Omit<DeliveryChallan, "id" | "created_at" | "updated_at" | "line_items">;
  lineItems: DCLineItem[];
}

export async function createDeliveryChallan({ dc, lineItems }: CreateDCData) {
  const companyId = await getCompanyId();
  let newDC: any;
  try {
    const { data, error } = await supabase.from("delivery_challans").insert({
      company_id: companyId,
      // dc_number is assigned by trg_delivery_challans_assign_number on
      // insert. Manual override is preserved if a non-empty value is
      // supplied (e.g. legacy import paths).
      dc_number: dc.dc_number && dc.dc_number.trim() !== "" ? dc.dc_number : "",
      dc_date: dc.dc_date, dc_type: dc.dc_type,
      party_id: dc.party_id || null, party_name: dc.party_name, party_address: dc.party_address,
      party_gstin: dc.party_gstin, party_state_code: dc.party_state_code, party_phone: dc.party_phone,
      party_contact_person: dc.party_contact_person || null,
      reference_number: dc.reference_number, approximate_value: dc.approximate_value,
      special_instructions: dc.special_instructions, internal_remarks: dc.internal_remarks,
      return_due_date: dc.return_due_date, nature_of_job_work: dc.nature_of_job_work,
      total_items: dc.total_items, total_qty: dc.total_qty, status: dc.status, issued_at: dc.issued_at,
      approval_requested_at: dc.approval_requested_at,
      approval_requested_by: dc.approval_requested_by,
      vehicle_number: dc.vehicle_number || null, driver_name: dc.driver_name || null,
      approx_value: dc.approx_value || null,
      sub_total: dc.sub_total || 0, cgst_amount: dc.cgst_amount || 0, sgst_amount: dc.sgst_amount || 0,
      igst_amount: dc.igst_amount || 0, total_gst: dc.total_gst || 0, grand_total: dc.grand_total || 0,
      gst_rate: dc.gst_rate || 18, po_reference: dc.po_reference || null, po_date: dc.po_date || null,
      challan_category: dc.challan_category || "supply_on_approval",
      prepared_by: dc.prepared_by || null, checked_by: dc.checked_by || null,
    } as any).select().single();
    if (error) {
      console.error("[DC] create error:", error);
      throw error;
    }
    newDC = data;
  } catch (err) {
    console.error("[DC] createDeliveryChallan failed:", err);
    throw err;
  }

  if (lineItems.length > 0) {
    // job_card_id/step_number are NOT part of the insert — rpc_link_dc_line_to_job_card
    // is the sole writer of those columns (see the linking loop below). Everything
    // else, including the legacy job_work_id/stage_number/stage_name fields (still
    // actively read by rpc_get_pending_job_card_links for the GRN-side confirmation
    // dialog), is written as before.
    const itemsToInsert = lineItems.map((item) => ({
      company_id: companyId,
      dc_id: (newDC as any).id, serial_number: item.serial_number, description: item.description,
      item_id: item.item_id || null,
      item_code: item.item_code || null, hsn_sac_code: item.hsn_sac_code || null,
      unit: item.unit || "NOS", quantity: item.quantity || 0, rate: item.rate || 0, amount: item.amount || 0,
      quantity_2: item.quantity_2 ?? null, unit_2: item.unit_2 ?? null,
      rate_basis: item.rate_basis ?? 'primary',
      drawing_number: item.drawing_number || null, remarks: item.remarks || null,
      qty_nos: item.qty_nos || item.quantity || 0, qty_kg: item.qty_kg || 0,
      qty_kgs: item.qty_kgs || null, qty_sft: item.qty_sft || null,
      nature_of_process: item.nature_of_process || null, material_type: item.material_type || "FINISH",
      jigs_sent: item.jigs_sent ?? null,
      job_work_id: item.job_work_id || null,
      job_work_number: item.job_work_number || null,
      job_work_step_id: item.job_work_step_id || null,
      return_status: item.return_status || 'pending',
      stage_number: item.stage_number ?? null,
      stage_name: item.stage_name ?? null,
      is_rework: item.is_rework ?? false,
      rework_cycle: item.rework_cycle ?? 1,
      parent_dc_line_id: item.parent_dc_line_id ?? null,
      rework_source_grn_line_id: item.rework_source_grn_line_id ?? null,
    }));
    const { data: insertedLines, error: itemsError } = await supabase
      .from("dc_line_items")
      .insert(itemsToInsert as any)
      .select("id, serial_number");
    if (itemsError) throw itemsError;

    await linkNewDcLinesToJobCards(lineItems, (insertedLines ?? []) as Array<{ id: string; serial_number: number }>);
  }
  return newDC as unknown as DeliveryChallan;
}

/**
 * Resolves job-card linking for freshly-inserted dc_line_items rows via
 * rpc_link_dc_line_to_job_card — the sole writer of job_card_id/step_number.
 * Matches inserted rows back to the original line data by serial_number.
 * Called once per line: with the chosen job card + step if the user picked
 * one, else with p_job_card_id null (marks job_card_link_reviewed — the RPC's
 * own no-op path for "not part of a job card").
 */
async function linkNewDcLinesToJobCards(
  lineItems: DCLineItem[],
  insertedLines: Array<{ id: string; serial_number: number }>,
): Promise<void> {
  const idBySerial = new Map(insertedLines.map((l) => [l.serial_number, l.id]));
  for (const item of lineItems) {
    const lineId = idBySerial.get(item.serial_number);
    if (!lineId) continue;
    await linkDcLineToJobCardWithStep(lineId, item.job_card_id ?? null, item.step_number ?? null);
  }
}

// ============================================================
// New stage-ledger model (DC_STAGE_FLOW_REDESIGN.md) — backward path
// ============================================================

/**
 * Links a freshly-created dc_line_items row to a job card + explicit stage
 * (the user picked both via JobCardLinePicker) via rpc_link_dc_line_to_job_card
 * — the sole writer of job_card_id/step_number/job_card_link_reviewed.
 * jobCardId null records "not part of a job card" (the RPC's own no-op path);
 * stepNumber is only meaningful when jobCardId is set. Unlike
 * grn-api.ts's linkDcLineToJobCard (GRN-side re-link, always server-resolved),
 * this DC-creation path always has an explicit stage from the picker, so it's
 * passed through rather than left for the RPC to auto-resolve.
 */
export async function linkDcLineToJobCardWithStep(
  dcLineItemId: string,
  jobCardId: string | null,
  stepNumber: number | null,
): Promise<void> {
  const { error } = await (supabase as any).rpc('rpc_link_dc_line_to_job_card', {
    p_dc_line_item_id: dcLineItemId,
    p_job_card_id: jobCardId,
    p_step_number: jobCardId ? stepNumber : null,
  });
  if (error) throw new Error(error.message);
}

/**
 * Changes an already-issued job-work DC line's quantity in place via
 * rpc_update_dc_line_qty — never delete+reinsert for these lines (that
 * severs the id job_card_stage_ledger.ref_id points at). The RPC itself
 * writes dc_line_items.qty_nos; nothing else should also write it.
 * Reason is required by the RPC when reducing; pass null for an increase.
 */
export async function updateDcLineQty(
  dcLineItemId: string,
  newQty: number,
  reason: string | null,
): Promise<void> {
  const { error } = await (supabase as any).rpc('rpc_update_dc_line_qty', {
    p_dc_line_item_id: dcLineItemId,
    p_new_qty: newQty,
    p_reason: reason ?? null,
  });
  if (error) throw new Error(error.message);
}

/**
 * Sibling of updateDcLineQty for plain (non-job-card) lines that already
 * have a GRN receipt against them. rpc_update_dc_line_qty_plain raises if
 * newQty would go below the line's already-received qty.
 */
export async function updateDcLineQtyPlain(
  dcLineItemId: string,
  newQty: number,
  reason: string | null,
): Promise<void> {
  const { error } = await (supabase as any).rpc('rpc_update_dc_line_qty_plain', {
    p_dc_line_item_id: dcLineItemId,
    p_new_qty: newQty,
    p_reason: reason ?? null,
  });
  if (error) throw new Error(error.message);
}

/**
 * Reverses every job-work line's outstanding issued qty on a DC via
 * rpc_cancel_dc — covers every job_card_id-linked line on the DC in one
 * transaction. Raises (and this throws) if any such line already has a
 * GRN receipt; the caller must not half-cancel around that — surface the
 * error and abort the whole cancellation.
 */
export async function cancelDcJobCardLines(
  dcId: string,
  reason: string,
): Promise<Array<{ dc_line_item_id: string; qty_reversed: number }>> {
  const { data, error } = await (supabase as any).rpc('rpc_cancel_dc', {
    p_dc_id: dcId,
    p_reason: reason,
  });
  if (error) throw new Error(error.message);
  return (data ?? []) as Array<{ dc_line_item_id: string; qty_reversed: number }>;
}

export async function updateDeliveryChallan(id: string, { dc, lineItems }: CreateDCData) {
  const companyId = await getCompanyId();

  // Fetch current status and capture original lines BEFORE modification (for issued DC stock delta)
  const { data: currentDC } = await supabase
    .from('delivery_challans')
    .select('status')
    .eq('id', id)
    .single();
  const isIssued = (currentDC as any)?.status === 'issued';

  type OrigLine = { id: string; serial_number: number | null; item_id: string | null; description: string | null; qty_nos: number | null; quantity: number | null; job_card_id: string | null; step_number: number | null };
  // Fetched for every status, not just 'issued' — protection against the
  // delete+reinsert below is decided by what actually references a line
  // (a GRN receipt), not by the DC's current status field.
  const { data: origLines } = await supabase
    .from('dc_line_items')
    .select('id, serial_number, item_id, description, qty_nos, quantity, job_card_id, step_number')
    .eq('dc_id', id);
  const originalLines: OrigLine[] = (origLines ?? []) as OrigLine[];

  // New stage-ledger model — a job-card-linked line on an ALREADY-issued DC is
  // never deleted+reinserted below (that would sever the id
  // job_card_stage_ledger.ref_id points at). Preserved in place instead: qty
  // changes route through rpc_update_dc_line_qty (the RPC is the sole writer
  // of qty_nos for these rows — nothing else may also set it); other field
  // edits apply as a plain UPDATE keyed on id. See DC_STAGE_FLOW_REDESIGN.md
  // §10.2, "DC line qty reduced/increased after issue".
  const existingJobCardLines = isIssued ? originalLines.filter((l) => l.job_card_id) : [];
  const existingJobCardLineIds = new Set(existingJobCardLines.map((l) => l.id));

  // Any line already referenced by a GRN (fk_grn_line_items_dc_line_item — a
  // real ON DELETE RESTRICT FK, confirmed live) is protected regardless of
  // the DC's status: what matters is whether a GRN actually points at the
  // row, not what the status field happens to say. Checked for every status
  // (not gated on isIssued) — a blind delete+reinsert against a GRN-
  // referenced line fails the FK, and if that failure is ever swallowed the
  // reinsert still runs, producing a duplicate line every save
  // (DC-26-27/1081 ended with 5 copies of the same line).
  let grnReferencedLineIds = new Set<string>();
  if (originalLines.length > 0) {
    const { data: receiptedRows } = await (supabase as any)
      .from('grn_line_items')
      .select('dc_line_item_id')
      .in('dc_line_item_id', originalLines.map((l) => l.id));
    grnReferencedLineIds = new Set((receiptedRows ?? []).map((r: any) => r.dc_line_item_id));
  }
  // Which of those lines have a LIVE GRN (not deleted/cancelled). A deleted
  // GRN's lines still hold the FK (so the row can't be deleted+reinserted),
  // but nothing was received on them — the line's item may still be changed.
  // A live GRN pins the item: its own lines and postings are keyed to it.
  const liveGrnLineIds = new Set<string>();
  if (grnReferencedLineIds.size > 0) {
    // Narrow structural view of the client for these two reads — the generated
    // types make `.in()` on these tables blow TS's instantiation depth.
    type InQuery<Row> = { select: (cols: string) => { in: (col: string, vals: string[]) => PromiseLike<{ data: Row[] | null; error: Error | null }> } };
    const sb = supabase as unknown as { from: <Row>(table: string) => InQuery<Row> };
    const { data: grnLineRows, error: grnLineErr } = await sb
      .from<{ dc_line_item_id: string; grn_id: string | null }>('grn_line_items')
      .select('dc_line_item_id, grn_id')
      .in('dc_line_item_id', [...grnReferencedLineIds]);
    if (grnLineErr) throw grnLineErr;
    const grnLines = grnLineRows ?? [];
    const grnIds = [...new Set(grnLines.map((r) => r.grn_id).filter((v): v is string => !!v))];
    if (grnIds.length > 0) {
      const { data: grnRows, error: grnErr } = await sb
        .from<{ id: string; status: string | null }>('grns')
        .select('id, status')
        .in('id', grnIds);
      if (grnErr) throw grnErr;
      const liveGrnIds = new Set(
        (grnRows ?? []).filter((g) => g.status !== 'deleted' && g.status !== 'cancelled').map((g) => g.id),
      );
      for (const r of grnLines) {
        if (r.grn_id && liveGrnIds.has(r.grn_id)) liveGrnLineIds.add(r.dc_line_item_id);
      }
    }
  }

  // The subset of GRN-referenced lines not already covered by the job-card
  // track above — these get the plain in-place-update path via
  // rpc_update_dc_line_qty_plain (no job-card ledger to route through).
  const receiptedPlainLineIds = new Set<string>(
    [...grnReferencedLineIds].filter((lineId) => !existingJobCardLineIds.has(lineId)),
  );
  const protectedLineIds = new Set<string>([...existingJobCardLineIds, ...grnReferencedLineIds]);

  // Fail loud, before any write: a line already receipted on a GRN can't be
  // silently dropped just because the form no longer lists it.
  for (const lineId of grnReferencedLineIds) {
    if (!lineItems.some((li) => li.id === lineId)) {
      const orig = originalLines.find((l) => l.id === lineId);
      const label = orig?.serial_number != null ? `Line ${orig.serial_number}` : 'This line';
      throw new Error(`${label} already has a GRN against it and cannot be removed.`);
    }
  }

  // Item changed on a GRN-referenced line. These lines are updated in place
  // (never deleted+reinserted), and that update used to leave item_id alone
  // while saving the new item_code/description — the DC's text and its stock
  // link then disagreed silently (DC-26-27/1349). Now:
  //   • only deleted/cancelled GRNs reference the line → the item change is
  //     saved in place (see the receipted-plain-line update below); stock
  //     follows when the DC is re-approved (rpc_issue_dc_plain_lines).
  //   • a live GRN, or a job-card link, pins the item → refuse before any
  //     write, with the way out spelled out.
  // Only a genuine swap between two linked items counts — a line that was or
  // becomes unlinked is left to the existing checks.
  const itemSwapLineIds = new Set<string>();
  for (const lineId of grnReferencedLineIds) {
    const orig = originalLines.find((l) => l.id === lineId);
    const incoming = lineItems.find((li) => li.id === lineId);
    if (!(orig?.item_id && incoming?.item_id && incoming.item_id !== orig.item_id)) continue;
    const label = orig.serial_number != null ? `Line ${orig.serial_number}` : 'This line';
    if (liveGrnLineIds.has(lineId)) {
      throw new Error(
        `${label}: a GRN has been raised against this line, so its item can't be changed. Nothing was saved. ` +
        `Delete that GRN first, then change the item here — or put the original item back to save your other changes.`
      );
    }
    if (orig.job_card_id) {
      throw new Error(
        `${label}: this line is linked to a job card, so its item can't be changed. Nothing was saved. ` +
        `Put the original item back to save your other changes.`
      );
    }
    itemSwapLineIds.add(lineId);
  }

  if (isIssued) {
    // Validate everything BEFORE any write — fail loud, never half-edit.
    for (const orig of existingJobCardLines) {
      const incoming = lineItems.find((li) => li.id === orig.id);
      if (incoming && (incoming.job_card_id ?? null) !== orig.job_card_id) {
        throw new Error(
          `Line "${incoming.description}": changing which job card an already-issued line is linked to isn't supported yet — cancel this DC line and issue a fresh one against the new job card/stage instead.`
        );
      }
      if (incoming && incoming.job_card_id && (incoming.step_number ?? null) !== orig.step_number) {
        throw new Error(
          `Line "${incoming.description}": changing the stage of an already-issued job-card line isn't supported yet — cancel this DC line and issue a fresh one at the new stage instead.`
        );
      }
    }
    for (const incoming of lineItems) {
      const isNewLine = !incoming.id || !existingJobCardLineIds.has(incoming.id);
      if (isNewLine && incoming.job_card_id) {
        throw new Error(
          `Line "${incoming.description}": adding a new job-card-linked line to an already-issued DC isn't supported yet — raise a separate DC for this job card and stage instead.`
        );
      }
    }
  }

  const { error } = await supabase.from("delivery_challans").update({
    dc_number: dc.dc_number, dc_date: dc.dc_date, dc_type: dc.dc_type,
    party_id: dc.party_id, party_name: dc.party_name, party_address: dc.party_address,
    party_gstin: dc.party_gstin, party_state_code: dc.party_state_code, party_phone: dc.party_phone,
    party_contact_person: dc.party_contact_person || null,
    reference_number: dc.reference_number, approximate_value: dc.approximate_value,
    special_instructions: dc.special_instructions, internal_remarks: dc.internal_remarks,
    return_due_date: dc.return_due_date, nature_of_job_work: dc.nature_of_job_work,
    total_items: dc.total_items, total_qty: dc.total_qty, status: dc.status, issued_at: dc.issued_at,
    approval_requested_at: dc.approval_requested_at,
    approval_requested_by: dc.approval_requested_by,
    vehicle_number: dc.vehicle_number || null, driver_name: dc.driver_name || null,
    approx_value: dc.approx_value || null,
    sub_total: dc.sub_total || 0, cgst_amount: dc.cgst_amount || 0, sgst_amount: dc.sgst_amount || 0,
    igst_amount: dc.igst_amount || 0, total_gst: dc.total_gst || 0, grand_total: dc.grand_total || 0,
    gst_rate: dc.gst_rate || 18, po_reference: dc.po_reference || null, po_date: dc.po_date || null,
    challan_category: dc.challan_category || "supply_on_approval",
    prepared_by: dc.prepared_by || null, checked_by: dc.checked_by || null,
  } as any).eq("id", id);
  if (error) {
    console.error("[DC] update error:", error);
    throw error;
  }

  // dc_line_source_choices.dc_line_item_id is ON DELETE CASCADE — a plain
  // line about to be deleted+reinserted below would silently lose any
  // explicit GRN source choice (items.track_source) and revert to
  // automatic. Read what it has now, before the delete, so it can be
  // re-applied to the new line id after the reinsert. Job-card lines never
  // have choices (rpc_set_dc_line_sources refuses them) and are protected
  // anyway, so only plain, about-to-be-deleted lines are worth reading.
  const linesLosingSourceChoices = originalLines.filter(
    (l) => !protectedLineIds.has(l.id) && !l.job_card_id && l.item_id
  );
  const priorSourcesByOldLineId = new Map<string, Array<{ grn_line_item_id: string; qty: number }>>();
  for (const l of linesLosingSourceChoices) {
    try {
      const options = await fetchDcSourceOptions(l.id);
      const grnChoices = options
        .filter((o) => o.source_type === "grn" && o.grn_line_item_id && o.chosen_qty > 0)
        .map((o) => ({ grn_line_item_id: o.grn_line_item_id as string, qty: o.chosen_qty }));
      if (grnChoices.length > 0) priorSourcesByOldLineId.set(l.id, grnChoices);
    } catch {
      // Best-effort read — nothing to re-apply if this fails, same as a line
      // that genuinely had no choice set.
    }
  }

  // Preserved lines (job-card-linked, or plain with a GRN receipt) are
  // excluded from BOTH the delete and the reinsert below — their id must
  // survive untouched.
  let deleteQuery = supabase.from("dc_line_items").delete().eq("dc_id", id);
  if (protectedLineIds.size > 0) {
    deleteQuery = deleteQuery.not("id", "in", `(${[...protectedLineIds].join(",")})`);
  }
  const { error: deleteErr } = await deleteQuery;
  if (deleteErr) {
    console.error("[DC] line delete error:", deleteErr);
    throw deleteErr;
  }

  const sourceWarnings: string[] = [];
  const oldIdToNewId = new Map<string, string>();

  const newLineItems = lineItems.filter((item) => !(item.id && protectedLineIds.has(item.id)));
  if (newLineItems.length > 0) {
    const itemsToInsert = newLineItems.map((item) => ({
      company_id: companyId,
      dc_id: id, serial_number: item.serial_number, description: item.description,
      item_id: item.item_id || null,
      item_code: item.item_code || null, hsn_sac_code: item.hsn_sac_code || null,
      unit: item.unit || "NOS", quantity: item.quantity || 0, rate: item.rate || 0, amount: item.amount || 0,
      quantity_2: item.quantity_2 ?? null, unit_2: item.unit_2 ?? null,
      rate_basis: item.rate_basis ?? 'primary',
      drawing_number: item.drawing_number || null, remarks: item.remarks || null,
      qty_nos: item.qty_nos || item.quantity || 0, qty_kg: item.qty_kg || 0,
      qty_kgs: item.qty_kgs || null, qty_sft: item.qty_sft || null,
      nature_of_process: item.nature_of_process || null, material_type: item.material_type || "FINISH",
      jigs_sent: item.jigs_sent ?? null,
      job_work_id: item.job_work_id || null,
      job_work_number: item.job_work_number || null,
      job_work_step_id: item.job_work_step_id || null,
      return_status: item.return_status || 'pending',
      stage_number: item.stage_number ?? null,
      stage_name: item.stage_name ?? null,
      is_rework: item.is_rework ?? false,
      rework_cycle: item.rework_cycle ?? 1,
      parent_dc_line_id: item.parent_dc_line_id ?? null,
      rework_source_grn_line_id: item.rework_source_grn_line_id ?? null,
    }));
    const { data: insertedLines, error: itemsError } = await supabase
      .from("dc_line_items")
      .insert(itemsToInsert as any)
      .select("id, serial_number");
    if (itemsError) throw itemsError;

    await linkNewDcLinesToJobCards(newLineItems, (insertedLines ?? []) as Array<{ id: string; serial_number: number }>);

    for (const item of newLineItems) {
      if (!item.id) continue;
      const newId = (insertedLines ?? []).find((l: any) => l.serial_number === item.serial_number)?.id;
      if (newId) oldIdToNewId.set(item.id, newId);
    }
  }

  // Re-apply source choices captured before the delete (see above) onto the
  // freshly-reinserted line's new id.
  for (const [oldId, sources] of priorSourcesByOldLineId) {
    const itemLabel = linesLosingSourceChoices.find((l) => l.id === oldId)?.description ?? "this line";
    const newId = oldIdToNewId.get(oldId);
    if (!newId) {
      sourceWarnings.push(`Source choice for ${itemLabel} was reset to automatic`);
      continue;
    }
    try {
      await setDcLineSources(newId, sources);
    } catch {
      sourceWarnings.push(`Source choice for ${itemLabel} was reset to automatic`);
    }
  }

  // Preserved job-card lines: plain in-place UPDATE for every field except
  // qty_nos/quantity (rpc_update_dc_line_qty is the sole writer of those),
  // then the RPC call if the desired qty actually changed. A line missing
  // from the new lineItems array (removed in the form) is treated as
  // reduced to zero — never physically deleted, matching the RPC's own
  // "line row soft-flagged, never deleted" contract. (A GRN-referenced line
  // can't reach the "missing" branch here — the loop above already throws
  // before any write if one was removed from the form.)
  for (const orig of existingJobCardLines) {
    const incoming = lineItems.find((li) => li.id === orig.id);
    if (incoming) {
      const { error: lineUpdErr } = await supabase.from("dc_line_items").update({
        description: incoming.description,
        item_code: incoming.item_code || null,
        hsn_sac_code: incoming.hsn_sac_code || null,
        unit: incoming.unit || "NOS",
        rate: incoming.rate || 0,
        amount: incoming.amount || 0,
        drawing_number: incoming.drawing_number || null,
        remarks: incoming.remarks || null,
        material_type: incoming.material_type || "FINISH",
        jigs_sent: incoming.jigs_sent ?? null,
      } as any).eq("id", orig.id);
      if (lineUpdErr) throw lineUpdErr;
    }
    const desiredQty = incoming ? (incoming.qty_nos ?? incoming.quantity ?? 0) : 0;
    const currentQty = orig.qty_nos ?? orig.quantity ?? 0;
    if (desiredQty !== currentQty) {
      const reason = incoming?.job_card_qty_change_reason ?? null;
      await updateDcLineQty(orig.id, desiredQty, reason);
    }
  }

  // Preserved receipted plain lines: same in-place-UPDATE-plus-qty-RPC
  // treatment as job-card lines above, via rpc_update_dc_line_qty_plain
  // instead (these have no job-card ledger). Every line here is guaranteed
  // present in lineItems — the earlier GRN-referenced-line check already
  // throws before any write if one was removed from the form.
  const receiptedPlainLines = originalLines.filter((l) => receiptedPlainLineIds.has(l.id));
  for (const orig of receiptedPlainLines) {
    const incoming = lineItems.find((li) => li.id === orig.id);
    if (incoming) {
      const { error: lineUpdErr } = await supabase.from("dc_line_items").update({
        // item_id is written only for a validated swap (no live GRN — see
        // itemSwapLineIds above); otherwise the stored link is left alone.
        ...(itemSwapLineIds.has(orig.id) ? { item_id: incoming.item_id } : {}),
        description: incoming.description,
        item_code: incoming.item_code || null,
        hsn_sac_code: incoming.hsn_sac_code || null,
        unit: incoming.unit || "NOS",
        rate: incoming.rate || 0,
        amount: incoming.amount || 0,
        drawing_number: incoming.drawing_number || null,
        remarks: incoming.remarks || null,
        material_type: incoming.material_type || "FINISH",
        jigs_sent: incoming.jigs_sent ?? null,
      } as any).eq("id", orig.id);
      if (lineUpdErr) throw lineUpdErr;
    }
    const desiredQty = incoming ? (incoming.qty_nos ?? incoming.quantity ?? 0) : 0;
    const currentQty = orig.qty_nos ?? orig.quantity ?? 0;
    if (desiredQty !== currentQty) {
      // Throws a clear, actionable message if desiredQty would go below
      // what's already been received via GRN — including the "line removed
      // from the form" case, where desiredQty is 0 (matches the job-card
      // line's own "never physically deleted, reduced to zero" contract).
      await updateDcLineQtyPlain(orig.id, desiredQty, null);
    }
  }

  // Stock is NOT touched here. An edit always re-saves the DC as
  // pending_approval (issued_at null), and the stock follows the document when
  // it is re-approved: rpc_issue_dc_plain_lines nets every item the DC has
  // posted — changed qty, added item, swapped-out item, removed line — to the
  // current lines. The client-side "DC quantity edited after issuance"
  // manual_adjustment that used to live here posted the same delta a second
  // time (the DB reconciliation ignores manual_adjustment rows), so every
  // post-issue edit moved stock twice. Removed 19 Nov 2026 — do not add a
  // client-side stock write back to this function.

  return { warnings: sourceWarnings };
}

/**
 * A line linked to a job card (job_card_id set) but with no stage resolved
 * (step_number null) — rpc_issue_dc / rpc_issue_dc_plain_lines reject these
 * (zero eligible stages, or more than one with nothing picked yet — see
 * JobCardLinePicker). Shared by DeliveryChallanForm's submit-as-issued guard
 * and DeliveryChallanDetail's separate Issue action so both surfaces give
 * the same clear, line-specific message instead of a raw RPC exception.
 */
export function isJobCardLineMissingStage(
  jobCardId: string | null | undefined,
  stepNumber: number | null | undefined,
): boolean {
  return !!jobCardId && stepNumber == null;
}

/** Every line on the DC currently missing a job-card stage — see isJobCardLineMissingStage. */
export function findLinesMissingJobCardStage<T extends { job_card_id?: string | null; step_number?: number | null }>(
  lineItems: T[],
): T[] {
  return lineItems.filter((li) => isJobCardLineMissingStage(li.job_card_id, li.step_number));
}

export interface JobCardStageEligibility {
  step_number: number;
  stage_name: string | null;
  eligible_qty: number;
}

/**
 * Every stage's eligible_qty for one job card, from v_job_card_stage_position
 * joined against job_card_steps for the stage name (the view itself carries
 * neither a company_id column nor a stage name). Explicit company filter via
 * job_cards first — CLAUDE.md §3.2, every query is company_id-scoped — since
 * the view can't be scoped directly. Returns [] for a job card that doesn't
 * belong to companyId (or doesn't exist) rather than trusting the caller.
 */
export async function fetchJobCardStageEligibility(
  jobCardId: string,
  companyId: string,
): Promise<JobCardStageEligibility[]> {
  const { data: card, error: cardErr } = await (supabase as any)
    .from("job_cards")
    .select("id")
    .eq("id", jobCardId)
    .eq("company_id", companyId)
    .maybeSingle();
  if (cardErr) throw cardErr;
  if (!card) return [];

  const [{ data: positions, error: posErr }, { data: steps, error: stepErr }] = await Promise.all([
    (supabase as any)
      .from("v_job_card_stage_position")
      .select("step_number, eligible_qty")
      .eq("job_card_id", jobCardId),
    (supabase as any)
      .from("job_card_steps")
      .select("step_number, name")
      .eq("job_card_id", jobCardId),
  ]);
  if (posErr) throw posErr;
  if (stepErr) throw stepErr;

  const nameByStep = new Map(((steps ?? []) as any[]).map((s) => [s.step_number as number, s.name as string]));
  return ((positions ?? []) as any[]).map((p) => ({
    step_number: p.step_number as number,
    stage_name: nameByStep.get(p.step_number) ?? null,
    eligible_qty: Number(p.eligible_qty ?? 0),
  }));
}

export interface DcLineStageShortfall {
  lineId: string;
  serialNumber: number;
  description: string | null;
  jobCardId: string;
  stepNumber: number;
  stageName: string | null;
  requestedQty: number;
  eligibleQty: number;
  // Another stage on the same card that could actually take this line's
  // full quantity, if one exists — the "Link to <stage>" recovery path.
  alternateStage: { stepNumber: number; stageName: string | null; eligibleQty: number } | null;
}

/**
 * Compares each job-card-linked line's quantity against eligible_qty at its
 * chosen stage, before rpc_issue_dc / rpc_issue_dc_plain_lines ever run —
 * gives the operator a clear, actionable message (and, where one exists, a
 * stage that could actually take the material) instead of a raw RPC
 * exception. One eligibility fetch per distinct job card on the DC, not per
 * line.
 */
export async function findDcLineStageShortfalls(
  lineItems: Array<{
    id?: string;
    serial_number: number;
    description?: string | null;
    job_card_id?: string | null;
    step_number?: number | null;
    qty_nos?: number | null;
    quantity?: number | null;
  }>,
  companyId: string,
): Promise<DcLineStageShortfall[]> {
  const jobCardLines = lineItems.filter(
    (li): li is typeof li & { id: string; job_card_id: string; step_number: number } =>
      !!li.id && !!li.job_card_id && li.step_number != null
  );
  if (!jobCardLines.length) return [];

  const jobCardIds = [...new Set(jobCardLines.map((li) => li.job_card_id))];
  const eligibilityByCard = new Map<string, JobCardStageEligibility[]>();
  await Promise.all(
    jobCardIds.map(async (jobCardId) => {
      eligibilityByCard.set(jobCardId, await fetchJobCardStageEligibility(jobCardId, companyId));
    })
  );

  const EPS = 0.0005;
  const shortfalls: DcLineStageShortfall[] = [];
  for (const li of jobCardLines) {
    const stages = eligibilityByCard.get(li.job_card_id) ?? [];
    const current = stages.find((s) => s.step_number === li.step_number);
    const eligibleQty = current?.eligible_qty ?? 0;
    const requestedQty = Number(li.qty_nos ?? li.quantity ?? 0);
    if (requestedQty <= eligibleQty + EPS) continue;

    const alt = stages.find((s) => s.step_number !== li.step_number && s.eligible_qty >= requestedQty - EPS);
    shortfalls.push({
      lineId: li.id,
      serialNumber: li.serial_number,
      description: li.description ?? null,
      jobCardId: li.job_card_id,
      stepNumber: li.step_number,
      stageName: current?.stage_name ?? null,
      requestedQty,
      eligibleQty,
      alternateStage: alt
        ? { stepNumber: alt.step_number, stageName: alt.stage_name, eligibleQty: alt.eligible_qty }
        : null,
    });
  }
  return shortfalls;
}

// ── DC line source tracking (items.track_source) ────────────────────────────
// Lets a storekeeper pick which GRN a plain (non job-card) DC line's material
// comes from, for items with track_source = true. Reads/writes go entirely
// through the RPCs/view below — dc_line_source_choices itself is read-only
// from the client.

export interface DcSourceOption {
  source_type: "grn" | "store";
  grn_line_item_id: string | null;
  grn_number: string | null;
  vendor_name: string | null;
  grn_date: string | null;
  available: number;
  chosen_qty: number;
  track_source: boolean;
}

/** Every GRN a DC line's item could draw from, plus the Store option — see rpc_dc_source_options. */
export async function fetchDcSourceOptions(dcLineId: string): Promise<DcSourceOption[]> {
  const { data, error } = await (supabase as any).rpc("rpc_dc_source_options", {
    p_dc_line_id: dcLineId,
  });
  if (error) throw new Error(error.message);
  return (data ?? []) as DcSourceOption[];
}

export interface SetDcLineSourcesResult {
  mode: "automatic" | "custom";
  from_grn?: number;
  from_store?: number;
}

/**
 * Sets (or clears) explicit GRN sources for a DC line. Pass [] to reset to
 * automatic — the RPC itself fills whatever isn't covered by a GRN line from
 * Store, so callers never send a "store" entry here. Only works pre-issue,
 * for plain lines of track_source items — rpc_set_dc_line_sources enforces
 * both.
 */
export async function setDcLineSources(
  dcLineId: string,
  sources: Array<{ grn_line_item_id: string; qty: number }>,
): Promise<SetDcLineSourcesResult> {
  const { data, error } = await (supabase as any).rpc("rpc_set_dc_line_sources", {
    p_dc_line_id: dcLineId,
    p_sources: sources.length > 0 ? sources : null,
  });
  if (error) throw new Error(error.message);
  return data as SetDcLineSourcesResult;
}

export interface DcItemSource {
  company_id: string;
  dc_id: string;
  item_id: string;
  source_type: "grn" | "store";
  source_label: string;
  vendor_name: string | null;
  qty: number;
}

/** Post-issue, read-only "sourced from" breakdown per item on a DC — v_dc_item_sources, explicit company filter. */
export async function fetchDcItemSources(dcId: string, companyId: string): Promise<DcItemSource[]> {
  const { data, error } = await (supabase as any)
    .from("v_dc_item_sources")
    .select("*")
    .eq("company_id", companyId)
    .eq("dc_id", dcId);
  if (error) throw error;
  return (data ?? []) as DcItemSource[];
}

export async function issueDeliveryChallan(id: string) {
  const { data: dcCheck, error: fetchErr } = await supabase
    .from('delivery_challans')
    .select('id, approved_at, status, issued_at')
    .eq('id', id)
    .single();

  if (fetchErr || !dcCheck) {
    throw new Error('DC not found');
  }
  if (!(dcCheck as any).approved_at) {
    throw new Error(
      'This DC must be approved before it can be issued.'
    );
  }

  // Idempotency guard: a DC that is already issued must never re-post dc_issue —
  // that double-counts the stock relief (the live block_duplicate_dc_issue
  // trigger also rejects it at the DB). A no-op is correct here, not an error:
  // the caller may legitimately re-save (an edit re-issue already reconciled
  // stock via updateDeliveryChallan's manual_adjustment delta). Do not throw.
  if ((dcCheck as any).status === 'issued' || (dcCheck as any).issued_at) {
    console.warn(
      `[DC] issueDeliveryChallan: DC ${id} already issued — skipping re-issue (no-op).`
    );
    return;
  }

  // Atomic: resolves plain lines, calls rpc_issue_dc for job-card lines,
  // flips status, and posts every stock+ledger movement in one guarded
  // transaction. Replaces the old three-step client dance that computed
  // newStock with its own Math.max(0,...) clamp and wrote
  // items.current_stock directly with no guard. INVENTORY_CONTROL_BLUEPRINT.md
  // Phase 3. This WILL now throw (instead of silently succeeding at zero)
  // if a line would drive stock_free negative — surface the RPC's error
  // message verbatim, it names the item and the shortfall.
  const { error } = await (supabase as any).rpc('rpc_issue_dc_plain_lines', { p_dc_id: id });
  if (error) throw new Error(error.message);
}

// Cancel resolution options.
//  - stockAction: how to handle stock still out against an *issued* DC. Skipped
//    entirely for a draft / not-yet-issued DC (no dc_issue was ever posted).
//  - jobCardStepHandling: what to do with linked job_card_steps (outward_dc_id)
//    that have NOT yet returned material.
export type DcCancelStockAction = 'return_to_free' | 'write_off';
export type DcCancelStepHandling = 'reset' | 'leave';

export interface DcCancelOptions {
  reason: string;
  stockAction?: DcCancelStockAction;       // default 'return_to_free'
  jobCardStepHandling?: DcCancelStepHandling; // default 'reset'
}

/**
 * Cancel a Delivery Challan with full resolution of stock + linked job cards.
 *
 * Mirrors softDeleteDeliveryChallan's reversal pattern: it NEVER deletes the
 * original dc_issue — it posts OFFSETTING ledger entries. This is the cancel
 * path only; the separate soft-delete path is untouched.
 *
 * Order (matches the soft-delete's ledger-first discipline):
 *   guard (abort if any linked step already returned material)
 *     → stock reversals → job-card step updates → status flip last → audit.
 */
export async function cancelDeliveryChallan(id: string, options: DcCancelOptions): Promise<void> {
  const { reason } = options;
  const stockAction: DcCancelStockAction = options.stockAction ?? 'return_to_free';
  const stepHandling: DcCancelStepHandling = options.jobCardStepHandling ?? 'reset';

  // Fetch header/steps up front ONLY for the audit log payload below — the
  // RPC re-derives everything itself server-side and does its own guards.
  const { data: dcHeader } = await supabase
    .from('delivery_challans').select('dc_number, issued_at').eq('id', id).single();
  const wasIssued = !!(dcHeader as any)?.issued_at;
  const { data: stepRows } = await (supabase as any)
    .from('job_card_steps').select('id').eq('outward_dc_id', id);
  const linkedStepsCount = (stepRows ?? []).length;

  // Atomic: legacy-blocker guard, the existing rpc_cancel_dc call for
  // job-card lines, the plain-line stock reversal/write-off loop, job-card
  // step reset, and the status flip — all in one transaction with a row
  // lock. Replaces a client-side loop where stock could already be reversed
  // before a later failure left the DC status stuck at 'issued'. New: a
  // genuine over-return guard (RAISE if outstanding exceeds actual
  // in_process) that didn't exist before. INVENTORY_CONTROL_BLUEPRINT.md
  // Phase 3. p_step_handling is now passed through and the RPC honors it
  // correctly — 'reset' resets non-blocking linked steps to pending,
  // 'leave' skips that update entirely (both verified by dry run on the
  // DB side, closing the gap flagged in the previous commit on this branch).
  const { error } = await (supabase as any).rpc('rpc_cancel_dc_plain_lines', {
    p_dc_id: id,
    p_reason: reason,
    p_stock_action: stockAction,
    p_step_handling: stepHandling,
  });
  if (error) throw new Error(error.message);

  await logAudit('delivery_challan', id, 'cancelled', {
    reason,
    stockAction: wasIssued ? stockAction : 'none (not issued)',
    jobCardStepHandling: linkedStepsCount > 0 ? stepHandling : 'no linked steps',
    linked_steps: linkedStepsCount,
  });
}

async function recalculateDCStatus(dcId: string) {
  const { data: lineItems } = await supabase.from("dc_line_items")
    .select("qty_nos, qty_kg, qty_sft, returned_qty_nos, returned_qty_kg, returned_qty_sft, return_status")
    .eq("dc_id", dcId);
  if (!lineItems) return;
  const items = lineItems as any[];
  let allReturned = true;
  let anyReturned = false;
  for (const item of items) {
    if ((item.qty_nos || 0) - (item.returned_qty_nos || 0) > 0 || (item.qty_kg || 0) - (item.returned_qty_kg || 0) > 0 || (item.qty_sft || 0) - (item.returned_qty_sft || 0) > 0) allReturned = false;
    if ((item.returned_qty_nos || 0) > 0 || (item.returned_qty_kg || 0) > 0 || (item.returned_qty_sft || 0) > 0) anyReturned = true;
  }
  const newStatus = allReturned ? "fully_returned" : anyReturned ? "partially_returned" : "issued";
  // closed_unprocessed is terminal (DB trigger refuses any move out of it) — never recompute it.
  await supabase.from("delivery_challans").update({ status: newStatus } as any).eq("id", dcId).neq("status", "closed_unprocessed");
}

export async function fetchDCStats() {
  const companyId = await getCompanyId();
  if (!companyId) return { totalThisMonth: 0, openDCs: 0, overdueDCs: 0, pendingReturns: 0 };
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().split("T")[0];
  const today = now.toISOString().split("T")[0];
  // Push status filter to the DB. Both 'deleted' (softDeleteDeliveryChallan)
  // and 'cancelled' (cancelDeliveryChallan) are terminal and excluded from
  // every stat below. Matches prior JS-side filter exactly. dc_type is not
  // filtered here — DC stats are aggregate across all DC types (job_work_out,
  // job_work_143, returnable, etc.); the breakdown lives on the list page.
  const { data: allDCs, error } = await supabase
    .from("delivery_challans")
    .select("id, dc_date, status, return_due_date, total_items")
    .neq("status", "deleted")
    .neq("status", "cancelled");
  if (error) throw error;
  const dcs = (allDCs ?? []) as any[];
  const thisMonth = dcs.filter((d) => d.dc_date >= monthStart);
  const open = dcs.filter((d) => ["issued", "partially_returned"].includes(d.status));
  const overdue = dcs.filter((d) => d.return_due_date && d.return_due_date < today && !["fully_returned", "closed_unprocessed"].includes(d.status));
  const pendingReturns = dcs.filter((d) => d.status === "partially_returned");
  return { totalThisMonth: thisMonth.length, openDCs: open.length, overdueDCs: overdue.length, pendingReturns: pendingReturns.length };
}

export type DcDeleteStockAction = 'recalled' | 'immediate_return' | 'write_off';

export async function softDeleteDeliveryChallan(
  id: string,
  options: { deletion_reason?: string; stockAction?: DcDeleteStockAction } = {}
): Promise<void> {
  const { deletion_reason, stockAction } = options;
  // rpc_delete_delivery_challan predates the stage-ledger model and knows
  // nothing about job_card_stage_ledger — it would delete a job-work line
  // (or reverse its stock) without ever posting the reversal the new ledger
  // needs, leaving the job card's position permanently wrong. Refuse rather
  // than silently corrupt it; Cancel (rpc_cancel_dc, wired in
  // cancelDeliveryChallan above) is the correct path for these lines.
  const { count: jobCardLineCount, error: jclErr } = await (supabase as any)
    .from('dc_line_items')
    .select('id', { count: 'exact', head: true })
    .eq('dc_id', id)
    .not('job_card_id', 'is', null);
  if (jclErr) throw jclErr;
  if ((jobCardLineCount ?? 0) > 0) {
    throw new Error(
      'This DC has job-card-linked line(s) and cannot be deleted — use Cancel instead, which correctly reverses them on the job card ledger.'
    );
  }
  // All stock reversal + job-card cleanup now lives in rpc_delete_delivery_challan,
  // which always reverses outstanding stock (no more "delete with no stock
  // handling" silent no-op — that was the bug). 'recalled' / 'immediate_return'
  // both return stock to free; 'write_off' scraps it; omitted → 'return_to_free'.
  const mappedAction = stockAction === 'write_off' ? 'write_off' : 'return_to_free';
  const { error } = await (supabase as any).rpc('rpc_delete_delivery_challan', {
    p_dc_id: id,
    p_deletion_reason: deletion_reason ?? null,
    p_stock_action: mappedAction,
  });
  // Let RPC errors (e.g. the returned-material guard) propagate as-is so the UI
  // can surface them.
  if (error) throw error;
}

export async function fetchProcessSuggestions(): Promise<string[]> {
  const { data, error } = await supabase.from("dc_line_items").select("nature_of_process").not("nature_of_process", "is", null).limit(100);
  if (error) return [];
  const processes = new Set<string>();
  for (const item of (data ?? []) as any[]) {
    if (item.nature_of_process) processes.add(item.nature_of_process);
  }
  return Array.from(processes);
}

export async function fetchBomStagesForItemDC(itemId: string): Promise<import('@/lib/bom-api').BomProcessingStage[]> {
  const companyId = await getCompanyId();
  const { data, error } = await (supabase as any)
    .from('bom_processing_stages')
    .select('*')
    .eq('item_id', itemId)
    .eq('company_id', companyId)
    .order('stage_number', { ascending: true });
  if (error) return [];
  return (data ?? []) as import('@/lib/bom-api').BomProcessingStage[];
}

export async function fetchComponentProcessingLog(
  companyId: string,
  itemId: string
): Promise<ComponentProcessingLog | null> {
  const { data, error } = await (supabase as any)
    .from('component_processing_log')
    .select('*')
    .eq('item_id', itemId)
    .eq('company_id', companyId)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return null;
  return data as ComponentProcessingLog | null;
}

export async function createProcessingLog(
  companyId: string,
  data: Partial<ComponentProcessingLog>
): Promise<ComponentProcessingLog> {
  const { data: row, error } = await (supabase as any)
    .from('component_processing_log')
    .insert({ ...data, company_id: companyId })
    .select()
    .single();
  if (error) throw error;
  return row as ComponentProcessingLog;
}

export async function updateProcessingLog(
  logId: string,
  updates: Partial<ComponentProcessingLog>
): Promise<void> {
  const { error } = await (supabase as any)
    .from('component_processing_log')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', logId);
  if (error) throw error;
}

export async function recordEnhancedReturn(
  lineItemId: string,
  returnData: EnhancedReturnData
): Promise<EnhancedReturnResult> {
  const companyId = await getCompanyId();
  const today = new Date().toISOString().split('T')[0];
  const { data: { user } } = await supabase.auth.getUser();
  const warnings: string[] = [];

  // Fetch line item
  const { data: lineItem, error: liErr } = await (supabase as any)
    .from('dc_line_items')
    .select('id, dc_id, item_code, description, quantity, qty_received, qty_accepted, qty_rejected, rework_cycle, is_rework, stage_number, stage_name')
    .eq('id', lineItemId)
    .single();
  if (liErr) throw liErr;
  const li = lineItem as any;

  const priorReceived = (li.qty_received ?? 0);
  const newTotalReceived = priorReceived + returnData.qty_returning;
  const totalSent = li.quantity ?? 0;
  const newReturnStatus = newTotalReceived >= totalSent ? 'returned' : 'partially_returned';

  // Step 1: Update dc_line_items
  await (supabase as any).from('dc_line_items').update({
    qty_received: newTotalReceived,
    qty_accepted: (li.qty_accepted ?? 0) + returnData.qty_accepted,
    qty_rejected: (li.qty_rejected ?? 0) + returnData.qty_rejected,
    rejection_reason: returnData.rejection_reason ?? null,
    rejection_action: returnData.rejected_action ?? null,
    return_status: newReturnStatus,
  }).eq('id', lineItemId);

  // Step 2: Stock movements for accepted
  const finishedQty = returnData.accepted_action === 'finished_goods'
    ? returnData.qty_accepted
    : returnData.accepted_action === 'split'
    ? (returnData.split_finished_qty ?? 0)
    : 0;

  if (finishedQty > 0 && returnData.item_id) {
    const { data: item } = await (supabase as any)
      .from('items')
      .select('id, item_code, description, current_stock, standard_cost')
      .eq('id', returnData.item_id)
      .single();
    if (item) {
      const rec = item as any;
      await addStockLedgerEntry({
        item_id: rec.id,
        item_code: rec.item_code,
        item_description: rec.description,
        transaction_date: today,
        // 'processing_return' was not in the stock_ledger CHECK constraint;
        // mapped to 'dc_return' (reference is the DC; trigger is recording
        // accepted qty on a DC-driven processing return).
        transaction_type: 'dc_return',
        qty_in: finishedQty,
        qty_out: 0,
        balance_qty: rec.current_stock ?? 0,
        unit_cost: rec.standard_cost ?? 0,
        total_value: finishedQty * (rec.standard_cost ?? 0),
        reference_type: 'delivery_challan',
        reference_id: returnData.dc_id,
        reference_number: returnData.dc_number,
        notes: `Processing return — moved to finished goods: ${returnData.dc_number}`,
        created_by: user?.id ?? null,
        from_state: STOCK_STATE.SUBASSEMBLY_WIP,
        to_state: STOCK_STATE.FREE,
      });
    }
  }

  // Step 3: Stock for rejected — scrap
  if (returnData.rejected_action === 'scrap' && returnData.qty_rejected > 0 && returnData.item_id) {
    const { data: item } = await (supabase as any)
      .from('items')
      .select('id, item_code, description, unit, drawing_number, current_stock, standard_cost')
      .eq('id', returnData.item_id)
      .single();
    if (item) {
      const rec = item as any;
      // scrap_register row — real columns only. Failure is a warning, never a throw,
      // and does not change when the ledger call below runs. Register qty == the
      // ledger qty posted below (both qty_rejected).
      try {
        let recordedBy: string | null = null;
        if (user?.id) {
          const { data: prof } = await (supabase as any)
            .from('profiles').select('display_name, full_name, email').eq('id', user.id).maybeSingle();
          recordedBy = prof?.display_name || prof?.full_name || prof?.email || null;
        }
        const cost = Number(rec.standard_cost ?? 0) || 0;
        const { error: srErr } = await (supabase as any).from('scrap_register').insert({
          company_id: companyId,
          scrap_date: today,
          item_id: returnData.item_id,
          item_code: rec.item_code ?? null,
          item_description: rec.description ?? null,
          drawing_number: rec.drawing_number ?? returnData.drawing_number ?? null,
          qty_scrapped: returnData.qty_rejected,
          unit: rec.unit ?? null,
          scrap_reason: returnData.rejection_reason?.trim() || 'Processing rejection',
          scrap_category: 'process_rejection',
          cost_per_unit: cost,
          total_scrap_value: returnData.qty_rejected * cost,
          disposal_method: 'write_off',
          remarks: `DC return rejection — ${returnData.dc_number}`,
          recorded_by: recordedBy,
        });
        if (srErr) throw srErr;
      } catch (srErr) {
        const msg = (srErr as { message?: string })?.message ?? String(srErr);
        console.error('[DC] scrap_register insert failed (non-fatal):', srErr);
        warnings.push(`scrap register not updated: ${msg}`);
      }
      await addStockLedgerEntry({
        item_id: rec.id,
        item_code: rec.item_code,
        item_description: rec.description,
        transaction_date: today,
        // 'scrap' was not in the stock_ledger CHECK constraint; semantically
        // identical to scrap_write_off.
        transaction_type: 'scrap_write_off',
        qty_in: 0,
        qty_out: returnData.qty_rejected,
        balance_qty: rec.current_stock ?? 0,
        unit_cost: rec.standard_cost ?? 0,
        total_value: returnData.qty_rejected * (rec.standard_cost ?? 0),
        reference_type: 'delivery_challan',
        reference_id: returnData.dc_id,
        reference_number: returnData.dc_number,
        notes: `Scrap from processing rejection: ${returnData.dc_number}`,
        created_by: user?.id ?? null,
        from_state: STOCK_STATE.IN_PROCESS,
        to_state: STOCK_STATE.SCRAPPED,
      });
    }
  }

  // Step 4: Update component_processing_log
  if (returnData.item_id) {
    const existingLog = await fetchComponentProcessingLog(companyId, returnData.item_id);
    let newStatus = 'stage_complete';
    if (returnData.accepted_action === 'finished_goods') newStatus = 'finished_goods';
    else if (returnData.rejected_action === 'rework_same_vendor' || returnData.rejected_action === 'rework_different_vendor') newStatus = 'rework_at_vendor';

    const currentStage = returnData.current_stage_number ?? 1;
    const totalStages = returnData.bom_stages.length || 1;

    if (existingLog) {
      await updateProcessingLog(existingLog.id, {
        accepted_qty: (existingLog.accepted_qty ?? 0) + returnData.qty_accepted,
        rejected_qty: (existingLog.rejected_qty ?? 0) + returnData.qty_rejected,
        current_status: newStatus,
        current_stage: newStatus === 'finished_goods' ? totalStages : currentStage,
        total_stages: totalStages,
        last_dc_id: returnData.dc_id,
        last_return_date: today,
      });
    } else {
      await createProcessingLog(companyId, {
        item_id: returnData.item_id,
        drawing_number: returnData.drawing_number,
        total_qty: li.quantity ?? 0,
        accepted_qty: returnData.qty_accepted,
        rejected_qty: returnData.qty_rejected,
        scrapped_qty: returnData.rejected_action === 'scrap' ? returnData.qty_rejected : 0,
        current_stage: newStatus === 'finished_goods' ? totalStages : currentStage,
        total_stages: totalStages,
        current_status: newStatus,
        last_dc_id: returnData.dc_id,
        last_return_date: today,
      });
    }
  }

  // Step 5: Recalculate DC status
  await recalculateDCStatus(returnData.dc_id);

  // Step 6: Build prefill data for next DC or rework DC
  const result: EnhancedReturnResult = { nextDCPrefill: null, reworkDCPrefill: null, warnings };

  const baseLineItem = {
    item_code: li.item_code ?? '',
    description: li.description ?? '',
    drawing_number: returnData.drawing_number ?? '',
    parent_dc_line_id: lineItemId,
  };

  if (returnData.accepted_action === 'next_stage' || (returnData.accepted_action === 'split' && (returnData.split_next_stage_qty ?? 0) > 0)) {
    const nextStageQty = returnData.accepted_action === 'split'
      ? (returnData.split_next_stage_qty ?? 0)
      : returnData.qty_accepted;
    const currentStageIdx = returnData.bom_stages.findIndex(s => s.stage_number === returnData.current_stage_number);
    const nextStage = currentStageIdx >= 0 && currentStageIdx < returnData.bom_stages.length - 1
      ? returnData.bom_stages[currentStageIdx + 1]
      : null;
    if (nextStage) {
      const dueDate = new Date();
      dueDate.setDate(dueDate.getDate() + (nextStage.expected_days ?? 7));
      result.nextDCPrefill = {
        dc_type: 'job_work_out',
        party_id: nextStage.vendor_id ?? null,
        party_name: nextStage.vendor_name ?? null,
        return_before_date: dueDate.toISOString().split('T')[0],
        line_items: [{
          ...baseLineItem,
          quantity: nextStageQty,
          nature_of_process: nextStage.process_name,
          stage_number: nextStage.stage_number,
          stage_name: nextStage.stage_name,
          is_rework: false,
          rework_cycle: 1,
        }],
      };
    }
  }

  if (returnData.rejected_action === 'rework_same_vendor' || returnData.rejected_action === 'rework_different_vendor') {
    const reworkVendorId = returnData.rejected_action === 'rework_different_vendor'
      ? (returnData.rejected_vendor_id ?? null)
      : null;
    const reworkVendorName = returnData.rejected_action === 'rework_different_vendor'
      ? (returnData.rejected_vendor_name ?? null)
      : null;
    const currentStage = returnData.bom_stages.find(s => s.stage_number === returnData.current_stage_number);
    const dueDate = new Date();
    dueDate.setDate(dueDate.getDate() + (currentStage?.expected_days ?? 7));
    result.reworkDCPrefill = {
      dc_type: 'job_work_out',
      party_id: reworkVendorId,
      party_name: reworkVendorName,
      return_before_date: dueDate.toISOString().split('T')[0],
      line_items: [{
        ...baseLineItem,
        quantity: returnData.qty_rejected,
        nature_of_process: currentStage?.process_name ?? '',
        stage_number: returnData.current_stage_number ?? 1,
        stage_name: currentStage?.stage_name ?? '',
        is_rework: true,
        rework_cycle: (returnData.current_rework_cycle ?? 1) + 1,
      }],
    };
  }

  return result;
}

// ─── DC Approval Workflow ─────────────────────────────────────────────────────

// Server-side enforcement: trigger guard_dc_approval_columns() allows only admin, finance
// and purchase_team to set approval columns, and refuses issuing an unapproved DC
// (migration 20261126161930_sec_po_dc_approval_guards).
export async function approveDC(id: string, approvedBy: string): Promise<void> {
  const { error } = await supabase
    .from('delivery_challans')
    .update({ status: 'draft', approved_at: new Date().toISOString(), approved_by: approvedBy } as any)
    .eq('id', id);
  if (error) throw error;
}

export async function rejectDC(id: string, reason: string): Promise<void> {
  const { error } = await supabase
    .from('delivery_challans')
    .update({ status: 'rejected', rejection_reason: reason, rejection_noted: false } as any)
    .eq('id', id);
  if (error) throw error;
}

export async function markDCRejectionNoted(id: string): Promise<void> {
  const { error } = await supabase
    .from('delivery_challans')
    .update({ rejection_noted: true } as any)
    .eq('id', id);
  if (error) throw error;
}

export async function fetchPendingDCApprovalCount(): Promise<number> {
  const companyId = await getCompanyId();
  if (!companyId) return 0;
  const { count, error } = await supabase
    .from('delivery_challans')
    .select('*', { count: 'exact', head: true })
    .eq('company_id', companyId)
    .eq('status', 'pending_approval');
  if (error) return 0;
  return count ?? 0;
}

export async function fetchUnreadDCRejectionCount(): Promise<number> {
  const companyId = await getCompanyId();
  if (!companyId) return 0;
  const { count, error } = await supabase
    .from('delivery_challans')
    .select('*', { count: 'exact', head: true })
    .eq('company_id', companyId)
    .eq('status', 'rejected')
    .eq('rejection_noted', false);
  if (error) return 0;
  return count ?? 0;
}

export interface PendingApprovalDC extends DeliveryChallan {
  line_item_count: number;
}

export async function fetchPendingDCApprovals(): Promise<PendingApprovalDC[]> {
  const companyId = await getCompanyId();
  if (!companyId) return [];
  const { data, error } = await supabase
    .from('delivery_challans')
    .select('*')
    .eq('company_id', companyId)
    .eq('status', 'pending_approval')
    .order('approval_requested_at', { ascending: true });
  if (error) throw error;
  const dcs = (data ?? []) as unknown as DeliveryChallan[];
  if (dcs.length === 0) return [];
  const dcIds = dcs.map((d) => d.id);
  // dc_line_items links to its DC by dc_id (there is no delivery_challan_id
  // column; the old name returned a 400 and every count showed 0).
  const { data: lineItems, error: lineError } = await supabase
    .from('dc_line_items')
    .select('dc_id')
    .eq('company_id', companyId)
    .in('dc_id', dcIds);
  if (lineError) throw lineError;
  const countMap: Record<string, number> = {};
  (lineItems ?? []).forEach((li: any) => {
    countMap[li.dc_id] = (countMap[li.dc_id] ?? 0) + 1;
  });
  return dcs.map((d) => ({ ...d, line_item_count: countMap[d.id] ?? 0 }));
}

export async function fetchDCApprovalHistory(search?: string): Promise<DeliveryChallan[]> {
  const companyId = await getCompanyId();
  if (!companyId) return [];
  let query = supabase
    .from('delivery_challans')
    .select('*')
    .eq('company_id', companyId)
    .not('approval_requested_at', 'is', null)
    .neq('status', 'pending_approval')
    .order('approval_requested_at', { ascending: false });
  if (search?.trim()) {
    const sanitized = sanitizeSearchTerm(search);
    if (sanitized) {
      query = query.or(`dc_number.ilike.%${sanitized}%,party_name.ilike.%${sanitized}%`);
    }
  }
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as unknown as DeliveryChallan[];
}
