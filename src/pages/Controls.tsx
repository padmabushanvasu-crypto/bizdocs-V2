import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQueries, useQuery } from "@tanstack/react-query";
import { ChevronLeft, RefreshCw, ShieldCheck } from "lucide-react";
import { CONTROLS, resolveControlsCompany, type ControlResult, type ControlStatus } from "@/lib/controls-api";

// Controls — read-only health checks for admin and finance. This page only
// reads. It has no button that posts, reconciles or runs a check; Refresh
// re-reads. Each check loads on its own, so one failing read never hides the
// others, and a failed read is shown as "Could not check", never as clean.

const VISIBLE_ROWS = 50;

const STATUS_STYLE: Record<ControlStatus | "error" | "loading", { label: string; className: string }> = {
  clean: { label: "Clean", className: "bg-green-50 text-green-700 border-green-200" },
  attention: { label: "Needs attention", className: "bg-red-100 text-red-700 border-red-200" },
  unknown: { label: "Not known", className: "bg-amber-100 text-amber-700 border-amber-200" },
  error: { label: "Could not check", className: "bg-amber-100 text-amber-700 border-amber-200" },
  loading: { label: "Checking…", className: "bg-slate-100 text-slate-500 border-slate-200" },
};

export default function Controls() {
  const navigate = useNavigate();
  const [openId, setOpenId] = useState<string | null>(null);

  const company = useQuery({
    queryKey: ["controls-company"],
    queryFn: resolveControlsCompany,
    staleTime: Infinity,
    retry: false,
  });
  const companyId = company.data;

  const results = useQueries({
    queries: CONTROLS.map((c) => ({
      queryKey: ["controls", c.id, companyId],
      queryFn: (): Promise<ControlResult> => c.run(companyId as string, new Date()),
      enabled: !!companyId,
      staleTime: 60_000,
      refetchOnWindowFocus: false,
      retry: false,
    })),
  });

  const anyFetching = results.some((r) => r.isFetching);
  const done = results.filter((r) => r.data || r.error).length;
  const clean = results.filter((r) => r.data?.status === "clean").length;
  const companyError = company.error ? (company.error instanceof Error ? company.error.message : String(company.error)) : null;

  return (
    <div className="p-4 md:p-6 pb-24 space-y-4 max-w-5xl mx-auto">
      <button
        onClick={() => navigate(-1)}
        className="flex items-center gap-1 text-sm text-slate-500 hover:text-slate-900 transition-colors"
      >
        <ChevronLeft className="h-4 w-4" />
        Back
      </button>

      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="h-5 w-5" />
            Controls
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Read-only checks on stock and documents. This page never changes anything.
          </p>
        </div>
        <button
          onClick={() => results.forEach((r) => r.refetch())}
          disabled={anyFetching || !companyId}
          className="flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-800 transition-colors disabled:opacity-50 mt-2"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${anyFetching ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {companyError ? (
        <p className="rounded-md bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700" role="alert">
          {companyError}
        </p>
      ) : (
        <>
          <div className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-700">
            <span className="font-semibold">{clean} of {CONTROLS.length}</span> checks clean
            {done < CONTROLS.length ? ` · ${CONTROLS.length - done} still checking` : ""}
          </div>

          <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
            {CONTROLS.map((c, i) => {
              const r = results[i];
              const errorText = r.error ? (r.error instanceof Error ? r.error.message : String(r.error)) : null;
              const state: keyof typeof STATUS_STYLE = errorText ? "error" : r.data ? r.data.status : "loading";
              const style = STATUS_STYLE[state];
              const rows = r.data?.rows ?? [];
              const isOpen = openId === c.id;
              return (
                <section key={c.id} className="px-4 py-3" aria-label={c.title}>
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div className="min-w-0 flex-1">
                      <h2 className="text-sm font-semibold text-slate-900">{c.title}</h2>
                      <p className="text-xs text-slate-500 mt-0.5">{c.meaning}</p>
                      {r.data?.detail && <p className="text-xs text-slate-600 mt-1">{r.data.detail}</p>}
                      {errorText && (
                        <p className="text-xs text-red-600 mt-1" role="alert">{errorText}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      {r.data && (
                        <span className="text-sm font-mono tabular-nums text-slate-700 whitespace-nowrap">{r.data.found}</span>
                      )}
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold border whitespace-nowrap ${style.className}`}>
                        {style.label}
                      </span>
                      {rows.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setOpenId(isOpen ? null : c.id)}
                          aria-expanded={isOpen}
                          className="text-xs font-medium text-blue-700 hover:text-blue-900 min-w-[36px] text-right"
                        >
                          {isOpen ? "Hide" : "Show"}
                        </button>
                      )}
                    </div>
                  </div>

                  {isOpen && rows.length > 0 && (
                    <div className="mt-3 rounded-md border border-slate-100 bg-slate-50">
                      <ul className="divide-y divide-slate-100">
                        {rows.slice(0, VISIBLE_ROWS).map((row) => (
                          <li key={row.key} className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 px-3 py-2 text-xs">
                            <span className="min-w-0">
                              {row.href ? (
                                <Link to={row.href} className="font-semibold text-blue-700 hover:underline">{row.primary}</Link>
                              ) : (
                                <span className="font-semibold text-slate-800">{row.primary}</span>
                              )}
                              {row.secondary && <span className="text-slate-600"> · {row.secondary}</span>}
                            </span>
                            <span className="font-mono tabular-nums text-slate-800 whitespace-nowrap">{row.value}</span>
                          </li>
                        ))}
                      </ul>
                      <p className="px-3 py-2 text-xs text-slate-500 border-t border-slate-100">
                        {rows.length > VISIBLE_ROWS ? `Showing ${VISIBLE_ROWS} of ${rows.length}. ` : ""}
                        {c.fix}
                      </p>
                    </div>
                  )}
                  <p className="text-[11px] text-slate-400 mt-1.5">Source: {c.source}</p>
                </section>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
