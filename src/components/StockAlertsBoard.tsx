import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { RefreshCw, Download } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { formatNumber } from "@/lib/gst-utils";
import { buildReorderGroupedWorkbook, downloadWorkbook, exportToExcel, type ExportColumn } from "@/lib/export-utils";
import { groupAlertsBySubAssembly } from "@/lib/reorder-grouped-export";
import { fetchBomStructure } from "@/lib/stock-period-scope";
import { fetchCompanySettings } from "@/lib/settings-api";
import { nowStampIST, todayIST } from "@/lib/date-ist";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { fetchItems } from "@/lib/items-api";
import { fetchBomVariants } from "@/lib/bom-api";
import { createAssemblyWorkOrder } from "@/lib/production-api";
import { UserQtyFields, useBomUserQtyLines, userQtyError, toUserQtys, type UserQtyValues } from "@/components/UserQtyFields";
import { useFeatureFlag } from "@/hooks/useFeatureFlag";
import { fetchItemFlows } from "@/lib/item-flow-api";
import { ItemFlowTrack } from "@/components/ItemFlowTrack";
import { ItemFlowPanel } from "@/components/ItemFlowPanel";
import { StockAlertsFlowView } from "@/components/StockAlertsFlowView";
import { SafePanel } from "@/components/SafePanel";
import { CategoryTags } from "@/components/CategoryTags";
import {
  PROCUREMENT_CODES,
  PROCUREMENT_INFO,
  categoryShort,
  matchesCategory,
  normalizeCategory,
  type CategoryFilter,
  type ProcurementCode,
} from "@/lib/procurement-category";

// ─── Types ────────────────────────────────────────────────────────────────────

type AlertSeverity = "negative" | "zero" | "low" | "covered_by_po";

interface StockAlertBoardRow {
  id: string;
  item_code: string;
  item_name: string;
  item_type: string;
  current_stock: number;
  min_stock: number;
  aimed_stock: number;
  shortage: number;
  actionedWith: "PO" | "WO" | null;
  po_numbers: string;   // distinct matched open-PO numbers, comma-joined ("" if none)
  // stock_alerts view fields (Sep 2026). View rows carry these directly; the
  // items-table fallback path (view unavailable) approximates them locally —
  // see fetchStockAlertBoard.
  severity: AlertSeverity;
  on_order_qty: number;
  net_shortage: number;
  suggested_reorder_qty: number;
  // items.procurement_category (Dec 2026) — how the item is sourced, route
  // order. Display and filter only; [] when not set.
  procurement_category: ProcurementCode[];
}

interface WoFormState {
  item_id: string;
  item_code: string;
  item_description: string;
  quantity_to_build: number;
  bom_variant_id: string;
  planned_date: string;
  work_order_ref: string;
  notes: string;
}

const defaultWoForm: WoFormState = {
  item_id: "",
  item_code: "",
  item_description: "",
  quantity_to_build: 1,
  bom_variant_id: "",
  planned_date: "",
  work_order_ref: "",
  notes: "",
};

// ─── Data fetching ────────────────────────────────────────────────────────────

