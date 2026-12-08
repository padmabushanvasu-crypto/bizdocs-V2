import { describe, it, expect } from "vitest";
import {
  buildItemFlow,
  formatDueDate,
  formatFlowQty,
  normalizeName,
  placeDcLine,
  stepMarkLabel,
  type ItemFlowInput,
  type OpenDcLine,
  type RouteStage,
} from "@/lib/item-flow";

const ROUTE: RouteStage[] = [
  { stage_number: 1, process_name: "ALL MS MATERIAL", stage_type: "external" },
  { stage_number: 2, process_name: "Raw Material Size Checking", stage_type: "internal" },
  { stage_number: 3, process_name: "Raw Material  Cutting", stage_type: "internal" },
  { stage_number: 5, process_name: "Turning - CNC", stage_type: "external" },
  { stage_number: 7, process_name: "DRILLING", stage_type: "external" },
  { stage_number: 8, process_name: "Tapping", stage_type: "external" },
];

const dc = (over: Partial<OpenDcLine> = {}): OpenDcLine => ({
  dcId: "dc-1",
  dcNumber: "DC-26-27/0602",
  partyName: "Vendor A",
  dueDate: "2026-12-10",
  stageNumber: 5,
  stageName: "Turning - CNC",
  natureOfProcess: "TURNING - CNC",
  pendingQty: 40,
  unit: "NOS",
  ...over,
});

const input = (over: Partial<ItemFlowInput> = {}): ItemFlowInput => ({
  itemType: "component",
  unit: "NOS",
  stockFree: 12,
  onOrderQty: 0,
  poNumbers: "",
  route: ROUTE,
  dcLines: [],
  grnHeld: null,
  ...over,
});

const stepByLabel = (flow: ReturnType<typeof buildItemFlow>, label: string) =>
  flow.steps.find((s) => s.label === label)!;

describe("formatting helpers", () => {
  it("normalizes case and spacing only", () => {
    expect(normalizeName("  Raw Material  Cutting ")).toBe("RAW MATERIAL CUTTING");
    expect(normalizeName(null)).toBe("");
  });
  it("formats quantities for display without forcing decimals", () => {
    expect(formatFlowQty(40)).toBe("40");
    expect(formatFlowQty(182.5)).toBe("182.5");
    expect(formatFlowQty(1234.5678)).toBe("1,234.568");
    expect(formatFlowQty(-12)).toBe("-12");
  });
  it("formats a due date as a calendar date", () => {
    expect(formatDueDate("2026-12-10")).toBe("10 Dec");
    expect(formatDueDate("2026-01-05T00:00:00Z")).toBe("5 Jan");
    expect(formatDueDate(null)).toBeNull();
    expect(formatDueDate("soon")).toBeNull();
  });
});

