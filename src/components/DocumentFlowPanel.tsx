import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { getRoleAccess, type AppRole } from "@/lib/role-access";
import { fetchDocLinks, fetchDocStockEntries, type DocFlowType } from "@/lib/document-flow-api";
import { DocumentFlowView, type NextStep } from "@/components/DocumentFlowView";

// Loads the Document flow panel for one PO / GRN / DC page. Two reads, each
// reported on its own if it fails. Read-only: no mutation, no cache of the
// host page is touched (its own query keys start with "document-flow").
//
// `refreshKey` is the host page's own "last loaded" stamp, so the panel
// re-reads whenever the page re-reads its document (after a save or a post).

interface Props {
  type: DocFlowType;
  id: string;
  status: string | null;
  docNumber?: string;
  /** The page's own next action, or what it is waiting for. See DocumentFlowView. */
  nextStep?: NextStep | null;
  refreshKey?: number | string;
}

const text = (e: unknown) => (e ? (e instanceof Error ? e.message : String(e)) : null);

export function DocumentFlowPanel({ type, id, status, docNumber, nextStep, refreshKey = 0 }: Props) {
  const { role } = useAuth();

  const links = useQuery({
    queryKey: ["document-flow", "links", type, id, refreshKey],
    queryFn: () => fetchDocLinks(type, id),
    enabled: !!id,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    retry: false,
    placeholderData: (previous) => previous,
  });
  const entries = useQuery({
    queryKey: ["document-flow", "entries", type, id, refreshKey],
    queryFn: () => fetchDocStockEntries(type, id),
    enabled: !!id && type !== "po",
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    retry: false,
    placeholderData: (previous) => previous,
  });

  const canTrace = type !== "po" && getRoleAccess(role as AppRole, "trace").canView;

  return (
    <DocumentFlowView
      type={type}
      status={status}
      docNumber={docNumber}
      nextStep={nextStep}
      links={{ data: links.data, loading: links.isLoading, error: text(links.error) }}
      entries={{ data: entries.data, loading: entries.isLoading, error: text(entries.error) }}
      traceHref={canTrace ? `/trace?type=${type}&id=${id}` : undefined}
    />
  );
}
