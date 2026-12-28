import { useState, useMemo, Component, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useLocation } from "react-router-dom";
import { Package, Shield, ArrowDownCircle, ArrowUpCircle, BarChart2, Database, X, Download, Columns3 } from "lucide-react";
import { format } from "date-fns";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuCheckboxItem,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useRoleAccess } from "@/hooks/useRoleAccess";
import { StockStatusBadge } from "@/components/StockStatusBadge";
import { fetchStockStatus, fetchStockMovements, fetchStockRegisterPeriod, fetchUnpricedParts, type StockStatusRow, type StockMovement } from "@/lib/items-api";
import { fetchPendingQCGRNs } from "@/lib/grn-api";
import { fetchCompanySettings } from "@/lib/settings-api";
import { formatCurrency, formatNumber } from "@/lib/gst-utils";
import { buildStockRegisterWorkbook, buildStockPeriodWorkbook, downloadWorkbook } from "@/lib/export-utils";
import { applyPeriodScope, fetchBomStructure, scopeSuffix, BOM_PARENT_LABEL } from "@/lib/stock-period-scope";
import { nowStampIST } from "@/lib/date-ist";
import { StockPeriodExportModal, type StockPeriodExportOptions } from "@/components/StockPeriodExportModal";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { MoveAwaitingProcessDialog } from "@/components/MoveAwaitingProcessDialog";
import type { AwaitingMoveDirection } from "@/lib/stock-free-api";

// ── Error boundary ─────────────────────────────────────────────────────────────

class StockRegisterErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="p-6 text-center space-y-3">
          <p className="text-destructive font-medium">
            Something went wrong loading the Stock Register.
          </p>
          <p className="text-sm text-muted-foreground">{this.state.error.message}</p>
          <Button variant="outline" onClick={() => this.setState({ error: null })}>
            Retry
          </Button>
        </div>
      );
    }
    return this.props.children;
  }
}

// ── Type badge ─────────────────────────────────────────────────────────────────

function TypeBadge({ type }: { type: string }) {
  // Every distinct item_type gets its own consistent pill colour (no type left as
  // plain/greyed text). Unknown types fall back to a neutral slate pill.
  const map: Record<string, { label: string; cls: string }> = {
    component:    { label: "Component",     cls: "bg-indigo-50 text-indigo-700 border border-indigo-200" },
    bought_out:   { label: "Bought Out",    cls: "bg-blue-50 text-blue-700 border border-blue-200" },
    sub_assembly: { label: "Sub Assembly",  cls: "bg-purple-50 text-purple-700 border border-purple-200" },
    finished_good:{ label: "Finished Good", cls: "bg-emerald-50 text-emerald-700 border border-emerald-200" },
    raw_material: { label: "Raw Material",  cls: "bg-orange-50 text-orange-700 border border-orange-200" },
    consumable:   { label: "Consumable",    cls: "bg-rose-50 text-rose-700 border border-rose-200" },
    asset:        { label: "Asset",         cls: "bg-red-50 text-red-700 border border-red-200" },
  };
  const t = map[type] ?? {
    label: type.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
    cls: "bg-slate-100 text-slate-600 border border-slate-200",
  };
  return (
    <span
      className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-medium whitespace-nowrap ${t.cls}`}
    >
      {t.label}
    </span>
  );
}

// ── Pending Verification badge ──────────────────────────────────────────────────
// Additive flag, separate from stock_alert_level/TypeBadge/critical badge —
// surfaces only when the item has a live stored-vs-ledger discrepancy
// (v_stock_pending_verification.needs_verification). Same pill grammar as
// StockStatusBadge (rounded-full, text-xs font-semibold border) so it reads as
// part of the same badge family, not a new visual language.

function PendingVerificationBadge({
  varianceQty,
  valueAtStake,
}: {
  varianceQty: number;
  valueAtStake: number;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold border whitespace-nowrap bg-blue-50 text-blue-700 border-blue-200 cursor-default">
          Pending Verification
        </span>
      </TooltipTrigger>
      <TooltipContent side="left" className="max-w-[240px] text-xs">
        Variance: {formatNumber(varianceQty)} · Value at stake: {formatCurrency(valueAtStake)}
      </TooltipContent>
    </Tooltip>
  );
}

// ── Stat chip ──────────────────────────────────────────────────────────────────

function StatChip({
  label,
  value,
  colour,
  onClick,
  active,
}: {
  label: string;
  value: number;
  colour: "slate" | "green" | "amber" | "red" | "rose";
  onClick?: () => void;
  active?: boolean;
}) {
  const cls = {
    slate: "bg-slate-50 border-slate-200 text-slate-600",
    green: "bg-green-50 border-green-200 text-green-700",
    amber: "bg-amber-50 border-amber-200 text-amber-700",
    red:   "bg-red-50 border-red-200 text-red-700",
    rose:  "bg-rose-50 border-rose-300 text-rose-700",
  }[colour];
  const interactive = onClick
    ? "cursor-pointer hover:brightness-95 active:scale-[0.98] transition"
    : "cursor-default";
  const ring = active ? "ring-2 ring-offset-1 ring-slate-400" : "";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full border text-xs font-medium ${cls} ${interactive} ${ring}`}
    >
      <span className="opacity-70">{label}</span>
      <span className="font-bold font-mono tabular-nums">{value}</span>
    </button>
  );
}

// ── Types ──────────────────────────────────────────────────────────────────────

type AvailabilityFilter =
  | "all"
  | "in_store"
  | "at_vendor"
  | "in_production"
  | "ready_to_dispatch"
  | "negative";

type AlertFilter = "all" | "needs_attention" | "critical" | "warning" | "locked" | "healthy";

type TypeFilter =
  | "all"
  | "component"
  | "bought_out"
  | "sub_assembly"
  | "finished_good"
  | "raw_material"
  | "consumable";

// ── Column header with tooltip ─────────────────────────────────────────────────

function ColHeader({
  label,
  tip,
  align = "right",
}: {
  label: string;
  tip: string;
  align?: "left" | "right";
}) {
  return (
    <th
      className={`px-3 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider whitespace-nowrap ${
        align === "right" ? "text-right" : "text-left"
      }`}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="cursor-default">{label}</span>
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-[220px] text-xs">
          {tip}
        </TooltipContent>
      </Tooltip>
    </th>
  );
}

// ── Num cell ───────────────────────────────────────────────────────────────────

