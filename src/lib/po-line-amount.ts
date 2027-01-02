export type RateBasis = "primary" | "alternate";

export interface POLineAmountInput {
  quantity: number;
  quantity_2?: number | null;
  unit_price: number;
  rate_basis?: RateBasis | string | null;
}

/** Alternate basis is only valid when an alt qty > 0 exists. */
export function effectiveRateBasis(item: POLineAmountInput): RateBasis {
  const hasAlt = item.quantity_2 != null && Number(item.quantity_2) > 0;
  return item.rate_basis === "alternate" && hasAlt ? "alternate" : "primary";
}

/** Pricing only: ordered/received/stock stay on primary quantity. */
export function computePOLineTotal(item: POLineAmountInput): number {
  const qty = effectiveRateBasis(item) === "alternate" ? Number(item.quantity_2) : Number(item.quantity);
  return Math.round(qty * Number(item.unit_price) * 100) / 100;
}
