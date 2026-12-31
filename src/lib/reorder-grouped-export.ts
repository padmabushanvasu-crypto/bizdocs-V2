// ── Reorder Alerts — export grouped by sub-assembly (Dec 2026, BD-0016) ──────
// Display-only: orders alert rows the board already loaded. It never changes a
// figure (STOCK_REGISTER_STANDARDS §1.3).
//
// An item used by several sub-assemblies is listed under each, but its Shortage
// and Suggested Reorder are for the item as a whole. They are therefore written
// once, on its first row; later rows point back to it, so adding up the groups
// cannot order the same shortage twice.
import { parentLabel, type BomStructure } from "@/lib/stock-period-scope";

export const DIRECT_TO_FG = "Direct to finished good";
/** BOM parent is neither a sub-assembly nor a finished good (e.g. raw stock of a component). */
export const OTHER_PARENT = "Other BOM parent";
export const NO_PARENT = "No BOM parent";

export interface GroupedAlertRow<T> {
  row: T;
  group: string;
  /** Number of sub-assemblies whose BOM lists this item directly. */
  usedIn: number;
  /** Item code of the group that carries the quantities; null on that first row. */
  seeParent: string | null;
}

export function groupAlertsBySubAssembly<T extends { id: string; item_code: string }>(
  rows: T[],
  bom: BomStructure,
): GroupedAlertRow<T>[] {
  const alertsById = new Map(rows.map((r) => [r.id, r]));
  const typeOf = new Map(bom.parents.map((p) => [p.id, p.item_type]));
  const parentsOf = new Map<string, Set<string>>();
  const childrenOf = new Map<string, Set<string>>();
  const add = (map: Map<string, Set<string>>, key: string, value: string) => {
    const set = map.get(key);
    if (set) set.add(value);
    else map.set(key, new Set([value]));
  };
  // Sets, because a BOM with variants repeats the same parent + child.
  for (const l of bom.lines) {
    if (!alertsById.has(l.child_item_id)) continue;
    add(parentsOf, l.child_item_id, l.parent_item_id);
    add(childrenOf, l.parent_item_id, l.child_item_id);
  }
  const byCode = (a: { item_code: string }, b: { item_code: string }) => a.item_code.localeCompare(b.item_code);
  const usedIn = (id: string) =>
    [...(parentsOf.get(id) ?? [])].filter((p) => typeOf.get(p) === "sub_assembly").length;

  const out: GroupedAlertRow<T>[] = [];
  const firstParent = new Map<string, string>();
  for (const p of bom.parents.filter((x) => x.item_type === "sub_assembly").sort(byCode)) {
    const children = [...(childrenOf.get(p.id) ?? [])].map((id) => alertsById.get(id)!).sort(byCode);
    for (const row of children) {
      const seeParent = firstParent.get(row.id) ?? null;
      if (seeParent === null) firstParent.set(row.id, p.item_code);
      out.push({ row, group: parentLabel(p), usedIn: usedIn(row.id), seeParent });
    }
  }

  // Everything not under a sub-assembly still appears, once.
  const rest = rows.filter((r) => !firstParent.has(r.id)).sort(byCode);
  const groupOf = (id: string) => {
    const parents = [...(parentsOf.get(id) ?? [])];
    if (parents.some((p) => typeOf.get(p) === "finished_good")) return DIRECT_TO_FG;
    return parents.length > 0 ? OTHER_PARENT : NO_PARENT;
  };
  for (const group of [DIRECT_TO_FG, OTHER_PARENT, NO_PARENT]) {
    for (const row of rest) {
      if (groupOf(row.id) === group) out.push({ row, group, usedIn: 0, seeParent: null });
    }
  }
  return out;
}
