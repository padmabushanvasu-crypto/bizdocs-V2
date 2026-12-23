import { describe, it, expect } from "vitest";
import {
  poLineConsumedQty,
  poGrnPending,
  overReceiptTier,
} from "../po-receipt-consumption";

describe("PO GRN pending uses consumed (accepted) qty, not gross received", () => {
  const ordered = 654;
  const consumed = poLineConsumedQty({ accepted_quantity: 473 }); // 480 received, 7 NC

  it("receiving 181 gives Pending 0 and no block", () => {
    const pending = poGrnPending(ordered, consumed);
    expect(pending).toBe(181);
    expect(pending - 181).toBe(0);
    expect(overReceiptTier(pending, 181, 0)).toBe("ok");
  });

  it("receiving 182 is blocked", () => {
    expect(overReceiptTier(poGrnPending(ordered, consumed), 182, 0)).toBe("beyond_tolerance");
  });

  it("uses store_confirmed_qty when store confirmed", () => {
    expect(
      poLineConsumedQty({ store_confirmed: true, store_confirmed_qty: 470, accepted_quantity: 473 }),
    ).toBe(470);
  });

  it("subtracts damaged_qty and floors at 0", () => {
    expect(poLineConsumedQty({ accepted_quantity: 10, damaged_qty: 3 })).toBe(7);
    expect(poLineConsumedQty({ accepted_quantity: 2, damaged_qty: 5 })).toBe(0);
  });

  it("treats unreviewed lines (accepted_quantity null) as 0 consumed", () => {
    expect(poLineConsumedQty({ accepted_quantity: null })).toBe(0);
  });
});
