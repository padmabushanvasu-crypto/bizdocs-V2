import { useEffect, useState, type ReactNode } from "react";
import { formatFlowQty, type ItemFlow } from "@/lib/item-flow";
import { ItemFlowTrack } from "@/components/ItemFlowTrack";
import { ItemFlowBody } from "@/components/ItemFlowBody";
import { ItemFlowPanel } from "@/components/ItemFlowPanel";
import { CategoryTags } from "@/components/CategoryTags";
import { PROCUREMENT_INFO, categoryRoute, type ProcurementCode } from "@/lib/procurement-category";

// Stock alerts in the new layout: four columns (Item, Short by, Process flow,
// What to do) with the selected item's full route fixed on the right. On a
// narrow screen each alert is a card and the route opens as a side sheet.
//
// Display only. Every number is the alert row's own value, shown as given; no
// quantity is worked out here. The action in "What to do" is the board's own
// existing button, passed in — this file starts no PO and no work order.

export interface AlertFlowRow {
  id: string;
  item_code: string;
  item_name: string;
  item_type: string;
  severity: string;
  current_stock: number;
  min_stock: number;
  aimed_stock: number;
  shortage: number;
  suggested_reorder_qty: number;
  on_order_qty: number;
  po_numbers: string;
  /** How the item is sourced (items.procurement_category), route order. Optional: absent = not set. */
  procurement_category?: ProcurementCode[];
  /** Qty on POs still in draft / awaiting approval (stock_alerts view). */
  po_awaiting_approval_qty?: number;
  /** Qty still out on open DCs (stock_alerts view). */
  at_vendor_qty?: number;
}

interface Props<T extends AlertFlowRow> {
  rows: T[];
  coveredRows: T[];
  showCovered: boolean;
  onToggleCovered: () => void;
  flows: Map<string, ItemFlow> | undefined;
  flowsLoading: boolean;
  flowError: string | null;
  asOf: Date | null;
  typeLabel: (itemType: string) => string;
  renderAction: (row: T) => ReactNode;
}

const WIDE_QUERY = "(min-width: 1280px)";

/** True when the screen is wide enough to keep the route panel fixed on the right. */
function useWideScreen(): boolean {
  const read = () => {
    try {
      return typeof window.matchMedia === "function" && window.matchMedia(WIDE_QUERY).matches;
    } catch {
      return false;
    }
  };
  const [wide, setWide] = useState(read);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(WIDE_QUERY);
    const onChange = () => setWide(mq.matches);
    onChange();
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);
  return wide;
}

const qty = (n: number | null | undefined) => formatFlowQty(Number(n ?? 0));

