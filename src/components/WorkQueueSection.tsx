import { Link } from "react-router-dom";
import { DocStatusChip, StatusChip } from "@/components/StatusChip";
import type { QueueRow } from "@/lib/work-queue-api";

// One section of the work queue. Display only: it lists the rows it is given
// and links each to an existing page. It holds no button that changes anything.

/** Rows drawn per section. The rest are counted, and the full list is one link away. */
export const QUEUE_ROW_CAP = 25;

interface Props {
  title: string;
  note: string;
  rows: QueueRow[] | undefined;
  loading: boolean;
  error: string | null;
  /** The existing page that lists all of these. */
  moreHref: string;
  moreLabel: string;
}

const GRID = "md:grid md:grid-cols-[150px_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,0.9fr)_190px] md:gap-4 md:items-center";

export function WorkQueueSection({ title, note, rows, loading, error, moreHref, moreLabel }: Props) {
  const shown = (rows ?? []).slice(0, QUEUE_ROW_CAP);
  const total = rows?.length ?? 0;

  return (
    <section aria-label={title} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-4 py-3 border-b border-slate-100">
        <h2 className="text-sm font-semibold text-slate-900">
          {title}
          {rows && !error && <span className="ml-2 font-mono text-slate-500">{total}</span>}
        </h2>
        <span className="text-xs text-slate-500">{note}</span>
      </div>

      {error ? (
        <p className="px-4 py-3 text-xs text-red-600" role="alert">Could not load this list. {error}</p>
      ) : loading || !rows ? (
        <div className="p-4"><div className="h-12 rounded bg-slate-100 animate-pulse" aria-label={`Loading ${title}`} /></div>
      ) : total === 0 ? (
        <p className="px-4 py-3 text-sm text-slate-500">Nothing waiting.</p>
      ) : (
        <div role="table" aria-label={title}>
          <div role="row" className={`hidden bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide ${GRID}`}>
            <span role="columnheader">Document</span>
            <span role="columnheader">Party</span>
            <span role="columnheader">Detail</span>
            <span role="columnheader">Waiting</span>
            <span role="columnheader">Status</span>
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
                {r.late && <StatusChip tone="problem" label="Late" />}
              </span>
            </div>
          ))}
        </div>
      )}

      {!error && rows && total > 0 && (
        <p className="px-4 py-2 border-t border-slate-100 text-xs text-slate-600">
          {total > shown.length ? `Showing the first ${shown.length} of ${total}. ` : ""}
          <Link to={moreHref} className="font-medium text-blue-700 hover:underline">{moreLabel}</Link>
        </p>
      )}
    </section>
  );
}
