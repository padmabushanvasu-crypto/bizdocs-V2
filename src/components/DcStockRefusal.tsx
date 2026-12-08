import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { fetchItemFlowForItem } from "@/lib/item-flow-api";
import { PositionLine } from "@/components/ItemFlowBody";
import { positionsOf } from "@/components/DcItemsWherePanel";

// Shown under a refused DC issue (new layout only). Display only.
//
// The database's own message is shown word for word, first. Under it, one
// list says where that item's material is right now, from the same read as
// the Process flow page (Store, Awaiting next process, on a GRN not yet
// posted, out on an open DC), each as given and never added up. This box
// changes nothing: the DC, its quantities and the issue check are untouched.

/** The item code named in rpc_issue_dc_plain_lines' "Insufficient stock" message, or null. */
export function refusedItemCode(message: string | null | undefined): string | null {
  const m = /^Insufficient stock for item (.+?) — /.exec(message ?? "");
  return m ? m[1].trim() : null;
}

interface Props {
  /** The database's message, exactly as returned. */
  message: string;
  /** The DC line's item, when the line carries one. */
  itemId: string | null;
  /** Edit this DC, when this login may. */
  editHref?: string;
  onDismiss: () => void;
}

export function DcStockRefusal({ message, itemId, editHref, onDismiss }: Props) {
  const where = useQuery({
    queryKey: ["dc-refusal-where", itemId],
    queryFn: () => fetchItemFlowForItem(itemId!),
    enabled: !!itemId,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const positions = where.data ? positionsOf(where.data.flow) : [];
  const unit = where.data?.item.unit ?? "";

  return (
    <section role="alert" aria-label="DC not issued" className="rounded-xl border border-red-200 bg-red-50 p-4 space-y-3 print:hidden">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="text-sm font-semibold text-red-800">This DC was not issued.</h3>
        <button type="button" onClick={onDismiss} className="min-h-[32px] text-xs font-medium text-red-800 hover:underline">
          Close
        </button>
      </div>
      <p className="text-xs text-slate-700">
        The system says:{" "}
        <code className="font-mono bg-white border border-red-200 rounded px-1.5 py-0.5 break-words">{message}</code>
      </p>

      {itemId && (
        <div className="rounded-md border border-red-100 bg-white">
          <h4 className="px-3 py-2 text-xs font-semibold text-slate-900 border-b border-slate-100">
            Where {where.data?.item.item_code ?? "this item"} is now
          </h4>
          <div className="px-3 py-2">
            {where.error ? (
              <p className="text-xs text-red-600">Could not load where this item is. {where.error instanceof Error ? where.error.message : String(where.error)}</p>
            ) : where.isLoading ? (
              <div className="h-10 rounded bg-slate-100 animate-pulse" aria-label="Loading where this item is" />
            ) : positions.length === 0 ? (
              <p className="text-xs text-slate-600">Nothing in Store, awaiting a process, on a GRN or out on a DC.</p>
            ) : (
              <>
                {!positions.some((p) => p.source === "store") && <p className="text-xs text-slate-600">Nothing free in Store.</p>}
                {positions.map((p, i) => (
                  <div key={i}>
                    <PositionLine position={p} newTab />
                  </div>
                ))}
              </>
            )}
          </div>
          {unit && <p className="px-3 pb-2 text-[11px] text-slate-500">Quantities are in {unit} and are not added together.</p>}
        </div>
      )}

      <p className="text-xs text-slate-700">
        <span className="font-semibold">What you can do:</span> send only what is available — edit this DC (it goes back for approval)
        {" "}— or wait until the material on a GRN is posted or comes back from the job worker.
        {editHref && (
          <>
            {" "}
            <Link to={editHref} className="font-medium text-blue-700 hover:underline">Edit this DC</Link>
          </>
        )}
      </p>
    </section>
  );
}
