import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { DocStatusChip, readableStatus } from "@/components/StatusChip";
import type { DocFlowType, DocLink, DocLinks, DocStockEntry } from "@/lib/document-flow-api";

// Document flow panel — display only. For one PO / GRN / DC it shows, top to
// bottom: the Next step, where the document is on its usual path, the
// documents before it and after it, what is still open, and the stock entries
// posted against it. Every value is passed in as read; nothing is added up.
//
// The Next step is handed in by the page and calls the page's own existing
// action (the same function as the page's own button), or scrolls to the
// stage on the page, or opens an existing queue. This file adds no action.

/** The usual order of the recorded statuses. Only the current one is a fact; the rest is the order. */
export const USUAL_PATH: Record<"po" | "dc", string[]> = {
  po: ["draft", "pending_approval", "approved", "issued", "partially_received", "received_pending_store", "fully_received"],
  dc: ["draft", "pending_approval", "issued", "partially_returned", "fully_returned"],
};

const DOC_NAME: Record<DocFlowType, string> = { po: "PO", grn: "GRN", dc: "DC" };

const FLOW_CLS: Record<DocStockEntry["flow"], string> = {
  in: "text-green-700",
  out: "text-red-700",
  neutral: "text-slate-700",
};

/** What the page says comes next. Either an action (the page's own) or a plain "waiting for" line. */
export interface NextStep {
  label: string;
  /** The page's own handler. Absent when this login has nothing to do here. */
  onClick?: () => void;
  disabled?: boolean;
  /** Shown when there is no action for this login: who or what it is waiting for. */
  waitingFor?: string;
}

interface Loadable<T> {
  data: T | undefined;
  loading: boolean;
  error: string | null;
}

interface Props {
  type: DocFlowType;
  status: string | null;
  docNumber?: string;
  nextStep?: NextStep | null;
  links: Loadable<DocLinks>;
  entries: Loadable<DocStockEntry[]>;
  /** Link to the full trail, when this login may open the Trace page. */
  traceHref?: string;
}

function PathStrip({ type, status }: { type: "po" | "dc"; status: string | null }) {
  const path = USUAL_PATH[type];
  const at = status ? path.indexOf(status) : -1;
  if (at < 0) {
    return (
      <p className="text-xs text-slate-600">
        Status: <DocStatusChip kind={type} status={status} />
        <span className="ml-2 text-slate-500">This status is not a step on the usual path.</span>
      </p>
    );
  }
  return (
    <ol className="flex flex-wrap items-center gap-1.5 list-none m-0 p-0" aria-label={`Where this ${DOC_NAME[type]} is`}>
      {path.map((step, i) => (
        <li
          key={step}
          aria-current={i === at ? "step" : undefined}
          className={`px-2.5 py-1 rounded text-xs border ${
            i === at
              ? "border-blue-700 bg-blue-50 text-blue-800 font-semibold"
              : i < at
              ? "border-slate-200 bg-slate-100 text-slate-600"
              : "border-dashed border-slate-300 bg-white text-slate-500"
          }`}
        >
          {readableStatus(step)}
        </li>
      ))}
    </ol>
  );
}

function LinkRow({ link }: { link: DocLink }) {
  return (
    <li className="py-1.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {link.href ? (
          <Link to={link.href} className="font-mono text-sm font-semibold text-blue-700 hover:underline">
            {link.title}
          </Link>
        ) : (
          <span className={`text-sm font-semibold ${link.kind === "gap" ? "text-amber-800" : "text-slate-900"}`}>{link.title}</span>
        )}
        {link.status && <DocStatusChip kind={link.status.kind} status={link.status.value} />}
        {link.action && <span className="text-xs font-semibold text-blue-800">· {link.action}</span>}
      </div>
      {link.subtitle && <p className="text-xs text-slate-500">{link.subtitle}</p>}
      {link.details.map((d) => (
        <p key={d} className="text-xs text-slate-700 leading-snug">{d}</p>
      ))}
      {link.note && <p className="text-xs text-slate-500 leading-snug">{link.note}</p>}
    </li>
  );
}

function LinkColumn({ title, links, empty }: { title: string; links: DocLink[]; empty: string }) {
  return (
    <div className="flex-1 min-w-[220px]">
      <h4 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{title}</h4>
      {links.length === 0 ? (
        <p className="py-1.5 text-xs text-slate-500">{empty}</p>
      ) : (
        <ul className="list-none m-0 p-0 divide-y divide-slate-100">
          {links.map((l) => (
            <LinkRow key={l.key} link={l} />
          ))}
        </ul>
      )}
    </div>
  );
}

const ErrorNote = ({ what, error }: { what: string; error: string }) => (
  <p className="text-xs text-red-600" role="alert">Could not load {what}. {error}</p>
);
const Loading = ({ label }: { label: string }) => (
  <div className="h-16 rounded bg-slate-100 animate-pulse" aria-label={label} />
);

