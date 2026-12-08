import { useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { fetchItemFlowForItem, type SingleItemFlow } from "@/lib/item-flow-api";
import type { FlowPosition, ItemFlow } from "@/lib/item-flow";
import { PositionLine } from "@/components/ItemFlowBody";
import { ItemFlowPanel } from "@/components/ItemFlowPanel";

// "Where these items are now" — a read-only card for the DC form (new layout
// only). For each item on the DC it lists where that item's material is at
// this moment: free in Store, on a GRN not yet posted, out on an open DC.
// It uses the same read and the same model as the Process flow page, shows
// each quantity as given, and adds nothing up. It does not take part in the
// form: it changes no field, and the form's own stock check is untouched.

/** At most this many items are read, so a long DC cannot fire dozens of reads. */
export const WHERE_MAX_ITEMS = 8;

const ORDER: Record<FlowPosition["source"], number> = { store: 0, awaiting: 1, grn: 2, dc: 3, on_order: 4 };

/** Every place the item's material is, Store first. Shown as given; nothing is added up. */
export function positionsOf(flow: ItemFlow): FlowPosition[] {
  return [...flow.steps.flatMap((s) => s.positions), ...flow.other]
    .map((p, i) => ({ p, i }))
    .sort((a, b) => ORDER[a.p.source] - ORDER[b.p.source] || a.i - b.i)
    .map((x) => x.p);
}

interface RowProps {
  itemId: string;
  data: SingleItemFlow | undefined;
  loading: boolean;
  error: string | null;
  onShowRoute: () => void;
}

function ItemRow({ itemId, data, loading, error, onShowRoute }: RowProps) {
  if (error) {
    return (
      <li className="py-2.5">
        <p className="text-xs text-red-600" role="alert">Could not load where this item is. {error}</p>
      </li>
    );
  }
  if (loading || !data) {
    return (
      <li className="py-2.5">
        <div className="h-10 rounded bg-slate-100 animate-pulse" aria-label={`Loading item ${itemId}`} />
      </li>
    );
  }
  const positions = positionsOf(data.flow);
  const inStore = positions.some((p) => p.source === "store");
  return (
    <li className="py-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm text-slate-900">
          <span className="font-mono font-semibold">{data.item.item_code}</span>
          {data.item.description ? ` · ${data.item.description}` : ""}
        </p>
        <button type="button" onClick={onShowRoute} className="text-xs font-medium text-blue-700 hover:underline">
          Show route
        </button>
      </div>
      {!inStore && <p className="mt-1 text-xs text-slate-600">Nothing free in Store.</p>}
      {positions.map((p, i) => (
        <div key={i}>
          {/* New tab: this card sits on a form that may hold unsaved input. */}
          <PositionLine position={p} newTab />
        </div>
      ))}
    </li>
  );
}

export function DcItemsWherePanel({ itemIds }: { itemIds: (string | null | undefined)[] }) {
  const distinct = [...new Set(itemIds.filter((x): x is string => !!x))];
  const shown = distinct.slice(0, WHERE_MAX_ITEMS);
  const [routeFor, setRouteFor] = useState<string | null>(null);

  const results = useQueries({
    queries: shown.map((itemId) => ({
      queryKey: ["dc-form-item-where", itemId],
      queryFn: () => fetchItemFlowForItem(itemId),
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: false,
    })),
  });

  if (shown.length === 0) return null;
  const routeIndex = routeFor ? shown.indexOf(routeFor) : -1;
  const route = routeIndex >= 0 ? results[routeIndex]?.data : undefined;

  return (
    <section aria-label="Where these items are now" className="paper-card print:hidden">
      <h3 className="text-xs font-semibold text-slate-500 border-b border-border pb-2">Where these items are now</h3>
      <ul className="list-none m-0 p-0 divide-y divide-slate-100">
        {shown.map((itemId, i) => (
          <ItemRow
            key={itemId}
            itemId={itemId}
            data={results[i]?.data}
            loading={!!results[i]?.isLoading}
            error={results[i]?.error ? (results[i].error instanceof Error ? results[i].error.message : String(results[i].error)) : null}
            onShowRoute={() => setRouteFor(itemId)}
          />
        ))}
      </ul>
      {distinct.length > shown.length && (
        <p className="mt-1 text-xs text-slate-600">
          Showing the first {shown.length} of {distinct.length} items on this DC.
        </p>
      )}
      <p className="mt-2 text-[11px] text-slate-500 leading-snug">
        For information only. Read from free stock, GRNs not yet posted to Store, and open DCs, as they are now.
        Solid blue is where material is; outlined is waiting. Quantities are not added together, and this card does not
        change the form or its stock check.
      </p>

      <ItemFlowPanel
        open={!!route}
        onOpenChange={(open) => { if (!open) setRouteFor(null); }}
        itemCode={route?.item.item_code ?? ""}
        itemName={route?.item.description ?? ""}
        flow={route?.flow}
        asOf={route?.asOf ?? null}
      />
    </section>
  );
}
