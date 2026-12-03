import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { buildItemFlow } from "@/lib/item-flow";

const fetchItemFlowForItem = vi.fn();
vi.mock("@/lib/item-flow-api", () => ({ fetchItemFlowForItem: (...a: unknown[]) => fetchItemFlowForItem(...a) }));

import { DcItemsWherePanel, positionsOf, WHERE_MAX_ITEMS } from "@/components/DcItemsWherePanel";

const flowA = buildItemFlow({
  itemType: "component", unit: "NOS", stockFree: 65, onOrderQty: 0, poNumbers: "",
  route: [
    { stage_number: 1, process_name: "Turning - CNC", stage_type: "external" },
    { stage_number: 2, process_name: "Zinc plating", stage_type: "external" },
  ],
  dcLines: [{ dcId: "dc-1", dcNumber: "DC-0611", partyName: "Vendor B", dueDate: "2026-12-15", stageNumber: 2, stageName: "Zinc plating", natureOfProcess: "Zinc plating", pendingQty: 15, unit: "NOS" }],
  grnHeld: { held_finished_qty: 15, held_unfinished_qty: 0, unfinished_next_processes: null, grn_numbers: "GRN-2919" },
});
const flowEmpty = buildItemFlow({ itemType: "bought_out", unit: "NOS", stockFree: 0, onOrderQty: 0, poNumbers: "", route: [], dcLines: [], grnHeld: null });

const one = (id: string, code: string, flow = flowA) => ({
  item: { id, item_code: code, description: "Test lever", item_type: "component", unit: "NOS" }, flow, asOf: new Date("2026-12-03T05:00:00Z"),
});

function draw(itemIds: (string | null | undefined)[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <DcItemsWherePanel itemIds={itemIds} />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("DcItemsWherePanel", () => {
  beforeEach(() => {
    fetchItemFlowForItem.mockReset().mockImplementation(async (id: string) => one(id, `CODE-${id}`));
  });

  it("shows nothing and reads nothing while no line has an item", () => {
    const { container } = draw([null, undefined, ""]);
    expect(container).toBeEmptyDOMElement();
    expect(fetchItemFlowForItem).not.toHaveBeenCalled();
  });

  it("lists where each item is, Store first, each quantity as given and never added up", async () => {
    draw(["a"]);
    await screen.findByText("CODE-a");
    const card = screen.getByRole("region", { name: "Where these items are now" });
    const lines = [...card.querySelectorAll("li .inline-block")].map((n) => n.textContent);
    expect(lines).toEqual([
      "65 NOS in Store",
      "15 NOS on GRN (GRN-2919), finished, not yet posted to Store",
      "15 NOS out on DC-0611 for Zinc plating at Vendor B, due back 15 Dec · Open DC",
    ]);
    expect(card.textContent).not.toContain("95");
    expect(card.textContent).not.toContain("80");
    expect(within(card).getByRole("link", { name: "Open DC" })).toHaveAttribute("href", "/delivery-challans/dc-1");
    // The form may hold unsaved input, so the link must not navigate away from it.
    expect(within(card).getByRole("link", { name: "Open DC" })).toHaveAttribute("target", "_blank");
  });

  it("reads each item once, however many lines carry it", async () => {
    draw(["a", "b", "a", null, "b"]);
    await screen.findByText("CODE-b");
    expect(fetchItemFlowForItem.mock.calls.map((c) => c[0])).toEqual(["a", "b"]);
  });

  it("says so when nothing is free in Store", async () => {
    fetchItemFlowForItem.mockImplementation(async (id: string) => one(id, "EMPTY-1", flowEmpty));
    draw(["z"]);
    await screen.findByText("EMPTY-1");
    expect(screen.getByText("Nothing free in Store.")).toBeInTheDocument();
  });

  it("reads at most the first items of a long DC, and says how many it left out", async () => {
    const ids = Array.from({ length: WHERE_MAX_ITEMS + 3 }, (_, i) => `i${i}`);
    draw(ids);
    await screen.findByText(`CODE-i${WHERE_MAX_ITEMS - 1}`);
    expect(fetchItemFlowForItem).toHaveBeenCalledTimes(WHERE_MAX_ITEMS);
    expect(screen.getByText(`Showing the first ${WHERE_MAX_ITEMS} of ${WHERE_MAX_ITEMS + 3} items on this DC.`)).toBeInTheDocument();
  });

  it("one item failing to load is shown as a failure; the others still show", async () => {
    fetchItemFlowForItem.mockImplementation(async (id: string) => {
      if (id === "bad") throw new Error("permission denied for table items");
      return one(id, `CODE-${id}`);
    });
    draw(["bad", "good"]);
    await screen.findByText("CODE-good");
    expect((await screen.findByRole("alert")).textContent).toContain("permission denied for table items");
  });

  it("Show route opens the full route; it is the only button and it changes nothing", async () => {
    draw(["a"]);
    await screen.findByText("CODE-a");
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["Show route"]);
    expect(buttons[0]).toHaveAttribute("type", "button");
    fireEvent.click(buttons[0]);
    await screen.findByText("2. Zinc plating");
  });

  it("positionsOf keeps every position and only reorders them", () => {
    const all = positionsOf(flowA);
    expect(all.map((p) => p.source)).toEqual(["store", "grn", "dc"]);
    expect(all.length).toBe(flowA.steps.flatMap((s) => s.positions).length + flowA.other.length);
  });
});