export function DocumentFlowView({ type, status, docNumber, nextStep, links, entries, traceHref }: Props) {
  const name = DOC_NAME[type];
  const open = links.data?.open ?? [];
  const beforeEmpty =
    type === "po" ? "A purchase order starts the chain." : type === "grn" ? "No PO or DC is linked." : "Nothing recorded.";
  const afterEmpty =
    type === "po" ? "No GRN has been made against this PO yet." : `Nothing recorded after this ${name} yet.`;

  return (
    <section aria-label="Document flow" className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="text-sm font-semibold text-slate-900">Document flow</h3>
          {type !== "grn" && <PathStrip type={type} status={status} />}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {traceHref && (
            <Link to={traceHref} className="text-xs font-medium text-blue-700 hover:underline">
              Open the full trail
            </Link>
          )}
          {nextStep?.onClick ? (
            <button
              type="button"
              onClick={nextStep.onClick}
              disabled={nextStep.disabled}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-4 rounded-md bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              Next step: {nextStep.label}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : nextStep ? (
            <span className="text-sm text-slate-600">
              Next step: <span className="font-medium text-slate-800">{nextStep.label}</span>
              {nextStep.waitingFor ? <span className="text-slate-500"> · waiting for {nextStep.waitingFor}</span> : null}
            </span>
          ) : null}
        </div>
      </div>

      <div>
        {links.error ? (
          <ErrorNote what="the linked documents" error={links.error} />
        ) : links.loading || !links.data ? (
          <Loading label="Loading linked documents" />
        ) : (
          <div className="flex flex-wrap items-stretch gap-3" aria-label="Linked documents">
            <LinkColumn title="Before" links={links.data.before} empty={beforeEmpty} />
            <ArrowRight className="hidden md:block self-center h-5 w-5 text-slate-400 shrink-0" aria-hidden="true" />
            <div className="rounded-md border border-blue-700 bg-blue-50 px-3 py-2 self-start min-w-[180px]" aria-label="This document">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-blue-900">This {name}</p>
              <p className="font-mono text-sm font-semibold text-slate-900">{docNumber || "—"}</p>
              {status && (
                <div className="mt-1">
                  <DocStatusChip kind={type} status={status} />
                </div>
              )}
            </div>
            <ArrowRight className="hidden md:block self-center h-5 w-5 text-slate-400 shrink-0" aria-hidden="true" />
            <LinkColumn title="After" links={links.data.after} empty={afterEmpty} />
          </div>
        )}
      </div>

      {open.length > 0 && (
        <div className="rounded-md border border-blue-100 bg-blue-50 px-3 py-2">
          <h4 className="text-[11px] font-semibold uppercase tracking-wide text-blue-900">Still open</h4>
          <ul className="list-none m-0 p-0 divide-y divide-blue-100">
            {open.map((l) => (
              <LinkRow key={l.key} link={l} />
            ))}
          </ul>
          {type === "dc" && open.some((l) => l.title.startsWith("Still out")) && (
            <p className="pt-1 text-xs text-slate-600">When the material comes back, record the return against this DC.</p>
          )}
        </div>
      )}

      <div className="min-w-0">
        <h4 className="text-xs font-semibold text-slate-900">Stock entries from this {name}</h4>
        {type === "po" ? (
          <p className="mt-2 text-xs text-slate-500">
            A purchase order does not move stock. Stock moves when its GRN is posted.
          </p>
        ) : entries.error ? (
          <div className="mt-2"><ErrorNote what="the stock entries" error={entries.error} /></div>
        ) : entries.loading || !entries.data ? (
          <div className="mt-2"><Loading label="Loading stock entries" /></div>
        ) : entries.data.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">No stock entry has been posted against this {name}.</p>
        ) : (
          <>
            <div className="mt-2 max-h-72 overflow-auto rounded border border-slate-100">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="text-left text-slate-500">
                    <th className="sticky top-0 bg-slate-50 px-2 py-1.5 font-semibold">Date</th>
                    <th className="sticky top-0 bg-slate-50 px-2 py-1.5 font-semibold">Entry</th>
                    <th className="hidden sm:table-cell sticky top-0 bg-slate-50 px-2 py-1.5 font-semibold">Item</th>
                    <th className="hidden sm:table-cell sticky top-0 bg-slate-50 px-2 py-1.5 font-semibold">Moved</th>
                    <th className="sticky top-0 bg-slate-50 px-2 py-1.5 font-semibold text-right">Qty</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.data.map((e) => (
                    <tr key={e.id} className="border-t border-slate-100 align-top">
                      <td className="px-2 py-1.5 whitespace-nowrap text-slate-600">{e.date}</td>
                      <td className="px-2 py-1.5 text-slate-800">
                        {e.entry}
                        {e.reversal && <span className="ml-1 text-slate-500">(reversal)</span>}
                        {/* Narrow screens: item and movement sit under the entry instead of in their own columns. */}
                        <span className="block sm:hidden text-slate-600" data-narrow="true">{e.item}</span>
                        <span className="block sm:hidden text-slate-500" data-narrow="true">{e.moved}</span>
                      </td>
                      <td className="hidden sm:table-cell px-2 py-1.5 text-slate-700">{e.item}</td>
                      <td className="hidden sm:table-cell px-2 py-1.5 whitespace-nowrap text-slate-600">{e.moved}</td>
                      <td className={`px-2 py-1.5 whitespace-nowrap text-right font-mono tabular-nums ${FLOW_CLS[e.flow]}`}>{e.qty}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              {entries.data.length} entr{entries.data.length === 1 ? "y" : "ies"}, as posted, oldest first.
              {type === "dc" ? " A return is posted on its GRN, so it shows on that GRN's page." : ""}
            </p>
          </>
        )}
      </div>
    </section>
  );
}
