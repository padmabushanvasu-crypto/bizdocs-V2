import React, { useState, useEffect, useMemo, useRef } from "react";
import { useNavigate, useParams, useLocation } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2, ChevronDown, Info, ChevronLeft, AlertTriangle, Lock, CheckCircle2, Wrench } from "lucide-react";
import { ItemSuggest } from "@/components/ItemSuggest";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { useFeatureFlag } from "@/hooks/useFeatureFlag";
import { SafePanel } from "@/components/SafePanel";
import { DcItemsWherePanel } from "@/components/DcItemsWherePanel";
import { useCanEdit } from "@/hooks/useCanEdit";
import { logAudit } from "@/lib/audit-api";
import { format } from "date-fns";
import { cn } from "@/lib/utils";
import { fetchParties, type Party } from "@/lib/parties-api";
import { fetchCompanySettings } from "@/lib/settings-api";
import {
  fetchDeliveryChallan,
  createDeliveryChallan,
  updateDeliveryChallan,
  issueDeliveryChallan,
  fetchBomStagesForItemDC,
  isJobCardLineMissingStage,
  type DCLineItem,
} from "@/lib/delivery-challans-api";
import { fetchJobCardsForItem, type JobCardForLink } from "@/lib/job-works-api";
import { fetchItemTrackSourceByIds } from "@/lib/items-api";
import { JobCardLinePicker } from "@/components/JobCardLinePicker";
import { DcSourceLink } from "@/components/DcSourceLink";
import { getCompanyId } from "@/lib/auth-helpers";
import { fetchDcSendableStock } from "@/lib/stock-free-api";
import { UNITS } from "@/lib/constants";
import { JobCardCreationDialog } from "@/components/JobCardCreationDialog";
import { fetchProcessingRoute, fetchProcessingRouteAll, fetchJigsForDrawing, fetchStageVendors, fetchMouldItemsForDrawing, fetchItemIdByDrawingNumber, type ProcessingRoute, type JigMasterRecord, type MouldItem } from "@/lib/dc-intelligence-api";
import { formatCurrency, amountInWords } from "@/lib/gst-utils";
import { getGSTType, calculateLineTax, round2, resolveStateCode, type GSTType } from "@/lib/tax-utils";

const CURRENCIES_DC = [
  { code: "INR", symbol: "₹", name: "Indian Rupee" },
  { code: "USD", symbol: "$", name: "US Dollar" },
  { code: "EUR", symbol: "€", name: "Euro" },
  { code: "GBP", symbol: "£", name: "British Pound" },
  { code: "AED", symbol: "د.إ", name: "UAE Dirham" },
  { code: "CNY", symbol: "¥", name: "Chinese Yuan" },
  { code: "JPY", symbol: "¥", name: "Japanese Yen" },
  { code: "KRW", symbol: "₩", name: "South Korean Won" },
  { code: "SGD", symbol: "S$", name: "Singapore Dollar" },
  { code: "CHF", symbol: "CHF", name: "Swiss Franc" },
  { code: "CAD", symbol: "C$", name: "Canadian Dollar" },
  { code: "AUD", symbol: "A$", name: "Australian Dollar" },
];

const COUNTRY_CURRENCY_MAP_DC: Record<string, string> = {
  "United Arab Emirates": "AED",
  "China": "CNY",
  "United States": "USD",
  "United Kingdom": "GBP",
  "Germany": "EUR",
  "France": "EUR",
  "Italy": "EUR",
  "Japan": "JPY",
  "South Korea": "KRW",
  "Singapore": "SGD",
  "Switzerland": "CHF",
  "Canada": "CAD",
  "Australia": "AUD",
};

const RETURNABLE_SUBTYPES = [
  { value: "job_work_143", label: "Job Work (Section 143)" },
  { value: "job_work_out", label: "Job Work (Rule 45)" },
  { value: "sample", label: "Sample" },
  { value: "loan_borrow", label: "Loan / Borrow" },
  { value: "other_returnable", label: "Other Returnable" },
];

const NON_RETURNABLE_SUBTYPES = [
  { value: "supply", label: "Supply" },
  { value: "job_work_return", label: "Job Work Return" },
  { value: "other_non_returnable", label: "Other Non-Returnable" },
];

// Map (primaryChoice + subtype) → dcType saved to DB
function buildDcType(primary: "returnable" | "non_returnable", subType: string): string {
  if (primary === "returnable") {
    if (subType === "job_work_143") return "job_work_143";
    if (subType === "job_work_out") return "job_work_out";
    if (subType === "sample") return "sample";
    if (subType === "loan_borrow") return "loan_borrow";
    if (subType) return subType; // other_returnable or custom
    return "returnable";
  } else {
    if (subType === "supply") return "supply";
    if (subType === "job_work_return") return "job_work_return";
    if (subType) return subType;
    return "non_returnable";
  }
}

// Reverse: dcType from DB → (primaryChoice, subType)
function parseDcType(dcType: string): { primary: "returnable" | "non_returnable"; subType: string } {
  const returnableValues = ["returnable", "job_work_143", "job_work_out", "sample", "loan_borrow", "other_returnable"];
  const nonReturnableValues = ["non_returnable", "supply", "job_work_return", "other_non_returnable"];
  if (returnableValues.includes(dcType)) {
    return { primary: "returnable", subType: dcType === "returnable" ? "" : dcType };
  }
  if (nonReturnableValues.includes(dcType)) {
    return { primary: "non_returnable", subType: dcType === "non_returnable" ? "" : dcType };
  }
  // default
  return { primary: "returnable", subType: "" };
}

const CHALLAN_CATEGORIES = [
  { value: "supply_on_approval", label: "Supply on Approval" },
  { value: "job_work_return", label: "Job Work Return" },
  { value: "sales_return", label: "Sales Return" },
  { value: "others", label: "Others" },
];

function emptyLineItem(serial: number): DCLineItem {
  return {
    serial_number: serial,
    item_code: "",
    description: "",
    drawing_number: "",
    unit: "NOS",
    quantity: 0,
    quantity_2: null,
    unit_2: null,
    rate_basis: 'primary',
    rate: 0,
    amount: 0,
    remarks: "",
    nature_of_process: "",
    qty_kgs: undefined,
    qty_sft: undefined,
    job_work_id: null,
    job_work_number: null,
    job_work_step_id: null,
    stage_number: null,
    stage_name: null,
    is_rework: false,
    rework_cycle: 1,
    parent_dc_line_id: null,
  };
}

