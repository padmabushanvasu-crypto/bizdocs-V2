import { Link } from "react-router-dom";
import { DocStatusChip, StatusChip } from "@/components/StatusChip";
import type { QueueRow } from "@/lib/work-queue-api";

// One tab of the work queue. Display only: it lists the rows it is given and
// links each to an existing page. The Next step column names the action that
// page offers and opens it; nothing here changes anything.

/** Rows drawn at once. The rest are counted, and the full list is one link away. */
export const QUEUE_ROW_CAP = 25;

interface Props {
  title: string;
  /** Header of the first column: "Document" or "Item". */
  firstColumn: string;
  rows: QueueRow[] | undefined;
  loading: boolean;
  error: string | null;
  moreHref: string;
  moreLabel: string;
}

const GRID =
  "md:grid md:grid-cols-[150px_minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,0.9fr)_150px_minmax(0,0.9fr)] md:gap-4 md:items-center";

export function WorkQueueTable({ title, firstColumn, rows, loading, error, moreHref, moreLabel }: Props) {
  const shown = (rows ?? []).slice(0, QUEUE_ROW_CAP);
  const total = rows?.length ?? 0;

  if (error) {
    return (
      <section aria-label={title} className="rounded-xl border border-slate-200 bg-white">
        <p className="px-4 py-3 text-sm text-red-600" role="alert">Could not load this list. {error}</p>
      </section>
    );
  }
  if (loading || !rows) {
    return (
      <section aria-label={title} className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="h-24 rounded bg-slate-100 animate-pulse" aria-label={`Loading ${title}`} />
      </section>
    );
  }

  return (
    <section aria-label={title} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      {total === 0 ? (
        <p className="px-4 py-6 text-sm text-slate-500">Nothing waiting.</p>
      ) : (
        <div role="table" aria-label={title}>
          <div
            role="row"
            className={`hidden sticky top-0 z-10 bg-slate-50 border-b border-slate-200 px-4 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide ${GRID}`}
          >
            <span role="columnheader">{firstColumn}</span>
            <span role="columnheader">Party</span>
            <span role="columnheader">Detail</span>
            <span role="columnheader">Waiting</span>
            <span role="columnheader">Status</span>
            <span role="columnheader">Next step</span>
          </div>
          {shown.map((r) => (
            <div key={r.key} role="row" className={`border-t border-slate-100 px-4 py-2.5 space-y-0.5 md:space-y-0 ${GRID}`}>
              <span role="cell" className="block">
                <Link to={r.href} className="font-mono text-sm font-semibold text-blue-700 hover:underline">{r.doc}</Link>
              </span>
              <span role="cell" className="block text-sm text-slate-800 truncate" title={r.party}>{r.party || "—"}</span>
              <span role="cell" className="block text-xs text-slate-600">{r.detail}</span>
              <span role="cell" className={`block text-xs tabular-nums ${r.late ? "text-red-700 font-semibold" : "text-slate-700"}`}>{r.waiting}</span>
              <span role="cell" className="flex flex-wrap items-center gap-1.5">
                {r.status && <DocStatusChip kind={r.status.kind} status={r.status.value} />}
                {r.chip && <StatusChip tone={r.chip.tone} label={r.chip.label} />}
                {r.late && <StatusChip tone="problem" label="Late" />}
              </span>
              <span role="cell" className="block">
                <Link to={r.href} className="text-sm font-medium text-blue-700 hover:underline whitespace-nowrap">
                  {r.next} →
                </Link>
              </span>
            </div>
          ))}
        </div>
      )}
      {total > 0 && (
        <p className="px-4 py-2 border-t border-slate-100 text-xs text-slate-600">
          {total > shown.length ? `Showing the first ${shown.length} of ${total}. ` : ""}
          <Link to={moreHref} className="font-medium text-blue-700 hover:underline">{moreLabel}</Link>
        </p>
      )}
    </section>
  );
}
