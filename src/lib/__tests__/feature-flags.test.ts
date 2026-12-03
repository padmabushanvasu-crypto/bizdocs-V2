import { describe, it, expect, beforeEach } from "vitest";
import { applyFlagFromUrl, applyFlagsFromUrl, isFlagOn } from "@/lib/feature-flags";

describe("feature flags", () => {
  beforeEach(() => localStorage.clear());

  it("every switch is off unless this browser turned it on", () => {
    expect(isFlagOn("itemflow")).toBe(false);
    expect(isFlagOn("newux")).toBe(false);
  });

  it("turns on and off from the URL and remembers the choice", () => {
    expect(applyFlagFromUrl("itemflow", "?itemflow=on")).toBe(true);
    expect(isFlagOn("itemflow")).toBe(true);
    expect(applyFlagFromUrl("itemflow", "")).toBe(true);
    expect(applyFlagFromUrl("itemflow", "?itemflow=off")).toBe(false);
    expect(isFlagOn("itemflow")).toBe(false);
  });

  it("ignores any other value", () => {
    expect(applyFlagFromUrl("itemflow", "?itemflow=yes")).toBe(false);
    expect(applyFlagFromUrl("itemflow", "?other=on")).toBe(false);
  });

  it("the new-layout switch also turns on item flow, and turning it off turns both off", () => {
    applyFlagsFromUrl("?newux=on");
    expect(isFlagOn("newux")).toBe(true);
    expect(isFlagOn("itemflow")).toBe(true);
    applyFlagsFromUrl("?newux=off");
    expect(isFlagOn("newux")).toBe(false);
    expect(isFlagOn("itemflow")).toBe(false);
  });

  it("item flow alone does not turn on the new layout", () => {
    applyFlagsFromUrl("?itemflow=on");
    expect(isFlagOn("itemflow")).toBe(true);
    expect(isFlagOn("newux")).toBe(false);
  });

  it("applies several switches from one address", () => {
    applyFlagsFromUrl("?id=5&newux=on&itemflow=on");
    applyFlagsFromUrl("?newux=off");
    expect(isFlagOn("newux")).toBe(false);
    expect(isFlagOn("itemflow")).toBe(true);
  });
});
