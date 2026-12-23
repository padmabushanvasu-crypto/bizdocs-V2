// Units of a PO line "used up" by an earlier GRN line. Mirrors the database rule
// (recompute_po_line_received_quantity): store-confirmed qty if confirmed, else
// accepted_quantity, minus damaged_qty, never below 0. Rejected (NC) units do
// NOT consume the PO balance — the supplier replaces them on the same PO.
// Deliberately does NOT read accepted_qty (0 before QC).
export function poLineConsumedQty(line: {
  store_confirmed?: boolean | null;
  store_confirmed_qty?: number | string | null;
  accepted_quantity?: number | string | null;
  damaged_qty?: number | string | null;
}): number {
  const base = line.store_confirmed
    ? Number(line.store_confirmed_qty ?? 0) || 0
    : Number(line.accepted_quantity ?? 0) || 0;
  const damaged = Number(line.damaged_qty ?? 0) || 0;
  return Math.max(0, base - damaged);
}

export type OverReceiptTier = "ok" | "within_tolerance" | "beyond_tolerance";

// Remaining on a PO-GRN line = ordered − units consumed by earlier GRNs.
export function poGrnPending(ordered: number, prevConsumed: number): number {
  return ordered - prevConsumed;
}

export function overReceiptTier(
  pending: number,
  receiving: number,
  tolerancePct: number,
): OverReceiptTier {
  if (receiving <= pending || pending <= 0) return "ok";
  const maxAllowed = pending + Math.floor(pending * (tolerancePct / 100));
  return receiving <= maxAllowed ? "within_tolerance" : "beyond_tolerance";
}
