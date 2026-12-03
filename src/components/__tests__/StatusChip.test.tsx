import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { DocStatusChip, readableStatus, statusTone, StatusChip, TONE_CLASS, TONE_MEANING } from "@/components/StatusChip";

// The status values below are the ones found in the live database on 3 Dec 2026.
const LIVE = {
  grn: ["draft", "quantitative_pending", "quality_pending", "quality_done", "awaiting_store", "closed"],
  dc: ["issued", "partially_returned", "fully_returned", "closed_unprocessed", "cancelled", "deleted"],
  po: ["draft", "pending_approval", "rejected", "approved", "issued", "partially_received", "received_pending_store", "fully_received", "cancelled", "deleted"],
} as const;

describe("StatusChip", () => {
  it("gives every live status a deliberate tone", () => {
    expect(statusTone("grn", "quality_pending")).toBe("waiting");
    expect(statusTone("grn", "awaiting_store")).toBe("moving");
    expect(statusTone("grn", "closed")).toBe("done");
    expect(statusTone("dc", "issued")).toBe("outside");
    expect(statusTone("dc", "partially_returned")).toBe("partial");
    expect(statusTone("dc", "fully_returned")).toBe("done");
    expect(statusTone("po", "pending_approval")).toBe("waiting");
    expect(statusTone("po", "rejected")).toBe("problem");
    expect(statusTone("po", "fully_received")).toBe("done");
    // No live status may fall through to the neutral default by accident.
    const neutralOnPurpose = new Set(["draft", "cancelled", "deleted"]);
    for (const kind of ["grn", "dc", "po"] as const) {
      for (const s of LIVE[kind]) {
        if (!neutralOnPurpose.has(s)) expect(statusTone(kind, s), `${kind} ${s}`).not.toBe("draft");
      }
    }
  });

  it("shows an unknown status neutrally and still says what it is", () => {
    expect(statusTone("dc", "something_new")).toBe("draft");
    render(<DocStatusChip kind="dc" status="something_new" />);
    expect(screen.getByText("Something new")).toBeInTheDocument();
  });

  it("uses the recorded status as the words, made readable", () => {
    expect(readableStatus("partially_returned")).toBe("Partially returned");
    expect(readableStatus(null)).toBe("");
    render(<DocStatusChip kind="grn" status="awaiting_store" />);
    expect(screen.getByText("Awaiting store").className).toContain(TONE_CLASS.moving);
  });

  it("renders nothing when there is no status", () => {
    const { container } = render(<StatusChip tone="done" label="" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("has a meaning for every tone", () => {
    expect(Object.keys(TONE_MEANING).sort()).toEqual(Object.keys(TONE_CLASS).sort());
  });
});
