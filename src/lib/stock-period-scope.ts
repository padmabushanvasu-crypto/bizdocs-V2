// ── Stock Register period export — "What to export" (Dec 2026, BD-0006) ──────
// Display-only: picks and orders rows that rpc_stock_register_range already
// returned. It never changes a figure (STOCK_REGISTER_STANDARDS §1.3).
//
//  • all   — every row, as before (the default).
//  • type  — rows of one item type.
//  • bom   — the direct BOM components (bom_lines parent_item_id → child_item_id)
//            of each sub-assembly or finished good, or of one chosen parent.
//            A component used by several parents is listed under each, so a
//            grouped sheet carries no grand total.
import { supabase } from "@/integrations/supabase/client";
import { getCompanyId } from "@/lib/auth-helpers";

export type BomParentType = "sub_assembly" | "finished_good";

export type PeriodScope =
  | { kind: "all" }
  | { kind: "type"; itemType: string }
  | { kind: "bom"; parentType: BomParentType; parentId: string | null };

export interface BomParent {
  id: string;
  item_code: string;
  description: string;
  item_type: string;
}

export interface BomStructure {
  parents: BomParent[];
  lines: { parent_item_id: string; child_item_id: string }[];
}

export const PERIOD_ITEM_TYPES: { value: string; label: string }[] = [
  { value: "raw_material", label: "Raw material" },
  { value: "bought_out", label: "Bought out" },
  { value: "component", label: "Component" },
  { value: "consumable", label: "Consumable" },
  { value: "sub_assembly", label: "Sub-assembly" },
  { value: "finished_good", label: "Finished good" },
  { value: "asset", label: "Asset" },
];

export const BOM_PARENT_LABEL: Record<BomParentType, string> = {
  sub_assembly: "Sub-assembly",
  finished_good: "Finished good",
};

const BOM_PAGE = 1000;
const BOM_MAX_PAGES = 50;

/**
 * Active sub-assemblies and finished goods that have BOM lines, with those lines.
 * A retired parent keeps its BOM lines for history, so it must be excluded here
 * or its old recipe still prints as a group (BD-0017).
 */
export async function fetchBomStructure(): Promise<BomStructure> {
  const companyId = await getCompanyId();
  if (!companyId) throw new Error("Could not read your company. Sign in again and retry.");

  const lines: BomStructure["lines"] = [];
  for (let page = 0; ; page++) {
    if (page >= BOM_MAX_PAGES) {
      throw new Error(`BOM has more than ${BOM_MAX_PAGES * BOM_PAGE} lines — export aborted to avoid a truncated report.`);
    }
    const from = page * BOM_PAGE;
    const { data, error } = await (supabase as any)
      .from("bom_lines")
      .select("parent_item_id, child_item_id")
      .eq("company_id", companyId)
      .order("id", { ascending: true })
      .range(from, from + BOM_PAGE - 1);
    if (error) throw new Error(error.message ?? "Reading bom_lines failed");
    const rows = (data ?? []) as BomStructure["lines"];
    lines.push(...rows);
    if (rows.length < BOM_PAGE) break;
  }

  const { data: items, error: itemsError } = await (supabase as any)
    .from("items")
    .select("id, item_code, description, item_type")
    .eq("company_id", companyId)
    .eq("status", "active")
    .in("item_type", ["sub_assembly", "finished_good"])
    .order("item_code", { ascending: true })
    .range(0, BOM_PAGE - 1);
  if (itemsError) throw new Error(itemsError.message ?? "Reading sub-assemblies failed");
  if ((items ?? []).length >= BOM_PAGE) {
    throw new Error(`More than ${BOM_PAGE} sub-assemblies and finished goods — export aborted to avoid a truncated list.`);
  }
  const withBom = new Set(lines.map((l) => l.parent_item_id));
  const parents = ((items ?? []) as any[])
    .filter((i) => withBom.has(i.id))
    .map((i) => ({
      id: i.id,
      item_code: i.item_code ?? "",
      description: i.description ?? "",
      item_type: i.item_type ?? "",
    }));
  return { parents, lines };
}

export function parentLabel(p: BomParent): string {
  return p.description && p.description !== p.item_code ? `${p.item_code} — ${p.description}` : p.item_code;
}

export interface ScopedRows<T> {
  rows: T[];
  /** Present for a BOM scope: the parent label for each row, same order. */
  groupLabels?: string[];
}

/** Apply the chosen scope to period rows. Pure; figures pass through untouched. */
export function applyPeriodScope<T extends { item_id: string; item_code: string; item_type: string }>(
  rows: T[],
  scope: PeriodScope,
  bom?: BomStructure,
): ScopedRows<T> {
  if (scope.kind === "all") return { rows };
  if (scope.kind === "type") return { rows: rows.filter((r) => r.item_type === scope.itemType) };

  if (!bom) throw new Error("BOM structure is required for a grouped export");
  const byId = new Map(rows.map((r) => [r.item_id, r]));
  const childrenOf = new Map<string, Set<string>>();
  for (const l of bom.lines) {
    if (!childrenOf.has(l.parent_item_id)) childrenOf.set(l.parent_item_id, new Set());
    childrenOf.get(l.parent_item_id)!.add(l.child_item_id);
  }
  const parents = bom.parents
    .filter((p) => p.item_type === scope.parentType && (scope.parentId === null || p.id === scope.parentId))
    .sort((a, b) => a.item_code.localeCompare(b.item_code));

  const out: T[] = [];
  const labels: string[] = [];
  for (const p of parents) {
    const children = [...(childrenOf.get(p.id) ?? [])]
      .map((id) => byId.get(id))
      .filter((c): c is T => !!c)
      .sort((a, b) => a.item_code.localeCompare(b.item_code));
    const label = parentLabel(p);
    for (const c of children) {
      out.push(c);
      labels.push(label);
    }
  }
  return { rows: out, groupLabels: labels };
}

/** Short words for the sheet title and file name. */
export function scopeSuffix(scope: PeriodScope, bom?: BomStructure): { title: string; file: string } {
  if (scope.kind === "all") return { title: "", file: "" };
  if (scope.kind === "type") {
    const label = PERIOD_ITEM_TYPES.find((t) => t.value === scope.itemType)?.label ?? scope.itemType;
    return { title: ` · ${label}`, file: `_${scope.itemType.replace(/_/g, "-")}` };
  }
  const word = BOM_PARENT_LABEL[scope.parentType];
  const fileWord = scope.parentType === "sub_assembly" ? "sub-assembly-wise" : "finished-good-wise";
  if (scope.parentId) {
    const p = bom?.parents.find((x) => x.id === scope.parentId);
    const code = p?.item_code ?? "";
    const slug = code.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    return { title: ` · ${word}: ${p ? parentLabel(p) : ""}`, file: `_${fileWord}${slug ? `_${slug}` : ""}` };
  }
  return { title: ` · ${word} wise`, file: `_${fileWord}` };
}
