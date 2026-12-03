import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { getCompanyId } from "@/lib/auth-helpers";
import { getRoleAccess, type AppRole } from "@/lib/role-access";
import { ROLE_LABELS } from "@/lib/roles";
import {
  fetchAlertCount, fetchDcQueue, fetchGrnQueues, fetchPoQueue, PO_RECEIVABLE_STATUSES, type QueueRow,
} from "@/lib/work-queue-api";
import { WorkQueueSection } from "@/components/WorkQueueSection";

// Work queue — the home page of the new layout (?newux=on). It lists what is
// waiting, by kind of work, and each row opens the existing page where that
// work is done. It reads only; it has no button that changes anything.
// A login sees a section only if it can already open the page behind it.

const OPTS = { staleTime: 60_000, refetchOnWindowFocus: false, retry: false } as const;
const text = (e: unknown) => (e ? (e instanceof Error ? e.message : String(e)) : null);

export default function WorkQueue() {
  const { role } = useAuth();
  const queryClient = useQueryClient();
  const can = (page: string) => getRoleAccess(role as AppRole, page).canView;
  const isFinanceOrAdmin = role === "admin" || role === "finance";

  const seesGrn = can("grn");
  const seesStore = seesGrn || can("storekeeper-queue");
  const seesPo = can("purchase-orders");
  const seesDc = can("delivery-challans");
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
  const poApproval = useQuery({
    queryKey: ["work-queue", "po-approval", companyId],
    queryFn: () => fetchPoQueue(companyId, ["pending_approval"]),
    enabled: ready && isFinanceOrAdmin,
    ...OPTS,
  });
  const poOpen = useQuery({
    queryKey: ["work-queue", "po-open", companyId],
    queryFn: () => fetchPoQueue(companyId, PO_RECEIVABLE_STATUSES),
    enabled: ready && seesPo,
    ...OPTS,
  });
  const dc = useQuery({
    queryKey: ["work-queue", "dc", companyId],
    queryFn: () => fetchDcQueue(companyId),
    enabled: ready && seesDc,
    ...OPTS,
  });
  const alerts = useQuery({
    queryKey: ["work-queue", "alerts", companyId],
    queryFn: () => fetchAlertCount(companyId),
    enabled: ready && seesAlerts,
    ...OPTS,
  });

  // A login without the GRN page (storekeeper) does the store work from its own queue page.
  const storeRows: QueueRow[] | undefined = seesGrn
    ? grn.data?.store_pending
    : grn.data?.store_pending.map((r) => ({ ...r, href: "/storekeeper-queue" }));

  const anySection = seesGrn || seesStore || isFinanceOrAdmin || seesPo || seesDc || seesAlerts;
  const fetching = grn.isFetching || poApproval.isFetching || poOpen.isFetching || dc.isFetching || alerts.isFetching;
  const stamp = Math.max(grn.dataUpdatedAt, poApproval.dataUpdatedAt, poOpen.dataUpdatedAt, dc.dataUpdatedAt, alerts.dataUpdatedAt);
  const roleName = ROLE_LABELS[role as AppRole] ?? "";

  return (
    <div className="p-4 md:p-6 space-y-5 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Work queue{roleName ? ` · ${roleName}` : ""}</h1>
          <p className="text-sm text-slate-500 mt-1">
            What is waiting. Each row opens the page where the work is done.
          </p>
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
            className="flex items-center gap-1.5 text-slate-600 hover:text-slate-900 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${fetching ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <Link to="/dashboard" className="font-medium text-blue-700 hover:underline">Old dashboard</Link>
        </div>
      </div>

      {company.error ? (
        <p className="text-sm text-red-600" role="alert">Could not find the company for this login. {text(company.error)}</p>
      ) : !anySection ? (
        <p className="text-sm text-slate-600">There is no queue for this login. Use the menu, or open the old dashboard.</p>
      ) : (
        <>
          {seesGrn && (
            <WorkQueueSection
              title="Waiting for QC"
              note="GRNs not yet through QC, oldest first"
              rows={grn.data?.qc_pending}
              loading={!ready || grn.isLoading}
              error={text(grn.error)}
              moreHref="/grn"
              moreLabel="Open the GRN register"
            />
          )}
          {seesStore && (
            <WorkQueueSection
              title="Waiting for Store"
              note="Through QC, not in free stock until Store posts it"
              rows={storeRows}
              loading={!ready || grn.isLoading}
              error={text(grn.error)}
              moreHref={can("storekeeper-queue") ? "/storekeeper-queue" : "/grn"}
              moreLabel={can("storekeeper-queue") ? "Open the store queue" : "Open the GRN register"}
            />
          )}
          {isFinanceOrAdmin && (
            <WorkQueueSection
              title="POs waiting for approval"
              note="Oldest first"
              rows={poApproval.data}
              loading={!ready || poApproval.isLoading}
              error={text(poApproval.error)}
              moreHref="/purchase-orders"
              moreLabel="Open purchase orders"
            />
          )}
          {seesPo && (
            <WorkQueueSection
              title="Open POs, material to come"
              note="Approved, issued or part received; oldest first"
              rows={poOpen.data}
              loading={!ready || poOpen.isLoading}
              error={text(poOpen.error)}
              moreHref="/purchase-orders"
              moreLabel="Open purchase orders"
            />
          )}
          {seesDc && (
            <WorkQueueSection
              title="Out at job workers"
              note="Issued, not fully back; earliest due date first"
              rows={dc.data}
              loading={!ready || dc.isLoading}
              error={text(dc.error)}
              moreHref="/delivery-challans"
              moreLabel="Open DC / Job Work Orders"
            />
          )}
          {seesAlerts && (
            <section aria-label="Below minimum stock" className="rounded-xl border border-slate-200 bg-white px-4 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h2 className="text-sm font-semibold text-slate-900">
                  Below minimum stock
                  {alerts.data !== undefined && !alerts.error && <span className="ml-2 font-mono text-slate-500">{alerts.data}</span>}
                </h2>
                {alerts.error ? (
                  <span className="text-xs text-red-600" role="alert">Could not load this count. {text(alerts.error)}</span>
                ) : (
                  <Link to="/reorder-intelligence" className="text-xs font-medium text-blue-700 hover:underline">
                    Open stock alerts, with each item's process flow
                  </Link>
                )}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
