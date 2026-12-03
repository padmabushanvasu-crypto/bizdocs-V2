import { describe, it, expect } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DocumentFlowView, USUAL_PATH } from "@/components/DocumentFlowView";
import type { DocLinks, DocStockEntry } from "@/lib/document-flow-api";

const ok = <T,>(data: T) => ({ data, loading: false, error: null });
const NONE: DocLinks = { before: [], after: [], open: [] };

const LINKS: DocLinks = {
  before: [{ key: "po:1", kind: "po", title: "PO-1", subtitle: "Supplier: Supplier S", href: "/purchase-orders/P1", details: [] }],
  after: [
    { key: "store", kind: "store", title: "Posted to Store", subtitle: "", details: ["ITEM-1 · Test gear: 40 NOS"] },
    { key: "dc:1", kind: "dc", title: "DC-1", subtitle: "22-Nov-2026 · Vendor A", status: { kind: "dc", value: "partially_returned" }, href: "/delivery-challans/D1", details: ["ITEM-1 · Test gear: 60 NOS drawn from this GRN line"] },
  ],
  open: [{ key: "held", kind: "pending", title: "Still on this GRN", subtitle: "", details: ["ITEM-2 · Test rod: 10 KGS"], action: "Post to Store", note: "Stock will be added to free stock." }],
};
const ENTRIES: DocStockEntry[] = [
  { id: "S1", date: "21-Nov-2026", entry: "GRN Receipt", flow: "in", moved: "Incoming → Free", item: "ITEM-1 · Test gear", qty: "+40 NOS", reversal: false },
  { id: "S2", date: "22-Nov-2026", entry: "Manual Adjustment", flow: "neutral", moved: "Free →", item: "ITEM-1 · Test gear", qty: "−1 NOS", reversal: true },
];

const draw = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe("DocumentFlowView", () => {
  it("GRN: linked documents before and after, what is still open in the database's words, and the entries as posted", () => {
    draw(<DocumentFlowView type="grn" status="awaiting_store" links={ok(LINKS)} entries={ok(ENTRIES)} traceHref="/trace?type=grn&id=G1" />);
    expect(screen.getByRole("link", { name: "PO-1" })).toHaveAttribute("href", "/purchase-orders/P1");
    expect(screen.getByRole("link", { name: "DC-1" })).toHaveAttribute("href", "/delivery-challans/D1");
    expect(screen.getByText("Partially returned")).toBeInTheDocument();
    expect(screen.getByText("ITEM-1 · Test gear: 60 NOS drawn from this GRN line")).toBeInTheDocument();
    expect(screen.getByText("· Post to Store")).toBeInTheDocument();
    expect(screen.getByText("Stock will be added to free stock.")).toBeInTheDocument();
    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(rows).toHaveLength(3);
    const cells = within(rows[1]).getAllByRole("cell").map((c) => {
      const copy = c.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('[data-narrow="true"]').forEach((n) => n.remove());
      return copy.textContent;
    });
    expect(cells).toEqual(["21-Nov-2026", "GRN Receipt", "ITEM-1 · Test gear", "Incoming → Free", "+40 NOS"]);
    expect(rows[2].textContent).toContain("(reversal)");
    expect(screen.getByText(/2 entries, as posted, oldest first\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the full trail" })).toHaveAttribute("href", "/trace?type=grn&id=G1");
    // The GRN page has its own stage strip; this panel does not add a second one.
    expect(screen.queryByRole("list", { name: /Where this/ })).toBeNull();
  });

  it("has no button: it only reads and links", () => {
    draw(<DocumentFlowView type="grn" status="awaiting_store" links={ok(LINKS)} entries={ok(ENTRIES)} />);
    expect(screen.queryAllByRole("button")).toEqual([]);
    expect(screen.queryByRole("link", { name: "Open the full trail" })).toBeNull();
  });

  it("DC: marks only the recorded status on the usual path", () => {
    draw(<DocumentFlowView type="dc" status="partially_returned" links={ok(NONE)} entries={ok([])} />);
    const steps = within(screen.getByRole("list", { name: "Where this DC is" })).getAllByRole("listitem");
    expect(steps.map((s) => s.textContent)).toEqual(["Draft", "Issued", "Partially returned", "Fully returned"]);
    expect(steps.filter((s) => s.getAttribute("aria-current") === "step").map((s) => s.textContent)).toEqual(["Partially returned"]);
    expect(screen.getByText("No stock entry has been posted against this DC.")).toBeInTheDocument();
    expect(screen.getByText("Nothing recorded after this DC yet.")).toBeInTheDocument();
  });

  it("a status off the usual path is shown as it is, with no strip", () => {
    draw(<DocumentFlowView type="dc" status="closed_unprocessed" links={ok(NONE)} entries={ok([])} />);
    expect(screen.queryByRole("list", { name: "Where this DC is" })).toBeNull();
    expect(screen.getByText("Closed unprocessed")).toBeInTheDocument();
    expect(screen.getByText("This status is not a step on the usual path.")).toBeInTheDocument();
  });

  it("DC with material still out says how it comes back", () => {
    const links: DocLinks = { ...NONE, open: [{ key: "o", kind: "pending", title: "Still out at Vendor A", subtitle: "", details: ["ITEM-1: 10 NOS · due back 10-Dec-2026"] }] };
    draw(<DocumentFlowView type="dc" status="issued" links={ok(links)} entries={ok([])} />);
    expect(screen.getByText("Still out at Vendor A")).toBeInTheDocument();
    expect(screen.getByText("When the material comes back, receive it on a GRN against this DC.")).toBeInTheDocument();
  });

  it("PO: says it moves no stock, and points at Record Receipt only when the page offers it", () => {
    const { unmount } = draw(<DocumentFlowView type="po" status="issued" links={ok(NONE)} entries={ok([])} />);
    expect(screen.getByText("A purchase order does not move stock. Stock moves when its GRN is posted.")).toBeInTheDocument();
    expect(screen.getByText(/use Record Receipt on this page/)).toBeInTheDocument();
    expect(screen.getByText("No GRN has been made against this PO yet.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    unmount();
    draw(<DocumentFlowView type="po" status="fully_received" links={ok(NONE)} entries={ok([])} />);
    expect(screen.queryByText(/use Record Receipt on this page/)).toBeNull();
  });

  it("every status the PO page can record receipts for is on the usual path", () => {
    for (const s of ["approved", "issued", "partially_received"]) expect(USUAL_PATH.po).toContain(s);
  });

  it("a failed read is shown as a failure in its own block; the other block still shows", () => {
    draw(
      <DocumentFlowView
        type="grn" status="closed"
        links={{ data: undefined, loading: false, error: "permission denied" }}
        entries={ok(ENTRIES)}
      />
    );
    expect(screen.getByRole("alert").textContent).toBe("Could not load the linked documents. permission denied");
    expect(screen.getByRole("table")).toBeInTheDocument();
  });

  it("shows loading, not an empty list, while reading", () => {
    draw(<DocumentFlowView type="grn" status="closed" links={{ data: undefined, loading: true, error: null }} entries={{ data: undefined, loading: true, error: null }} />);
    expect(screen.getByLabelText("Loading linked documents")).toBeInTheDocument();
    expect(screen.getByLabelText("Loading stock entries")).toBeInTheDocument();
    expect(screen.queryByText(/No stock entry/)).toBeNull();
  });
});