async function fetchStockAlertBoard(companyId: string): Promise<{ rows: StockAlertBoardRow[]; atMaxStockCount: number }> {
  // Try stock_alerts view first (columns: id, item_code, description,
  // item_type, effective_stock, min_stock, shortage, company_id).
  // View exposes company_id but does NOT self-isolate — filter required.
  const { data: viewData, error: viewError } = await (supabase as any)
    .from("stock_alerts")
    .select("*")
    .eq("company_id", companyId)
    .neq("item_type", "service")
    .neq("item_type", "finished_good")
    .neq("item_type", "asset");

  let rawRows: any[] = [];
  let aimMap = new Map<string, number>();

  if (!viewError && viewData && viewData.length > 0) {
    rawRows = viewData;
    // Supplemental fetch for aimed_stock (not in view)
    if (rawRows.length > 0) {
      const { data: aimData } = await (supabase as any)
        .from("items")
        .select("id, aimed_stock")
        .eq("company_id", companyId)
        .in("id", rawRows.map((r: any) => r.id));
      (aimData ?? []).forEach((r: any) => aimMap.set(r.id, r.aimed_stock ?? 0));
    }
  } else {
    // Fallback: items table direct query filtered by companyId prop (no hardcoded ID)
    const { data: itemsData, error: itemsError } = await (supabase as any)
      .from("items")
      .select("id, item_code, description, item_type, stock_free, min_stock, aimed_stock, procurement_category")
      .eq("company_id", companyId)
      .neq("item_type", "service")
      .neq("item_type", "finished_good")
      .neq("item_type", "asset")
      .gt("min_stock", 0);

    if (itemsError) throw itemsError;

    rawRows = (itemsData ?? [])
      .filter((i: any) => (i.stock_free ?? 0) < (i.min_stock ?? 0))
      .map((i: any) => {
        const stockFree = i.stock_free ?? 0;
        const aimed = i.aimed_stock ?? 0;
        const shortage = Math.max(0, (i.min_stock ?? 0) - stockFree);
        // Fallback-only approximation (view unavailable): the view's own
        // severity/on_order_qty/net_shortage/suggested_reorder_qty aren't
        // available here. on_order_qty stays 0 for now — the PO-detection
        // pass below fills it in, and also promotes severity to
        // 'covered_by_po' once open-PO matches are known.
        return {
          ...i,
          effective_stock: stockFree,
          shortage,
          severity: (stockFree < 0 ? "negative" : stockFree === 0 ? "zero" : "low") as AlertSeverity,
          on_order_qty: 0,
          net_shortage: shortage,
          suggested_reorder_qty: aimed > 0 ? Math.max(0, aimed - stockFree) : shortage,
        };
      });
    (itemsData ?? []).forEach((i: any) => aimMap.set(i.id, i.aimed_stock ?? 0));
  }

  // At-max-stock count: items where aimed_stock > 0 and stock_free >= aimed_stock.
  // PostgREST filters compare a column to a supplied value, never to another
  // column — .filter("stock_free", "gte", "aimed_stock") sent stock_free=gte.
  // aimed_stock, which PostgREST tried (and failed, HTTP 400) to parse
  // "aimed_stock" as a numeric literal. The error was never checked, so this
  // silently returned atMaxStockCount ?? 0 = 0 on every load. Fetch the
  // (typically small) aimed_stock>0 subset and compare client-side instead.
  // Paginated per the .range() convention used elsewhere (items-api.ts
  // fetchStockStatus) since this is a new query — not the already-parked
  // stock-alerts fallback pagination gap noted in
  // STOCK_LIFECYCLE_GOVERNANCE.md §6/§7.
  let atMaxStockCount = 0;
  {
    const PAGE = 1000;
    const MAX_PAGES = 20;
    for (let page = 0; page < MAX_PAGES; page++) {
      const from = page * PAGE;
      const { data: aimedPage, error: aimedErr } = await (supabase as any)
        .from("items")
        .select("id, stock_free, aimed_stock")
        .eq("company_id", companyId)
        .eq("status", "active")
        .gt("aimed_stock", 0)
        .range(from, from + PAGE - 1);
      if (aimedErr) {
        console.error("[StockAlertsBoard] at-max-stock count query failed (non-fatal):", aimedErr);
        break;
      }
      const rows = (aimedPage ?? []) as any[];
      atMaxStockCount += rows.filter((r) => (r.stock_free ?? 0) >= (r.aimed_stock ?? 0)).length;
      if (rows.length < PAGE) break;
    }
  }

  if (rawRows.length === 0) return { rows: [], atMaxStockCount };

  const itemIds = rawRows.map((r: any) => r.id);
  const itemCodeMap: Record<string, string> = {};
  rawRows.forEach((r: any) => { itemCodeMap[r.id] = r.item_code ?? ""; });

  // ── PO detection (two-pass) ───────────────────────────────────────────────
  const { data: openPOs } = await (supabase as any)
    .from("purchase_orders")
    .select("id, po_number")
    .eq("company_id", companyId)
    .in("status", ["draft", "approved", "issued", "partially_received", "received_pending_store"]);

  const openPOIds = (openPOs ?? []).map((p: any) => p.id);
  const poNumberById = new Map<string, string>();
  (openPOs ?? []).forEach((p: any) => { if (p.id) poNumberById.set(p.id, p.po_number ?? ""); });

  let itemsWithPO = new Set<string>();
  // item_id → distinct matched open-PO numbers (an item can sit on several POs)
  const poNumbersByItem = new Map<string, Set<string>>();
  const addPoNumber = (itemId: string, poId: string | null) => {
    const num = poId ? (poNumberById.get(poId) ?? "") : "";
    if (!num) return;
    if (!poNumbersByItem.has(itemId)) poNumbersByItem.set(itemId, new Set<string>());
    poNumbersByItem.get(itemId)!.add(num);
  };
  // item_id → summed pending (not-yet-received) qty across matched open-PO
  // lines. Only used as the on_order_qty fallback when a row doesn't already
  // carry one from the stock_alerts view.
  const poQtyByItem = new Map<string, number>();
  const addPoQty = (itemId: string, line: any) => {
    const pending = line.pending_quantity != null
      ? Number(line.pending_quantity) || 0
      : Math.max(0, (Number(line.quantity) || 0) - (Number(line.received_quantity) || 0));
    poQtyByItem.set(itemId, (poQtyByItem.get(itemId) ?? 0) + pending);
  };

  if (openPOIds.length > 0) {
    // Pass 1: match by item_id FK (populated for newer POs)
    const { data: poLinesById } = await (supabase as any)
      .from("po_line_items")
      .select("item_id, description, po_id, quantity, received_quantity, pending_quantity")
      .in("po_id", openPOIds);

    const validLines = (poLinesById ?? []).filter((l: any) => l.po_id && openPOIds.includes(l.po_id));

    // Items matched by item_id
    validLines
      .filter((l: any) => l.item_id && itemIds.includes(l.item_id))
      .forEach((l: any) => { itemsWithPO.add(l.item_id); addPoNumber(l.item_id, l.po_id); addPoQty(l.item_id, l); });

    // Pass 2: description ILIKE fallback for items not yet matched by item_id
    const unmatchedIds = itemIds.filter((id) => !itemsWithPO.has(id));
    if (unmatchedIds.length > 0) {
      validLines
        .filter((l: any) => l.description)
        .forEach((l: any) => {
          const desc = (l.description as string).toLowerCase();
          unmatchedIds.forEach((id) => {
            const code = (itemCodeMap[id] ?? "").toLowerCase();
            if (code && desc.includes(code)) {
              itemsWithPO.add(id);
              addPoNumber(id, l.po_id);
              addPoQty(id, l);
            }
          });
        });
    }
  }

  // ── Work-order detection for sub-assemblies ───────────────────────────────
  const subAssemblyIds = itemIds.filter(
    (id) => rawRows.find((r: any) => r.id === id)?.item_type === "sub_assembly"
  );
  let itemsWithWO = new Set<string>();

  if (subAssemblyIds.length > 0) {
    const { data: openWOs } = await (supabase as any)
      .from("assembly_work_orders")
      .select("item_id")
      .eq("company_id", companyId)
      .in("item_id", subAssemblyIds)
      .not("status", "in", '("complete","cancelled")');

    (openWOs ?? [])
      .filter((w: any) => w.item_id)
      .forEach((w: any) => itemsWithWO.add(w.item_id));
  }

  // Normalise columns (view: description/effective_stock; items: description/stock_free)
  const enriched: StockAlertBoardRow[] = rawRows
    .map((r: any) => {
      const stock = r.effective_stock ?? r.stock_free ?? 0;
      const minStock = r.min_stock ?? 0;
      const shortage = r.shortage ?? Math.max(0, minStock - stock);
      const aimed = aimMap.get(r.id) ?? r.aimed_stock ?? 0;
      return {
        id: r.id,
        item_code: r.item_code ?? "",
        item_name: r.item_name ?? r.description ?? r.item_code ?? "—",
        item_type: r.item_type ?? "",
        current_stock: stock,
        min_stock: minStock,
        aimed_stock: aimed,
        shortage,
        actionedWith: itemsWithPO.has(r.id) ? "PO" : itemsWithWO.has(r.id) ? "WO" : null,
        po_numbers: Array.from(poNumbersByItem.get(r.id) ?? []).sort().join(", "),
        // The view's own severity is authoritative when present — never
        // recomputed here. The items-table fallback path has no such column,
        // so derive one locally: PO-covered wins over the raw stock-level
        // read, matching the view's own precedence.
        severity: (r.severity ?? (itemsWithPO.has(r.id) ? "covered_by_po" : (stock < 0 ? "negative" : stock === 0 ? "zero" : "low"))) as AlertSeverity,
        on_order_qty: r.on_order_qty ?? poQtyByItem.get(r.id) ?? 0,
        net_shortage: r.net_shortage ?? shortage,
        suggested_reorder_qty: r.suggested_reorder_qty ?? (aimed > 0 ? Math.max(0, aimed - stock) : shortage),
        procurement_category: normalizeCategory(r.procurement_category),
      };
    })
    // Suppress items already at or above aimed stock
    .filter((r) => !(r.aimed_stock > 0 && r.current_stock >= r.aimed_stock));

  // Group by severity (negative worst, then zero, then low), covered_by_po
  // last since the board renders it muted/collapsed; shortage descending
  // within each group.
  const SEVERITY_RANK: Record<AlertSeverity, number> = { negative: 0, zero: 1, low: 2, covered_by_po: 3 };
  const sorted = enriched.sort((a, b) => {
    const rankDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (rankDiff !== 0) return rankDiff;
    return b.shortage - a.shortage;
  });
  return { rows: sorted, atMaxStockCount: atMaxStockCount ?? 0 };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const ITEM_TYPE_LABELS: Record<string, string> = {
  raw_material: "Raw Material",
  component:    "Component",
  bought_out:   "Bought Out",
  sub_assembly: "Sub-Assembly",
  asset:        "Asset",
};

function itemTypeBadge(type: string) {
  const label = ITEM_TYPE_LABELS[type] ?? type;
  const clsMap: Record<string, string> = {
    raw_material: "bg-blue-50 text-blue-700 border-blue-200",
    component:    "bg-purple-50 text-purple-700 border-purple-200",
    bought_out:   "bg-teal-50 text-teal-700 border-teal-200",
    sub_assembly: "bg-amber-50 text-amber-700 border-amber-200",
    asset:        "bg-red-50 text-red-700 border-red-200",
  };
  return { label, className: clsMap[type] ?? "bg-slate-50 text-slate-700 border-slate-200" };
}

const SEVERITY_LABELS: Record<AlertSeverity, string> = {
  negative: "Count Required",
  zero: "Zero Stock",
  low: "Low Stock",
  covered_by_po: "Covered by PO",
};

function severityBadge(severity: AlertSeverity) {
  const clsMap: Record<AlertSeverity, string> = {
    // Distinct from the other severities: negative stock_free means the book
    // and the shelf disagree — this needs a physical count, not a reorder.
    negative: "bg-red-600 text-white border-red-700 font-bold",
    zero: "bg-red-50 text-red-700 border-red-200",
    low: "bg-amber-50 text-amber-700 border-amber-200",
    covered_by_po: "bg-slate-100 text-slate-500 border-slate-200",
  };
  return { label: SEVERITY_LABELS[severity], className: clsMap[severity] };
}

function needsPO(type: string) {
  return ["raw_material", "component", "bought_out"].includes(type);
}

function needsProduction(type: string) {
  return type === "sub_assembly";
}

// ─── Glow-box card style ──────────────────────────────────────────────────────

function glowBox(r: number, g: number, b: number, dark: boolean) {
  if (dark) {
    return {
      background: "#0A0F1C",
      backgroundImage: [
        `radial-gradient(140% 90% at 100% 100%, rgba(${r},${g},${b},0.22), transparent 55%)`,
        "linear-gradient(180deg, rgba(255,255,255,0.025), transparent 30%)",
      ].join(", "),
      boxShadow: "0 1px 0 rgba(255,255,255,0.05) inset, 0 10px 30px -12px rgba(0,0,0,0.6)",
      border: "1px solid rgba(255,255,255,0.06)",
    };
  }
  return {
    background: "white",
    backgroundImage: [
      `radial-gradient(140% 90% at 100% 100%, rgba(${r},${g},${b},0.10), transparent 55%)`,
      `linear-gradient(180deg, rgba(${r},${g},${b},0.04), transparent 30%)`,
    ].join(", "),
    boxShadow: `0 1px 3px rgba(0,0,0,0.08), 0 4px 16px -4px rgba(${r},${g},${b},0.15)`,
    border: "1px solid rgba(148,163,184,0.8)",
  };
}

// ─── Component ────────────────────────────────────────────────────────────────

interface Props {
  companyId: string;
  /** When true, removes the max-h-80 cap so all rows are visible (for dedicated page) */
  fullHeight?: boolean;
}

export function StockAlertsBoard({ companyId, fullHeight = false }: Props) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [isDark, setIsDark] = useState(() => document.documentElement.classList.contains('dark'));
  useEffect(() => {
    const obs = new MutationObserver(() =>
      setIsDark(document.documentElement.classList.contains('dark'))
    );
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);
  const queryClient = useQueryClient();

  // Work order dialog state
  const [woDialogOpen, setWoDialogOpen] = useState(false);
  const [woForm, setWoForm] = useState<WoFormState>(defaultWoForm);
  // User-entered qty lines (e.g. vacuum bottles) — no defaults, always typed in.
  const [userQtyValues, setUserQtyValues] = useState<UserQtyValues>({});

  // Filter state — dashboard defaults to "needs_action", full-height page defaults to "all"
  type FilterKey = "all" | "needs_action" | "po_raised" | "production_started";
  const [activeFilter, setActiveFilter] = useState<FilterKey>(fullHeight ? "all" : "needs_action");
  // 'covered_by_po' severity rows are collapsed by default within whichever
  // filter is active — this is a display fold, not a new filter, so it never
  // changes what the existing filter pills above (needs_action/po_raised/
  // production_started/all) match.
  const [showCoveredByPO, setShowCoveredByPO] = useState(false);
  // Procurement category filter — a second row of pills, combined with the
  // status filter above. Default "all" leaves the board exactly as before.
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");

  const { data: alertData, isLoading, refetch, isFetching, dataUpdatedAt } = useQuery({
    queryKey: ["stock-alerts-board", companyId],
    queryFn: () => fetchStockAlertBoard(companyId),
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    enabled: !!companyId,
  });
  const rows = alertData?.rows ?? [];
  const atMaxStockCount = alertData?.atMaxStockCount ?? 0;

  // ── Item flow (process-flow column) ───────────────────────────────────────
  // OFF by default. Only the full-height Reorder Alerts page can show it, and
  // only in a browser that switched it on (?itemflow=on / ?itemflow=off). The
  // dashboard copy of this board never reads the switch. Read-only: it adds
  // one display column and a side panel; no existing column, filter, action
  // or export changes. Keyed on dataUpdatedAt so Refresh reloads it too.
  const itemFlowFlag = useFeatureFlag("itemflow");
  const newUxFlag = useFeatureFlag("newux");
  const itemFlowOn = fullHeight && itemFlowFlag;
  // New layout (?newux=on / ?newux=off): the same alerts in four columns with
  // the route fixed on the right. Same rows, filters, actions and export; if
  // it ever fails to draw, the table below is shown instead.
  const newUxOn = fullHeight && newUxFlag;
  const [flowPanelRowId, setFlowPanelRowId] = useState<string | null>(null);
  const { data: flowData, isLoading: flowsLoading, error: flowsError } = useQuery({
    queryKey: ["item-flows", companyId, dataUpdatedAt],
    queryFn: () => fetchItemFlows(rows),
    enabled: itemFlowOn && !!companyId && rows.length > 0,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    retry: false,
    // Keep the last loaded flows on screen while Refresh reloads them.
    placeholderData: (previous) => previous,
  });
  const flowErrorText = flowsError ? (flowsError instanceof Error ? flowsError.message : String(flowsError)) : null;
  const flowPanelRow = flowPanelRowId ? rows.find((r) => r.id === flowPanelRowId) ?? null : null;
  const tableColCount = itemFlowOn ? 14 : 13;

  // Items for WO dialog dropdown (only fetched when dialog is open)
  const { data: itemsData } = useQuery({
    queryKey: ["items", "sub_assembly"],
    queryFn: () => fetchItems({ type: "sub_assembly", pageSize: 200 }),
    enabled: woDialogOpen,
  });
  const woItems = itemsData?.data ?? [];

  // BOM variants for selected item
  const { data: bomVariants = [] } = useQuery({
    queryKey: ["bom-variants", woForm.item_id],
    queryFn: () => fetchBomVariants(woForm.item_id),
    enabled: !!woForm.item_id,
  });

  const { data: userQtyLines = [], isLoading: userQtyLoading } = useBomUserQtyLines(
    woDialogOpen ? woForm.item_id || null : null,
    woForm.bom_variant_id || null,
  );
  const userQtyProblem = userQtyError(userQtyLines, userQtyValues);

  const createWOMutation = useMutation({
    mutationFn: () =>
      createAssemblyWorkOrder({
        awo_type: "sub_assembly",
        item_id: woForm.item_id,
        item_code: woForm.item_code,
        item_description: woForm.item_description,
        quantity_to_build: woForm.quantity_to_build,
        bom_variant_id: woForm.bom_variant_id || undefined,
        planned_date: woForm.planned_date || undefined,
        work_order_ref: woForm.work_order_ref || undefined,
        notes: woForm.notes || undefined,
        user_qtys: userQtyLines.length > 0 ? toUserQtys(userQtyLines, userQtyValues) : undefined,
      }),
    onSuccess: (newId) => {
      queryClient.invalidateQueries({ queryKey: ["awo", "sub_assembly"] });
      toast({ title: "Work order created", description: "Sub-assembly work order raised." });
      setWoDialogOpen(false);
      setWoForm(defaultWoForm);
      setUserQtyValues({});
      navigate(`/assembly-work-orders/${newId}`);
    },
    onError: (err: Error) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const openWoDialog = (row: StockAlertBoardRow) => {
    setUserQtyValues({});
    setWoForm({
      item_id: row.id,
      item_code: row.item_code,
      item_description: row.item_name,
      quantity_to_build: Math.max(1, Math.ceil(row.shortage)),
      bom_variant_id: "",
      planned_date: "",
      work_order_ref: "",
      notes: "",
    });
    setWoDialogOpen(true);
  };

  const closeWoDialog = () => {
    setWoDialogOpen(false);
    setWoForm(defaultWoForm);
    setUserQtyValues({});
  };

  const totalBelow         = rows.length;
  const needsPOCount       = rows.filter((r) => needsPO(r.item_type) && !r.actionedWith).length;
  const needsProdCount     = rows.filter((r) => needsProduction(r.item_type) && !r.actionedWith).length;
  const needsActionCount   = rows.filter((r) => !r.actionedWith).length;
  const poRaisedCount      = rows.filter((r) => r.actionedWith === "PO").length;
  const prodStartedCount   = rows.filter((r) => r.actionedWith === "WO").length;

  const statusRows = rows.filter((r) => {
    if (activeFilter === "needs_action")       return !r.actionedWith;
    if (activeFilter === "po_raised")          return r.actionedWith === "PO";
    if (activeFilter === "production_started") return r.actionedWith === "WO";
    return true; // "all"
  });
  const filteredRows = statusRows.filter((r) => matchesCategory(r.procurement_category, categoryFilter));
  // Category pill counts follow the status filter, so each number is what
  // the table shows when that pill is picked.
  const categoryCounts: Record<CategoryFilter, number> = {
    all: statusRows.length,
    none: statusRows.filter((r) => r.procurement_category.length === 0).length,
    ...(Object.fromEntries(
      PROCUREMENT_CODES.map((c) => [c, statusRows.filter((r) => r.procurement_category.includes(c)).length]),
    ) as Record<ProcurementCode, number>),
  };

  // 'covered_by_po' rows fold out of the main table into a collapsed section
  // below it (see showCoveredByPO), independent of which filter pill is active.
  const visibleRows = filteredRows.filter((r) => r.severity !== "covered_by_po");
  const coveredByPoRows = filteredRows.filter((r) => r.severity === "covered_by_po");

  // ── Export (reuses exportToExcel — no new dependency) ──────────────────────
  const statusLabel = (r: StockAlertBoardRow) =>
    r.actionedWith === "PO" ? "PO Raised" : r.actionedWith === "WO" ? "Production Started" : "Needs Action";

  const EXPORT_VIEWS: Record<string, { label: string; slug: string; rows: () => StockAlertBoardRow[] }> = {
    all:                { label: "All (below min)",     slug: "All",                rows: () => rows },
    needs_action:       { label: "Needs Action",        slug: "Needs_Action",       rows: () => rows.filter((r) => !r.actionedWith) },
    po_raised:          { label: "PO Raised",           slug: "PO_Raised",          rows: () => rows.filter((r) => r.actionedWith === "PO") },
    production_started: { label: "Production Started",   slug: "Production_Started", rows: () => rows.filter((r) => r.actionedWith === "WO") },
    current:            { label: "Current view",        slug: "Current_View",       rows: () => filteredRows },
  };

  const handleExport = (key: keyof typeof EXPORT_VIEWS) => {
    const view = EXPORT_VIEWS[key];
    const viewRows = view.rows();
    // "PO No." is a persistent column in every view (mirrors the on-screen table):
    // populated for PO-raised rows, blank otherwise. Column order matches the table.
    const data = viewRows.map((r) => ({
      item_code: r.item_code,
      item_name: r.item_name,
      type: ITEM_TYPE_LABELS[r.item_type] ?? r.item_type,
      category: categoryShort(r.procurement_category),
      severity: SEVERITY_LABELS[r.severity] ?? r.severity,
      current_stock: r.current_stock ?? 0,
      min_stock: r.min_stock ?? 0,
      aimed_qty: r.aimed_stock ?? 0,
      shortage: r.shortage ?? 0,
      suggested_order: r.suggested_reorder_qty ?? 0,
      on_order: r.on_order_qty ?? 0,
      status: statusLabel(r),
      po_no: r.po_numbers || "",
    }));
    const columns: ExportColumn[] = [
      { key: "item_code", label: "Item Code", width: 16 },
      { key: "item_name", label: "Item Name", width: 36 },
      { key: "type", label: "Type", width: 16 },
      { key: "category", label: "Category", width: 18 },
      { key: "severity", label: "Severity", width: 16 },
      { key: "current_stock", label: "Current Stock", type: "number", width: 14 },
      { key: "min_stock", label: "Min Stock", type: "number", width: 12 },
      { key: "aimed_qty", label: "Aimed Qty", type: "number", width: 12 },
      { key: "shortage", label: "Shortage", type: "number", width: 12 },
      { key: "suggested_order", label: "Suggested Reorder", type: "number", width: 16 },
      { key: "on_order", label: "On Order", type: "number", width: 14 },
      { key: "status", label: "Status", width: 20 },
      { key: "po_no", label: "PO No.", width: 24 },
    ];
    const date = new Date().toISOString().split("T")[0];
    exportToExcel(data, columns, `Reorder_${view.slug}_${date}.xlsx`, "Reorder Alerts");
  };

  // Current view, grouped under each parent sub-assembly (BD-0016). Reads the
  // BOM only when clicked; the exports above are untouched.
  const [groupedExporting, setGroupedExporting] = useState(false);
  const handleGroupedExport = async () => {
    if (groupedExporting) return;
    setGroupedExporting(true);
    try {
      const [bom, company] = await Promise.all([fetchBomStructure(), fetchCompanySettings()]);
      const grouped = groupAlertsBySubAssembly(filteredRows, bom);
      const categoryLabel =
        categoryFilter === "all" ? "All" : categoryFilter === "none" ? "Not set" : PROCUREMENT_INFO[categoryFilter].label;
      const statusFilterLabel = activeFilter === "all" ? "All" : EXPORT_VIEWS[activeFilter].label;
      const { workbook, filename } = buildReorderGroupedWorkbook(
        grouped.map(({ row: r, group, usedIn, seeParent }) => ({
          group,
          item_code: r.item_code,
          item_name: r.item_name,
          type: ITEM_TYPE_LABELS[r.item_type] ?? r.item_type,
          category: categoryShort(r.procurement_category),
          severity: SEVERITY_LABELS[r.severity] ?? r.severity,
          used_in: usedIn,
          current_stock: r.current_stock ?? 0,
          min_stock: r.min_stock ?? 0,
          aimed_qty: r.aimed_stock ?? 0,
          shortage: r.shortage ?? 0,
          suggested_order: r.suggested_reorder_qty ?? 0,
          on_order: r.on_order_qty ?? 0,
          status: statusLabel(r),
          po_no: r.po_numbers || "",
          see_parent: seeParent,
        })),
        {
          companyName: company?.company_name ?? "client",
          generatedAt: nowStampIST(),
          filters: `Status: ${statusFilterLabel} · Category: ${categoryLabel}`,
          date: todayIST(),
        },
      );
      downloadWorkbook(workbook, filename);
      toast({ title: `Exported ${filteredRows.length} item${filteredRows.length === 1 ? "" : "s"} to ${filename}` });
    } catch (err) {
      console.error("[StockAlertsBoard] grouped export failed:", err);
      toast({
        title: "Export failed",
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      });
    } finally {
      setGroupedExporting(false);
    }
  };

  // The action for one alert row — the same element in the table and in the
  // new layout, so there is one place that starts a PO or a work order.
  const renderAction = (row: StockAlertBoardRow) => {
    const raisePO   = needsPO(row.item_type);
    const startProd = needsProduction(row.item_type);
    return (
row.actionedWith === "PO" ? (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-green-200 bg-green-50 text-green-700 text-xs font-semibold">
              <span className="h-1.5 w-1.5 rounded-full bg-green-500" />
              PO Raised
            </span>
          ) : row.actionedWith === "WO" ? (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-blue-200 bg-blue-50 text-blue-700 text-xs font-semibold">
              <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
              In Production
            </span>
          ) : raisePO ? (
            <Button
              size="sm"
              variant="destructive"
              className="h-7 text-xs px-3"
              onClick={() =>
                navigate("/purchase-orders/new", {
                  state: {
                    prefill_items: [{
                      item_id: row.id,
                      description: row.item_name,
                      qty: Math.max(1, Math.ceil(row.shortage)),
                      unit: "NOS",
                    }],
                  },
                })
              }
            >
              Raise PO
            </Button>
          ) : startProd ? (
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs px-3 border-emerald-300 text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800"
              onClick={() => openWoDialog(row)}
            >
              Start Production
            </Button>
          ) : (
            <span className="text-xs text-slate-400">—</span>
          )
    );
  };

  // Shared row renderer for both the main table and the collapsed
  // covered-by-PO section — `muted` dims a covered-by-PO row so it reads as
  // lower-priority without hiding its data.
  const renderAlertRow = (row: StockAlertBoardRow, idx: number, muted: boolean) => {
    const { label: typeLabel, className: typeCls } = itemTypeBadge(row.item_type);
    const { label: severityLabel, className: severityCls } = severityBadge(row.severity);

    return (
      <tr
        key={row.id}
        className={`border-b border-slate-100 ${muted ? "opacity-60" : idx % 2 === 1 ? "bg-slate-50/50" : "bg-white"}`}
      >
        <td className="px-4 py-2 font-mono text-xs text-slate-700">{row.item_code}</td>
        <td className="px-4 py-2 text-sm text-slate-800">{row.item_name}</td>
        <td className="px-4 py-2">
          <span className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-medium ${typeCls}`}>
            {typeLabel}
          </span>
        </td>
        <td className="px-4 py-2">
          <CategoryTags codes={row.procurement_category} />
        </td>
        <td className="px-4 py-2">
          <span className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-medium ${severityCls}`}>
            {row.severity === "negative" && "⚠ "}
            {severityLabel}
          </span>
        </td>
        <td className="px-4 py-2 text-right font-mono text-sm tabular-nums text-slate-700">
          {formatNumber(row.current_stock ?? 0)}
        </td>
        <td className="px-4 py-2 text-right font-mono text-sm tabular-nums text-slate-500">
          {formatNumber(row.min_stock ?? 0)}
        </td>
        <td className="px-4 py-2 text-right font-mono text-sm tabular-nums text-slate-400">
          {row.aimed_stock > 0 ? formatNumber(row.aimed_stock) : "—"}
        </td>
        <td className="px-4 py-2 text-right font-mono text-sm tabular-nums font-semibold text-red-600">
          {formatNumber(row.shortage ?? 0)}
        </td>
        <td className="px-4 py-2 text-right font-mono text-sm tabular-nums font-semibold text-blue-700">
          {formatNumber(row.suggested_reorder_qty ?? 0)}
        </td>
        <td className="px-4 py-2 text-right font-mono text-sm tabular-nums text-slate-500">
          {row.on_order_qty > 0 ? formatNumber(row.on_order_qty) : "—"}
        </td>
        {itemFlowOn && (
          <td className="px-4 py-2 align-top min-w-[300px]">
            <ItemFlowTrack
              flow={flowData?.flows.get(row.id)}
              loading={flowsLoading}
              error={flowErrorText}
              itemLabel={`${row.item_code} ${row.item_name}`}
              onOpen={() => setFlowPanelRowId(row.id)}
            />
          </td>
        )}
        <td className="px-4 py-2 text-center">
          {renderAction(row)}
        </td>
        <td className="px-4 py-2 font-mono text-xs text-slate-600">
          {row.po_numbers ? (
            <span title={row.po_numbers}>{row.po_numbers}</span>
          ) : (
            <span className="text-slate-300">—</span>
          )}
        </td>
      </tr>
    );
  };

  const alertsTable = (
          <div className={`relative overflow-x-auto ${fullHeight ? "flex-1 min-h-[360px] overflow-y-auto" : "max-h-80 overflow-y-auto"}`}>
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr>
                  <th className="sticky top-0 z-20 bg-slate-50 px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wide w-32 border-b border-slate-200">Item Code</th>
                  <th className="sticky top-0 z-20 bg-slate-50 px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wide border-b border-slate-200">Item Name</th>
                  <th className="sticky top-0 z-20 bg-slate-50 px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wide w-32 border-b border-slate-200">Type</th>
                  <th className="sticky top-0 z-20 bg-slate-50 px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wide w-36 border-b border-slate-200">Category</th>
                  <th className="sticky top-0 z-20 bg-slate-50 px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wide w-32 border-b border-slate-200">Severity</th>
                  <th className="sticky top-0 z-20 bg-slate-50 px-4 py-3 text-right text-xs font-semibold text-slate-500 uppercase tracking-wide w-28 border-b border-slate-200">Current Stock</th>
                  <th className="sticky top-0 z-20 bg-slate-50 px-4 py-3 text-right text-xs font-semibold text-slate-500 uppercase tracking-wide w-24 border-b border-slate-200">Min Stock</th>
                  <th className="sticky top-0 z-20 bg-slate-50 px-4 py-3 text-right text-xs font-semibold text-slate-500 uppercase tracking-wide w-24 border-b border-slate-200">Aimed Qty</th>
                  <th className="sticky top-0 z-20 bg-slate-50 px-4 py-3 text-right text-xs font-semibold text-slate-500 uppercase tracking-wide w-24 border-b border-slate-200">Shortage</th>
                  <th className="sticky top-0 z-20 bg-slate-50 px-4 py-3 text-right text-xs font-semibold text-slate-500 uppercase tracking-wide w-28 border-b border-slate-200">Suggested Reorder</th>
                  <th className="sticky top-0 z-20 bg-slate-50 px-4 py-3 text-right text-xs font-semibold text-slate-500 uppercase tracking-wide w-24 border-b border-slate-200">On Order</th>
                  {itemFlowOn && (
                    <th className="sticky top-0 z-20 bg-slate-50 px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wide min-w-[300px] border-b border-slate-200">Process Flow</th>
                  )}
                  <th className="sticky top-0 z-20 bg-slate-50 px-4 py-3 text-center text-xs font-semibold text-slate-500 uppercase tracking-wide w-36 border-b border-slate-200">Action</th>
                  <th className="sticky top-0 z-20 bg-slate-50 px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wide w-32 border-b border-slate-200">PO No.</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={tableColCount} className="px-4 py-8 text-center text-sm text-slate-400">
                      No items match this filter.
                    </td>
                  </tr>
                ) : (
                  <>
                    {visibleRows.map((row, idx) => renderAlertRow(row, idx, false))}
                    {coveredByPoRows.length > 0 && (
                      <>
                        <tr className="bg-slate-50 border-b border-slate-100">
                          <td colSpan={tableColCount} className="px-4 py-1.5">
                            <button
                              type="button"
                              onClick={() => setShowCoveredByPO((v) => !v)}
                              className="flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800"
                            >
                              <span className={`transition-transform ${showCoveredByPO ? "rotate-90" : ""}`}>›</span>
                              {showCoveredByPO ? "Hide" : "Show"} {coveredByPoRows.length} item{coveredByPoRows.length !== 1 ? "s" : ""} covered by an open PO
                            </button>
                          </td>
                        </tr>
                        {showCoveredByPO && coveredByPoRows.map((row, idx) => renderAlertRow(row, idx, true))}
                      </>
                    )}
                  </>
                )}
              </tbody>
            </table>
          </div>
  );

  return (
    <>
      <div className={`bg-white rounded-xl border border-slate-200 shadow-sm flex flex-col${fullHeight ? " flex-1" : ""}`}>

        {/* ── Header — always visible ─────────────────────────────────────── */}
        <div className="flex items-center justify-between px-4 lg:px-5 py-3.5 border-b border-slate-100 shrink-0">
          <div className="flex items-center gap-2">
            {totalBelow > 0 && <span className="h-2 w-2 rounded-full bg-red-500 animate-pulse" />}
            <h2 className="font-semibold text-slate-900 text-sm">Stock Alerts Board</h2>
            {!isLoading && totalBelow > 0 && (
              <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-100">
                {totalBelow} item{totalBelow !== 1 ? "s" : ""} below min
              </span>
            )}
          </div>
          <div className="flex items-center gap-3">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  disabled={isLoading || rows.length === 0}
                  className="flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-800 transition-colors disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => handleExport("all")}>All (below min)</DropdownMenuItem>
                <DropdownMenuItem onClick={() => handleExport("needs_action")}>Needs Action</DropdownMenuItem>
                <DropdownMenuItem onClick={() => handleExport("po_raised")}>PO Raised</DropdownMenuItem>
                <DropdownMenuItem onClick={() => handleExport("production_started")}>Production Started</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => handleExport("current")}>Current view</DropdownMenuItem>
                <DropdownMenuItem disabled={groupedExporting || filteredRows.length === 0} onClick={handleGroupedExport}>
                  Current view, grouped by sub-assembly
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <button
              onClick={() => refetch()}
              disabled={isFetching}
              className="flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-800 transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* ── Summary stat cards — always visible ─────────────────────────── */}
        <div className="grid grid-cols-4 gap-2 px-3 py-3 border-b border-slate-100 dark:border-white/10 shrink-0">
          <div className="rounded-lg px-3 py-3 [@media(max-height:800px)]:py-1.5 relative overflow-hidden" style={glowBox(239, 68, 68, isDark)}>
            <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-white/15 to-transparent" />
            <p className="text-[10px] text-slate-500 uppercase tracking-widest font-semibold mb-0.5">Below Min Stock</p>
            <p className={`text-2xl [@media(max-height:800px)]:text-xl font-extrabold font-mono tabular-nums ${totalBelow > 0 ? "text-red-600" : "text-green-600"}`}>
              {isLoading ? "—" : totalBelow}
            </p>
            <p className="text-[10px] text-slate-400 mt-0.5">total items flagged</p>
          </div>
          <div className="rounded-lg px-3 py-3 [@media(max-height:800px)]:py-1.5 relative overflow-hidden" style={glowBox(249, 115, 22, isDark)}>
            <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-white/15 to-transparent" />
            <p className="text-[10px] text-slate-500 uppercase tracking-widest font-semibold mb-0.5">Needs PO</p>
            <p className={`text-2xl [@media(max-height:800px)]:text-xl font-extrabold font-mono tabular-nums ${needsPOCount > 0 ? "text-orange-600" : "text-slate-400"}`}>
              {isLoading ? "—" : needsPOCount}
            </p>
            <p className="text-[10px] text-slate-400 mt-0.5">raw / component / bought-out</p>
          </div>
          <div className="rounded-lg px-3 py-3 [@media(max-height:800px)]:py-1.5 relative overflow-hidden" style={glowBox(139, 92, 246, isDark)}>
            <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-white/15 to-transparent" />
            <p className="text-[10px] text-slate-500 uppercase tracking-widest font-semibold mb-0.5">Needs Production</p>
            <p className={`text-2xl [@media(max-height:800px)]:text-xl font-extrabold font-mono tabular-nums ${needsProdCount > 0 ? "text-amber-600" : "text-slate-400"}`}>
              {isLoading ? "—" : needsProdCount}
            </p>
            <p className="text-[10px] text-slate-400 mt-0.5">sub-assembly work orders</p>
          </div>
          <div className="rounded-lg px-3 py-3 [@media(max-height:800px)]:py-1.5 relative overflow-hidden" style={glowBox(34, 197, 94, isDark)}>
            <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-white/15 to-transparent" />
            <p className="text-[10px] text-slate-500 uppercase tracking-widest font-semibold mb-0.5">At Max Stock</p>
            <p className="text-2xl [@media(max-height:800px)]:text-xl font-extrabold font-mono tabular-nums text-green-600">
              {isLoading ? "—" : atMaxStockCount}
            </p>
            <p className="text-[10px] text-slate-400 mt-0.5">at or above aimed qty</p>
          </div>
        </div>

        {/* ── Filter pills — always visible when data is loaded ───────────── */}
        {!isLoading && rows.length > 0 && (
          <div className="flex items-center gap-2 px-4 lg:px-5 py-2.5 border-b border-slate-100 shrink-0 flex-wrap">
            {(
              [
                { key: "all",                label: "All",                count: totalBelow,       dot: null },
                { key: "needs_action",       label: "Needs Action",       count: needsActionCount,  dot: "bg-red-500" },
                { key: "po_raised",          label: "PO Raised",          count: poRaisedCount,     dot: "bg-green-500" },
                { key: "production_started", label: "Production Started", count: prodStartedCount,  dot: "bg-blue-500" },
              ] as { key: FilterKey; label: string; count: number; dot: string | null }[]
            ).map(({ key, label, count, dot }) => (
              <button
                key={key}
                onClick={() => setActiveFilter(key)}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                  activeFilter === key
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-muted-foreground hover:bg-muted/80"
                }`}
              >
                {dot && <span className={`h-1.5 w-1.5 rounded-full ${dot} ${activeFilter === key ? "opacity-80" : ""}`} />}
                {label} ({count})
              </button>
            ))}
          </div>
        )}

        {/* ── Category pills — narrow the list by how the item is sourced ── */}
        {!isLoading && rows.length > 0 && (
          <div
            className="flex items-center gap-2 px-4 lg:px-5 py-2 border-b border-slate-100 shrink-0 flex-wrap"
            role="group"
            aria-label="Filter by category"
          >
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mr-1">Category</span>
            {(
              [
                { key: "all", label: "All" },
                ...PROCUREMENT_CODES.map((c) => ({ key: c, label: PROCUREMENT_INFO[c].label })),
                { key: "none", label: "Not set" },
              ] as { key: CategoryFilter; label: string }[]
            ).map(({ key, label }) => (
              <button
                key={key}
                type="button"
                onClick={() => setCategoryFilter(key)}
                aria-pressed={categoryFilter === key}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                  categoryFilter === key
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-muted-foreground hover:bg-muted/80"
                }`}
              >
                {label} ({categoryCounts[key]})
              </button>
            ))}
          </div>
        )}

        {/* ── Table ───────────────────────────────────────────────────────── */}
        {isLoading ? (
          <div className="p-4 space-y-2 shrink-0">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-9 w-full" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-10 text-center shrink-0">
            <div className="h-8 w-8 rounded-full bg-green-100 flex items-center justify-center mb-3">
              <span className="text-green-600 text-base">✓</span>
            </div>
            <p className="text-sm font-medium text-slate-700">All stock levels are healthy</p>
            <p className="text-xs text-slate-400 mt-1">No items are below their minimum stock threshold</p>
          </div>
        ) : (
          newUxOn ? (
            <SafePanel name="new stock alerts layout" fallback={alertsTable}>
              <StockAlertsFlowView
                rows={visibleRows}
                coveredRows={coveredByPoRows}
                showCovered={showCoveredByPO}
                onToggleCovered={() => setShowCoveredByPO((v) => !v)}
                flows={flowData?.flows}
                flowsLoading={flowsLoading}
                flowError={flowErrorText}
                asOf={flowData?.asOf ?? null}
                typeLabel={(t) => ITEM_TYPE_LABELS[t] ?? t}
                renderAction={renderAction}
              />
            </SafePanel>
          ) : alertsTable
        )}
      </div>

      {itemFlowOn && (
        <ItemFlowPanel
          open={!!flowPanelRow}
          onOpenChange={(open) => { if (!open) setFlowPanelRowId(null); }}
          itemCode={flowPanelRow?.item_code ?? ""}
          itemName={flowPanelRow?.item_name ?? ""}
          flow={flowPanelRow ? flowData?.flows.get(flowPanelRow.id) : undefined}
          asOf={flowData?.asOf ?? null}
        />
      )}

      {/* ── Work Order Dialog ──────────────────────────────────────────────── */}
      <Dialog open={woDialogOpen} onOpenChange={(open) => { if (!open) closeWoDialog(); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Raise Sub-Assembly Work Order</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            {/* Item — pre-filled, editable */}
            <div className="space-y-1">
              <Label>Item to Build</Label>
              <Select
                value={woForm.item_id}
                onValueChange={(itemId) => {
                  const item = woItems.find((i) => i.id === itemId);
                  if (item) {
                    setWoForm((f) => ({
                      ...f,
                      item_id: item.id,
                      item_code: item.item_code,
                      item_description: item.description,
                      bom_variant_id: "",
                    }));
                    setUserQtyValues({});
                  }
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select sub-assembly item…">
                    {woForm.item_id
                      ? `${woForm.item_code} — ${woForm.item_description}`
                      : "Select sub-assembly item…"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {woItems.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.item_code} — {item.description}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Quantity — pre-filled with shortage */}
            <div className="space-y-1">
              <Label>Quantity to Build</Label>
              <Input
                type="number"
                min={1}
                value={woForm.quantity_to_build}
                onChange={(e) => setWoForm((f) => ({ ...f, quantity_to_build: Number(e.target.value) }))}
              />
            </div>

            {/* BOM Variant */}
            {bomVariants.length > 0 && (
              <div className="space-y-1">
                <Label>BOM Variant</Label>
                <Select
                  value={woForm.bom_variant_id}
                  onValueChange={(v) => setWoForm((f) => ({ ...f, bom_variant_id: v }))}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select variant…" />
                  </SelectTrigger>
                  <SelectContent>
                    {bomVariants.map((v) => (
                      <SelectItem key={v.id} value={v.id}>
                        {v.variant_name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {/* User-entered qty lines (e.g. vacuum bottles) */}
            <UserQtyFields lines={userQtyLines} values={userQtyValues} onChange={setUserQtyValues} />

            {/* Planned Date */}
            <div className="space-y-1">
              <Label>Planned Date (optional)</Label>
              <Input
                type="date"
                value={woForm.planned_date}
                onChange={(e) => setWoForm((f) => ({ ...f, planned_date: e.target.value }))}
              />
            </div>

            {/* Work Order Ref */}
            <div className="space-y-1">
              <Label>Work Order Ref (optional)</Label>
              <Input
                placeholder="e.g. WO-2526-001"
                value={woForm.work_order_ref}
                onChange={(e) => setWoForm((f) => ({ ...f, work_order_ref: e.target.value }))}
              />
            </div>

            {/* Notes */}
            <div className="space-y-1">
              <Label>Notes (optional)</Label>
              <Textarea
                placeholder="Any special instructions…"
                value={woForm.notes}
                onChange={(e) => setWoForm((f) => ({ ...f, notes: e.target.value }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeWoDialog}>
              Cancel
            </Button>
            <Button
              onClick={() => createWOMutation.mutate()}
              disabled={
                !woForm.item_id ||
                woForm.quantity_to_build < 1 ||
                userQtyLoading ||
                !!userQtyProblem ||
                createWOMutation.isPending
              }
            >
              {createWOMutation.isPending ? "Raising…" : "Raise Work Order"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
