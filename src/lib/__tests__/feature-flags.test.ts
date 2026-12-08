import { describe, it, expect, beforeEach } from "vitest";
import { applyFlagFromUrl, applyFlagsFromUrl, isFlagOn, ON_BY_DEFAULT } from "@/lib/feature-flags";

describe("feature flags", () => {
  beforeEach(() => localStorage.clear());

  it("the new layout is on for everyone by default; item flow comes with it", () => {
    expect(ON_BY_DEFAULT).toEqual(["newux"]);
    expect(isFlagOn("newux")).toBe(true);
    expect(isFlagOn("itemflow")).toBe(true);
  });

  it("a browser can turn the new layout off, and back on, from the address", () => {
    applyFlagsFromUrl("?newux=off");
    expect(isFlagOn("newux")).toBe(false);
    expect(isFlagOn("itemflow")).toBe(false);
    expect(localStorage.getItem("bizdocs_flag_newux")).toBe("off");
    applyFlagsFromUrl("?id=5");
    expect(isFlagOn("newux")).toBe(false);
    applyFlagsFromUrl("?newux=on");
    expect(isFlagOn("newux")).toBe(true);
  });

  it("item flow on its own still works with the new layout off", () => {
    applyFlagsFromUrl("?newux=off&itemflow=on");
    expect(isFlagOn("newux")).toBe(false);
    expect(isFlagOn("itemflow")).toBe(true);
    expect(applyFlagFromUrl("itemflow", "?itemflow=off")).toBe(false);
  });

  it("ignores any other value", () => {
    expect(applyFlagFromUrl("newux", "?newux=yes")).toBe(true);
    localStorage.setItem("bizdocs_flag_newux", "garbage");
    expect(isFlagOn("newux")).toBe(true);
  });
});
