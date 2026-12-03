import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, RefreshCw, Waypoints } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { fetchTrace, findTraceDocuments, type TraceDocType, type TraceKind, type TraceNode } from "@/lib/trace-api";
import { formatDateIN } from "@/lib/date-ist";

// Trace — where a GRN or DC came from and where its material went, following
// only the links stored between documents. Display only: it reads, and links
// to the existing document pages. Where a link does not exist it says so.

const KIND_STYLE: Record<TraceKind, { label: string; className: string }> = {
  grn: { label: "GRN", className: "bg-blue-50 text-blue-700 border-blue-200" },
  dc: { label: "DC", className: "bg-purple-50 text-purple-700 border-purple-200" },
  po: { label: "PO", className: "bg-slate-100 text-slate-700 border-slate-200" },
  store: { label: "Store", className: "bg-green-50 text-green-700 border-green-200" },
  use: { label: "", className: "" },
  pending: { label: "Open", className: "bg-amber-100 text-amber-700 border-amber-200" },
  gap: { label: "Gap", className: "bg-red-100 text-red-700 border-red-200" },
};

function Tree({ nodes }: { nodes: TraceNode[] }) {
  if (nodes.length === 0) return null;
  return (
    <ul className="list-none m-0 p-0 space-y-2">
      {nodes.map((n) => {
        const style = KIND_STYLE[n.kind];
        return (
          <li key={n.key}>
            <div className="flex items-start gap-2">
              {style.label && (
                <span className={`mt-0.5 inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-semibold uppercase tracking-wide whitespace-nowrap ${style.className}`}>
                  {style.label}
                </span>
              )}
              <div className="min-w-0">
                {n.href ? (
                  <Link to={n.href} className="text-sm font-semibold text-blue-700 hover:underline">{n.title}</Link>
                ) : (
                  <span className={`text-sm ${n.kind === "use" ? "font-medium text-slate-800" : "font-semibold text-slate-900"}`}>{n.title}</span>
                )}
                {n.lines.map((line, i) => (
                  <p key={i} className="text-xs text-slate-600 leading-snug">{line}</p>
                ))}
              </div>
            </div>
            {n.children.length > 0 && (
              <div className="mt-2 ml-2 pl-3 border-l-2 border-slate-200">
                <Tree nodes={n.children} />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export default function Trace() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const urlType: TraceDocType = params.get("type") === "dc" ? "dc" : "grn";
  const urlNumber = params.get("number") ?? "";
  const urlId = params.get("id") ?? "";

  const [type, setType] = useState<TraceDocType>(urlType);
  const [text, setText] = useState(urlNumber);

  const matches = useQuery({
    queryKey: ["trace-find", urlType, urlNumber],
    queryFn: () => findTraceDocuments(urlType, urlNumber),
    enabled: !!urlNumber && !urlId,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const chosenId = urlId || (matches.data?.length === 1 ? matches.data[0].id : "");

  const trace = useQuery({
    queryKey: ["trace", urlType, chosenId],
    queryFn: () => fetchTrace(urlType, chosenId),
    enabled: !!chosenId,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const number = text.trim();
    if (!number) return;
    setParams({ type, number });
  };
  const errorOf = (e: unknown) => (e ? (e instanceof Error ? e.message : String(e)) : null);
  const errorText = errorOf(matches.error) ?? errorOf(trace.error);
  const t = trace.data;

  return (
    <div className="p-4 md:p-6 pb-24 space-y-4 max-w-4xl mx-auto">
      <button
        onClick={() => navigate(-1)}
        className="flex items-center gap-1 text-sm text-slate-500 hover:text-slate-900 transition-colors"
      >
        <ChevronLeft className="h-4 w-4" />
        Back
      </button>

      <div>
        <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
          <Waypoints className="h-5 w-5" />
          Trace
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Follows the links stored between documents. Where a link does not exist, it says so and stops. It never guesses.
        </p>
      </div>

      <form onSubmit={submit} className="rounded-lg border border-slate-200 bg-white px-4 py-3 flex items-end gap-3 flex-wrap">
        <div role="group" aria-label="Document type" className="flex gap-1">
          {(["grn", "dc"] as const).map((k) => (
            <Button key={k} type="button" size="sm" variant={type === k ? "default" : "outline"} onClick={() => setType(k)} aria-pressed={type === k}>
              {k === "grn" ? "GRN" : "DC"}
            </Button>
          ))}
        </div>
        <div className="flex-1 min-w-[200px] space-y-1">
          <Label htmlFor="trace-number" className="text-xs text-slate-500">Document number</Label>
          <Input id="trace-number" value={text} onChange={(e) => setText(e.target.value)} placeholder={type === "grn" ? "GRN-26-27/2914 or 2914" : "DC-26-27/1451 or 1451"} />
        </div>
        <Button type="submit" size="sm">Trace</Button>
      </form>

      {errorText && (
        <p className="rounded-md bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700" role="alert">
          Could not complete the trace. {errorText}
        </p>
      )}

      {!errorText && urlNumber && !urlId && matches.data && matches.data.length === 0 && (
        <p className="text-sm text-slate-600">No {urlType === "grn" ? "GRN" : "DC"} found with number “{urlNumber}”.</p>
      )}

      {!errorText && !urlId && matches.data && matches.data.length > 1 && (
        <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
          <p className="text-sm text-slate-700 mb-2">{matches.data.length} documents end with “{urlNumber}”. Choose one:</p>
          <ul className="space-y-1">
            {matches.data.map((m) => (
              <li key={m.id}>
                <button
                  type="button"
                  className="text-sm text-blue-700 hover:underline"
                  onClick={() => setParams({ type: m.type, number: m.number, id: m.id })}
                >
                  {m.number}
                </button>
                <span className="text-xs text-slate-500"> · {[m.date ? formatDateIN(m.date) : "", m.party ?? ""].filter(Boolean).join(" · ")}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(matches.isLoading || trace.isLoading) && !errorText && (
        <div className="space-y-2" aria-label="Loading trace">
          <div className="h-12 rounded bg-slate-100 animate-pulse" />
          <div className="h-40 rounded bg-slate-100 animate-pulse" />
        </div>
      )}

      {t && !errorText && (
        <>
          <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 flex items-start justify-between gap-3">
            <Tree nodes={[t.header]} />
            <button
              onClick={() => trace.refetch()}
              disabled={trace.isFetching}
              className="flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-800 transition-colors disabled:opacity-50 shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${trace.isFetching ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>

          <section className="rounded-lg border border-slate-200 bg-white px-4 py-3" aria-label="Came from">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-3">Came from</h2>
            <Tree nodes={t.cameFrom} />
          </section>

          <section className="rounded-lg border border-slate-200 bg-white px-4 py-3" aria-label="Went to">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-3">Went to</h2>
            <Tree nodes={t.wentTo} />
          </section>

          <section className="rounded-lg border border-amber-100 bg-amber-50 px-4 py-3" aria-label="Where the trail stops">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-amber-800 mb-2">Where the trail stops</h2>
            {t.gaps.length === 0 && !t.truncated ? (
              <p className="text-sm text-amber-900">No gaps on this trail.</p>
            ) : (
              <ul className="list-disc pl-5 space-y-1 text-sm text-amber-900">
                {t.gaps.map((g) => <li key={g}>{g}</li>)}
                {t.truncated && <li>The trail is longer than this page shows. Start a new trace from the last document shown.</li>}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