describe("buildItemFlow — routed item", () => {
  it("lists the route as recorded, in stage order, then Store", () => {
    const flow = buildItemFlow(input({ route: [...ROUTE].reverse() }));
    expect(flow.hasOwnRoute).toBe(true);
    expect(flow.steps.map((s) => s.label)).toEqual([
      "ALL MS MATERIAL",
      "Raw Material Size Checking",
      "Raw Material Cutting",
      "Turning - CNC",
      "DRILLING",
      "Tapping",
      "Store",
    ]);
    expect(flow.steps.map((s) => s.stageNumber)).toEqual([1, 2, 3, 5, 7, 8, null]);
    expect(stepByLabel(flow, "Turning - CNC").stageType).toBe("external");
  });

  it("notes stage numbers missing from the route master, without renumbering", () => {
    const flow = buildItemFlow(input());
    expect(flow.routeNote).toContain("4, 6");
  });

  it("puts free stock on Store, exactly as recorded", () => {
    const flow = buildItemFlow(input());
    const store = stepByLabel(flow, "Store");
    expect(store.positions).toEqual([
      { source: "store", mark: "here", qty: 12, unit: "NOS", text: "12 NOS in Store" },
    ]);
  });

  it("shows a negative Store balance instead of hiding it", () => {
    const flow = buildItemFlow(input({ stockFree: -82 }));
    expect(stepByLabel(flow, "Store").positions[0].qty).toBe(-82);
    expect(stepByLabel(flow, "Store").positions[0].text).toBe("-82 NOS in Store");
  });

  it("places an open DC line on its stage and names the next step", () => {
    const flow = buildItemFlow(input({ dcLines: [dc()] }));
    const turning = stepByLabel(flow, "Turning - CNC");
    expect(turning.positions).toHaveLength(1);
    expect(turning.positions[0].text).toBe(
      "40 NOS out on DC-26-27/0602 for Turning - CNC at Vendor A, due back 10 Dec"
    );
    expect(turning.positions[0].dcId).toBe("dc-1");
    expect(flow.summary).toBe(
      "40 NOS out on DC-26-27/0602 for Turning - CNC at Vendor A, due back 10 Dec. Next after return: DRILLING."
    );
    expect(flow.other).toHaveLength(0);
  });

  it("ignores lines with nothing pending", () => {
    const flow = buildItemFlow(input({ dcLines: [dc({ pendingQty: 0 }), dc({ pendingQty: -3 })] }));
    expect(flow.steps.every((s) => s.positions.every((p) => p.source !== "dc"))).toBe(true);
    expect(flow.other).toHaveLength(0);
  });

  it("does not trust a stage number whose process name disagrees; falls back to an exact name", () => {
    const flow = buildItemFlow(
      input({ dcLines: [dc({ stageNumber: 5, stageName: "DRILLING", natureOfProcess: "DRILLING" })] })
    );
    expect(stepByLabel(flow, "Turning - CNC").positions).toHaveLength(0);
    expect(stepByLabel(flow, "DRILLING").positions).toHaveLength(1);
  });

  it("leaves a line unplaced when neither stage number nor name identifies one step", () => {
    const flow = buildItemFlow(
      input({ dcLines: [dc({ stageNumber: null, stageName: null, natureOfProcess: "GRINDING" })] })
    );
    expect(flow.steps.every((s) => s.positions.every((p) => p.source !== "dc"))).toBe(true);
    expect(flow.other).toHaveLength(1);
    expect(flow.other[0].text).toBe(
      "40 NOS out on DC-26-27/0602 for GRINDING at Vendor A, due back 10 Dec (step not recorded on the DC)"
    );
  });

  it("places by stage number alone when the line carries no process name", () => {
    const steps = buildItemFlow(input()).steps;
    expect(placeDcLine(steps, dc({ stageName: null, natureOfProcess: null }))).toBe(3);
  });

  it("does not place by name when two steps share the name", () => {
    const route: RouteStage[] = [
      { stage_number: 1, process_name: "QC CHECKING", stage_type: "internal" },
      { stage_number: 2, process_name: "Plating", stage_type: "external" },
      { stage_number: 3, process_name: "QC CHECKING", stage_type: "internal" },
    ];
    const steps = buildItemFlow(input({ route })).steps;
    expect(placeDcLine(steps, dc({ stageNumber: null, stageName: "QC Checking", natureOfProcess: null }))).toBe(-1);
  });

  it("uses the DC line's own unit for a DC quantity", () => {
    const flow = buildItemFlow(input({ dcLines: [dc({ unit: "KGS" })] }));
    expect(stepByLabel(flow, "Turning - CNC").positions[0].unit).toBe("KGS");
  });
});

describe("buildItemFlow — material on a GRN", () => {
  it("puts a finished lot at Store as waiting, separate from free stock", () => {
    const flow = buildItemFlow(
      input({
        grnHeld: { held_finished_qty: 25, held_unfinished_qty: 0, unfinished_next_processes: null, grn_numbers: "GRN-26-27/2914" },
      })
    );
    const store = stepByLabel(flow, "Store");
    expect(store.positions.map((p) => [p.source, p.mark, p.qty])).toEqual([
      ["grn", "waiting", 25],
      ["store", "here", 12],
    ]);
    expect(stepMarkLabel(store, "here")).toBe("12");
    expect(stepMarkLabel(store, "waiting")).toBe("25");
    expect(flow.summary).toBe("25 NOS on GRN (GRN-26-27/2914), finished, not yet posted to Store.");
  });

  it("puts an unfinished lot at its next process when that names exactly one step", () => {
    const flow = buildItemFlow(
      input({
        grnHeld: { held_finished_qty: 0, held_unfinished_qty: 120, unfinished_next_processes: "drilling", grn_numbers: "GRN-1" },
      })
    );
    const drilling = stepByLabel(flow, "DRILLING");
    expect(drilling.positions).toEqual([
      {
        source: "grn", mark: "waiting", qty: 120, unit: "NOS",
        text: "120 NOS on GRN (GRN-1), waiting to be sent for DRILLING",
      },
    ]);
  });

  it("does not guess when the next process is a list or matches no step", () => {
    const flow = buildItemFlow(
      input({
        grnHeld: { held_finished_qty: 0, held_unfinished_qty: 60, unfinished_next_processes: "DRILLING, Tapping", grn_numbers: null },
      })
    );
    expect(flow.steps.every((s) => s.positions.every((p) => p.source !== "grn"))).toBe(true);
    expect(flow.other[0].text).toBe("60 NOS on GRN, not finished. Still needs: DRILLING, Tapping.");
  });
});

