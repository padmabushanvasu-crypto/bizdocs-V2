import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { buildItemFlow } from "@/lib/item-flow";

const fetchItemFlowForItem = vi.fn();
vi.mock("@/lib/item-flow-api", () => ({ fetchItemFlowForItem: (...a: unknown[]) => fetchItemFlowForItem(...a) }));

import { DcStockRefusal, refusedItemCode } from "@/components/DcStockRefusal";

// The live message format of rpc_issue_dc_plain_lines (checked 8 Dec 2026).
const MSG = "Insufficient stock for item 230206 — 0 awaiting next process + -715 in Store + 0 GRN-held (not yet store-confirmed), 400 requested (DC DC-26-27/1468)";

const flow = buildItemFlow({
  itemType: "component", unit: "NOS", stockFree: -715, awaiting: 400, onOrderQty: 0, poNumbers: "",
  route: [{ stage_number: 1, process_name: "Milling", stage_type: "external" }],
  dcLines: [{ dcId: "d9", dcNumber: "DC-26-27/1401", partyName: "Vendor M", dueDate: "2026-12-12", stageNumber: 1, stageName: "Milling", natureOfProcess: "Milling", pendingQty: 120, unit: "NOS" }],
  grnHeld: null,
});

function draw(props: Partial<React.ComponentProps<typeof DcStockRefusal>> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <DcStockRefusal message={MSG} itemId="i1" onDismiss={vi.fn()} {...props} />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("refusedItemCode", () => {
  it("reads the item code from the database's own message", () => {
    expect(refusedItemCode(MSG)).toBe("230206");
  });
  it("is null for any other error, so nothing extra is shown", () => {
    expect(refusedItemCode("The chosen GRN source for item 230206 no longer has 5 available")).toBeNull();
    expect(refusedItemCode("This DC must be approved before it can be issued.")).toBeNull();
    expect(refusedItemCode(undefined)).toBeNull();
  });
});

describe("DcStockRefusal", () => {
  beforeEach(() => {
    fetchItemFlowForItem.mockReset().mockResolvedValue({
      item: { id: "i1", item_code: "230206", description: "Fixed Contact", item_type: "component", unit: "NOS" }, flow, asOf: new Date(),
    });
  });

  it("shows the database's message word for word, then where the item is", async () => {
    draw({ editHref: "/delivery-challans/x/edit" });
    expect(screen.getByText(MSG)).toBeInTheDocument();
    await screen.findByText("Where 230206 is now");
    const lines = [...document.querySelectorAll(".inline-block")].map((n) => n.textContent);
    expect(lines).toEqual([
      "-715 NOS in Store",
      "400 NOS awaiting the next outside process (not in Store)",
      "120 NOS out on DC-26-27/1401 for Milling at Vendor M, due back 12 Dec · Open DC",
    ]);
    // Never added up.
    expect(document.body.textContent).not.toContain("-195");
    expect(screen.getByRole("link", { name: "Edit this DC" })).toHaveAttribute("href", "/delivery-challans/x/edit");
  });

  it("has no button that changes the DC: only Close", async () => {
    const onDismiss = vi.fn();
    draw({ onDismiss });
    await screen.findByText("Where 230206 is now");
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Close"]);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onDismiss).toHaveBeenCalled();
  });

  it("without the line's item, shows only the message and reads nothing", () => {
    draw({ itemId: null });
    expect(screen.getByText(MSG)).toBeInTheDocument();
    expect(screen.queryByText(/is now/)).toBeNull();
    expect(fetchItemFlowForItem).not.toHaveBeenCalled();
  });

  it("a failed read says so, and the message still shows", async () => {
    fetchItemFlowForItem.mockRejectedValue(new Error("permission denied for table items"));
    draw();
    await screen.findByText(/Could not load where this item is/);
    expect(screen.getByText(MSG)).toBeInTheDocument();
  });
});
