import { describe, it, expect, beforeEach } from "vitest";
import { applyFlagFromUrl, isFlagOn } from "@/lib/feature-flags";

describe("feature flags", () => {
  beforeEach(() => localStorage.clear());

  it("is off unless this browser turned it on", () => {
    expect(isFlagOn("itemflow")).toBe(false);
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
});