function Num({ value, bold }: { value: number; bold?: boolean }) {
  if (!value)
    return <span className="text-slate-300 text-sm select-none">—</span>;
  // Negative free stock (assembly over-issue) renders rose with its minus sign
  // (formatNumber already emits it) so it can never read as a normal balance.
  const colour = value < 0 ? "font-semibold text-rose-600" : bold ? "font-semibold text-slate-800" : "text-slate-600";
  return (
    <span className={`text-sm font-mono tabular-nums ${colour}`}>
      {formatNumber(value)}
    </span>
  );
}

// ── Main inner component ───────────────────────────────────────────────────────

function StockRegisterInner() {
  const navigate = useNavigate();
  const location = useLocation();
  const { hideCosts, canExport } = useRoleAccess();

  // Pre-set filters from URL params
  const urlParams = new URLSearchParams(location.search);
  const urlFilter = urlParams.get("filter");
  const urlType = urlParams.get("type");

  const [search, setSearch] = useState(() => new URLSearchParams(location.search).get("q") ?? "");
  const [availability, setAvailability] = useState<AvailabilityFilter>("all");
  const [alertFilter, setAlertFilter] = useState<AlertFilter>(() => {
    if (
      urlFilter === "critical" ||
      urlFilter === "warning" ||
      urlFilter === "locked" ||
      urlFilter === "healthy"
    )
      return urlFilter;
    return "all";
  });
  const [typeFilter, setTypeFilter] = useState<TypeFilter>(() => {
    if (
      urlType === "component" ||
      urlType === "bought_out" ||
      urlType === "sub_assembly" ||
      urlType === "finished_good" ||
      urlType === "raw_material" ||
      urlType === "consumable"
    )
      return urlType;
    return "all";
  });

  // Phase 2 filter toggles (below-reorder / zero-stock).
  const [belowReorder, setBelowReorder] = useState(false);
  const [zeroStock, setZeroStock] = useState(false);

  // Sparse optional-data columns, hidden by default behind a Columns toggle.
  // Default HIDDEN is provisional pending the population audit — flip the initial
  // useState value to `true` if Reorder Level turns out to be set for a majority.
  const [showReorder, setShowReorder] = useState(false);
  const [showAimed, setShowAimed] = useState(false);

  const [selectedItem, setSelectedItem] = useState<StockStatusRow | null>(null);
  const [ledgerOpen, setLedgerOpen] = useState(false);
  // Awaiting next process ↔ Store exception move. Shown to the same roles the
  // database allows (is_stock_count_approver); the RPC re-checks server-side.
  const { role } = useAuth();
  const canMoveAwaiting = role === "qc_team" || role === "admin"
    || role === "purchase_team" || role === "inward_team" || role === "finance";
  const [moveDirection, setMoveDirection] = useState<AwaitingMoveDirection | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [periodModalOpen, setPeriodModalOpen] = useState(false);
  const { toast } = useToast();

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ["stock_status"],
    queryFn: fetchStockStatus,
  });

  const { data: companySettings } = useQuery({
    queryKey: ["company-settings"],
    queryFn: fetchCompanySettings,
    staleTime: 5 * 60 * 1000,
  });
  const companyName = companySettings?.company_name ?? "client";

  const handleExport = (mode: "view" | "all") => {
    if (isExporting) return;
    const dataset = mode === "view" ? filtered : rows;
    setIsExporting(true);
    try {
      const { workbook, filename } = buildStockRegisterWorkbook(dataset, { companyName, mode });
      downloadWorkbook(workbook, filename);
      toast({ title: `Exported ${dataset.length} row${dataset.length === 1 ? "" : "s"} to ${filename}` });
    } catch (err) {
      console.error("[StockRegister] export failed:", err);
      toast({ title: "Export failed", description: "See console for details.", variant: "destructive" });
    } finally {
      setIsExporting(false);
    }
  };

  const handlePeriodExport = async (opts: StockPeriodExportOptions) => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const { from, to, includeAtVendor, includeZeroRows, scope } = opts;
      const bom = scope.kind === "bom" ? await fetchBomStructure() : undefined;
      const suffix = scopeSuffix(scope, bom);
      const includeValues = !hideCosts;
      // Same figures as before; the scope only picks and orders rows (display-only).
      const sheetFor = (sheetName: string, title: string, rows: Awaited<ReturnType<typeof fetchStockRegisterPeriod>>) => {
        const scoped = applyPeriodScope(rows, scope, bom);
        return {
          sheetName,
          title: title + suffix.title,
          rows: scoped.rows,
          includeValues,
          ...(scoped.groupLabels && scope.kind === "bom"
            ? { group: { columnTitle: BOM_PARENT_LABEL[scope.parentType], labels: scoped.groupLabels } }
            : {}),
        };
      };
      const free = await fetchStockRegisterPeriod(from, to, "free", { includeZeroRows });
      const sheets = [sheetFor("In Store", "Stock Register — In Store", free)];
      if (includeAtVendor) {
        const inProcess = await fetchStockRegisterPeriod(from, to, "in_process", { includeZeroRows });
        sheets.push(sheetFor("At Vendor", "Stock Register — At Vendor", inProcess));
      }
      const { workbook, filename } = buildStockPeriodWorkbook(sheets, {
        companyName,
        from,
        to,
        generatedAt: nowStampIST(),
        fileSuffix: suffix.file,
      });
      downloadWorkbook(workbook, filename);
      setPeriodModalOpen(false);
      toast({ title: `Exported ${sheets.map((s) => `${s.rows.length} ${s.sheetName}`).join(" + ")} rows to ${filename}` });
    } catch (err: any) {
      console.error("[StockRegister] period export failed:", err);
      toast({ title: "Export failed", description: err?.message ?? "Unknown error", variant: "destructive" });
    } finally {
      setIsExporting(false);
    }
  };

  const { data: movements = [], isLoading: movementsLoading } = useQuery({
    queryKey: ["stock-movements", selectedItem?.id],
    queryFn: () => fetchStockMovements(selectedItem!.id),
    enabled: !!selectedItem?.id && ledgerOpen,
  });

  // Parts with no cost under the selected sub-assembly / FG (the "partial" list).
  const { data: unpricedParts = [], isLoading: unpricedLoading, error: unpricedError } = useQuery({
    queryKey: ["unpriced-parts", selectedItem?.id],
    queryFn: () => fetchUnpricedParts(selectedItem!.id),
    enabled: !hideCosts && !!selectedItem?.id && ledgerOpen && (selectedItem?.unpriced_parts ?? 0) > 0,
  });
  const rolledCostFailed = !hideCosts && rows.some((r) => r.unit_cost_source === "error");

  const { data: pendingQCGrns = [] } = useQuery({
    queryKey: ['pending-qc-grns'],
    queryFn: fetchPendingQCGRNs,
    staleTime: 60000,
  });

  // Key by item_id, NOT drawing_number: drawing_number is not unique (31 items
  // share 'STICKER', raw stock shares numbers with machined parts), so keying by
  // it merged different items' pending-QC quantities into one bucket. A line with
  // no item_id can't be attributed without guessing by that non-unique field, so
  // surface it (console.warn) and exclude it rather than mis-attribute.
  const pendingQcMap = useMemo(() => {
    const map = new Map<string, { qty: number; date: string; vendor: string }>();
    for (const grn of pendingQCGrns) {
      for (const item of (grn as any).line_items ?? []) {
        if (!item.item_id) {
          console.warn(
            `[StockRegister] pending-QC line without item_id (drawing '${item.drawing_number ?? "?"}', GRN ${(grn as any).grn_number ?? grn.id}) — excluded from awaiting-QC totals.`
          );
          continue;
        }
        const key = item.item_id as string;
        const qty = (item.received_qty ?? item.receiving_now ?? 0);
        const existing = map.get(key);
        if (existing) {
          map.set(key, { qty: existing.qty + qty, date: existing.date, vendor: existing.vendor });
        } else {
          map.set(key, { qty, date: grn.grn_date, vendor: grn.vendor_name ?? '' });
        }
      }
    }
    return map;
  }, [pendingQCGrns]);

  const anyFilterActive =
    search.trim() !== "" ||
    availability !== "all" ||
    alertFilter !== "all" ||
    typeFilter !== "all" ||
    belowReorder ||
    zeroStock;

  // Stat chips — always from full unfiltered list
  const chips = useMemo(
    () => ({
      total: rows.length,
      inStore: rows.filter((r) => r.stock_free > 0).length,
      atVendor: rows.filter((r) => r.stock_in_process > 0).length,
      negative: rows.filter((r) => r.stock_free < 0).length,
      needsAttention: rows.filter((r) =>
        ["critical", "warning", "locked"].includes(r.stock_alert_level ?? "healthy")
      ).length,
    }),
    [rows]
  );

  // Filtered rows
  const filtered = useMemo(() => {
    let result = rows;

    if (search.trim()) {
      const q = search.toLowerCase();
      result = result.filter(
        (r) =>
          r.item_code.toLowerCase().includes(q) ||
          r.description.toLowerCase().includes(q) ||
          (r.drawing_number?.toLowerCase().includes(q) ?? false)
      );
    }

    if (typeFilter !== "all") {
      result = result.filter((r) => r.item_type === typeFilter);
    }

    if (availability !== "all") {
      result = result.filter((r) => {
        if (availability === "in_store")          return r.stock_free > 0;
        if (availability === "at_vendor")         return r.stock_in_process > 0;
        if (availability === "in_production")     return (r.stock_in_subassembly_wip + r.stock_in_fg_wip + r.wip_qty + r.queued_qty) > 0;
        if (availability === "ready_to_dispatch") return r.stock_in_fg_ready > 0;
        if (availability === "negative")          return r.stock_free < 0;
        return true;
      });
    }

    if (alertFilter === "needs_attention") {
      result = result.filter((r) =>
        ["critical", "warning", "locked"].includes(r.stock_alert_level ?? "healthy")
      );
    } else if (alertFilter !== "all") {
      result = result.filter(
        (r) => (r.stock_alert_level ?? "healthy") === alertFilter
      );
    }

    if (zeroStock) {
      result = result.filter(
        (r) =>
          (r.stock_free + r.stock_awaiting_process + r.stock_in_process + r.stock_on_grn + r.stock_in_subassembly_wip +
            r.stock_in_fg_wip + r.wip_qty + r.queued_qty +
            r.queued_for_other_builds_qty + r.stock_in_fg_ready) === 0
      );
    }

    if (belowReorder) {
      // Canonical reorder rule: COALESCE(min_stock_override, min_stock, 0) — a
      // deliberate 0 override is honoured (null-check, not the falsy || the older
      // display path used). Below-reorder = free stock at/under that threshold.
      result = result.filter((r) => {
        const em = r.min_stock_override ?? r.min_stock ?? 0;
        return em > 0 && r.stock_free <= em;
      });
    }

    return result;
  }, [rows, search, typeFilter, availability, alertFilter, zeroStock, belowReorder]);

  // Footer Stock Value rollup across the currently filtered set. Sums the
  // same cost_total the body cells render (so footer can never disagree with
  // the body). wip_qty/queued_qty/queued_for_other_builds_qty/
  // consumed_by_other_builds_qty are excluded — cost_total reflects the 5
  // physical buckets only.
  const footerTotals = useMemo(() => {
    let sum_cost_total = 0;
    for (const r of filtered) {
      sum_cost_total += Number(r.cost_total ?? 0);
    }
    return { sum_cost_total, filteredCount: filtered.length };
  }, [filtered]);

  const clearFilters = () => {
    setSearch("");
    setAvailability("all");
    setAlertFilter("all");
    setTypeFilter("all");
    setBelowReorder(false);
    setZeroStock(false);
  };

  const AVAIL_OPTS: { v: AvailabilityFilter; label: string }[] = [
    { v: "all",               label: "All" },
    { v: "in_store",          label: "In Store" },
    { v: "at_vendor",         label: "At Vendor" },
    { v: "in_production",     label: "In Production" },
    { v: "ready_to_dispatch", label: "Ready to Dispatch" },
    { v: "negative",          label: "Negative" },
  ];

  const TYPE_OPTS: { v: TypeFilter; label: string }[] = [
    { v: "all",           label: "All Types" },
    { v: "raw_material",  label: "Raw Material" },
    { v: "component",     label: "Component" },
    { v: "bought_out",    label: "Bought Out" },
    { v: "sub_assembly",  label: "Sub Assembly" },
    { v: "finished_good", label: "Finished Good" },
    { v: "consumable",    label: "Consumable" },
  ];

  return (
    <div className="p-4 md:p-6 space-y-4">

      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <div>
        <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
          <Shield className="h-5 w-5 text-blue-600" />
          Stock Register
        </h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Real-time view of all inventory across store, vendors, and production
        </p>
      </div>

      {rolledCostFailed && (
        <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          Sub-assembly and finished-good costs could not be loaded from their BOM, so their Stock Value shows ₹0. Refresh the page; if it stays, report it.
        </div>
      )}

      {/* ── Stat chips ─────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap gap-2">
        <StatChip
          label="Total Items"
          value={chips.total}
          colour="slate"
          onClick={clearFilters}
          active={!anyFilterActive}
        />
        <StatChip
          label="In Store"
          value={chips.inStore}
          colour="green"
          onClick={() => setAvailability((v) => (v === "in_store" ? "all" : "in_store"))}
          active={availability === "in_store"}
        />
        <StatChip
          label="At Vendor"
          value={chips.atVendor}
          colour="amber"
          onClick={() => setAvailability((v) => (v === "at_vendor" ? "all" : "at_vendor"))}
          active={availability === "at_vendor"}
        />
        {chips.negative > 0 && (
          <StatChip
            label="Negative"
            value={chips.negative}
            colour="rose"
            onClick={() => setAvailability((v) => (v === "negative" ? "all" : "negative"))}
            active={availability === "negative"}
          />
        )}
        <StatChip
          label="Needs Attention"
          value={chips.needsAttention}
          colour={chips.needsAttention > 0 ? "red" : "slate"}
          onClick={() => setAlertFilter((v) => (v === "needs_attention" ? "all" : "needs_attention"))}
          active={alertFilter === "needs_attention"}
        />
      </div>

      {/* ── Filters ────────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap gap-2 items-center">
        {/* Search */}
        <div className="relative flex-1 min-w-[240px] max-w-sm">
          <svg
            className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
            />
          </svg>
          <Input
            placeholder="Search by item name, code, or drawing number..."
            className="pl-9 h-9 text-sm"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {/* Location */}
        <Select value={availability} onValueChange={(v) => setAvailability(v as AvailabilityFilter)}>
          <SelectTrigger className="h-9 w-[170px] text-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {AVAIL_OPTS.map((opt) => (
              <SelectItem key={opt.v} value={opt.v}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {/* Type */}
        <Select value={typeFilter} onValueChange={(v) => setTypeFilter(v as TypeFilter)}>
          <SelectTrigger className="h-9 w-[160px] text-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TYPE_OPTS.map((opt) => (
              <SelectItem key={opt.v} value={opt.v}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {/* Status */}
        <Select value={alertFilter} onValueChange={(v) => setAlertFilter(v as AlertFilter)}>
          <SelectTrigger className="h-9 w-[160px] text-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Statuses</SelectItem>
            <SelectItem value="needs_attention">Needs Attention</SelectItem>
            <SelectItem value="critical">Needs Reorder</SelectItem>
            <SelectItem value="warning">Running Low</SelectItem>
            <SelectItem value="locked">Engaged</SelectItem>
            <SelectItem value="healthy">Healthy</SelectItem>
          </SelectContent>
        </Select>

        {/* Phase 2 toggles — below-reorder & zero-stock (default off; inert). */}
        <Button
          variant={belowReorder ? "secondary" : "outline"}
          size="sm"
          className="h-9 text-xs"
          aria-pressed={belowReorder}
          onClick={() => setBelowReorder((v) => !v)}
        >
          Below Reorder
        </Button>
        <Button
          variant={zeroStock ? "secondary" : "outline"}
          size="sm"
          className="h-9 text-xs"
          aria-pressed={zeroStock}
          onClick={() => setZeroStock((v) => !v)}
        >
          Zero Stock
        </Button>

        {anyFilterActive && (
          <Button
            variant="ghost"
            size="sm"
            className="h-8 text-xs text-slate-500 hover:text-slate-800"
            onClick={clearFilters}
          >
            Clear filters
          </Button>
        )}

        {/* Columns + Export — right-aligned */}
        <div className="ml-auto flex items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="h-9">
                <Columns3 className="h-4 w-4 mr-1.5" />
                Columns
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>Optional columns</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuCheckboxItem
                checked={showReorder}
                onCheckedChange={(v) => setShowReorder(!!v)}
              >
                Reorder Level
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                checked={showAimed}
                onCheckedChange={(v) => setShowAimed(!!v)}
              >
                Aimed Qty
              </DropdownMenuCheckboxItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {canExport && (
            <Button
              variant="outline"
              size="sm"
              className="h-9"
              disabled={isExporting}
              onClick={() => handleExport("view")}
            >
              <Download className="h-4 w-4 mr-1.5" />
              {isExporting ? "Exporting…" : "Export view"}
            </Button>
          )}
          {canExport && (
            <Button
              variant="outline"
              size="sm"
              className="h-9"
              disabled={isExporting}
              onClick={() => handleExport("all")}
            >
              <Download className="h-4 w-4 mr-1.5" />
              {isExporting ? "Exporting…" : "Export all items"}
            </Button>
          )}
          {canExport && (
            <Button
              variant="outline"
              size="sm"
              className="h-9"
              disabled={isExporting}
              onClick={() => setPeriodModalOpen(true)}
            >
              <Download className="h-4 w-4 mr-1.5" />
              Export period
            </Button>
          )}
        </div>
      </div>

      {/* ── Table ──────────────────────────────────────────────────────────── */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="overflow-x-auto overflow-y-auto max-h-[calc(100vh-280px)]">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-slate-100 shadow-sm">
              <tr className="border-b-2 border-slate-300">
                <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                  Item
                </th>
                <th className="text-left px-3 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider whitespace-nowrap">
                  Drawing Number
                </th>
                <th className="text-left px-3 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider whitespace-nowrap">
                  Type
                </th>
                <ColHeader
                  label="In Store"
                  tip="Physically available in store, ready to use — the only bucket counted as closing stock. Deliberately excludes At Vendor, WIP, and other in-progress buckets, which stay visible in their own columns."
                />
                <ColHeader
                  label="Awaiting Process"
                  tip="Made but not finished — back in the factory and waiting for its next outside process (RM Conversion output, or a GRN not marked Final whose route still has an outside step). Not closing stock and never used in assembly; the next DC sends it out first."
                />
                <ColHeader
                  label="At Vendor"
                  tip="Sent for processing via Delivery Challan and not yet back. Lots already back in the factory on a GRN are shown under On GRN instead."
                />
                <ColHeader
                  label="On GRN"
                  tip="Back in the factory on a GRN (QC done) but not posted to Store. Not closing stock. 'Not finished' parts still have an outside process left on their route — they go on the next DC and are never used in assembly."
                />
                <ColHeader
                  label="WIP"
                  tip="This item's own work orders currently in progress"
                />
                <ColHeader
                  label="Queued"
                  tip="This item's own work orders raised but still awaiting materials"
                />
                <ColHeader
                  label="Queued for Other Builds"
                  tip="Quantity of this item required as a BOM component by another item's work order that is still awaiting materials — projected demand, not yet issued"
                />
                <ColHeader
                  label="Consumed by Other Builds"
                  tip="Quantity of this item already issued into WIP for a build (own physical stock_in_subassembly_wip + stock_in_fg_wip buckets)"
                />
                <ColHeader
                  label="Ready to Ship"
                  tip="Completed finished goods awaiting dispatch"
                />
                {/* ── Stock Value — cost_total (qty × standard_cost, summed across all
                     Phase-13 buckets). The per-bucket breakdown lives in the item
                     drill-down panel instead of as separate columns here. ── */}
                {!hideCosts && (
                  <th className="text-right px-3 py-3 text-xs font-semibold text-slate-700 uppercase tracking-wider whitespace-nowrap border-l border-border">
                    Stock Value
                  </th>
                )}
                {showReorder && (
                  <th className="text-right px-3 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider whitespace-nowrap">
                    Reorder Level
                  </th>
                )}
                {showAimed && (
                  <th className="text-right px-3 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider whitespace-nowrap">
                    Aimed Qty
                  </th>
                )}
                <th className="text-left px-3 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider whitespace-nowrap">
                  Status
                </th>
                <th className="text-left px-3 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider whitespace-nowrap">
                  Action
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isLoading ? (
                <tr>
                  <td colSpan={12 + (showReorder ? 1 : 0) + (showAimed ? 1 : 0) - (hideCosts ? 1 : 0)} className="text-center py-12 text-slate-400 text-sm">
                    Loading…
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={12 + (showReorder ? 1 : 0) + (showAimed ? 1 : 0) - (hideCosts ? 1 : 0)} className="py-16">
                    <div className="flex flex-col items-center gap-3">
                      <Package className="h-10 w-10 text-slate-300" />
                      <div className="text-center">
                        <p className="font-medium text-slate-600">No items found</p>
                        <p className="text-sm text-slate-400 mt-0.5">
                          {rows.length === 0
                            ? "No stock data yet. Import items via Settings → Data Import → Items"
                            : "Try adjusting your search or filters"}
                        </p>
                      </div>
                    </div>
                  </td>
                </tr>
              ) : (
                filtered.map((row) => {
                  const minReq = row.min_stock_override || row.min_stock || 0;

                  return (
                    <tr
                      key={row.id}
                      className="odd:bg-white even:bg-slate-50/70 hover:bg-blue-50/50 cursor-pointer transition-colors"
                      onClick={() => { setSelectedItem(row); setLedgerOpen(true); }}
                    >
                      {/* Item — name/description only. The code/drawing line was a
                          duplicate of the dedicated Drawing Number column. */}
                      <td className="px-4 py-3 max-w-[280px]">
                        <p className="text-sm font-medium text-slate-800 leading-snug">
                          {row.description}
                        </p>
                      </td>

                      {/* Drawing Number */}
                      <td className="px-3 py-3 whitespace-nowrap">
                        {row.drawing_number ? (
                          <span className="text-sm font-mono tabular-nums text-slate-700">
                            {row.drawing_number}
                          </span>
                        ) : (
                          <span className="text-slate-400 text-sm select-none">—</span>
                        )}
                      </td>

                      {/* Type */}
                      <td className="px-3 py-3">
                        <TypeBadge type={row.item_type} />
                      </td>

                      {/* In Store */}
                      <td className="px-3 py-3 text-right">
                        <Num value={row.stock_free} bold={row.stock_free > 0} />
                      </td>

                      {/* Awaiting Process */}
                      <td className="px-3 py-3 text-right">
                        <Num value={row.stock_awaiting_process} />
                      </td>

                      {/* At Vendor */}
                      <td className="px-3 py-3 text-right">
                        <Num value={row.stock_in_process} />
                      </td>

                      {/* On GRN */}
                      <td className="px-3 py-3 text-right" title={row.on_grn_grns ?? undefined}>
                        <Num value={row.stock_on_grn} />
                        {row.stock_on_grn_unfinished > 0 && (
                          <p className="text-[10px] leading-tight text-red-700 whitespace-nowrap">
                            {formatNumber(row.stock_on_grn_unfinished)} not finished
                          </p>
                        )}
                      </td>

                      {/* WIP */}
                      <td className="px-3 py-3 text-right">
                        <Num value={row.wip_qty} />
                      </td>

                      {/* Queued */}
                      <td className="px-3 py-3 text-right">
                        <Num value={row.queued_qty} />
                      </td>

                      {/* Queued for Other Builds */}
                      <td className="px-3 py-3 text-right">
                        <Num value={row.queued_for_other_builds_qty} />
                      </td>

                      {/* Consumed by Other Builds */}
                      <td className="px-3 py-3 text-right">
                        <Num value={row.consumed_by_other_builds_qty} />
                      </td>

                      {/* Ready to Ship */}
                      <td className="px-3 py-3 text-right">
                        <Num value={row.stock_in_fg_ready} />
                      </td>

                      {/* Stock Value — cost_total, replaces the 6 per-bucket cost
                          columns; the breakdown lives in the drill-down panel. */}
                      {!hideCosts && (
                        <td className="px-3 py-3 text-right whitespace-nowrap border-l border-border">
                          <span className="text-sm font-mono tabular-nums font-semibold text-slate-800">
                            {formatCurrency(row.cost_total)}
                          </span>
                          {row.unpriced_parts > 0 && (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span className="ml-1.5 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-700 align-middle">
                                  partial
                                </span>
                              </TooltipTrigger>
                              <TooltipContent>
                                {row.unpriced_parts} BOM part{row.unpriced_parts === 1 ? "" : "s"} have no cost. Open the item to see them.
                              </TooltipContent>
                            </Tooltip>
                          )}
                        </td>
                      )}

                      {/* Reorder Level (optional column) */}
                      {showReorder && (
                        <td className="px-3 py-3 text-right">
                          {minReq > 0 ? (
                            <span className="text-sm font-mono tabular-nums text-slate-500">
                              {formatNumber(minReq)}
                            </span>
                          ) : (
                            <span className="text-slate-300 text-sm select-none">—</span>
                          )}
                        </td>
                      )}

                      {/* Aimed Qty (optional column) */}
                      {showAimed && (
                        <td className="px-3 py-3 text-right">
                          {(row as any).aimed_stock > 0 ? (
                            <span className="text-sm font-mono tabular-nums text-slate-500">
                              {formatNumber((row as any).aimed_stock)}
                            </span>
                          ) : (
                            <span className="text-slate-300 text-sm select-none">—</span>
                          )}
                        </td>
                      )}

                      {/* Status */}
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {row.stock_alert_level === 'critical' ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold border whitespace-nowrap bg-red-50 text-red-700 border-red-200">
                              Action Required
                            </span>
                          ) : (
                            <StockStatusBadge
                              alertLevel={row.stock_alert_level ?? "healthy"}
                              totalStock={
                                row.stock_free +
                                row.stock_awaiting_process +
                                row.stock_in_process +
                                row.stock_on_grn +
                                row.stock_in_subassembly_wip +
                                row.stock_in_fg_wip +
                                row.stock_in_fg_ready
                              }
                            />
                          )}
                          {row.needs_verification && (
                            <PendingVerificationBadge
                              varianceQty={row.variance_qty}
                              valueAtStake={row.value_at_stake}
                            />
                          )}
                        </div>
                      </td>

                      {/* Action */}
                      <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            className="text-xs font-medium text-slate-500 border border-slate-200 rounded px-2 py-1 hover:bg-slate-50 transition-colors whitespace-nowrap flex items-center gap-1"
                            onClick={() => { setSelectedItem(row); setLedgerOpen(true); }}
                          >
                            <BarChart2 className="h-3 w-3" /> Ledger
                          </button>
                          {(() => {
                            const t = row.item_type;
                            if (t === "raw_material" || t === "bought_out" || t === "consumable") {
                              return (
                                <button
                                  className="text-xs font-medium text-blue-700 border border-blue-200 rounded px-2 py-1 hover:bg-blue-50 transition-colors whitespace-nowrap"
                                  onClick={() => navigate("/purchase-orders/new", {
                                    state: {
                                      prefillItem: {
                                        item_id: row.id,
                                        item_code: row.item_code,
                                        description: row.description,
                                        unit: row.unit,
                                        hsn_sac_code: row.hsn_sac_code,
                                      },
                                    },
                                  })}
                                >
                                  Raise PO
                                </button>
                              );
                            }
                            if (t === "component") {
                              return (
                                <button
                                  className="text-xs font-medium text-slate-700 border border-slate-200 rounded px-2 py-1 hover:bg-slate-50 transition-colors whitespace-nowrap"
                                  onClick={() => navigate("/delivery-challans/new", {
                                    state: {
                                      prefillItem: {
                                        item_id: row.id,
                                        item_code: row.item_code,
                                        description: row.description,
                                        unit: row.unit,
                                        hsn_sac_code: row.hsn_sac_code,
                                      },
                                    },
                                  })}
                                >
                                  Raise Job Card
                                </button>
                              );
                            }
                            if (t === "sub_assembly" || t === "finished_good") {
                              return (
                                <button
                                  className="text-xs font-medium text-emerald-700 border border-emerald-200 rounded px-2 py-1 hover:bg-emerald-50 transition-colors whitespace-nowrap"
                                  onClick={() => navigate(t === "sub_assembly" ? "/sub-assembly-work-orders" : "/finished-good-work-orders", {
                                    state: {
                                      prefillItem: {
                                        item_id: row.id,
                                        item_code: row.item_code,
                                        description: row.description,
                                        unit: row.unit,
                                        hsn_sac_code: row.hsn_sac_code,
                                      },
                                    },
                                  })}
                                >
                                  Assembly Order
                                </button>
                              );
                            }
                            return null;
                          })()}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            <tfoot className="sticky bottom-0 z-20 bg-white">
              <tr className="border-t-2 border-border">
                {/* Item col — label + filtered count */}
                <td className="px-4 py-3 align-top">
                  <p className="text-xs font-semibold text-slate-700 uppercase tracking-wider">
                    TOTAL (filtered)
                  </p>
                  <p className="text-[11px] text-slate-500 font-mono leading-none mt-0.5">
                    ({footerTotals.filteredCount} item{footerTotals.filteredCount === 1 ? "" : "s"})
                  </p>
                </td>

                {/* Drawing Number */}
                <td className="px-3 py-3" />
                {/* Type */}
                <td className="px-3 py-3" />
                {/* In Store qty */}
                <td className="px-3 py-3" />
                {/* Awaiting Process qty */}
                <td className="px-3 py-3" />
                {/* At Vendor qty */}
                <td className="px-3 py-3" />
                {/* On GRN qty */}
                <td className="px-3 py-3" />
                {/* WIP qty */}
                <td className="px-3 py-3" />
                {/* Queued qty */}
                <td className="px-3 py-3" />
                {/* Queued for Other Builds qty */}
                <td className="px-3 py-3" />
                {/* Consumed by Other Builds qty */}
                <td className="px-3 py-3" />
                {/* Ready to Ship qty */}
                <td className="px-3 py-3" />

                {/* Stock Value */}
                {!hideCosts && (
                  <td className="px-3 py-3 text-right whitespace-nowrap border-l border-border">
                    <span className="text-base font-mono tabular-nums font-semibold text-slate-900">
                      {formatCurrency(footerTotals.sum_cost_total)}
                    </span>
                  </td>
                )}

                {showReorder && <td className="px-3 py-3" />}
                {showAimed && <td className="px-3 py-3" />}
                {/* Status */}
                <td className="px-3 py-3" />
                {/* Action */}
                <td className="px-3 py-3" />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Row count */}
      {!isLoading && filtered.length > 0 && (
        <p className="text-xs text-slate-400 text-right tabular-nums">
          Showing {filtered.length} of {rows.length} items
        </p>
      )}

      <MoveAwaitingProcessDialog
        open={moveDirection !== null}
        onOpenChange={(v) => { if (!v) setMoveDirection(null); }}
        direction={moveDirection ?? "to_store"}
        item={selectedItem}
        onMoved={(r) => setSelectedItem((cur) => cur ? { ...cur, stock_free: r.stock_free, stock_awaiting_process: r.stock_awaiting_process } : cur)}
      />

      <StockPeriodExportModal
        open={periodModalOpen}
        onClose={() => setPeriodModalOpen(false)}
        isExporting={isExporting}
        onExport={handlePeriodExport}
      />

      {/* Overlay */}
      {ledgerOpen && (
        <div
          className="fixed inset-0 bg-black/30 z-40"
          onClick={() => setLedgerOpen(false)}
        />
      )}

      {/* Stock Ledger Side Panel */}
      <div
        className={`fixed right-0 top-0 h-full w-[420px] bg-white shadow-2xl z-50 flex flex-col transition-transform duration-300 ease-in-out ${
          ledgerOpen ? "translate-x-0" : "translate-x-full"
        }`}
      >
        {selectedItem && (
          <>
            {/* Panel header */}
            <div className="flex items-start justify-between px-4 py-3 border-b border-slate-200 shrink-0">
              <div className="min-w-0 pr-2">
                <p className="text-[11px] font-mono text-slate-400 leading-none mb-1">{selectedItem.item_code}</p>
                <p className="text-sm font-semibold text-slate-800 leading-snug">{selectedItem.description}</p>
              </div>
              <button
                onClick={() => setLedgerOpen(false)}
                className="text-slate-400 hover:text-slate-700 p-1 shrink-0 mt-0.5"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Stock summary */}
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 shrink-0">
              <div className="flex items-baseline gap-1.5">
                <span className={`text-2xl font-bold tabular-nums ${
                  selectedItem.stock_free < 0 ? "text-rose-600" :
                  selectedItem.stock_free === 0 ? "text-red-600" :
                  selectedItem.effective_min_stock > 0 && selectedItem.stock_free <= selectedItem.effective_min_stock ? "text-amber-600" :
                  "text-emerald-600"
                }`}>
                  {formatNumber(selectedItem.stock_free)}
                </span>
                <span className="text-sm text-slate-500">{selectedItem.unit} in store</span>
              </div>
              {selectedItem.stock_awaiting_process !== 0 && (
                <p className="text-xs mt-0.5 text-amber-700">
                  {formatNumber(selectedItem.stock_awaiting_process)} {selectedItem.unit} awaiting next process — not in Store, not for assembly
                </p>
              )}
              {selectedItem.stock_on_grn > 0 && (
                <p className="text-xs mt-0.5">
                  <span className="text-slate-500">{formatNumber(selectedItem.stock_on_grn)} on GRN, not in Store</span>
                  {selectedItem.stock_on_grn_unfinished > 0 && (
                    <span className="text-red-700">
                      {" "}· {formatNumber(selectedItem.stock_on_grn_unfinished)} not finished
                      {selectedItem.on_grn_next_processes ? ` (next: ${selectedItem.on_grn_next_processes})` : ""}
                    </span>
                  )}
                  {selectedItem.on_grn_grns && <span className="text-slate-400"> — {selectedItem.on_grn_grns}</span>}
                </p>
              )}
              {(selectedItem.stock_in_process > 0 || (selectedItem.stock_in_subassembly_wip + selectedItem.stock_in_fg_wip) > 0) && (
                <p className="text-xs text-slate-400 mt-0.5">
                  {selectedItem.stock_in_process > 0 && `${formatNumber(selectedItem.stock_in_process)} at vendor`}
                  {selectedItem.stock_in_process > 0 && (selectedItem.stock_in_subassembly_wip + selectedItem.stock_in_fg_wip) > 0 && " · "}
                  {(selectedItem.stock_in_subassembly_wip + selectedItem.stock_in_fg_wip) > 0 && `${formatNumber(selectedItem.stock_in_subassembly_wip + selectedItem.stock_in_fg_wip)} in production`}
                </p>
              )}
              {/* Stock Value breakdown — the 5-way per-bucket detail the grid used
                  to render as 6 separate cost columns, moved here since the grid
                  now shows a single Stock Value (cost_total) column. Same
                  !hideCosts gate as the grid column — same roles see it. */}
              {!hideCosts && (
                <div className="mt-2 pt-2 border-t border-slate-200">
                  <p className="text-[11px] uppercase tracking-wide text-slate-400 font-semibold mb-1">
                    Stock Value
                  </p>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs">
                    <span className="text-slate-500">In Store</span>
                    <span className="text-right font-mono tabular-nums text-slate-600">{formatCurrency(selectedItem.cost_free)}</span>
                    <span className="text-slate-500">Awaiting Process</span>
                    <span className="text-right font-mono tabular-nums text-slate-600">{formatCurrency(selectedItem.cost_awaiting_process)}</span>
                    <span className="text-slate-500">At Vendor</span>
                    <span className="text-right font-mono tabular-nums text-slate-600">{formatCurrency(selectedItem.cost_in_process)}</span>
                    <span className="text-slate-500">On GRN</span>
                    <span className="text-right font-mono tabular-nums text-slate-600">{formatCurrency(selectedItem.cost_on_grn)}</span>
                    <span className="text-slate-500">Sub-Assy WIP</span>
                    <span className="text-right font-mono tabular-nums text-slate-600">{formatCurrency(selectedItem.cost_in_subassembly_wip)}</span>
                    <span className="text-slate-500">FG WIP</span>
                    <span className="text-right font-mono tabular-nums text-slate-600">{formatCurrency(selectedItem.cost_in_fg_wip)}</span>
                    <span className="text-slate-500">FG Ready</span>
                    <span className="text-right font-mono tabular-nums text-slate-600">{formatCurrency(selectedItem.cost_in_fg_ready)}</span>
                    <span className="text-slate-700 font-semibold pt-0.5 border-t border-slate-200">Total</span>
                    <span className="text-right font-mono tabular-nums font-semibold text-slate-800 pt-0.5 border-t border-slate-200">{formatCurrency(selectedItem.cost_total)}</span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1">
                    Unit cost {formatCurrency(selectedItem.unit_cost)}
                    {selectedItem.unit_cost_source === "bom_rollup" && " · from BOM"}
                    {selectedItem.unit_cost_source === "unpriced" && " · no cost"}
                    {selectedItem.unit_cost_source === "error" && " · could not load"}
                  </p>
                  {selectedItem.unpriced_parts > 0 && (
                    <div className="mt-1.5 rounded border border-amber-200 bg-amber-50 px-2 py-1.5">
                      <p className="text-[11px] font-semibold text-amber-700">
                        Partial: {selectedItem.unpriced_parts} BOM part{selectedItem.unpriced_parts === 1 ? "" : "s"} have no cost
                      </p>
                      {unpricedLoading && <p className="text-[11px] text-slate-500">Loading…</p>}
                      {unpricedError && <p className="text-[11px] text-red-600">{(unpricedError as Error).message}</p>}
                      {unpricedParts.length > 0 && (
                        <ul className="mt-1 max-h-40 overflow-y-auto text-[11px] text-slate-600 space-y-0.5">
                          {unpricedParts.map((p) => (
                            <li key={p.part_item_id} className="flex justify-between gap-2">
                              <span className="truncate">
                                <span className="font-mono">{p.item_code}</span>
                                {p.via_item_code && <span className="text-slate-400"> · in {p.via_item_code}</span>}
                              </span>
                              <span className="font-mono tabular-nums shrink-0">{formatNumber(p.qty_per_unit)}/unit</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              )}
              {(() => {
                // Pending QC lives here (drill-down) rather than the grid — it's
                // transient workflow state, relevant only to items with an open
                // in-QC GRN, not permanent item data.
                const pqc = pendingQcMap.get(selectedItem.id);
                if (!pqc || pqc.qty === 0) return null;
                return (
                  <p className="text-xs text-amber-600 mt-1">
                    ⏳ {formatNumber(pqc.qty)} {selectedItem.unit} awaiting QC — received {new Date(pqc.date).toLocaleDateString('en-IN')} from {pqc.vendor}
                  </p>
                );
              })()}
              <button
                className="text-xs text-blue-600 hover:underline mt-1.5"
                onClick={() => { setLedgerOpen(false); navigate(`/inventory-ledger?item_id=${selectedItem.id}`); }}
              >
                View full ledger →
              </button>
              {canMoveAwaiting && (selectedItem.stock_awaiting_process > 0 || selectedItem.stock_free > 0) && (
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {selectedItem.stock_awaiting_process > 0 && (
                    <button
                      className="text-xs font-medium text-slate-700 border border-slate-200 rounded px-2 py-1 hover:bg-white transition-colors"
                      onClick={() => setMoveDirection("to_store")}
                    >
                      Move to Store…
                    </button>
                  )}
                  {selectedItem.stock_free > 0 && (
                    <button
                      className="text-xs font-medium text-slate-700 border border-slate-200 rounded px-2 py-1 hover:bg-white transition-colors"
                      onClick={() => setMoveDirection("to_awaiting")}
                    >
                      Move to Awaiting…
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Movements table */}
            <div className="flex-1 overflow-y-auto">
              {movementsLoading ? (
                <p className="text-sm text-slate-400 p-4 animate-pulse">Loading movements…</p>
              ) : movements.length === 0 ? (
                <div className="p-8 text-center text-slate-400">
                  <p className="text-sm">No stock movements recorded yet for this item</p>
                </div>
              ) : (
                <table className="w-full border-collapse text-xs">
                  <colgroup>
                    <col style={{ width: "90px" }} />
                    <col />
                    <col style={{ width: "56px" }} />
                    <col style={{ width: "56px" }} />
                    <col style={{ width: "70px" }} />
                  </colgroup>
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 z-10">
                    <tr>
                      <th className="text-left px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide">Date</th>
                      <th className="text-left px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide">Reference</th>
                      <th className="text-right px-3 py-2 text-xs font-semibold text-emerald-600 uppercase tracking-wide">In</th>
                      <th className="text-right px-3 py-2 text-xs font-semibold text-red-500 uppercase tracking-wide">Out</th>
                      <th className="text-right px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide">Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {movements.map((m: StockMovement) => {
                      const docIconMap: Record<StockMovement['document_type'], React.ReactNode> = {
                        grn:           <ArrowDownCircle className="h-3 w-3 text-emerald-500 shrink-0" />,
                        dc:            <ArrowUpCircle className="h-3 w-3 text-amber-500 shrink-0" />,
                        assembly_order:<Package className="h-3 w-3 text-blue-500 shrink-0" />,
                        adjustment:    <BarChart2 className="h-3 w-3 text-slate-400 shrink-0" />,
                        opening_stock: <Database className="h-3 w-3 text-slate-400 shrink-0" />,
                      };
                      const refHrefMap: Record<StockMovement['document_type'], string | null> = {
                        grn:           m.document_id ? `/grn/${m.document_id}` : null,
                        dc:            m.document_id ? `/delivery-challans/${m.document_id}` : null,
                        assembly_order:m.document_id ? `/assembly-orders/${m.document_id}` : null,
                        adjustment:    null,
                        opening_stock: null,
                      };
                      const refHref = refHrefMap[m.document_type];
                      const balanceColor =
                        m.running_balance < 0 ? "text-rose-600" :
                        m.running_balance === 0 ? "text-red-600" :
                        selectedItem.effective_min_stock > 0 && m.running_balance <= selectedItem.effective_min_stock ? "text-amber-600" :
                        "text-slate-800";
                      return (
                        <tr key={m.id} className="border-b border-slate-50 hover:bg-slate-50/50">
                          <td className="px-3 py-2 text-slate-500 whitespace-nowrap">
                            {format(new Date(m.movement_date), "dd MMM yy")}
                          </td>
                          <td className="px-3 py-2 max-w-[140px]">
                            <div className="flex items-center gap-1 min-w-0">
                              {docIconMap[m.document_type]}
                              {refHref ? (
                                <button
                                  className="font-mono text-blue-700 hover:underline truncate text-left leading-tight"
                                  onClick={() => { setLedgerOpen(false); navigate(refHref); }}
                                >
                                  {m.document_number}
                                </button>
                              ) : (
                                <span className="font-mono text-slate-500 truncate">{m.document_number}</span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {m.movement_type === "in"
                              ? <span className="text-emerald-600 font-semibold">+{formatNumber(m.quantity)}</span>
                              : <span className="text-slate-300">—</span>}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {m.movement_type === "out"
                              ? <span className="text-red-500 font-semibold">−{formatNumber(m.quantity)}</span>
                              : <span className="text-slate-300">—</span>}
                          </td>
                          <td className={`px-3 py-2 text-right font-mono tabular-nums font-semibold ${balanceColor}`}>
                            {formatNumber(m.running_balance)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ── Export ─────────────────────────────────────────────────────────────────────

export default function StockRegister() {
  return (
    <StockRegisterErrorBoundary>
      <StockRegisterInner />
    </StockRegisterErrorBoundary>
  );
}
