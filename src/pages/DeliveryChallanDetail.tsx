import { useParams, useNavigate, Link } from "react-router-dom";
import { printWithLightMode } from "@/lib/print-utils";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Edit, X, Truck, CheckCircle2, RotateCcw, AlertTriangle, Printer, ChevronLeft, Trash2, Plus, Lock, CheckCircle, XCircle, FileText } from "lucide-react";
import { EditableSection } from "@/components/EditableSection";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { Fragment, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  fetchDeliveryChallan,
  cancelDeliveryChallan,
  softDeleteDeliveryChallan,
  recordEnhancedReturn,
  fetchBomStagesForItemDC,
  fetchComponentProcessingLog,
  approveDC,
  rejectDC,
  markDCRejectionNoted,
  issueDeliveryChallan,
  resolveLineItemLoud,
  findLinesMissingJobCardStage,
  findDcLineStageShortfalls,
  linkDcLineToJobCardWithStep,
  fetchDcLineReturnPositions,
  fetchDcItemSources,
  type EnhancedReturnData,
  type DcDeleteStockAction,
  type DcCancelStockAction,
  type DcCancelStepHandling,
  type DcLineStageShortfall,
  type DcItemSource,
} from "@/lib/delivery-challans-api";
import {
  fetchDcInvoiceStatuses,
  fetchDcLineEstimateVsActual,
  fetchDcLineInvoiceNumbers,
  type DcLineEstimateVsActualRow,
} from "@/lib/processor-invoices-api";
import { DcInvoiceStatusBadge } from "@/components/DcInvoiceStatusBadge";
import { logAudit } from "@/lib/audit-api";
import { useAuth } from "@/hooks/useAuth";
import { useFeatureFlag } from "@/hooks/useFeatureFlag";
import { SafePanel } from "@/components/SafePanel";
import { DocumentFlowPanel } from "@/components/DocumentFlowPanel";
import type { NextStep } from "@/components/DocumentFlowView";
import { DcStockRefusal, refusedItemCode } from "@/components/DcStockRefusal";
import { useCanEdit } from "@/hooks/useCanEdit";

const DELETION_REASONS_DC_DETAIL = [
  { value: 'data_entry_error',        label: 'Data entry error' },
  { value: 'duplicate_entry',         label: 'Duplicate entry' },
  { value: 'wrong_vendor',            label: 'Wrong vendor / supplier selected' },
  { value: 'cancelled_by_management', label: 'Cancelled by management' },
  { value: 'other',                   label: 'Other (please specify)' },
];
import { createGrnFromDC } from "@/lib/grn-api";
import { JobCardCreationDialog } from "@/components/JobCardCreationDialog";
import { DcSourceLink } from "@/components/DcSourceLink";
import { DcSourceDialog } from "@/components/DcSourceDialog";
import { fetchItemTrackSourceByIds } from "@/lib/items-api";
import { supabase } from "@/integrations/supabase/client";
import { getCompanyId } from "@/lib/auth-helpers";
import { formatCurrency, formatNumber, amountInWords } from "@/lib/gst-utils";
import { DocumentHeader } from "@/components/DocumentHeader";
import { DocumentActions } from "@/components/DocumentActions";
import { AuditTimeline } from "@/components/AuditTimeline";
import { DocumentSignature } from "@/components/DocumentSignature";
import { fetchCompanySettings } from "@/lib/settings-api";
import { useRoleAccess } from "@/hooks/useRoleAccess";

const statusClass: Record<string, string> = {
  draft: "status-draft",
  issued: "bg-blue-50 text-blue-700 border border-blue-200 text-xs font-medium px-2.5 py-0.5 rounded-full",
  partially_returned: "status-overdue",
  fully_returned: "status-paid",
  closed_unprocessed: "bg-slate-100 text-slate-700 border border-slate-300 text-xs font-medium px-2.5 py-0.5 rounded-full",
  cancelled: "status-cancelled",
  pending_approval: "bg-amber-50 text-amber-700 border border-amber-200 text-xs font-medium px-2.5 py-0.5 rounded-full",
  rejected: "bg-red-50 text-red-700 border border-red-200 text-xs font-medium px-2.5 py-0.5 rounded-full",
};
const statusLabels: Record<string, string> = {
  draft: "Draft", issued: "Issued", partially_returned: "Partially Returned",
  fully_returned: "Fully Returned", closed_unprocessed: "Closed – Not Processed", cancelled: "Cancelled",
  pending_approval: "Pending Approval", rejected: "Rejected",
};
const typeLabels: Record<string, string> = {
  returnable: "RETURNABLE", non_returnable: "NON-RETURNABLE",
  job_work_143: "RETURNABLE — SECTION 143",
  job_work_out: "RETURNABLE — PROCESSING",
  job_work_return: "PROCESSING RETURN",
};

const RETURNABLE_DC_TYPES = ["job_work_out", "job_work_return", "returnable", "job_work_143"];
const categoryLabels: Record<string, string> = {
  supply_on_approval: "Supply on Approval", job_work_return: "Job Work Return",
  sales_return: "Sales Return", others: "Others",
};

// Normalize dc_line_items.jigs_sent (jsonb: comma-joined jig numbers, or an
// array) to a display string. Mirrors the GRN-side helper (GRNDetail.tsx).
function parseJigsSent(val: string | string[] | null | undefined): string | null {
  if (!val) return null;
  return Array.isArray(val) ? val.join(', ') : val;
}

