import React, { useState, useEffect, useRef } from "react";
import { printWithLightMode } from "@/lib/print-utils";
import { useParams, useNavigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ChevronLeft, Printer, CheckCircle2, Clock, AlertTriangle, Trash2, Plus, PackageCheck, Lock, Info, RotateCcw,
} from "lucide-react";
import { format } from "date-fns";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ITEM_HEADER_PALETTE, ITEM_ROW_ACCENT } from "@/lib/item-accent";
import { QC_INSTRUMENTS } from "@/lib/qc-instruments";
import { formatNumber } from "@/lib/gst-utils";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import {
  fetchGRNWithStages,
  saveQuantitativeStage,
  saveQualityStage,
  softDeleteGRN,
  fetchGRNQCMeasurements,
  saveGRNQCMeasurements,
  saveGRNScrapItems,
  fetchDCReceiptSummary,
  fetchPOReceiptSummary,
  fetchPOConsumedQty,
  getDcLineReceipt,
  fetchDcWeldmentCandidates,
  receiveWeldmentFromDc,
  removeWeldmentLine,
  reverseWeldmentReceipt,
  fetchGrnWeldmentConsumption,
  type QuantitativeLineData,
  type QualitativeLineData,
  type InspectionMethod,
  type NonConformanceType,
  type Disposition,
  type GRNQCMeasurement,
  type GRNLineItem,
  type GRNScrapItem,
  type GrnDeleteStockAction,
} from "@/lib/grn-api";

const DELETION_REASONS_GRN = [
  { value: 'data_entry_error',        label: 'Data entry error' },
  { value: 'duplicate_entry',         label: 'Duplicate entry' },
  { value: 'wrong_vendor',            label: 'Wrong vendor / supplier selected' },
  { value: 'cancelled_by_management', label: 'Cancelled by management' },
  { value: 'other',                   label: 'Other (please specify)' },
];
const COMPLETED_GRN_STAGES_SET = new Set(['quality_done', 'awaiting_store', 'closed']);

// Hide native number-input spinner arrows (CSS only — type/parsing unchanged).
const NO_SPINNER = "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { AuditTimeline } from "@/components/AuditTimeline";
import { logAudit } from "@/lib/audit-api";
import { createNotification } from "@/lib/notifications-api";
import { UNITS } from "@/lib/constants";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useFeatureFlag } from "@/hooks/useFeatureFlag";
import { SafePanel } from "@/components/SafePanel";
import { DocumentFlowPanel } from "@/components/DocumentFlowPanel";
import type { NextStep } from "@/components/DocumentFlowView";
import { getRoleAccess, type AppRole } from "@/lib/role-access";
import { isEditApprover, friendlyEditRequestError } from "@/lib/permissions";
import { fetchGrnConversionOptions, isTransformSelection, type GrnConversionOption } from "@/lib/item-conversions-api";
import { fetchCompanySettings } from "@/lib/settings-api";
import { isFinalBatch } from "@/lib/dc-receipt-utils";
import { GRNFinanceApproval } from "@/components/GRNFinanceApproval";
import { ReverseGrnReturnDialog } from "@/components/ReverseGrnReturnDialog";
import { GrnNcPendingPanel } from "@/components/GrnNcPendingPanel";
import { fetchGrnLineNextActions } from "@/lib/grn-api";
import { getCompanyId } from "@/lib/auth-helpers";

// ── Lookup tables ──────────────────────────────────────────────────────────────

const INSPECTION_METHODS: { value: InspectionMethod; label: string }[] = [
  { value: "100_percent",              label: "100% Inspection" },
  { value: "random_sample",            label: "Random Sample" },
  { value: "visual_only",              label: "Visual Only" },
  { value: "certificate_verification", label: "Certificate Verification" },
];

const NC_TYPES: { value: NonConformanceType; label: string }[] = [
  { value: "dimensional",    label: "Dimensional" },
  { value: "surface_finish", label: "Surface Finish" },
  { value: "material_grade", label: "Material Grade" },
  { value: "functional",     label: "Functional / Performance" },
  { value: "packaging",      label: "Packaging / Labelling" },
  { value: "documentation",  label: "Documentation" },
  { value: "other",          label: "Other" },
];

const DISPOSITIONS: { value: Disposition; label: string }[] = [
  { value: "accept_as_is",       label: "Accept As-Is" },
  { value: "conditional_accept", label: "Conditional Accept" },
  { value: "return_to_vendor",   label: "Reject - Return to Vendor" },
  { value: "scrap",              label: "Reject - Scrap" },
  { value: "rework_our_scope",   label: "Reject - Rework (In-house)" },
];

// ── Stage 1 line state ─────────────────────────────────────────────────────────

interface S1Line {
  id: string;
  item_code: string;
  description: string;
  po_quantity: number;
  pending_quantity: number;
  received_qty: number;
  qty_matched: number;
  condition_on_arrival: string;
  packing_intact: boolean;
  notes: string;
  is_final_grn?: boolean;
  store_confirmed?: boolean;
  store_confirmed_by?: string | null;
  // Product identity check
  product_match: 'yes' | 'partial' | 'no';
  matching_units: number;
  non_matching_units: number;
  mismatch_reason: string;
  mismatch_disposition: string;
  // Jig / mould return confirmation
  jig_confirmed?: boolean;
  jigs_sent?: string | string[] | null;
  unit: string;
  // Alt. Qty / Alt. Unit (optional secondary measurement)
  ordered_qty_2?: number | null;
  unit_2?: string | null;
  received_now_2?: number | null;
  // Carried through so saveStage1 can stamp returned_qty_2 back onto dc_line_items
  dc_line_item_id?: string | null;
  po_line_item_id?: string | null;
  // Current item on the line — editable via the DC conversion picker (Stage 1).
  item_id: string | null;
  // For DC-return GRNs — the job-work stage / process this line was sent out for
  nature_of_process?: string | null;
  // Stage 1 visual rejection by Inward Team — independent of Stage 2 rejection.
  stage1_rejected_qty: number;
  // Live aggregates refetched on mount (excludes this GRN). previously_received
  // here is the live aggregate across prior GRNs for this DC/PO line; the
  // snapshot lives in pending_quantity. prev_accepted is Stage-2 sum.
  prev_received_live: number;
  prev_accepted_live: number;
  // Alt-measure prior received (summary.received_2), for basis='alt' pending.
  prev_received_2: number;
  // Live po_line_items.quantity/quantity_2 (PO-GRN only), patched in by the
  // same refetch effect as prev_received_live. Undefined until that fetch
  // resolves, and always undefined for DC-GRN lines — read sites fall back
  // to the frozen po_quantity/ordered_qty_2 snapshot with `??`.
  ordered_live?: number;
  ordered_2_live?: number | null;
  // PO-GRN only: units of this PO line consumed by earlier GRNs under the DB
  // rule (NC/rejected units excluded). Undefined until fetched (or if the
  // fetch fails) — Pending then falls back to the stricter gross prev_received_live.
  prev_consumed_live?: number;
}

// Derive the Stage 1 editable row buffer from a loaded GRN. Extracted so the
// edit-approval revert path can reset s1Lines to persisted values without
// duplicating the mapping. Pure — depends only on the passed GRN.
function deriveS1Lines(grn: any): S1Line[] {
  // Weldment receipts (is_weldment_receipt) bypass the two-stage quantitative/QC
  // pipeline entirely — rpc_receive_weldment_from_dc already sets their final
  // accepted_qty/rejected_qty in one shot, with no dc_line_item_id and no
  // conforming_qty. Feeding one through Stage 1/2 would corrupt those RPC-set
  // values (Stage 2 save overwrites accepted_qty from conforming_qty) and trip
  // quantity checks that assume a dc_line_item_id. They render in their own
  // "Weldment Receipts" panel instead — see WeldmentLinesPanel below.
  const items = (grn?.line_items ?? []).filter((item: any) => !item.is_weldment_receipt);
  return items.map((item: any) => {
    const a = item as any;
    // Pre-fill priority for "Received Now": persisted → mid-edit → GRNForm entry
    // → full pending. (See grn-api.ts — received_qty is only set once Stage 1 saves.)
    let recv: number;
    if (a.quantitative_verified_at != null) {
      recv = a.received_qty ?? 0;
    } else if (a.received_qty != null && a.received_qty !== 0) {
      recv = a.received_qty;
    } else if (a.receiving_now != null && a.receiving_now !== 0) {
      recv = a.receiving_now;
    } else {
      recv = a.pending_quantity ?? a.po_quantity ?? 0;
    }
    return {
      id:                   item.id ?? "",
      item_code:            a.drawing_number ?? "",
      description:          item.description,
      po_quantity:          item.po_quantity ?? 0,
      pending_quantity:     a.pending_quantity ?? item.po_quantity ?? 0,
      received_qty:         recv,
      qty_matched:          a.qty_matched_qty ?? (typeof a.qty_matched === 'number' ? a.qty_matched : recv),
      condition_on_arrival: a.condition_on_arrival ?? "good",
      packing_intact:       a.packing_intact !== false,
      notes:                a.quantitative_notes ?? "",
      is_final_grn:         a.is_final_grn ?? false,
      store_confirmed:      a.store_confirmed ?? false,
      store_confirmed_by:   a.store_confirmed_by ?? null,
      product_match:        (a.product_match ?? 'yes') as 'yes' | 'partial' | 'no',
      matching_units:       a.matching_units ?? recv,
      non_matching_units:   a.non_matching_units ?? 0,
      mismatch_reason:      a.mismatch_reason ?? "",
      mismatch_disposition: a.mismatch_disposition ?? "",
      jig_confirmed:        a.jig_confirmed ?? false,
      jigs_sent:            (a as any).jigs_sent ?? null,
      unit:                 a.unit ?? "NOS",
      ordered_qty_2:        a.ordered_qty_2 ?? null,
      unit_2:               a.unit_2 ?? null,
      received_now_2:       a.received_now_2 ?? null,
      dc_line_item_id:      a.dc_line_item_id ?? null,
      po_line_item_id:      a.po_line_item_id ?? null,
      item_id:              a.item_id ?? null,
      nature_of_process:    a.nature_of_process ?? null,
      stage1_rejected_qty:  a.stage1_rejected_qty ?? 0,
      // Snapshots; overwritten by the live-aggregate refetch effect.
      prev_received_live:   a.previously_received_qty ?? a.previously_received ?? 0,
      prev_accepted_live:   0,
      prev_received_2:      0,
    };
  });
}

// ── Stage 1 edit-approval diff ────────────────────────────────────────────────
// Treat '', undefined and null as equivalent; compare numbers/bools by value so
// a re-save with no real change files no request.
function eqApprovalVal(a: unknown, b: unknown): boolean {
  const na = a === "" || a === undefined ? null : a;
  const nb = b === "" || b === undefined ? null : b;
  // Booleans first: treat a never-set flag (null, e.g. legacy jig_confirmed) as
  // false, so an explicit false doesn't read as a change.
  if (typeof na === "boolean" || typeof nb === "boolean") return Boolean(na) === Boolean(nb);
  if (na === null && nb === null) return true;
  if (na === null || nb === null) return false;
  if (typeof na === "number" || typeof nb === "number") return Number(na) === Number(nb);
  return String(na) === String(nb);
}

// Build the grn_line_items payload a Stage 1 save WOULD write for this line
// (mirrors saveQuantitativeStage's linePayload in grn-api.ts:1206, minus the
// re-stamped verified_by/at), then return only the columns that differ from the
// persisted row `prev`. Mirror columns travel together so an applied row stays
// internally consistent.
function diffStage1LineForApproval(
  ln: QuantitativeLineData,
  prev: any,
  jigConfirmed: boolean,
): Record<string, unknown> {
  const wouldBe: Record<string, unknown> = {
    received_qty:         ln.received_qty,
    receiving_now:        ln.received_qty,
    qty_matched:          ln.qty_matched >= ln.received_qty,
    qty_matched_qty:      ln.qty_matched,
    condition_on_arrival: ln.condition_on_arrival,
    packing_intact:       ln.packing_intact,
    quantitative_notes:   ln.quantitative_notes ?? null,
    vendor_invoice_ref:   ln.vendor_invoice_ref ?? null,
    product_match:        ln.product_match ?? 'yes',
    matching_units:       ln.matching_units ?? null,
    non_matching_units:   ln.non_matching_units ?? null,
    mismatch_reason:      ln.mismatch_reason ?? null,
    mismatch_disposition: ln.mismatch_disposition ?? null,
    over_receipt_qty:     ln.over_receipt_qty ?? null,
    received_now_2:       ln.received_now_2 ?? null,
    stage1_rejected_qty:  ln.stage1_rejected_qty ?? null,
    // Jig-return confirm is driven by the jigReturnConfirmed Set, not the line —
    // mirror how saveQuantitativeStage writes it (grn-api.ts:1224) so a toggle is
    // captured in the request instead of being silently dropped.
    jig_confirmed:        jigConfirmed,
  };
  // Item conversion (Stage 1 picker): ln carries item_id only when the receiver
  // changed it. Include it + its display columns so a non-approver's conversion
  // during a re-edit is captured in the request, not silently dropped. The guard
  // validates it when the approver applies the change.
  if (ln.item_id !== undefined && ln.item_id !== null) {
    wouldBe.item_id = ln.item_id;
    if (ln.description !== undefined) wouldBe.description = ln.description;
    if (ln.drawing_number !== undefined) wouldBe.drawing_number = ln.drawing_number;
    if (ln.unit !== undefined) wouldBe.unit = ln.unit;
  }
  const changed: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(wouldBe)) {
    if (!eqApprovalVal(v, prev?.[k])) changed[k] = v;
  }
  if ('received_qty' in changed || 'receiving_now' in changed) {
    changed.received_qty = wouldBe.received_qty;
    changed.receiving_now = wouldBe.receiving_now;
  }
  if ('qty_matched' in changed || 'qty_matched_qty' in changed) {
    changed.qty_matched = wouldBe.qty_matched;
    changed.qty_matched_qty = wouldBe.qty_matched_qty;
  }
  return changed;
}

// Normalise jigs_sent which may be a string or a JSON array (JSONB column)
function parseJigsSent(val: string | string[] | null | undefined): string | null {
  if (!val) return null;
  if (Array.isArray(val)) return val.join(', ');
  return val;
}

// Pending against CURRENT truth: live ordered qty (refreshed on mount for
// PO-GRN lines; falls back to the frozen snapshot for DC-GRN lines, which
// have no PO to refresh from) minus what prior GRNs already received. Every
// "how much is left on this line" check uses this instead of the frozen
// grn_line_items.pending_quantity snapshot, which never moves after a PO edit.
function s1LivePending(l: S1Line): number {
  return (l.ordered_live ?? l.po_quantity) - (l.prev_consumed_live ?? l.prev_received_live);
}

// Is the current receipt closing out this line? Uses live pending (see
// s1LivePending) rather than the frozen pending_quantity, so a PO qty raised
// after this GRN was created doesn't stick with a stale close-out point.
// received_qty is the operator's live input. Reuses the DC-receipt utility —
// single source of truth shared with GRNForm.
function isS1LineFinalBatch(l: S1Line): boolean {
  return isFinalBatch(
    { po_quantity: s1LivePending(l), previously_received: 0 },
    l.received_qty,
    l.stage1_rejected_qty ?? 0,
  );
}

// ── QC Measurement row state ───────────────────────────────────────────────────

interface QCRow {
  // link back to line item
  lineItemId: string;
  // the measurement
  sl_no: number;
  characteristic: string;
  specification: string;
  qty_checked: string;
  sample_1: string;
  sample_2: string;
  sample_3: string;
  sample_4: string;
  sample_5: string;
  conforming_qty: string;
  // PART C: alt (secondary-UOM) conforming qty per row. Opt-in; "" by default.
  conforming_qty_2: string;
  non_conforming_qty: string;
  measuring_instrument: string;
}

// ── NC Summary per item ────────────────────────────────────────────────────────

interface NCSummary {
  lineItemId: string;
  qty_inspected: number;
  conforming_qty: number;
  non_conforming_qty: number;
  disposition: Disposition | '';
  qc_notes?: string;
  // Alt. Qty accepted (optional secondary measurement, e.g. KG alongside NOS).
  accepted_qty_2?: number | null;
}

// ── Stage Progress Bar ─────────────────────────────────────────────────────────

