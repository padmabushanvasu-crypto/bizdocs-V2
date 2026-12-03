import { stepMarkLabel, type ItemFlow } from "@/lib/item-flow";

// Compact process-flow track for one table row. Display only.
//   grey dot        a step on the route
//   solid pill      material is at this step now (quantity inside)
//   outlined pill   material is in the factory, waiting to go to this step
// One line underneath states where the earliest material is and what follows.

interface Props {
  flow: ItemFlow | undefined;
  loading: boolean;
  error: string | null;
  itemLabel: string;
  onOpen: () => void;
}

export function ItemFlowTrack({ flow, loading, error, itemLabel, onOpen }: Props) {
  if (error) {
    return (
      <p className="text-xs text-red-600" role="alert" title={error}>
        Could not load the process flow. {error}
      </p>
    );
  }
  if (loading) {
    return <div className="h-5 w-40 rounded bg-slate-100 animate-pulse" aria-label="Loading process flow" />;
  }
  if (!flow) {
    return <span className="text-xs text-slate-400">—</span>;
  }

  return (
    <button
      type="button"
      onClick={onOpen}
      className="group flex w-full flex-col gap-1.5 text-left rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      aria-label={`Process flow for ${itemLabel}. ${flow.summary} Open full flow.`}
    >
      <span className="flex items-center h-5" aria-hidden="true">
        {flow.steps.map((step, i) => {
          const here = stepMarkLabel(step, "here");
          const waiting = stepMarkLabel(step, "waiting");
          const negative = step.positions.some((p) => p.mark === "here" && p.qty < 0);
          return (
            <span key={step.key} className="contents">
              <span className="flex items-center gap-0.5 shrink-0" title={step.label}>
                {waiting && (
                  <span className="inline-flex items-center justify-center h-5 px-1.5 rounded-full border border-blue-600 bg-white text-blue-700 text-[11px] font-semibold tabular-nums whitespace-nowrap">
                    {waiting}
                  </span>
                )}
                {here && (
                  <span
                    className={`inline-flex items-center justify-center h-5 px-1.5 rounded-full text-white text-[11px] font-semibold tabular-nums whitespace-nowrap ${
                      negative ? "bg-red-600" : "bg-blue-600"
                    }`}
                  >
                    {here}
                  </span>
                )}
                {!here && !waiting && (
                  <span
                    className={
                      step.kind === "missing"
                        ? "h-2 w-2 rounded-full border border-dashed border-amber-600 bg-white"
                        : "h-2 w-2 rounded-full bg-slate-400"
                    }
                  />
                )}
              </span>
              {i < flow.steps.length - 1 && <span className="flex-1 min-w-[4px] h-0.5 bg-slate-200" />}
            </span>
          );
        })}
      </span>
      <span className="text-xs leading-snug text-slate-600 group-hover:text-slate-900">{flow.summary}</span>
    </button>
  );
}