export default function DeliveryChallanForm() {
  const { id } = useParams();
  const isEdit = !!id;
  const newUx = useFeatureFlag("newux");
  const DRAFT_KEY = 'bizdocs_draft_dc';
  const navigate = useNavigate();
  const location = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { role, profile } = useAuth();
  const isInwardTeam = role === 'inward_team';
  const isPurchaseTeam = role === 'purchase_team';
  const isFinanceOrAdmin = role === 'admin' || role === 'finance';
  const canEditDC = useCanEdit('delivery-challans');
  const [accessBlocked, setAccessBlocked] = useState(false);

  // Form state
  const [primaryChoice, setPrimaryChoice] = useState<"returnable" | "non_returnable">("returnable");
  const [dcSubType, setDcSubType] = useState<string>("");
  const dcType = buildDcType(primaryChoice, dcSubType);
  const [dcNumber, setDcNumber] = useState("");
  const [dcDate, setDcDate] = useState<Date>(new Date());
  const [partyId, setPartyId] = useState<string | null>(null);
  const [selectedParty, setSelectedParty] = useState<Party | null>(null);
  const [partyOpen, setPartyOpen] = useState(false);
  const [dcDateOpen, setDcDateOpen] = useState(false);
  const [returnDateOpen, setReturnDateOpen] = useState(false);
  const [referenceNumber, setReferenceNumber] = useState("");
  const [specialInstructions, setSpecialInstructions] = useState("");
  const [internalRemarks, setInternalRemarks] = useState("");
  const [returnDueDate, setReturnDueDate] = useState<Date | undefined>();
  const [natureOfJobWork, setNatureOfJobWork] = useState("");
  const [lineItems, setLineItems] = useState<DCLineItem[]>([emptyLineItem(1)]);
  const firstQtyRef = useRef<HTMLInputElement | null>(null);
  const [successDialogOpen, setSuccessDialogOpen] = useState(false);
  const [savedDCId, setSavedDCId] = useState<string | null>(null);
  const [jcDialogOpen, setJcDialogOpen] = useState(false);
  const [vehicleNumber, setVehicleNumber] = useState("");
  const [driverName, setDriverName] = useState("");
  const [driverContact, setDriverContact] = useState("");
  const [loNumber, setLoNumber] = useState("");
  const [prefillBanner, setPrefillBanner] = useState<string>("");
  const [approxValue, setApproxValue] = useState<number | undefined>();
  const [gstRate, setGstRate] = useState(18);
  const [preparedBy, setPreparedBy] = useState("");
  const [checkedBy, setCheckedBy] = useState("");
  // Foreign currency state
  const [currency, setCurrency] = useState("INR");
  const [currencySymbol, setCurrencySymbol] = useState("₹");
  const [exchangeRate, setExchangeRate] = useState(1);
  const [isForeignParty, setIsForeignParty] = useState(false);
  const [fetchingRate, setFetchingRate] = useState(false);
  const [rateFetchStatus, setRateFetchStatus] = useState<"idle" | "live" | "manual">("idle");
  // BOM stages state
  const [lineBomStages, setLineBomStages] = useState<Map<number, any[]>>(new Map());
  const [lineCompletedStages, setLineCompletedStages] = useState<Map<number, Set<number>>>(new Map());
  const [lineStageSelection, setLineStageSelection] = useState<Map<number, number | 'manual'>>(new Map());
  const [itemIdByIndex, setItemIdByIndex] = useState<Map<number, string>>(new Map());
  // Phase 15: processing routes and jigs per line
  const [lineRoutes, setLineRoutes] = useState<Map<number, ProcessingRoute[]>>(new Map());
  const [lineJigs, setLineJigs] = useState<Map<number, JigMasterRecord[]>>(new Map());
  const [lineSelectedStageId, setLineSelectedStageId] = useState<Map<number, string>>(new Map());
  const [lineJigsChecked, setLineJigsChecked] = useState<Map<number, string[]>>(new Map());
  const [lineAutoFilledRate, setLineAutoFilledRate] = useState<Map<number, boolean>>(new Map());
  const [lineMouldItems, setLineMouldItems] = useState<Map<number, MouldItem[]>>(new Map());
  const [lineMouldAcknowledged, setLineMouldAcknowledged] = useState<Map<number, boolean>>(new Map());
  // Change 4: full all-stage route (internal + external) for read-only display
  const [lineAllRoutes, setLineAllRoutes] = useState<Map<number, ProcessingRoute[]>>(new Map());
  const [lineRouteExpanded, setLineRouteExpanded] = useState<Map<number, boolean>>(new Map());
  // Stock warning: track current_stock per line index
  const [lineItemStock, setLineItemStock] = useState<Map<number, number>>(new Map());
  // Per-line non-cancelled JCs for the picker (steps embedded for soft warning + step_id resolution)
  const [lineJobCards, setLineJobCards] = useState<Map<number, JobCardForLink[]>>(new Map());
  // New stage-ledger model (DC_STAGE_FLOW_REDESIGN.md) — separate from the
  // legacy job_work_id / lineRoutes picker above. stepNumber is null whenever
  // the line isn't ready to issue (see JobCardLinePicker for exactly when).
  const [lineNewJobCardId, setLineNewJobCardId] = useState<Map<number, string>>(new Map());
  const [lineNewStepNumber, setLineNewStepNumber] = useState<Map<number, number>>(new Map());
  // Backward path (DC_STAGE_FLOW_REDESIGN.md §10.2) — the persisted qty for an
  // already-issued job-card line, so editing can detect a real change and
  // require a reason for it. Only ever populated on edit-load.
  const [lineOriginalJobCardQty, setLineOriginalJobCardQty] = useState<Map<number, number>>(new Map());
  const [lineQtyChangeReason, setLineQtyChangeReason] = useState<Map<number, string>>(new Map());
  // items.track_source, keyed by item_id — drives whether a plain line shows
  // the "Source: ..." link (DcSourceLink). Populated on edit-load (batch
  // query) and merged in as each item is picked via ItemSuggest, which
  // already returns the full Item row.
  const [itemTrackSourceById, setItemTrackSourceById] = useState<Map<string, boolean>>(new Map());

  const selectStage = (lineIndex: number, stage: ProcessingRoute) => {
    setLineSelectedStageId(prev => { const m = new Map(prev); m.set(lineIndex, stage.id); return m; });
    setLineStageSelection(prev => { const m = new Map(prev); m.set(lineIndex, stage.stage_number); return m; });
    // Carry stage info onto the line. No auto-linking: the user must explicitly
    // pick a job card via the picker (pickJobCard) — nothing here writes
    // job_work_id/job_work_number. Note: job_work_step_id is intentionally NOT
    // written here — the column is null across all 314 existing dc_line_items
    // rows in production and nothing downstream reads it from new DCs. GRN
    // matching uses outward_dc_id.
    const jcs = lineJobCards.get(lineIndex) ?? [];
    setLineItems(items => {
      const updated = [...items];
      (updated[lineIndex] as any).selectedStageId = stage.id;
      (updated[lineIndex] as any).selectedStage = stage;
      updated[lineIndex] = {
        ...updated[lineIndex],
        stage_number: stage.stage_number,
        stage_name: stage.process_name,
      };
      const currentJcId = updated[lineIndex].job_work_id;
      const linkedJc = currentJcId ? jcs.find(j => j.id === currentJcId) : null;
      if (linkedJc) {
        updated[lineIndex] = {
          ...updated[lineIndex],
          job_work_id: linkedJc.id,
          job_work_number: linkedJc.jc_number,
        };
      }
      return updated;
    });
    // Auto-fill rate from preferred vendor's unit_cost
    fetchStageVendors(stage.id).then(vendors => {
      if (vendors.length === 0) return;
      const preferred = vendors.find(v => v.is_preferred) ?? vendors[0];
      if (preferred.unit_cost) {
        setLineItems(items => {
          const updated = [...items];
          const qty = Number(updated[lineIndex].rate_basis === 'alternate' ? updated[lineIndex].quantity_2 : updated[lineIndex].quantity) || 0;
          updated[lineIndex] = {
            ...updated[lineIndex],
            rate: preferred.unit_cost,
            amount: Math.round(qty * preferred.unit_cost * 100) / 100,
          };
          return updated;
        });
        setLineAutoFilledRate(prev => { const m = new Map(prev); m.set(lineIndex, true); return m; });
      }
    }).catch(() => {/* ignore */});
  };

  /** Persist a JC choice onto the line. Pass null to clear. job_work_step_id
   *  is intentionally not written — see comment in selectStage. */
  const pickJobCard = (lineIndex: number, jc: JobCardForLink | null) => {
    setLineItems(items => {
      const updated = [...items];
      if (!jc) {
        updated[lineIndex] = {
          ...updated[lineIndex],
          job_work_id: null,
          job_work_number: null,
        };
        return updated;
      }
      updated[lineIndex] = {
        ...updated[lineIndex],
        job_work_id: jc.id,
        job_work_number: jc.jc_number,
      };
      return updated;
    });
  };

  const toggleJigCheck = (lineIndex: number, jigId: string, checked: boolean) => {
    setLineJigsChecked(prev => {
      const m = new Map(prev);
      const current = m.get(lineIndex) ?? [];
      if (checked) {
        m.set(lineIndex, [...current.filter(id => id !== jigId), jigId]);
      } else {
        m.set(lineIndex, current.filter(id => id !== jigId));
      }
      return m;
    });
  };
  // Fetch data
  const { data: partiesData } = useQuery({
    queryKey: ["parties-all"],
    queryFn: () => fetchParties({ status: "active", pageSize: 500 }),
  });
  const parties = partiesData?.data ?? [];

  const { data: company } = useQuery({
    queryKey: ["company-settings"],
    queryFn: fetchCompanySettings,
    staleTime: 5 * 60 * 1000,
  });

  // DC number is now assigned by the DB trigger
  // trg_delivery_challans_assign_number on insert (see migration
  // 20260513000020). The form passes an empty string and reads the
  // assigned value back from the insert result.

  const { data: existingDC } = useQuery({
    queryKey: ["delivery-challan", id],
    queryFn: () => fetchDeliveryChallan(id!),
    enabled: isEdit,
  });
  // rpc_set_dc_line_sources refuses once issued — gates the Source link the
  // same way, so the link only ever shows while it would actually work.
  const dcIsIssued = existingDC?.status === "issued" || !!existingDC?.issued_at;

  // Block roles where canEdit = false (e.g. storekeeper).
  // Wait until profile loads so we don't redirect on the 'admin' default.
  useEffect(() => {
    if (!profile) return;
    if (!canEditDC) {
      setAccessBlocked(true);
      const timer = setTimeout(() => navigate('/delivery-challans', { replace: true }), 2000);
      return () => clearTimeout(timer);
    }
  }, [profile, canEditDC]); // eslint-disable-line react-hooks/exhaustive-deps


  useEffect(() => {
    if (existingDC) {
      setDcNumber(existingDC.dc_number);
      const parsed = parseDcType(existingDC.dc_type);
      setPrimaryChoice(parsed.primary);
      setDcSubType(parsed.subType);
      setDcDate(new Date(existingDC.dc_date));
      setPartyId(existingDC.party_id);
      setReferenceNumber(existingDC.reference_number || "");
      setSpecialInstructions(existingDC.special_instructions || "");
      setInternalRemarks(existingDC.internal_remarks || "");
      setNatureOfJobWork(existingDC.nature_of_job_work || "");
      setVehicleNumber(existingDC.vehicle_number || "");
      setDriverName((existingDC as any).driver_name || "");
      setDriverContact((existingDC as any).driver_contact || "");
      setLoNumber(existingDC.lo_number || "");
      setApproxValue(existingDC.approx_value ?? undefined);
      setGstRate(existingDC.gst_rate || 18);
      setPreparedBy(existingDC.prepared_by || "");
      setCheckedBy(existingDC.checked_by || "");
      // Restore currency
      const dcCurrency = (existingDC as any).currency || "INR";
      const dcCurrencySymbol = (existingDC as any).currency_symbol || "₹";
      const dcExchangeRate = (existingDC as any).exchange_rate || 1;
      setCurrency(dcCurrency);
      setCurrencySymbol(dcCurrencySymbol);
      setExchangeRate(dcExchangeRate);
      setIsForeignParty(dcCurrency !== "INR");
      if (dcCurrency !== "INR") setRateFetchStatus("manual");
      if (existingDC.return_due_date) setReturnDueDate(new Date(existingDC.return_due_date));
      if (existingDC.line_items?.length) {
        setLineItems(existingDC.line_items);
        const lineItemIds = [...new Set(existingDC.line_items.map((li: any) => li.item_id).filter(Boolean))] as string[];
        fetchItemTrackSourceByIds(lineItemIds)
          .then((m) => setItemTrackSourceById((prev) => new Map([...prev, ...m])))
          .catch(() => {/* non-fatal — Source link just won't show */});
        const newJcIds = new Map<number, string>();
        const newStepNums = new Map<number, number>();
        const origQtys = new Map<number, number>();
        existingDC.line_items.forEach((li: any, idx: number) => {
          const itemId = li.item_id;
          if (itemId) {
            fetchJobCardsForItem(itemId).then(jcs => {
              setLineJobCards(prev => { const m = new Map(prev); m.set(idx, jcs); return m; });
            }).catch(() => {/* non-fatal */});
          }
          // New stage-ledger model — restore the job-card link so
          // JobCardLinePicker reflects reality on reopen, and so
          // handleSave/updateDeliveryChallan can detect a real qty change
          // against the persisted value.
          if (li.job_card_id) {
            newJcIds.set(idx, li.job_card_id);
            if (li.step_number != null) newStepNums.set(idx, li.step_number);
            origQtys.set(idx, li.qty_nos ?? li.quantity ?? 0);
          }
        });
        setLineNewJobCardId(newJcIds);
        setLineNewStepNumber(newStepNums);
        setLineOriginalJobCardQty(origQtys);
      }
      if (existingDC.party_id) {
        const p = parties.find((p) => p.id === existingDC.party_id);
        if (p) setSelectedParty(p);
      }
    }
  }, [existingDC, parties]);

  // Prefill from Raise DC navigation state
  useEffect(() => {
    const prefill = (location.state as any)?.prefill;
    if (!prefill || isEdit || parties.length === 0) return;

    if (prefill.dc_type) {
      const parsed = parseDcType(prefill.dc_type);
      setPrimaryChoice(parsed.primary);
      setDcSubType(parsed.subType);
    }
    if (prefill.party_id) {
      setPartyId(prefill.party_id);
      const p = parties.find((p) => p.id === prefill.party_id);
      if (p) setSelectedParty(p);
    }
    if (prefill.return_before_date) setReturnDueDate(new Date(prefill.return_before_date));
    if (prefill.line_items?.length) {
      const items: DCLineItem[] = (prefill.line_items as any[]).map((li, idx) => ({
        serial_number: idx + 1,
        item_code: li.item_code || "",
        description: li.description || "",
        drawing_number: li.drawing_number || "",
        unit: li.unit || "NOS",
        quantity: li.quantity || 0,
        rate: li.rate || 0,
        rate_basis: 'primary',
        amount: Math.round(((li.rate_basis === 'alternate' ? li.quantity_2 : li.quantity) || 0) * (li.rate || 0) * 100) / 100,
        nature_of_process: li.nature_of_process || "",
        qty_kgs: undefined,
        qty_sft: undefined,
        job_work_id: li.job_work_id || null,
        job_work_number: li.job_work_number || null,
        job_work_step_id: li.job_work_step_id || null,
        stage_number: li.stage_number ?? null,
        stage_name: li.stage_name ?? null,
        is_rework: li.is_rework ?? false,
        rework_cycle: li.rework_cycle ?? 1,
        parent_dc_line_id: li.parent_dc_line_id ?? null,
      }));
      setLineItems(items);
    }
  }, [location.state, parties, isEdit]);

  // Pre-fill from Stock Register (single item via prefillItem state)
  useEffect(() => {
    if (isEdit) return;
    const prefillItem = (location.state as any)?.prefillItem;
    if (!prefillItem) return;
    setLineItems([{
      ...emptyLineItem(1),
      item_id: prefillItem.item_id || null,
      item_code: prefillItem.item_code || "",
      description: prefillItem.description || "",
      unit: prefillItem.unit || "NOS",
      hsn_sac_code: prefillItem.hsn_sac_code || "",
    }]);
    setPrefillBanner(`Pre-filled with ${prefillItem.item_code || prefillItem.description} — enter quantity and select vendor.`);
    setTimeout(() => { firstQtyRef.current?.focus(); firstQtyRef.current?.select(); }, 150);
  }, [isEdit, location.state]);

  // Restore draft from sessionStorage (once on mount, create mode only)
  useEffect(() => {
    if (isEdit) return;
    if ((location.state as any)?.prefill || (location.state as any)?.prefillItem) return;
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return;
    try {
      const draft = JSON.parse(raw);
      if (draft.primaryChoice) setPrimaryChoice(draft.primaryChoice as "returnable" | "non_returnable");
      if (draft.dcSubType !== undefined) setDcSubType(draft.dcSubType);
      if (draft.dcDate) setDcDate(new Date(draft.dcDate));
      if (draft.partyId) setPartyId(draft.partyId);
      if (draft.selectedParty) setSelectedParty(draft.selectedParty as Party);
      if (draft.referenceNumber !== undefined) setReferenceNumber(draft.referenceNumber);
      if (draft.specialInstructions !== undefined) setSpecialInstructions(draft.specialInstructions);
      if (draft.internalRemarks !== undefined) setInternalRemarks(draft.internalRemarks);
      if (draft.returnDueDate) setReturnDueDate(new Date(draft.returnDueDate));
      if (draft.natureOfJobWork !== undefined) setNatureOfJobWork(draft.natureOfJobWork);
      if (draft.lineItems?.length) setLineItems(draft.lineItems as DCLineItem[]);
      if (draft.vehicleNumber !== undefined) setVehicleNumber(draft.vehicleNumber);
      if (draft.driverName !== undefined) setDriverName(draft.driverName);
      if (draft.driverContact !== undefined) setDriverContact(draft.driverContact);
      if (draft.loNumber !== undefined) setLoNumber(draft.loNumber);
      if (draft.approxValue !== undefined) setApproxValue(draft.approxValue);
      if (draft.gstRate !== undefined) setGstRate(draft.gstRate);
      if (draft.preparedBy !== undefined) setPreparedBy(draft.preparedBy);
      if (draft.checkedBy !== undefined) setCheckedBy(draft.checkedBy);
      if (draft.currency !== undefined) { setCurrency(draft.currency); setIsForeignParty(draft.currency !== "INR"); }
      if (draft.currencySymbol !== undefined) setCurrencySymbol(draft.currencySymbol);
      if (draft.exchangeRate !== undefined) { setExchangeRate(draft.exchangeRate); if (draft.currency !== "INR") setRateFetchStatus("manual"); }
      if (draft.lineBomStages) setLineBomStages(new Map(draft.lineBomStages));
      if (draft.lineCompletedStages) setLineCompletedStages(new Map((draft.lineCompletedStages as [number, number[]][]).map(([k, v]) => [k, new Set(v)])));
      if (draft.lineStageSelection) setLineStageSelection(new Map(draft.lineStageSelection));
      if (draft.itemIdByIndex) setItemIdByIndex(new Map(draft.itemIdByIndex));
      if (draft.lineItemStock) setLineItemStock(new Map(draft.lineItemStock));
    } catch {
      sessionStorage.removeItem(DRAFT_KEY);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Save draft to sessionStorage (debounced 500ms, create mode only)
  useEffect(() => {
    if (isEdit) return;
    const timer = setTimeout(() => {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify({
        primaryChoice,
        dcSubType,
        dcDate: dcDate.toISOString(),
        partyId,
        selectedParty,
        referenceNumber,
        specialInstructions,
        internalRemarks,
        returnDueDate: returnDueDate?.toISOString() ?? null,
        natureOfJobWork,
        lineItems,
        vehicleNumber,
        driverName,
        driverContact,
        loNumber,
        approxValue,
        gstRate,
        preparedBy,
        checkedBy,
        currency,
        currencySymbol,
        exchangeRate,
        lineBomStages: Array.from(lineBomStages.entries()),
        lineCompletedStages: Array.from(lineCompletedStages.entries()).map(([k, v]) => [k, Array.from(v)]),
        lineStageSelection: Array.from(lineStageSelection.entries()),
        itemIdByIndex: Array.from(itemIdByIndex.entries()),
        lineItemStock: Array.from(lineItemStock.entries()),
      }));
    }, 500);
    return () => clearTimeout(timer);
  }, [isEdit, primaryChoice, dcSubType, dcDate, partyId, selectedParty, referenceNumber, specialInstructions, internalRemarks, returnDueDate, natureOfJobWork, lineItems, vehicleNumber, driverName, driverContact, loNumber, approxValue, gstRate, preparedBy, checkedBy, currency, currencySymbol, exchangeRate, lineBomStages, lineCompletedStages, lineStageSelection, itemIdByIndex, lineItemStock]); // eslint-disable-line react-hooks/exhaustive-deps

  const fetchExchangeRateDC = async (targetCurrency: string) => {
    if (targetCurrency === "INR") {
      setExchangeRate(1);
      setRateFetchStatus("idle");
      return;
    }
    setFetchingRate(true);
    setRateFetchStatus("idle");
    try {
      const res = await fetch("https://open.er-api.com/v6/latest/INR");
      const data = await res.json();
      if (data?.rates?.[targetCurrency]) {
        const rate = Math.round((1 / data.rates[targetCurrency]) * 10000) / 10000;
        setExchangeRate(rate);
        setRateFetchStatus("live");
      }
    } catch {
      setRateFetchStatus("manual");
    } finally {
      setFetchingRate(false);
    }
  };

  const handlePartySelect = (party: Party) => {
    setPartyId(party.id);
    setSelectedParty(party);
    setPartyOpen(false);
    // Detect foreign party
    const partyCountry = (party as any).country;
    const isForeign = partyCountry && partyCountry !== "India";
    setIsForeignParty(!!isForeign);
    if (isForeign) {
      const detectedCurrency = COUNTRY_CURRENCY_MAP_DC[partyCountry] || "USD";
      const currencyInfo = CURRENCIES_DC.find(c => c.code === detectedCurrency) || CURRENCIES_DC[1];
      setCurrency(currencyInfo.code);
      setCurrencySymbol(currencyInfo.symbol);
      fetchExchangeRateDC(currencyInfo.code);
    } else {
      setCurrency("INR");
      setCurrencySymbol("₹");
      setExchangeRate(1);
      setIsForeignParty(false);
      setRateFetchStatus("idle");
    }
  };

  // Line item handlers
  const updateLineItem = (index: number, field: keyof DCLineItem, value: any) => {
    setLineItems((items) => {
      const updated = [...items];
      (updated[index] as any)[field] = value;
      // Auto-calculate amount (basis-aware: alternate uses quantity_2). Recompute
      // also on quantity_2 / rate_basis so toggling the pill or editing the alt
      // qty updates the amount live.
      if (field === "quantity" || field === "rate" || field === "quantity_2" || field === "rate_basis") {
        const basisAlt = (field === "rate_basis" ? value : updated[index].rate_basis) === "alternate";
        const primaryQty = field === "quantity" ? Number(value) : Number(updated[index].quantity);
        const altQty = field === "quantity_2" ? Number(value) : Number(updated[index].quantity_2);
        const qty = (basisAlt ? altQty : primaryQty) || 0;
        const rate = field === "rate" ? Number(value) : Number(updated[index].rate);
        updated[index].amount = Math.round(qty * rate * 100) / 100;
      }
      return updated;
    });
  };

  const addLineItem = () => setLineItems((items) => [...items, emptyLineItem(items.length + 1)]);
  const removeLineItem = (index: number) => {
    setLineItems((items) => items.filter((_, i) => i !== index).map((item, i) => ({ ...item, serial_number: i + 1 })));
  };

  // Totals & GST
  const subTotal = useMemo(() => lineItems.reduce((s, i) => round2(s + (i.amount || 0)), 0), [lineItems]);
  const totalItems = lineItems.filter((i) => i.description.trim()).length;
  const totalQty = lineItems.reduce((s, i) => s + (i.quantity || 0), 0);
  const isReturnable = primaryChoice === "returnable";
  const isRule45 = dcSubType === "job_work_out";
  const isJobWork143 = dcSubType === "job_work_143";

  // GST type — derive from company state vs party state. Never assume intra-state.
  const gstType = useMemo<GSTType>(
    () => getGSTType(resolveStateCode(company?.state_code, company?.gstin), selectedParty?.state_code),
    [company?.state_code, company?.gstin, selectedParty?.state_code],
  );

  const taxResult = useMemo(
    () => calculateLineTax(subTotal, gstRate, gstType),
    [subTotal, gstRate, gstType],
  );
  const grandTotal = round2(subTotal + taxResult.total);

  // Save
  const saveMutation = useMutation({
    mutationFn: async (status: string) => {
      const dcData = {
        dc_number: dcNumber,
        dc_date: format(dcDate, "yyyy-MM-dd"),
        dc_type: dcType,
        party_id: partyId,
        party_name: selectedParty?.name || null,
        party_address: selectedParty
          ? [selectedParty.address_line1, selectedParty.address_line2, selectedParty.city, selectedParty.state].filter(Boolean).join(", ")
          : null,
        party_gstin: selectedParty?.gstin || null,
        party_state_code: selectedParty?.state_code || null,
        party_phone: selectedParty?.phone1 || null,
        party_contact_person: selectedParty?.contact_person || null,
        party_email: selectedParty?.email1 || null,
        reference_number: referenceNumber || null,
        approximate_value: grandTotal,
        special_instructions: specialInstructions || null,
        internal_remarks: internalRemarks || null,
        return_due_date: returnDueDate ? format(returnDueDate, "yyyy-MM-dd") : null,
        nature_of_job_work: natureOfJobWork || null,
        total_items: totalItems,
        total_qty: totalQty,
        status,
        issued_at: status === "issued" ? new Date().toISOString() : null,
        cancelled_at: null,
        cancellation_reason: null,
        approval_requested_at: status === "pending_approval" ? new Date().toISOString() : null,
        approval_requested_by: status === "pending_approval"
          ? ((profile as any)?.display_name || (profile as any)?.full_name || (profile as any)?.email || null)
          : null,
        approved_at: status === "approved" ? new Date().toISOString() : null,
        approved_by: status === "approved"
          ? ((profile as any)?.display_name || (profile as any)?.full_name || (profile as any)?.email || null)
          : null,
        rejection_reason: null,
        rejection_noted: false,
        vehicle_number: vehicleNumber || null,
        driver_name: driverName || null,
        driver_contact: driverContact || null,
        lo_number: null,
        approx_value: approxValue ?? null,
        sub_total: subTotal,
        cgst_amount: isForeignParty ? 0 : taxResult.cgst,
        sgst_amount: isForeignParty ? 0 : taxResult.sgst,
        igst_amount: isForeignParty ? 0 : taxResult.igst,
        total_gst: isForeignParty ? 0 : taxResult.total,
        grand_total: isForeignParty ? subTotal : grandTotal,
        gst_rate: isForeignParty ? 0 : gstRate,
        currency,
        currency_symbol: currencySymbol,
        exchange_rate: exchangeRate,
        challan_category: "supply_on_approval",
        prepared_by: preparedBy || null,
        checked_by: checkedBy || null,
      };

      const items = lineItems
        .filter((i) => i.description.trim())
        .map((i, idx) => {
          const routeForLine = lineRoutes.get(idx) ?? [];
          const selectedStageId = lineSelectedStageId.get(idx) ?? null;
          const selectedStage = routeForLine.find(s => s.id === selectedStageId) ?? null;
          const jigsForLine = lineJigs.get(idx) ?? [];
          const jigsChecked = lineJigsChecked.get(idx) ?? [];
          return {
            ...i,
            serial_number: idx + 1,
            item_id: i.item_id ?? itemIdByIndex.get(idx) ?? null,
            qty_nos: i.quantity,
            stage_number: selectedStage?.stage_number ?? (i as any).stage_number ?? null,
            stage_name: selectedStage?.process_name ?? (i as any).stage_name ?? null,
            is_rework: (i as any).is_rework ?? false,
            rework_cycle: (i as any).rework_cycle ?? 1,
            parent_dc_line_id: (i as any).parent_dc_line_id ?? null,
            rework_source_grn_line_id: i.rework_source_grn_line_id ?? null,
            total_stages: selectedStage ? routeForLine.length : null,
            route_id: selectedStageId ?? null,
            // Jig Master checklist (when the drawing has registered jigs) wins;
            // otherwise fall back to whatever the operator typed manually in
            // the free-text "Jigs sent" field — most drawings have no Jig
            // Master record at all, so that manual field is the only way most
            // job-work DCs ever get jigs_sent populated.
            jigs_sent: (() => {
              const selected = jigsForLine.filter(j => jigsChecked.includes(j.id));
              if (selected.length > 0) return selected.map(j => j.jig_number || j.id).join(', ');
              const manual = typeof i.jigs_sent === "string" ? i.jigs_sent.trim() : "";
              return manual || null;
            })(),
            // Dual-UOM: persist the shown alt unit when an alt qty is entered
            // (the Select displays `unit_2 || "NOS"` but only commits on manual
            // change, so the default was silently dropped). No alt qty -> null,
            // to avoid orphan units. Mirrors the PO fix (Slice 1, dcc68a0).
            unit_2: (i.quantity_2 != null && Number(i.quantity_2) > 0) ? (i.unit_2 || "NOS") : null,
            job_card_id: lineNewJobCardId.get(idx) ?? null,
            step_number: lineNewStepNumber.get(idx) ?? null,
            job_card_qty_change_reason: lineQtyChangeReason.get(idx)?.trim() || null,
          };
        });

      if (isEdit) {
        const prevStatus = (existingDC as any)?.status;
        const { warnings: sourceWarnings } = await updateDeliveryChallan(id!, { dc: dcData as any, lineItems: items });
        // Only issue when transitioning INTO issued. If the DC was already issued
        // before this edit, updateDeliveryChallan has already posted the
        // manual_adjustment delta for the qty change — re-issuing would double-count
        // the full dc_issue (and the live block_duplicate_dc_issue trigger rejects it).
        if (prevStatus !== "issued" && status === "issued") await issueDeliveryChallan(id!);
        const userName = (profile as any)?.display_name || (profile as any)?.full_name || (profile as any)?.email || null;
        await logAudit("delivery_challan", id!, "dc_edited", {
          previous_status: prevStatus,
          new_status: status,
          details: `DC edited by ${userName}. Previous status: ${prevStatus}. New status: ${status}.`,
          performed_by: userName,
        });
        return { id: id!, dcNumber, sourceWarnings };
      } else {
        const result = await createDeliveryChallan({ dc: dcData as any, lineItems: items });
        if (status === "issued") await issueDeliveryChallan(result.id);
        // dc_number was assigned by trg_delivery_challans_assign_number; read it back.
        // A brand-new DC has no prior lines, so there's never a source choice to lose.
        return { id: result.id, dcNumber: (result as any).dc_number ?? "", sourceWarnings: [] as string[] };
      }
    },
    onSuccess: (data, status) => {
      for (const w of data.sourceWarnings ?? []) {
        toast({ title: "Source reset to automatic", description: w, variant: "destructive" });
      }
      const assignedNumber = data.dcNumber || dcNumber;
      if (assignedNumber && assignedNumber !== dcNumber) {
        setDcNumber(assignedNumber);
      }
      const dcId = data.id;
      sessionStorage.removeItem(DRAFT_KEY);
      queryClient.invalidateQueries({ queryKey: ["delivery-challans"] });
      queryClient.invalidateQueries({ queryKey: ["dc-stats"] });
      queryClient.invalidateQueries({ queryKey: ["dc-pending-approval-count"] });
      if (status === "pending_approval") {
        const prevStatus = (existingDC as any)?.status;
        const wasResubmitted = isEdit && prevStatus && ['approved', 'issued', 'partially_returned'].includes(prevStatus);
        toast({
          title: wasResubmitted ? "DC updated and sent for re-approval" : isEdit ? "DC re-submitted for approval" : "DC request submitted",
          description: wasResubmitted ? "Issue will be available once approved." : "Awaiting approval.",
        });
        navigate(isEdit ? `/delivery-challans/${dcId}` : "/delivery-challans");
      } else if (status === "approved") {
        toast({ title: "DC updated", description: "DC updated. Can now be re-issued." });
        navigate(`/delivery-challans/${dcId}`);
      } else if (status === "issued") {
        setSavedDCId(dcId as string);
        const isJW = dcType === "job_work_out" || dcType === "job_work_143";
        if (isJW) {
          // Auto-open JC creation dialog for job work DCs
          setTimeout(() => setJcDialogOpen(true), 0);
        } else {
          setSuccessDialogOpen(true);
        }
      } else {
        toast({ title: "DC saved", description: `DC ${assignedNumber} saved as draft.` });
        navigate("/delivery-challans");
      }
    },
    onError: (err: any) => {
      console.error('[DC] save error:', err);
      toast({ title: "Error saving DC", description: err.message, variant: "destructive" });
    },
  });

  const handleSave = (status: string) => {
    if (!selectedParty) {
      toast({ title: "Party required", description: "Please select a party.", variant: "destructive" });
      return;
    }
    if (!lineItems.some((i) => i.description.trim())) {
      toast({ title: "Items required", description: "Add at least one line item.", variant: "destructive" });
      return;
    }
    // Hard block: any line with a description must have an item_id linked.
    // Free-text typing without selecting from ItemSuggest is the root cause
    // of orphan downstream GRNs and broken stock movement.
    const unlinkedRows = lineItems
      .map((line, idx) => ({ line, rowNum: idx + 1 }))
      .filter(({ line }) => line.description.trim() && !(line as any).item_id);
    if (unlinkedRows.length > 0) {
      const rowNumbers = unlinkedRows.map(({ rowNum }) => rowNum).join(", ");
      toast({
        title: `Cannot save: ${unlinkedRows.length} line${unlinkedRows.length > 1 ? "s" : ""} need an item selected`,
        description:
          `Row${unlinkedRows.length > 1 ? "s" : ""} ${rowNumbers}: type to search, then click the matching item from the dropdown. ` +
          `If the item doesn't exist, create it in Items Master first.`,
        variant: "destructive",
      });
      return;
    }
    // Alternate-basis lines must carry an alt qty (amount = rate × alt qty).
    const altBasisMissing = lineItems
      .map((line, idx) => ({ line, rowNum: idx + 1 }))
      .filter(({ line }) => (line.rate_basis ?? "primary") === "alternate" && !(Number(line.quantity_2) > 0));
    if (altBasisMissing.length > 0) {
      const named = altBasisMissing
        .map(({ line, rowNum }) => `Row ${rowNum}${line.description.trim() ? ` (${line.description.trim()})` : ""}`)
        .join(", ");
      toast({
        title: "Alternate-basis line(s) need alt qty",
        description: `Enter an alternate quantity before saving: ${named}.`,
        variant: "destructive",
      });
      return;
    }
    // Check mould acknowledgements
    const unacknowledgedMouldLines = lineItems
      .map((_, idx) => idx)
      .filter(idx => (lineMouldItems.get(idx)?.length ?? 0) > 0 && !lineMouldAcknowledged.get(idx));
    if (unacknowledgedMouldLines.length > 0) {
      toast({
        title: "Mould acknowledgement required",
        description: `Please acknowledge the mould confirmation for line item(s): ${unacknowledgedMouldLines.map(i => i + 1).join(', ')}`,
        variant: "destructive",
      });
      return;
    }
    // Change 3: block save if any line has a 'to_be_made' jig
    for (let idx = 0; idx < lineItems.length; idx++) {
      if (!lineItems[idx].description.trim()) continue;
      const jigs = lineJigs.get(idx) ?? [];
      const notReadyJig = jigs.find(j => j.status === "to_be_made");
      if (notReadyJig) {
        toast({
          title: "Jig not ready — cannot dispatch",
          description: `Jig "${notReadyJig.jig_number}" for line item ${idx + 1} is NOT YET READY. Do not dispatch until jig is available.`,
          variant: "destructive",
        });
        return;
      }
    }
    if (status === "issued") {
      // Require acknowledgement for 'ok' jigs (all must be ticked before issuing)
      for (let idx = 0; idx < lineItems.length; idx++) {
        if (!lineItems[idx].description.trim()) continue;
        const jigs = lineJigs.get(idx) ?? [];
        const okJigs = jigs.filter(j => j.status === "ok" || j.status === "in_progress");
        const checked = lineJigsChecked.get(idx) ?? [];
        const firstUnchecked = okJigs.find(j => !checked.includes(j.id));
        if (firstUnchecked) {
          toast({
            title: "Jig acknowledgement required",
            description: `Confirm jig "${firstUnchecked.jig_number}" is included with line item ${idx + 1} before issuing.`,
            variant: "destructive",
          });
          return;
        }
      }
      // Require processing stage selection for any line with BOM routes
      for (let idx = 0; idx < lineItems.length; idx++) {
        if (!lineItems[idx].description.trim()) continue;
        const routes = lineRoutes.get(idx) ?? [];
        const stageSelected = !!lineStageSelection.get(idx) || !!lineSelectedStageId.get(idx);
        if (routes.length > 0 && !stageSelected) {
          // Scroll the line row into view
          const row = document.querySelector(`tr[data-line-index="${idx}"]`);
          if (row) row.scrollIntoView({ behavior: "smooth", block: "center" });
          const exampleStage = routes[0]?.process_name ?? "e.g. ECU COPPER";
          toast({
            title: "Processing stage required",
            description: `Please select a processing route stage (e.g. ${exampleStage}) for line item ${idx + 1} — click one of the stage pills in the Processing Route section.`,
            variant: "destructive",
          });
          return;
        }
      }
      // New stage-ledger model: a line linked to a job card must resolve to
      // an exact stage before it can be issued — zero eligible stages,
      // or more than one with nothing picked yet, both leave step_number
      // null (see JobCardLinePicker). rpc_issue_dc would reject these
      // anyway, but blocking here gives a clear, line-specific message
      // instead of a raw RPC exception.
      for (let idx = 0; idx < lineItems.length; idx++) {
        if (!lineItems[idx].description.trim()) continue;
        if (isJobCardLineMissingStage(lineNewJobCardId.get(idx), lineNewStepNumber.get(idx))) {
          const row = document.querySelector(`tr[data-line-index="${idx}"]`);
          if (row) row.scrollIntoView({ behavior: "smooth", block: "center" });
          toast({
            title: "Job card stage required",
            description: `Line item ${idx + 1} is linked to a job card but has no stage selected — pick a stage, or nothing is currently eligible to send for that job card.`,
            variant: "destructive",
          });
          return;
        }
      }
    }
    // Backward path: editing an already-issued job-card line's quantity
    // routes through rpc_update_dc_line_qty, which requires a reason for a
    // decrease (increase doesn't need one — only reducing what's already out
    // needs explaining). Checked on every edit save, not just "issued",
    // since an edit to an issued DC always re-saves as pending_approval.
    if (isEdit && (existingDC as any)?.status === 'issued') {
      for (let idx = 0; idx < lineItems.length; idx++) {
        if (!lineItems[idx].description.trim()) continue;
        if (!lineNewJobCardId.get(idx)) continue;
        const original = lineOriginalJobCardQty.get(idx);
        if (original == null) continue;
        const desired = Number(lineItems[idx].quantity) || 0;
        if (desired < original && !lineQtyChangeReason.get(idx)?.trim()) {
          const row = document.querySelector(`tr[data-line-index="${idx}"]`);
          if (row) row.scrollIntoView({ behavior: "smooth", block: "center" });
          toast({
            title: "Reason required",
            description: `Line item ${idx + 1}: a reason is required to reduce an already-issued job-card line's quantity (${original} → ${desired}).`,
            variant: "destructive",
          });
          return;
        }
      }
    }
    // All edits always go to pending_approval for re-approval
    const effectiveStatus = isEdit ? 'pending_approval' : status;
    saveMutation.mutate(effectiveStatus);
  };

  const isJobWorkDC = dcType === "job_work_out" || dcType === "job_work_143";

  if (accessBlocked) {
    return (
      <div className="flex flex-col items-center justify-center h-64 gap-3 text-center p-6">
        <div className="h-10 w-10 rounded-full bg-amber-100 flex items-center justify-center">
          <Info className="h-5 w-5 text-amber-600" />
        </div>
        <p className="font-semibold text-foreground">You don't have permission to edit delivery challans</p>
        <p className="text-sm text-muted-foreground">Redirecting…</p>
      </div>
    );
  }

  return (
    <div className="p-4 md:p-6 pb-32 space-y-6 w-full">
      <button
        onClick={() => navigate(-1)}
        className="flex items-center gap-1 text-sm text-slate-500 hover:text-slate-900 transition-colors mb-3"
      >
        <ChevronLeft className="h-4 w-4" />
        Back
      </button>
      <div>
        <h1 className="text-xl font-display font-bold text-foreground">
          {isEdit ? "Edit DC / Job Work Order" : "New DC / Job Work Order"}
        </h1>
        <p className="text-sm text-muted-foreground">
          {isEdit ? `Editing DC ${dcNumber}` : "Create a new delivery challan"}
        </p>
      </div>

      {isEdit && (existingDC as any)?.status === 'rejected' && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:bg-amber-500/10 dark:border-amber-500/30 dark:text-amber-300">
          <Info className="h-4 w-4 mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>This DC was rejected. Make your changes and re-submit for approval.</span>
        </div>
      )}

      {isEdit && ['issued', 'partially_returned'].includes((existingDC as any)?.status) && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:bg-amber-500/10 dark:border-amber-500/30 dark:text-amber-300">
          <Info className="h-4 w-4 mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>Editing this DC will require re-approval before it can be re-issued.</span>
        </div>
      )}

      {/* DC Type Selector */}
      <div className="space-y-3">
        {/* Sub-type dropdown */}
        <div className="space-y-1.5">
          <Label className="text-sm text-muted-foreground">Sub-type (optional)</Label>
          <Select value={dcSubType} onValueChange={setDcSubType}>
            <SelectTrigger>
              <SelectValue placeholder="Select sub-type..." />
            </SelectTrigger>
            <SelectContent>
              {RETURNABLE_SUBTYPES.map((t) => (
                <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Return Due Date — only for RETURNABLE */}
        {isReturnable && (
          <div className="space-y-1.5">
            <Label className="text-sm">Return Due Date</Label>
            <Popover open={returnDateOpen} onOpenChange={setReturnDateOpen}>
              <PopoverTrigger asChild>
                <Button variant="outline" className={cn("w-full justify-start font-normal", !returnDueDate && "text-muted-foreground")}>
                  {returnDueDate ? format(returnDueDate, "dd MMM yyyy") : "Select date..."}
                  <ChevronDown className="ml-auto h-4 w-4 shrink-0 opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar mode="single" selected={returnDueDate} onSelect={(d) => { setReturnDueDate(d); setReturnDateOpen(false); }} initialFocus />
              </PopoverContent>
            </Popover>
          </div>
        )}

        {/* GST Rule 45 reminder */}
        {isRule45 && (
          <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 flex items-start gap-2">
            <Info className="h-4 w-4 text-blue-600 shrink-0 mt-0.5" />
            <p className="text-xs text-blue-700">
              <strong>GST Rule 45:</strong> Goods sent for job work must be returned within 1 year (365 days). Failure to return will attract GST as if a supply was made on the dispatch date.
            </p>
          </div>
        )}
      </div>

      {/* Section 143 info note */}
      {isJobWork143 && (
        <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 flex items-start gap-2">
          <Info className="h-4 w-4 text-blue-600 shrink-0 mt-0.5" />
          <p className="text-xs text-blue-700">
            <strong>Section 143:</strong> No GST on job work challan. Goods must be returned within 1 year (3 years for capital goods).
          </p>
        </div>
      )}

      {prefillBanner && (
        <div className="flex items-start gap-2 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">
          <Info className="h-4 w-4 mt-0.5 shrink-0 text-blue-500" />
          <span>{prefillBanner}</span>
        </div>
      )}

      {/* Header Section */}
      <div className="paper-card space-y-6">
        <h2 className="text-sm font-medium text-slate-700 border-b border-border pb-2">Consignee & DC Details</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Left - Consignee */}
          <div className="space-y-4">
            <div>
              <Label className="text-sm font-medium text-slate-700">Party / Consignee *</Label>
              <Popover open={partyOpen} onOpenChange={setPartyOpen}>
                <PopoverTrigger asChild>
                  <Button variant="outline" role="combobox" className="w-full justify-between mt-1 font-normal">
                    {selectedParty
                      ? selectedParty.name
                      : ((existingDC as any)?.party_name ?? "Select party...")}
                    <ChevronDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-full p-0" align="start">
                  <Command>
                    <CommandInput placeholder="Search parties..." />
                    <CommandList>
                      <CommandEmpty>
                        No party found.{" "}
                        <Button variant="link" size="sm" onClick={() => navigate("/parties/new")}>+ Add New</Button>
                      </CommandEmpty>
                      <CommandGroup>
                        {parties.map((p) => (
                          <CommandItem
                            key={p.id}
                            value={p.id}
                            keywords={[p.name, p.gstin ?? "", p.city ?? ""].filter(Boolean)}
                            onSelect={() => handlePartySelect(p)}
                          >
                            <div>
                              <p className="font-medium">{p.name}</p>
                              <p className="text-xs text-muted-foreground">{p.city}{p.gstin ? ` · ${p.gstin}` : ""}</p>
                            </div>
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>

            {selectedParty && (
              <div className="bg-muted/50 rounded-lg p-3 border border-border text-sm space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="font-medium text-foreground">{selectedParty.name}</p>
                  {isForeignParty && (
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded border bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/10 dark:text-blue-300 dark:border-blue-500/30">
                      Foreign Party
                    </span>
                  )}
                </div>
                {selectedParty.address_line1 && <p className="text-muted-foreground">{selectedParty.address_line1}</p>}
                {selectedParty.city && (
                  <p className="text-muted-foreground">
                    {[selectedParty.city, selectedParty.state, selectedParty.pin_code].filter(Boolean).join(", ")}
                    {(selectedParty as any).country && (selectedParty as any).country !== "India" ? `, ${(selectedParty as any).country}` : ""}
                  </p>
                )}
                {selectedParty.gstin && <p className="font-mono text-xs">GSTIN: {selectedParty.gstin}</p>}
                {selectedParty.phone1 && <p className="text-xs text-muted-foreground">Ph: {selectedParty.phone1}</p>}
                {selectedParty.contact_person && <p className="text-xs text-muted-foreground">Contact: {selectedParty.contact_person}</p>}
                {selectedParty.email1 && <p className="text-xs text-muted-foreground">{selectedParty.email1}</p>}
              </div>
            )}

            {/* Foreign Currency Section */}
            {isForeignParty && (
              <div className="rounded-lg border border-blue-200 bg-blue-50 dark:bg-blue-500/10 dark:border-blue-500/30 p-3 space-y-3">
                <p className="text-xs font-semibold text-blue-700 dark:text-blue-300 uppercase tracking-wide">Foreign Currency</p>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <Label className="text-xs text-slate-600 dark:text-slate-400">Currency</Label>
                    <Select
                      value={currency}
                      onValueChange={(v) => {
                        const c = CURRENCIES_DC.find(x => x.code === v) || CURRENCIES_DC[0];
                        setCurrency(c.code);
                        setCurrencySymbol(c.symbol);
                        setRateFetchStatus("manual");
                        fetchExchangeRateDC(c.code);
                      }}
                    >
                      <SelectTrigger className="mt-1 h-8 text-sm">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {CURRENCIES_DC.filter(c => c.code !== "INR").map((c) => (
                          <SelectItem key={c.code} value={c.code}>{c.code} — {c.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label className="text-xs text-slate-600 dark:text-slate-400">Exchange Rate (1 {currency} = ? INR)</Label>
                    <Input
                      type="number"
                      step="0.0001"
                      value={exchangeRate}
                      onChange={(e) => { setExchangeRate(Number(e.target.value)); setRateFetchStatus("manual"); }}
                      className="mt-1 h-8 text-sm font-mono"
                    />
                  </div>
                  <div className="flex flex-col justify-end">
                    {fetchingRate ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400 pb-1">Fetching live rate…</p>
                    ) : rateFetchStatus === "live" ? (
                      <p className="text-xs text-green-600 dark:text-green-400 pb-1">Live rate fetched</p>
                    ) : rateFetchStatus === "manual" ? (
                      <p className="text-xs text-amber-600 dark:text-amber-400 pb-1">Manual rate</p>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => fetchExchangeRateDC(currency)}
                      className="text-xs text-blue-600 hover:underline text-left"
                    >
                      Refresh rate
                    </button>
                  </div>
                </div>
                <p className="text-xs text-blue-600 dark:text-blue-400">No GST applicable for foreign parties. Amounts shown in {currency}.</p>
              </div>
            )}

          </div>

          {/* Right - DC Details */}
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label className="text-sm font-medium text-slate-700">DC Number</Label>
                {isEdit ? (
                  <Input
                    value={dcNumber}
                    onChange={(e) => setDcNumber(e.target.value)}
                    className="mt-1 font-mono"
                    readOnly
                  />
                ) : (
                  <>
                    <div className="relative mt-1">
                      <Lock className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
                      <Input
                        value={dcNumber}
                        readOnly
                        disabled
                        placeholder="(will be assigned on save)"
                        className="pl-8 font-mono bg-muted text-muted-foreground cursor-not-allowed"
                      />
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Auto-generated when you save. Cannot be edited.
                    </p>
                  </>
                )}
              </div>
              <div>
                <Label className="text-sm font-medium text-slate-700">DC Date *</Label>
                <Popover open={dcDateOpen} onOpenChange={setDcDateOpen}>
                  <PopoverTrigger asChild>
                    <Button variant="outline" className={cn("w-full mt-1 justify-start font-normal", !dcDate && "text-muted-foreground")}>
                      {dcDate ? format(dcDate, "dd MMM yyyy") : "Select date"}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar mode="single" selected={dcDate} onSelect={(d) => { if (d) { setDcDate(d); setDcDateOpen(false); } }} className="p-3 pointer-events-auto" />
                  </PopoverContent>
                </Popover>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label className="text-sm font-medium text-slate-700">Vehicle Number</Label>
                <Input value={vehicleNumber} onChange={(e) => setVehicleNumber(e.target.value)} className="mt-1" placeholder="e.g., MH-01-AB-1234" />
              </div>
              <div>
                <Label className="text-sm font-medium text-slate-700">Driver Name</Label>
                <Input value={driverName} onChange={(e) => setDriverName(e.target.value)} className="mt-1" placeholder="Driver's name" />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label className="text-sm font-medium text-slate-700">Driver Contact</Label>
                <Input value={driverContact} onChange={(e) => setDriverContact(e.target.value)} className="mt-1" placeholder="Mobile number" />
              </div>
              <div>
                <Label className="text-sm font-medium text-slate-700">Approx. Value ₹</Label>
                <Input
                  type="number"
                  value={approxValue ?? ""}
                  onChange={(e) => setApproxValue(e.target.value ? parseFloat(e.target.value) : undefined)}
                  className="mt-1"
                  placeholder="Declared value"
                />
                <p className="text-[10px] text-muted-foreground mt-0.5">Required for e-way bill if goods &gt; ₹50,000</p>
              </div>
            </div>

            {/* Return due date is shown in the DC Type section above */}
          </div>
        </div>
      </div>

      {/* Line Items */}
      <div className="paper-card !p-0">
        <div className="flex items-center justify-between px-4 md:px-6 py-3 border-b border-border">
          <div className="flex items-center gap-2">
            <h2 className="text-sm uppercase text-muted-foreground font-bold tracking-wider">Line Items</h2>
            <span className="bg-primary text-primary-foreground text-[10px] font-bold px-2 py-0.5 rounded-full">{totalItems}</span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[1000px]">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="px-3 py-2 text-left w-8 text-xs font-medium text-slate-400 uppercase tracking-wider">#</th>
                <th className="px-3 py-2 text-left min-w-[260px] text-xs font-medium text-slate-400 uppercase tracking-wider">Item / Description</th>
                <th className="px-3 py-2 text-left w-32 text-xs font-medium text-slate-400 uppercase tracking-wider">Drawing No</th>
                <th className="px-3 py-2 text-left w-40 text-xs font-medium text-slate-400 uppercase tracking-wider">Nature of Process</th>
                <th className="px-3 py-2 text-right w-24 text-xs font-medium text-slate-400 uppercase tracking-wider">Qty</th>
                <th className="px-3 py-2 text-left w-24 text-xs font-medium text-slate-400 uppercase tracking-wider">Unit</th>
                <th className="px-3 py-2 text-right w-24 text-xs font-medium text-slate-400 uppercase tracking-wider">Alt. Qty</th>
                <th className="px-3 py-2 text-left w-24 text-xs font-medium text-slate-400 uppercase tracking-wider">Alt. Unit</th>
                <th className="px-3 py-2 text-center w-24 text-xs font-medium text-slate-400 uppercase tracking-wider">Basis</th>
                <th className="px-3 py-2 text-right w-28 text-xs font-medium text-slate-400 uppercase tracking-wider">Rate {currencySymbol}</th>
                <th className="px-3 py-2 text-right w-28 text-xs font-medium text-slate-400 uppercase tracking-wider">Amount {currencySymbol}</th>
                <th className="w-10"></th>
              </tr>
            </thead>
            <tbody>
              {lineItems.map((item, index) => (
                <React.Fragment key={index}>
                <tr data-line-index={index} className="group border-b border-slate-100 hover:bg-slate-50/50">
                  <td className="px-3 py-2 text-muted-foreground font-mono text-sm w-8">{item.serial_number}</td>
                  <td className="px-1 py-1 min-w-[260px]">
                    <ItemSuggest
                      value={item.description}
                      onChange={(v) => {
                        updateLineItem(index, "description", v);
                        // Manual typing invalidates any previous link — operator
                        // must re-select from the ItemSuggest dropdown to re-link.
                        if (item.item_id) {
                          updateLineItem(index, "item_id", null);
                          setItemIdByIndex(prev => { const m = new Map(prev); m.delete(index); return m; });
                        }
                      }}
                      onSelect={(selectedItem) => {
                        updateLineItem(index, "item_id", selectedItem.id);
                        updateLineItem(index, "item_code", selectedItem.item_code);
                        updateLineItem(index, "description", selectedItem.description);
                        updateLineItem(index, "unit", selectedItem.unit || "NOS");
                        updateLineItem(index, "rate", selectedItem.sale_price || 0);
                        updateLineItem(index, "drawing_number", selectedItem.drawing_revision || selectedItem.drawing_number || "");
                        setLineItems((items) => {
                          const updated = [...items];
                          updated[index].amount = Math.round(((updated[index].rate_basis === 'alternate' ? updated[index].quantity_2 : updated[index].quantity) || 0) * (selectedItem.sale_price || 0) * 100) / 100;
                          return updated;
                        });
                        // Track item_id; availability for the over-issue warning is
                        // Store (v_stock_free) + Awaiting next process — both are what a
                        // DC can send (the DB draws Awaiting first). Not the legacy bucket.
                        setItemIdByIndex(prev => { const m = new Map(prev); m.set(index, selectedItem.id); return m; });
                        setItemTrackSourceById(prev => { const m = new Map(prev); m.set(selectedItem.id, !!(selectedItem as any).track_source); return m; });
                        setLineItemStock(prev => { const m = new Map(prev); m.set(index, selectedItem.current_stock ?? 0); return m; });
                        fetchDcSendableStock(selectedItem.id).then(({ free, awaiting }) => {
                          setLineItemStock(prev => { const m = new Map(prev); m.set(index, free + awaiting); return m; });
                        }).catch((e) => console.error("[DC form] stock read failed:", e));
                        // Load BOM stages for this item
                        fetchBomStagesForItemDC(selectedItem.id).then(stages => {
                          setLineBomStages(prev => { const m = new Map(prev); m.set(index, stages); return m; });
                          setLineStageSelection(prev => { const m = new Map(prev); m.delete(index); return m; });
                        });
                        // Item changed → drop any prior stage / JC selection on this line
                        setLineSelectedStageId(prev => { const m = new Map(prev); m.delete(index); return m; });
                        setLineStageSelection(prev => { const m = new Map(prev); m.delete(index); return m; });
                        setLineItems(items => {
                          const updated = [...items];
                          updated[index] = {
                            ...updated[index],
                            job_work_id: null,
                            job_work_number: null,
                            job_work_step_id: null,
                            stage_number: null,
                            stage_name: null,
                          };
                          return updated;
                        });
                        // Load non-cancelled JCs for the picker
                        fetchJobCardsForItem(selectedItem.id).then(jcs => {
                          setLineJobCards(prev => { const m = new Map(prev); m.set(index, jcs); return m; });
                        });
                        // Phase 15: Load processing routes for this item
                        fetchProcessingRoute(selectedItem.id).then(routes => {
                          setLineRoutes(prev => { const m = new Map(prev); m.set(index, routes); return m; });
                          setLineSelectedStageId(prev => { const m = new Map(prev); m.delete(index); return m; });
                        });
                        // Change 4: Load all stages (internal + external) for read-only display
                        fetchProcessingRouteAll(selectedItem.id).then(allRoutes => {
                          setLineAllRoutes(prev => { const m = new Map(prev); m.set(index, allRoutes); return m; });
                          setLineRouteExpanded(prev => { const m = new Map(prev); m.delete(index); return m; });
                        });
                        // Load mould items and jigs by drawing number
                        const drawingNum = selectedItem.drawing_revision || (selectedItem as any).drawing_number || '';
                        if (drawingNum.trim()) {
                          fetchJigsForDrawing(drawingNum.trim()).then(jigs => {
                            setLineJigs(prev => { const m = new Map(prev); m.set(index, jigs); return m; });
                            // Default-check matched jigs on NEW DCs so "doing nothing" records the
                            // jig (operator un-ticks to exclude). Never on edits — do not retroactively
                            // assert jigs on historical DCs. Guard preserves any manual un-ticks.
                            if (!isEdit) {
                              const okIds = jigs.filter(j => j.status === 'ok' || j.status === 'in_progress').map(j => j.id);
                              setLineJigsChecked(prev => {
                                if (prev.has(index)) return prev;
                                const m = new Map(prev); m.set(index, okIds); return m;
                              });
                            }
                          });
                          fetchMouldItemsForDrawing(drawingNum.trim()).then(moulds => {
                            setLineMouldItems(prev => { const m = new Map(prev); m.set(index, moulds); return m; });
                            setLineMouldAcknowledged(prev => { const m = new Map(prev); m.delete(index); return m; });
                          });
                        }
                      }}
                      placeholder="Item description"
                      className="h-8 text-sm w-full"
                    />
                    {item.description?.trim() && (
                      item.item_id ? (
                        <p
                          className="text-[11px] text-green-700 mt-0.5 flex items-start gap-1 leading-tight break-words"
                          title="Linked to item master"
                        >
                          <CheckCircle2 className="w-3 h-3 mt-0.5 shrink-0" />
                          <span className="break-words">{item.description}</span>
                        </p>
                      ) : (
                        <p
                          className="text-[10px] text-amber-600 mt-0.5 inline-flex items-center gap-1 leading-none"
                          title="This line won't update stock when goods move. Click a suggestion as you type to link it."
                        >
                          <AlertTriangle className="w-2.5 h-2.5" /> No item
                        </p>
                      )
                    )}
                  </td>
                  <td className="p-0 w-32">
                    <input
                      type="text"
                      value={item.drawing_number || ""}
                      onChange={(e) => {
                        updateLineItem(index, "drawing_number", e.target.value);
                        // Phase 15: load jigs when drawing number changes
                        if (e.target.value.trim().length >= 3) {
                          fetchJigsForDrawing(e.target.value.trim()).then(jigs => {
                            setLineJigs(prev => { const m = new Map(prev); m.set(index, jigs); return m; });
                            // Default-check matched jigs on NEW DCs only (see item-select handler above).
                            if (!isEdit) {
                              const okIds = jigs.filter(j => j.status === 'ok' || j.status === 'in_progress').map(j => j.id);
                              setLineJigsChecked(prev => {
                                if (prev.has(index)) return prev;
                                const m = new Map(prev); m.set(index, okIds); return m;
                              });
                            }
                          });
                          fetchMouldItemsForDrawing(e.target.value.trim()).then(moulds => {
                            setLineMouldItems(prev => { const m = new Map(prev); m.set(index, moulds); return m; });
                            setLineMouldAcknowledged(prev => { const m = new Map(prev); m.delete(index); return m; });
                          });
                        }
                      }}
                      onBlur={(e) => {
                        const drawing = e.target.value.trim();
                        if (!drawing) return;
                        // Resolve item_id — use already-stored value if ItemSuggest fired, else look up by drawing number
                        const knownItemId = itemIdByIndex.get(index);
                        const resolveItemId: Promise<string | null> = knownItemId
                          ? Promise.resolve(knownItemId)
                          : fetchItemIdByDrawingNumber(drawing);
                        resolveItemId.then(itemId => {
                          if (!itemId) return;
                          // Store item_id so downstream code has it
                          setItemIdByIndex(prev => { const m = new Map(prev); m.set(index, itemId); return m; });
                          // Fetch BOM stages if not already loaded
                          if (!lineBomStages.get(index)?.length) {
                            fetchBomStagesForItemDC(itemId).then(stages => {
                              setLineBomStages(prev => { const m = new Map(prev); m.set(index, stages); return m; });
                            });
                          }
                          // Fetch processing route if not already loaded
                          if (!lineRoutes.get(index)?.length) {
                            fetchProcessingRoute(itemId).then(routes => {
                              setLineRoutes(prev => { const m = new Map(prev); m.set(index, routes); return m; });
                            });
                            fetchProcessingRouteAll(itemId).then(allRoutes => {
                              setLineAllRoutes(prev => { const m = new Map(prev); m.set(index, allRoutes); return m; });
                            });
                          }
                          // Always refresh JC list for the picker
                          fetchJobCardsForItem(itemId).then(jcs => {
                            setLineJobCards(prev => { const m = new Map(prev); m.set(index, jcs); return m; });
                          });
                        }).catch(() => {/* non-fatal */});
                      }}
                      placeholder="e.g. 230086"
                      className="w-full min-h-[44px] px-3 py-2 bg-transparent border-none outline-none focus:bg-blue-50 text-sm font-mono"
                    />
                  </td>
                  <td className="p-0 w-40">
                    <input
                      type="text"
                      value={item.nature_of_process || ""}
                      onChange={(e) => updateLineItem(index, "nature_of_process", e.target.value)}
                      placeholder="e.g. Nickel Plating"
                      className="w-full min-h-[44px] px-3 py-2 bg-transparent border-none outline-none focus:bg-blue-50 text-sm"
                    />
                  </td>
                  <td className="p-0 w-24">
                    <input
                      type="number"
                      ref={(el) => { if (index === 0) firstQtyRef.current = el; }}
                      value={item.quantity || ""}
                      onChange={(e) => updateLineItem(index, "quantity", Number(e.target.value))}
                      className="w-full min-h-[44px] px-3 py-2 bg-transparent border-none outline-none focus:bg-blue-50 text-sm text-right font-mono tabular-nums"
                    />
                  </td>
                  <td className="px-1 py-1 w-24">
                    <Select
                      value={item.unit || "NOS"}
                      onValueChange={(v) => updateLineItem(index, "unit", v)}
                    >
                      <SelectTrigger className="h-8 text-sm border-slate-200 dark:border-white/20 dark:bg-[#0a0e1a] dark:text-slate-100">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {UNITS.map((u) => (
                          <SelectItem key={u} value={u}>{u}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </td>
                  <td className="p-0 w-24">
                    <input
                      type="number"
                      value={item.quantity_2 ?? ""}
                      onChange={(e) => {
                        const raw = e.target.value;
                        updateLineItem(index, "quantity_2", raw === "" ? null : Number(raw));
                      }}
                      step="any"
                      min={0}
                      placeholder="—"
                      className="w-full min-h-[44px] px-3 py-2 bg-transparent border-none outline-none focus:bg-blue-50 dark:focus:bg-[#0a0e1a] dark:text-slate-100 text-sm text-right font-mono tabular-nums"
                    />
                  </td>
                  <td className="px-1 py-1 w-24">
                    {Number(item.quantity_2) > 0 ? (
                      <Select
                        value={item.unit_2 || "NOS"}
                        onValueChange={(v) => updateLineItem(index, "unit_2", v)}
                      >
                        <SelectTrigger className="h-8 text-sm border-slate-200 dark:border-white/20 dark:bg-[#0a0e1a] dark:text-slate-100">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {UNITS.map((u) => (
                            <SelectItem key={u} value={u}>{u}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <span className="text-xs text-muted-foreground px-3">—</span>
                    )}
                  </td>
                  {/* Rate basis pill — Primary | Alternate (alternate computes amount from the alt qty). Shown only when an alt qty is present; mirrors the Alt-Unit cell's guard. */}
                  <td className="px-1 py-1 w-24">
                    {Number(item.quantity_2) > 0 ? (
                      <div className="inline-flex rounded-md border border-slate-200 dark:border-white/20 overflow-hidden text-[10px] font-medium">
                        <button
                          type="button"
                          onClick={() => updateLineItem(index, "rate_basis", "primary")}
                          className={`px-2 py-1 transition-colors ${
                            (item.rate_basis ?? "primary") !== "alternate"
                              ? "bg-slate-800 text-white"
                              : "text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10"
                          }`}
                        >
                          Primary
                        </button>
                        <button
                          type="button"
                          onClick={() => updateLineItem(index, "rate_basis", "alternate")}
                          className={`px-2 py-1 transition-colors ${
                            (item.rate_basis ?? "primary") === "alternate"
                              ? "bg-indigo-600 text-white"
                              : "text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/30"
                          }`}
                        >
                          Alternate
                        </button>
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground px-3">—</span>
                    )}
                  </td>
                  <td className="p-0 w-28">
                    <div className="relative">
                      <input
                        type="number"
                        step="0.01"
                        value={item.rate || ""}
                        onChange={(e) => {
                          updateLineItem(index, "rate", Number(e.target.value));
                          setLineAutoFilledRate(prev => { const m = new Map(prev); m.delete(index); return m; });
                        }}
                        className="w-full min-h-[44px] px-3 py-2 bg-transparent border-none outline-none focus:bg-blue-50 text-sm text-right font-mono tabular-nums"
                      />
                      {lineAutoFilledRate.get(index) && (
                        <span className="absolute -top-1 right-1 text-[9px] text-blue-600 font-semibold">auto</span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2 w-28 bg-slate-50 text-right text-sm font-medium text-slate-700 font-mono tabular-nums">
                    {item.amount
                      ? `₹${new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(item.amount)}`
                      : "—"}
                  </td>
                  <td className="px-2 w-10">
                    {lineItems.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeLineItem(index)}
                        className="opacity-0 group-hover:opacity-100 text-slate-400 hover:text-red-500 transition-opacity p-1 rounded"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
                {item.id && !item.job_card_id && !dcIsIssued && itemTrackSourceById.get(item.item_id ?? "") && (
                  <tr key={`source-${index}`} className="bg-slate-50/60 border-b border-slate-100">
                    <td />
                    <td colSpan={12} className="px-3 py-1.5">
                      <DcSourceLink
                        dcLineId={item.id}
                        itemLabel={item.description}
                        lineQty={item.qty_nos ?? item.quantity ?? 0}
                        unit={item.unit}
                      />
                    </td>
                  </tr>
                )}
                {(lineBomStages.get(index)?.length ?? 0) > 0 && (
                  <tr key={`stage-${index}`} className="bg-blue-50/40 border-b border-blue-100">
                    <td />
                    <td colSpan={12} className="px-3 py-2">
                      <div className="flex items-start gap-4 flex-wrap">
                        <div className="flex-1 min-w-[280px]">
                          <Label className="text-xs text-blue-700 font-medium">Processing Stage</Label>
                          <select
                            className="mt-1 w-full border border-blue-200 rounded px-2 py-1.5 text-sm bg-white"
                            value={lineStageSelection.get(index) ?? ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val === 'manual' || val === '') {
                                setLineStageSelection(prev => { const m = new Map(prev); if (val === 'manual') m.set(index, 'manual'); else m.delete(index); return m; });
                                return;
                              }
                              const stageNum = parseInt(val);
                              setLineStageSelection(prev => { const m = new Map(prev); m.set(index, stageNum); return m; });
                              const stage = lineBomStages.get(index)?.find((s: any) => s.stage_number === stageNum);
                              if (stage) {
                                if (stage.vendor_id) {
                                  const p = parties.find((p: Party) => p.id === stage.vendor_id);
                                  if (p) {
                                    setPartyId(p.id);
                                    setSelectedParty(p);
                                  }
                                }
                                updateLineItem(index, 'nature_of_process', stage.process_name);
                                const due = new Date();
                                due.setDate(due.getDate() + (stage.expected_days ?? 7));
                                setReturnDueDate(due);
                                setLineItems(items => {
                                  const updated = [...items];
                                  (updated[index] as any).stage_number = stage.stage_number;
                                  (updated[index] as any).stage_name = stage.stage_name;
                                  return updated;
                                });
                              }
                            }}
                          >
                            <option value="">Select processing stage…</option>
                            {(lineBomStages.get(index) ?? []).map((stage: any) => (
                              <option key={stage.stage_number} value={stage.stage_number}>
                                Stage {stage.stage_number} — {stage.process_name}{stage.vendor_name ? ` (${stage.vendor_name})` : ''}
                              </option>
                            ))}
                            <option value="manual">Manual entry (no BOM stage)</option>
                          </select>
                        </div>
                        {(location.state as any)?.prefill?.line_items?.[index]?.is_rework && (
                          <span className="self-end pb-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-orange-100 text-orange-800 border border-orange-200">
                            Rework — Cycle {(location.state as any)?.prefill?.line_items?.[index]?.rework_cycle ?? 2}
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
                {/* Phase 15: Processing Route Stage Selector — all stages selectable; per-JC scoping handled by the JC picker below */}
                {(lineRoutes.get(index)?.length ?? 0) > 0 && (
                  <tr key={`route-${index}`} className="bg-blue-50/30 border-b border-blue-100">
                    <td />
                    <td colSpan={12} className="px-3 py-2">
                      <div className="mt-1 p-3 bg-blue-50 border border-blue-200 rounded-lg">
                        <p className="text-xs font-semibold text-blue-700 mb-2">Processing Route</p>
                        <div className="flex flex-wrap gap-1 mb-2">
                          {(lineRoutes.get(index) ?? []).map((stage) => {
                            const isSelected = lineSelectedStageId.get(index) === stage.id;
                            return (
                              <button
                                key={stage.id}
                                type="button"
                                onClick={() => selectStage(index, stage)}
                                className={`text-xs px-2.5 py-1 rounded-full border font-medium transition-colors ${
                                  stage.stage_type === "external"
                                    ? isSelected
                                      ? 'bg-blue-600 text-white border-blue-600'
                                      : 'bg-blue-50 text-blue-700 border-blue-400 hover:bg-blue-100'
                                    : isSelected
                                    ? 'bg-slate-600 text-white border-slate-600'
                                    : 'bg-slate-50 text-slate-600 border-slate-300 hover:bg-slate-100'
                                }`}
                              >
                                {stage.stage_number}. {stage.process_name}
                              </button>
                            );
                          })}
                        </div>
                        {lineSelectedStageId.get(index) && (
                          <p className="text-xs text-blue-600">
                            Stage {(lineRoutes.get(index) ?? []).find(s => s.id === lineSelectedStageId.get(index))?.stage_number} of {(lineRoutes.get(index) ?? []).length}
                          </p>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
                {/* JC picker — appears once a stage is selected. Auto-selects when only one JC; per-stage breakdown + rework warning derived from quantity processed (not just status). */}
                {lineSelectedStageId.get(index) && (() => {
                  const jcs = lineJobCards.get(index) ?? [];
                  const line = lineItems[index];
                  const selectedJcId = line.job_work_id ?? null;
                  const selectedJc = selectedJcId ? jcs.find(j => j.id === selectedJcId) : null;
                  const stageNum = line.stage_number ?? null;
                  const processedForStage = selectedJc && stageNum != null
                    ? (selectedJc.step_progress.find(s => s.step_number === stageNum)?.quantity_processed ?? 0)
                    : 0;
                  const isFullyDone = !!selectedJc && stageNum != null
                    && selectedJc.quantity_original > 0
                    && processedForStage >= selectedJc.quantity_original;
                  const multipleButNoneSelected = jcs.length > 1 && !selectedJcId;
                  // Persisted job_work_id without a matching JC in the (non-cancelled) list — show greyed but selectable.
                  const showUnavailable = !!selectedJcId && !selectedJc;
                  const containerCls = `mt-1 p-3 rounded-lg border ${
                    multipleButNoneSelected
                      ? 'bg-amber-50 border-amber-300'
                      : 'bg-blue-50 border-blue-200'
                  }`;
                  return (
                    <tr key={`jc-${index}`} className="bg-blue-50/30 border-b border-blue-100">
                      <td />
                      <td colSpan={12} className="px-3 py-2">
                        <div className={containerCls}>
                          <div className="flex items-baseline justify-between gap-3 mb-2">
                            <p className="text-xs font-semibold text-blue-700">Linked Job Card</p>
                            {multipleButNoneSelected && (
                              <span className="text-[11px] text-amber-700 font-medium">No JC selected</span>
                            )}
                          </div>
                          {jcs.length === 0 ? (
                            <p className="text-xs text-slate-500">
                              No Job Cards exist for this item — line will save without a JC link.
                            </p>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {jcs.map((jc) => {
                                const isSelected = jc.id === selectedJcId;
                                const isCompleted = jc.status === "completed";
                                const baseCls = "text-xs px-2.5 py-1 rounded-full border font-medium transition-colors";
                                const cls = isSelected
                                  ? `${baseCls} bg-blue-600 text-white border-blue-600`
                                  : isCompleted
                                  ? `${baseCls} bg-slate-50 text-slate-500 border-slate-200 opacity-60 hover:opacity-100`
                                  : `${baseCls} bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100`;
                                return (
                                  <button
                                    key={jc.id}
                                    type="button"
                                    onClick={() => pickJobCard(index, jc)}
                                    className={cls}
                                    title={`Created ${new Date(jc.created_at).toLocaleDateString('en-IN')}`}
                                  >
                                    <span className="font-mono">{jc.jc_number}</span>
                                    <span className="ml-1 text-[10px] opacity-80">· {jc.status.replace(/_/g, ' ')}</span>
                                    <span className="ml-1 text-[10px] opacity-80">· {jc.quantity_original}</span>
                                  </button>
                                );
                              })}
                              {showUnavailable && (
                                <button
                                  type="button"
                                  onClick={() => pickJobCard(index, null)}
                                  className="text-xs px-2.5 py-1 rounded-full border font-medium bg-slate-50 text-slate-400 border-slate-200 opacity-60"
                                  title="The previously linked JC is no longer available (deleted or cancelled)"
                                >
                                  <span className="font-mono">{line.job_work_number || '—'}</span>
                                  <span className="ml-1 text-[10px]">(unavailable)</span>
                                </button>
                              )}
                            </div>
                          )}
                          {selectedJc && selectedJc.step_progress.length > 0 && (
                            <div className="mt-2 space-y-0.5">
                              {selectedJc.step_progress.map(sp => (
                                <p key={sp.step_number} className="text-xs text-slate-500">
                                  Stage {sp.step_number}: {sp.quantity_processed} of {selectedJc.quantity_original} processed, {Math.max(0, selectedJc.quantity_original - sp.quantity_processed)} pending
                                </p>
                              ))}
                            </div>
                          )}
                          {isFullyDone && (
                            <p className="mt-2 text-xs text-amber-700 font-medium">
                              ⚠️ Stage {stageNum} is fully processed (all {selectedJc!.quantity_original} units done). Raising another DC implies rework — please confirm.
                            </p>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })()}
                {/* New stage-ledger model — job card + stage picker, fully separate
                    from the legacy job_work_id block above. Renders nothing (no
                    row at all) when the line's item has no open (non-legacy)
                    job cards — JobCardLinePicker returns its own <tr> or null. */}
                <JobCardLinePicker
                  key={`new-jc-${index}`}
                  itemId={item.item_id ?? itemIdByIndex.get(index) ?? null}
                  jobCardId={lineNewJobCardId.get(index) ?? null}
                  stepNumber={lineNewStepNumber.get(index) ?? null}
                  onChange={(jobCardId, stepNumber) => {
                    setLineNewJobCardId(prev => {
                      const m = new Map(prev);
                      if (jobCardId) m.set(index, jobCardId); else m.delete(index);
                      return m;
                    });
                    setLineNewStepNumber(prev => {
                      const m = new Map(prev);
                      if (stepNumber != null) m.set(index, stepNumber); else m.delete(index);
                      return m;
                    });
                  }}
                />
                {/* Backward path — reason for reducing an already-issued job-card
                    line's quantity (rpc_update_dc_line_qty requires it server-side
                    too; this just gives a line-specific prompt instead of a raw
                    RPC exception). Only ever shown when editing an issued DC. */}
                {isEdit && (existingDC as any)?.status === 'issued' && lineNewJobCardId.get(index)
                  && lineOriginalJobCardQty.get(index) != null
                  && (Number(item.quantity) || 0) < (lineOriginalJobCardQty.get(index) as number) && (
                  <tr key={`qty-reason-${index}`}>
                    <td />
                    <td colSpan={12} className="px-3 py-2">
                      <div className="p-2 bg-amber-50 border border-amber-200 rounded text-xs space-y-1.5">
                        <Label className="text-[11px] font-semibold text-amber-800 uppercase tracking-wide">
                          Reason for reducing quantity ({lineOriginalJobCardQty.get(index)} → {Number(item.quantity) || 0}) *
                        </Label>
                        <Textarea
                          className="text-sm bg-white"
                          rows={2}
                          value={lineQtyChangeReason.get(index) ?? ""}
                          onChange={(e) => setLineQtyChangeReason(prev => { const m = new Map(prev); m.set(index, e.target.value); return m; })}
                          placeholder="Required — why is this job-work line's quantity being reduced?"
                        />
                      </div>
                    </td>
                  </tr>
                )}
                {/* Jig alerts — fire whenever the line's drawing matches a jig.
                  *
                  * The earlier `MACHINING_PROCESS_CODES` gate that suppressed alerts
                  * unless a machining-type processing stage was selected has been
                  * removed: jig_master.associated_process is unpopulated for every
                  * jig in the live data, so we have no reliable way to narrow
                  * "which jigs apply to which stage". A jig existing for a drawing
                  * is itself the operator-relevant signal — show it.
                  *
                  * Save-time enforcement (lines 813-828) still requires every
                  * amber checkbox to be ticked before status==='issued', so the
                  * gate against accidental no-jig dispatch remains in place.
                  */}
                {(() => {
                  const allJigs = lineJigs.get(index) ?? [];
                  if (allJigs.length === 0) return null;

                  const notReadyJigs = allJigs.filter(j => j.status === "to_be_made");
                  const okJigs = allJigs.filter(j => j.status === "ok" || j.status === "in_progress");
                  const checked = lineJigsChecked.get(index) ?? [];

                  return (
                    <>
                      {notReadyJigs.length > 0 && (
                        <tr key={`jigs-notready-${index}`} className="bg-red-50/30 border-b border-red-100">
                          <td />
                          <td colSpan={12} className="px-3 py-2">
                            <div className="p-3 bg-red-50 border border-red-300 rounded-lg">
                              <p className="text-xs font-semibold text-red-700 mb-1.5 flex items-center gap-1">
                                <AlertTriangle className="h-3.5 w-3.5" /> Jig Not Ready — Do Not Dispatch
                              </p>
                              {notReadyJigs.map(jig => (
                                <p key={jig.id} className="text-xs text-red-800">
                                  ⚠ Jig <strong>{jig.jig_number}</strong>
                                  {jig.associated_process ? ` for ${jig.associated_process}` : ""}
                                  {" "}is NOT YET READY. Do not dispatch until jig is available.
                                </p>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                      {okJigs.length > 0 && (() => {
                        const anyUnchecked = okJigs.some(j => !checked.includes(j.id));
                        return (
                        <tr key={`jigs-ok-${index}`} className={anyUnchecked ? "bg-red-50/40 border-b border-red-100" : "bg-amber-100/40 border-b border-amber-200"}>
                          <td />
                          <td colSpan={12} className="px-3 py-2">
                            <div className={`mt-1 p-3 rounded-lg border-2 ring-1 ${anyUnchecked ? "bg-red-50 border-red-400 ring-red-300" : "bg-amber-100 border-amber-400 ring-amber-300"}`}>
                              <p className={`text-sm font-bold mb-2 flex items-center gap-1.5 ${anyUnchecked ? "text-red-700" : "text-amber-800"}`}>
                                <Wrench className="h-4 w-4" /> JIG REQUIRED — send with this component
                              </p>
                              <div className="space-y-1.5">
                                {okJigs.map(jig => {
                                  const isChecked = checked.includes(jig.id);
                                  return (
                                  <label key={jig.id} className="flex items-center gap-2 text-sm cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={isChecked}
                                      onChange={(e) => toggleJigCheck(index, jig.id, e.target.checked)}
                                      className="h-4 w-4 rounded"
                                    />
                                    <span className={isChecked ? "font-medium text-amber-900" : "font-semibold text-red-700"}>
                                      {jig.jig_number}
                                      {jig.associated_process ? ` — ${jig.associated_process}` : ""}
                                    </span>
                                    <span className={`text-xs font-semibold ${isChecked ? "text-green-700" : "text-red-600"}`}>
                                      {isChecked ? "✓ included" : "⚠ NOT included — confirm"}
                                    </span>
                                  </label>
                                  );
                                })}
                              </div>
                            </div>
                          </td>
                        </tr>
                        );
                      })()}
                    </>
                  );
                })()}
                {/* Manual "Jigs sent" note — independent of the Jig Master checklist
                    above (which only appears when the drawing has a registered jig).
                    Most drawings don't, so this free-text field is the only way most
                    job-work DC lines ever get dc_line_items.jigs_sent populated. */}
                {isJobWorkDC && (
                  <tr key={`jigs-manual-${index}`}>
                    <td />
                    <td colSpan={12} className="px-3 py-1.5">
                      <label className="flex items-center gap-2 text-xs text-slate-500">
                        <span className="shrink-0">Jigs sent (optional)</span>
                        <Input
                          value={typeof item.jigs_sent === "string" ? item.jigs_sent : ""}
                          onChange={(e) => updateLineItem(index, "jigs_sent", e.target.value)}
                          placeholder="e.g. JIG-12, JIG-14"
                          className="h-7 text-xs max-w-xs"
                        />
                      </label>
                    </td>
                  </tr>
                )}
                {/* Mould alert */}
                {(lineMouldItems.get(index)?.length ?? 0) > 0 && (
                  <tr key={`mould-${index}`} className="bg-amber-50/40 border-b border-amber-100">
                    <td />
                    <td colSpan={12} className="px-3 py-2">
                      <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg space-y-2">
                        {(lineMouldItems.get(index) ?? []).map((mould) => (
                          <div key={mould.id} className="flex items-start gap-2">
                            <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0 mt-0.5" />
                            <p className="text-xs text-amber-800 font-medium">
                              {mould.alert_message
                                ? mould.alert_message
                                : `Mould required — Confirm mould is at ${mould.vendor_name} before dispatching raw material for this item.`}
                            </p>
                          </div>
                        ))}
                        <label className="flex items-center gap-2 text-xs cursor-pointer font-medium text-amber-900">
                          <input
                            type="checkbox"
                            checked={lineMouldAcknowledged.get(index) ?? false}
                            onChange={(e) => {
                              setLineMouldAcknowledged(prev => {
                                const m = new Map(prev);
                                m.set(index, e.target.checked);
                                return m;
                              });
                            }}
                            className="rounded border-amber-400"
                          />
                          I confirm mould is at vendor
                        </label>
                      </div>
                    </td>
                  </tr>
                )}
                {/* Change 4: Collapsible full processing route (all stages, read-only) */}
                {(lineAllRoutes.get(index)?.length ?? 0) > 0 && (
                  <tr key={`allroute-${index}`} className="border-b border-slate-100">
                    <td />
                    <td colSpan={12} className="px-3 py-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setLineRouteExpanded(prev => {
                            const m = new Map(prev);
                            m.set(index, !prev.get(index));
                            return m;
                          })
                        }
                        className="text-xs text-blue-600 hover:text-blue-800 font-medium flex items-center gap-1 py-0.5"
                      >
                        <span>{lineRouteExpanded.get(index) ? "▾" : "▸"}</span>
                        View Processing Route ({lineAllRoutes.get(index)?.length} stages)
                      </button>
                      {lineRouteExpanded.get(index) && (
                        <div className="mt-2 mb-1 space-y-1 pl-1">
                          {(lineAllRoutes.get(index) ?? []).map(stage => {
                            const isSelected = lineSelectedStageId.get(index) === stage.id;
                            return (
                              <div
                                key={stage.id}
                                className={`flex items-center gap-2 text-xs py-1 px-2 rounded transition-colors ${
                                  isSelected
                                    ? "bg-blue-100 text-blue-800 font-medium"
                                    : "text-slate-600 hover:bg-slate-50"
                                }`}
                              >
                                <span className="font-mono w-5 text-right shrink-0 text-slate-400">
                                  {stage.stage_number}.
                                </span>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 ${
                                    stage.stage_type === "external"
                                      ? "bg-blue-100 text-blue-700"
                                      : "bg-slate-100 text-slate-500"
                                  }`}
                                >
                                  {stage.stage_type === "external" ? "Ext" : "Int"}
                                </span>
                                <span className="flex-1 truncate">{stage.process_name}</span>
                                {isSelected && (
                                  <span className="text-blue-500 text-[10px] shrink-0">← this DC</span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </td>
                  </tr>
                )}
                {/* Stock warning row */}
                {(() => {
                  const stock = lineItemStock.get(index);
                  const qty = item.quantity || 0;
                  if (stock === undefined || qty <= stock) return null;
                  return (
                    <tr key={`stock-warn-${index}`} className="bg-amber-50/60">
                      <td />
                      <td colSpan={12} className="px-3 pb-2">
                        <p className="text-xs text-amber-700 flex items-center gap-1.5">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          Available to send: {stock} {item.unit || "NOS"} (Store + awaiting next process). You are issuing {qty} {item.unit || "NOS"}. Stock will go negative after this DC is issued. Please verify before proceeding.
                        </p>
                      </td>
                    </tr>
                  );
                })()}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>

        <button
          onClick={addLineItem}
          className="w-full h-10 border-t border-dashed border-border text-sm text-muted-foreground hover:text-foreground hover:bg-slate-50 transition-colors flex items-center justify-center gap-1"
        >
          <Plus className="h-4 w-4" /> Add Line Item
        </button>
      </div>

      {/* New layout only (?newux=on): read-only "where these items are now". Off by default. */}
      {newUx && (
        <SafePanel name="where these items are">
          <DcItemsWherePanel itemIds={lineItems.map((li, i) => li.item_id ?? itemIdByIndex.get(i) ?? null)} />
        </SafePanel>
      )}

      {/* Totals & Footer */}
      <div className="paper-card">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Left - Notes & Signatures */}
          <div className="space-y-4">
            <div>
              <Label className="text-sm font-medium text-slate-700">Special Instructions</Label>
              <Textarea value={specialInstructions} onChange={(e) => setSpecialInstructions(e.target.value)} className="mt-1" rows={2} />
            </div>
            <div>
              <Label className="text-sm font-medium text-slate-700">Internal Remarks</Label>
              <Textarea value={internalRemarks} onChange={(e) => setInternalRemarks(e.target.value)} className="mt-1" rows={2} />
              <p className="text-[10px] text-muted-foreground mt-1">Not printed on document</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label className="text-sm font-medium text-slate-700">Prepared By</Label>
                <Input value={preparedBy} onChange={(e) => setPreparedBy(e.target.value)} className="mt-1" placeholder="Name" />
              </div>
              <div>
                <Label className="text-sm font-medium text-slate-700">Checked By</Label>
                <Input value={checkedBy} onChange={(e) => setCheckedBy(e.target.value)} className="mt-1" placeholder="Name" />
              </div>
            </div>

            {isReturnable && (
              <div className="bg-primary/5 border border-primary/20 rounded-lg p-4 text-sm space-y-1">
                <p className="font-medium text-primary">
                  {dcType === "returnable" ? "RETURNABLE DELIVERY CHALLAN"
                    : dcType === "job_work_out" ? "JOB WORK CHALLAN — RULE 45"
                    : dcType === "loan_borrow" ? "LOAN / BORROW CHALLAN"
                    : "JOB WORK CHALLAN (SEC 143)"}
                </p>
                <p className="text-xs text-muted-foreground font-medium">
                  NOT FOR SALE
                  {dcType === "job_work_143" ? " — JOB WORK ONLY" : ""}
                  {dcType === "job_work_out" ? " — RETURN WITHIN 1 YEAR" : ""}
                </p>
              </div>
            )}
          </div>

          {/* Right - Totals */}
          <div className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Sub Total</span>
              <span className="font-mono tabular-nums font-medium">
                {currencySymbol}{new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(subTotal)}
              </span>
            </div>
            {!isForeignParty && (
              <div className="flex justify-between items-center">
                <span className="text-muted-foreground flex items-center gap-1">
                  GST Rate
                  <Select value={String(gstRate)} onValueChange={(v) => setGstRate(Number(v))}>
                    <SelectTrigger className="h-7 w-[80px] text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {[0, 5, 12, 18, 28].map((r) => (
                        <SelectItem key={r} value={String(r)}>{r}%</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </span>
              </div>
            )}
            {isForeignParty ? (
              <div className="text-xs text-blue-600 dark:text-blue-400 italic">No tax applicable for foreign party</div>
            ) : isJobWork143 ? (
              <div className="text-xs text-blue-600 italic">No GST — Sec 143 Job Work</div>
            ) : gstType === 'cgst_sgst' ? (
              <>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">CGST @ {gstRate / 2}%</span>
                  <span className="font-mono tabular-nums">{formatCurrency(taxResult.cgst)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">SGST @ {gstRate / 2}%</span>
                  <span className="font-mono tabular-nums">{formatCurrency(taxResult.sgst)}</span>
                </div>
              </>
            ) : (
              <div className="flex justify-between">
                <span className="text-muted-foreground">IGST @ {gstRate}%</span>
                <span className="font-mono tabular-nums">{formatCurrency(taxResult.igst)}</span>
              </div>
            )}
            <div className="border-t border-border my-1" />
            <div className="flex justify-between text-base font-bold">
              <span>Grand Total</span>
              <span className="font-mono tabular-nums text-primary">
                {currencySymbol}{new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(isForeignParty ? subTotal : grandTotal)}
              </span>
            </div>
            {isForeignParty && exchangeRate > 0 && (
              <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>≈ INR Equivalent</span>
                <span className="font-mono tabular-nums">₹{new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(subTotal * exchangeRate)}</span>
              </div>
            )}
            {!isForeignParty && (
              <div className="bg-muted/50 rounded p-2 text-xs text-muted-foreground">
                {amountInWords(grandTotal)}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Sticky Action Bar */}
      <div className="fixed bottom-0 left-0 right-0 bg-card border-t border-border p-3 flex justify-end gap-2 z-40">
        <Button variant="outline" onClick={() => { sessionStorage.removeItem(DRAFT_KEY); navigate("/delivery-challans"); }}>Cancel</Button>
        {isEdit ? (
          <Button onClick={() => handleSave("pending_approval")} disabled={saveMutation.isPending} className="active:scale-[0.98] transition-transform">
            {saveMutation.isPending ? "Saving…" : "Save & Submit for Approval →"}
          </Button>
        ) : isInwardTeam ? (
          <Button onClick={() => handleSave("pending_approval")} disabled={saveMutation.isPending} className="active:scale-[0.98] transition-transform">
            Submit for Approval →
          </Button>
        ) : (
          <>
            <Button variant="outline" onClick={() => handleSave("draft")} disabled={saveMutation.isPending}>
              Save as Draft
            </Button>
            <Button onClick={() => handleSave("issued")} disabled={saveMutation.isPending} className="active:scale-[0.98] transition-transform">
              Issue DC →
            </Button>
          </>
        )}
      </div>

      {/* Success Dialog */}
      <Dialog open={successDialogOpen} onOpenChange={setSuccessDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>DC Issued Successfully! 🎉</DialogTitle>
            <DialogDescription>DC / Job Work Order {dcNumber} has been issued.</DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col sm:flex-row gap-2">
            <Button variant="outline" onClick={() => navigate(`/delivery-challans/${savedDCId}`)}>View DC</Button>
            {isJobWorkDC && (
              <Button variant="outline" onClick={() => setJcDialogOpen(true)}>Create Job Cards →</Button>
            )}
            <Button onClick={() => { setSuccessDialogOpen(false); navigate("/delivery-challans/new"); }}>Create Another</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Job Cards Creation Dialog */}
      <JobCardCreationDialog
        open={jcDialogOpen}
        onOpenChange={setJcDialogOpen}
        dcId={savedDCId || ""}
        dcNumber={dcNumber}
        lineItems={lineItems}
        partyId={partyId}
        partyName={selectedParty?.name ?? null}
        itemIdByIndex={itemIdByIndex}
      />
    </div>
  );
}