function Numbers({ row, unit }: { row: AlertFlowRow; unit: string }) {
  const u = unit ? ` ${unit}` : "";
  const lines: [string, string][] = [
    ["Free stock", `${qty(row.current_stock)}${u}`],
    ["Min stock", `${qty(row.min_stock)}${u}`],
    ["Aimed qty", row.aimed_stock > 0 ? `${qty(row.aimed_stock)}${u}` : "—"],
    ["Short by", `${qty(row.shortage)}${u}`],
    ["Suggested reorder", `${qty(row.suggested_reorder_qty)}${u}`],
    ["On order", row.on_order_qty > 0 ? `${qty(row.on_order_qty)}${u}` : "—"],
    ["PO awaiting approval", (row.po_awaiting_approval_qty ?? 0) > 0 ? `${qty(row.po_awaiting_approval_qty ?? 0)}${u}` : "—"],
    ["At vendor (open DCs)", (row.at_vendor_qty ?? 0) > 0 ? `${qty(row.at_vendor_qty ?? 0)}${u}` : "—"],
    ["PO No.", row.po_numbers || "—"],
    ["Category", (row.procurement_category ?? []).map((c) => PROCUREMENT_INFO[c].label).join(" + ") || "Not set"],
  ];
  return (
    <dl className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 border-t border-slate-100 pt-3 text-xs">
      {lines.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-slate-500">{label}</dt>
          <dd className="m-0 text-right font-mono tabular-nums text-slate-800 break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const GRID = "md:grid md:grid-cols-[minmax(0,1fr)_104px_minmax(240px,1.3fr)_132px] md:gap-4 md:items-start";

export function StockAlertsFlowView<T extends AlertFlowRow>({
  rows, coveredRows, showCovered, onToggleCovered, flows, flowsLoading, flowError, asOf, typeLabel, renderAction,
}: Props<T>) {
  const wide = useWideScreen();
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const shown = showCovered ? [...rows, ...coveredRows] : rows;
  // On a wide screen the panel always shows something: the picked item, or the first one.
  const selected = shown.find((r) => r.id === pickedId) ?? (wide ? shown[0] ?? null : null);
  const selectedFlow = selected ? flows?.get(selected.id) : undefined;

  const pick = (id: string) => {
    setPickedId(id);
    if (!wide) setSheetOpen(true);
  };

  const renderRow = (row: T, muted: boolean) => {
    const flow = flows?.get(row.id);
    const unit = flow?.unit ?? "";
    const isSelected = wide && selected?.id === row.id;
    return (
      <div
        key={row.id}
        role="row"
        aria-selected={isSelected}
        className={`border-b border-slate-100 px-4 py-3 space-y-2 md:space-y-0 ${GRID} ${
          isSelected ? "bg-blue-50/70 shadow-[inset_3px_0_0_#1F55B5]" : "bg-white"
        } ${muted ? "opacity-60" : ""}`}
      >
        <div role="cell" className="min-w-0">
          <button
            type="button"
            onClick={() => pick(row.id)}
            aria-pressed={isSelected}
            aria-label={`${row.item_code} ${row.item_name}. Show process flow.`}
            className="block w-full text-left rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <span className="block font-mono text-xs font-semibold text-slate-900">{row.item_code}</span>
            <span className="block text-sm text-slate-800 leading-snug">{row.item_name}</span>
            <span className="block text-[11px] text-slate-500">{typeLabel(row.item_type)}</span>
          </button>
          {(row.procurement_category?.length ?? 0) > 0 && (
            <CategoryTags codes={row.procurement_category ?? []} className="mt-1" />
          )}
        </div>

        <div role="cell" className="md:text-right">
          <span className="md:hidden text-[11px] uppercase tracking-wide text-slate-500 mr-1.5">Short by</span>
          <span className="font-mono text-sm font-semibold tabular-nums text-red-600">
            {qty(row.shortage)}
            {unit ? ` ${unit}` : ""}
          </span>
          <span className="block text-[11px] text-slate-500 tabular-nums">
            {qty(row.current_stock)} free · min {qty(row.min_stock)}
          </span>
          {row.severity === "negative" && (
            <span className="mt-1 inline-flex items-center px-1.5 py-0.5 rounded border border-red-700 bg-red-600 text-white text-[10px] font-bold">
              ⚠ Count Required
            </span>
          )}
        </div>

        <div role="cell" className="min-w-0">
          <ItemFlowTrack
            flow={flow}
            loading={flowsLoading}
            error={flowError}
            itemLabel={`${row.item_code} ${row.item_name}`}
            onOpen={() => pick(row.id)}
          />
        </div>

        <div role="cell" className="flex flex-wrap items-center gap-2 md:block md:space-y-1">
          {renderAction(row)}
          {(row.procurement_category?.length ?? 0) > 0 && (
            <span className="block text-[11px] leading-snug text-slate-600" data-testid="category-route">
              {categoryRoute(row.procurement_category ?? [])}
            </span>
          )}
          {row.po_numbers && (
            <span className="block font-mono text-[11px] text-slate-600 break-words" title={row.po_numbers}>
              {row.po_numbers}
            </span>
          )}
        </div>
      </div>
    );
  };

  const empty = rows.length === 0 && coveredRows.length === 0;

  return (
    <div className="flex-1 min-h-[360px] flex overflow-hidden" data-testid="alerts-flow-view">
      <div className="flex-1 min-w-0 overflow-y-auto">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 border-b border-slate-100 text-[11px] text-slate-500" aria-hidden="true">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-slate-400" />a step
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-flex items-center justify-center h-4 px-1.5 rounded-full bg-blue-600 text-white text-[10px] font-semibold">40</span>
            stock is here
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-flex items-center justify-center h-4 px-1.5 rounded-full border border-blue-600 text-blue-700 text-[10px] font-semibold">3</span>
            waiting to go to this step
          </span>
        </div>

        <div role="table" aria-label="Stock alerts">
          <div
            role="row"
            className={`hidden sticky top-0 z-10 bg-slate-50 border-b border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-500 uppercase tracking-wide ${GRID}`}
          >
            <span role="columnheader">Item</span>
            <span role="columnheader" className="md:text-right">Short by</span>
            <span role="columnheader">Process flow</span>
            <span role="columnheader">What to do</span>
          </div>

          {empty ? (
            <p className="px-4 py-8 text-center text-sm text-slate-400">No items match this filter.</p>
          ) : (
            <>
              {rows.map((row) => renderRow(row, false))}
              {coveredRows.length > 0 && (
                <>
                  <div className="bg-slate-50 border-b border-slate-100 px-4 py-1.5">
                    <button
                      type="button"
                      onClick={onToggleCovered}
                      className="flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800"
                    >
                      <span className={`transition-transform ${showCovered ? "rotate-90" : ""}`}>›</span>
                      {showCovered ? "Hide" : "Show"} {coveredRows.length} item{coveredRows.length !== 1 ? "s" : ""} covered by an open PO
                    </button>
                  </div>
                  {showCovered && coveredRows.map((row) => renderRow(row, true))}
                </>
              )}
            </>
          )}
        </div>
      </div>

      {wide && (
        <aside
          aria-label="Process flow for the selected item"
          className="w-[360px] shrink-0 overflow-y-auto border-l border-slate-200 bg-white px-4 py-3"
        >
          {!selected ? (
            <p className="text-sm text-slate-500">Pick an item to see its process flow.</p>
          ) : (
            <>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Process flow</p>
              <h3 className="mt-0.5 text-sm font-semibold text-slate-900 leading-snug">
                <span className="font-mono">{selected.item_code}</span> · {selected.item_name}
              </h3>
              <div className="mt-3">
                {flowError ? (
                  <p className="text-xs text-red-600" role="alert">Could not load the process flow. {flowError}</p>
                ) : selectedFlow ? (
                  <ItemFlowBody flow={selectedFlow} />
                ) : flowsLoading ? (
                  <div className="h-24 rounded bg-slate-100 animate-pulse" aria-label="Loading process flow" />
                ) : (
                  <p className="text-sm text-slate-500">No flow loaded for this item.</p>
                )}
              </div>
              <Numbers row={selected} unit={selectedFlow?.unit ?? ""} />
            </>
          )}
        </aside>
      )}

      {!wide && (
        <ItemFlowPanel
          open={sheetOpen && !!selected}
          onOpenChange={(open) => { if (!open) setSheetOpen(false); }}
          itemCode={selected?.item_code ?? ""}
          itemName={selected?.item_name ?? ""}
          flow={selectedFlow}
          asOf={asOf}
        >
          {selected && <Numbers row={selected} unit={selectedFlow?.unit ?? ""} />}
        </ItemFlowPanel>
      )}
    </div>
  );
}
