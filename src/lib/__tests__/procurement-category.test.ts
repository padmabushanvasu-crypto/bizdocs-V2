import { describe, it, expect } from "vitest";
import { categoryRoute, categoryShort, matchesCategory, normalizeCategory } from "@/lib/procurement-category";

describe("procurement category", () => {
  it("keeps known codes only, once each, in route order", () => {
    expect(normalizeCategory(["FINI", "RMP", "INN", "RMP", "XYZ", 3])).toEqual(["RMP", "INN", "FINI"]);
    expect(normalizeCategory(null)).toEqual([]);
    expect(normalizeCategory("DP")).toEqual([]);
  });

  it("reads the route as steps", () => {
    expect(categoryRoute(["RMP", "INN", "FINI"])).toBe("Buy raw material → Make in-house → Send for finishing");
    expect(categoryRoute([])).toBe("");
    expect(categoryShort(["DP", "FINI"])).toBe("DP + FINI");
  });

  it("filters by one code, by not set, or not at all", () => {
    expect(matchesCategory(["RMP", "INN"], "all")).toBe(true);
    expect(matchesCategory(["RMP", "INN"], "INN")).toBe(true);
    expect(matchesCategory(["RMP", "INN"], "DP")).toBe(false);
    expect(matchesCategory([], "none")).toBe(true);
    expect(matchesCategory(["DP"], "none")).toBe(false);
  });
});
