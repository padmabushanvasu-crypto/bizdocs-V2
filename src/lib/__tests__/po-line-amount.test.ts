import { describe, it, expect } from "vitest";
import { computePOLineTotal, effectiveRateBasis } from "../po-line-amount";

describe("computePOLineTotal", () => {
  it("primary basis uses quantity x unit_price", () => {
    expect(computePOLineTotal({ quantity: 10, quantity_2: 4, unit_price: 5, rate_basis: "primary" })).toBe(50);
  });

  it("defaults to primary when rate_basis is missing", () => {
    expect(computePOLineTotal({ quantity: 10, unit_price: 5 })).toBe(50);
  });

  it("alternate basis uses quantity_2 x unit_price", () => {
    expect(computePOLineTotal({ quantity: 10, quantity_2: 4, unit_price: 5, rate_basis: "alternate" })).toBe(20);
  });

  it("falls back to primary when quantity_2 is cleared", () => {
    const item = { quantity: 10, quantity_2: null, unit_price: 5, rate_basis: "alternate" as const };
    expect(effectiveRateBasis(item)).toBe("primary");
    expect(computePOLineTotal(item)).toBe(50);
    expect(computePOLineTotal({ ...item, quantity_2: 0 })).toBe(50);
  });

  it("recomputes a saved alternate line loaded for edit", () => {
    const saved = { quantity: 10, quantity_2: 4, unit_price: 5, rate_basis: "alternate" as const, line_total: 20 };
    expect(computePOLineTotal({ ...saved, quantity_2: 6 })).toBe(30);
    expect(effectiveRateBasis(saved)).toBe("alternate");
  });

  it("rounds to 2 decimals", () => {
    expect(computePOLineTotal({ quantity: 3, unit_price: 0.333 })).toBe(1);
  });
});
