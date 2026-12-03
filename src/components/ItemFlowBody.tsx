import { Link } from "react-router-dom";
import type { FlowPosition, ItemFlow } from "@/lib/item-flow";

// The full process flow for one item, top to bottom. Display only: it lists the
// route as recorded and where the material is. The only interactive elements
// are links to open a DC. Used by the side panel and by the full page.

/** `newTab` opens the DC link in a new tab — for use on a form with unsaved input. */
export function PositionLine({ position, newTab = false }: { position: FlowPosition; newTab?: boolean }) {
  const cls =
    position.mark === "waiting"
      ? "border border-blue-600 bg-white text-blue-800"
      : position.qty < 0
      ? "bg-red-600 text-white"
      : "bg-blue-600 text-white";
  return (
    <div className={`inline-block mt-1 px-2 py-1 rounded text-xs font-medium leading-snug ${cls}`}>
      {position.text}
      {position.dcId && (
        <>
          {" · "}
          <Link
            to={`/delivery-challans/${position.dcId}`}
            className="underline"
            {...(newTab ? { target: "_blank", rel: "noopener noreferrer" } : {})}
          >
            Open DC
          </Link>
        </>
      )}
    </div>
  );
}

export function ItemFlowBody({ flow }: { flow: ItemFlow }) {
  return (
    <div className="space-y-4">
      <div className="rounded-md bg-blue-50 border border-blue-100 px-3 py-2 text-sm text-slate-800 leading-snug">
        {flow.summary}
      </div>

      <ol className="list-none m-0 p-0">
        {flow.steps.map((step, i) => {
          const marked = step.positions.length > 0;
          return (
            <li key={step.key} className="grid grid-cols-[18px_minmax(0,1fr)] gap-2.5">
              <div className="flex flex-col items-center" aria-hidden="true">
                <span
                  className={
                    marked
                      ? "mt-0.5 h-3.5 w-3.5 rounded-full bg-blue-600"
                      : step.kind === "missing"
                      ? "mt-1.5 h-2 w-2 rounded-full border border-dashed border-amber-600"
                      : "mt-1.5 h-2 w-2 rounded-full bg-slate-400"
                  }
                />
                {i < flow.steps.length - 1 && <span className="flex-1 w-0.5 bg-slate-200 mt-1" />}
              </div>
              <div className="pb-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`text-sm text-slate-900 ${marked ? "font-semibold" : "font-medium"}`}>
                    {step.stageNumber != null ? `${step.stageNumber}. ` : ""}
                    {step.label}
                  </span>
                  {step.stageType && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 font-medium uppercase tracking-wide">
                      {step.stageType === "external" ? "External" : "Internal"}
                    </span>
                  )}
                </div>
                {step.positions.map((p, idx) => (
                  <div key={idx}>
                    <PositionLine position={p} />
                  </div>
                ))}
              </div>
            </li>
          );
        })}
      </ol>

      {flow.other.length > 0 && (
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Also</h3>
          {flow.other.map((p, idx) => (
            <div key={idx}>
              <PositionLine position={p} />
            </div>
          ))}
        </div>
      )}

      {flow.routeNote && (
        <p className="rounded-md bg-amber-50 border border-amber-100 px-3 py-2 text-xs text-amber-900 leading-snug">
          {flow.routeNote}
        </p>
      )}

      <p className="text-xs text-slate-500 leading-snug">
        Solid blue: material is at that step now. Outlined: in the factory, waiting to go to that step.
        Store is free stock only; other quantities are not added to it.
      </p>
    </div>
  );
}