function StageProgress({ stage }: { stage: string }) {
  const steps = [
    {
      key: "receipt",
      label: "Goods Receipt",
      done: ["quality_pending", "quality_done", "closed"].includes(stage),
      active: ["draft", "quantitative_pending", "quantitative_done"].includes(stage),
    },
    {
      key: "quality",
      label: "Quality Inspection",
      done: ["quality_done", "closed"].includes(stage),
      active: stage === "quality_pending",
    },
    {
      key: "closed",
      label: "Closed",
      done: stage === "closed",
      active: false,
    },
  ];
  return (
    <div className="flex items-center">
      {steps.map((s, i) => (
        <div key={s.key} className="flex items-center">
          <div className="flex flex-col items-center">
            <div className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold ${
              s.done ? "bg-blue-600 text-white" : s.active ? "bg-blue-100 text-blue-700 border-2 border-blue-500" : "bg-slate-100 text-slate-400 border-2 border-slate-200"
            }`}>
              {s.done ? <CheckCircle2 className="h-4 w-4" /> : s.active ? <Clock className="h-3.5 w-3.5" /> : <span>{i + 1}</span>}
            </div>
            <span className={`text-[10px] mt-1 font-medium whitespace-nowrap ${s.done ? "text-blue-700" : s.active ? "text-blue-600" : "text-slate-400"}`}>
              {s.label}
            </span>
          </div>
          {i < steps.length - 1 && (
            <div className={`h-0.5 w-12 mb-3.5 mx-1 ${s.done ? "bg-blue-400" : "bg-slate-200"}`} />
          )}
        </div>
      ))}
    </div>
  );
}

// ── Verdict Badge ──────────────────────────────────────────────────────────────

function VerdictBadge({ verdict }: { verdict: string | null | undefined }) {
  if (!verdict) return null;
  const map: Record<string, { label: string; cls: string }> = {
    fully_accepted:         { label: "✓ Fully Accepted",     cls: "bg-green-100 text-green-800 border border-green-300" },
    conditionally_accepted: { label: "⚠ Conditional Accept", cls: "bg-amber-100 text-amber-800 border border-amber-300" },
    partially_returned:     { label: "↩ Partially Returned", cls: "bg-amber-100 text-amber-800 border border-amber-300" },
    returned:               { label: "✗ Returned to Vendor", cls: "bg-red-100 text-red-800 border border-red-300" },
  };
  const cfg = map[verdict] ?? { label: verdict, cls: "bg-slate-100 text-slate-700 border border-slate-200" };
  return (
    <span className={`inline-block px-3 py-1 rounded-full text-sm font-semibold ${cfg.cls}`}>
      {cfg.label}
    </span>
  );
}

// ── Live item master text for GRN lines ───────────────────────────────────────
// grn_line_items.description / drawing_number are copies taken from the DC/PO
// line when the GRN was created, so a later correction in the item master never
// reached the screen. The tables below show the linked item's CURRENT master
// code + description instead (display only — nothing here is saved back), and
// fall back to the stored text when the line has no item or the lookup hasn't
// resolved. The stored document text stays available on hover when it differs.
type ItemMasterText = { item_code: string | null; description: string | null };

function lineDisplayText(
  line: { item_id: string | null; item_code: string; description: string },
  itemMaster?: Map<string, ItemMasterText>,
): { code: string; description: string; documentText: string | null } {
  const m = line.item_id ? itemMaster?.get(line.item_id) : undefined;
  const code = (m?.item_code ?? "").trim() || line.item_code;
  const description = (m?.description ?? "").trim() || line.description;
  const norm = (v: string | null | undefined) => (v ?? "").replace(/\s+/g, " ").trim().toUpperCase();
  const differs = norm(code) !== norm(line.item_code) || norm(description) !== norm(line.description);
  const documentText = differs
    ? `On document: ${[line.item_code, line.description].filter(Boolean).join(" — ")}`
    : null;
  return { code, description, documentText };
}

// ── Stage 1 — editable table ───────────────────────────────────────────────────

function Stage1Table({
  lines,
  onChange,
  disabled = false,
  overQtyIds = [],
  withinToleranceIds = [],
  tolerancePct = 0,
  conversionOptions = {},
  onConvertItem,
  transformLineIds = [],
  itemMaster,
}: {
  itemMaster?: Map<string, ItemMasterText>;
  lines: S1Line[];
  onChange: (idx: number, field: keyof S1Line, value: unknown) => void;
  disabled?: boolean;
  overQtyIds?: string[];
  withinToleranceIds?: string[];
  tolerancePct?: number;
  conversionOptions?: Record<string, GrnConversionOption[]>;
  onConvertItem?: (idx: number, opt: GrnConversionOption) => void;
  // Lines whose current item is a 'transform' target of their DC line — received
  // qty is an output count, so pending/over-receipt vs the DC qty does not apply.
  transformLineIds?: string[];
}) {
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200">
      <table className="w-full text-sm border-collapse">
        <thead>
          <tr className="bg-slate-50/70 text-xs text-slate-500 border-b border-slate-200">
            <th className="text-right px-3 py-2.5 font-medium w-8">#</th>
            <th className="text-left px-3 py-2.5 font-medium">Item code</th>
            <th className="text-left px-3 py-2.5 font-medium">Description</th>
            <th className="text-right px-3 py-2.5 font-medium w-20">Ordered</th>
            <th className="text-right px-3 py-2.5 font-medium w-20">Prev rcvd</th>
            <th className="text-right px-3 py-2.5 font-medium w-20">Prev accepted</th>
            <th className="text-right px-3 py-2.5 font-medium w-28">Received now *</th>
            <th className="text-right px-3 py-2.5 font-medium w-24">Rejected now</th>
            <th className="text-right px-3 py-2.5 font-medium w-20">Pending</th>
            <th className="text-right px-3 py-2.5 font-medium w-28" title="Matching / Not matched">Match / not</th>
            <th className="text-center px-3 py-2.5 font-medium w-32">Condition</th>
            <th className="text-center px-3 py-2.5 font-medium w-20">Packing</th>
            <th className="text-left px-3 py-2.5 font-medium">Notes</th>
            <th className="text-center px-3 py-2.5 font-medium w-28">Product identity</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {lines.map((line, idx) => {
            const isOverQty = overQtyIds.includes(line.id);
            const isWithinTolerance = withinToleranceIds.includes(line.id);
            const unit = line.unit || "NOS";
            // Reactive Pending = Ordered − Prev Received − Receiving Now.
            // Allowed to go negative; over-receipt warning row surfaces it.
            // Rejected Now does NOT subtract — rejected units were physically received.
            const livePending = s1LivePending(line);
            const pending = livePending - line.received_qty;
            const isTransform = transformLineIds.includes(line.id);
            const overReceipt = !isTransform && pending < 0;
            const overReceiptBy = overReceipt ? Math.abs(pending) : 0;
            const nonMatching = Math.max(0, line.received_qty - line.matching_units);
            const showSubRow = line.received_qty > 0 && nonMatching > 0;
            const altOrdered = Number(line.ordered_2_live ?? line.ordered_qty_2 ?? 0);
            const altUnit = line.unit_2 || "";
            // Only surface the alt-qty row when it carries a unit. ordered_qty_2
            // is often set with a NULL unit_2 (PO alt-unit not captured), which
            // would otherwise render a bare, unit-less count. Unit-presence gate
            // only — independent of acceptance_basis.
            const showAltRow = altOrdered > 0 && altUnit.trim() !== "";

            const rowBg = line.received_qty > 0 && line.matching_units === 0
              ? "bg-red-50"
              : nonMatching > 0
              ? "bg-amber-50"
              : isOverQty
              ? "bg-red-50/60"
              : isWithinTolerance
              ? "bg-amber-50/50"
              : "bg-white hover:bg-slate-50/40";
            // Per-item colour cue — left accent only (row bg stays semantic).
            const rowAccent = ITEM_ROW_ACCENT[idx % ITEM_ROW_ACCENT.length];

            return (
              <React.Fragment key={line.id}>
                <tr className={`transition-colors border-l-4 ${rowAccent} ${rowBg}`}>
                  <td className="px-3 py-2 text-slate-400 text-xs">{idx + 1}</td>
                  <td className="px-3 py-2 font-mono text-xs text-slate-500">{lineDisplayText(line, itemMaster).code || "—"}</td>
                  <td className="px-3 py-2 font-medium text-slate-800 dark:text-slate-100 min-w-[220px] max-w-[300px]">
                    <span
                      className="block line-clamp-2 leading-snug whitespace-normal break-words"
                      title={lineDisplayText(line, itemMaster).documentText ?? lineDisplayText(line, itemMaster).description}
                    >
                      {lineDisplayText(line, itemMaster).description}
                    </span>
                    {line.nature_of_process && (
                      <p className="text-xs text-muted-foreground mt-0.5 truncate" title={line.nature_of_process}>
                        Process: {line.nature_of_process}
                      </p>
                    )}
                    {/* DC conversion picker — only when the DC line has approved
                        conversion targets. Default = item as issued (inert). */}
                    {(() => {
                      const opts = line.dc_line_item_id ? conversionOptions[line.dc_line_item_id] : undefined;
                      if (!opts || opts.length <= 1) return null;
                      return (
                        <select
                          className="mt-1 w-full text-xs border border-slate-300 rounded px-1 py-0.5 bg-white text-slate-700 disabled:opacity-60"
                          value={line.item_id ?? ""}
                          disabled={disabled}
                          title="Received item (only approved conversions of the DC-issued item are allowed)"
                          onChange={(e) => {
                            const opt = opts.find((o) => o.item_id === e.target.value);
                            if (opt) onConvertItem?.(idx, opt);
                          }}
                        >
                          {opts.map((o) => (
                            <option key={o.item_id} value={o.item_id}>
                              {o.isOriginal ? `${o.label} (as issued)` : o.label}
                            </option>
                          ))}
                        </select>
                      );
                    })()}
                    {isTransform && (
                      <p className="mt-1 text-[11px] text-indigo-700">
                        Converted at job worker — sent qty will be marked consumed on store confirm.
                      </p>
                    )}
                  </td>

                  {/* Ordered — with muted unit suffix */}
                  <td className="px-3 py-2 text-right tabular-nums text-slate-500">
                    <span className="font-mono">{formatNumber(line.ordered_live ?? line.po_quantity)}</span>
                    <span className="text-xs text-muted-foreground ml-1">{unit}</span>
                  </td>

                  {/* Prev Received — live aggregate, excludes this GRN */}
                  <td className="px-3 py-2 text-right tabular-nums text-slate-400">
                    <span className="font-mono">{formatNumber(line.prev_received_live)}</span>
                  </td>

                  {/* Prev Accepted — live aggregate of Stage 2 accepted_qty */}
                  <td className="px-3 py-2 text-right tabular-nums text-slate-400">
                    <span className="font-mono">{formatNumber(line.prev_accepted_live)}</span>
                  </td>

                  {/* Received Now — input + muted unit suffix */}
                  <td className="px-3 py-2">
                    <div className="flex items-center justify-end gap-1.5">
                      <input
                        type="number"
                        className={`w-20 text-right border border-slate-200 rounded px-2 py-1 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-400 focus:border-transparent ${NO_SPINNER}`}
                        value={line.received_qty || ""}
                        min={0}
                        disabled={disabled}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          // Default to full match; user can adjust Matching Units column
                          onChange(idx, "received_qty", v);
                          onChange(idx, "matching_units", v);
                          onChange(idx, "qty_matched", v);
                          onChange(idx, "non_matching_units", 0);
                          onChange(idx, "product_match", "yes");
                          onChange(idx, "mismatch_reason", "");
                          onChange(idx, "mismatch_disposition", "");
                        }}
                      />
                      <span className="text-xs text-muted-foreground ml-1 shrink-0">{unit}</span>
                      {(isOverQty || isWithinTolerance) && <span className={`text-xs shrink-0 ${isOverQty ? "text-red-500" : "text-amber-500"}`}>⚠</span>}
                    </div>
                    {isOverQty && (
                      <p className="text-xs text-red-600 mt-0.5 text-right font-medium">
                        Exceeds max {tolerancePct > 0 ? `(${formatNumber(livePending + Math.floor(livePending * tolerancePct / 100))} ${unit})` : `(${formatNumber(livePending)} ${unit})`}
                      </p>
                    )}
                    {isWithinTolerance && !isOverQty && (
                      <p className="text-xs text-amber-700 mt-0.5 text-right">
                        +{formatNumber((line.received_qty ?? 0) - livePending)} over PO · within {tolerancePct}% tolerance
                      </p>
                    )}
                  </td>

                  {/* Rejected Now — Stage 1 visual rejection input */}
                  <td className="px-3 py-2">
                    <input
                      type="number"
                      className={`w-20 text-right border border-slate-200 rounded px-2 py-1 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-400 focus:border-transparent ${NO_SPINNER}`}
                      value={line.stage1_rejected_qty || ""}
                      min={0}
                      disabled={disabled}
                      onChange={(e) => {
                        const v = Math.max(0, Number(e.target.value));
                        onChange(idx, "stage1_rejected_qty", v);
                      }}
                    />
                  </td>

                  {/* Pending — reactive Ordered − Prev Rcvd − Receiving Now */}
                  <td className={`px-3 py-2 text-right tabular-nums font-mono font-medium ${overReceipt ? "text-red-600" : "text-slate-400"}`}>
                    {isTransform ? (
                      <span title="Output of a conversion — not bounded by the DC qty">—</span>
                    ) : (
                      <>
                        <span>{formatNumber(pending)}</span>
                        <span className="text-xs text-muted-foreground ml-1 font-sans font-normal">{unit}</span>
                      </>
                    )}
                  </td>

                  {/* Match / Not Matched — collapsed cell with inline edit + breakdown */}
                  <td className="px-3 py-2"
                      title={`Matching: ${line.matching_units} · Not matched: ${nonMatching}`}>
                    <div className="flex items-center justify-end gap-1">
                      <input
                        type="number"
                        className={`w-14 text-right border border-slate-200 rounded px-1.5 py-1 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-400 focus:border-transparent ${NO_SPINNER}`}
                        value={line.received_qty === 0 ? "" : line.matching_units}
                        min={0}
                        max={line.received_qty}
                        disabled={disabled}
                        onChange={(e) => {
                          const v = Math.max(0, Math.min(line.received_qty, Number(e.target.value)));
                          const nm = Math.max(0, line.received_qty - v);
                          const pm: "yes" | "partial" | "no" =
                            v >= line.received_qty ? "yes" : v > 0 ? "partial" : "no";
                          onChange(idx, "matching_units", v);
                          onChange(idx, "qty_matched", v);
                          onChange(idx, "non_matching_units", nm);
                          onChange(idx, "product_match", pm);
                          if (pm === "yes") {
                            onChange(idx, "mismatch_reason", "");
                            onChange(idx, "mismatch_disposition", "");
                          }
                        }}
                      />
                      <span className="text-xs text-slate-400">/</span>
                      <span className={`text-sm font-mono tabular-nums ${nonMatching > 0 ? "text-red-500 font-semibold" : "text-slate-300"}`}>
                        {nonMatching > 0 ? nonMatching : "—"}
                      </span>
                    </div>
                  </td>

                  {/* Condition */}
                  <td className="px-3 py-2">
                    <select
                      className="w-full border border-slate-200 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-400"
                      value={line.condition_on_arrival}
                      disabled={disabled}
                      onChange={(e) => onChange(idx, "condition_on_arrival", e.target.value)}
                    >
                      <option value="good">Good</option>
                      <option value="damaged">Damaged</option>
                      <option value="short_delivery">Short Delivery</option>
                    </select>
                  </td>

                  {/* Packing OK */}
                  <td className="px-3 py-2 text-center">
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => onChange(idx, "packing_intact", !line.packing_intact)}
                      className={`px-2 py-0.5 rounded-full text-xs font-medium border transition-colors ${
                        line.packing_intact ? "bg-green-50 text-green-700 border-green-200" : "bg-red-50 text-red-700 border-red-200"
                      }`}
                    >
                      {line.packing_intact ? "Yes" : "No"}
                    </button>
                  </td>

                  {/* Notes */}
                  <td className="px-3 py-2">
                    <Input
                      type="text"
                      className="h-8 text-xs min-w-[140px]"
                      value={line.notes}
                      disabled={disabled}
                      onChange={(e) => onChange(idx, "notes", e.target.value)}
                      placeholder="Optional…"
                    />
                  </td>

                  {/* Product Identity — auto badge derived from matching_units */}
                  <td className="px-3 py-2 text-center">
                    {line.received_qty === 0 ? (
                      <span className="text-[10px] text-slate-400">—</span>
                    ) : line.matching_units >= line.received_qty ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold bg-green-50 text-green-700 border-green-200">
                        Full Match
                      </span>
                    ) : line.matching_units > 0 ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold bg-amber-50 text-amber-700 border-amber-200">
                        Partial
                      </span>
                    ) : (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold bg-red-50 text-red-700 border-red-200">
                        Full Reject
                      </span>
                    )}
                  </td>
                </tr>

                {/* Over-receipt warning row — Pending < 0 (received exceeds ordered minus prior) */}
                {overReceipt && (
                  <tr className="bg-red-50/70">
                    <td colSpan={14} className="px-4 py-1.5 text-xs text-red-700">
                      <AlertTriangle className="h-3.5 w-3.5 inline-block mr-1.5 -mt-0.5" />
                      Over-receipt by {overReceiptBy} units — please reach out to the purchase team to edit the ordered quantities to match the additional quantities.
                    </td>
                  </tr>
                )}

                {/* Alt-qty sub-row — appears only when the linked PO/DC line has Alt. Qty set */}
                {showAltRow && (
                  <tr className="bg-indigo-50/40 dark:bg-indigo-950/20">
                    <td colSpan={14} className="px-4 py-2">
                      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
                        <div className="text-slate-600 dark:text-slate-300">
                          <span className="font-semibold uppercase tracking-wide text-[11px] text-indigo-600 dark:text-indigo-400 mr-2">Alt. Qty Ordered</span>
                          <span className="font-mono text-sm font-semibold text-slate-800 dark:text-slate-100">{altOrdered}</span>
                          {altUnit && <span className="text-muted-foreground ml-1">{altUnit}</span>}
                        </div>
                        <label className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                          <span className="font-semibold uppercase tracking-wide text-[11px] text-indigo-600 dark:text-indigo-400">Alt. Qty Receiving Now</span>
                          <input
                            type="number"
                            className={`w-24 text-right border border-slate-200 dark:border-white/20 dark:bg-[#0a0e1a] dark:text-slate-100 rounded px-2 py-1 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-400 focus:border-transparent ${NO_SPINNER}`}
                            value={line.received_now_2 ?? ""}
                            min={0}
                            max={altOrdered}
                            disabled={disabled}
                            placeholder="—"
                            onChange={(e) => {
                              const raw = e.target.value;
                              const v = raw === "" ? null : Math.max(0, Math.min(altOrdered, Number(raw)));
                              onChange(idx, "received_now_2", v);
                            }}
                          />
                          {altUnit && <span className="text-muted-foreground">{altUnit}</span>}
                        </label>
                        <div className="text-slate-600 dark:text-slate-300">
                          <span className="font-semibold uppercase tracking-wide text-[11px] text-indigo-600 dark:text-indigo-400 mr-2">Alt. Qty Pending</span>
                          <span className="font-mono text-sm font-semibold text-slate-800 dark:text-slate-100">{formatNumber(altOrdered - (line.prev_received_2 ?? 0) - (line.received_now_2 ?? 0))}</span>
                          {altUnit && <span className="text-muted-foreground ml-1">{altUnit}</span>}
                        </div>
                      </div>
                    </td>
                  </tr>
                )}

                {/* Sub-row — appears only when non-matching units > 0 */}
                {showSubRow && (
                  <tr className={line.matching_units === 0 ? "bg-red-50/80" : "bg-amber-50/80"}>
                    <td colSpan={14} className="px-4 py-3">
                      <div className="flex flex-wrap gap-4 items-start">
                        {line.matching_units === 0 && (
                          <p className="w-full text-xs font-semibold text-red-700">
                            No units will proceed to QC. GRN will close at Stage 1.
                          </p>
                        )}
                        <div className="flex flex-col gap-1 flex-1 min-w-[200px]">
                          <label className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">
                            Mismatch Reason
                          </label>
                          <input
                            type="text"
                            className="w-full border border-slate-200 rounded px-2 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-400"
                            value={line.mismatch_reason}
                            disabled={disabled}
                            placeholder="e.g. Wrong grade, different specification"
                            onChange={(e) => onChange(idx, "mismatch_reason", e.target.value)}
                          />
                        </div>
                        <div className="flex flex-col gap-1 min-w-[220px]">
                          <label className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">
                            Disposition for Non-Matching Units
                          </label>
                          <select
                            className="w-full border border-slate-200 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-400"
                            value={line.mismatch_disposition}
                            disabled={disabled}
                            onChange={(e) => onChange(idx, "mismatch_disposition", e.target.value)}
                          >
                            <option value="">Select…</option>
                            <option value="return_to_vendor">Return to Vendor</option>
                            <option value="accept_as_is">Accept As-Is</option>
                            <option value="conditional_accept">Conditional Accept</option>
                            <option value="scrap">Scrap</option>
                            <option value="rework_our_scope">Rework (Our Scope)</option>
                          </select>
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ── Stage 1 — read-only table ──────────────────────────────────────────────────

function Stage1ReadOnly({
  lines, isDcGrn, jobCardIdByDcLine, onReverse, itemMaster,
}: {
  itemMaster?: Map<string, ItemMasterText>;
  lines: S1Line[];
  isDcGrn?: boolean;
  jobCardIdByDcLine?: Map<string, string>;
  onReverse?: (line: S1Line) => void;
}) {
  const isJobCardLine = (l: S1Line) => !!(l.dc_line_item_id && jobCardIdByDcLine?.has(l.dc_line_item_id));
  // Target rule (Sep 2026): every line routes through store confirmation now,
  // final or not, so is_final_grn no longer gates whether the column shows.
  const hasStoreTracking = lines.length > 0;
  const hasJigData = isDcGrn && lines.some(l => l.jig_confirmed === true);
  // Where part of a line was already used (DC / work order / RM conversion /
  // job card) straight off the GRN — explains a Store qty below the GRN qty.
  const lineIds = lines.map((l) => l.id).filter(Boolean);
  const { data: nextActions } = useQuery({
    queryKey: ["grn-line-next-actions", lineIds.join(",")],
    queryFn: async () => {
      const companyId = await getCompanyId();
      return companyId ? fetchGrnLineNextActions(lineIds, companyId) : [];
    },
    enabled: hasStoreTracking && lineIds.length > 0,
    staleTime: 30_000,
  });
  const nextActionById = new Map((nextActions ?? []).map((a) => [a.grn_line_item_id, a]));
  return (
    <div className="overflow-x-auto rounded-lg border border-blue-100">
      <table className="w-full text-sm border-collapse">
        <thead>
          <tr className="bg-blue-50 text-xs text-slate-600 uppercase tracking-wide">
            <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-left w-8">#</th>
            <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-left">Item Code</th>
            <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-left">Description</th>
            <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-right">Ordered</th>
            <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-right">Received</th>
            <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-right">Matched</th>
            <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-right">Not Matched</th>
            <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-center">Condition</th>
            <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-center">Packing</th>
            <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-left">Notes</th>
            {hasStoreTracking && <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-center">Store</th>}
            {hasJigData && <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-center">Jig</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-blue-50">
          {lines.map((l, idx) => {
            const hasMismatch = l.non_matching_units > 0;
            return (
              <React.Fragment key={l.id}>
                <tr className={l.received_qty !== (l.ordered_live ?? l.po_quantity) ? "bg-yellow-50/40" : "bg-white"}>
                  <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-left">{idx + 1}</td>
                  <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-left font-mono text-xs text-slate-500">{lineDisplayText(l, itemMaster).code || "—"}</td>
                  <td
                    className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-left font-medium text-slate-800"
                    title={lineDisplayText(l, itemMaster).documentText ?? undefined}
                  >
                    {lineDisplayText(l, itemMaster).description}
                    {l.nature_of_process && (
                      <p className="text-xs text-muted-foreground mt-0.5">Process: {l.nature_of_process}</p>
                    )}
                  </td>
                  <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-right tabular-nums font-mono text-slate-500">{formatNumber(l.ordered_live ?? l.po_quantity ?? 0)}</td>
                  <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-right tabular-nums font-mono font-semibold text-slate-800">{formatNumber(l.received_qty ?? 0)}</td>
                  <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-right tabular-nums font-mono">
                    {formatNumber(l.qty_matched ?? 0)}
                    {l.qty_matched >= l.received_qty ? <span className="ml-1 text-green-600">✓</span> : null}
                  </td>
                  <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-right tabular-nums font-mono">
                    {l.received_qty - l.qty_matched > 0 ? (
                      <span className="text-amber-600 font-semibold">{formatNumber((l.received_qty ?? 0) - (l.qty_matched ?? 0))}</span>
                    ) : <span className="text-slate-300">—</span>}
                  </td>
                  <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-center text-xs capitalize">{(l.condition_on_arrival || "good").replace(/_/g, " ")}</td>
                  <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-center text-xs">{l.packing_intact ? "✓" : "✗"}</td>
                  <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-left text-xs text-slate-500">{l.notes || "—"}</td>
                  {hasStoreTracking && (
                    <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-center text-xs">
                      {l.store_confirmed ? (
                        <span className="inline-flex items-center gap-1 text-green-700 font-medium">
                          ✓ {l.store_confirmed_by ? <span className="font-normal text-slate-500">{l.store_confirmed_by}</span> : null}
                          {/* Backward path — corrective action, not common; a
                              small icon is enough, no prominent placement. */}
                          {isJobCardLine(l) && onReverse && (
                            <button
                              type="button"
                              title="Reverse this return"
                              onClick={() => onReverse(l)}
                              className="ml-1 text-slate-400 hover:text-red-600"
                            >
                              <RotateCcw className="h-3 w-3" />
                            </button>
                          )}
                        </span>
                      ) : (
                        (() => {
                          const na = nextActionById.get(l.id);
                          const drawn = Number(na?.drawn_qty ?? 0);
                          if (na?.next_action === "issued_on_dc") {
                            return <span className="text-slate-500 italic">{na.action_label}</span>;
                          }
                          return (
                            <span className="inline-flex flex-col items-center gap-0.5">
                              <span className="inline-flex items-center gap-1 text-amber-600 font-medium">⏳ Awaiting</span>
                              {na?.route_finished === false && na.route_next_process && (
                                <span className="text-[11px] font-medium text-red-700 leading-snug max-w-[180px]">
                                  Not finished — next: {na.route_next_process}. Send on DC; not for assembly.
                                </span>
                              )}
                              {drawn > 0 && na && (
                                <span className="text-[11px] font-normal text-amber-700 leading-snug max-w-[180px]">
                                  {formatNumber(Number(na.held_available))} on GRN · {formatNumber(drawn)} used on {na.drawn_on}
                                </span>
                              )}
                            </span>
                          );
                        })()
                      )}
                    </td>
                  )}
                  {hasJigData && (
                    <td className="px-3 py-2 text-sm border-b border-slate-100 text-center text-xs">
                      {l.jig_confirmed ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-green-100 text-green-800 font-medium border border-green-200">
                          ✓ Jig Returned
                        </span>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
                  )}
                </tr>
                {Number(l.ordered_2_live ?? l.ordered_qty_2 ?? 0) > 0 && (l.unit_2 ?? "").trim() !== "" && (
                  <tr className="bg-indigo-50/40 dark:bg-indigo-950/20">
                    <td colSpan={10 + (hasStoreTracking ? 1 : 0) + (hasJigData ? 1 : 0)} className="px-4 py-2 text-xs">
                      <div className="flex flex-wrap gap-x-6 gap-y-1 items-baseline text-slate-600 dark:text-slate-300">
                        <div>
                          <span className="font-semibold uppercase tracking-wide text-[11px] text-indigo-600 dark:text-indigo-400 mr-2">Alt. Qty Ordered</span>
                          <span className="font-mono text-sm font-semibold">{formatNumber(l.ordered_2_live ?? l.ordered_qty_2)}</span>
                          {l.unit_2 && <span className="text-muted-foreground ml-1">{l.unit_2}</span>}
                        </div>
                        <div>
                          <span className="font-semibold uppercase tracking-wide text-[11px] text-indigo-600 dark:text-indigo-400 mr-2">Alt. Qty Received</span>
                          <span className="font-mono text-sm font-semibold">{l.received_now_2 != null ? formatNumber(l.received_now_2) : "—"}</span>
                          {l.unit_2 && (l.received_now_2 != null) && <span className="text-muted-foreground ml-1">{l.unit_2}</span>}
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
                {hasMismatch && (
                  <tr className={l.matching_units === 0 ? "bg-red-50/70" : "bg-amber-50/70"}>
                    <td colSpan={10 + (hasStoreTracking ? 1 : 0) + (hasJigData ? 1 : 0)} className="px-4 py-2">
                      <div className="flex flex-wrap gap-4 items-start text-xs">
                        <div className="flex flex-col gap-0.5">
                          <span className="font-semibold text-slate-500 uppercase tracking-wide text-[10px]">Mismatch Reason</span>
                          <span className="text-slate-700">{l.mismatch_reason || <span className="text-slate-400 italic">Not recorded</span>}</span>
                        </div>
                        {l.mismatch_disposition && (
                          <div className="flex flex-col gap-0.5">
                            <span className="font-semibold text-slate-500 uppercase tracking-wide text-[10px]">Disposition</span>
                            <span className="text-slate-700 capitalize">{l.mismatch_disposition.replace(/_/g, " ")}</span>
                          </div>
                        )}
                        <div className="flex flex-col gap-0.5">
                          <span className="font-semibold text-slate-500 uppercase tracking-wide text-[10px]">Non-Matching</span>
                          <span className={l.matching_units === 0 ? "text-red-700 font-semibold" : "text-amber-700 font-semibold"}>
                            {l.non_matching_units} {l.unit} will not proceed to QC
                          </span>
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ── Weldment receipts (DC-return GRN) ──────────────────────────────────────────
// A job-work DC returning a welded sub-assembly: components shipped on the DC
// are consumed and the W-item comes back as one line, added via
// rpc_receive_weldment_from_dc. This panel is fully self-contained — it never
// touches s1Lines/ncSummaries/qcRows, and the store-confirm/print wiring for
// these lines lives in grn-api.ts (storeConfirmGRNItems) and GRNPrintView.

function WeldmentConsumptionRows({ grnLineItemId }: { grnLineItemId: string }) {
  const { data: rows = [], isLoading } = useQuery({
    queryKey: ["grn-weldment-consumption", grnLineItemId],
    queryFn: () => fetchGrnWeldmentConsumption(grnLineItemId),
  });
  if (isLoading) return <p className="text-xs text-slate-400 px-4 py-2">Loading components…</p>;
  if (rows.length === 0) return <p className="text-xs text-slate-400 px-4 py-2">No component consumption recorded.</p>;
  return (
    <table className="w-full text-xs border-collapse">
      <thead>
        <tr className="text-left text-[10px] uppercase tracking-wide text-indigo-800/70 bg-indigo-100/50">
          <th className="px-3 py-1.5 font-semibold">Component</th>
          <th className="px-3 py-1.5 font-semibold text-right">BOM Qty / unit</th>
          <th className="px-3 py-1.5 font-semibold text-right">Qty Consumed</th>
          <th className="px-3 py-1.5 font-semibold">Source DC Line</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id} className={`border-t border-indigo-100 ${r.reversed_at ? "opacity-50 line-through" : ""}`}>
            <td className="px-3 py-1.5 font-mono text-slate-700">{r.component_item_code || r.component_description || "—"}</td>
            <td className="px-3 py-1.5 text-right font-mono">{formatNumber(r.bom_qty_per_unit)}</td>
            <td className="px-3 py-1.5 text-right font-mono font-medium">{formatNumber(r.qty_consumed)}</td>
            <td className="px-3 py-1.5 text-slate-600">
              {r.dc_line_serial != null ? `Line ${r.dc_line_serial}` : "—"}
              {r.dc_line_description ? ` — ${r.dc_line_description}` : ""}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ReceiveWeldmentDialog({
  open,
  onOpenChange,
  grnId,
  dcId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  grnId: string;
  dcId: string;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [selectedWItemId, setSelectedWItemId] = useState("");
  const [qtyAccepted, setQtyAccepted] = useState<string>("");
  const [qtyRejected, setQtyRejected] = useState<string>("0");
  const [notes, setNotes] = useState("");

  const { data: candidates = [], isLoading } = useQuery({
    queryKey: ["dc-weldment-candidates", dcId],
    queryFn: () => fetchDcWeldmentCandidates(dcId),
    enabled: open && !!dcId,
  });
  const selectedCandidate = candidates.find((c) => c.w_item_id === selectedWItemId);

  useEffect(() => {
    if (!open) {
      setSelectedWItemId("");
      setQtyAccepted("");
      setQtyRejected("0");
      setNotes("");
    }
  }, [open]);

  const mutation = useMutation({
    mutationFn: () =>
      receiveWeldmentFromDc({
        grnId,
        wItemId: selectedWItemId,
        qtyAccepted: Number(qtyAccepted) || 0,
        qtyRejected: Number(qtyRejected) || 0,
        notes: notes.trim() || null,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["grn-stages", grnId] });
      toast({ title: "Weldment received", description: `${selectedCandidate?.w_item_code ?? "Item"} added to the GRN.` });
      onOpenChange(false);
    },
    onError: (err: any) => {
      // Surfaced verbatim — the RPC's message names exactly which component and
      // by how much the DC falls short.
      toast({ title: "Could not receive weldment", description: err.message, variant: "destructive" });
    },
  });

  const total = (Number(qtyAccepted) || 0) + (Number(qtyRejected) || 0);
  const canSubmit = !!selectedWItemId && total > 0 && !mutation.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Receive as Weldment</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          {isLoading ? (
            <p className="text-sm text-slate-400 animate-pulse">Loading candidates…</p>
          ) : candidates.length === 0 ? (
            <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded p-3">
              No weldment can be built from this DC — no sub-assembly has all of its BOM components still out on it.
            </p>
          ) : (
            <>
              <div className="space-y-1.5">
                <Label className="text-xs">Weldment (W-item)</Label>
                <select
                  className="w-full h-9 rounded-md border border-input bg-background px-3 text-sm"
                  value={selectedWItemId}
                  onChange={(e) => {
                    setSelectedWItemId(e.target.value);
                    const c = candidates.find((x) => x.w_item_id === e.target.value);
                    setQtyAccepted(c ? String(c.max_buildable) : "");
                    setQtyRejected("0");
                  }}
                >
                  <option value="">Select…</option>
                  {candidates.map((c) => (
                    <option key={c.w_item_id} value={c.w_item_id}>
                      {c.w_item_code} — {c.w_description} (max {formatNumber(c.max_buildable)})
                    </option>
                  ))}
                </select>
              </div>

              {selectedCandidate && (
                <div className="rounded border border-slate-200 overflow-hidden">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50 text-slate-500 uppercase tracking-wide">
                        <th className="text-left px-3 py-1.5 font-semibold">Component</th>
                        <th className="text-right px-3 py-1.5 font-semibold">BOM Qty</th>
                        <th className="text-right px-3 py-1.5 font-semibold">Pending on DC</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedCandidate.components.map((c) => (
                        <tr key={c.item_id} className="border-t border-slate-100">
                          <td className="px-3 py-1.5 font-mono">{c.item_code}</td>
                          <td className="px-3 py-1.5 text-right font-mono">{formatNumber(c.bom_qty)}</td>
                          <td className="px-3 py-1.5 text-right font-mono">{formatNumber(c.pending_on_dc)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">Accepted Qty</Label>
                  <Input
                    type="number" min={0}
                    value={qtyAccepted}
                    onChange={(e) => setQtyAccepted(e.target.value)}
                    disabled={!selectedWItemId}
                    className="h-9"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Rejected Qty</Label>
                  <Input
                    type="number" min={0}
                    value={qtyRejected}
                    onChange={(e) => setQtyRejected(e.target.value)}
                    disabled={!selectedWItemId}
                    className="h-9"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Notes</Label>
                <Textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  disabled={!selectedWItemId}
                  placeholder="Optional…"
                  rows={2}
                />
              </div>
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={mutation.isPending}>Cancel</Button>
          <Button onClick={() => mutation.mutate()} disabled={!canSubmit}>
            {mutation.isPending ? "Receiving…" : "Receive Weldment"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function WeldmentLinesPanel({
  grnId,
  dcId,
  lines,
  canManage,
  allowAdd,
}: {
  grnId: string;
  dcId: string;
  lines: GRNLineItem[];
  canManage: boolean;
  allowAdd: boolean;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [reverseTarget, setReverseTarget] = useState<GRNLineItem | null>(null);
  const [reverseReason, setReverseReason] = useState("");

  const { data: candidates = [] } = useQuery({
    queryKey: ["dc-weldment-candidates", dcId],
    queryFn: () => fetchDcWeldmentCandidates(dcId),
    enabled: !!dcId && allowAdd,
    staleTime: 30_000,
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["grn-stages", grnId] });

  const removeMutation = useMutation({
    mutationFn: (lineId: string) => removeWeldmentLine(lineId),
    onSuccess: () => { invalidate(); toast({ title: "Weldment line removed" }); },
    onError: (err: any) => toast({ title: "Could not remove line", description: err.message, variant: "destructive" }),
  });

  const reverseMutation = useMutation({
    mutationFn: () => reverseWeldmentReceipt(reverseTarget!.id!, reverseReason.trim()),
    onSuccess: () => {
      invalidate();
      toast({ title: "Weldment receipt reversed" });
      setReverseTarget(null);
      setReverseReason("");
    },
    onError: (err: any) => toast({ title: "Could not reverse receipt", description: err.message, variant: "destructive" }),
  });

  const toggleExpanded = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  return (
    <div className="rounded-lg border border-indigo-200 bg-indigo-50/30 overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-indigo-100">
        <div>
          <h3 className="text-sm font-semibold text-indigo-900">Weldment Receipts</h3>
          <p className="text-xs text-indigo-700/80 mt-0.5">Welded sub-assemblies built from components shipped on this DC.</p>
        </div>
        {allowAdd && (
          <Button
            size="sm"
            variant="outline"
            className="border-indigo-300 text-indigo-800 hover:bg-indigo-100 shrink-0"
            disabled={candidates.length === 0}
            title={candidates.length === 0 ? "No sub-assembly can be built from what's still out on this DC" : undefined}
            onClick={() => setDialogOpen(true)}
          >
            <Plus className="h-3.5 w-3.5 mr-1" /> Receive as Weldment
          </Button>
        )}
      </div>

      {lines.length === 0 ? (
        <p className="text-xs text-slate-500 px-4 py-3">No weldment lines on this GRN yet.</p>
      ) : (
        <div className="divide-y divide-indigo-100">
          {lines.map((li) => {
            const isExpanded = expanded.has(li.id ?? "");
            const storeConfirmed = (li as any).store_confirmed === true;
            return (
              <div key={li.id}>
                <div className="flex items-center gap-3 px-4 py-2.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => toggleExpanded(li.id ?? "")}
                    className="text-slate-400 hover:text-slate-700 text-xs w-4 shrink-0"
                    title="Show component consumption"
                  >
                    {isExpanded ? "▾" : "▸"}
                  </button>
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide bg-indigo-100 text-indigo-800 border border-indigo-200 shrink-0">
                    Weldment
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-slate-800 truncate">{li.description}</p>
                    <p className="text-xs text-muted-foreground font-mono">{li.drawing_number || "—"}</p>
                  </div>
                  <div className="text-xs text-right shrink-0">
                    <p className="font-mono font-semibold text-slate-800">
                      {formatNumber((li as any).accepted_qty ?? 0)} accepted
                      {Number((li as any).rejected_qty ?? 0) > 0 && (
                        <span className="text-red-600"> · {formatNumber((li as any).rejected_qty)} rejected</span>
                      )}
                    </p>
                    {storeConfirmed ? (
                      <p className="text-green-700 font-medium">✓ Store confirmed</p>
                    ) : (
                      <p className="text-amber-600 font-medium">⏳ Awaiting store confirm</p>
                    )}
                  </div>
                  {canManage && !storeConfirmed && (
                    <Button
                      size="sm" variant="ghost"
                      className="text-red-600 hover:text-red-700 hover:bg-red-50 shrink-0"
                      disabled={removeMutation.isPending}
                      onClick={() => removeMutation.mutate(li.id!)}
                    >
                      <Trash2 className="h-3.5 w-3.5 mr-1" /> Delete
                    </Button>
                  )}
                  {canManage && storeConfirmed && (
                    <Button
                      size="sm" variant="ghost"
                      className="text-amber-700 hover:text-amber-800 hover:bg-amber-50 shrink-0"
                      onClick={() => { setReverseTarget(li); setReverseReason(""); }}
                    >
                      <RotateCcw className="h-3.5 w-3.5 mr-1" /> Reverse
                    </Button>
                  )}
                </div>
                {isExpanded && (
                  <div className="bg-indigo-50/50 border-t border-indigo-100">
                    <WeldmentConsumptionRows grnLineItemId={li.id!} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <ReceiveWeldmentDialog open={dialogOpen} onOpenChange={setDialogOpen} grnId={grnId} dcId={dcId} />

      <Dialog open={!!reverseTarget} onOpenChange={(v) => { if (!v) setReverseTarget(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Reverse Weldment Receipt</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-slate-600">
              This reverses the stock credited for <strong>{reverseTarget?.description}</strong> and restores the
              consumed components to in-process. Requires a reason.
            </p>
            <div className="space-y-1.5">
              <Label className="text-xs">Reason <span className="text-destructive">*</span></Label>
              <Textarea
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                placeholder="Why is this receipt being reversed?"
                rows={3}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReverseTarget(null)} disabled={reverseMutation.isPending}>Cancel</Button>
            <Button
              variant="destructive"
              disabled={!reverseReason.trim() || reverseMutation.isPending}
              onClick={() => reverseMutation.mutate()}
            >
              {reverseMutation.isPending ? "Reversing…" : "Reverse Receipt"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ── QC Measurement — editable rows per item ────────────────────────────────────

function QCMeasurementEditor({
  lineItems,
  qcRows,
  onAddRow,
  onChangeRow,
  onDeleteRow,
  disabled = false,
  finalGrnPerLine = {},
  autoFinalLines = new Set<string>(),
  isDeletedOrCancelled = false,
  setPendingUntickLineId,
  setShowUntickDialog,
  setFinalGrnPerLine,
  isSavedFinalGrn = false,
  accepted2ByLine = {},
  onChangeAccepted2,
  altCountedByLine = {},
  onChangeAltCounted,
}: {
  lineItems: Array<{ id: string; item_code: string; description: string; received_qty: number; qty_matched: number; matching_units?: number; unit: string; unit_2?: string | null; ordered_qty_2?: number | null; received_now_2?: number | null; accepted_qty_2?: number | null; po_line_item_id?: string | null; is_final_grn?: boolean; final_grn_auto_detected?: boolean; final_grn_reason?: string | null; rate_basis?: string | null }>;
  qcRows: QCRow[];
  onAddRow: (lineItemId: string) => void;
  onChangeRow: (idx: number, field: keyof QCRow, value: string) => void;
  onDeleteRow: (idx: number) => void;
  disabled?: boolean;
  finalGrnPerLine?: Record<string, boolean>;
  autoFinalLines?: Set<string>;
  isDeletedOrCancelled?: boolean;
  setPendingUntickLineId?: (id: string) => void;
  setShowUntickDialog?: (open: boolean) => void;
  setFinalGrnPerLine?: (map: Record<string, boolean>) => void;
  isSavedFinalGrn?: boolean;
  accepted2ByLine?: Record<string, number | null>;
  onChangeAccepted2?: (lineItemId: string, value: number | null) => void;
  altCountedByLine?: Record<string, string>;
  onChangeAltCounted?: (lineItemId: string, value: string) => void;
}) {
  return (
    <div className="space-y-4">
      {/* Shared suggestion list for the Measuring Instrument fields (free text + picklist) */}
      <datalist id="qc-instruments">
        {QC_INSTRUMENTS.map((opt) => (
          <option key={opt} value={opt} />
        ))}
      </datalist>
      {lineItems.map((item, idx) => {
        const itemRows = qcRows
          .map((r, globalIdx) => ({ ...r, globalIdx }))
          .filter((r) => r.lineItemId === item.id);
        const hasNC = itemRows.some((r) => Number(r.non_conforming_qty) > 0);
        const headerTint = ITEM_HEADER_PALETTE[idx % ITEM_HEADER_PALETTE.length];

        const inspectingQty = formatNumber((item.matching_units ?? item.received_qty) ?? 0);
        return (
          <div key={item.id} className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            {/* Item header — per-item tint + left accent (palette[idx % len]) */}
            <div className={`flex items-center justify-between gap-3 px-4 py-2.5 border-l-4 border-b border-slate-200 ${headerTint}`}>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium text-slate-800 truncate">{item.description || "—"}</span>
                  <span className="font-mono text-xs text-muted-foreground">{item.item_code || "—"}</span>
                  <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${hasNC ? "bg-red-50 text-red-700" : "bg-slate-100 text-slate-600"}`}>
                    {inspectingQty} {item.unit} · matched in Stage 1
                  </span>
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={() => onAddRow(item.id)}
                className="h-8 shrink-0"
              >
                <Plus className="h-3.5 w-3.5 mr-1" /> Add row
              </Button>
            </div>

            {/* Alt. Qty accepted — only for lines that carry a secondary unit */}
            {item.unit_2 && (
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2.5 border-b border-slate-100 bg-indigo-50/40 dark:bg-indigo-950/20 text-xs">
                {Number(item.ordered_qty_2 ?? 0) > 0 && (
                  <span className="flex items-center gap-1.5 text-slate-600">
                    <span className="text-xs text-indigo-600 dark:text-indigo-400">Alt. qty ordered</span>
                    <span className="font-mono text-sm font-semibold text-slate-800">{formatNumber(item.ordered_qty_2)}</span>
                    <span className="text-muted-foreground">{item.unit_2}</span>
                  </span>
                )}
                {item.received_now_2 != null && (
                  <span className="flex items-center gap-1.5 text-slate-600">
                    <span className="text-xs text-indigo-600 dark:text-indigo-400">Alt. qty received</span>
                    <span className="font-mono text-sm font-semibold text-slate-800">{formatNumber(item.received_now_2)}</span>
                    <span className="text-muted-foreground">{item.unit_2}</span>
                  </span>
                )}
                <label className="flex items-center gap-2 text-slate-600">
                  <span className="text-xs text-indigo-600 dark:text-indigo-400">Alt. qty accepted</span>
                  <Input
                    type="number"
                    className={`w-24 h-8 text-right font-mono ${NO_SPINNER}`}
                    value={accepted2ByLine[item.id] ?? ""}
                    min={0}
                    disabled={disabled}
                    placeholder="—"
                    onChange={(e) => {
                      const raw = e.target.value;
                      onChangeAccepted2?.(item.id, raw === "" ? null : Math.max(0, Number(raw)));
                    }}
                  />
                  <span className="text-muted-foreground">{item.unit_2}</span>
                </label>
                {/* Dual-UOM: counted primary (e.g. NOS). When entered, drives
                    conforming_qty + the primary received measure at save so stock
                    posts the primary via the existing path. Leave blank to keep the
                    normal derivation (for lines that already captured a primary). */}
                <label className="flex items-center gap-2 text-slate-600">
                  <span className="text-[11px] text-muted-foreground">Counted ({item.unit || "NOS"})</span>
                  <Input
                    type="number"
                    step="any"
                    className={`w-24 h-8 text-right font-mono ${NO_SPINNER}`}
                    value={altCountedByLine[item.id] ?? ""}
                    min={0}
                    disabled={disabled}
                    placeholder="—"
                    onChange={(e) => onChangeAltCounted?.(item.id, e.target.value)}
                  />
                  <span className="text-muted-foreground">{item.unit || "NOS"}</span>
                </label>
              </div>
            )}

            {/* Per-line Final GRN checkbox — manual only, no auto-tick. Every PO
                line AND DC-return line gets an editable box, unticked by default;
                autoFinalLines only drives the "(suggested)" hint text, never the
                checked state or what gets saved — the user must explicitly tick
                it themselves. */}
            {!disabled && setFinalGrnPerLine && (() => {
              const lineId = item.id;
              const isSuggested = autoFinalLines.has(lineId) || !!item.final_grn_auto_detected;
              const checked = finalGrnPerLine[lineId] ?? false;
              return (
                <label htmlFor={`final-grn-qc-${lineId}`} className="flex items-center gap-2.5 px-4 py-2.5 border-b border-slate-100 bg-slate-50/40 cursor-pointer">
                  <input
                    type="checkbox"
                    id={`final-grn-qc-${lineId}`}
                    checked={checked}
                    disabled={isDeletedOrCancelled}
                    onChange={(e) => {
                      const newMap = { ...finalGrnPerLine, [lineId]: e.target.checked };
                      const newAnyFinal = Object.values(newMap).some(v => v);
                      if (!e.target.checked && isSavedFinalGrn && !newAnyFinal) {
                        setPendingUntickLineId?.(lineId);
                        setShowUntickDialog?.(true);
                        return;
                      }
                      setFinalGrnPerLine(newMap);
                    }}
                    className="h-4 w-4 rounded accent-slate-700 cursor-pointer disabled:cursor-default"
                  />
                  <span className="text-xs text-slate-600 flex items-center gap-1.5">
                    Final GRN — no further delivery expected
                    {isSuggested && (
                      <span className="text-[10px] text-slate-400 font-medium">
                        (suggested{item.final_grn_reason ? ` — ${item.final_grn_reason}` : ""})
                      </span>
                    )}
                  </span>
                </label>
              );
            })()}

            {/* Measurement table */}
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50/70 text-slate-500 border-b border-slate-200">
                    <th rowSpan={2} className="px-2 py-2 text-right font-medium align-bottom" style={{width: 36}}>#</th>
                    <th rowSpan={2} className="px-2 py-2 text-left font-medium align-bottom" style={{minWidth: 160}}>Characteristic</th>
                    <th rowSpan={2} className="px-2 py-2 text-left font-medium align-bottom" style={{minWidth: 150}}>Specification</th>
                    <th rowSpan={2} className="px-2 py-2 text-right font-medium align-bottom" style={{width: 76}}>Qty</th>
                    <th colSpan={5} className="px-2 pt-2 pb-1 text-center font-medium text-[11px] text-slate-400 border-b border-slate-200">Sample readings</th>
                    <th rowSpan={2} className="px-2 py-2 text-right font-medium align-bottom" style={{width: 84}}>Conf.</th>
                    {/* PART C: alt-conforming column — only for lines with a secondary unit */}
                    {item.unit_2 && (
                      <th rowSpan={2} className="px-2 py-2 text-right font-medium align-bottom text-indigo-600 dark:text-indigo-400" style={{width: 92}}>Conf. ({item.unit_2})</th>
                    )}
                    <th rowSpan={2} className="px-2 py-2 text-right font-medium align-bottom" style={{width: 84}}>NC</th>
                    <th rowSpan={2} className="px-2 py-2 text-left font-medium align-bottom" style={{minWidth: 150}}>Measuring instrument</th>
                    <th rowSpan={2} className="px-2 py-2 text-center font-medium align-bottom" style={{width: 32}}></th>
                  </tr>
                  <tr className="bg-slate-50/70 text-slate-400 border-b border-slate-200">
                    {["S1","S2","S3","S4","S5"].map((s) => (
                      <th key={s} className="px-1 py-1 text-right font-medium" style={{width: 52}}>{s}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {itemRows.length === 0 ? (
                    <tr>
                      <td colSpan={item.unit_2 ? 14 : 13} className="px-4 py-4 text-center text-slate-400 text-xs">
                        No measurements yet — click "Add row".
                      </td>
                    </tr>
                  ) : (
                    itemRows.map(({ globalIdx, ...row }) => {
                      const confNum = Number(row.conforming_qty) || 0;
                      const ncNum = Number(row.non_conforming_qty) || 0;
                      const qtyNum = Number(row.qty_checked) || 0;
                      const sumMismatch = qtyNum > 0 && (confNum + ncNum) !== qtyNum;
                      const isNC = ncNum > 0;
                      return (
                        <tr key={globalIdx} className={isNC ? "bg-red-50/40" : "hover:bg-slate-50/50"}>
                          <td className="px-2 py-1.5 text-right text-slate-400 tabular-nums">{row.sl_no}</td>
                          <td className="px-2 py-1.5">
                            <Input
                              className="h-8"
                              value={row.characteristic}
                              placeholder="e.g. Diameter"
                              disabled={disabled}
                              onChange={(e) => onChangeRow(globalIdx, "characteristic", e.target.value)}
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <Input
                              className="h-8"
                              value={row.specification}
                              placeholder="e.g. 25mm ± 0.05"
                              disabled={disabled}
                              onChange={(e) => onChangeRow(globalIdx, "specification", e.target.value)}
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <Input
                              type="number"
                              className={`h-8 text-right tabular-nums ${NO_SPINNER}`}
                              value={row.qty_checked}
                              placeholder="5"
                              min={0}
                              max={item.received_qty}
                              disabled={disabled}
                              onChange={(e) => onChangeRow(globalIdx, "qty_checked", e.target.value)}
                            />
                          </td>
                          {(["sample_1", "sample_2", "sample_3", "sample_4", "sample_5"] as const).map((s) => (
                            <td key={s} className="px-1 py-1.5">
                              <Input
                                className="h-8 px-1 text-right tabular-nums"
                                value={row[s]}
                                placeholder="—"
                                disabled={disabled}
                                onChange={(e) => onChangeRow(globalIdx, s, e.target.value)}
                              />
                            </td>
                          ))}
                          <td className="px-2 py-1.5">
                            <Input
                              type="number"
                              className={`h-8 text-right tabular-nums border-green-300 bg-green-50/60 text-green-800 focus-visible:ring-green-400 ${NO_SPINNER}`}
                              value={row.conforming_qty}
                              placeholder="0"
                              min={0}
                              disabled={disabled}
                              onChange={(e) => onChangeRow(globalIdx, "conforming_qty", e.target.value)}
                            />
                          </td>
                          {/* PART C: alt-conforming input (indigo accent) — only for alt-unit lines */}
                          {item.unit_2 && (
                            <td className="px-2 py-1.5">
                              <Input
                                type="number"
                                className={`h-8 text-right tabular-nums border-indigo-300 bg-indigo-50/60 text-indigo-800 focus-visible:ring-indigo-400 ${NO_SPINNER}`}
                                value={row.conforming_qty_2}
                                placeholder="0"
                                min={0}
                                disabled={disabled}
                                onChange={(e) => onChangeRow(globalIdx, "conforming_qty_2", e.target.value)}
                              />
                            </td>
                          )}
                          <td className="px-2 py-1.5">
                            <Input
                              type="number"
                              readOnly
                              tabIndex={-1}
                              className={`h-8 text-right tabular-nums cursor-default ${NO_SPINNER} ${
                                isNC
                                  ? "border-red-300 bg-red-50/60 text-red-700"
                                  : "border-slate-200 bg-slate-50 text-slate-400"
                              }`}
                              value={row.non_conforming_qty}
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <div>
                              <Input
                                className="h-8"
                                list="qc-instruments"
                                value={row.measuring_instrument}
                                placeholder="e.g. Vernier Caliper"
                                disabled={disabled}
                                onChange={(e) => onChangeRow(globalIdx, "measuring_instrument", e.target.value)}
                              />
                              {sumMismatch && (
                                <p className="text-red-500 text-[10px] mt-0.5">Conf+NC ≠ Qty ({confNum + ncNum} ≠ {qtyNum})</p>
                              )}
                            </div>
                          </td>
                          <td className="px-2 py-1.5 text-center">
                            <button
                              type="button"
                              disabled={disabled}
                              onClick={() => onDeleteRow(globalIdx)}
                              className="text-slate-300 hover:text-red-500 transition-colors"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── QC Measurement — read-only view ───────────────────────────────────────────

function QCMeasurementReadOnly({
  lineItems,
  qcRows,
}: {
  lineItems: Array<{ id: string; item_code: string; description: string; received_qty: number; unit: string; matching_units?: number; unit_2?: string | null; ordered_qty_2?: number | null; accepted_qty_2?: number | null; po_line_item_id?: string | null; is_final_grn?: boolean; final_grn_reason?: string | null }>;
  qcRows: GRNQCMeasurement[];
}) {
  return (
    <div className="space-y-4">
      {lineItems.map((item) => {
        const itemRows = qcRows.filter((r) => r.grn_line_item_id === item.id);
        const hasAlt = !!item.unit_2;
        const isPoLine = !!item.po_line_item_id;
        // Render nothing for a DC line with neither measurements nor alt-qty data.
        // PO lines always render so their Final GRN status is visible.
        // Keep PO lines (always), any line with QC/alt data, and any final line —
        // so a DC-return line's Final GRN status is visible too.
        if (itemRows.length === 0 && !hasAlt && !isPoLine && !item.is_final_grn) return null;
        const hasNC = itemRows.some((r) => r.result === "non_conforming");
        return (
          <div key={item.id} className="rounded-lg border border-slate-200 overflow-hidden">
            <div className={`px-4 py-2 flex items-center justify-between gap-2 ${hasNC ? "bg-amber-100" : "bg-blue-50"}`}>
              <span className={`text-xs font-semibold ${hasNC ? "text-amber-800" : "text-blue-800"}`}>
                <span className="font-mono">{item.item_code || "—"}</span>
                {" — "}{item.description}
                <span className="font-normal ml-2">· Inspecting: {formatNumber((item.matching_units ?? item.received_qty) ?? 0)} {item.unit}</span>
              </span>
              {/* Final GRN status — shown for PO lines AND DC-return lines. */}
              {item.is_final_grn ? (
                <span
                  className="shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 whitespace-nowrap"
                  title={item.final_grn_reason ?? undefined}
                >
                  ✓ Final GRN
                </span>
              ) : (
                <span className="shrink-0 text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 whitespace-nowrap">
                  Not final
                </span>
              )}
            </div>
            {hasAlt && (
              <div className="flex flex-wrap items-center gap-x-6 gap-y-1 px-4 py-2 border-t border-slate-100 bg-indigo-50/40 dark:bg-indigo-950/20 text-xs text-slate-600">
                {Number(item.ordered_qty_2 ?? 0) > 0 && (
                  <span>
                    <span className="font-semibold uppercase tracking-wide text-[11px] text-indigo-600 dark:text-indigo-400 mr-1.5">Alt. Qty Ordered</span>
                    <span className="font-mono text-sm font-semibold">{formatNumber(item.ordered_qty_2)}</span>
                    <span className="text-muted-foreground ml-1">{item.unit_2}</span>
                  </span>
                )}
                <span>
                  <span className="font-semibold uppercase tracking-wide text-[11px] text-indigo-600 dark:text-indigo-400 mr-1.5">Alt. Qty Accepted</span>
                  <span className="font-mono text-sm font-semibold">{item.accepted_qty_2 != null ? formatNumber(item.accepted_qty_2) : "—"}</span>
                  {item.accepted_qty_2 != null && <span className="text-muted-foreground ml-1">{item.unit_2}</span>}
                </span>
              </div>
            )}
            {itemRows.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr>
                    <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-center" style={{width: 36}}>Sl</th>
                    <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-left">Characteristics</th>
                    <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-left">Specification</th>
                    <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-center" style={{width: 52}}>Qty</th>
                    <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-center" style={{width: 62}}>S1</th>
                    <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-center" style={{width: 62}}>S2</th>
                    <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-center" style={{width: 62}}>S3</th>
                    <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-center" style={{width: 62}}>S4</th>
                    <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-center" style={{width: 62}}>S5</th>
                    <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-center" style={{width: 110}}>Result</th>
                    <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-left">Measuring Instrument</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {itemRows.map((row, idx) => {
                    const isNC = row.result === "non_conforming";
                    return (
                      <tr key={idx} className={isNC ? "bg-amber-50/60" : idx % 2 === 0 ? "bg-white" : "bg-slate-50/40"}>
                        <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-center text-slate-400">{row.sl_no}</td>
                        <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-left font-medium text-slate-800">{row.characteristic}</td>
                        <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-left text-slate-600">{row.specification || "—"}</td>
                        <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-center tabular-nums font-mono">{row.qty_checked != null ? formatNumber(row.qty_checked) : "—"}</td>
                        <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-center font-mono text-xs">{row.sample_1 || "—"}</td>
                        <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-center font-mono text-xs">{row.sample_2 || "—"}</td>
                        <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-center font-mono text-xs">{row.sample_3 || "—"}</td>
                        <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-center font-mono text-xs">{row.sample_4 || "—"}</td>
                        <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-center font-mono text-xs">{row.sample_5 || "—"}</td>
                        <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-center">
                          {row.result === "conforming" ? (
                            <span className="text-green-700 font-semibold text-xs">✓ OK</span>
                          ) : row.result === "non_conforming" ? (
                            <span className="text-red-600 font-semibold text-xs">✗ NC</span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-left text-slate-600">{row.measuring_instrument || "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ── Print View ─────────────────────────────────────────────────────────────────

function GRNPrintView({
  grn,
  s1Lines,
  qcMeasurements,
  ncSummaries,
  s2InspectedBy,
  s2ApprovedBy,
  s2Date,
  s2Remarks,
  verdict,
  companySettings,
  linkedDC,
}: {
  grn: any;
  s1Lines: S1Line[];
  qcMeasurements: GRNQCMeasurement[];
  ncSummaries: NCSummary[];
  s2InspectedBy: string;
  s2ApprovedBy: string;
  s2Date: string;
  s2Remarks: string;
  verdict: string | undefined;
  companySettings: any;
  linkedDC?: { id: string; dc_number: string; dc_date: string; status: string } | null;
}) {
  const lineItems: GRNLineItem[] = grn.line_items ?? [];
  const hasNC = qcMeasurements.some((m) => m.result === "non_conforming");
  const ncItems = ncSummaries.filter((s) => s.non_conforming_qty > 0);

  // Group measurements by line item
  const measurementsByItem = (itemId: string) =>
    qcMeasurements.filter((m) => m.grn_line_item_id === itemId);

  return (
    <div id="grn-print-view" style={{ display: "none" }}>
      {/* ── Page header ── */}
      <div style={{ borderBottom: "2pt solid #0F4C81", paddingBottom: "6pt", marginBottom: "8pt" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
          <div>
            {companySettings?.logo_url && (
              <img src={companySettings.logo_url} alt="Logo" style={{ height: '36px', marginBottom: '3px', objectFit: 'contain' }} />
            )}
            <div style={{ fontWeight: "700", fontSize: "13pt", lineHeight: 1.2, color: "#CC0000", fontFamily: "Arial" }}>{companySettings?.company_name}</div>
            {companySettings?.gstin && <div style={{ fontSize: "8pt", fontFamily: "monospace" }}>GSTIN: {companySettings.gstin}</div>}
            {companySettings?.phone && <div style={{ fontSize: "8pt", color: "#475569", fontFamily: "Arial" }}>Ph: {companySettings.phone}</div>}
          </div>
          <div style={{ textAlign: "right" }}>
            <div style={{ fontWeight: "bold", fontSize: "11pt", fontFamily: "Arial", whiteSpace: "nowrap" }}>
              {grn.grn_type === "dc_grn" ? "Delivery Challan cum Job Work Order Return" : "GOODS RECEIPT NOTE"}
            </div>
            <div style={{ fontSize: "7pt", color: "#64748B", fontFamily: "Arial" }}>Doc: GRN / INS / 01</div>
          </div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "4pt", marginTop: "4pt", fontSize: "8pt", fontFamily: "Arial" }}>
          <div>
            <div><strong>GRN No.:</strong> {(grn.grn_number ?? "").replace("/-", "-")}</div>
            <div><strong>GRN Date:</strong> {new Date(grn.grn_date).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</div>
            <div><strong>Vendor:</strong> {grn.vendor_name || "—"}</div>
            {grn.grn_type === "dc_grn" && (grn.linked_dc_number || linkedDC) && (
              <div style={{ marginTop: "3pt", padding: "2pt 5pt", background: "#EFF6FF", border: "0.5pt solid #BFDBFE", borderRadius: "2pt" }}>
                <strong>Linked DC:</strong>{" "}
                <span style={{ fontFamily: "monospace" }}>{(grn.linked_dc_number || linkedDC?.dc_number || "").replace("/-", "-")}</span>
                {linkedDC?.dc_date && <span> · {new Date(linkedDC.dc_date).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</span>}
                {linkedDC?.status && <span> · <span style={{ textTransform: "capitalize" }}>{linkedDC.status.replace(/_/g, " ")}</span></span>}
              </div>
            )}
          </div>
          <div>
            {grn.po_number && <div><strong>PO No.:</strong> {grn.po_number.replace("/-", "-")}</div>}
            {grn.vendor_invoice_number && <div><strong>Invoice No.:</strong> {grn.vendor_invoice_number}</div>}
            {grn.inward_sl_no != null && <div><strong>Inward Sl. No.:</strong> {grn.inward_sl_no}</div>}
            {grn.vehicle_number && <div><strong>Vehicle No.:</strong> {grn.vehicle_number}</div>}
          </div>
        </div>
      </div>

      {/* ── SECTION A — GOODS RECEIPT ── */}
      <div style={{ marginBottom: "10pt" }}>
        <div style={{
          background: "#EFF6FF",
          borderLeft: "3pt solid #2563EB",
          padding: "4pt 8pt",
          marginBottom: "4pt",
          fontWeight: "bold",
          fontSize: "8pt",
          fontFamily: "Arial",
          color: "#1E40AF",
        }}>
          SECTION A — GOODS RECEIPT · Inward Team
        </div>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "7.5pt", fontFamily: "Arial" }}>
          <thead>
            <tr style={{ background: "#0F4C81", color: "white" }}>
              {["Sl", "Item Code", "Description", "Ordered Qty", "Received Qty", "Matched", "Not Matched", "Condition", "Packing"].map((h) => (
                <th key={h} style={{ padding: "3pt 4pt", textAlign: h === "Ordered Qty" || h === "Received Qty" || h === "Matched" || h === "Not Matched" ? "right" : "left", fontSize: "8pt", fontWeight: "bold" }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {s1Lines.map((l, idx) => (
              <React.Fragment key={idx}>
              <tr style={{ background: l.received_qty !== (l.ordered_live ?? l.po_quantity) ? "#FEF3C7" : idx % 2 === 0 ? "#F8FAFC" : "white" }}>
                <td style={{ padding: "2.5pt 4pt", borderBottom: "0.5pt solid #E2E8F0" }}>{idx + 1}</td>
                <td style={{ padding: "2.5pt 4pt", borderBottom: "0.5pt solid #E2E8F0", fontFamily: "Courier New, monospace" }}>{l.item_code || "—"}</td>
                <td style={{ padding: "2.5pt 4pt", borderBottom: "0.5pt solid #E2E8F0" }}>{l.description}</td>
                <td style={{ padding: "2.5pt 4pt", borderBottom: "0.5pt solid #E2E8F0", textAlign: "right" }}>{formatNumber(l.ordered_live ?? l.po_quantity ?? 0)}</td>
                <td style={{ padding: "2.5pt 4pt", borderBottom: "0.5pt solid #E2E8F0", textAlign: "right", fontWeight: "bold" }}>{formatNumber(l.received_qty ?? 0)}</td>
                <td style={{ padding: "2.5pt 4pt", borderBottom: "0.5pt solid #E2E8F0", textAlign: "right" }}>{formatNumber(l.qty_matched ?? 0)}{l.qty_matched >= l.received_qty ? " ✓" : ""}</td>
                <td style={{ padding: "2.5pt 4pt", borderBottom: "0.5pt solid #E2E8F0", textAlign: "right" }}>{(l.received_qty ?? 0) - (l.qty_matched ?? 0) > 0 ? formatNumber((l.received_qty ?? 0) - (l.qty_matched ?? 0)) : "—"}</td>
                <td style={{ padding: "2.5pt 4pt", borderBottom: "0.5pt solid #E2E8F0", textTransform: "capitalize" }}>{(l.condition_on_arrival || "good").replace(/_/g, " ")}</td>
                <td style={{ padding: "2.5pt 4pt", borderBottom: "0.5pt solid #E2E8F0", textAlign: "center" }}>{l.packing_intact ? "Yes" : "No"}</td>
              </tr>
              {companySettings?.show_nature_of_process !== false && (l.nature_of_process ?? "").trim() !== "" && (
                <tr style={{ background: "#F8FAFC" }}>
                  <td colSpan={9} style={{ padding: "2pt 4pt 2pt 16pt", borderBottom: "0.5pt solid #E2E8F0", fontSize: "7.5pt", color: "#475569" }}>
                    Process: <strong>{l.nature_of_process}</strong>
                  </td>
                </tr>
              )}
              {Number(l.ordered_2_live ?? l.ordered_qty_2 ?? 0) > 0 && (l.unit_2 ?? "").trim() !== "" && (
                <tr style={{ background: "#F8FAFC" }}>
                  <td colSpan={9} style={{ padding: "2pt 4pt 2pt 16pt", borderBottom: "0.5pt solid #E2E8F0", fontSize: "7.5pt", color: "#475569" }}>
                    Alt. Qty — Ordered: <strong>{formatNumber(l.ordered_2_live ?? l.ordered_qty_2 ?? 0)} {l.unit_2 ?? ""}</strong>
                    {l.received_now_2 != null && <> · Received: <strong>{formatNumber(l.received_now_2)} {l.unit_2 ?? ""}</strong></>}
                  </td>
                </tr>
              )}
              </React.Fragment>
            ))}
            {lineItems.filter((li: any) => li.is_weldment_receipt).map((li: any, wIdx: number) => (
              <tr key={`weldment-${li.id ?? wIdx}`} style={{ background: "#EEF2FF" }}>
                <td style={{ padding: "2.5pt 4pt", borderBottom: "0.5pt solid #E2E8F0" }}>{s1Lines.length + wIdx + 1}</td>
                <td style={{ padding: "2.5pt 4pt", borderBottom: "0.5pt solid #E2E8F0", fontFamily: "Courier New, monospace" }}>{li.drawing_number || "—"}</td>
                <td style={{ padding: "2.5pt 4pt", borderBottom: "0.5pt solid #E2E8F0" }}>
                  {li.description}
                  <div style={{ fontSize: "6.5pt", color: "#4338CA", fontWeight: "bold" }}>
                    Weldment from DC {grn.linked_dc_number || linkedDC?.dc_number || "—"}
                  </div>
                </td>
                <td style={{ padding: "2.5pt 4pt", borderBottom: "0.5pt solid #E2E8F0", textAlign: "right" }}>{formatNumber((li.accepted_qty ?? 0) + (li.rejected_qty ?? 0))}</td>
                <td style={{ padding: "2.5pt 4pt", borderBottom: "0.5pt solid #E2E8F0", textAlign: "right", fontWeight: "bold" }}>{formatNumber(li.received_qty ?? 0)}</td>
                <td style={{ padding: "2.5pt 4pt", borderBottom: "0.5pt solid #E2E8F0", textAlign: "right" }}>{formatNumber(li.accepted_qty ?? 0)}</td>
                <td style={{ padding: "2.5pt 4pt", borderBottom: "0.5pt solid #E2E8F0", textAlign: "right" }}>{(li.rejected_qty ?? 0) > 0 ? formatNumber(li.rejected_qty) : "—"}</td>
                <td style={{ padding: "2.5pt 4pt", borderBottom: "0.5pt solid #E2E8F0" }}>—</td>
                <td style={{ padding: "2.5pt 4pt", borderBottom: "0.5pt solid #E2E8F0", textAlign: "center" }}>—</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: "4pt", fontSize: "7.5pt", fontFamily: "Arial" }}>
          <span>
            {grn.quantitative_completed_by && <>Received By: <strong>{grn.quantitative_completed_by}</strong></>}
            {grn.quantitative_completed_at && <> · Date: {new Date(grn.quantitative_completed_at).toLocaleDateString("en-IN")}</>}
          </span>
          <span>Signature: <span style={{ display: "inline-block", borderBottom: "0.5pt solid black", width: "80pt" }}>&nbsp;</span></span>
        </div>
      </div>

      {/* ── SECTION B — QUALITY INSPECTION REPORT ── */}
      <div style={{ marginBottom: "10pt" }}>
        <div style={{
          background: "#F3F0FF",
          borderLeft: "3pt solid #6D28D9",
          padding: "4pt 8pt",
          marginBottom: "4pt",
          fontWeight: "bold",
          fontSize: "8pt",
          fontFamily: "Arial",
          color: "#4C1D95",
        }}>
          SECTION B — QUALITY INSPECTION REPORT · QC Team
        </div>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "7.5pt", fontFamily: "Arial", tableLayout: "fixed" }}>
          <colgroup>
            <col style={{ width: "18pt" }} />
            <col style={{ width: "80pt" }} />
            <col style={{ width: "75pt" }} />
            <col style={{ width: "22pt" }} />
            <col style={{ width: "28pt" }} />
            <col style={{ width: "28pt" }} />
            <col style={{ width: "28pt" }} />
            <col style={{ width: "28pt" }} />
            <col style={{ width: "28pt" }} />
            <col style={{ width: "45pt" }} />
            <col style={{ width: "65pt" }} />
          </colgroup>
          <thead>
            <tr style={{ background: "#0F4C81", color: "white" }}>
              {["Sl", "Characteristics", "Specification", "Qty", "S1", "S2", "S3", "S4", "S5", "Result", "Measuring Instrument"].map((h) => (
                <th key={h} style={{ padding: "3pt 3pt", textAlign: "left", fontSize: "7pt", fontWeight: "bold" }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lineItems.map((item: GRNLineItem, itemIdx: number) => {
              const itemMeasurements = measurementsByItem(item.id ?? "");
              if (itemMeasurements.length === 0) return null;
              const itemHasNC = itemMeasurements.some((m) => m.result === "non_conforming");
              const itemCode = (item as any).drawing_number ?? "";
              const s1 = s1Lines.find((l) => l.id === item.id);
              return (
                <React.Fragment key={item.id ?? itemIdx}>
                  {/* Item group header */}
                  <tr style={{ background: itemHasNC ? "#FEF3C7" : "#DBEAFE" }}>
                    <td colSpan={11} style={{
                      padding: "3pt 4pt",
                      fontWeight: "bold",
                      fontSize: "7.5pt",
                      color: itemHasNC ? "#92400E" : "#0F4C81",
                    }}>
                      {itemCode && <span style={{ fontFamily: "Courier New, monospace" }}>{itemCode}</span>}
                      {itemCode && " — "}
                      {item.description}
                      {s1 && <span style={{ fontWeight: "normal" }}> · Received: {formatNumber(s1.received_qty ?? 0)} {item.unit}</span>}
                    </td>
                  </tr>
                  {/* Measurement rows */}
                  {itemMeasurements.map((row, idx) => {
                    const isNC = row.result === "non_conforming";
                    return (
                      <tr key={row.id ?? idx} style={{ background: isNC ? "#FEF3C7" : idx % 2 === 0 ? "#F8FAFC" : "white" }}>
                        <td style={{ padding: "2pt 3pt", borderBottom: "0.5pt solid #E2E8F0", textAlign: "center" }}>{row.sl_no}</td>
                        <td style={{ padding: "2pt 3pt", borderBottom: "0.5pt solid #E2E8F0" }}>{row.characteristic}</td>
                        <td style={{ padding: "2pt 3pt", borderBottom: "0.5pt solid #E2E8F0" }}>{row.specification || "—"}</td>
                        <td style={{ padding: "2pt 3pt", borderBottom: "0.5pt solid #E2E8F0", textAlign: "center" }}>{row.qty_checked != null ? formatNumber(row.qty_checked) : "—"}</td>
                        <td style={{ padding: "2pt 3pt", borderBottom: "0.5pt solid #E2E8F0", textAlign: "center", fontFamily: "Courier New, monospace" }}>{row.sample_1 || "—"}</td>
                        <td style={{ padding: "2pt 3pt", borderBottom: "0.5pt solid #E2E8F0", textAlign: "center", fontFamily: "Courier New, monospace" }}>{row.sample_2 || "—"}</td>
                        <td style={{ padding: "2pt 3pt", borderBottom: "0.5pt solid #E2E8F0", textAlign: "center", fontFamily: "Courier New, monospace" }}>{row.sample_3 || "—"}</td>
                        <td style={{ padding: "2pt 3pt", borderBottom: "0.5pt solid #E2E8F0", textAlign: "center", fontFamily: "Courier New, monospace" }}>{row.sample_4 || "—"}</td>
                        <td style={{ padding: "2pt 3pt", borderBottom: "0.5pt solid #E2E8F0", textAlign: "center", fontFamily: "Courier New, monospace" }}>{row.sample_5 || "—"}</td>
                        <td style={{ padding: "2pt 3pt", borderBottom: "0.5pt solid #E2E8F0", textAlign: "center", fontWeight: "bold", color: isNC ? "#DC2626" : "#166534" }}>
                          {row.result === "conforming" ? "✓ OK" : row.result === "non_conforming" ? "✗ NC" : "—"}
                        </td>
                        <td style={{ padding: "2pt 3pt", borderBottom: "0.5pt solid #E2E8F0" }}>{row.measuring_instrument || "—"}</td>
                      </tr>
                    );
                  })}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
        <div style={{ marginTop: "4pt", fontSize: "7.5pt", fontFamily: "Arial" }}>
          {s2InspectedBy && <span>Inspected By: <strong>{s2InspectedBy}</strong></span>}
          {s2Date && <span> · Date: {new Date(s2Date).toLocaleDateString("en-IN")}</span>}
          <span> · Instrument Calibration records on file</span>
        </div>
      </div>

      {/* ── SECTION C — NON-CONFORMANCE REPORT (conditional) ── */}
      {hasNC && (
        <div style={{ marginBottom: "10pt", border: "1pt solid #FDE68A", background: "#FFFBEB", padding: "6pt" }}>
          <div style={{ fontWeight: "bold", fontSize: "8pt", color: "#92400E", marginBottom: "6pt", fontFamily: "Arial" }}>
            SECTION C — NON-CONFORMANCE REPORT
          </div>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "7.5pt", fontFamily: "Arial" }}>
            <thead>
              <tr style={{ background: "#FEF3C7" }}>
                {["Item", "Description", "Conforming Qty", "NC Qty", "Disposition"].map((h) => (
                  <th key={h} style={{ padding: "2pt 4pt", textAlign: "left", borderBottom: "0.5pt solid #FDE68A", fontWeight: "bold" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ncItems.map((nc, idx) => {
                const item = lineItems.find((i: GRNLineItem) => i.id === nc.lineItemId);
                const itemCode = item ? (item as any).drawing_number ?? "" : "";
                return (
                  <tr key={idx}>
                    <td style={{ padding: "2pt 4pt", borderBottom: "0.5pt solid #FDE68A", fontFamily: "Courier New, monospace" }}>{itemCode || "—"}</td>
                    <td style={{ padding: "2pt 4pt", borderBottom: "0.5pt solid #FDE68A" }}>{item?.description || "—"}</td>
                    <td style={{ padding: "2pt 4pt", borderBottom: "0.5pt solid #FDE68A", textAlign: "center" }}>{formatNumber(nc.conforming_qty ?? 0)}</td>
                    <td style={{ padding: "2pt 4pt", borderBottom: "0.5pt solid #FDE68A", textAlign: "center", fontWeight: "bold", color: "#DC2626" }}>{formatNumber(nc.non_conforming_qty ?? 0)}</td>
                    <td style={{ padding: "2pt 4pt", borderBottom: "0.5pt solid #FDE68A", textTransform: "capitalize" }}>{(nc.disposition || "—").replace(/_/g, " ")}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {ncItems.some((nc) => nc.disposition === "return_to_vendor") && (
            <div style={{ marginTop: "4pt", fontWeight: "bold", fontSize: "7.5pt", color: "#DC2626", fontFamily: "Arial" }}>
              ACTION REQUIRED: Vendor to collect non-conforming items and arrange replacement.
            </div>
          )}
          {s2Remarks && (
            <div style={{ marginTop: "4pt", fontSize: "7.5pt", fontFamily: "Arial" }}>
              <strong>QC REMARKS:</strong> {s2Remarks}
            </div>
          )}
          {verdict && (
            <div style={{
              display: "inline-block",
              marginTop: "6pt",
              padding: "3pt 8pt",
              border: `1pt solid ${verdict === "fully_accepted" ? "#166534" : verdict === "returned" ? "#DC2626" : "#92400E"}`,
              background: verdict === "fully_accepted" ? "#DCFCE7" : verdict === "returned" ? "#FEE2E2" : "#FEF3C7",
              color: verdict === "fully_accepted" ? "#166534" : verdict === "returned" ? "#DC2626" : "#92400E",
              fontWeight: "bold",
              fontSize: "8pt",
              fontFamily: "Arial",
            }}>
              Overall Verdict: {verdict.replace(/_/g, " ").toUpperCase()}
            </div>
          )}
        </div>
      )}

      {/* Spacer pushes Section D to bottom when content is short */}
      <div className="grn-spacer" />

      {/* ── SECTION D — AUTHORISATION ── */}
      <div className="grn-section-d">
        <div style={{ fontWeight: "bold", fontSize: "8pt", color: "#1E40AF", marginBottom: "6pt", fontFamily: "Arial" }}>
          SECTION D — AUTHORISATION
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "6pt" }}>
          {[
            { role: "RECEIVED BY (INWARD TEAM)", name: grn.quantitative_completed_by, date: grn.quantitative_completed_at ? new Date(grn.quantitative_completed_at).toLocaleDateString("en-IN") : "" },
            { role: "INSPECTED BY (QC TEAM)", name: s2InspectedBy, date: s2Date ? new Date(s2Date).toLocaleDateString("en-IN") : "" },
            { role: "APPROVED BY", name: s2ApprovedBy, date: "" },
          ].map(({ role, name, date }) => (
            <div key={role} style={{ border: "0.5pt solid #E2E8F0", padding: "6pt", textAlign: "center", fontFamily: "Arial" }}>
              <div style={{ fontSize: "6pt", textTransform: "uppercase", color: "#64748B", letterSpacing: "0.5pt", marginBottom: "4pt" }}>{role}</div>
              <div style={{ fontSize: "8pt", fontWeight: "bold", minHeight: "12pt" }}>{name || ""}</div>
              <div style={{ fontSize: "7pt", color: "#475569", marginTop: "2pt", minHeight: "10pt" }}>{date || ""}</div>
              <div style={{ borderTop: "0.5pt solid black", marginTop: "8pt", paddingTop: "2pt" }}>
                <span style={{ fontSize: "6pt", color: "#94A3B8" }}>Signature</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Footer note */}
      <div style={{ marginTop: "8pt", fontSize: "6.5pt", color: "#94A3B8", textAlign: "center", fontFamily: "Arial", borderTop: "0.5pt solid #E2E8F0", paddingTop: "4pt" }}>
        BizDocs · {grn.grn_number} · Printed {new Date().toLocaleDateString("en-IN")}
      </div>
    </div>
  );
}

// ── Main component ─────────────────────────────────────────────────────────────

export default function GRNDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { role, user } = useAuth();
  const isApprover = isEditApprover(user?.id);

  // Pending edit-requests for this GRN — drives the "Edit pending approval"
  // indicator and blocks duplicate submissions by non-approvers.
  const { data: pendingEditRequests = [] } = useQuery({
    queryKey: ["grn-edit-requests", id],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("edit_requests")
        .select("id, record_id, requested_by, requested_at")
        .eq("entity_type", "grn")
        .eq("entity_id", id)
        .eq("status", "pending");
      if (error) throw error;
      return (data ?? []) as Array<{ id: string; record_id: string; requested_by: string | null; requested_at: string }>;
    },
    enabled: !!id,
  });
  const hasPendingEdit = pendingEditRequests.length > 0;

  // ── Data fetch ────────────────────────────────────────────────────────────

  const newUx = useFeatureFlag("newux");
  const { data: grn, isLoading, dataUpdatedAt: grnLoadedAt } = useQuery({
    queryKey: ["grn-stages", id],
    queryFn: () => fetchGRNWithStages(id!),
    enabled: !!id,
  });

  // Allowed item options per DC-linked line (own item + approved conversions).
  // Non-fatal: on error the picker simply doesn't appear and receiving proceeds
  // with the item as issued.
  const { data: conversionOptions = {} } = useQuery({
    queryKey: ["grn-conversion-options", id],
    queryFn: () => fetchGrnConversionOptions((grn as any)?.company_id, grn),
    enabled: !!grn && !!(grn as any)?.linked_dc_id,
  });

  const { data: companySettings } = useQuery({
    queryKey: ["company-settings"],
    queryFn: fetchCompanySettings,
    staleTime: 5 * 60 * 1000,
  });

  const { data: linkedDC } = useQuery({
    queryKey: ["linked-dc", (grn as any)?.linked_dc_id],
    queryFn: async () => {
      const dcId = (grn as any)?.linked_dc_id;
      if (!dcId) return null;
      const { data } = await (supabase as any)
        .from("delivery_challans")
        .select(
          `id, dc_number, dc_date, status, nature_of_job_work, dc_type, party_name, party_phone, return_due_date,
           dc_line_items(description, drawing_number, nature_of_process, qty_nos, unit)`
        )
        .eq("id", dcId)
        .single();
      return data as {
        id: string;
        dc_number: string;
        dc_date: string;
        status: string;
        nature_of_job_work: string | null;
        dc_type: string | null;
        party_name: string | null;
        party_phone: string | null;
        return_due_date: string | null;
        dc_line_items: Array<{
          description: string | null;
          drawing_number: string | null;
          nature_of_process: string | null;
          qty_nos: number | null;
          unit: string | null;
        }> | null;
      } | null;
    },
    enabled: !!(grn as any)?.linked_dc_id,
  });

  const tolerancePct = Number((companySettings as any)?.over_receipt_tolerance_percent ?? 0);

  // ── Item type lookup for per-line Final GRN auto-detection ────────────────
  const { data: lineItemTypes } = useQuery({
    queryKey: ["grn-item-types", id],
    queryFn: async () => {
      const items = grn?.line_items ?? [];
      if (!items.length) return {} as Record<string, string>;
      const drawingNums = items.map((i) => (i as any).drawing_number).filter(Boolean) as string[];
      if (!drawingNums.length) return {} as Record<string, string>;
      const { data } = await (supabase as any)
        .from("items")
        .select("drawing_revision, item_type")
        .in("drawing_revision", drawingNums);
      return Object.fromEntries((data ?? []).map((r: any) => [r.drawing_revision, r.item_type])) as Record<string, string>;
    },
    enabled: !!grn?.line_items?.length,
  });

  // ── Delete dialog state ───────────────────────────────────────────────────
  const [deleteDialogOpen,    setDeleteDialogOpen]    = useState(false);
  const [deleteReason,        setDeleteReason]        = useState('');
  const [deleteCustomReason,  setDeleteCustomReason]  = useState('');
  const [deleteStockAction,   setDeleteStockAction]   = useState<GrnDeleteStockAction | ''>('');

  // ── Stage 1 state ─────────────────────────────────────────────────────────

  const [s1Lines,         setS1Lines]         = useState<S1Line[]>([]);
  const [s1VerifiedBy,    setS1VerifiedBy]    = useState("");
  const [s1Date,          setS1Date]          = useState(format(new Date(), "yyyy-MM-dd"));
  const [s1InvoiceNumber, setS1InvoiceNumber] = useState("");
  const [s1InvoiceDate,   setS1InvoiceDate]   = useState("");
  const [inwardSlNo,      setInwardSlNo]      = useState("");
  const [s1Notes,         setS1Notes]         = useState("");
  const [s1Editing,       setS1Editing]       = useState(false);
  const [s2Editing,       setS2Editing]       = useState(false);
  const [reverseGrnLine,  setReverseGrnLine]  = useState<S1Line | null>(null);

  // Backward path (DC_STAGE_FLOW_REDESIGN.md §10.2) — which of this GRN's
  // store-confirmed lines are job-card-linked, so the reverse action only
  // ever appears where rpc_reverse_grn_return actually applies. Read-only,
  // gates UI display only — never used for any stock/ledger decision.
  const dcLineIds = [...new Set(s1Lines.map(l => l.dc_line_item_id).filter(Boolean))] as string[];
  const { data: jobCardIdByDcLine = new Map<string, string>() } = useQuery({
    queryKey: ["dc-line-job-card-ids", dcLineIds.join(",")],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("dc_line_items")
        .select("id, job_card_id")
        .in("id", dcLineIds);
      if (error) throw error;
      const m = new Map<string, string>();
      for (const row of (data ?? []) as any[]) {
        if (row.job_card_id) m.set(row.id, row.job_card_id);
      }
      return m;
    },
    enabled: dcLineIds.length > 0,
  });

  // Current item-master code + description for this GRN's lines — display
  // only (see lineDisplayText). Company-scoped; a failed/unresolved lookup
  // simply leaves the stored line text on screen.
  const grnCompanyId = (grn as { company_id?: string } | undefined)?.company_id;
  const lineItemIds = [...new Set(s1Lines.map(l => l.item_id).filter(Boolean))].sort() as string[];
  const { data: itemMasterById } = useQuery({
    queryKey: ["grn-line-item-master", grnCompanyId, lineItemIds.join(",")],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("items")
        .select("id, item_code, description")
        .eq("company_id", grnCompanyId as string)
        .in("id", lineItemIds);
      if (error) throw error;
      const m = new Map<string, ItemMasterText>();
      for (const row of data ?? []) {
        m.set(row.id, { item_code: row.item_code ?? null, description: row.description ?? null });
      }
      return m;
    },
    enabled: !!grnCompanyId && lineItemIds.length > 0,
  });

  // ── Stage 2 state ─────────────────────────────────────────────────────────

  const [qcRows,        setQcRows]        = useState<QCRow[]>([]);
  const [ncSummaries,   setNcSummaries]   = useState<NCSummary[]>([]);
  // Dual-UOM: counted primary (e.g. NOS) per line for alt-basis lines whose
  // inward recorded primary as 0. Isolated from ncSummaries (blank until typed);
  // mapped into conforming_qty + primary_received at QC save only when entered.
  const [altCounted,    setAltCounted]    = useState<Record<string, string>>({});
  const [s2InspectedBy, setS2InspectedBy] = useState("");
  const [s2ApprovedBy,  setS2ApprovedBy]  = useState("");
  const [s2Date,        setS2Date]        = useState(format(new Date(), "yyyy-MM-dd"));
  const [s2Remarks,     setS2Remarks]     = useState("");

  // ── Scrap return state (Stage 1 — DC-GRN only) ────────────────────────────
  const [scrapReturned, setScrapReturned] = useState(false);
  const [scrapNotes,    setScrapNotes]    = useState("");
  const [jigReturnConfirmed, setJigReturnConfirmed] = useState<Set<string>>(new Set());
  const [scrapItems,    setScrapItems]    = useState<{material_type:string; quantity:string; unit:string; notes:string}[]>([]);

  // ── Final GRN / store confirmation state ──────────────────────────────────
  const [finalGrnPerLine,    setFinalGrnPerLine]   = useState<Record<string, boolean>>({});
  const [finalGrnReason,     setFinalGrnReason]    = useState("");
  const [showUntickDialog,   setShowUntickDialog]  = useState(false);
  const [untickReason,       setUntickReason]      = useState("");
  const [pendingUntickLineId, setPendingUntickLineId] = useState<string | null>(null);

  // ── Initialise from loaded GRN ────────────────────────────────────────────

  useEffect(() => {
    if (!grn) return;
    const g = grn as any;
    // Weldment lines never enter Stage 1/2 state — see deriveS1Lines.
    const items = (grn.line_items ?? []).filter((item: any) => !(item as any).is_weldment_receipt);

    // Stage 1
    setS1Lines(deriveS1Lines(grn));

    // Initialise jigReturnConfirmed from persisted jig_confirmed values
    setJigReturnConfirmed(
      new Set<string>(
        items
          .filter((item) => (item as any).jig_confirmed === true && item.id)
          .map((item) => item.id as string)
      )
    );

    // Stage 2 — QC rows from loaded measurements
    const existingMeasurements = grn.qc_measurements ?? [];
    if (existingMeasurements.length > 0) {
      setQcRows(
        existingMeasurements.map((m) => {
          const am = m as any;
          // Support both new conforming_qty/non_conforming_qty and legacy result field
          const confQty = am.conforming_qty != null
            ? String(am.conforming_qty)
            : (m.result === 'conforming' && m.qty_checked != null ? String(m.qty_checked) : '');
          const ncQty = am.non_conforming_qty != null
            ? String(am.non_conforming_qty)
            : (m.result === 'non_conforming' && m.qty_checked != null ? String(m.qty_checked) : '');
          return {
            lineItemId:           m.grn_line_item_id,
            sl_no:                m.sl_no,
            characteristic:       m.characteristic,
            specification:        m.specification ?? "",
            qty_checked:          m.qty_checked != null ? String(m.qty_checked) : "",
            sample_1:             m.sample_1 ?? "",
            sample_2:             m.sample_2 ?? "",
            sample_3:             m.sample_3 ?? "",
            sample_4:             m.sample_4 ?? "",
            sample_5:             m.sample_5 ?? "",
            conforming_qty:       confQty,
            conforming_qty_2:     am.conforming_qty_2 != null ? String(am.conforming_qty_2) : "",
            non_conforming_qty:   ncQty,
            measuring_instrument: m.measuring_instrument ?? "",
          };
        })
      );
    }

    // NC summaries
    setNcSummaries(
      items.map((item) => {
        const a = item as any;
        const recv = a.qty_matched_qty ?? a.received_qty ?? a.receiving_now ?? 0;
        return {
          lineItemId:         item.id ?? "",
          qty_inspected:      recv,
          conforming_qty:     a.conforming_qty ?? recv,
          non_conforming_qty: a.non_conforming_qty ?? 0,
          disposition:        (a.disposition as Disposition) ?? "",
          qc_notes:           a.qc_notes ?? "",
          accepted_qty_2:     a.accepted_qty_2 ?? null,
        };
      })
    );

    setS1VerifiedBy(g.quantitative_completed_by ?? "");
    setS1InvoiceNumber(g.vendor_invoice_number ?? "");
    setS1InvoiceDate(g.vendor_invoice_date ?? "");
    setInwardSlNo(g.inward_sl_no != null ? String(g.inward_sl_no) : "");
    setS2InspectedBy(g.quality_completed_by ?? "");
    setS2ApprovedBy(g.qc_approved_by ?? "");
    setS2Remarks(g.quality_remarks ?? "");
    // Initialize per-line Final GRN from saved line items. Seed only lines that
    // were explicitly saved as final (true); leave others unset so the editor's
    // checked-state falls back to the auto-detect suggestion (?? isAuto).
    const perLine: Record<string, boolean> = {};
    items.forEach((item) => {
      if ((item as any).is_final_grn === true) perLine[item.id ?? ""] = true;
    });
    setFinalGrnPerLine(perLine);
    setScrapReturned(g.scrap_returned ?? false);
    setScrapNotes(g.scrap_notes ?? "");
  }, [grn]);

  // Refetch live per-line aggregates (excluding this GRN) and patch S1 rows.
  // Snapshot fields on grn_line_items are frozen at GRN creation; this gives
  // the operator the up-to-the-second view across all sibling GRNs.
  useEffect(() => {
    if (!grn || !id) return;
    const g = grn as any;
    let cancelled = false;
    (async () => {
      try {
        if (g.grn_type === 'po_grn' && g.po_id) {
          const summary = await fetchPOReceiptSummary(g.po_id, id);
          if (cancelled) return;
          setS1Lines(prev => prev.map(l => {
            const key = l.po_line_item_id;
            if (!key) return l;
            const e = summary[key];
            if (!e) return l;
            return {
              ...l,
              prev_received_live: e.received,
              prev_accepted_live: e.accepted,
              prev_received_2: e.received_2,
              ordered_live: e.ordered ?? l.po_quantity,
              ordered_2_live: e.ordered_2 ?? null,
            };
          }));
          try {
            const consumed = await fetchPOConsumedQty(g.po_id, id);
            if (cancelled) return;
            setS1Lines(prev => prev.map(l => {
              const key = l.po_line_item_id;
              if (!key) return l;
              return { ...l, prev_consumed_live: consumed[key] ?? 0 };
            }));
          } catch (err) {
            // Keep the stricter gross prev_received_live; never loosen silently.
            console.error("Failed to load PO consumed quantities", err);
          }
        } else if ((g.grn_type === 'dc_grn') && g.linked_dc_id) {
          const summary = await fetchDCReceiptSummary(g.linked_dc_id, id);
          if (cancelled) return;
          setS1Lines(prev => prev.map(l => {
            const e = getDcLineReceipt(summary, l.dc_line_item_id, l.item_id, l.item_code);
            if (!e) return l;
            return { ...l, prev_received_live: e.received, prev_accepted_live: e.accepted, prev_received_2: e.received_2 };
          }));
        }
      } catch {
        // non-fatal — snapshot values remain
      }
    })();
    return () => { cancelled = true; };
  }, [grn, id]);

  // ── Draft persistence — Stage 1 + Stage 2 (per-GRN key) ──────────────────
  // Survives accidental tab close / route nav / token refresh while the
  // inspector is mid-entry. Only active while the GRN's grn_stage is still
  // 'quantitative_pending' or 'quality_pending' — once the stage is saved
  // server-side we drop the draft (server is source of truth).

  const grnDraftRestored = useRef(false);

  const isPendingStage = (stage: string | null | undefined): boolean =>
    stage === "quantitative_pending" || stage === "quality_pending";

  const clearGrnDraft = (grnId: string | undefined) => {
    if (!grnId) return;
    try { sessionStorage.removeItem(`bizdocs_draft_grn_${grnId}`); } catch { /* ignore */ }
  };

  // Restore on top of the freshly-prefilled state (prefill effect above runs
  // first because of source-order). One-shot per page mount.
  useEffect(() => {
    if (!grn || !id) return;
    if (grnDraftRestored.current) return;
    const stage = (grn as any).grn_stage as string | null;
    if (!isPendingStage(stage)) {
      // Stage already advanced — server is authoritative, nuke any stale draft
      clearGrnDraft(id);
      grnDraftRestored.current = true;
      return;
    }
    grnDraftRestored.current = true;
    try {
      const raw = sessionStorage.getItem(`bizdocs_draft_grn_${id}`);
      if (!raw) return;
      const draft = JSON.parse(raw) as {
        stage1?: {
          s1Lines?: S1Line[];
          s1VerifiedBy?: string;
          s1Date?: string;
          s1InvoiceNumber?: string;
          s1InvoiceDate?: string;
          inwardSlNo?: string;
          s1Notes?: string;
          jigReturnConfirmed?: string[];
        };
        stage2?: {
          qcRows?: QCRow[];
          ncSummaries?: NCSummary[];
          s2InspectedBy?: string;
          s2ApprovedBy?: string;
          s2Date?: string;
          s2Remarks?: string;
          scrapReturned?: boolean;
          scrapNotes?: string;
          finalGrnPerLine?: Record<string, boolean>;
        };
      };
      if (draft.stage1) {
        const s1 = draft.stage1;
        if (Array.isArray(s1.s1Lines)) setS1Lines(s1.s1Lines);
        if (typeof s1.s1VerifiedBy === "string") setS1VerifiedBy(s1.s1VerifiedBy);
        if (typeof s1.s1Date === "string") setS1Date(s1.s1Date);
        if (typeof s1.s1InvoiceNumber === "string") setS1InvoiceNumber(s1.s1InvoiceNumber);
        if (typeof s1.s1InvoiceDate === "string") setS1InvoiceDate(s1.s1InvoiceDate);
        if (typeof s1.inwardSlNo === "string") setInwardSlNo(s1.inwardSlNo);
        if (typeof s1.s1Notes === "string") setS1Notes(s1.s1Notes);
        if (Array.isArray(s1.jigReturnConfirmed)) {
          setJigReturnConfirmed(new Set(s1.jigReturnConfirmed));
        }
      }
      if (draft.stage2) {
        const s2 = draft.stage2;
        if (Array.isArray(s2.qcRows)) setQcRows(s2.qcRows);
        if (Array.isArray(s2.ncSummaries)) setNcSummaries(s2.ncSummaries);
        if (typeof s2.s2InspectedBy === "string") setS2InspectedBy(s2.s2InspectedBy);
        if (typeof s2.s2ApprovedBy === "string") setS2ApprovedBy(s2.s2ApprovedBy);
        if (typeof s2.s2Date === "string") setS2Date(s2.s2Date);
        if (typeof s2.s2Remarks === "string") setS2Remarks(s2.s2Remarks);
        if (typeof s2.scrapReturned === "boolean") setScrapReturned(s2.scrapReturned);
        if (typeof s2.scrapNotes === "string") setScrapNotes(s2.scrapNotes);
        if (s2.finalGrnPerLine && typeof s2.finalGrnPerLine === "object") {
          setFinalGrnPerLine(s2.finalGrnPerLine as Record<string, boolean>);
        }
      }
    } catch { /* ignore malformed draft */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grn, id]);

  // Save (debounced 500ms) — only while in a pending stage
  useEffect(() => {
    if (!id || !grn) return;
    const stage = (grn as any).grn_stage as string | null;
    if (!isPendingStage(stage)) return;
    const t = setTimeout(() => {
      try {
        sessionStorage.setItem(
          `bizdocs_draft_grn_${id}`,
          JSON.stringify({
            stage1: {
              s1Lines,
              s1VerifiedBy,
              s1Date,
              s1InvoiceNumber,
              s1InvoiceDate,
              inwardSlNo,
              s1Notes,
              jigReturnConfirmed: [...jigReturnConfirmed],
            },
            stage2: {
              qcRows,
              ncSummaries,
              s2InspectedBy,
              s2ApprovedBy,
              s2Date,
              s2Remarks,
              scrapReturned,
              scrapNotes,
              finalGrnPerLine,
            },
          }),
        );
      } catch { /* quota / disabled — ignore */ }
    }, 500);
    return () => clearTimeout(t);
  }, [
    id, grn,
    s1Lines, s1VerifiedBy, s1Date, s1InvoiceNumber, s1InvoiceDate, inwardSlNo, s1Notes,
    jigReturnConfirmed,
    qcRows, ncSummaries, s2InspectedBy, s2ApprovedBy, s2Date, s2Remarks,
    scrapReturned, scrapNotes, finalGrnPerLine,
  ]);

  // ── NC summary auto-update from QC rows ──────────────────────────────────

  useEffect(() => {
    if (!grn?.line_items) return;
    const items = grn.line_items.filter((item) => !(item as any).is_weldment_receipt);
    setNcSummaries((prev) =>
      items.map((item) => {
        const existing = prev.find((s) => s.lineItemId === item.id);
        const itemRows = qcRows.filter((r) => r.lineItemId === item.id);
        const hasNCRow = itemRows.some((r) => Number(r.non_conforming_qty) > 0);
        const recv = (item as any).qty_matched_qty ?? (item as any).received_qty ?? (item as any).receiving_now ?? item.po_quantity ?? 0;
        if (!hasNCRow) {
          return {
            lineItemId:         item.id ?? "",
            qty_inspected:      recv,
            conforming_qty:     recv,
            non_conforming_qty: 0,
            disposition:        "",
            qc_notes:           existing?.qc_notes ?? "",
            // FIX 1: preserve the interlinked header value — omitting it wiped
            // accepted_qty_2 to undefined on every qcRows change (broke the
            // header input for fully-conforming alt lines).
            accepted_qty_2:     existing?.accepted_qty_2 ?? null,
          };
        }
        // Derive nc qty from the max across rows for this item
        const totalNC = itemRows.reduce((s, r) => s + (Number(r.non_conforming_qty) || 0), 0);
        return existing
          ? { ...existing, non_conforming_qty: totalNC, conforming_qty: Math.max(0, recv - totalNC) }
          : {
              lineItemId:         item.id ?? "",
              qty_inspected:      recv,
              conforming_qty:     Math.max(0, recv - totalNC),
              non_conforming_qty: totalNC,
              disposition:        "",
              // FIX 1: keep accepted_qty_2 defined for consistency (null when no
              // prior summary exists).
              accepted_qty_2:     existing?.accepted_qty_2 ?? null,
            };
      })
    );
  }, [qcRows, grn?.line_items]);

  // ── Over-receipt tolerance tiers ─────────────────────────────────────────
  // For each line that is over the PO quantity, determine if it falls within
  // the configured tolerance (requires finance approval) or beyond it (hard
  // block). Uses live pending (current PO qty − prior receipts), not the
  // frozen pending_quantity snapshot — a receipt within the CURRENT PO qty
  // must not be flagged as over-receipt just because the PO was raised after
  // this GRN was created.
  // Transform lines (current item is a 'transform' target of the DC line) are
  // exempt: their received qty is an output count, not bounded by the DC qty.
  const transformLineIds = s1Lines
    .filter((l) => !!l.dc_line_item_id && isTransformSelection(conversionOptions[l.dc_line_item_id!], l.item_id))
    .map((l) => l.id);
  const overReceiptTiers = s1Lines.map((l) => {
    if (transformLineIds.includes(l.id)) return { line: l, tier: "ok" as const };
    const pending = s1LivePending(l);
    if (l.received_qty <= pending || pending <= 0) return { line: l, tier: "ok" as const };
    const tolerance_qty = Math.floor(pending * (tolerancePct / 100));
    const max_allowed   = pending + tolerance_qty;
    if (l.received_qty <= max_allowed) return { line: l, tier: "within_tolerance" as const, excess: l.received_qty - pending, max_allowed };
    return { line: l, tier: "beyond_tolerance" as const, max_allowed };
  });
  const withinToleranceItems = overReceiptTiers.filter((t) => t.tier === "within_tolerance");
  const beyondToleranceItems = overReceiptTiers.filter((t) => t.tier === "beyond_tolerance");

  // ── Mutations ─────────────────────────────────────────────────────────────

  const needsFinanceApproval = withinToleranceItems.length > 0 && beyondToleranceItems.length === 0;

  const s1Mutation = useMutation({
    mutationFn: async () => {
      const persistedById = new Map<string, any>(
        ((grn.line_items ?? []) as any[]).map((li: any) => [li.id, li]),
      );
      const lines: QuantitativeLineData[] = s1Lines.map((l) => {
        const tier = overReceiptTiers.find((t) => t.line.id === l.id);
        // Item conversion: only carry item_id (+ display cols) when the receiver
        // picked a different item than the DC issued. Absent otherwise, so a
        // normal receipt never writes item_id and never invokes the guard.
        const prev = persistedById.get(l.id);
        const itemChanged = !!l.dc_line_item_id && l.item_id != null && prev && l.item_id !== prev.item_id;
        return {
          id:                   l.id,
          received_qty:         l.received_qty,
          qty_matched:          l.qty_matched,
          condition_on_arrival: l.condition_on_arrival,
          packing_intact:       l.packing_intact,
          quantitative_notes:   l.notes || null,
          product_match:        l.product_match,
          matching_units:       l.matching_units,
          non_matching_units:   l.non_matching_units,
          mismatch_reason:      l.mismatch_reason || null,
          mismatch_disposition: l.mismatch_disposition || null,
          over_receipt_qty:     tier?.tier === "within_tolerance" ? (tier as any).excess : null,
          received_now_2:       (l.ordered_qty_2 ?? 0) > 0 ? (l.received_now_2 ?? null) : null,
          dc_line_item_id:      l.dc_line_item_id ?? null,
          stage1_rejected_qty:  l.stage1_rejected_qty > 0 ? l.stage1_rejected_qty : null,
          ...(itemChanged ? {
            item_id:        l.item_id,
            description:    l.description,
            drawing_number: l.item_code,
            unit:           l.unit,
          } : {}),
        };
      });

      // ── Edit-approval routing (Stage 1 RE-EDIT only) ─────────────────────────
      // A non-approver editing an already-completed Stage 1 (s1Editing) does NOT
      // write to the live row. Instead we diff each line against its persisted DB
      // values and file one edit_request per changed line for an approver to apply
      // later. First-time entry (s1Editing === false) and approvers keep the
      // existing direct save below — no behaviour change for them.
      if (s1Editing && !isApprover) {
        let submitted = 0;
        for (const ln of lines) {
          const prev = persistedById.get(ln.id);
          if (!prev) continue;
          const proposed = diffStage1LineForApproval(ln, prev, jigReturnConfirmed.has(ln.id));
          if (Object.keys(proposed).length === 0) continue;
          const { error } = await (supabase as any).rpc("rpc_submit_edit_request", {
            p_entity_type: "grn",
            p_entity_id: grn.id,
            p_table_name: "grn_line_items",
            p_record_id: ln.id,
            p_proposed_changes: proposed,
            p_reason: null,
          });
          if (error) throw new Error(friendlyEditRequestError(error));
          submitted++;
        }
        return { mode: "approval" as const, submitted };
      }

      const overrideStage = needsFinanceApproval ? "pending_finance_approval" : null;
      // Optional manual inward serial. Send null when blank/invalid; the DB
      // trigger derives inward_fy from grn_date — never send inward_fy here.
      const inwardSlNoParsed =
        inwardSlNo.trim() !== "" && Number.isFinite(Number(inwardSlNo)) && Number(inwardSlNo) > 0
          ? Math.trunc(Number(inwardSlNo))
          : null;
      await saveQuantitativeStage(id!, lines, s1VerifiedBy, s1InvoiceNumber || null, s1InvoiceDate || null, overrideStage, jigReturnConfirmed, inwardSlNoParsed);

      // Save scrap data for DC-GRNs
      await saveGRNScrapItems(id!, scrapReturned, scrapNotes || null,
        scrapItems.filter((r) => r.material_type.trim()).map((r) => ({
          material_type: r.material_type,
          quantity: r.quantity ? Number(r.quantity) : null,
          unit: r.unit || undefined,
          notes: r.notes || undefined,
        }))
      );

      // Insert finance approval notification if needed
      if (needsFinanceApproval) {
        try {
          const totalExcess = withinToleranceItems.reduce((sum, t) => sum + ((t as any).excess ?? 0), 0);
          await createNotification({
            company_id: g.company_id,
            type: "over_receipt_approval",
            title: "Over-Receipt GRN Requires Approval",
            message: `GRN ${g.grn_number} has ${totalExcess} over-received unit(s). Finance approval needed before QC can proceed.`,
            category: "action_required",
            priority: "high",
            link: `/grns/${id}`,
            target_role: "finance",
            reference_type: "grn",
            reference_id: id,
          });
        } catch {
          // Notifications table may not exist yet — non-fatal
        }
      }

      await logAudit("grn", id!, needsFinanceApproval ? "GRN Stage 1 — Pending Finance Approval" : "GRN Stage 1 Complete");
      return { mode: "direct" as const };
    },
    onSuccess: (result) => {
      // Approval path: DB row was NOT written — revert the buffer to persisted
      // values (the stale `grn` closure still holds them, since nothing changed)
      // so the read-only view never shows the edited values as if saved.
      if (result?.mode === "approval") {
        setS1Lines(deriveS1Lines(grn));
        setS1Editing(false);
        clearGrnDraft(id);
        queryClient.invalidateQueries({ queryKey: ["grn-stages", id] });
        queryClient.invalidateQueries({ queryKey: ["grn-edit-requests", id] });
        if (result.submitted === 0) {
          toast({ title: "No changes to submit", description: "Nothing was changed." });
        } else {
          toast({
            title: "Changes submitted for approval",
            description: "No changes have been applied yet.",
          });
        }
        return;
      }
      queryClient.invalidateQueries({ queryKey: ["grn-stages", id] });
      queryClient.invalidateQueries({ queryKey: ["grns"] });
      queryClient.invalidateQueries({ queryKey: ["pending-qc-grns"] });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
      clearGrnDraft(id);
      setS1Editing(false);
      if (needsFinanceApproval) {
        toast({ title: "Submitted for finance approval", description: "Finance team has been notified. QC will begin after approval." });
      } else {
        toast({ title: "Goods receipt recorded", description: "Ready for QC inspection." });
      }
    },
    onError: (err: any) => {
      // Duplicate inward serial — unique violation on ux_grns_inward_serial.
      const hitsInwardUnique =
        err?.code === '23505' &&
        (String(err?.message ?? '').includes('ux_grns_inward_serial') ||
          String(err?.details ?? '').includes('ux_grns_inward_serial'));
      if (hitsInwardUnique) {
        const d = new Date(grn.grn_date);
        const fy = d.getFullYear() - (d.getMonth() + 1 < 4 ? 1 : 0);
        toast({
          title: "Duplicate Inward Sl. No",
          description: `Inward Sl. No ${inwardSlNo.trim()} already used in FY ${fy}`,
          variant: "destructive",
        });
        return;
      }
      toast({ title: "Error saving Stage 1", description: err.message, variant: "destructive" });
    },
  });

  const s2Mutation = useMutation({
    mutationFn: async () => {
      // Save QC measurements
      const measurements: GRNQCMeasurement[] = qcRows.map((r) => ({
        grn_id:              id!,
        grn_line_item_id:    r.lineItemId,
        sl_no:               r.sl_no,
        characteristic:      r.characteristic,
        specification:       r.specification || undefined,
        qty_checked:         r.qty_checked ? Number(r.qty_checked) : undefined,
        sample_1:            r.sample_1 || undefined,
        sample_2:            r.sample_2 || undefined,
        sample_3:            r.sample_3 || undefined,
        sample_4:            r.sample_4 || undefined,
        sample_5:            r.sample_5 || undefined,
        conforming_qty:      r.conforming_qty ? Number(r.conforming_qty) : undefined,
        conforming_qty_2:    r.conforming_qty_2 ? Number(r.conforming_qty_2) : undefined,
        non_conforming_qty:  r.non_conforming_qty ? Number(r.non_conforming_qty) : undefined,
        measuring_instrument: r.measuring_instrument || undefined,
      }));
      await saveGRNQCMeasurements(id!, measurements);

      // Dual-UOM over-receipt pre-check — friendly, specific message before the
      // DB guard. Only for alt lines where a primary count was entered.
      for (const nc of ncSummaries) {
        const gl = (grn?.line_items ?? []).find((li) => li.id === nc.lineItemId) as any;
        const raw = altCounted[nc.lineItemId];
        if (gl?.unit_2 && raw != null && raw !== "") {
          const counted = Number(raw);
          const ordered = Number(gl.po_quantity ?? gl.ordered_qty ?? 0);
          if (ordered > 0 && counted > ordered) {
            throw new Error(
              `Counted ${counted} ${gl.unit ?? "NOS"} exceeds ${ordered} ordered on this PO line (${gl.description ?? gl.item_code ?? ""}). Reduce the count, or ask Purchasing to increase the PO.`
            );
          }
        }
      }

      // Save qualitative stage with nc summaries. For alt lines where a primary
      // count was entered, override conforming from the count and carry
      // primary_received so QC sets the primary received measure (stock posts via
      // the existing unchanged path). Blank count -> normal derivation.
      const lines: QualitativeLineData[] = ncSummaries.map((nc) => {
        const gl = (grn?.line_items ?? []).find((li) => li.id === nc.lineItemId) as any;
        const raw = altCounted[nc.lineItemId];
        const hasCounted = !!gl?.unit_2 && raw != null && raw !== "";
        const counted = hasCounted ? Number(raw) : null;
        // PART D: roll up alt-conforming across this line's QC rows (opt-in; null
        // when nothing entered). Just the sum — no alt-NC / alt-received.
        const conf2Total = qcRows
          .filter((r) => r.lineItemId === nc.lineItemId)
          .reduce((sum, r) => sum + (Number(r.conforming_qty_2) || 0), 0);
        return {
          id:                   nc.lineItemId,
          qty_inspected:        hasCounted ? (counted as number) : (nc.qty_inspected ?? (nc.conforming_qty + nc.non_conforming_qty)),
          inspection_method:    "100_percent" as InspectionMethod,
          conforming_qty:       hasCounted ? (counted as number) : nc.conforming_qty,
          non_conforming_qty:   nc.non_conforming_qty,
          non_conformance_type: null,
          deviation_description: null,
          disposition:          (nc.disposition || null) as Disposition | null,
          reference_drawing:    null,
          qc_notes:             nc.qc_notes || null,
          accepted_qty_2:       nc.accepted_qty_2 ?? null,
          primary_received:     hasCounted ? (counted as number) : null,
          conforming_qty_2:     conf2Total > 0 ? conf2Total : null,
        };
      });
      // Manual only, no auto-tick: exactly what the user checked is what saves.
      // Nothing is silently forced true for an untouched line.
      const perLineForSave: Record<string, boolean> = { ...finalGrnPerLine };
      const anyFinalGrn = Object.values(perLineForSave).some(v => v);
      const finalReasonPerLine: Record<string, string | null> = {};
      for (const [lid, isFinal] of Object.entries(perLineForSave)) {
        finalReasonPerLine[lid] = isFinal ? "marked final by user" : null;
      }
      const qcResult = await saveQualityStage(
        id!, lines, s2InspectedBy, s2Remarks || null, s2Date,
        s2ApprovedBy || null, anyFinalGrn, finalGrnReason || null, perLineForSave,
        finalReasonPerLine, { isEdit: s2Editing }
      );
      await logAudit("grn", id!, s2Editing ? "GRN Stage 2 QC edited" : (anyFinalGrn ? "GRN Stage 2 Complete — Final GRN" : "GRN Stage 2 Complete"));
      return qcResult;
    },
    onSuccess: (qcResult) => {
      const wasEdit = s2Editing;
      setS2Editing(false);
      queryClient.invalidateQueries({ queryKey: ["grn-stages", id] });
      queryClient.invalidateQueries({ queryKey: ["grns"] });
      queryClient.invalidateQueries({ queryKey: ["pending-qc-grns"] });
      queryClient.invalidateQueries({ queryKey: ["grn-nc-pending", id] });
      clearGrnDraft(id);
      toast({
        title: wasEdit ? "QC inspection updated" : "Quality inspection complete",
        description: wasEdit
          ? "Changes saved. Stock adjusted for any accepted-qty change."
          : (Object.values(finalGrnPerLine).some(v => v) ? "GRN is awaiting store confirmation." : "GRN is now closed."),
      });
      const warnings = qcResult?.stockWarnings ?? [];
      if (warnings.length > 0) {
        toast({
          title: "Some lines were not stock-credited",
          description: warnings.join("; "),
          variant: "destructive",
        });
      }
      const billingWarnings = qcResult?.billingWarnings ?? [];
      if (billingWarnings.length > 0) {
        toast({
          title: "Some lines billed on primary qty",
          description: billingWarnings.join("; "),
          variant: "destructive",
        });
      }
    },
    onError: (err: any) =>
      toast({ title: "Error saving Stage 2", description: err.message, variant: "destructive" }),
  });

  // ── Delete mutation ────────────────────────────────────────────────────────

  const deleteMutation = useMutation({
    mutationFn: async ({ reason, stockAction }: { reason: string; stockAction?: GrnDeleteStockAction }) => {
      await softDeleteGRN(id!, { deletion_reason: reason, stockAction });
      await logAudit("grn", id!, "deleted", { reason, stockAction });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["grns"] });
      queryClient.invalidateQueries({ queryKey: ["grn-stats"] });
      // Sidebar badges that read from grns / grn_line_items.
      queryClient.invalidateQueries({ queryKey: ["awaiting-store-count"] });
      queryClient.invalidateQueries({ queryKey: ["grn-qc-count-sidebar"] });
      queryClient.invalidateQueries({ queryKey: ["dc-return-qc-count-sidebar"] });
      toast({ title: "GRN deleted" });
      navigate("/grn");
    },
    onError: (err: any) => toast({ title: "Delete failed", description: err.message, variant: "destructive" }),
  });

  const getFinalReasonGRN = () =>
    deleteReason === 'other'
      ? deleteCustomReason.trim()
      : DELETION_REASONS_GRN.find(r => r.value === deleteReason)?.label ?? deleteReason;

  const handleConfirmDeleteGRN = () => {
    if (!deleteReason) return;
    if (deleteReason === 'other' && !deleteCustomReason.trim()) return;
    const isCompleted = COMPLETED_GRN_STAGES_SET.has(stage);
    const canDeleteCompleted = role === 'admin' || role === 'finance' || role === 'storekeeper';
    if (isCompleted && canDeleteCompleted && !deleteStockAction) return;
    const finalReason = getFinalReasonGRN();
    deleteMutation.mutate({
      reason: finalReason,
      stockAction: (isCompleted && canDeleteCompleted && deleteStockAction) ? deleteStockAction : undefined,
    });
  };

  // ── Handlers ──────────────────────────────────────────────────────────────

  const isDeletedOrCancelled = (grn as any)?.status === 'deleted' || (grn as any)?.status === 'cancelled';

  const handleS1Save = () => {
    if (isDeletedOrCancelled) return;
    if (s1Lines.some((l) => !l.received_qty && l.received_qty !== 0)) {
      toast({ title: "Received quantities required", variant: "destructive" });
      return;
    }
    if (!s1VerifiedBy.trim()) {
      toast({ title: "Verified By is required", variant: "destructive" });
      return;
    }
    if (!s1Date.trim()) {
      toast({ title: "Verification Date is required", variant: "destructive" });
      return;
    }
    // Jig confirmation is only required on the final batch — partial receipts
    // bypass the gate (jig return is logged when the receipt closes out the line).
    const unconfirmedJigLines = s1Lines.filter(l =>
      !!parseJigsSent(l.jigs_sent) &&
      isS1LineFinalBatch(l) &&
      !jigReturnConfirmed.has(l.id)
    );
    if (unconfirmedJigLines.length > 0) {
      toast({
        title: "Jig return confirmation required",
        description: "Please confirm return of all jigs before completing the final batch.",
        variant: "destructive",
      });
      return;
    }
    s1Mutation.mutate();
  };

  const handleS2Save = () => {
    if (isDeletedOrCancelled) return;
    if (!s2InspectedBy.trim()) {
      toast({ title: "Inspected By is required", variant: "destructive" });
      return;
    }
    if (!s2Date.trim()) {
      toast({ title: "Inspection Date is required", variant: "destructive" });
      return;
    }
    if (qcRows.filter((r) => r.characteristic.trim()).length === 0) {
      toast({ title: "At least one measurement row required", variant: "destructive" });
      return;
    }
    const ncItemsWithoutDisp = ncSummaries.filter(
      (s) => s.non_conforming_qty > 0 && !s.disposition
    );
    if (ncItemsWithoutDisp.length > 0) {
      toast({
        title: "Disposition required",
        description: "Select disposition for all items with non-conforming quantities.",
        variant: "destructive",
      });
      return;
    }
    // PART E: alternate-basis lines MUST carry an alt-conforming quantity. Read
    // rate_basis from editorLineItems — Part B threaded it in from the raw DB
    // line, so this object actually holds the value (not undefined). Roll up
    // conforming_qty_2 from the line's QC rows; block if an alt line has none.
    // Lines on 'primary' basis are unaffected.
    const altBasisMissing = editorLineItems.filter((li) => {
      if ((li.rate_basis ?? 'primary') !== 'alternate') return false;
      const total2 = qcRows
        .filter((r) => r.lineItemId === li.id)
        .reduce((sum, r) => sum + (Number(r.conforming_qty_2) || 0), 0);
      return !(total2 > 0);
    });
    if (altBasisMissing.length > 0) {
      const names = altBasisMissing.map((li) => li.item_code || li.description || li.id).join(", ");
      toast({
        title: "Alt-conforming quantity required",
        description: `Alternate-basis line(s) need an alt-conforming qty before saving: ${names}.`,
        variant: "destructive",
      });
      return;
    }
    s2Mutation.mutate();
  };

  const updateS1Line = (idx: number, field: keyof S1Line, value: unknown) => {
    setS1Lines((prev) => {
      const next = [...prev];
      next[idx] = { ...next[idx], [field]: value };
      return next;
    });
  };

  // Apply a conversion pick: set item_id plus the display columns so the line
  // stays truthful to the received item. The actual DB write happens in the
  // Stage 1 save, gated by the guard trigger.
  const convertS1LineItem = (idx: number, opt: GrnConversionOption) => {
    setS1Lines((prev) => {
      const next = [...prev];
      const cur = next[idx];
      // Quantities entered under the old item don't carry over when the line
      // moves to or from a transform target (coil count vs piece count): clear
      // them so the user enters the actual received count.
      const wasTransform = isTransformSelection(
        cur.dc_line_item_id ? conversionOptions[cur.dc_line_item_id] : undefined,
        cur.item_id,
      );
      const resetQty = opt.conversion_mode === "transform" || wasTransform
        ? {
            received_qty: 0,
            qty_matched: 0,
            matching_units: 0,
            non_matching_units: 0,
            product_match: "yes" as const,
            mismatch_reason: "",
            mismatch_disposition: "",
            stage1_rejected_qty: 0,
            received_now_2: null,
          }
        : {};
      next[idx] = {
        ...cur,
        item_id: opt.item_id,
        item_code: opt.item_code ?? cur.item_code,
        description: opt.description ?? cur.description,
        unit: opt.unit ?? cur.unit,
        ...resetQty,
      };
      return next;
    });
  };

  const addQCRow = (lineItemId: string) => {
    const itemRows = qcRows.filter((r) => r.lineItemId === lineItemId);
    const editorItem = editorLineItems.find((l) => l.id === lineItemId);
    const inspectQty = editorItem?.matching_units ?? editorItem?.received_qty ?? 0;
    const newRow: QCRow = {
      lineItemId,
      sl_no: itemRows.length + 1,
      characteristic: "",
      specification: "",
      qty_checked: inspectQty > 0 ? String(inspectQty) : "",
      sample_1: "", sample_2: "", sample_3: "", sample_4: "", sample_5: "",
      conforming_qty: inspectQty > 0 ? String(inspectQty) : "",
      conforming_qty_2: "",
      non_conforming_qty: "0",
      measuring_instrument: "",
    };
    setQcRows((prev) => [...prev, newRow]);
  };

  const changeQCRow = (globalIdx: number, field: keyof QCRow, value: string) => {
    setQcRows((prev) => {
      const next = [...prev];
      const row = { ...next[globalIdx], [field]: value };
      // Auto-derive non_conforming_qty when conforming_qty or qty_checked changes
      if (field === "conforming_qty" || field === "qty_checked") {
        const qty = Number(field === "qty_checked" ? value : row.qty_checked) || 0;
        const conf = Number(field === "conforming_qty" ? value : row.conforming_qty) || 0;
        row.non_conforming_qty = String(Math.max(0, qty - conf));
      }
      next[globalIdx] = row;
      return next;
    });
    // Row → header sync: whenever a per-row alt-conforming changes, reflect this
    // line's rolled-up SUM in the header "Alt qty accepted" display. Uses the
    // closure rows with `value` substituted for the edited row, and writes
    // ncSummaries directly (NOT via onChangeAccepted2) — so no header↔row loop.
    if (field === "conforming_qty_2") {
      const lineId = qcRows[globalIdx]?.lineItemId;
      if (lineId) {
        const sum = qcRows.reduce((s, r, i) => {
          if (r.lineItemId !== lineId) return s;
          const v = i === globalIdx ? value : (r.conforming_qty_2 ?? "");
          return s + (Number(v) || 0);
        }, 0);
        updateNCSummary(lineId, "accepted_qty_2", sum > 0 ? sum : null);
      }
    }
  };

  const deleteQCRow = (globalIdx: number) => {
    setQcRows((prev) => {
      const lineItemId = prev[globalIdx].lineItemId;
      const filtered = prev.filter((_, i) => i !== globalIdx);
      // Re-number sl_no for this item
      let sl = 1;
      return filtered.map((r) =>
        r.lineItemId === lineItemId ? { ...r, sl_no: sl++ } : r
      );
    });
  };

  const updateNCSummary = (lineItemId: string, field: keyof NCSummary, value: unknown) => {
    setNcSummaries((prev) =>
      prev.map((s) => s.lineItemId === lineItemId ? { ...s, [field]: value } : s)
    );
  };

  // Header "Alt qty accepted" → per-row conforming_qty_2 seed. Convenience only
  // (a default, never a lock): both fields stay independently editable, and the
  // header remains its own measure (accepted_qty_2 — may legitimately differ for
  // the accepted-NC case). Writes qcRows directly (NOT via changeQCRow), so no
  // header↔row loop. Part E still reads the per-row conforming_qty_2 sum.
  const handleAccepted2Change = (lineId: string, value: number | null) => {
    // Header is its own field — always update its display value.
    updateNCSummary(lineId, "accepted_qty_2", value);
    const seed = value == null ? "" : String(value);
    setQcRows((prev) => {
      const idxs = prev.reduce<number[]>((acc, r, i) => (r.lineItemId === lineId ? [...acc, i] : acc), []);
      if (idxs.length === 0) return prev;
      const allEmpty = idxs.every((i) => (prev[i].conforming_qty_2 ?? "") === "");
      // Exactly one row → seed it; multiple rows but ALL empty → seed row 1;
      // otherwise leave rows unchanged (don't guess a split; preserve any
      // per-row values the user already entered).
      if (idxs.length === 1 || allEmpty) {
        const target = idxs[0];
        return prev.map((r, i) => (i === target ? { ...r, conforming_qty_2: seed } : r));
      }
      return prev;
    });
  };

  // ── Derived state ─────────────────────────────────────────────────────────

  if (isLoading) {
    return <div className="p-6 text-muted-foreground text-sm animate-pulse">Loading GRN…</div>;
  }
  if (!grn) {
    return <div className="p-6 text-muted-foreground">GRN not found.</div>;
  }

  const g         = grn as any;
  const stage     = g.grn_stage ?? "draft";
  const verdict   = g.overall_quality_verdict as string | undefined;
  const s1Done    = ["quality_pending", "quality_done", "closed", "awaiting_store", "pending_finance_approval"].includes(stage);
  const s2Visible = ["quality_pending", "quality_done", "closed", "awaiting_store"].includes(stage);
  const s2Done    = ["quality_done", "closed", "awaiting_store"].includes(stage);
  const pendingFinanceApproval = stage === "pending_finance_approval";

  // ── Per-line Final GRN suggestion (hint text only — never gates checked
  // state or what gets saved; see the checkbox render above) ────────────────
  // PO-GRNs: every line is suggested (goods always go to store). DC-GRNs:
  // only specific item types.
  const autoFinalLines = new Set<string>(
    grn.grn_type === 'po_grn'
      ? (grn.line_items ?? []).map((item) => item.id ?? "")
      : (grn.line_items ?? [])
          .filter((item) => ["bought_out", "consumable", "service"].includes(lineItemTypes?.[(item as any).drawing_number ?? ""] ?? ""))
          .map((item) => item.id ?? "")
  );
  const showStorePanel = stage === "awaiting_store" && !g.store_confirmed;
  const s1RoleAllowed = role === 'admin' || role === 'finance' || role === 'inward_team';
  const s2RoleAllowed = role === 'admin' || role === 'finance' || role === 'qc_team';
  const s1Editable = s1RoleAllowed && (!s1Done || s1Editing) && !isDeletedOrCancelled;

  // Phase 1 QC edit gate — pre-store-confirm only: QC done, stage quality_done /
  // awaiting_store, and NO line store-confirmed yet. Once any line is store-confirmed
  // this is locked (Phase 2). Deleted/cancelled GRNs never editable.
  const anyLineStoreConfirmed = (g.store_confirmed === true) || s1Lines.some((l) => (l as any).store_confirmed === true);
  const s2Editable = s2RoleAllowed && s2Done && (stage === "quality_done" || stage === "awaiting_store") && !anyLineStoreConfirmed && !isDeletedOrCancelled;

  // New layout only: the Document flow panel's Next step. It scrolls to the
  // stage on this page, or opens the Inward Receipt Queue as "Go to Queue"
  // does. It saves nothing; the stage's own Save does that, as today.
  const goToStage = (stageId: string) => document.getElementById(stageId)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const grnNextStep: NextStep | null = isDeletedOrCancelled
    ? null
    : pendingFinanceApproval
    ? { label: "Stage 1 approval", waitingFor: "finance" }
    : stage === "draft" || stage === "quantitative_pending"
    ? s1RoleAllowed
      ? { label: "Record goods receipt", onClick: () => goToStage("grn-stage-1") }
      : { label: "Goods receipt", waitingFor: "the inward team" }
    : stage === "quality_pending"
    ? s2RoleAllowed
      ? { label: "Do QC", onClick: () => goToStage("grn-stage-2") }
      : { label: "QC", waitingFor: "the QC team" }
    : showStorePanel
    ? getRoleAccess(role as AppRole, "storekeeper-queue").canView
      ? { label: "Post to Store", onClick: () => navigate("/storekeeper-queue") }
      : { label: "Post to Store", waitingFor: "Store" }
    : null;

  // Legacy alias — any line that blocks the save button at all
  const overQtyLines = beyondToleranceItems.map((t) => t.line);
  const ncItemsWithData = ncSummaries.filter((s) => s.non_conforming_qty > 0);

  // Weldment receipts — excluded from s1Lines/ncSummaries (see deriveS1Lines);
  // read straight off the loaded GRN for their own panel + print rendering.
  const weldmentLines = (grn.line_items ?? []).filter((li) => (li as any).is_weldment_receipt === true);

  // For QCMeasurementEditor lineItems
  const editorLineItems = s1Lines.map((l) => {
    const gl = (grn.line_items ?? []).find((li) => li.id === l.id) as any;
    return {
      id: l.id,
      item_code: l.item_code,
      description: l.description,
      received_qty: l.received_qty,
      qty_matched: l.qty_matched,
      matching_units: l.matching_units,
      unit: gl?.unit ?? "",
      // Alt. Qty (secondary UOM) — static info for label + read-only display.
      unit_2: gl?.unit_2 ?? l.unit_2 ?? null,
      ordered_qty_2: l.ordered_2_live ?? gl?.ordered_qty_2 ?? l.ordered_qty_2 ?? null,
      received_now_2: gl?.received_now_2 ?? null,
      accepted_qty_2: gl?.accepted_qty_2 ?? null,
      // PART B: snapshotted rate basis from the raw DB line (carries the real
      // value). Drives the Part E hard-require guard — read from THIS object.
      rate_basis: (gl?.rate_basis ?? 'primary') as string,
      // Final GRN — PO lines get an editable box; DC lines (no PO line) don't.
      po_line_item_id: gl?.po_line_item_id ?? l.po_line_item_id ?? null,
      is_final_grn: gl?.is_final_grn ?? false,
      final_grn_auto_detected: gl?.final_grn_auto_detected ?? false,
      final_grn_reason: gl?.final_grn_reason ?? null,
    };
  });

  // Live editable alt-accepted values keyed by line id (drives the QC editor input).
  const accepted2ByLine: Record<string, number | null> = {};
  for (const nc of ncSummaries) accepted2ByLine[nc.lineItemId] = nc.accepted_qty_2 ?? null;

  // For print view - QC measurements from grn (after save) or from qcRows (before save)
  const printMeasurements: GRNQCMeasurement[] = s2Done
    ? (grn.qc_measurements ?? [])
    : qcRows
        .filter((r) => r.characteristic.trim())
        .map((r) => ({
          grn_id: id!,
          grn_line_item_id: r.lineItemId,
          sl_no: r.sl_no,
          characteristic: r.characteristic,
          specification: r.specification || undefined,
          qty_checked: r.qty_checked ? Number(r.qty_checked) : undefined,
          sample_1: r.sample_1 || undefined,
          sample_2: r.sample_2 || undefined,
          sample_3: r.sample_3 || undefined,
          sample_4: r.sample_4 || undefined,
          sample_5: r.sample_5 || undefined,
          conforming_qty: r.conforming_qty ? Number(r.conforming_qty) : undefined,
          non_conforming_qty: r.non_conforming_qty ? Number(r.non_conforming_qty) : undefined,
          measuring_instrument: r.measuring_instrument || undefined,
        }));

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="p-4 md:p-6 pb-16 space-y-6 w-full">

      {/* Print CSS */}
      <style>{`
        @media print {
          * { visibility: hidden; }
          #grn-print-view, #grn-print-view * { visibility: visible; }
          #grn-print-view { position: absolute; left: 0; top: 0; width: 100%; display: flex !important; flex-direction: column; box-sizing: border-box; }
          .grn-spacer { flex: 1; min-height: 0; }
          .grn-section-d { page-break-inside: avoid; break-inside: avoid; }
          @page {
            size: A4 portrait;
            margin: 12mm 14mm 12mm 14mm;
          }
          .print-no-break { page-break-inside: avoid; break-inside: avoid; }
          .print-page-break { page-break-before: always; break-before: always; }
          body { font-family: Arial, sans-serif; font-size: 8.5pt; color: #000; }
          table { font-size: 7.5pt; }
          thead { display: table-header-group; }
        }
      `}</style>

      {/* ── Back ── */}
      <button
        onClick={() => navigate("/grn")}
        className="flex items-center gap-1 text-sm text-slate-500 hover:text-slate-900 no-print"
      >
        <ChevronLeft className="h-4 w-4" /> Back to GRN Register
      </button>

      {/* ── Header ── */}
      <div className="paper-card space-y-4 no-print">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <p className="text-xs text-muted-foreground font-mono tracking-wider">{grn.grn_number}</p>
            <h1 className="text-xl font-bold text-slate-900 mt-0.5">
              {grn.vendor_name || "Goods Receipt Note"}
            </h1>
            <div className="flex flex-wrap gap-3 mt-1 text-xs text-slate-500">
              <span>
                {new Date(grn.grn_date).toLocaleDateString("en-IN", {
                  day: "2-digit", month: "short", year: "numeric",
                })}
              </span>
              {grn.inward_sl_no != null && (
                <span>Inward Sl. No: {grn.inward_sl_no}</span>
              )}
              {grn.po_number && (
                <span>
                  PO:{" "}
                  <button
                    className="text-primary hover:underline"
                    onClick={() => navigate(`/purchase-orders/${grn.po_id}`)}
                  >
                    {grn.po_number}
                  </button>
                </span>
              )}
              {(grn as any).linked_dc_number && (
                <span>
                  DC:{" "}
                  <button
                    className="text-primary hover:underline"
                    onClick={() => navigate(`/delivery-challans/${(grn as any).linked_dc_id}`)}
                  >
                    {(grn as any).linked_dc_number}
                  </button>
                  {linkedDC?.status && (
                    <span className="ml-1 text-slate-400">({linkedDC.status.replace(/_/g, " ")})</span>
                  )}
                </span>
              )}
              {g.vendor_invoice_number && <span>Invoice: {g.vendor_invoice_number}</span>}
              {g.vendor_invoice_date && (
                <span>Invoice Date: {new Date(g.vendor_invoice_date).toLocaleDateString("en-IN")}</span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {verdict && <VerdictBadge verdict={verdict} />}
            <Button variant="outline" size="sm" onClick={() => printWithLightMode()}>
              <Printer className="h-3.5 w-3.5 mr-1" /> Print GRN
            </Button>
            {!isDeletedOrCancelled && (
              <Button
                variant="outline"
                size="sm"
                className="text-destructive hover:text-destructive"
                onClick={() => { setDeleteReason(''); setDeleteCustomReason(''); setDeleteStockAction(''); setDeleteDialogOpen(true); }}
              >
                <Trash2 className="h-3.5 w-3.5 mr-1" /> Delete
              </Button>
            )}
          </div>
        </div>

        <div className="border-t border-slate-100 pt-3">
          <StageProgress stage={stage} />
        </div>
      </div>

      {/* New layout only (?newux=on): read-only document flow. Off by default. */}
      {newUx && id && (
        <div className="no-print print:hidden">
          <SafePanel name="document flow">
            <DocumentFlowPanel type="grn" id={id} status={stage} docNumber={g.grn_number} nextStep={grnNextStep} refreshKey={grnLoadedAt} />
          </SafePanel>
        </div>
      )}

      {/* ── Deleted / Cancelled banner ── */}
      {isDeletedOrCancelled && (
        <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 flex items-center gap-2 no-print">
          <AlertTriangle className="h-4 w-4 text-red-600 flex-shrink-0" />
          <span className="text-red-800 text-sm font-medium">This GRN has been deleted and is read-only. No changes can be made.</span>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════════
          STAGE 1 — GOODS RECEIPT
      ═══════════════════════════════════════════════════════════════════ */}
      <div id="grn-stage-1" className="rounded-xl border border-slate-200 bg-white overflow-hidden no-print scroll-mt-4">
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-slate-900">Stage 1 · Goods receipt</h2>
            <span className="inline-flex items-center rounded-full bg-slate-100 text-slate-600 px-2 py-0.5 text-[11px] font-medium">Inward team</span>
          </div>
          <div className="flex items-center gap-3">
            {/* Approver with a pending request → link to the review queue. */}
            {hasPendingEdit && isApprover && (
              <button
                type="button"
                onClick={() => navigate("/edit-approvals")}
                className="inline-flex items-center gap-1 rounded-full bg-amber-50 text-amber-700 border border-amber-200 px-2 py-0.5 text-[11px] font-medium hover:bg-amber-100"
              >
                <Clock className="h-3 w-3" /> {pendingEditRequests.length} edit{pendingEditRequests.length === 1 ? "" : "s"} pending — Review
              </button>
            )}
            {s1RoleAllowed && s1Done && !s1Editing && !isDeletedOrCancelled && (
              hasPendingEdit && !isApprover ? (
                // Non-approver with a request already in flight → block duplicates.
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 text-amber-700 border border-amber-200 px-2 py-0.5 text-[11px] font-medium">
                  <Clock className="h-3 w-3" /> Edit pending approval
                </span>
              ) : (
                <Button variant="outline" size="sm" className="text-blue-700 border-blue-300 bg-white" onClick={() => setS1Editing(true)}>
                  Edit Receipt
                </Button>
              )
            )}
            {s1Done && (
              <span className="inline-flex items-center gap-1 text-xs text-blue-700 font-semibold">
                <CheckCircle2 className="h-3.5 w-3.5" /> Complete
              </span>
            )}
          </div>
        </div>

        <div className="px-5 py-4 space-y-4">
          {/* Jig/Mould return alert — shown when DC included tooling.
              Confirmation is only required on the final batch (the receipt
              that closes out the line). Partial batches show an info note. */}
          {(() => {
            const jigLines = s1Lines.filter(l => !!parseJigsSent(l.jigs_sent));
            if (jigLines.length === 0) return null;
            const finalJigLines = jigLines.filter(isS1LineFinalBatch);
            const allFinalConfirmed = finalJigLines.length > 0 &&
              finalJigLines.every(l => jigReturnConfirmed.has(l.id));
            const headerTone = finalJigLines.length === 0
              ? "bg-slate-50 border-slate-200"
              : allFinalConfirmed
                ? "bg-emerald-50 border-emerald-300"
                : "bg-amber-50 border-amber-300";
            const headerIcon = finalJigLines.length === 0
              ? "ℹ️"
              : allFinalConfirmed ? "✅" : "⚠️";
            const headerTextCls = finalJigLines.length === 0
              ? "text-slate-700"
              : allFinalConfirmed ? "text-emerald-800" : "text-amber-800";
            return (
              <div className={`border rounded-lg p-3 ${headerTone}`}>
                <div className="flex items-start gap-2">
                  <span className="text-base">{headerIcon}</span>
                  <div className="flex-1 space-y-2">
                    <p className={`font-medium text-sm ${headerTextCls}`}>
                      Jig/Mould sent with this DC — confirm return on final batch
                    </p>
                    {jigLines.map((line) => {
                      const isFinal = isS1LineFinalBatch(line);
                      if (!isFinal) {
                        return (
                          <p key={line.id} className="flex items-start gap-2 text-xs text-slate-600">
                            <Info className="h-3.5 w-3.5 mt-0.5 shrink-0 text-slate-400" />
                            <span>
                              <span className="font-mono text-slate-700">{parseJigsSent(line.jigs_sent)}</span>
                              {" "}— Partial receipt — jig return confirmation will be required on the final batch.
                            </span>
                          </p>
                        );
                      }
                      const confirmed = jigReturnConfirmed.has(line.id);
                      return (
                        <label key={line.id} className="flex items-start gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={confirmed}
                            onChange={(e) => {
                              setJigReturnConfirmed(prev => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(line.id);
                                else next.delete(line.id);
                                return next;
                              });
                            }}
                            className="h-4 w-4 mt-0.5 accent-amber-600 cursor-pointer shrink-0"
                          />
                          <span className={`text-sm ${confirmed ? "line-through text-slate-400" : "text-amber-700"}`}>
                            Confirm jig has been returned by vendor (final batch) — {parseJigsSent(line.jigs_sent)}
                          </span>
                        </label>
                      );
                    })}
                    {finalJigLines.length > 0 && !allFinalConfirmed && (
                      <p className="text-xs text-amber-600 font-medium">
                        All jig/mould returns must be confirmed before Stage 1 can be saved.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            );
          })()}
          {/* DC job-work context — only for dc_grn with a linked DC */}
          {g.grn_type === 'dc_grn' && g.linked_dc_id && linkedDC && (
            <div className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/30 p-4 mb-4">
              <div className="flex items-center gap-2 mb-2">
                <Info className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <span className="font-semibold text-blue-800 dark:text-blue-300">
                  Material returned from job work
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-xs text-slate-700 dark:text-slate-200">
                {linkedDC.party_name && (
                  <div><span className="text-muted-foreground">Party:</span> <span className="font-medium">{linkedDC.party_name}</span>{linkedDC.party_phone ? <span className="text-muted-foreground"> · {linkedDC.party_phone}</span> : null}</div>
                )}
                {linkedDC.nature_of_job_work && (
                  <div><span className="text-muted-foreground">Process / Job Work:</span> <span className="font-medium">{linkedDC.nature_of_job_work}</span></div>
                )}
                {linkedDC.dc_type && (
                  <div><span className="text-muted-foreground">DC Type:</span> <span className="font-medium capitalize">{linkedDC.dc_type.replace(/_/g, ' ')}</span></div>
                )}
                {linkedDC.dc_number && (
                  <div><span className="text-muted-foreground">DC Number:</span> <span className="font-mono font-medium">{linkedDC.dc_number}</span></div>
                )}
                {linkedDC.return_due_date && (
                  <div><span className="text-muted-foreground">Return Due:</span> <span className="font-medium">{new Date(linkedDC.return_due_date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</span></div>
                )}
              </div>
              {(linkedDC.dc_line_items ?? []).length > 0 && (
                <div className="mt-3 pt-3 border-t border-blue-200/70 dark:border-blue-800/60">
                  <p className="text-xs font-semibold text-blue-800 dark:text-blue-300 mb-1.5">Items sent for processing</p>
                  <div className="overflow-x-auto rounded border border-blue-200/70 dark:border-blue-800/60 bg-white/60 dark:bg-blue-950/20">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-left text-[11px] uppercase tracking-wide text-blue-800/70 dark:text-blue-300/80 bg-blue-100/40 dark:bg-blue-900/30">
                          <th className="px-2 py-1.5 font-semibold">Drawing No.</th>
                          <th className="px-2 py-1.5 font-semibold">Description</th>
                          <th className="px-2 py-1.5 font-semibold">Stage / Process</th>
                          <th className="px-2 py-1.5 font-semibold text-right">Qty Sent</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(linkedDC.dc_line_items ?? []).map((dli, idx) => (
                          <tr key={idx} className="border-t border-blue-200/40 dark:border-blue-800/40">
                            <td className="px-2 py-1 font-mono text-slate-700 dark:text-slate-200">{dli.drawing_number ?? '—'}</td>
                            <td className="px-2 py-1 text-slate-700 dark:text-slate-200">{dli.description ?? '—'}</td>
                            <td className="px-2 py-1 text-slate-700 dark:text-slate-200">{dli.nature_of_process ?? '—'}</td>
                            <td className="px-2 py-1 text-right font-mono text-slate-700 dark:text-slate-200">
                              {formatNumber(dli.qty_nos ?? 0)} {dli.unit ?? ''}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
          {/* Weldment receipts — dc_grn only. Fully independent of the Stage 1/2
              tables above: these lines never enter s1Lines/ncSummaries. */}
          {g.grn_type === 'dc_grn' && g.linked_dc_id && (weldmentLines.length > 0 || !g.store_confirmed) && (
            <WeldmentLinesPanel
              grnId={id!}
              dcId={g.linked_dc_id}
              lines={weldmentLines}
              canManage={s1RoleAllowed && !isDeletedOrCancelled}
              allowAdd={s1RoleAllowed && !isDeletedOrCancelled && !g.store_confirmed}
            />
          )}
          {s1Editable ? (
            <Stage1Table
              lines={s1Lines}
              onChange={updateS1Line}
              disabled={isDeletedOrCancelled}
              overQtyIds={overQtyLines.map(l => l.id)}
              withinToleranceIds={withinToleranceItems.map(t => t.line.id)}
              tolerancePct={tolerancePct}
              conversionOptions={conversionOptions}
              onConvertItem={convertS1LineItem}
              transformLineIds={transformLineIds}
              itemMaster={itemMasterById}
            />
          ) : (
            <Stage1ReadOnly
              lines={s1Lines}
              isDcGrn={!!g.linked_dc_id}
              jobCardIdByDcLine={jobCardIdByDcLine}
              onReverse={setReverseGrnLine}
              itemMaster={itemMasterById}
            />
          )}

          {s1Editable && (
            <>
              {/* Scrap Return section — DC-GRN only */}
              {g.linked_dc_id && (
                <div className="border border-slate-200 rounded-lg p-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      id="scrap-returned"
                      checked={scrapReturned}
                      onChange={(e) => setScrapReturned(e.target.checked)}
                      className="h-4 w-4 accent-blue-600 cursor-pointer"
                    />
                    <label htmlFor="scrap-returned" className="text-xs font-medium text-slate-700 cursor-pointer">
                      Has scrap been returned by the vendor?
                    </label>
                  </div>
                  {scrapReturned && (
                    <div className="space-y-2">
                      <div className="overflow-x-auto rounded border border-slate-200">
                        <table className="w-full text-xs border-collapse">
                          <thead>
                            <tr className="bg-slate-50 text-slate-500 uppercase tracking-wide">
                              <th className="text-left px-3 py-2 font-semibold">Material Type</th>
                              <th className="text-right px-3 py-2 font-semibold w-24">Qty</th>
                              <th className="text-center px-3 py-2 font-semibold w-28">Unit</th>
                              <th className="text-left px-3 py-2 font-semibold">Notes</th>
                              <th className="px-2 py-2 w-8"></th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {scrapItems.map((row, idx) => (
                              <tr key={idx} className="bg-white">
                                <td className="px-3 py-1.5">
                                  <input
                                    className="w-full bg-transparent border-b border-slate-200 focus:outline-none focus:border-blue-400 text-xs py-0.5"
                                    value={row.material_type}
                                    placeholder="e.g. Steel offcuts"
                                    onChange={(e) => setScrapItems((prev) => prev.map((r, i) => i === idx ? { ...r, material_type: e.target.value } : r))}
                                  />
                                </td>
                                <td className="px-3 py-1.5">
                                  <input
                                    type="number"
                                    className="w-full text-right bg-transparent border-b border-slate-200 focus:outline-none focus:border-blue-400 text-xs py-0.5"
                                    value={row.quantity}
                                    min={0}
                                    onChange={(e) => setScrapItems((prev) => prev.map((r, i) => i === idx ? { ...r, quantity: e.target.value } : r))}
                                  />
                                </td>
                                <td className="px-3 py-1.5">
                                  <select
                                    className="w-full border border-slate-200 rounded px-1.5 py-0.5 text-xs focus:outline-none"
                                    value={row.unit}
                                    onChange={(e) => setScrapItems((prev) => prev.map((r, i) => i === idx ? { ...r, unit: e.target.value } : r))}
                                  >
                                    <option value="">—</option>
                                    {UNITS.map((u) => (
                                      <option key={u} value={u}>{u}</option>
                                    ))}
                                  </select>
                                </td>
                                <td className="px-3 py-1.5">
                                  <input
                                    className="w-full bg-transparent border-b border-slate-200 focus:outline-none focus:border-blue-400 text-xs py-0.5"
                                    value={row.notes}
                                    placeholder="Optional notes…"
                                    onChange={(e) => setScrapItems((prev) => prev.map((r, i) => i === idx ? { ...r, notes: e.target.value } : r))}
                                  />
                                </td>
                                <td className="px-2 py-1.5 text-center">
                                  <button type="button" onClick={() => setScrapItems((prev) => prev.filter((_, i) => i !== idx))} className="text-slate-300 hover:text-red-500">
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      <button
                        type="button"
                        onClick={() => setScrapItems((prev) => [...prev, { material_type: "", quantity: "", unit: "", notes: "" }])}
                        className="text-xs px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-600 font-medium flex items-center gap-1"
                      >
                        <Plus className="h-3 w-3" /> Add Material
                      </button>
                      <p className="text-xs text-slate-400">Scrap details will be recorded in the Scrap Register.</p>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-3 border-t border-blue-100">
                <div>
                  <Label className="text-xs font-medium text-slate-600">Vendor Invoice No.</Label>
                  <Input value={s1InvoiceNumber} onChange={(e) => setS1InvoiceNumber(e.target.value)} className="mt-1 text-sm" placeholder="e.g. INV-001" />
                </div>
                <div>
                  <Label className="text-xs font-medium text-slate-600">Invoice Date</Label>
                  <Input type="date" value={s1InvoiceDate} onChange={(e) => setS1InvoiceDate(e.target.value)} className="mt-1 text-sm" />
                </div>
                <div>
                  <Label className="text-xs font-medium text-slate-600">Verified By <span className="text-red-400">*</span></Label>
                  <Input value={s1VerifiedBy} onChange={(e) => setS1VerifiedBy(e.target.value)} className="mt-1 text-sm" placeholder="Name" />
                </div>
                <div>
                  <Label className="text-xs font-medium text-slate-600">Verification Date <span className="text-red-400">*</span></Label>
                  <Input type="date" value={s1Date} onChange={(e) => setS1Date(e.target.value)} className="mt-1 text-sm" />
                </div>
                <div>
                  <Label className="text-xs font-medium text-slate-600">Inward Sl. No</Label>
                  <Input
                    type="number"
                    min={1}
                    step={1}
                    value={inwardSlNo}
                    onChange={(e) => setInwardSlNo(e.target.value)}
                    className="mt-1 text-sm"
                    placeholder="Optional"
                  />
                </div>
              </div>
              <div>
                <Label className="text-xs font-medium text-slate-600">Receipt Notes</Label>
                <Textarea value={s1Notes} onChange={(e) => setS1Notes(e.target.value)} className="mt-1 text-sm" rows={2} placeholder="Overall notes for this delivery (optional)…" />
              </div>
              {/* Within-tolerance warning banner */}
              {withinToleranceItems.length > 0 && beyondToleranceItems.length === 0 && (
                <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
                  <span>
                    <strong>Over-receipt within {tolerancePct}% tolerance.</strong>{" "}
                    {withinToleranceItems.length} line{withinToleranceItems.length > 1 ? "s" : ""} received above PO quantity.
                    Submitting will send this GRN to finance for approval before QC proceeds.
                  </span>
                </div>
              )}

              {/* Beyond-tolerance error banner */}
              {beyondToleranceItems.length > 0 && (
                <div className="flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" />
                  <span>
                    <strong>Quantity exceeds maximum allowed.</strong>{" "}
                    {beyondToleranceItems.length} line{beyondToleranceItems.length > 1 ? "s exceed" : " exceeds"} the{" "}
                    {tolerancePct > 0 ? `${tolerancePct}% tolerance limit` : "PO quantity"}. Edit the received quantity or amend the PO to proceed.
                  </span>
                </div>
              )}

              <Button
                onClick={handleS1Save}
                disabled={
                  s1Mutation.isPending ||
                  isDeletedOrCancelled ||
                  overQtyLines.length > 0 ||
                  s1Lines.filter(l => !!parseJigsSent(l.jigs_sent) && isS1LineFinalBatch(l))
                         .some(l => !jigReturnConfirmed.has(l.id))
                }
                className={`w-full text-white ${needsFinanceApproval ? "bg-amber-600 hover:bg-amber-700" : "bg-primary hover:bg-primary/90 text-primary-foreground"}`}
              >
                {s1Mutation.isPending
                  ? "Saving…"
                  : needsFinanceApproval
                  ? "Submit for Finance Approval"
                  : "Save — Stage 1 Complete"}
              </Button>
            </>
          )}

          {!s1Editable && (
            <div className="flex flex-wrap gap-4 text-xs text-slate-500 pt-1">
              {g.quantitative_completed_by && (
                <span>Verified by: <strong className="text-slate-700">{g.quantitative_completed_by}</strong></span>
              )}
              {g.quantitative_completed_at && (
                <span>on {new Date(g.quantitative_completed_at).toLocaleDateString("en-IN")}</span>
              )}
              {g.vendor_invoice_number && (
                <span>Invoice: <strong className="text-slate-700">{g.vendor_invoice_number}</strong></span>
              )}
              {g.vendor_invoice_date && (
                <span>Invoice Date: <strong className="text-slate-700">{new Date(g.vendor_invoice_date).toLocaleDateString("en-IN")}</strong></span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ═══════════════════════════════════════════════════════════════════
          FINANCE APPROVAL (when pending_finance_approval)
      ═══════════════════════════════════════════════════════════════════ */}
      {pendingFinanceApproval && (
        <GRNFinanceApproval
          grnId={id!}
          grnNumber={g.grn_number ?? ""}
          role={role}
          overReceiptLines={withinToleranceItems.map((t) => ({
            id: t.line.id,
            item_code: t.line.item_code,
            description: t.line.description,
            pending_quantity: s1LivePending(t.line),
            received_qty: t.line.received_qty,
            unit: t.line.unit,
          }))}
        />
      )}

      {/* ═══════════════════════════════════════════════════════════════════
          STAGE 2 — QUALITY INSPECTION
      ═══════════════════════════════════════════════════════════════════ */}
      {s2Visible && (
        <div id="grn-stage-2" className="rounded-xl border border-slate-200 bg-white overflow-hidden no-print scroll-mt-4">
          <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900">Stage 2 · Quality inspection</h2>
              <span className="inline-flex items-center rounded-full bg-slate-100 text-slate-600 px-2 py-0.5 text-[11px] font-medium">QC team</span>
            </div>
            <div className="flex items-center gap-3">
              {s2Editable && !s2Editing && (
                <Button variant="outline" size="sm" className="text-purple-700 border-purple-300 bg-white" onClick={() => setS2Editing(true)}>
                  Reopen / Edit QC
                </Button>
              )}
              {s2Editing && (
                <span className="inline-flex items-center gap-1 text-xs text-amber-700 font-semibold">Editing…</span>
              )}
              {s2Done && !s2Editing && (
                <span className="inline-flex items-center gap-1 text-xs text-purple-700 font-semibold">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Complete
                </span>
              )}
            </div>
          </div>

          <div className="px-5 py-4 space-y-5">
            {(s2RoleAllowed && !isDeletedOrCancelled && (!s2Done || s2Editing)) ? (
              <>
                {/* QC measurement tables per item */}
                <QCMeasurementEditor
                  lineItems={editorLineItems}
                  qcRows={qcRows}
                  onAddRow={addQCRow}
                  onChangeRow={changeQCRow}
                  onDeleteRow={deleteQCRow}
                  disabled={isDeletedOrCancelled}
                  finalGrnPerLine={finalGrnPerLine}
                  autoFinalLines={autoFinalLines}
                  isDeletedOrCancelled={isDeletedOrCancelled}
                  setPendingUntickLineId={setPendingUntickLineId}
                  setShowUntickDialog={setShowUntickDialog}
                  setFinalGrnPerLine={setFinalGrnPerLine}
                  isSavedFinalGrn={g.is_final_grn ?? false}
                  accepted2ByLine={accepted2ByLine}
                  onChangeAccepted2={handleAccepted2Change}
                  altCountedByLine={altCounted}
                  onChangeAltCounted={(lineId, value) => setAltCounted((prev) => ({ ...prev, [lineId]: value }))}
                />

                {/* NC Summary — only for items with non_conforming rows */}
                {ncItemsWithData.length > 0 && (
                  <div className="border border-amber-200 bg-amber-50/30 rounded-lg p-4 space-y-3">
                    <p className="text-xs font-semibold text-amber-800 uppercase tracking-wide">Non-Conformance Summary</p>
                    {ncItemsWithData.map((nc) => {
                      const item = s1Lines.find((l) => l.id === nc.lineItemId);
                      const unit = (grn.line_items ?? []).find((li) => li.id === nc.lineItemId)?.unit ?? "";
                      if (!item) return null;
                      const ordered = item.ordered_live ?? item.po_quantity;
                      const prevRcvd = item.prev_received_live;
                      const prevAcc = item.prev_accepted_live;
                      const thisReceived = item.received_qty;
                      const thisRejected = Number(nc.non_conforming_qty ?? 0);
                      const pendingS2 = ordered - (item.prev_consumed_live ?? prevRcvd) - thisReceived;
                      const overReceiptS2 = pendingS2 < 0;
                      return (
                        <div key={nc.lineItemId} className="flex flex-col gap-2 border-b border-amber-100 pb-3 last:border-b-0 last:pb-0">
                          {/* Per-line info badge row — context for the QC inspector */}
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 border-b border-amber-100 pb-2">
                            <span>Ordered: <strong className="text-slate-700 font-mono">{formatNumber(ordered)} {unit}</strong></span>
                            <span className="text-slate-300">·</span>
                            <span>Prev Rcvd: <strong className="text-slate-700 font-mono">{formatNumber(prevRcvd)}</strong></span>
                            <span className="text-slate-300">·</span>
                            <span>Prev Accepted: <strong className="text-slate-700 font-mono">{formatNumber(prevAcc)}</strong></span>
                            <span className="text-slate-300">·</span>
                            <span>This GRN: <strong className="text-slate-700 font-mono">{formatNumber(thisReceived)}</strong> received, <strong className="text-slate-700 font-mono">{formatNumber(thisRejected)}</strong> rejected</span>
                          </div>
                          {overReceiptS2 && (
                            <div className="flex items-start gap-2 px-2 py-1.5 rounded bg-red-50 border border-red-200 text-xs text-red-700">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                              <span>Over-receipt by {Math.abs(pendingS2)} units — please reach out to the purchase team to edit the ordered quantities to match the additional quantities.</span>
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-3 text-xs">
                            <span className="font-mono text-slate-500">{item.item_code || "—"}</span>
                            <span className="font-medium text-slate-700">{item.description}</span>
                            <span className="text-green-700">Conforming: <strong>{formatNumber(nc.conforming_qty ?? 0)} {unit}</strong></span>
                            <span className="text-amber-700">Non-Conforming: <strong>{formatNumber(nc.non_conforming_qty ?? 0)} {unit}</strong></span>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-slate-500">Disposition:</span>
                              <select
                                className="border border-amber-300 rounded px-2 py-0.5 text-xs bg-white focus:outline-none focus:ring-1 focus:ring-amber-400"
                                value={nc.disposition}
                                onChange={(e) => updateNCSummary(nc.lineItemId, "disposition", e.target.value as Disposition)}
                              >
                                <option value="">Select…</option>
                                {DISPOSITIONS.map((d) => (
                                  <option key={d.value} value={d.value}>{d.label}</option>
                                ))}
                              </select>
                              {nc.disposition === "rework_our_scope" && (
                                <span className="text-blue-600 text-[10px] italic">Note: Raise an internal work order or job card to track this rework.</span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5">
                              <Label className="text-xs text-slate-500">Conf. Qty:</Label>
                              <input
                                type="number"
                                className="w-16 border border-slate-200 rounded px-2 py-0.5 text-xs text-right"
                                value={nc.conforming_qty}
                                min={0}
                                onChange={(e) => updateNCSummary(nc.lineItemId, "conforming_qty", Number(e.target.value))}
                              />
                            </div>
                            <div className="flex items-center gap-1.5">
                              <Label className="text-xs text-slate-500">NC Qty:</Label>
                              <input
                                type="number"
                                className="w-16 border border-amber-300 bg-amber-50 rounded px-2 py-0.5 text-xs text-right"
                                value={nc.non_conforming_qty}
                                min={0}
                                onChange={(e) => updateNCSummary(nc.lineItemId, "non_conforming_qty", Number(e.target.value))}
                              />
                            </div>
                          </div>
                          <div className="flex flex-col gap-0.5">
                            <label className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">QC Notes</label>
                            <textarea
                              className="w-full border border-slate-200 rounded px-2 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-purple-400 resize-none"
                              rows={2}
                              value={nc.qc_notes ?? ""}
                              placeholder="Record specific non-conformance details, corrective actions, or observations…"
                              onChange={(e) => updateNCSummary(nc.lineItemId, "qc_notes", e.target.value)}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Below-table fields */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-3 border-t border-purple-100">
                  <div className="md:col-span-2">
                    <Label className="text-xs font-medium text-slate-600">Overall Quality Remarks</Label>
                    <Textarea
                      value={s2Remarks}
                      onChange={(e) => setS2Remarks(e.target.value)}
                      className="mt-1 text-sm"
                      rows={2}
                      placeholder="Overall QC assessment, observations, corrective actions requested…"
                    />
                  </div>
                  <div>
                    <Label className="text-xs font-medium text-slate-600">
                      Inspected By <span className="text-red-400">*</span>
                    </Label>
                    <Input
                      value={s2InspectedBy}
                      onChange={(e) => setS2InspectedBy(e.target.value)}
                      className="mt-1 text-sm"
                      placeholder="Full name of QC inspector"
                    />
                  </div>
                  <div>
                    <Label className="text-xs font-medium text-slate-600">
                      Inspection Date <span className="text-red-400">*</span>
                    </Label>
                    <Input
                      type="date"
                      value={s2Date}
                      onChange={(e) => setS2Date(e.target.value)}
                      className="mt-1 text-sm"
                    />
                  </div>
                  <div>
                    <Label className="text-xs font-medium text-slate-600">Approved By</Label>
                    <Input
                      value={s2ApprovedBy}
                      onChange={(e) => setS2ApprovedBy(e.target.value)}
                      className="mt-1 text-sm"
                      placeholder="Name of approving manager"
                    />
                  </div>
                </div>

                {/* DC deduction alert — job work NC items */}
                {g.linked_dc_id && ncItemsWithData.some((s) => s.non_conforming_qty > 0 && s.disposition !== 'return_to_vendor') && (
                  <div className="border border-amber-200 bg-amber-50 rounded-lg p-4 space-y-2 text-xs">
                    <p className="font-semibold text-amber-800">⚠ Deduction Alert — {formatNumber(ncItemsWithData.filter((s) => s.non_conforming_qty > 0).reduce((t, s) => t + (s.non_conforming_qty ?? 0), 0))} non-conforming unit(s) found on job work return.</p>
                    {ncItemsWithData.filter((s) => s.non_conforming_qty > 0 && s.disposition !== 'return_to_vendor').map((nc) => {
                      const item = s1Lines.find((l) => l.id === nc.lineItemId);
                      return item ? (
                        <div key={nc.lineItemId} className="text-amber-700">
                          {item.description} × {formatNumber(nc.non_conforming_qty ?? 0)} unit(s) — Amount: To be determined
                        </div>
                      ) : null;
                    })}
                    <p className="text-amber-600 italic">Coordinate with accounts to reflect this deduction against the vendor.</p>
                  </div>
                )}

                <div className="flex gap-2">
                  {s2Editing && (
                    <Button
                      variant="outline"
                      onClick={() => { setS2Editing(false); queryClient.invalidateQueries({ queryKey: ["grn-stages", id] }); }}
                      disabled={s2Mutation.isPending}
                      className="flex-1"
                    >
                      Cancel
                    </Button>
                  )}
                  <Button
                    onClick={handleS2Save}
                    disabled={s2Mutation.isPending || isDeletedOrCancelled}
                    className="flex-1 bg-purple-600 hover:bg-purple-700 text-white"
                  >
                    {s2Mutation.isPending ? "Saving…" : s2Editing ? "Save Changes" : "Save — Stage 2 Complete"}
                  </Button>
                </div>

                {/* Untick protection dialog */}
                <Dialog open={showUntickDialog} onOpenChange={setShowUntickDialog}>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>Remove Final GRN Status?</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-3 py-2">
                      <p className="text-sm text-slate-600">Please provide a reason for removing the Final GRN flag:</p>
                      <Input
                        value={untickReason}
                        onChange={(e) => setUntickReason(e.target.value)}
                        placeholder="Reason (e.g. partial delivery expected)"
                        className="text-sm"
                      />
                    </div>
                    <DialogFooter>
                      <Button variant="outline" onClick={() => setShowUntickDialog(false)}>Cancel</Button>
                      <Button
                        variant="destructive"
                        onClick={async () => {
                          if (pendingUntickLineId) {
                            setFinalGrnPerLine(prev => ({ ...prev, [pendingUntickLineId]: false }));
                          }
                          setFinalGrnReason(untickReason);
                          await logAudit("grn", id!, "Final GRN status removed", { reason: untickReason });
                          setUntickReason("");
                          setPendingUntickLineId(null);
                          setShowUntickDialog(false);
                        }}
                      >
                        Confirm
                      </Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              </>
            ) : (
              <>
                {/* Read-only QC measurements */}
                <QCMeasurementReadOnly
                  lineItems={editorLineItems}
                  qcRows={grn.qc_measurements ?? []}
                />

                {/* Verdict + summary */}
                {verdict && (
                  <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 space-y-2">
                    <div className="flex items-center gap-3 flex-wrap">
                      <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Quality Verdict</span>
                      <VerdictBadge verdict={verdict} />
                    </div>
                    {g.quality_remarks && (
                      <p className="text-xs text-slate-500 italic">"{g.quality_remarks}"</p>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap gap-4 text-xs text-slate-500 pt-1">
                  {g.quality_completed_by && (
                    <span>Inspected by: <strong className="text-slate-700">{g.quality_completed_by}</strong></span>
                  )}
                  {g.quality_completed_at && (
                    <span>on {new Date(g.quality_completed_at).toLocaleDateString("en-IN")}</span>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ── NC Summary Panel (after Stage 2 done) ── */}
      {s2Done && ncItemsWithData.length > 0 && (
        <div className="border border-amber-300 bg-amber-50/30 rounded-xl overflow-hidden no-print">
          <div className="px-4 py-3 bg-amber-50 border-b border-amber-200 flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
            <h3 className="text-sm font-bold text-amber-900">Non-Conformance Report</h3>
          </div>
          <div className="px-4 py-3 space-y-3">
            <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr>
                  <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-left">Item Code</th>
                  <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-left">Description</th>
                  <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-right">Conforming</th>
                  <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-right">NC Qty</th>
                  <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-center">Disposition</th>
                  <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-left">QC Notes</th>
                </tr>
              </thead>
              <tbody>
                {ncItemsWithData.map((nc, idx) => {
                  const item = s1Lines.find((l) => l.id === nc.lineItemId);
                  const unit = (grn.line_items ?? []).find((li) => li.id === nc.lineItemId)?.unit ?? "";
                  return (
                    <tr key={idx} className="border-b border-amber-100">
                      <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-left font-mono text-slate-500">{item?.item_code || "—"}</td>
                      <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-left font-medium text-slate-800">{item?.description || "—"}</td>
                      <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-right tabular-nums font-mono text-green-700 font-semibold">{formatNumber(nc.conforming_qty ?? 0)} {unit}</td>
                      <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-right tabular-nums font-mono text-amber-700 font-semibold">{formatNumber(nc.non_conforming_qty ?? 0)} {unit}</td>
                      <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-center capitalize">{(nc.disposition || "—").replace(/_/g, " ")}</td>
                      <td className="px-3 py-2 text-sm border-b border-slate-100 text-left text-xs text-slate-500 max-w-[200px]">
                        {nc.qc_notes ? nc.qc_notes : <span className="text-slate-300">—</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
            {ncItemsWithData.some((nc) => nc.disposition === "return_to_vendor") && (
              <div className="flex items-start gap-2 bg-red-50 border border-red-200 rounded px-3 py-2 text-xs text-red-800 font-medium">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                RETURN TO VENDOR — Vendor must collect or arrange replacement
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Rejected units pending action (v_grn_nc_pending) ── */}
      {s2Done && id && <GrnNcPendingPanel grnId={id} role={role} />}

      {/* ── Goods Receipt Panel (read-only — confirm from queue) ── */}
      {showStorePanel && (
        <div className="border border-amber-200 bg-amber-50/30 rounded-xl overflow-hidden no-print">
          <div className="px-5 py-4 flex items-start gap-3">
            <PackageCheck className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="flex-1">
              <h3 className="text-sm font-bold text-amber-900">Awaiting Goods Receipt</h3>
              <p className="text-xs text-amber-700 mt-0.5">QC has cleared these items. Confirm physical receipt from the Inward Receipt Queue.</p>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="border-amber-400 text-amber-800 hover:bg-amber-50 shrink-0"
              onClick={() => navigate("/storekeeper-queue")}
            >
              Go to Queue
            </Button>
          </div>
        </div>
      )}

      {/* ── Audit trail ── */}
      <div className="no-print">
        <AuditTimeline documentId={id!} />
      </div>

      {/* ── Print View ── */}
      <GRNPrintView
        grn={g}
        s1Lines={s1Lines}
        qcMeasurements={printMeasurements}
        ncSummaries={ncSummaries}
        s2InspectedBy={s2InspectedBy}
        s2ApprovedBy={s2ApprovedBy}
        s2Date={s2Date}
        s2Remarks={s2Remarks}
        verdict={verdict}
        companySettings={companySettings}
        linkedDC={linkedDC}
      />

      {/* ── GRN Deletion Dialog ── */}
      <Dialog open={deleteDialogOpen} onOpenChange={(open) => { if (!open) setDeleteDialogOpen(false); }}>
        <DialogContent className="max-w-md">
          {(() => {
            const isCompleted = COMPLETED_GRN_STAGES_SET.has(stage);
            const canDelete = !isCompleted || role === 'admin' || role === 'finance' || role === 'storekeeper';

            if (isCompleted && !canDelete) {
              return (
                <>
                  <DialogHeader>
                    <DialogTitle className="flex items-center gap-2 text-destructive">
                      <Lock className="h-4 w-4" /> Delete GRN — Restricted
                    </DialogTitle>
                  </DialogHeader>
                  <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4">
                    <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                    <p className="text-sm text-amber-800">
                      This GRN has completed QC and stock has been credited. Only administrators or storekeepers can delete it. Please contact your supervisor.
                    </p>
                  </div>
                  <DialogFooter>
                    <Button variant="outline" onClick={() => setDeleteDialogOpen(false)}>Close</Button>
                  </DialogFooter>
                </>
              );
            }

            const needsStockAction = isCompleted && canDelete;
            const isOther = deleteReason === 'other';
            const isConfirmEnabled =
              !!deleteReason &&
              (!isOther || !!deleteCustomReason.trim()) &&
              (!needsStockAction || !!deleteStockAction);

            return (
              <>
                <DialogHeader>
                  <DialogTitle className="text-destructive">
                    {needsStockAction ? 'Delete GRN — Stock Action Required' : 'Delete GRN'}
                  </DialogTitle>
                  {needsStockAction && (
                    <p className="text-sm text-muted-foreground mt-1">
                      Stock has already been credited for this GRN. How should we handle it?
                    </p>
                  )}
                </DialogHeader>

                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="text-sm font-medium">Reason for deletion <span className="text-destructive">*</span></label>
                    <select
                      value={deleteReason}
                      onChange={e => setDeleteReason(e.target.value)}
                      className="w-full h-9 rounded-md border border-input bg-background px-3 text-sm"
                    >
                      <option value="">Select a reason…</option>
                      {DELETION_REASONS_GRN.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
                    </select>
                    {isOther && (
                      <Input
                        placeholder="Please specify…"
                        value={deleteCustomReason}
                        onChange={e => setDeleteCustomReason(e.target.value)}
                        className="h-9 text-sm mt-1.5"
                      />
                    )}
                  </div>

                  {needsStockAction && (
                    <div className="space-y-2">
                      <label className="text-sm font-medium">Stock action <span className="text-destructive">*</span></label>
                      {([
                        { value: 'return_to_vendor',  label: 'Goods returned to vendor',           desc: 'Reverses stock that was credited to store' },
                        { value: 'duplicate_reverse', label: 'Duplicate GRN entry — reverse stock', desc: 'Reverses duplicate stock credit' },
                        { value: 'keep_stock',        label: 'Keep stock — GRN entry was incorrect', desc: 'Stock stays in store; only the GRN record is removed' },
                      ] as { value: GrnDeleteStockAction; label: string; desc: string }[]).map(opt => (
                        <label key={opt.value} className={`flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition-colors ${deleteStockAction === opt.value ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/50'}`}>
                          <input type="radio" name="grnDetailStockAction" value={opt.value} checked={deleteStockAction === opt.value} onChange={() => setDeleteStockAction(opt.value)} className="mt-0.5" />
                          <div>
                            <p className="text-sm font-medium">{opt.label}</p>
                            <p className="text-xs text-muted-foreground">{opt.desc}</p>
                          </div>
                        </label>
                      ))}
                    </div>
                  )}

                  {(grn as any)?.grn_type === 'po_grn' && (grn as any)?.po_id && (
                    <div className="rounded-md border border-blue-200 dark:border-blue-400/30 bg-blue-50 dark:bg-blue-500/10 px-3 py-2 text-xs text-blue-800 dark:text-blue-200">
                      The PO received quantities will be automatically adjusted. You will be able to raise a new GRN against this PO after deletion.
                    </div>
                  )}
                </div>

                <DialogFooter>
                  <Button variant="outline" onClick={() => setDeleteDialogOpen(false)} disabled={deleteMutation.isPending}>Go Back</Button>
                  <Button variant="destructive" onClick={handleConfirmDeleteGRN} disabled={!isConfirmEnabled || deleteMutation.isPending}>
                    {deleteMutation.isPending ? 'Deleting…' : 'Confirm Deletion'}
                  </Button>
                </DialogFooter>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>

      {reverseGrnLine && (
        <ReverseGrnReturnDialog
          open={!!reverseGrnLine}
          onOpenChange={(v) => { if (!v) setReverseGrnLine(null); }}
          grnLineItemId={reverseGrnLine.id}
          lineDescription={reverseGrnLine.description}
          grnId={id!}
        />
      )}
    </div>
  );
}
