import { useState, useEffect } from "react";
import { Download, AlertCircle } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useQuery } from "@tanstack/react-query";
import { todayIST, monthRange, previousMonth, fyStartIST } from "@/lib/date-ist";
import {
  fetchBomStructure,
  parentLabel,
  PERIOD_ITEM_TYPES,
  type BomParentType,
  type PeriodScope,
} from "@/lib/stock-period-scope";

/**
 * Which register to export. "store" is Closing Stock (Store only, plus the optional
 * At Vendor sheet) — the default, as before. "total_held" is the bank view: stock
 * held until despatched, from rpc_stock_register_total_held (a separate report,
 * never Closing Stock).
 */
export type StockPeriodRegister = "store" | "total_held";

export interface StockPeriodExportOptions {
  register: StockPeriodRegister;
  from: string;
  to: string;
  includeAtVendor: boolean;
  includeZeroRows: boolean;
  /** What to export. Defaults to all items — the export as it was before. */
  scope: PeriodScope;
}

type ScopeKind = "all" | "type" | BomParentType;
const ALL_PARENTS = "__all__";

/** Turn the modal's three controls into a scope. Exported for tests. */
export function buildScope(kind: ScopeKind, itemType: string, parentId: string): PeriodScope {
  if (kind === "all") return { kind: "all" };
  if (kind === "type") return { kind: "type", itemType };
  return { kind: "bom", parentType: kind, parentId: parentId === ALL_PARENTS ? null : parentId };
}

interface Props {
  open: boolean;
  onClose: () => void;
  isExporting: boolean;
  onExport: (opts: StockPeriodExportOptions) => Promise<void>;
}

const monthStartIST = () => `${todayIST().slice(0, 7)}-01`;

export function validatePeriod(from: string, to: string, today: string): string | null {
  if (!from || !to) return "Both From and To dates are required.";
  if (from > to) return "From date must be on or before To date.";
  if (to > today) return "To date cannot be in the future.";
  return null;
}

