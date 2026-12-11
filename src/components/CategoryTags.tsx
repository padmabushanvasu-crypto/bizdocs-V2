import { PROCUREMENT_INFO, categoryRoute, type ProcurementCode } from "@/lib/procurement-category";

// Small tags for an item's procurement category, in route order.
// Shows "—" when the item has no category yet.

export function CategoryTags({ codes, className = "" }: { codes: readonly ProcurementCode[]; className?: string }) {
  if (codes.length === 0) {
    return <span className={`text-xs text-slate-300 ${className}`}>—</span>;
  }
  return (
    <span className={`inline-flex flex-wrap items-center gap-1 ${className}`} title={categoryRoute(codes)}>
      {codes.map((c) => (
        <span
          key={c}
          className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-semibold ${PROCUREMENT_INFO[c].className}`}
        >
          {c}
        </span>
      ))}
    </span>
  );
}
