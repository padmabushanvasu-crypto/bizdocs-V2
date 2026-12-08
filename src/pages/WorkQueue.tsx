import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { getCompanyId } from "@/lib/auth-helpers";
import { getRoleAccess, type AppRole } from "@/lib/role-access";
import { ROLE_LABELS } from "@/lib/roles";
import {
  fetchAlertQueue, fetchDcQueue, fetchGrnQueues, fetchPoQueue, fetchWorkOrderQueue, PO_PENDING_STATUSES, type QueueRow,
} from "@/lib/work-queue-api";
import { WorkQueueTable } from "@/components/WorkQueueTable";

// Work queue — the home page of the new layout (?newux=on). One tab per kind
// of work, one table at a time. Each row opens the existing page where that
// work is done; the Next step column names the action that page offers. It
// reads only. A login sees a tab only if it can already open the page behind it.

const OPTS = { staleTime: 60_000, refetchOnWindowFocus: false, retry: false } as const;
const text = (e: unknown) => (e ? (e instanceof Error ? e.message : String(e)) : null);

type TabId = "qc" | "store" | "dc" | "po" | "wo" | "alerts";

interface Tab {
  id: TabId;
  label: string;
  firstColumn: string;
  rows: QueueRow[] | undefined;
  loading: boolean;
  error: string | null;
  moreHref: string;
  moreLabel: string;
}

