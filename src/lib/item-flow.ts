// Item flow — pure display model. No Supabase import, no writes.
//
// Given an item's processing route and where its material sits right now, this
// lays the material out along the route so a reorder alert can show "where is
// it, and what comes next". It places and labels; it does no stock math.
// Every quantity is passed in from a named source and shown as given
// (STOCK_REGISTER_STANDARDS.md §1.3):
//   Store            → stock_free, from the alert row (stock_alerts view)
//   On GRN           → v_item_grn_held (governance Stage B2.8, "one read")
//   Out on DC        → v_dc_line_return_position.pending_qty
//   On order         → stock_alerts.on_order_qty
//   Awaiting next    → items.stock_awaiting_process (governance Stage B3):
//   process            made, back in the factory, still needs an outside
//                      process. Not Store; never added to Store.
// Store and the others are never added together (closing stock = stock_free).

export interface RouteStage {
  stage_number: number;
  process_name: string;
  stage_type: "internal" | "external" | string | null;
}

export interface OpenDcLine {
  dcId: string;
  dcNumber: string;
  partyName: string | null;
  dueDate: string | null; // YYYY-MM-DD
  stageNumber: number | null;
  stageName: string | null;
  natureOfProcess: string | null;
  pendingQty: number;
  unit: string | null;
}

export interface GrnHeld {
  held_finished_qty: number;
  held_unfinished_qty: number;
  unfinished_next_processes: string | null;
  grn_numbers: string | null;
}

export interface ItemFlowInput {
  itemType: string;
  unit: string | null;
  stockFree: number;
  onOrderQty: number;
  poNumbers: string;
  route: RouteStage[];
  dcLines: OpenDcLine[];
  grnHeld: GrnHeld | null;
  /** items.stock_awaiting_process, as recorded. Optional; 0 when absent. */
  awaiting?: number;
}

/** here = material is at this step now. waiting = in the factory, waiting to go to this step. */
export type PositionMark = "here" | "waiting";
export type PositionSource = "store" | "awaiting" | "dc" | "grn" | "on_order";

export interface FlowPosition {
  source: PositionSource;
  mark: PositionMark;
  qty: number;
  unit: string;
  text: string;
  dcId?: string;
}

export type FlowStepKind = "route" | "standard" | "missing" | "store";

export interface FlowStep {
  key: string;
  label: string;
  kind: FlowStepKind;
  stageNumber: number | null;
  stageType: "internal" | "external" | null;
  positions: FlowPosition[];
}

