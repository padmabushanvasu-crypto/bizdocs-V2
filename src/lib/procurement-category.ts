// Procurement category: how an item is sourced when it runs low.
//
// Stored on items.procurement_category (text[], DB CHECK limits it to the five
// codes below, in route order). Loaded 11 Dec 2026 from the client's
// CATEGORY_INS-4 sheet, where a part reads e.g. "03(RMP)+04(INN)+05(FINI)":
// buy the raw material, machine it in-house, then send it for finishing.
//
// Display only. Nothing here decides stock, a PO or a work order.

export const PROCUREMENT_CODES = ["OTP", "DP", "RMP", "INN", "FINI"] as const;
export type ProcurementCode = (typeof PROCUREMENT_CODES)[number];

interface CodeInfo {
  /** The sheet's own number, kept so the team recognises it. */
  num: string;
  label: string;
  /** One step of the route, as read in a sentence. */
  step: string;
  className: string;
}

export const PROCUREMENT_INFO: Record<ProcurementCode, CodeInfo> = {
  OTP:  { num: "01", label: "Other State Purchase",  step: "Buy from other state",  className: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  DP:   { num: "02", label: "Direct Purchase",       step: "Buy the part",          className: "bg-teal-50 text-teal-700 border-teal-200" },
  RMP:  { num: "03", label: "Raw Material Purchase", step: "Buy raw material",      className: "bg-amber-50 text-amber-800 border-amber-200" },
  INN:  { num: "04", label: "In-house",              step: "Make in-house",         className: "bg-purple-50 text-purple-700 border-purple-200" },
  FINI: { num: "05", label: "Finishing",             step: "Send for finishing",    className: "bg-sky-50 text-sky-700 border-sky-200" },
};

function isCode(v: unknown): v is ProcurementCode {
  return typeof v === "string" && (PROCUREMENT_CODES as readonly string[]).includes(v);
}

/** Known codes only, de-duplicated, in route order. Anything else is dropped. */
export function normalizeCategory(value: unknown): ProcurementCode[] {
  if (!Array.isArray(value)) return [];
  const set = new Set(value.filter(isCode));
  return PROCUREMENT_CODES.filter((c) => set.has(c));
}

/** "Buy raw material → Make in-house → Send for finishing", or "" when not set. */
export function categoryRoute(codes: readonly ProcurementCode[]): string {
  return codes.map((c) => PROCUREMENT_INFO[c].step).join(" → ");
}

/** "RMP + INN + FINI" — short form for exports and narrow places. */
export function categoryShort(codes: readonly ProcurementCode[]): string {
  return codes.join(" + ");
}

export type CategoryFilter = "all" | ProcurementCode | "none";

/** True when a row's codes pass the chosen category filter. */
export function matchesCategory(codes: readonly ProcurementCode[], filter: CategoryFilter): boolean {
  if (filter === "all") return true;
  if (filter === "none") return codes.length === 0;
  return codes.includes(filter);
}
