import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, RefreshCw } from "lucide-react";
import { fetchItemFlowForItem } from "@/lib/item-flow-api";
import { ItemFlowBody } from "@/components/ItemFlowBody";

// Process flow for one item. Replaces the old Component Journey view on the
// same address (/component-journey?item_id=…) when the itemflow switch is on.
// Display only: no stock math, no writes. Errors are shown, never swallowed.

export default function ItemFlowPage() {
  const [searchParams] = useSearchParams();
  const itemId = searchParams.get("item_id") ?? "";
  const dcRef = searchParams.get("dc_ref");
  const navigate = useNavigate();

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ["item-flow-single", itemId],
    queryFn: () => fetchItemFlowForItem(itemId),
    enabled: !!itemId,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    retry: false,
  });

  const asOfText = data?.asOf
    ? data.asOf.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })
    : null;
  const errorText = error ? (error instanceof Error ? error.message : String(error)) : null;

  return (
    <div className="p-4 md:p-6 pb-24 space-y-5 max-w-2xl mx-auto">
      <button
        onClick={() => navigate(-1)}
        className="flex items-center gap-1 text-sm text-slate-500 hover:text-slate-900 transition-colors"
      >
        <ChevronLeft className="h-4 w-4" />
        Back
      </button>

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-slate-900">Process flow</h1>
          {data && (
            <p className="text-sm text-slate-700 mt-1">
              <span className="font-mono">{data.item.item_code}</span> · {data.item.description}
            </p>
          )}
          <p className="text-xs text-slate-500 mt-1">
            {dcRef ? `Opened from ${dcRef}. ` : ""}
            {asOfText ? `As of ${asOfText}.` : ""}
          </p>
        </div>
        <button
          onClick={() => refetch()}
          disabled={isFetching || !itemId}
          className="flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-800 transition-colors disabled:opacity-50 shrink-0 mt-1"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {!itemId ? (
        <p className="text-sm text-slate-500">No item was given. Open this page from an item or a DC line.</p>
      ) : errorText ? (
        <p className="rounded-md bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700" role="alert">
          Could not load the process flow. {errorText}
        </p>
      ) : isLoading || !data ? (
        <div className="space-y-2" aria-label="Loading process flow">
          <div className="h-12 rounded bg-slate-100 animate-pulse" />
          <div className="h-40 rounded bg-slate-100 animate-pulse" />
        </div>
      ) : (
        <ItemFlowBody flow={data.flow} />
      )}
    </div>
  );
}