export interface ItemFlow {
  hasOwnRoute: boolean;
  /** The item's own unit, as recorded on the item. Empty when none is recorded. */
  unit: string;
  steps: FlowStep[];
  /** Material that exists but cannot be tied to one step. Never guessed onto the route. */
  other: FlowPosition[];
  summary: string;
  /** Plain note about the route master itself (no route, skipped step numbers). */
  routeNote: string | null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Compare process names ignoring case and spacing only. Nothing fuzzier. */
export function normalizeName(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim().toUpperCase();
}

/** Display only. Up to 3 decimals, trailing zeros trimmed, Indian grouping. */
export function formatFlowQty(qty: number): string {
  return new Intl.NumberFormat("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 3 }).format(qty);
}

/** "2026-12-10" → "10 Dec". Read as a calendar date, no timezone shift. */
export function formatDueDate(date: string | null): string | null {
  if (!date) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!m) return null;
  const month = MONTHS[Number(m[2]) - 1];
  if (!month) return null;
  return `${Number(m[3])} ${month}`;
}

function qtyText(qty: number, unit: string): string {
  return unit ? `${formatFlowQty(qty)} ${unit}` : formatFlowQty(qty);
}

function standardSteps(itemType: string): FlowStep[] {
  const std = (key: string, label: string): FlowStep => ({
    key, label, kind: "standard", stageNumber: null, stageType: null, positions: [],
  });
  if (itemType === "raw_material" || itemType === "bought_out" || itemType === "consumable") {
    return [std("po", "Purchase order"), std("grn", "GRN and QC")];
  }
  if (itemType === "sub_assembly") {
    return [std("awo", "Sub-Assembly work order")];
  }
  return [{ key: "missing", label: "Route not recorded", kind: "missing", stageNumber: null, stageType: null, positions: [] }];
}

function skippedStageNumbers(route: RouteStage[]): number[] {
  if (route.length === 0) return [];
  const present = new Set(route.map((s) => s.stage_number));
  const max = Math.max(...present);
  const skipped: number[] = [];
  for (let n = 1; n <= max; n++) if (!present.has(n)) skipped.push(n);
  return skipped;
}

/**
 * Which route step a DC line belongs to, or -1 if it cannot be told.
 * 1. Stage number — only when exactly one step has that number AND the line's
 *    process name (when it has one) agrees with that step.
 * 2. Otherwise an exact process-name match — only when exactly one step matches.
 * Anything else is left unplaced. Never a best guess.
 */
export function placeDcLine(steps: FlowStep[], line: OpenDcLine): number {
  const names = [normalizeName(line.stageName), normalizeName(line.natureOfProcess)].filter((n) => n !== "");
  const routeIdx = steps.map((s, i) => (s.kind === "route" ? i : -1)).filter((i) => i >= 0);

  if (line.stageNumber != null) {
    const byNumber = routeIdx.filter((i) => steps[i].stageNumber === line.stageNumber);
    if (byNumber.length === 1) {
      const stepName = normalizeName(steps[byNumber[0]].label);
      if (names.length === 0 || names.includes(stepName)) return byNumber[0];
    }
  }
  if (names.length > 0) {
    const byName = routeIdx.filter((i) => names.includes(normalizeName(steps[i].label)));
    if (byName.length === 1) return byName[0];
  }
  return -1;
}

/**
 * The short label for a step's marker on the track: the quantity when every
 * position with that mark shares one unit (display summation of like values),
 * otherwise the number of lots. Different units are never added together.
 */
export function stepMarkLabel(step: FlowStep, mark: PositionMark): string | null {
  const list = step.positions.filter((p) => p.mark === mark);
  if (list.length === 0) return null;
  const sameUnit = list.every((p) => p.unit === list[0].unit);
  if (!sameUnit) return `${list.length} lots`;
  return formatFlowQty(list.reduce((sum, p) => sum + p.qty, 0));
}

export function buildItemFlow(input: ItemFlowInput): ItemFlow {
  const unit = (input.unit ?? "").trim();
  const route = [...input.route].sort((a, b) => a.stage_number - b.stage_number);
  const hasOwnRoute = route.length > 0;

  const steps: FlowStep[] = hasOwnRoute
    ? route.map((s, i) => ({
        key: `r${i}-${s.stage_number}`,
        label: (s.process_name ?? "").replace(/\s+/g, " ").trim() || `Stage ${s.stage_number}`,
        kind: "route" as const,
        stageNumber: s.stage_number,
        stageType: s.stage_type === "internal" || s.stage_type === "external" ? s.stage_type : null,
        positions: [],
      }))
    : standardSteps(input.itemType);
  const storeIndex = steps.length;
  steps.push({ key: "store", label: "Store", kind: "store", stageNumber: null, stageType: null, positions: [] });

  const other: FlowPosition[] = [];

  // Out on DC — one position per open line.
  for (const line of input.dcLines) {
    if (!(line.pendingQty > 0)) continue;
    const lineUnit = (line.unit ?? "").trim() || unit;
    const due = formatDueDate(line.dueDate);
    const where = line.partyName ? ` at ${line.partyName}` : "";
    const dueText = due ? `, due back ${due}` : "";
    const idx = placeDcLine(steps, line);
    if (idx >= 0) {
      steps[idx].positions.push({
        source: "dc", mark: "here", qty: line.pendingQty, unit: lineUnit, dcId: line.dcId,
        text: `${qtyText(line.pendingQty, lineUnit)} out on ${line.dcNumber} for ${steps[idx].label}${where}${dueText}`,
      });
    } else {
      const proc = (line.natureOfProcess ?? line.stageName ?? "").trim();
      const forText = proc ? ` for ${proc}` : "";
      const why = hasOwnRoute ? " (step not recorded on the DC)" : "";
      other.push({
        source: "dc", mark: "here", qty: line.pendingQty, unit: lineUnit, dcId: line.dcId,
        text: `${qtyText(line.pendingQty, lineUnit)} out on ${line.dcNumber}${forText}${where}${dueText}${why}`,
      });
    }
  }

  // On GRN — QC done, not posted to Store. Finished lots wait at Store.
  // Unfinished lots wait to go to their next process, when that names one step.
  const held = input.grnHeld;
  if (held) {
    const grns = held.grn_numbers ? ` (${held.grn_numbers})` : "";
    if (held.held_finished_qty > 0) {
      steps[storeIndex].positions.push({
        source: "grn", mark: "waiting", qty: held.held_finished_qty, unit,
        text: `${qtyText(held.held_finished_qty, unit)} on GRN${grns}, finished, not yet posted to Store`,
      });
    }
    if (held.held_unfinished_qty > 0) {
      const nextName = normalizeName(held.unfinished_next_processes);
      const matches = steps
        .map((s, i) => (s.kind === "route" && nextName !== "" && normalizeName(s.label) === nextName ? i : -1))
        .filter((i) => i >= 0);
      if (matches.length === 1) {
        steps[matches[0]].positions.push({
          source: "grn", mark: "waiting", qty: held.held_unfinished_qty, unit,
          text: `${qtyText(held.held_unfinished_qty, unit)} on GRN${grns}, waiting to be sent for ${steps[matches[0]].label}`,
        });
      } else {
        const needs = held.unfinished_next_processes ? ` Still needs: ${held.unfinished_next_processes}.` : "";
        other.push({
          source: "grn", mark: "waiting", qty: held.held_unfinished_qty, unit,
          text: `${qtyText(held.held_unfinished_qty, unit)} on GRN${grns}, not finished.${needs}`,
        });
      }
    }
  }

  // Awaiting next process — made, waiting to go out for its next outside step.
  // The item total does not say which step, so it is not placed on the route.
  const awaiting = Number(input.awaiting ?? 0);
  if (awaiting !== 0) {
    other.push({
      source: "awaiting", mark: "waiting", qty: awaiting, unit,
      text: `${qtyText(awaiting, unit)} awaiting the next outside process (not in Store)`,
    });
  }

  // Store — shown as recorded, including a negative balance.
  if (input.stockFree !== 0) {
    steps[storeIndex].positions.push({
      source: "store", mark: "here", qty: input.stockFree, unit,
      text: `${qtyText(input.stockFree, unit)} in Store`,
    });
  }

  // On order — sits on the Purchase order step when the item has one.
  if (input.onOrderQty > 0) {
    const pos: FlowPosition = {
      source: "on_order", mark: "here", qty: input.onOrderQty, unit,
      // poNumbers is the board's "PO No." list, which can include a draft PO
      // that on_order_qty does not count — so it is labelled, not attributed.
      text: `${qtyText(input.onOrderQty, unit)} on order${input.poNumbers ? `. Open POs: ${input.poNumbers}` : ""}`,
    };
    const poStep = steps.find((s) => s.key === "po");
    if (poStep) poStep.positions.push(pos);
    else other.push(pos);
  }

  // Summary — facts only: the earliest material on the way, and the step after it.
  let summary = "";
  let counted = 0;
  const total =
    steps.reduce((n, s) => n + s.positions.filter((p) => p.source !== "store").length, 0) + other.length;
  for (let i = 0; i < steps.length && !summary; i++) {
    const p = steps[i].positions.find((x) => x.source !== "store");
    if (!p) continue;
    counted = 1;
    if (p.source === "dc") {
      const next = steps[i + 1];
      summary = `${p.text}.${next ? ` Next after return: ${next.label}.` : ""}`;
    } else {
      summary = `${p.text}.`;
    }
  }
  if (!summary && other.length > 0) {
    counted = 1;
    summary = other[0].text.endsWith(".") ? other[0].text : `${other[0].text}.`;
  }
  if (!summary) summary = "Nothing on order or in process.";
  else if (total > counted) summary += ` +${total - counted} more.`;

  let routeNote: string | null = null;
  if (!hasOwnRoute) {
    routeNote = "No processing route is recorded for this item. Showing the standard line for its type.";
  } else {
    const skipped = skippedStageNumbers(route);
    if (skipped.length > 0) {
      routeNote = `Shown as recorded in the route master. Stage number${skipped.length > 1 ? "s" : ""} not present: ${skipped.join(", ")}.`;
    }
  }

  return { hasOwnRoute, unit, steps, other, summary, routeNote };
}