export function StockPeriodExportModal({ open, onClose, isExporting, onExport }: Props) {
  const [register, setRegister] = useState<StockPeriodRegister>("store");
  const [from, setFrom] = useState(monthStartIST());
  const [to, setTo] = useState(todayIST());
  const [month, setMonth] = useState("");
  const [includeAtVendor, setIncludeAtVendor] = useState(true);
  const [includeZeroRows, setIncludeZeroRows] = useState(false);
  const [scopeKind, setScopeKind] = useState<ScopeKind>("all");
  const [itemType, setItemType] = useState(PERIOD_ITEM_TYPES[0].value);
  const [parentId, setParentId] = useState(ALL_PARENTS);

  const isBom = scopeKind === "sub_assembly" || scopeKind === "finished_good";
  const { data: bom, isLoading: bomLoading, error: bomError } = useQuery({
    queryKey: ["bom-structure-for-export"],
    queryFn: fetchBomStructure,
    enabled: open && isBom,
    staleTime: 5 * 60 * 1000,
  });
  const parentOptions = (bom?.parents ?? []).filter((p) => p.item_type === scopeKind);

  // Fresh defaults on every open so a previous export's selections don't carry over.
  useEffect(() => {
    if (open) {
      setRegister("store");
      setFrom(monthStartIST());
      setTo(todayIST());
      setMonth("");
      setIncludeAtVendor(true);
      setIncludeZeroRows(false);
      setScopeKind("all");
      setItemType(PERIOD_ITEM_TYPES[0].value);
      setParentId(ALL_PARENTS);
    }
  }, [open]);

  const today = todayIST();
  const error = validatePeriod(from, to, today);

  const setRange = (f: string, t: string) => {
    setFrom(f);
    setTo(t > today ? today : t);
  };

  const pickMonth = (m: string) => {
    setMonth(m);
    if (!m) return;
    const r = monthRange(m);
    setRange(r.from, r.to);
  };

  const preset = (kind: "this" | "last" | "fy") => {
    setMonth("");
    if (kind === "this") setRange(monthStartIST(), today);
    else if (kind === "last") {
      const r = monthRange(previousMonth(today.slice(0, 7)));
      setRange(r.from, r.to);
    } else setRange(fyStartIST(today), today);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !isExporting) onClose(); }}>
      <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Export Stock Register — Period</DialogTitle>
          <DialogDescription>
            Opening, inward, outward, adjustment and closing stock per item for a date range
            (whole IST days). Downloads as an Excel (.xlsx) file.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label className="text-xs font-medium text-slate-700">Register</Label>
            <Select value={register} onValueChange={(v) => setRegister(v as StockPeriodRegister)} disabled={isExporting}>
              <SelectTrigger className="h-9 text-sm" aria-label="Register"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="store">In Store (closing stock)</SelectItem>
                <SelectItem value="total_held">Total stock held (until despatch)</SelectItem>
              </SelectContent>
            </Select>
            {register === "total_held" && (
              <p className="text-xs text-slate-500">
                Counts stock in Store, at vendors, awaiting process, in WIP and FG ready, until it is
                despatched, consumed or scrapped. Opening + Purchased + Produced − Consumed − Despatched
                − Scrapped ± Adjustment = Closing.
              </p>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={isExporting} onClick={() => preset("this")}>
              This month
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={isExporting} onClick={() => preset("last")}>
              Last month
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={isExporting} onClick={() => preset("fy")}>
              This FY
            </Button>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-medium text-slate-700">Month</Label>
            <Input
              type="month"
              value={month}
              max={today.slice(0, 7)}
              onChange={(e) => pickMonth(e.target.value)}
              className="h-9 text-sm"
              disabled={isExporting}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-slate-700">From</Label>
              <Input
                type="date"
                value={from}
                max={to || today}
                onChange={(e) => { setMonth(""); setFrom(e.target.value); }}
                className="h-9 text-sm"
                disabled={isExporting}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-slate-700">To</Label>
              <Input
                type="date"
                value={to}
                min={from || undefined}
                max={today}
                onChange={(e) => { setMonth(""); setTo(e.target.value); }}
                className="h-9 text-sm"
                disabled={isExporting}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-medium text-slate-700">What to export</Label>
            <Select
              value={scopeKind}
              onValueChange={(v) => { setScopeKind(v as ScopeKind); setParentId(ALL_PARENTS); }}
              disabled={isExporting}
            >
              <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All items</SelectItem>
                <SelectItem value="type">One item type</SelectItem>
                <SelectItem value="sub_assembly">Sub-assembly wise (BOM components)</SelectItem>
                <SelectItem value="finished_good">Finished good wise (BOM components)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {scopeKind === "type" && (
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-slate-700">Item type</Label>
              <Select value={itemType} onValueChange={setItemType} disabled={isExporting}>
                <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PERIOD_ITEM_TYPES.map((t) => (
                    <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {isBom && (
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-slate-700">
                {scopeKind === "sub_assembly" ? "Sub-assembly" : "Finished good"}
              </Label>
              <Select value={parentId} onValueChange={setParentId} disabled={isExporting || bomLoading || !!bomError}>
                <SelectTrigger className="h-9 text-sm">
                  <SelectValue placeholder={bomLoading ? "Loading…" : undefined} />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  <SelectItem value={ALL_PARENTS}>
                    {scopeKind === "sub_assembly" ? "All sub-assemblies" : "All finished goods"}
                    {bom ? ` (${parentOptions.length})` : ""}
                  </SelectItem>
                  {parentOptions.map((p) => (
                    <SelectItem key={p.id} value={p.id}>{parentLabel(p)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-slate-500">
                Lists each one's direct BOM components with their stock for the period. A component used in
                several is listed under each, so the sheet has no grand total.
              </p>
            </div>
          )}

          {register === "store" && (
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <Checkbox
                checked={includeAtVendor}
                onCheckedChange={(v) => setIncludeAtVendor(v === true)}
                disabled={isExporting}
              />
              <span className="text-sm text-slate-700">Include At Vendor sheet</span>
            </label>
          )}
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <Checkbox
              checked={includeZeroRows}
              onCheckedChange={(v) => setIncludeZeroRows(v === true)}
              disabled={isExporting}
            />
            <span className="text-sm text-slate-700">Include items with no stock or movement</span>
          </label>

          {bomError && isBom && (
            <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
              <span>Could not load the BOM list: {(bomError as Error).message}</span>
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>

        <DialogFooter className="flex flex-row justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={isExporting}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={isExporting || error !== null || (isBom && (bomLoading || !!bomError))}
            onClick={() =>
              onExport({
                register,
                from,
                to,
                includeAtVendor: register === "store" && includeAtVendor,
                includeZeroRows,
                scope: buildScope(scopeKind, itemType, parentId),
              })
            }
          >
            <Download className="h-4 w-4 mr-1" />
            {isExporting ? "Generating…" : "Export"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default StockPeriodExportModal;