export default function WorkQueue() {
  const { role } = useAuth();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const can = (page: string) => getRoleAccess(role as AppRole, page).canView;
  const canApprove = role === "admin" || role === "finance";

  const seesGrn = can("grn");
  const seesStore = seesGrn || can("storekeeper-queue");
  const seesPo = can("purchase-orders");
  const seesDc = can("delivery-challans");
  const woTypes = [
    ...(can("sub-assembly-work-orders") ? ["sub_assembly"] : []),
    ...(can("finished-good-work-orders") ? ["finished_good"] : []),
  ];
  const seesAlerts = can("reorder-intelligence");

  const company = useQuery({ queryKey: ["company-id"], queryFn: () => getCompanyId(), staleTime: Infinity });
  const companyId = company.data ?? "";
  const ready = !!companyId;

  const grn = useQuery({
    queryKey: ["work-queue", "grn", companyId],
    queryFn: () => fetchGrnQueues(companyId),
    enabled: ready && seesStore,
    ...OPTS,
  });
  const po = useQuery({
    queryKey: ["work-queue", "po", companyId, canApprove],
    queryFn: () => fetchPoQueue(companyId, PO_PENDING_STATUSES, canApprove),
    enabled: ready && seesPo,
    ...OPTS,
  });
  const dc = useQuery({
    queryKey: ["work-queue", "dc", companyId],
    queryFn: () => fetchDcQueue(companyId),
    enabled: ready && seesDc,
    ...OPTS,
  });
  const wo = useQuery({
    queryKey: ["work-queue", "wo", companyId, woTypes.join(",")],
    queryFn: () => fetchWorkOrderQueue(companyId, woTypes),
    enabled: ready && woTypes.length > 0,
    ...OPTS,
  });
  const alerts = useQuery({
    queryKey: ["work-queue", "alerts", companyId],
    queryFn: () => fetchAlertQueue(companyId),
    enabled: ready && seesAlerts,
    ...OPTS,
  });

  // A login without the GRN page (storekeeper) does the store work from its own queue page.
  const storeRows: QueueRow[] | undefined = seesGrn
    ? grn.data?.store_pending
    : grn.data?.store_pending.map((r) => ({ ...r, href: "/storekeeper-queue" }));

  const loading = (q: { isLoading: boolean }) => !ready || q.isLoading;
  const tabs: Tab[] = [
    ...(seesGrn
      ? [{ id: "qc" as const, label: "Waiting for QC", firstColumn: "Document", rows: grn.data?.qc_pending, loading: loading(grn), error: text(grn.error), moreHref: "/grn", moreLabel: "Open the GRN register" }]
      : []),
    ...(seesStore
      ? [{
          id: "store" as const, label: "Waiting for Store", firstColumn: "Document", rows: storeRows, loading: loading(grn), error: text(grn.error),
          moreHref: can("storekeeper-queue") ? "/storekeeper-queue" : "/grn",
          moreLabel: can("storekeeper-queue") ? "Open the Inward Receipt Queue" : "Open the GRN register",
        }]
      : []),
    ...(seesDc
      ? [{ id: "dc" as const, label: "DCs to receive back", firstColumn: "Document", rows: dc.data, loading: loading(dc), error: text(dc.error), moreHref: "/delivery-challans", moreLabel: "Open DC / Job Work Orders" }]
      : []),
    ...(seesPo
      ? [{ id: "po" as const, label: "POs pending", firstColumn: "Document", rows: po.data, loading: loading(po), error: text(po.error), moreHref: "/purchase-orders", moreLabel: "Open Purchase Orders" }]
      : []),
    ...(woTypes.length > 0
      ? [{
          id: "wo" as const, label: "Open work orders", firstColumn: "Document", rows: wo.data, loading: loading(wo), error: text(wo.error),
          moreHref: woTypes.includes("sub_assembly") ? "/sub-assembly-work-orders" : "/finished-good-work-orders", moreLabel: "Open work orders",
        }]
      : []),
    ...(seesAlerts
      ? [{ id: "alerts" as const, label: "Stock alerts", firstColumn: "Item", rows: alerts.data, loading: loading(alerts), error: text(alerts.error), moreHref: "/reorder-intelligence", moreLabel: "Open Reorder Alerts" }]
      : []),
  ];

  const asked = params.get("tab");
  const current = tabs.find((t) => t.id === asked) ?? tabs[0];
  const pick = (id: TabId) => {
    const next = new URLSearchParams(params);
    next.set("tab", id);
    setParams(next, { replace: true });
  };

  const fetching = grn.isFetching || po.isFetching || dc.isFetching || wo.isFetching || alerts.isFetching;
  const stamp = Math.max(grn.dataUpdatedAt, po.dataUpdatedAt, dc.dataUpdatedAt, wo.dataUpdatedAt, alerts.dataUpdatedAt);
  const roleName = ROLE_LABELS[role as AppRole] ?? "";

  return (
    <div className="p-4 md:p-6 space-y-4 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Work queue{roleName ? ` · ${roleName}` : ""}</h1>
          <p className="text-sm text-slate-500 mt-1">What is waiting, oldest first. Open a row and do the next step.</p>
        </div>
        <div className="flex items-center gap-4 text-xs">
          {stamp > 0 && (
            <span className="text-slate-500">
              As of {new Date(stamp).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
            </span>
          )}
          <button
            type="button"
            onClick={() => queryClient.invalidateQueries({ queryKey: ["work-queue"] })}
            disabled={fetching}
            className="min-h-[36px] flex items-center gap-1.5 text-slate-600 hover:text-slate-900 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${fetching ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <Link to="/dashboard" className="font-medium text-blue-700 hover:underline">Old dashboard</Link>
        </div>
      </div>

      {company.error ? (
        <p className="text-sm text-red-600" role="alert">Could not find the company for this login. {text(company.error)}</p>
      ) : !current ? (
        <p className="text-sm text-slate-600">There is no queue for this login. Use the menu, or open the old dashboard.</p>
      ) : (
        <>
          <div role="tablist" aria-label="What is waiting" className="flex flex-wrap gap-1.5">
            {tabs.map((t) => {
              const on = t.id === current.id;
              const count = t.error ? "!" : t.rows ? String(t.rows.length) : "…";
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => pick(t.id)}
                  className={`min-h-[36px] inline-flex items-center gap-2 px-3 rounded-md border text-sm transition-colors ${
                    on ? "border-blue-700 bg-blue-700 text-white font-semibold" : "border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
                  }`}
                >
                  {t.label}
                  <span className={`text-xs tabular-nums px-1.5 rounded-full ${on ? "bg-white text-blue-800" : "bg-slate-100 text-slate-700"}`}>{count}</span>
                </button>
              );
            })}
          </div>
          <div role="tabpanel" aria-label={current.label}>
            <WorkQueueTable
              title={current.label}
              firstColumn={current.firstColumn}
              rows={current.rows}
              loading={current.loading}
              error={current.error}
              moreHref={current.moreHref}
              moreLabel={current.moreLabel}
            />
          </div>
        </>
      )}
    </div>
  );
}