export default function DeliveryChallanDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { role, profile } = useAuth();
  const { hideCosts } = useRoleAccess();
  const isInwardTeam = role === 'inward_team';
  const isPurchaseTeam = role === 'purchase_team';
  const isFinanceOrAdmin = role === 'admin' || role === 'finance';
  const isApprover = role === 'admin' || role === 'finance' || role === 'purchase_team';
  const canEditDC = useCanEdit('delivery-challans');

  // ── Delete dialog state ───────────────────────────────────────────────────
  const [deleteDialogOpen,   setDeleteDialogOpen]   = useState(false);
  const [deleteReason,       setDeleteReason]       = useState('');
  const [deleteCustomReason, setDeleteCustomReason] = useState('');
  const [deleteStockAction,  setDeleteStockAction]  = useState<DcDeleteStockAction | ''>('');

  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelStockAction, setCancelStockAction] = useState<DcCancelStockAction>("return_to_free");
  const [cancelStepHandling, setCancelStepHandling] = useState<DcCancelStepHandling>("reset");
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [copyLabel, setCopyLabel] = useState("ORIGINAL");
  const [printDialogOpen, setPrintDialogOpen] = useState(false);
  const [printCopiesSelected, setPrintCopiesSelected] = useState(2);
  const DC_COPY_LABELS = ["ORIGINAL", "DUPLICATE", "TRIPLICATE"];
  // Enhanced return dialog state
  const [returnDialogOpen, setReturnDialogOpen] = useState(false);
  const [returnLineItem, setReturnLineItem] = useState<any>(null);
  const [returnBomStages, setReturnBomStages] = useState<any[]>([]);
  const [returnProcessingLog, setReturnProcessingLog] = useState<any>(null);
  // Section A fields
  const [retQtyReturning, setRetQtyReturning] = useState(0);
  const [retQtyAccepted, setRetQtyAccepted] = useState(0);
  const [retQtyRejected, setRetQtyRejected] = useState(0);
  const [retRejectionReason, setRetRejectionReason] = useState('');
  // Section B fields
  const [retAcceptedAction, setRetAcceptedAction] = useState('hold');
  const [retSplitNext, setRetSplitNext] = useState(0);
  const [retSplitFg, setRetSplitFg] = useState(0);
  const [retSplitHold, setRetSplitHold] = useState(0);
  // Section C fields
  const [retRejectedAction, setRetRejectedAction] = useState('hold');
  const [retReworkVendorId, setRetReworkVendorId] = useState<string | null>(null);
  const [retReworkVendorName, setRetReworkVendorName] = useState('');
  const [retSaving, setRetSaving] = useState(false);
  const [jcDialogOpen, setJcDialogOpen] = useState(false);
  // Opens DcSourceDialog for the line named in a rpc_issue_dc_plain_lines
  // "chosen GRN source no longer available" / "not enough in Store" error —
  // see issueMutation's onError below.
  const [sourceChangeLine, setSourceChangeLine] = useState<{ dcLineId: string; itemLabel: string; lineQty: number; unit: string | null } | null>(null);
  // New layout only: the database's "Insufficient stock" message, kept so the
  // page can show where that item's stock is under it. Shown only with ?newux=on.
  const [stockRefusal, setStockRefusal] = useState<string | null>(null);

  const handleOpenJCDialog = () => {
    setJcDialogOpen(true);
  };

  const newUx = useFeatureFlag("newux");
  const { data: dc, isLoading, dataUpdatedAt: dcLoadedAt } = useQuery({
    queryKey: ["delivery-challan", id],
    queryFn: () => fetchDeliveryChallan(id!),
    enabled: !!id,
  });

  // Per-line return position (sent / returned direct / consumed into a
  // weldment / pending) from v_dc_line_return_position — replaces a plain sum
  // of grn_line_items.received_qty for lines that can also be "accounted for"
  // by being welded into a sub-assembly. Read-only display only.
  const { data: dcLineReturnPositions = {} } = useQuery({
    queryKey: ["dc-line-return-positions", id],
    queryFn: () => fetchDcLineReturnPositions(id!),
    enabled: !!id && RETURNABLE_DC_TYPES.includes(dc?.dc_type ?? ""),
  });

  const { data: companySettings } = useQuery({
    queryKey: ["company-settings"],
    queryFn: fetchCompanySettings,
    staleTime: 60_000,
  });

  // items.track_source per line item — drives whether a plain line shows the
  // "Source: ..." link (DcSourceLink), pre-issue only.
  const dcLineItemIds = [...new Set((dc?.line_items ?? []).map((li: any) => li.item_id).filter(Boolean))] as string[];
  const { data: itemTrackSourceById } = useQuery({
    queryKey: ["dc-item-track-source", id, dcLineItemIds.join(",")],
    queryFn: () => fetchItemTrackSourceByIds(dcLineItemIds),
    enabled: dcLineItemIds.length > 0,
  });

  // v_dc_item_sources — read-only "Sourced from" breakdown per item, once
  // issued. Shown for every issued DC's plain lines, not only track_source
  // items: this is the read-back of whatever actually got drawn (explicit
  // choice or automatic), not a re-run of the picker above.
  const { data: dcItemSources } = useQuery({
    queryKey: ["dc-item-sources", id],
    queryFn: async () => {
      const companyId = await getCompanyId();
      if (!companyId) return [] as DcItemSource[];
      return fetchDcItemSources(id!, companyId);
    },
    enabled: !!id && dc?.status === "issued",
  });
  const dcSourcesByItemId = new Map<string, DcItemSource[]>();
  for (const s of dcItemSources ?? []) {
    if (!dcSourcesByItemId.has(s.item_id)) dcSourcesByItemId.set(s.item_id, []);
    dcSourcesByItemId.get(s.item_id)!.push(s);
  }

  // Processor invoice status (job-work DCs only appear in the view). Hidden for
  // cost-hidden roles, which therefore never fetch it.
  const { data: invoiceStatusRows = [], error: invoiceStatusError } = useQuery({
    queryKey: ["dc-invoice-statuses", [id]],
    queryFn: () => fetchDcInvoiceStatuses([id!]),
    enabled: !!id && !hideCosts,
  });
  const invoiceStatus = invoiceStatusRows[0]?.invoice_status;

  // Actual billing per DC line (read-only; the DC itself stays the estimate).
  // One batched read of each view per DC. The key starts with "dc-invoice-statuses"
  // so saving/cancelling a processor invoice (which invalidates that key) refreshes it.
  const { data: lineBilling, error: lineBillingError } = useQuery({
    queryKey: ["dc-invoice-statuses", "lines", id],
    queryFn: async () => {
      const [lines, invoiceNos] = await Promise.all([
        fetchDcLineEstimateVsActual(id!),
        fetchDcLineInvoiceNumbers(id!),
      ]);
      return { lines, invoiceNos };
    },
    enabled: !!id && !hideCosts,
  });
  const billingByLine = new Map<string, DcLineEstimateVsActualRow>(
    (lineBilling?.lines ?? []).map((r) => [r.dc_line_item_id, r]),
  );
  // DCs absent from the view (draft/cancelled, non job-work) get nothing extra.
  const showBilling = !hideCosts && billingByLine.size > 0;
  const BILLING_COLS = 5;

  const { data: processorPartiesData } = useQuery({
    queryKey: ['parties-processors'],
    queryFn: () => import('@/lib/parties-api').then(m => m.fetchParties({ status: 'active', pageSize: 500 })),
    staleTime: 60000,
  });
  const processorParties = (processorPartiesData?.data ?? []).filter((p: any) => p.vendor_type === 'processor' || p.vendor_type === 'both');

  const { data: dcJobCardCount } = useQuery({
    queryKey: ['job-cards-for-dc', id],
    queryFn: async () => {
      const companyId = await getCompanyId();
      if (!companyId) return 0;
      const { count } = await (supabase as any)
        .from('job_card_steps')
        .select('id', { count: 'exact', head: true })
        .eq('company_id', companyId)
        .eq('outward_dc_id', id);
      return count ?? 0;
    },
    enabled: !!id,
    staleTime: 30_000,
  });

  const openReturnDialog = async (lineItem: any) => {
    setReturnLineItem(lineItem);
    setRetQtyReturning(0);
    setRetQtyAccepted(0);
    setRetQtyRejected(0);
    setRetRejectionReason('');
    setRetAcceptedAction('hold');
    setRetRejectedAction('hold');
    setRetReworkVendorId(null);
    setRetReworkVendorName('');
    setRetSplitNext(0); setRetSplitFg(0); setRetSplitHold(0);
    setReturnBomStages([]);
    setReturnProcessingLog(null);

    // Display hint only (which BOM stages to show). Prefer the line's id; the
    // code fallback fetches up to 2 and, since item_code is not unique, treats
    // >1 as ambiguous — logs loudly and shows no stages rather than .maybeSingle()
    // silently collapsing multiple matches to null. Non-blocking: never throws.
    let itemIdHint: string | null = lineItem.item_id ?? null;
    if (!itemIdHint && lineItem.item_code) {
      const { data: itemRows, error } = await (supabase as any)
        .from('items').select('id').eq('item_code', lineItem.item_code).limit(2);
      const rows = (itemRows ?? []) as any[];
      if (error) {
        console.error('[DC return] item lookup failed:', error);
      } else if (rows.length === 1) {
        itemIdHint = rows[0].id;
      } else if (rows.length > 1) {
        console.warn(`[DC return] Ambiguous item_code "${lineItem.item_code}" (${rows.length}+ matches) — BOM stages hidden; resolve the duplicate.`);
      }
    }
    if (itemIdHint) {
      const [stages, log] = await Promise.all([
        fetchBomStagesForItemDC(itemIdHint),
        (async () => {
          const { data: dcRow } = await (supabase as any).from('delivery_challans').select('company_id').eq('id', id!).single();
          if (dcRow?.company_id) return fetchComponentProcessingLog(dcRow.company_id, itemIdHint!);
          return null;
        })(),
      ]);
      setReturnBomStages(stages);
      setReturnProcessingLog(log);
    }
    setReturnDialogOpen(true);
  };

  const deleteDCMutation = useMutation({
    mutationFn: async ({ reason, stockAction }: { reason: string; stockAction?: DcDeleteStockAction }) => {
      await softDeleteDeliveryChallan(id!, { deletion_reason: reason, stockAction });
      await logAudit("delivery_challan", id!, "deleted", { reason, stockAction });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["delivery-challans"] });
      queryClient.invalidateQueries({ queryKey: ["dc-stats"] });
      queryClient.invalidateQueries({ queryKey: ["dc-pending-approval-count"] });
      // Other sidebar badges that read from delivery_challans.
      queryClient.invalidateQueries({ queryKey: ["open-dc-count-sidebar"] });
      queryClient.invalidateQueries({ queryKey: ["dc-unread-rejection-count"] });
      toast({ title: "DC deleted" });
      navigate("/delivery-challans");
    },
    onError: (err: any) => toast({ title: "Delete failed", description: err.message, variant: "destructive" }),
  });

  const getDCDetailFinalReason = () =>
    deleteReason === 'other'
      ? deleteCustomReason.trim()
      : DELETION_REASONS_DC_DETAIL.find(r => r.value === deleteReason)?.label ?? deleteReason;

  const handleConfirmDeleteDCDetail = () => {
    if (!deleteReason) return;
    if (deleteReason === 'other' && !deleteCustomReason.trim()) return;
    const isIssued = dc?.status === 'issued';
    const canDeleteIssued = role === 'admin' || role === 'finance' || role === 'purchase_team';
    if (isIssued && canDeleteIssued && !deleteStockAction) return;
    deleteDCMutation.mutate({
      reason: getDCDetailFinalReason(),
      stockAction: (isIssued && canDeleteIssued && deleteStockAction) ? deleteStockAction : undefined,
    });
  };

  const cancelMutation = useMutation({
    mutationFn: () =>
      cancelDeliveryChallan(id!, {
        reason: cancelReason.trim(),
        stockAction: cancelStockAction,
        jobCardStepHandling: cancelStepHandling,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["delivery-challan", id] });
      queryClient.invalidateQueries({ queryKey: ["delivery-challans"] });
      queryClient.invalidateQueries({ queryKey: ["dc-stats"] });
      queryClient.invalidateQueries({ queryKey: ["dc-pending-approval-count"] });
      queryClient.invalidateQueries({ queryKey: ["job-cards-for-dc", id] });
      queryClient.invalidateQueries({ queryKey: ["dc-cancel-steps", id] });
      // Other sidebar badges that read from delivery_challans.
      queryClient.invalidateQueries({ queryKey: ["open-dc-count-sidebar"] });
      queryClient.invalidateQueries({ queryKey: ["dc-unread-rejection-count"] });
      setCancelOpen(false);
      toast({ title: "DC Cancelled" });
    },
    onError: (err: any) =>
      toast({ title: "Cancel failed", description: err.message, variant: "destructive" }),
  });

  // Linked job-card steps for this DC — drives the cancel resolution dialog.
  const { data: cancelSteps = [] } = useQuery({
    queryKey: ["dc-cancel-steps", id],
    queryFn: async () => {
      const companyId = await getCompanyId();
      if (!companyId) return [];
      const { data } = await (supabase as any)
        .from("job_card_steps")
        .select("id, status, step_number, name, job_card_id, job_cards:job_card_id(jc_number)")
        .eq("company_id", companyId)
        .eq("outward_dc_id", id);
      return (data ?? []) as any[];
    },
    enabled: !!id && cancelOpen,
  });

  const approveMutation = useMutation({
    mutationFn: () => {
      const approvedBy = (profile as any)?.display_name || (profile as any)?.full_name || (profile as any)?.email || "Approver";
      return approveDC(id!, approvedBy);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["delivery-challan", id] });
      queryClient.invalidateQueries({ queryKey: ["delivery-challans"] });
      queryClient.invalidateQueries({ queryKey: ["dc-pending-approval-count"] });
      queryClient.invalidateQueries({ queryKey: ["dc-pending-approvals"] });
      toast({ title: "DC approved", description: "Inward team can now issue it." });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const rejectMutation = useMutation({
    mutationFn: () => rejectDC(id!, rejectReason.trim()),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["delivery-challan", id] });
      queryClient.invalidateQueries({ queryKey: ["delivery-challans"] });
      queryClient.invalidateQueries({ queryKey: ["dc-pending-approval-count"] });
      queryClient.invalidateQueries({ queryKey: ["dc-pending-approvals"] });
      queryClient.invalidateQueries({ queryKey: ["dc-unread-rejection-count"] });
      setRejectOpen(false);
      setRejectReason("");
      toast({ title: "DC request rejected" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const markNotedMutation = useMutation({
    mutationFn: () => markDCRejectionNoted(id!),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["delivery-challan", id] });
      queryClient.invalidateQueries({ queryKey: ["dc-unread-rejection-count"] });
      toast({ title: "Rejection noted" });
    },
  });

  // Shared by the pre-issue check and the RPC's own onError fallback, so a
  // shortfall reads the same way whichever path caught it. Offers "Link to
  // <stage>" only when another stage on the same card could actually take
  // the line's full quantity — calls the existing rpc_link_dc_line_to_job_card
  // wrapper for that stage, then re-checks rather than issuing automatically
  // (issuing moves stock; that stays an explicit second click).
  const showStageShortfallToast = (shortfall: DcLineStageShortfall) => {
    const stageLabel = shortfall.stageName ?? `stage ${shortfall.stepNumber}`;
    const alt = shortfall.alternateStage;
    const altLabel = alt ? alt.stageName ?? `stage ${alt.stepNumber}` : null;
    toast({
      title: "Cannot issue DC",
      description: `${shortfall.requestedQty} units cannot go to ${stageLabel}. ${shortfall.eligibleQty} ready there.`,
      variant: "destructive",
      action: alt ? (
        <ToastAction
          altText={`Link to ${altLabel}`}
          onClick={async () => {
            try {
              await linkDcLineToJobCardWithStep(shortfall.lineId, shortfall.jobCardId, alt.stepNumber);
              queryClient.invalidateQueries({ queryKey: ["delivery-challan", id] });
              const companyId = await getCompanyId();
              const fresh = await fetchDeliveryChallan(id!);
              const stillShort = companyId
                ? await findDcLineStageShortfalls(fresh?.line_items ?? [], companyId)
                : [];
              if (stillShort.length > 0) {
                showStageShortfallToast(stillShort[0]);
              } else {
                toast({ title: "Line re-linked", description: `Now linked to ${altLabel} — click Issue DC to continue.` });
              }
            } catch (e: any) {
              toast({ title: "Could not re-link", description: e.message, variant: "destructive" });
            }
          }}
        >
          Link to {altLabel}
        </ToastAction>
      ) : undefined,
    });
  };

  const issueMutation = useMutation({
    mutationFn: () => issueDeliveryChallan(id!),
    onSuccess: () => {
      setStockRefusal(null);
      queryClient.invalidateQueries({ queryKey: ["delivery-challan", id] });
      queryClient.invalidateQueries({ queryKey: ["delivery-challans"] });
      toast({ title: "DC Issued", description: "The DC has been issued." });
    },
    onError: async (err: any) => {
      setStockRefusal(refusedItemCode(err?.message) ? err.message : null);
      // The eligibility pre-check in handleIssue should normally catch this
      // before the RPC ever runs — but if the server still raises it (a
      // stage's eligible_qty moved between the check and the call), show the
      // same structured message and recovery button rather than the raw
      // RPC text.
      if (typeof err?.message === "string" && err.message.toLowerCase().includes("eligible")) {
        const companyId = await getCompanyId();
        const shortfalls = companyId
          ? await findDcLineStageShortfalls(dc?.line_items ?? [], companyId)
          : [];
        if (shortfalls.length > 0) {
          showStageShortfallToast(shortfalls[0]);
          return;
        }
      }

      // rpc_issue_dc_plain_lines' two source-related failures — a chosen GRN
      // source drawn dry, or not enough left in Store once the chosen GRN
      // sources are applied. Shown verbatim (the RPC already names the item
      // and the shortfall) with a "Change source" action for the line.
      const sourceErrorMatch =
        typeof err?.message === "string" ? err.message.match(/for item ([^:]+?)(?: no longer has|:)/) : null;
      if (sourceErrorMatch) {
        const itemCode = sourceErrorMatch[1];
        const line = (dc?.line_items ?? []).find((li: any) => li.item_code === itemCode && !li.job_card_id);
        toast({
          title: "Cannot issue DC",
          description: err.message,
          variant: "destructive",
          action: line?.id ? (
            <ToastAction
              altText="Change source"
              onClick={() =>
                setSourceChangeLine({
                  dcLineId: line.id as string,
                  itemLabel: line.description,
                  lineQty: line.quantity ?? (line as any).qty_nos ?? 0,
                  unit: line.unit ?? null,
                })
              }
            >
              Change source
            </ToastAction>
          ) : undefined,
        });
        return;
      }

      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  // Mirrors DeliveryChallanForm's submit-as-issued guard: a line linked to a
  // job card but with no stage resolved (step_number null) is rejected by
  // rpc_issue_dc / rpc_issue_dc_plain_lines anyway — blocking here gives a
  // clear, line-specific message pointing back to the edit form instead of
  // a raw RPC exception.
  const handleIssue = async () => {
    const missing = findLinesMissingJobCardStage(dc?.line_items ?? []);
    if (missing.length > 0) {
      const first = missing[0];
      toast({
        title: "Job card stage required",
        description: `Line item ${first.serial_number}${first.description ? ` (${first.description})` : ""} is linked to a job card but has no stage selected — edit this DC and pick a stage before issuing.`,
        variant: "destructive",
      });
      return;
    }

    // Same idea, one level deeper: a stage is picked, but doesn't have
    // enough eligible material for what this line asks to send.
    const companyId = await getCompanyId();
    if (companyId) {
      const shortfalls = await findDcLineStageShortfalls(dc?.line_items ?? [], companyId);
      if (shortfalls.length > 0) {
        showStageShortfallToast(shortfalls[0]);
        return;
      }
    }

    issueMutation.mutate();
  };

  const createGrnMutation = useMutation({
    mutationFn: () => createGrnFromDC({ dc_id: id!, date: new Date().toISOString().split("T")[0] }),
    onSuccess: (newGrn) => {
      queryClient.invalidateQueries({ queryKey: ["grns"] });
      queryClient.invalidateQueries({ queryKey: ["grn-stats"] });
      queryClient.invalidateQueries({ queryKey: ["delivery-challans"] });
      queryClient.invalidateQueries({ queryKey: ["delivery-challan", id] });
      // Follow-up tracker: a DC-GRN auto-closes the DC-side follow-up.
      queryClient.invalidateQueries({ queryKey: ["follow-up-dcs"] });
      queryClient.invalidateQueries({ queryKey: ["follow-up-partial-dcs"] });
      queryClient.invalidateQueries({ queryKey: ["follow-up-completed-today-dc"] });
      navigate(`/grn/${(newGrn as any).id}`);
    },
    onError: (err: any) => {
      toast({ title: "Error creating GRN", description: err.message, variant: "destructive" });
    },
  });

  if (isLoading) return <div className="p-6 text-muted-foreground">Loading...</div>;
  if (!dc) return <div className="p-6 text-muted-foreground">Delivery challan not found.</div>;

  const items = dc.line_items || [];
  const isReturnable = RETURNABLE_DC_TYPES.includes(dc.dc_type);
  const isDeleted = dc.status === "deleted";
  // New layout only: the Document flow panel's Next step. Each branch is the
  // same action, under the same condition, as a button this page already shows.
  const dcApprovedAt = (dc as { approved_at?: string | null }).approved_at;
  const dcNextStep: NextStep | null =
    isApprover && dc.status === "pending_approval"
      ? { label: "Approve DC", onClick: () => approveMutation.mutate(), disabled: approveMutation.isPending }
      : dc.status === "pending_approval"
      ? { label: "Approval", waitingFor: "an approver" }
      : isInwardTeam && dc.status === "draft" && dcApprovedAt
      ? { label: "Issue DC", onClick: handleIssue, disabled: issueMutation.isPending }
      : dc.status === "draft" && dcApprovedAt
      ? { label: "Issue DC", waitingFor: "the inward team" }
      : isReturnable && ["issued", "partially_returned"].includes(dc.status) && !isDeleted
      ? { label: "Record return", onClick: () => createGrnMutation.mutate(), disabled: createGrnMutation.isPending }
      : null;
  // Terminal: material came back without the job work being done. Read-only; DB refuses any status move out.
  const isClosedUnprocessed = dc.status === "closed_unprocessed";
  // Matches rpc_set_dc_line_sources' own gate — the Source link only shows
  // while it would actually be allowed to save.
  const canEditSource = ["draft", "pending_approval", "rejected"].includes(dc.status) && !dc.issued_at;
  const isJobWorkDC = ["job_work_out", "job_work_143", "returnable"].includes(dc.dc_type ?? "");
  const hasNatureOfProcess = items.some((i) => i.nature_of_process);
  const hasDrawingNumber = items.some((i) => i.drawing_number);
  const hasQtyKgs = items.some((i) => (i as any).qty_kgs != null);
  const hasQtySft = items.some((i) => (i as any).qty_sft != null);
  const hasAltQty = items.some((i) => Number((i as any).quantity_2) > 0);
  // Column count for the full-width Jig(s) sub-row: 7 always-present columns
  // (#, Description, Unit, Delivery Date, Qty, Rate, Amount) plus the optional
  // ones that are actually rendered.
  const printColCount = 7 + (hasDrawingNumber ? 1 : 0) + (hasNatureOfProcess ? 1 : 0) + (hasAltQty ? 2 : 0) + (hasQtyKgs ? 1 : 0) + (hasQtySft ? 1 : 0);
  const showActionsCol = isReturnable && ["issued", "partially_returned"].includes(dc.status);
  // Column count for the on-screen return-position sub-row (# / Drawing / Description
  // / [Process] / Unit / Qty / [Alt Qty x2] / [KGS] / [SFT] / [Rate] / [Amount] / Remarks / [Actions]).
  const screenColCount = 3 + (hasNatureOfProcess ? 1 : 0) + 1 + 1 + (hasAltQty ? 2 : 0) + (hasQtyKgs ? 1 : 0) + (hasQtySft ? 1 : 0) + (!hideCosts ? 2 : 0) + 1 + (showActionsCol ? 1 : 0);
  const today = new Date().toISOString().split("T")[0];
  const isOverdue = dc.return_due_date && dc.return_due_date < today && !["fully_returned", "closed_unprocessed", "cancelled"].includes(dc.status);

  const subTotal = dc.sub_total || items.reduce((s, i) => s + (i.amount || 0), 0);
  const grandTotal = dc.grand_total || subTotal;
  const isCgstSgst = (dc.cgst_amount || 0) > 0;
  const isForeignDC = (dc as any).currency && (dc as any).currency !== "INR";
  const dcCurrencySymbol = (dc as any).currency_symbol || "₹";
  const dcExchangeRate = (dc as any).exchange_rate || 1;

  // ── Compact A4 print copy renderer ────────────────────────────────────────
  const renderDCPrintCopy = (label: string) => {
    const co = companySettings as any;
    const dcItemCount = items.length;
    const rowFontSize = dcItemCount > 12 ? '6.5pt' : dcItemCount > 8 ? '7pt' : '9.5pt';
    const rowPadding = dcItemCount > 12 ? '1pt 2pt' : dcItemCount > 8 ? '1pt 3pt' : '4pt 5pt';
    // Physical/factory address — used in "From" dispatch block
    const physAddrParts = [co?.address_line1, co?.address_line2, [co?.city, co?.state].filter(Boolean).join(', '), co?.pin_code ? `${co.pin_code}` : ''].filter(Boolean);
    const physAddr = physAddrParts.join(', ');
    // Registered address — used in document header (falls back to physical if not set)
    const regLine1 = co?.registered_address_line1 || co?.address_line1;
    const regLine2 = co?.registered_address_line2 || co?.address_line2;
    const regCity  = co?.registered_city  || co?.city;
    const regState = co?.registered_state || co?.state;
    const regPin   = co?.registered_pin_code || co?.pin_code;
    const regAddr  = [regLine1, regLine2, [regCity, regState].filter(Boolean).join(', '), regPin ? `${regPin}` : ''].filter(Boolean).join(', ');
    return (
      <div className="dc-print-copy" style={{ fontFamily: 'Arial, sans-serif', fontSize: '9.5pt', color: '#000', lineHeight: 1.35, display: 'flex', flexDirection: 'column', minHeight: '270mm' }}>
        {/* Header — full-width title above two-column row */}
        <div style={{ borderBottom: '1.5pt solid #1E3A5F', paddingBottom: '3pt', marginBottom: '3pt' }}>
          {/* Full-width centered title */}
          <div style={{ textAlign: 'center', marginBottom: '4pt' }}>
            <div style={{ fontWeight: 700, fontSize: '11pt', color: '#1E3A5F', letterSpacing: '0.5px', textTransform: 'uppercase', whiteSpace: 'nowrap', borderBottom: '0.5pt solid #000', paddingBottom: '3pt' }}>Delivery Challan cum Job Work Order</div>
            <div style={{ fontWeight: 700, fontSize: '8pt', color: '#1E3A5F', letterSpacing: '0.03em', marginTop: '1pt', textAlign: 'center' }}>[{typeLabels[dc.dc_type] || dc.dc_type}]</div>
          </div>
          {/* Two-column row: company info left, metadata right */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6pt' }}>
                {co?.logo_url && <img src={co.logo_url} alt="" style={{ height: '28px', width: 'auto', flexShrink: 0, objectFit: 'contain' }} />}
                <div style={{ fontWeight: 700, fontSize: '13pt', lineHeight: 1.2, color: '#CC0000' }}>{co?.company_name}</div>
              </div>
              {co?.gstin && <div style={{ fontSize: '8.5pt', fontFamily: 'monospace' }}>GSTIN: {co.gstin}</div>}
              {co?.phone && <div style={{ fontSize: '8.5pt', color: '#475569' }}>Ph: {co.phone}</div>}
            </div>
            <div style={{ textAlign: 'right' }}>
              <div style={{ marginBottom: '3pt', padding: '3pt 6pt', background: dc.return_due_date ? '#FFF7ED' : '#F8FAFC', border: `0.75pt solid ${dc.return_due_date ? '#F97316' : '#CBD5E1'}`, borderRadius: '2pt', textAlign: 'right', whiteSpace: 'nowrap' }}>
                <span style={{ fontWeight: 700, fontSize: '9pt', color: '#1E3A5F' }}>Expected Return Date: </span>
                <span style={{ fontWeight: 700, fontSize: '10pt', color: dc.return_due_date ? '#C2410C' : '#94A3B8' }}>
                  {dc.return_due_date
                    ? new Date(dc.return_due_date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
                    : 'Not specified'}
                </span>
              </div>
              {dc.vehicle_number && <div style={{ fontSize: '8.5pt' }}>Vehicle: {dc.vehicle_number}</div>}
              {(dc as any).driver_name && <div style={{ fontSize: '8.5pt' }}>Driver: {(dc as any).driver_name}{(dc as any).driver_contact ? ` — ${(dc as any).driver_contact}` : ''}</div>}
              <div style={{ fontWeight: 700, border: '0.75pt solid #1E3A5F', display: 'inline-block', padding: '2pt 6pt', marginTop: '2pt', fontSize: '8.5pt', letterSpacing: '0.05em' }}>{label}</div>
            </div>
          </div>
          {/* DC No / Date — full-width flex row, truly left/right aligned */}
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '9pt', marginTop: '3pt' }}>
            <div style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>DC No: {dc.dc_number.replace('/-', '-')}</div>
            <div style={{ whiteSpace: 'nowrap' }}>Date: {new Date(dc.dc_date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</div>
          </div>
        </div>

        {/* From / To */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '5pt', marginBottom: '4pt', fontSize: '9pt', lineHeight: 1.5 }}>
          <div style={{ border: '0.5pt solid #CBD5E1', padding: '4pt 5pt', borderRadius: '2pt' }}>
            <div style={{ fontWeight: 700, fontSize: '8.5pt', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '2pt' }}>From (Dispatch)</div>
            <div style={{ fontWeight: 700 }}>{co?.company_name}</div>
            <div style={{ color: '#475569' }}>{physAddr}</div>
            {co?.gstin && <div style={{ fontFamily: 'monospace', fontSize: '8pt' }}>GSTIN: {co.gstin}</div>}
          </div>
          <div style={{ border: '0.5pt solid #CBD5E1', padding: '4pt 5pt', borderRadius: '2pt' }}>
            <div style={{ fontWeight: 700, fontSize: '8.5pt', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '2pt' }}>To</div>
            <div style={{ fontWeight: 700 }}>{dc.party_name}</div>
            {dc.party_address && <div style={{ color: '#475569' }}>{dc.party_address}</div>}
            {dc.party_gstin && <div style={{ fontFamily: 'monospace', fontSize: '8pt' }}>GSTIN: {dc.party_gstin}</div>}
            {dc.party_phone && <div style={{ color: '#475569' }}>Ph: {dc.party_phone}</div>}
            {dc.party_contact_person && <div style={{ color: '#475569', fontSize: '8.5pt' }}>Contact: {dc.party_contact_person}</div>}
            {dc.party_email && <div style={{ color: '#475569', fontSize: '8.5pt' }}>{dc.party_email}</div>}
          </div>
        </div>

        {/* Reference row */}
        {(dc.po_reference || (dc as any).lo_number || (dc as any).approx_value > 0) && (
          <div style={{ display: 'flex', gap: '12pt', fontSize: '8.5pt', marginBottom: '4pt', color: '#475569' }}>
            {(dc as any).lo_number && <span>L.O. No: <strong style={{ color: '#000' }}>{(dc as any).lo_number}</strong></span>}
            {dc.po_reference && <span>PO Ref: <strong style={{ color: '#000' }}>{dc.po_reference}</strong></span>}
            {(dc as any).approx_value > 0 && <span>Approx. Value: <strong style={{ color: '#000' }}>₹{formatCurrency((dc as any).approx_value)}</strong></span>}
          </div>
        )}

        {/* Line Items */}
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: rowFontSize, marginBottom: '4pt' }}>
          <thead>
            <tr style={{ background: '#1E3A5F', color: '#fff' }}>
              <th style={{ padding: rowPadding, textAlign: 'left', width: '16pt', fontWeight: 700 }}>#</th>
              {hasDrawingNumber && <th style={{ padding: rowPadding, textAlign: 'left', minWidth: '55pt', fontWeight: 700 }}>Drawing No.</th>}
              <th style={{ padding: rowPadding, textAlign: 'left', fontWeight: 700 }}>Description</th>
              {hasNatureOfProcess && <th style={{ padding: rowPadding, textAlign: 'left', minWidth: '55pt', fontWeight: 700 }}>Process</th>}
              <th style={{ padding: rowPadding, textAlign: 'center', width: '22pt', fontWeight: 700 }}>Unit</th>
              <th style={{ padding: rowPadding, textAlign: 'center', width: '46pt', fontWeight: 700 }}>Delivery Date</th>
              <th style={{ padding: rowPadding, textAlign: 'right', width: '30pt', fontWeight: 700 }}>Qty</th>
              {hasAltQty && <th style={{ padding: rowPadding, textAlign: 'right', width: '34pt', fontWeight: 700 }}>Alt. Qty</th>}
              {hasAltQty && <th style={{ padding: rowPadding, textAlign: 'left', width: '24pt', fontWeight: 700 }}>Alt. Unit</th>}
              {hasQtyKgs && <th style={{ padding: rowPadding, textAlign: 'right', width: '34pt', fontWeight: 700 }}>KGS</th>}
              {hasQtySft && <th style={{ padding: rowPadding, textAlign: 'right', width: '34pt', fontWeight: 700 }}>SFT</th>}
              <th style={{ padding: rowPadding, textAlign: 'right', width: '44pt', fontWeight: 700 }}>Rate (₹)</th>
              <th style={{ padding: rowPadding, textAlign: 'right', width: '50pt', fontWeight: 700 }}>Amount (₹)</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, idx) => {
              const jigs = parseJigsSent((item as any).jigs_sent);
              // Distinct physical jigs, not a per-jig quantity — jig_master has no
              // quantity column and jig_number is unique per row.
              const jigCount = jigs ? jigs.split(',').length : 0;
              return (
              <Fragment key={item.serial_number}>
              <tr style={{ background: idx % 2 === 0 ? '#F8FAFC' : '#fff', borderBottom: '1pt solid #E2E8F0' }}>
                <td style={{ padding: rowPadding, color: '#64748b' }}>{item.serial_number}</td>
                {hasDrawingNumber && <td style={{ padding: rowPadding, fontFamily: 'monospace', fontWeight: 700, color: '#1E3A5F' }}>{item.drawing_number || item.item_code || '—'}</td>}
                <td style={{ padding: rowPadding }}>{item.description}</td>
                {hasNatureOfProcess && <td style={{ padding: rowPadding, color: '#475569' }}>{(item as any).nature_of_process || '—'}</td>}
                <td style={{ padding: rowPadding, textAlign: 'center', color: '#475569' }}>{item.unit || 'NOS'}</td>
                <td style={{ padding: rowPadding, textAlign: 'center', color: '#475569' }}>{(item as any).delivery_date ? new Date((item as any).delivery_date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}</td>
                <td style={{ padding: rowPadding, textAlign: 'right', fontFamily: 'monospace' }}>{formatNumber(item.quantity || item.qty_nos || 0)}</td>
                {hasAltQty && <td style={{ padding: rowPadding, textAlign: 'right', fontFamily: 'monospace' }}>{Number((item as any).quantity_2) > 0 ? formatNumber((item as any).quantity_2) : '—'}</td>}
                {hasAltQty && <td style={{ padding: rowPadding, textAlign: 'left', color: '#475569' }}>{Number((item as any).quantity_2) > 0 ? ((item as any).unit_2 || '—') : '—'}</td>}
                {hasQtyKgs && <td style={{ padding: rowPadding, textAlign: 'right', fontFamily: 'monospace' }}>{(item as any).qty_kgs != null ? formatNumber((item as any).qty_kgs) : '—'}</td>}
                {hasQtySft && <td style={{ padding: rowPadding, textAlign: 'right', fontFamily: 'monospace' }}>{(item as any).qty_sft != null ? formatNumber((item as any).qty_sft) : '—'}</td>}
                <td style={{ padding: rowPadding, textAlign: 'right', fontFamily: 'monospace' }}>{formatCurrency(item.rate || 0)}</td>
                <td style={{ padding: rowPadding, textAlign: 'right', fontFamily: 'monospace', fontWeight: 700 }}>{formatCurrency(item.amount || 0)}</td>
              </tr>
              {jigs && (
                <tr style={{ background: idx % 2 === 0 ? '#F8FAFC' : '#fff' }}>
                  <td colSpan={printColCount} style={{ padding: rowPadding, paddingLeft: '16pt', color: '#475569', fontSize: rowFontSize, borderBottom: '1pt solid #E2E8F0' }}>
                    Jig(s) ({jigCount}): <strong>{jigs}</strong>
                  </td>
                </tr>
              )}
              </Fragment>
              );
            })}
          </tbody>
        </table>

        {/* Flex spacer — pushes totals+footer to page bottom */}
        <div style={{ flexGrow: 1 }} />

        <div style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}>
        {/* Totals + Instructions */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '5pt' }}>
          <div style={{ maxWidth: '55%', fontSize: '8.5pt' }}>
            {(dc as any).payment_terms && (
              <div style={{ marginBottom: '3pt' }}>
                <span style={{ fontWeight: 700 }}>Payment Terms: </span>
                <span style={{ color: '#334155' }}>{(dc as any).payment_terms}</span>
              </div>
            )}
            {dc.special_instructions && (
              <div><span style={{ fontWeight: 700 }}>Special Instructions: </span>{dc.special_instructions}</div>
            )}
            {isReturnable && (
              <div style={{ fontWeight: 700, fontSize: '8pt', borderTop: '0.75pt solid #1E3A5F', borderBottom: '0.75pt solid #1E3A5F', padding: '2pt 0', marginTop: '4pt', letterSpacing: '0.05em' }}>
                NOT FOR SALE — GOODS FOR JOB WORK / RETURNABLE
              </div>
            )}
          </div>
          <div style={{ minWidth: '140pt', fontSize: '9pt' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '1pt 0' }}>
              <span style={{ color: '#475569' }}>Sub Total</span>
              <span style={{ fontFamily: 'monospace' }}>{formatCurrency(subTotal)}</span>
            </div>
            {isCgstSgst ? (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '1pt 0' }}>
                  <span style={{ color: '#475569' }}>CGST @ {(dc.gst_rate || 18) / 2}%</span>
                  <span style={{ fontFamily: 'monospace' }}>{formatCurrency(dc.cgst_amount || 0)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '1pt 0' }}>
                  <span style={{ color: '#475569' }}>SGST @ {(dc.gst_rate || 18) / 2}%</span>
                  <span style={{ fontFamily: 'monospace' }}>{formatCurrency(dc.sgst_amount || 0)}</span>
                </div>
              </>
            ) : (dc.igst_amount || 0) > 0 ? (
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '1pt 0' }}>
                <span style={{ color: '#475569' }}>IGST @ {dc.gst_rate || 18}%</span>
                <span style={{ fontFamily: 'monospace' }}>{formatCurrency(dc.igst_amount || 0)}</span>
              </div>
            ) : null}
            <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '0.75pt solid #000', paddingTop: '2pt', fontWeight: 700, fontSize: '10pt', marginTop: '2pt' }}>
              <span>Total</span>
              <span style={{ fontFamily: 'monospace' }}>{formatCurrency(grandTotal)}</span>
            </div>
            <div style={{ fontSize: '8pt', color: '#475569', fontStyle: 'italic', marginTop: '2pt' }}>{amountInWords(grandTotal)}</div>
          </div>
        </div>

        {/* Signature + Receiver */}
        <div style={{ borderTop: '0.75pt solid #CBD5E1', paddingTop: '4pt', marginTop: '14pt' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: '8pt', fontSize: '7pt', textAlign: 'center', alignItems: 'stretch' }}>
            {[
              { label: 'Prepared By', name: dc.prepared_by, isAuth: false, isReceiver: false },
              { label: 'Checked By', name: dc.checked_by, isAuth: false, isReceiver: false },
              { label: 'Authorised Signatory', name: '', isAuth: true, isReceiver: false },
              { label: `Receiver (${dc.party_name})`, name: '', isAuth: false, isReceiver: true },
            ].map(({ label, name, isAuth, isReceiver }) => (
              <div key={label} style={{ display: 'flex', flexDirection: 'column' }}>
                {isAuth ? (
                  <>
                    <div style={{ fontSize: '7pt', color: '#64748b', whiteSpace: 'nowrap' }}>for {co?.company_name}</div>
                    <div style={{ flex: 1 }} />
                    <div style={{ borderTop: '0.5pt solid #000', paddingTop: '3pt' }}>
                      <div style={{ fontWeight: 700, fontSize: '7pt', whiteSpace: 'nowrap', textTransform: 'uppercase' }}>AUTHORISED SIGNATORY</div>
                    </div>
                  </>
                ) : isReceiver ? (
                  <>
                    <div style={{ fontWeight: 700, fontSize: '7pt', whiteSpace: 'nowrap', marginBottom: '2pt' }}>{label}</div>
                    <div style={{ flex: 1 }} />
                    <div style={{ fontSize: '6.5pt', color: '#475569', borderTop: '0.5pt solid #CBD5E1', paddingTop: '3pt' }}>
                      Received goods in good condition<br />Date: ___________
                    </div>
                  </>
                ) : (
                  <>
                    {name && <div style={{ fontSize: '7pt', color: '#64748b', marginBottom: '1pt', whiteSpace: 'nowrap' }}>{name}</div>}
                    <div style={{ flex: 1 }} />
                    <div style={{ borderTop: '0.5pt solid #000', paddingTop: '3pt' }}>
                      <div style={{ fontWeight: 700, fontSize: '7pt', whiteSpace: 'nowrap' }}>{label}</div>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
        </div>{/* end breakInside wrapper */}
      </div>
    );
  };

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-5xl mx-auto">
      {/* Print CSS — hides everything except #dc-print-view */}
      <style>{`
        @media print {
          * { visibility: hidden !important; }
          #dc-print-view, #dc-print-view * { visibility: visible !important; }
          #dc-print-view { display: block !important; position: absolute; left: 0; top: 0; width: 100%; }
          .dc-page-break { page-break-before: always; break-before: always; }
          .dc-print-copy { page-break-inside: avoid; }
          @page { size: A4 portrait; margin: 10mm 12mm 8mm 12mm; }
          body { font-size: 9.5pt !important; line-height: 1.35 !important; }
        }
      `}</style>

      {/* Always-present A4 print view */}
      <div id="dc-print-view" style={{ display: 'none' }}>
        {DC_COPY_LABELS.slice(0, printCopiesSelected).map((label, idx) => (
          <div key={label}>
            {idx > 0 && <div className="dc-page-break" />}
            {renderDCPrintCopy(label)}
          </div>
        ))}
      </div>

      <button
        onClick={() => navigate("/delivery-challans")}
        className="flex items-center gap-1 text-sm text-slate-500 hover:text-slate-900 transition-colors mb-3 print:hidden"
      >
        <ChevronLeft className="h-4 w-4" />
        Back to DC / Job Work Orders
      </button>
      {/* Deleted banner */}
      {isDeleted && (
        <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 print:hidden">
          <AlertTriangle className="h-4 w-4 text-destructive shrink-0" />
          <p className="text-sm text-destructive font-medium">This DC has been deleted and is read-only.</p>
        </div>
      )}

      {/* Closed — not processed banner */}
      {isClosedUnprocessed && (
        <div className="flex items-start gap-2 rounded-lg border border-slate-300 bg-slate-50 px-4 py-3 print:hidden">
          <Lock className="h-4 w-4 text-slate-600 shrink-0 mt-0.5" />
          <div className="text-sm text-slate-700">
            <p className="font-medium">Closed – Not Processed. Material came back without the job work being done. This DC is read-only.</p>
            {(dc as any).closure_reason && <p className="mt-0.5">{(dc as any).closure_reason}</p>}
            {(dc as any).closed_at && (
              <p className="mt-0.5 text-xs text-slate-500">
                Closed on {new Date((dc as any).closed_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Approver banner — shown when DC is pending approval */}
      {isApprover && dc.status === "pending_approval" && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 print:hidden">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="font-semibold text-amber-900">Approval Required</p>
              <p className="text-sm text-amber-700 mt-0.5">
                Requested by <strong>{(dc as any).approval_requested_by || "Inward team"}</strong>
                {(dc as any).approval_requested_at && (
                  <> on {new Date((dc as any).approval_requested_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</>
                )}
              </p>
            </div>
            <div className="flex gap-2 shrink-0">
              <Button
                variant="outline"
                size="sm"
                className="text-red-600 border-red-200 hover:bg-red-50"
                onClick={() => { setRejectOpen(true); setRejectReason(""); }}
              >
                <XCircle className="h-3.5 w-3.5 mr-1" /> Reject
              </Button>
              <Button
                size="sm"
                className="bg-green-700 hover:bg-green-800 text-white"
                disabled={approveMutation.isPending}
                onClick={() => approveMutation.mutate()}
              >
                <CheckCircle className="h-3.5 w-3.5 mr-1" />
                {approveMutation.isPending ? "Approving…" : "Approve DC"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Inward team — pending_approval banner */}
      {isInwardTeam && dc.status === "pending_approval" && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 print:hidden">
          <div className="flex items-center gap-3">
            <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0" />
            <p className="text-sm font-medium text-amber-800">
              Awaiting approval — submitted
              {(dc as any).approval_requested_at && (
                <> on {new Date((dc as any).approval_requested_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</>
              )}
            </p>
          </div>
        </div>
      )}

      {/* Inward team — approved draft banner */}
      {isInwardTeam && dc.status === "draft" && (dc as any).approved_at && (
        <div className="rounded-xl border border-green-200 bg-green-50 p-4 print:hidden">
          <div className="flex items-start gap-3">
            <CheckCircle className="h-5 w-5 text-green-600 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="font-semibold text-green-900">
                Approved by {(dc as any).approved_by || "Approver"} on{" "}
                {new Date((dc as any).approved_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })} — ready to issue
              </p>
            </div>
            <Button
              size="sm"
              className="shrink-0 bg-green-700 hover:bg-green-800 text-white"
              disabled={issueMutation.isPending}
              onClick={handleIssue}
            >
              {issueMutation.isPending ? "Issuing…" : "Issue DC →"}
            </Button>
          </div>
        </div>
      )}

      {/* Inward team — rejection banner */}
      {isInwardTeam && dc.status === "rejected" && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 print:hidden">
          <div className="flex items-start gap-3">
            <XCircle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="font-semibold text-red-900">This request has been rejected</p>
              {(dc as any).rejection_reason && (
                <p className="text-sm text-red-700 mt-0.5">Reason: <strong>{(dc as any).rejection_reason}</strong></p>
              )}
              <p className="text-sm text-red-600 mt-1">Review the reason, make your changes, and re-submit for approval.</p>
            </div>
            <div className="flex gap-2 shrink-0">
              <Button
                variant="outline"
                size="sm"
                className="text-amber-700 border-amber-300 hover:bg-amber-50 dark:text-amber-400 dark:border-amber-500/40 dark:hover:bg-amber-500/10"
                onClick={() => navigate(`/delivery-challans/${id}/edit`)}
              >
                <Edit className="h-3.5 w-3.5 mr-1" /> Edit &amp; Resubmit
              </Button>
              {!(dc as any).rejection_noted && (
                <Button
                  variant="outline"
                  size="sm"
                  className="text-red-700 border-red-200"
                  onClick={() => markNotedMutation.mutate()}
                  disabled={markNotedMutation.isPending}
                >
                  Mark as Noted
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-display font-bold font-mono text-foreground">{dc.dc_number.replace('/-', '-')}</h1>
          <span className={statusClass[dc.status] || "status-draft"}>{statusLabels[dc.status] || dc.status}</span>
          {!hideCosts && <DcInvoiceStatusBadge status={invoiceStatus} />}
          {!hideCosts && invoiceStatusError && (
            <span className="text-xs text-red-600">
              Could not load invoice status: {(invoiceStatusError as Error).message}
            </span>
          )}
          {(dc as any).currency && (dc as any).currency !== "INR" && (
            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded border bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/10 dark:text-blue-300 dark:border-blue-500/30">
              {(dc as any).currency}
            </span>
          )}
          {isOverdue && (
            <span className="bg-destructive/10 text-destructive border border-destructive/20 text-xs font-medium px-2.5 py-0.5 rounded-full">Overdue</span>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {/* Record the processor's invoice against this DC (admin/finance, costs visible). */}
          {isFinanceOrAdmin && !hideCosts && invoiceStatusRows[0]?.party_id &&
            (invoiceStatus === "Invoice pending" || invoiceStatus === "Invoice partly received") && (
            <Button
              size="sm"
              className="h-9 sm:h-8"
              onClick={() => navigate(`/processor-invoices/new?party=${invoiceStatusRows[0].party_id}&dc=${dc.id}`)}
            >
              <FileText className="h-3.5 w-3.5 mr-1" /> Record invoice
            </Button>
          )}
          {/* Print locked until issued */}
          {["issued", "fully_returned", "partially_returned", "closed_unprocessed"].includes(dc.status) ? (
            <>
              <Button variant="outline" size="sm" onClick={() => setPrintDialogOpen(true)}>
                <Printer className="h-3.5 w-3.5 mr-1" /> Print Options
              </Button>
              <DocumentActions documentNumber={dc.dc_number} documentType="Delivery Challan" documentData={dc as Record<string, unknown>} />
            </>
          ) : (
            <span className="flex items-center gap-1.5 text-xs text-slate-400 px-2 py-1 rounded border border-slate-200 bg-slate-50">
              <Lock className="h-3 w-3" /> Print available after DC is issued
            </span>
          )}
          {/* Edit — any user with canEdit access, except cancelled/deleted */}
          {canEditDC && !["cancelled", "deleted", "closed_unprocessed"].includes(dc.status) && (
            <Button variant="outline" size="sm" onClick={() => navigate(`/delivery-challans/${id}/edit`)}>
              <Edit className="h-3.5 w-3.5 mr-1" /> Edit
            </Button>
          )}
          {isJobWorkDC && ["issued", "partially_returned"].includes(dc.status) && !isDeleted && (
            <Button variant="outline" size="sm" onClick={handleOpenJCDialog}>
              <Plus className="h-3.5 w-3.5 mr-1" /> Create Job Cards
            </Button>
          )}
          {isReturnable && ["issued", "partially_returned"].includes(dc.status) && !isDeleted && (
            <Button size="sm" disabled={createGrnMutation.isPending} onClick={() => createGrnMutation.mutate()}>
              <RotateCcw className="h-3.5 w-3.5 mr-1" />
              {createGrnMutation.isPending ? "Creating GRN…" : "Record Return"}
            </Button>
          )}
          {!["cancelled", "fully_returned", "closed_unprocessed", "deleted", "pending_approval", "rejected"].includes(dc.status) && isApprover && (
            <Button variant="outline" size="sm" className="text-destructive hover:text-destructive" onClick={() => { setCancelReason(""); setCancelStockAction("return_to_free"); setCancelStepHandling("reset"); setCancelOpen(true); }}>
              <X className="h-3.5 w-3.5 mr-1" /> Cancel
            </Button>
          )}
          {!isDeleted && !isClosedUnprocessed && (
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

      {/* New layout only (?newux=on): where the stock is, under a refused issue. */}
      {newUx && stockRefusal && (
        <SafePanel name="stock refusal">
          <DcStockRefusal
            message={stockRefusal}
            itemId={(dc.line_items ?? []).find((li) => li.item_code === refusedItemCode(stockRefusal) && li.item_id)?.item_id ?? null}
            editHref={canEditDC ? `/delivery-challans/${id}/edit` : undefined}
            onDismiss={() => setStockRefusal(null)}
          />
        </SafePanel>
      )}

      {/* New layout only (?newux=on): read-only document flow. Off by default. */}
      {newUx && id && (
        <div className="no-print print:hidden">
          <SafePanel name="document flow">
            <DocumentFlowPanel type="dc" id={id} status={dc.status} docNumber={dc.dc_number} nextStep={dcNextStep} refreshKey={dcLoadedAt} />
          </SafePanel>
        </div>
      )}

      {/* Job Card reminder banner — shown when DC is issued but no Job Cards created yet */}
      {dc.status === "issued" && isJobWorkDC && dcJobCardCount === 0 && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 print:hidden">
          <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-amber-800">Job Cards not yet created</p>
            <p className="text-sm text-amber-700 mt-0.5">
              This DC has been issued but no Job Cards have been created yet. If any items require
              processing stages, click 'Create Job Cards' to track their progress through production.
            </p>
          </div>
          <Button size="sm" variant="outline" className="shrink-0 border-amber-300 text-amber-800 hover:bg-amber-100" onClick={handleOpenJCDialog}>
            Create Job Cards →
          </Button>
        </div>
      )}

      {/* Document Preview */}
      <div className="paper-card space-y-4 po-print-wrapper">
        {/* ── SCREEN header ── */}
        <div className="print:hidden">
          <DocumentHeader />
          <div className="text-center border-b border-border pb-4 relative">
            <h2 className="text-lg font-display font-bold text-primary uppercase tracking-wider">
              Delivery Challan cum Job Work Order
            </h2>
            <p className="text-xs text-muted-foreground mt-1">[{typeLabels[dc.dc_type] || dc.dc_type}]</p>
            <span className="absolute top-0 right-0 text-xs font-bold border border-current px-2 py-0.5 rounded tracking-widest">
              {copyLabel}
            </span>
          </div>
        </div>

        {/* ── PRINT: compact 2-col header ── */}
        <div className="hidden print:block po-section" style={{ borderBottom: '0.5pt solid #CBD5E1', paddingBottom: '4mm' }}>
          {/* Full-width centered title */}
          <div style={{ textAlign: 'center', marginBottom: '4pt' }}>
            <div style={{ fontWeight: '700', fontSize: '11pt', color: '#1E3A5F', letterSpacing: '0.04em', textTransform: 'uppercase', whiteSpace: 'nowrap', borderBottom: '0.5pt solid #000', paddingBottom: '3pt' }}>Delivery Challan cum Job Work Order</div>
            <div style={{ fontWeight: '700', fontSize: '8pt', color: '#1E3A5F', marginTop: '1pt', textAlign: 'center' }}>[{typeLabels[dc.dc_type] || dc.dc_type}]</div>
          </div>
          {/* Two-column row: company info left, metadata right */}
          <div style={{ display: 'flex', gap: '8px', alignItems: 'flex-start' }}>
            <div style={{ flex: '0 0 58%' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6pt' }}>
                {companySettings?.logo_url && (
                  <img src={companySettings.logo_url} alt="Logo" style={{ height: '28px', width: 'auto', flexShrink: 0, objectFit: 'contain' }} />
                )}
                <div style={{ fontWeight: '700', fontSize: '13pt', lineHeight: 1.2, color: '#CC0000' }}>{companySettings?.company_name}</div>
              </div>
              {companySettings?.gstin && <div style={{ fontSize: '8pt', fontFamily: 'monospace' }}>GSTIN: {companySettings.gstin}</div>}
              {companySettings?.phone && <div style={{ fontSize: '8pt', color: '#475569' }}>Ph: {companySettings.phone}</div>}
            </div>
            <div style={{ flex: '0 0 42%', textAlign: 'right' }}>
              {dc.vehicle_number && <div style={{ fontSize: '9pt' }}>Vehicle: {dc.vehicle_number}</div>}
              {(dc as any).driver_name && (
                <div style={{ fontSize: '9pt' }}>
                  Driver: {(dc as any).driver_name}
                  {(dc as any).driver_contact ? ` — ${(dc as any).driver_contact}` : ''}
                </div>
              )}
              <div style={{ fontSize: '8pt', fontWeight: '700', border: '1pt solid currentColor', display: 'inline-block', padding: '1px 6px', marginTop: '2px' }}>
                {copyLabel}
              </div>
            </div>
          </div>
          {/* DC No / Date — full-width flex row, truly left/right aligned */}
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '9pt', marginTop: '3pt' }}>
            <div style={{ fontWeight: '700', whiteSpace: 'nowrap' }}>DC No: {dc.dc_number.replace('/-', '-')}</div>
            <div style={{ whiteSpace: 'nowrap' }}>Date: {new Date(dc.dc_date).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</div>
          </div>
        </div>

        <EditableSection
          editable={dc.status === "draft"}
          onEdit={() => navigate(`/delivery-challans/${id}/edit`)}
          label="Click to edit"
          className="p-4 -mx-4"
        >
          {/* DC Info Row */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm border-b border-border pb-4">
            <div>
              <p className="text-xs text-muted-foreground">DC Number</p>
              <p className="font-mono font-medium">{dc.dc_number}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Date</p>
              <p>{new Date(dc.dc_date).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</p>
            </div>
            {dc.vehicle_number && (
              <div>
                <p className="text-xs text-muted-foreground">Vehicle No.</p>
                <p className="font-mono">{dc.vehicle_number}</p>
              </div>
            )}
            {dc.driver_name && (
              <div>
                <p className="text-xs text-muted-foreground">Driver</p>
                <p>{dc.driver_name}{(dc as any).driver_contact ? ` — ${(dc as any).driver_contact}` : ''}</p>
              </div>
            )}
          </div>
        </EditableSection>

        {/* FROM / TO Block */}
        <div className="grid grid-cols-1 md:grid-cols-2 print:grid-cols-2 gap-6 print:gap-2">
          <div className="border border-border rounded-lg p-4 print:p-1 print:border-0 space-y-4 print:space-y-1">
            <div>
              <p className="text-xs font-semibold text-slate-500 mb-2">FROM</p>
              {companySettings ? (
                <>
                  <p className="font-medium text-foreground">{companySettings.company_name}</p>
                  {companySettings.address_line1 && <p className="text-sm text-muted-foreground">{companySettings.address_line1}</p>}
                  {companySettings.address_line2 && <p className="text-sm text-muted-foreground">{companySettings.address_line2}</p>}
                  {(companySettings.city || companySettings.state) && (
                    <p className="text-sm text-muted-foreground">
                      {[companySettings.city, companySettings.state, companySettings.pin_code].filter(Boolean).join(", ")}
                    </p>
                  )}
                  {companySettings.gstin && <p className="text-sm font-mono">GSTIN: {companySettings.gstin}</p>}
                </>
              ) : null}
            </div>
            <div className="border-t border-border pt-3 space-y-1.5 text-sm">
              <p className="text-xs font-semibold text-slate-500 mb-2">Reference Details</p>
              {(dc as any).lo_number && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">L.O. No</span>
                  <span className="font-mono">{(dc as any).lo_number}</span>
                </div>
              )}
              {dc.po_reference && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">PO Reference</span>
                  <span className="font-mono">{dc.po_reference}</span>
                </div>
              )}
              {dc.po_date && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">PO Date</span>
                  <span>{new Date(dc.po_date).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</span>
                </div>
              )}
              {dc.challan_category && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Challan Type</span>
                  <span>{categoryLabels[dc.challan_category] || dc.challan_category}</span>
                </div>
              )}
              {(dc as any).approx_value != null && (dc as any).approx_value > 0 && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Approx. Value</span>
                  <span className="font-mono">{formatCurrency((dc as any).approx_value)}</span>
                </div>
              )}
              {dc.return_due_date && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Return Due</span>
                  <span className={isOverdue ? "text-destructive font-medium" : ""}>
                    {new Date(dc.return_due_date).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}
                    {isOverdue && " ⚠ OVERDUE"}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="border border-border rounded-lg p-4 print:p-1 print:border-0">
            <p className="text-xs font-semibold text-slate-500 mb-2">TO</p>
            <p className="font-medium text-foreground">{dc.party_name}</p>
            {dc.party_address && <p className="text-sm text-muted-foreground">{dc.party_address}</p>}
            {dc.party_gstin && <p className="text-sm font-mono">GSTIN: {dc.party_gstin}</p>}
            {dc.party_phone && <p className="text-sm text-muted-foreground">Ph: {dc.party_phone}</p>}
            {dc.party_contact_person && <p className="text-sm text-muted-foreground">Contact: {dc.party_contact_person}</p>}
            {dc.party_email && <p className="text-sm text-muted-foreground">{dc.party_email}</p>}
          </div>
        </div>

        {!hideCosts && lineBillingError && (
          <p className="text-xs text-red-600 print:hidden">
            Could not load invoice billing for lines: {(lineBillingError as Error).message}
          </p>
        )}

        {/* Line Items Table */}
        <div className="overflow-x-auto rounded-lg border border-slate-200 po-section">
          <table className="w-full border-collapse text-sm po-line-items-table">
            <thead>
              <tr>
                <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-left w-10">#</th>
                <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-left min-w-[110px]">Drawing No.</th>
                <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-left">Description</th>
                {hasNatureOfProcess && <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-left">Nature of Process</th>}
                <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-left">Unit</th>
                <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-right">Qty (NOS)</th>
                {hasAltQty && <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-right">Alt. Qty</th>}
                {hasAltQty && <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-left">Alt. Unit</th>}
                {hasQtyKgs && <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-right">Qty (KGS)</th>}
                {hasQtySft && <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-right">Qty (SFT)</th>}
                {!hideCosts && <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-right">{showBilling ? <><span className="print:hidden">Est. Rate (₹)</span><span className="hidden print:inline">Rate (₹)</span></> : "Rate (₹)"}</th>}
                {!hideCosts && <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-right">{showBilling ? <><span className="print:hidden">Est. Amount (₹)</span><span className="hidden print:inline">Amount (₹)</span></> : "Amount (₹)"}</th>}
                {showBilling && (
                  <>
                    {["Billed Qty", "Actual Rate (₹)", "Actual Amount (₹)", "Variance (₹)", "Invoice No"].map((h, i) => (
                      <th key={h} className={`px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 print:hidden whitespace-nowrap ${i === 4 ? "text-left" : "text-right"}`}>{h}</th>
                    ))}
                  </>
                )}
                <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-left">Remarks</th>
                {isReturnable && ["issued", "partially_returned"].includes(dc.status) && <th className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50 border-b border-slate-200 text-center print:hidden">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const pos = dcLineReturnPositions[item.id ?? ""];
                return (
                <Fragment key={item.serial_number}>
                <tr>
                  <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-left font-mono text-muted-foreground">{item.serial_number}</td>
                  <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-left font-mono font-semibold text-blue-700">
                    {item.drawing_number || item.item_code || "—"}
                  </td>
                  <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-left font-medium">{item.description}</td>
                  {hasNatureOfProcess && <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-left">{(item as any).nature_of_process || "—"}</td>}
                  <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-left text-muted-foreground">{item.unit || "NOS"}</td>
                  <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-right tabular-nums font-mono">{formatNumber(item.quantity || item.qty_nos || 0)}</td>
                  {hasAltQty && <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-right tabular-nums font-mono">{Number((item as any).quantity_2) > 0 ? formatNumber((item as any).quantity_2) : "—"}</td>}
                  {hasAltQty && <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-left text-muted-foreground">{Number((item as any).quantity_2) > 0 ? ((item as any).unit_2 || "—") : "—"}</td>}
                  {hasQtyKgs && <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-right tabular-nums font-mono">{(item as any).qty_kgs != null ? formatNumber((item as any).qty_kgs) : "—"}</td>}
                  {hasQtySft && <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-right tabular-nums font-mono">{(item as any).qty_sft != null ? formatNumber((item as any).qty_sft) : "—"}</td>}
                  {!hideCosts && <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-right tabular-nums font-mono">{formatCurrency(item.rate || 0)}</td>}
                  {!hideCosts && <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-right tabular-nums font-mono font-medium">{formatCurrency(item.amount || 0)}</td>}
                  {showBilling && <BillingCells row={item.id ? billingByLine.get(item.id) : undefined} invoiceNos={item.id ? lineBilling?.invoiceNos[item.id] : undefined} />}
                  <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-left text-muted-foreground">{item.remarks || "—"}</td>
                  {isReturnable && ["issued", "partially_returned"].includes(dc.status) && (
                    <td className="px-3 py-2 text-sm text-slate-700 border-b border-slate-100 text-center print:hidden">
                      <Button size="sm" variant="outline" className="h-7 text-xs"
                        onClick={() => openReturnDialog(item)}>
                        Return
                      </Button>
                    </td>
                  )}
                </tr>
                {canEditSource && item.id && !(item as any).job_card_id && itemTrackSourceById?.get(item.item_id ?? "") && (
                  <tr className="bg-slate-50/60 print:hidden">
                    <td colSpan={screenColCount + (showBilling ? BILLING_COLS : 0)} className="px-4 py-1.5 border-b border-slate-100">
                      <DcSourceLink
                        dcLineId={item.id}
                        itemLabel={item.description}
                        lineQty={item.quantity ?? (item as any).qty_nos ?? 0}
                        unit={item.unit}
                      />
                    </td>
                  </tr>
                )}
                {dc.status === "issued" && !(item as any).job_card_id && (dcSourcesByItemId.get(item.item_id ?? "")?.length ?? 0) > 0 && (
                  <tr className="bg-slate-50/60">
                    <td colSpan={screenColCount} className="px-4 py-1.5 text-xs text-slate-500 border-b border-slate-100">
                      Sourced from:{" "}
                      {dcSourcesByItemId
                        .get(item.item_id ?? "")!
                        .map((s) =>
                          s.source_type === "grn"
                            ? `${s.source_label}${s.vendor_name ? ` (${s.vendor_name})` : ""} ${formatNumber(s.qty)}`
                            : `${s.source_label} ${formatNumber(s.qty)}`
                        )
                        .join(", ")}
                    </td>
                    {showBilling && <td colSpan={BILLING_COLS} className="border-b border-slate-100 print:hidden" />}
                  </tr>
                )}
                {pos && (pos.consumed_in_weldment_qty > 0 || pos.pending_qty !== pos.sent_qty) && (
                  <tr className="bg-slate-50/60">
                    <td colSpan={screenColCount} className="px-4 py-1.5 text-xs text-slate-500 border-b border-slate-100">
                      Sent: <span className="font-mono font-medium text-slate-700">{formatNumber(pos.sent_qty)}</span>
                      {" · "}Returned: <span className="font-mono font-medium text-slate-700">{formatNumber(pos.returned_direct_qty)}</span>
                      {pos.consumed_in_weldment_qty > 0 && (
                        <>
                          {" · "}
                          <span className="text-indigo-700 font-medium">
                            Consumed into weldment
                            {pos.weldment_grn_numbers.length > 0 && <> (GRN {pos.weldment_grn_numbers.join(", ")})</>}: {formatNumber(pos.consumed_in_weldment_qty)}
                          </span>
                        </>
                      )}
                      {" · "}Pending: <span className={`font-mono font-medium ${pos.pending_qty > 0 ? "text-amber-700" : "text-emerald-700"}`}>{formatNumber(pos.pending_qty)}</span>
                    </td>
                    {showBilling && <td colSpan={BILLING_COLS} className="border-b border-slate-100 print:hidden" />}
                  </tr>
                )}
                </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Totals Block */}
        {!hideCosts && <div className="flex justify-end">
          <div className="w-full max-w-xs space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Sub Total</span>
              <span className="font-mono tabular-nums">
                {isForeignDC
                  ? `${dcCurrencySymbol}${new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(subTotal)}`
                  : formatCurrency(subTotal)}
              </span>
            </div>
            {isForeignDC ? (
              <div className="text-xs text-blue-600 italic">No tax — foreign party</div>
            ) : isCgstSgst ? (
              <>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">CGST @ {(dc.gst_rate || 18) / 2}%</span>
                  <span className="font-mono tabular-nums">{formatCurrency(dc.cgst_amount || 0)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">SGST @ {(dc.gst_rate || 18) / 2}%</span>
                  <span className="font-mono tabular-nums">{formatCurrency(dc.sgst_amount || 0)}</span>
                </div>
              </>
            ) : (dc.igst_amount || 0) > 0 ? (
              <div className="flex justify-between">
                <span className="text-muted-foreground">IGST @ {dc.gst_rate || 18}%</span>
                <span className="font-mono tabular-nums">{formatCurrency(dc.igst_amount || 0)}</span>
              </div>
            ) : null}
            <div className="border-t border-border pt-2">
              <div className="flex justify-between text-base font-bold">
                <span>Total Amount</span>
                <span className="font-mono tabular-nums text-primary">
                  {isForeignDC
                    ? `${dcCurrencySymbol}${new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(grandTotal)}`
                    : formatCurrency(grandTotal)}
                </span>
              </div>
              {isForeignDC && dcExchangeRate > 0 && (
                <div className="flex justify-between text-xs text-muted-foreground mt-1">
                  <span>≈ INR Equivalent (@ {dcExchangeRate})</span>
                  <span className="font-mono tabular-nums">₹{new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(grandTotal * dcExchangeRate)}</span>
                </div>
              )}
            </div>
            {!isForeignDC && (
              <div className="bg-muted/50 rounded p-2 text-xs text-muted-foreground italic">
                {amountInWords(grandTotal)}
              </div>
            )}
          </div>
        </div>}

        {/* Special Instructions */}
        {dc.special_instructions && (
          <div className="border-t border-border pt-4">
            <p className="text-xs font-semibold text-slate-500 mb-1">Special Instructions</p>
            <p className="text-sm">{dc.special_instructions}</p>
          </div>
        )}

        {/* Not for Sale Banner */}
        {isReturnable && (
          <div className="bg-primary/5 border border-primary/20 rounded-lg p-3 text-center text-sm font-bold text-primary uppercase tracking-wider">
            NOT FOR SALE — GOODS FOR JOB WORK / RETURNABLE
          </div>
        )}

        {/* Signature Block */}
        <div className="grid grid-cols-3 gap-6 border-t border-border pt-4 text-center text-sm po-footer">
          <div>
            <p className="text-muted-foreground mb-12">{dc.prepared_by || ""}</p>
            <div className="border-t border-border pt-1">
              <p className="text-xs text-muted-foreground font-medium">Prepared By</p>
            </div>
          </div>
          <div>
            <p className="text-muted-foreground mb-12">{dc.checked_by || ""}</p>
            <div className="border-t border-border pt-1">
              <p className="text-xs text-muted-foreground font-medium">Checked By</p>
            </div>
          </div>
          <DocumentSignature label="Authorised Signatory" />
        </div>

        {/* Receiver Box */}
        <div className="border-2 border-dashed border-border rounded-lg p-4 print:p-2">
          <p className="text-sm text-muted-foreground text-center mb-8 print:mb-4">Received the above goods in good condition</p>
          <div className="flex justify-between items-end px-8">
            <div className="text-center">
              <div className="border-t border-border pt-1">
                <p className="text-xs text-muted-foreground px-6">Signature</p>
                <p className="text-xs text-muted-foreground">for {dc.party_name}</p>
              </div>
            </div>
            <div className="text-center">
              <div className="border-t border-border pt-1">
                <p className="text-xs text-muted-foreground px-6">Date</p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Return History */}
      <div className="paper-card print:hidden">
          <div className="flex items-center justify-between border-b border-border pb-2 mb-4">
            <div>
              <h3 className="text-xs font-semibold text-slate-500">Return History</h3>
              <p className="text-xs text-muted-foreground mt-0.5">Records material physically returned by the job worker. To send goods back to a <em>vendor</em>, raise a new DC with type "Return to Vendor".</p>
            </div>
            {["issued", "partially_returned"].includes(dc.status) && !isDeleted && (
              <Button size="sm" variant="outline" disabled={createGrnMutation.isPending} onClick={() => createGrnMutation.mutate()}>
                <RotateCcw className="h-3.5 w-3.5 mr-1" /> {createGrnMutation.isPending ? "Creating GRN…" : "Record Return"}
              </Button>
            )}
          </div>
      </div>

      {/* Audit Trail */}
      <div className="print:hidden">
        <AuditTimeline documentId={id!} />
      </div>

      {/* Enhanced Return Dialog */}
      <Dialog open={returnDialogOpen} onOpenChange={(o) => { if (!o) setReturnDialogOpen(false); }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              Record Return{returnLineItem?.drawing_number ? ` — ${returnLineItem.drawing_number}` : ''}
              {returnLineItem?.stage_number ? ` · Stage ${returnLineItem.stage_number}: ${returnLineItem.stage_name || returnLineItem.nature_of_process || ''}` : ''}
            </DialogTitle>
            <DialogDescription>
              {returnLineItem?.description}
              {returnLineItem?.is_rework && (
                <span className="ml-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-orange-100 text-orange-800 border border-orange-200">
                  Rework — Cycle {returnLineItem?.rework_cycle ?? 1}
                </span>
              )}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-6">
            {/* Section A: Quantities */}
            <div className="space-y-4">
              <h3 className="text-sm font-semibold text-slate-700 border-b pb-1">Quantities</h3>
              {(() => {
                const priorReceived = returnLineItem?.qty_received ?? 0;
                const priorAccepted = returnLineItem?.qty_accepted ?? 0;
                const priorRejected = returnLineItem?.qty_rejected ?? 0;
                const totalSent = returnLineItem?.quantity ?? 0;
                const remaining = Math.max(0, totalSent - priorReceived);
                return (
                  <>
                    {priorReceived > 0 && (
                      <div className="text-xs text-slate-500 bg-slate-50 rounded p-2 space-y-0.5">
                        <p>Previously returned: <span className="font-medium">{priorReceived}</span> units ({priorAccepted} accepted, {priorRejected} rejected)</p>
                        <p>Remaining: <span className="font-medium">{remaining}</span> units</p>
                      </div>
                    )}
                    <div className="grid grid-cols-3 gap-3">
                      <div>
                        <Label className="text-xs">Qty Arriving Today</Label>
                        <Input
                          type="number" min={0} max={remaining || totalSent}
                          value={retQtyReturning || ''}
                          onChange={e => {
                            const v = Math.min(Number(e.target.value) || 0, remaining || totalSent);
                            setRetQtyReturning(v);
                            setRetQtyAccepted(v);
                            setRetQtyRejected(0);
                          }}
                          className="mt-1 h-8 text-sm"
                        />
                      </div>
                      <div>
                        <Label className="text-xs">Qty Accepted</Label>
                        <Input
                          type="number" min={0} max={retQtyReturning}
                          value={retQtyAccepted || ''}
                          onChange={e => {
                            const v = Math.min(Number(e.target.value) || 0, retQtyReturning);
                            setRetQtyAccepted(v);
                            setRetQtyRejected(Math.max(0, retQtyReturning - v));
                          }}
                          className="mt-1 h-8 text-sm"
                        />
                      </div>
                      <div>
                        <Label className="text-xs">Qty Rejected</Label>
                        <Input
                          type="number" min={0} max={retQtyReturning}
                          value={retQtyRejected || ''}
                          onChange={e => {
                            const v = Math.min(Number(e.target.value) || 0, retQtyReturning);
                            setRetQtyRejected(v);
                            setRetQtyAccepted(Math.max(0, retQtyReturning - v));
                          }}
                          className={`mt-1 h-8 text-sm ${retQtyRejected > 0 ? 'text-red-600 border-red-300' : ''}`}
                        />
                      </div>
                    </div>
                    {retQtyRejected > 0 && (
                      <div>
                        <Label className="text-xs">Rejection Reason</Label>
                        <input
                          list="rejection-suggestions"
                          className="mt-1 w-full border rounded px-3 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-blue-400"
                          value={retRejectionReason}
                          onChange={e => setRetRejectionReason(e.target.value)}
                          placeholder="Select or type a reason…"
                        />
                        <datalist id="rejection-suggestions">
                          {['Dimensional error','Surface defect','Wrong specification','Damaged in transit','Poor finish quality','Incomplete processing'].map(s => (
                            <option key={s} value={s} />
                          ))}
                        </datalist>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>

            {/* Section B: Accepted units action */}
            {retQtyAccepted > 0 && (
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-slate-700 border-b pb-1">For {retQtyAccepted} accepted units:</h3>
                <div className="space-y-2">
                  {(() => {
                    const currentStageNum = returnLineItem?.stage_number;
                    const nextStage = currentStageNum
                      ? returnBomStages.find((s: any) => s.stage_number === currentStageNum + 1)
                      : returnBomStages.length > 0 ? returnBomStages[0] : null;
                    const isFinalStage = currentStageNum
                      ? returnBomStages.find((s: any) => s.stage_number === currentStageNum)?.is_final_stage
                      : false;
                    return (
                      <>
                        {nextStage && (
                          <label className="flex items-start gap-2 cursor-pointer">
                            <input type="radio" name="accepted_action" value="next_stage" checked={retAcceptedAction === 'next_stage'} onChange={() => setRetAcceptedAction('next_stage')} className="mt-0.5" />
                            <span className="text-sm">Send to Stage {nextStage.stage_number} — {nextStage.process_name}{nextStage.vendor_name ? ` (${nextStage.vendor_name})` : ''}</span>
                          </label>
                        )}
                        <label className="flex items-start gap-2 cursor-pointer">
                          <input type="radio" name="accepted_action" value="hold" checked={retAcceptedAction === 'hold'} onChange={() => setRetAcceptedAction('hold')} className="mt-0.5" />
                          <span className="text-sm">Hold in stock — send for processing later</span>
                        </label>
                        {(isFinalStage || !nextStage) && (
                          <label className="flex items-start gap-2 cursor-pointer">
                            <input type="radio" name="accepted_action" value="finished_goods" checked={retAcceptedAction === 'finished_goods'} onChange={() => setRetAcceptedAction('finished_goods')} className="mt-0.5" />
                            <span className="text-sm">Mark as finished goods</span>
                          </label>
                        )}
                        <label className="flex items-start gap-2 cursor-pointer">
                          <input type="radio" name="accepted_action" value="split" checked={retAcceptedAction === 'split'} onChange={() => setRetAcceptedAction('split')} className="mt-0.5" />
                          <span className="text-sm">Split batch</span>
                        </label>
                        {retAcceptedAction === 'split' && (
                          <div className="ml-6 grid grid-cols-3 gap-2 mt-2">
                            {nextStage && <div><Label className="text-xs">→ Next stage</Label><Input type="number" min={0} max={retQtyAccepted} value={retSplitNext || ''} onChange={e => setRetSplitNext(Number(e.target.value) || 0)} className="h-7 text-xs mt-0.5" /></div>}
                            <div><Label className="text-xs">→ Finished goods</Label><Input type="number" min={0} max={retQtyAccepted} value={retSplitFg || ''} onChange={e => setRetSplitFg(Number(e.target.value) || 0)} className="h-7 text-xs mt-0.5" /></div>
                            <div><Label className="text-xs">→ Hold in stock</Label><Input type="number" min={0} max={retQtyAccepted} value={retSplitHold || ''} onChange={e => setRetSplitHold(Number(e.target.value) || 0)} className="h-7 text-xs mt-0.5" /></div>
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>
              </div>
            )}

            {/* Section C: Rejected units action */}
            {retQtyRejected > 0 && (
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-red-700 border-b border-red-100 pb-1">For {retQtyRejected} rejected units:</h3>
                <div className="space-y-2">
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input type="radio" name="rejected_action" value="rework_same_vendor" checked={retRejectedAction === 'rework_same_vendor'} onChange={() => setRetRejectedAction('rework_same_vendor')} className="mt-0.5" />
                    <div>
                      <span className="text-sm">Send back to same vendor for rework</span>
                      {dc?.party_name && <p className="text-xs text-muted-foreground">New DC → {dc.party_name}, Cycle {(returnLineItem?.rework_cycle ?? 1) + 1}</p>}
                    </div>
                  </label>
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input type="radio" name="rejected_action" value="rework_different_vendor" checked={retRejectedAction === 'rework_different_vendor'} onChange={() => setRetRejectedAction('rework_different_vendor')} className="mt-0.5" />
                    <span className="text-sm">Send to different vendor for rework</span>
                  </label>
                  {retRejectedAction === 'rework_different_vendor' && (
                    <div className="ml-6">
                      <select
                        className="w-full border rounded px-2 py-1.5 text-sm"
                        value={retReworkVendorId ?? ''}
                        onChange={e => {
                          const p = processorParties.find((x: any) => x.id === e.target.value);
                          setRetReworkVendorId(e.target.value || null);
                          setRetReworkVendorName((p as any)?.name ?? '');
                        }}
                      >
                        <option value="">Select vendor…</option>
                        {processorParties.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                    </div>
                  )}
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input type="radio" name="rejected_action" value="scrap" checked={retRejectedAction === 'scrap'} onChange={() => setRetRejectedAction('scrap')} className="mt-0.5" />
                    <span className="text-sm">Scrap — write off</span>
                  </label>
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input type="radio" name="rejected_action" value="hold" checked={retRejectedAction === 'hold'} onChange={() => setRetRejectedAction('hold')} className="mt-0.5" />
                    <span className="text-sm">Hold for inspection</span>
                  </label>
                </div>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setReturnDialogOpen(false)}>Cancel</Button>
            <Button
              disabled={retSaving || retQtyReturning === 0}
              onClick={async () => {
                if (!returnLineItem) return;
                if (retQtyRejected > 0 && retRejectedAction === 'scrap' && !retRejectionReason) {
                  toast({ title: 'Rejection reason required for scrap', variant: 'destructive' });
                  return;
                }
                if (retAcceptedAction === 'split') {
                  const splitSum = retSplitNext + retSplitFg + retSplitHold;
                  if (splitSum !== retQtyAccepted) {
                    toast({ title: `Split quantities must sum to ${retQtyAccepted}`, variant: 'destructive' });
                    return;
                  }
                }
                setRetSaving(true);
                try {
                  // Prefer the id the line already carries; only fall back to a
                  // text lookup when there's no id, and there fail loud on an
                  // ambiguous/duplicate code (surfaced via the catch → toast)
                  // instead of .maybeSingle() silently returning null.
                  let itemId: string | null = returnLineItem.item_id ?? null;
                  if (!itemId && returnLineItem.item_code) {
                    const companyId = await getCompanyId();
                    const rec = await resolveLineItemLoud(companyId!, { itemCode: returnLineItem.item_code }, "id");
                    itemId = rec.id;
                  }

                  const result = await recordEnhancedReturn(returnLineItem.id, {
                    qty_returning: retQtyReturning,
                    qty_accepted: retQtyAccepted,
                    qty_rejected: retQtyRejected,
                    rejection_reason: retRejectionReason || null,
                    accepted_action: retAcceptedAction,
                    rejected_action: retQtyRejected > 0 ? retRejectedAction : null,
                    rejected_vendor_id: retRejectedAction === 'rework_different_vendor' ? retReworkVendorId : null,
                    rejected_vendor_name: retRejectedAction === 'rework_different_vendor' ? retReworkVendorName : null,
                    split_next_stage_qty: retSplitNext,
                    split_finished_qty: retSplitFg,
                    split_hold_qty: retSplitHold,
                    dc_id: id!,
                    dc_number: dc!.dc_number,
                    item_id: itemId,
                    drawing_number: returnLineItem.drawing_number ?? null,
                    current_stage_number: returnLineItem.stage_number ?? null,
                    current_rework_cycle: returnLineItem.rework_cycle ?? 1,
                    bom_stages: returnBomStages,
                  } as EnhancedReturnData);

                  queryClient.invalidateQueries({ queryKey: ['delivery-challan', id] });
                  queryClient.invalidateQueries({ queryKey: ['dc-stats'] });
                  setReturnDialogOpen(false);
                  toast({ title: 'Return recorded', description: `${retQtyAccepted} accepted, ${retQtyRejected} rejected. Stock updated.` });
                  if (result.warnings?.length) {
                    toast({ title: 'Return recorded with warnings', description: result.warnings.join('; '), variant: 'destructive' });
                  }

                  if (result.nextDCPrefill) {
                    navigate('/delivery-challans/new', { state: { prefill: result.nextDCPrefill } });
                  } else if (result.reworkDCPrefill) {
                    navigate('/delivery-challans/new', { state: { prefill: result.reworkDCPrefill } });
                  }
                } catch (err: any) {
                  toast({ title: 'Error', description: err.message, variant: 'destructive' });
                } finally {
                  setRetSaving(false);
                }
              }}
            >
              {retSaving ? 'Recording…' : 'Confirm Return'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Print Options Dialog */}
      <Dialog open={printDialogOpen} onOpenChange={setPrintDialogOpen}>
        <DialogContent className="max-w-xs">
          <DialogHeader>
            <DialogTitle>Print Options</DialogTitle>
            <DialogDescription>Select number of copies to print.</DialogDescription>
          </DialogHeader>
          <div className="flex gap-2 justify-center py-2">
            {[1, 2, 3].map(n => (
              <button
                key={n}
                onClick={() => setPrintCopiesSelected(n)}
                className={`w-14 h-14 rounded-lg border-2 font-semibold text-sm transition-colors ${printCopiesSelected === n ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 hover:border-slate-400'}`}
              >
                {n}<br /><span className="text-[10px] font-normal">{n === 1 ? 'copy' : 'copies'}</span>
              </button>
            ))}
          </div>
          <div className="text-xs text-center text-muted-foreground">
            {DC_COPY_LABELS.slice(0, printCopiesSelected).join(" + ")}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPrintDialogOpen(false)}>Cancel</Button>
            <Button onClick={() => { setPrintDialogOpen(false); setTimeout(() => printWithLightMode(), 100); }}>
              <Printer className="h-3.5 w-3.5 mr-1" /> Print
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Cancel Dialog */}
      <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          {(() => {
            const cancelIsIssued = !!(dc as any)?.issued_at;
            const stepBlockers = (cancelSteps ?? []).filter(
              (s: any) => s.status === "done" || s.status === "material_returned"
            );
            const hasBlockers = stepBlockers.length > 0;
            const isConfirmEnabled = !!cancelReason.trim() && !hasBlockers;

            return (
              <>
                <DialogHeader>
                  <DialogTitle>Cancel Delivery Challan</DialogTitle>
                  <DialogDescription>
                    This will cancel DC {dc.dc_number}. This action cannot be undone.
                  </DialogDescription>
                </DialogHeader>

                <div className="space-y-4">
                  {/* Reason */}
                  <div className="space-y-1.5">
                    <label className="text-sm font-medium">
                      Reason for cancellation <span className="text-destructive">*</span>
                    </label>
                    <Textarea
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      placeholder="Reason for cancellation..."
                      rows={3}
                    />
                  </div>

                  {/* Stock outcome — only when stock actually went out */}
                  {cancelIsIssued && (
                    <div className="space-y-2">
                      <label className="text-sm font-medium">
                        Stock outcome <span className="text-destructive">*</span>
                      </label>
                      <p className="text-xs text-muted-foreground -mt-1">
                        Stock was moved out when this DC was issued. The outstanding
                        quantity (issued − already returned) will be reversed.
                      </p>
                      {([
                        { value: "return_to_free", label: "Return to free stock", desc: "Posts a DC return and moves stock from in-process back to free stock" },
                        { value: "write_off",      label: "Write off",            desc: "Posts a write-off and removes from in-process — not returned to free stock" },
                      ] as { value: DcCancelStockAction; label: string; desc: string }[]).map((opt) => (
                        <label
                          key={opt.value}
                          className={`flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition-colors ${cancelStockAction === opt.value ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"}`}
                        >
                          <input
                            type="radio"
                            name="dcCancelStockAction"
                            value={opt.value}
                            checked={cancelStockAction === opt.value}
                            onChange={() => setCancelStockAction(opt.value)}
                            className="mt-0.5"
                          />
                          <div>
                            <p className="text-sm font-medium">{opt.label}</p>
                            <p className="text-xs text-muted-foreground">{opt.desc}</p>
                          </div>
                        </label>
                      ))}
                    </div>
                  )}

                  {/* Linked job-card steps */}
                  {(cancelSteps ?? []).length > 0 && (
                    <div className="space-y-2">
                      <label className="text-sm font-medium">Linked job cards</label>
                      <div className="rounded-lg border divide-y">
                        {(cancelSteps ?? []).map((s: any) => {
                          const isBlocker = s.status === "done" || s.status === "material_returned";
                          return (
                            <div key={s.id} className="flex items-center justify-between gap-2 px-3 py-2">
                              <div className="min-w-0">
                                <button
                                  className="font-mono text-xs text-blue-600 hover:text-blue-800 hover:underline"
                                  onClick={() => navigate(`/job-works/${s.job_card_id}`)}
                                >
                                  {s.job_cards?.jc_number ?? "Job card"}
                                </button>
                                <span className="text-xs text-muted-foreground ml-2">
                                  Stage {s.step_number}{s.name ? ` · ${s.name}` : ""}
                                </span>
                              </div>
                              <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded whitespace-nowrap ${isBlocker ? "bg-red-100 text-red-800" : "bg-slate-100 text-slate-600"}`}>
                                {s.status}
                              </span>
                            </div>
                          );
                        })}
                      </div>

                      {hasBlockers ? (
                        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2">
                          <AlertTriangle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                          <p className="text-xs text-red-700">
                            A linked job card already has returned material against this DC.
                            Resolve that return before cancelling — cancel is blocked.
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-2 pt-1">
                          {([
                            { value: "reset", label: "Reset these steps to pending (material recalled)", desc: "Marks the linked job-card stages back to pending" },
                            { value: "leave", label: "Leave job cards unchanged", desc: "Job-card stages keep their current status" },
                          ] as { value: DcCancelStepHandling; label: string; desc: string }[]).map((opt) => (
                            <label
                              key={opt.value}
                              className={`flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition-colors ${cancelStepHandling === opt.value ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"}`}
                            >
                              <input
                                type="radio"
                                name="dcCancelStepHandling"
                                value={opt.value}
                                checked={cancelStepHandling === opt.value}
                                onChange={() => setCancelStepHandling(opt.value)}
                                className="mt-0.5"
                              />
                              <div>
                                <p className="text-sm font-medium">{opt.label}</p>
                                <p className="text-xs text-muted-foreground">{opt.desc}</p>
                              </div>
                            </label>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <DialogFooter>
                  <Button variant="outline" onClick={() => setCancelOpen(false)} disabled={cancelMutation.isPending}>Go Back</Button>
                  <Button
                    variant="destructive"
                    onClick={() => cancelMutation.mutate()}
                    disabled={!isConfirmEnabled || cancelMutation.isPending}
                  >
                    {cancelMutation.isPending ? "Cancelling…" : "Cancel DC"}
                  </Button>
                </DialogFooter>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Reject DC Request Dialog */}
      <Dialog open={rejectOpen} onOpenChange={(open) => { if (!open) setRejectOpen(false); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-destructive">Reject DC Request</DialogTitle>
            <DialogDescription>Provide a reason so the inward team can correct and resubmit.</DialogDescription>
          </DialogHeader>
          <Textarea
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Reason for rejection…"
            rows={3}
            autoFocus
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectOpen(false)}>Cancel</Button>
            <Button
              variant="destructive"
              disabled={!rejectReason.trim() || rejectMutation.isPending}
              onClick={() => rejectMutation.mutate()}
            >
              {rejectMutation.isPending ? "Rejecting…" : "Reject DC"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Job Card Creation Dialog */}
      <JobCardCreationDialog
        open={jcDialogOpen}
        onOpenChange={setJcDialogOpen}
        dcId={id!}
        dcNumber={dc.dc_number}
        lineItems={(dc.line_items ?? []).map(li => ({
          ...li,
          item_id: (li as any).item_id ?? null,
        }))}
      />

      {sourceChangeLine && (
        <DcSourceDialog
          open={true}
          onOpenChange={(v) => { if (!v) setSourceChangeLine(null); }}
          dcLineId={sourceChangeLine.dcLineId}
          itemLabel={sourceChangeLine.itemLabel}
          lineQty={sourceChangeLine.lineQty}
          unit={sourceChangeLine.unit}
        />
      )}

      {/* ── DC Deletion Dialog ── */}
      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent className="max-w-md">
          {(() => {
            const isIssued = dc?.status === 'issued';
            const canDelete = !isIssued || role === 'admin' || role === 'finance' || role === 'purchase_team';

            if (isIssued && !canDelete) {
              return (
                <>
                  <DialogHeader>
                    <DialogTitle className="flex items-center gap-2 text-destructive">
                      <Lock className="h-4 w-4" /> Delete DC — Restricted
                    </DialogTitle>
                  </DialogHeader>
                  <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4">
                    <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                    <p className="text-sm text-amber-800">
                      This DC has been issued and stock has been moved to the vendor. Only administrators or purchase team can delete it.
                    </p>
                  </div>
                  <DialogFooter>
                    <Button variant="outline" onClick={() => setDeleteDialogOpen(false)}>Close</Button>
                  </DialogFooter>
                </>
              );
            }

            const needsStockAction = isIssued && canDelete;
            const isOther = deleteReason === 'other';
            const isConfirmEnabled =
              !!deleteReason &&
              (!isOther || !!deleteCustomReason.trim()) &&
              (!needsStockAction || !!deleteStockAction);

            return (
              <>
                <DialogHeader>
                  <DialogTitle className="text-destructive">
                    {needsStockAction
                      ? 'Delete DC — Stock Action Required'
                      : (isInwardTeam && dc?.status === 'rejected')
                      ? 'Remove Rejected Request'
                      : 'Delete DC'}
                  </DialogTitle>
                  {needsStockAction && (
                    <p className="text-sm text-muted-foreground mt-1">
                      Stock was moved when this DC was issued. How should we handle it?
                    </p>
                  )}
                  {!needsStockAction && isInwardTeam && dc?.status === 'rejected' && (
                    <p className="text-sm text-muted-foreground mt-1">
                      This will remove the rejected DC request. You can create a fresh DC request if still required.
                    </p>
                  )}
                </DialogHeader>

                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="text-sm font-medium">Reason for deletion <span className="text-destructive">*</span></label>
                    <Select value={deleteReason} onValueChange={setDeleteReason}>
                      <SelectTrigger className="h-9 text-sm"><SelectValue placeholder="Select a reason…" /></SelectTrigger>
                      <SelectContent>
                        {DELETION_REASONS_DC_DETAIL.map(r => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    {isOther && (
                      <Input placeholder="Please specify…" value={deleteCustomReason} onChange={e => setDeleteCustomReason(e.target.value)} className="h-9 text-sm mt-1.5" />
                    )}
                  </div>

                  {needsStockAction && (
                    <div className="space-y-2">
                      <label className="text-sm font-medium">Stock action <span className="text-destructive">*</span></label>
                      {([
                        { value: 'recalled',         label: 'DC recalled — goods never left the store', desc: 'Returns stock from vendor bucket back to store' },
                        { value: 'immediate_return', label: 'Vendor returned goods immediately',         desc: 'Returns stock from vendor bucket back to store' },
                        { value: 'write_off',        label: 'Stock written off — goods lost/damaged',    desc: 'Removes from vendor bucket, not returned to store' },
                      ] as { value: DcDeleteStockAction; label: string; desc: string }[]).map(opt => (
                        <label key={opt.value} className={`flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition-colors ${deleteStockAction === opt.value ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/50'}`}>
                          <input type="radio" name="dcDetailStockAction" value={opt.value} checked={deleteStockAction === opt.value} onChange={() => setDeleteStockAction(opt.value)} className="mt-0.5" />
                          <div>
                            <p className="text-sm font-medium">{opt.label}</p>
                            <p className="text-xs text-muted-foreground">{opt.desc}</p>
                          </div>
                        </label>
                      ))}
                    </div>
                  )}
                </div>

                <DialogFooter>
                  <Button variant="outline" onClick={() => setDeleteDialogOpen(false)} disabled={deleteDCMutation.isPending}>Go Back</Button>
                  <Button variant="destructive" onClick={handleConfirmDeleteDCDetail} disabled={!isConfirmEnabled || deleteDCMutation.isPending}>
                    {deleteDCMutation.isPending ? 'Deleting…' : 'Confirm Deletion'}
                  </Button>
                </DialogFooter>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>
    </div>
  );
}

const money = (n: number) => formatCurrency(n);

// Screen-only cells (print:hidden) showing what processors actually billed for a
// DC line. Never alters the DC's own rate/amount.
function BillingCells({ row, invoiceNos }: { row?: DcLineEstimateVsActualRow; invoiceNos?: string[] }) {
  const base = "px-3 py-2 text-sm text-slate-700 border-b border-slate-100 print:hidden";
  const num = `${base} text-right tabular-nums font-mono`;
  if (!row) {
    return <>{[0, 1, 2, 3, 4].map((i) => <td key={i} className={base} />)}</>;
  }
  const billed = row.billed_qty;
  const pending = billed <= 0;
  const fully = !pending && (row.line_fully_billed ?? billed >= row.dc_qty);
  const v = row.variance_amount;
  const vClass = v > 0 ? "text-red-600 font-medium" : v < 0 ? "text-emerald-600 font-medium" : "text-slate-500";
  return (
    <>
      <td className={`${num} min-w-[110px]`}>
        {pending ? (
          <span className="bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-medium px-2 py-0.5 rounded-full whitespace-nowrap font-sans">Invoice pending</span>
        ) : fully ? (
          formatNumber(billed)
        ) : (
          <div>
            <div>{formatNumber(billed)} of {formatNumber(row.dc_qty)}</div>
            <span className="bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-medium px-2 py-0.5 rounded-full whitespace-nowrap font-sans">Partly billed</span>
          </div>
        )}
      </td>
      <td className={num}>{pending || row.actual_rate_avg == null ? "—" : money(row.actual_rate_avg)}</td>
      <td className={num}>{pending ? "—" : money(row.actual_taxable)}</td>
      <td className={`${num} ${pending ? "" : vClass}`}>{pending ? "—" : `${v > 0 ? "+" : ""}${money(v)}`}</td>
      <td className={`${base} text-left min-w-[110px]`}>
        {invoiceNos && invoiceNos.length > 0 ? (
          <Link to="/processor-invoices" className="text-primary hover:underline font-mono text-xs" onClick={(e) => e.stopPropagation()}>
            {invoiceNos.join(", ")}
          </Link>
        ) : "—"}
      </td>
    </>
  );
}