describe("buildItemFlow — items without their own route", () => {
  it("shows the standard purchase line for a bought-out item and puts on-order qty on Purchase order", () => {
    const flow = buildItemFlow(
      input({ itemType: "bought_out", route: [], stockFree: 20, onOrderQty: 80, poNumbers: "PO-26-27/0418" })
    );
    expect(flow.hasOwnRoute).toBe(false);
    expect(flow.steps.map((s) => s.label)).toEqual(["Purchase order", "GRN and QC", "Store"]);
    expect(stepByLabel(flow, "Purchase order").positions[0].text).toBe("80 NOS on order. Open POs: PO-26-27/0418");
    expect(flow.summary).toBe("80 NOS on order. Open POs: PO-26-27/0418.");
    expect(flow.routeNote).toContain("No processing route is recorded");
  });

  it("says so plainly when nothing is on order or in process", () => {
    const flow = buildItemFlow(input({ itemType: "raw_material", route: [], stockFree: 0 }));
    expect(flow.summary).toBe("Nothing on order or in process.");
    expect(stepByLabel(flow, "Store").positions).toHaveLength(0);
  });

  it("marks a component with no route as 'Route not recorded' and never places a DC on it", () => {
    const flow = buildItemFlow(input({ route: [], dcLines: [dc()] }));
    expect(flow.steps.map((s) => [s.label, s.kind])).toEqual([
      ["Route not recorded", "missing"],
      ["Store", "store"],
    ]);
    expect(flow.other).toHaveLength(1);
    expect(flow.other[0].text).toBe("40 NOS out on DC-26-27/0602 for TURNING - CNC at Vendor A, due back 10 Dec");
  });

  it("shows the work-order line for a sub-assembly", () => {
    const flow = buildItemFlow(input({ itemType: "sub_assembly", route: [] }));
    expect(flow.steps.map((s) => s.label)).toEqual(["Sub-Assembly work order", "Store"]);
  });

  it("lists on-order qty under Also for a routed item", () => {
    const flow = buildItemFlow(input({ onOrderQty: 100 }));
    expect(flow.other.map((p) => p.source)).toEqual(["on_order"]);
  });
});

describe("summary and markers", () => {
  it("counts the other lots instead of describing them all", () => {
    const flow = buildItemFlow(
      input({
        dcLines: [dc(), dc({ dcId: "dc-2", dcNumber: "DC-26-27/0611", stageNumber: 8, stageName: "Tapping", natureOfProcess: "Tapping", pendingQty: 15 })],
        onOrderQty: 10,
      })
    );
    expect(flow.summary.endsWith("+2 more.")).toBe(true);
  });

  it("adds like-unit quantities at one step for the marker, and never mixes units", () => {
    const same = buildItemFlow(input({ dcLines: [dc(), dc({ dcId: "dc-2", pendingQty: 15 })] }));
    expect(stepMarkLabel(stepByLabel(same, "Turning - CNC"), "here")).toBe("55");
    const mixed = buildItemFlow(input({ dcLines: [dc(), dc({ dcId: "dc-2", pendingQty: 15, unit: "KGS" })] }));
    expect(stepMarkLabel(stepByLabel(mixed, "Turning - CNC"), "here")).toBe("2 lots");
    expect(stepMarkLabel(stepByLabel(same, "DRILLING"), "here")).toBeNull();
  });

  it("never adds Store stock to any other quantity", () => {
    const flow = buildItemFlow(
      input({
        stockFree: 12,
        dcLines: [dc()],
        grnHeld: { held_finished_qty: 25, held_unfinished_qty: 0, unfinished_next_processes: null, grn_numbers: null },
      })
    );
    const store = stepByLabel(flow, "Store");
    expect(store.positions.filter((p) => p.source === "store").map((p) => p.qty)).toEqual([12]);
    expect(stepMarkLabel(store, "here")).toBe("12");
  });
});

describe("buildItemFlow — awaiting next process (Stage B3)", () => {
  it("shows parts awaiting their next outside process as their own line, never in Store", () => {
    const flow = buildItemFlow(input({ stockFree: 12, awaiting: 400 }));
    expect(stepByLabel(flow, "Store").positions.map((p) => p.text)).toEqual(["12 NOS in Store"]);
    expect(flow.other.map((p) => [p.source, p.mark, p.text])).toEqual([
      ["awaiting", "waiting", "400 NOS awaiting the next outside process (not in Store)"],
    ]);
    // It is not placed on any route step: the item total does not say which.
    expect(flow.steps.filter((s) => s.kind === "route").every((s) => s.positions.length === 0)).toBe(true);
    expect(flow.summary).toBe("400 NOS awaiting the next outside process (not in Store).");
  });

  it("is left out when there is none, and when the figure is not given", () => {
    expect(buildItemFlow(input({ awaiting: 0 })).other).toEqual([]);
    expect(buildItemFlow(input()).other).toEqual([]);
  });

  it("is never added to Store, even when Store is negative", () => {
    const flow = buildItemFlow(input({ stockFree: -715, awaiting: 400 }));
    expect(stepByLabel(flow, "Store").positions.map((p) => p.qty)).toEqual([-715]);
    expect(flow.other.map((p) => p.qty)).toEqual([400]);
  });
});
