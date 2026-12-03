import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { breadcrumbFor, LABELLED_SECTIONS } from "@/lib/route-labels";

describe("breadcrumbFor", () => {
  it("home has no trail to show", () => {
    expect(breadcrumbFor("/")).toEqual([{ label: "Home" }]);
  });
  it("a section page", () => {
    expect(breadcrumbFor("/grn")).toEqual([{ label: "Home", to: "/" }, { label: "GRN" }]);
  });
  it("a record page reads Details and links back to its list", () => {
    expect(breadcrumbFor("/purchase-orders/7b1c")).toEqual([
      { label: "Home", to: "/" },
      { label: "Purchase Orders", to: "/purchase-orders" },
      { label: "Details" },
    ]);
  });
  it("edit links back to the record", () => {
    expect(breadcrumbFor("/delivery-challans/abc/edit")).toEqual([
      { label: "Home", to: "/" },
      { label: "DC / Job Work Order", to: "/delivery-challans" },
      { label: "Details", to: "/delivery-challans/abc" },
      { label: "Edit" },
    ]);
  });
  it("known sub-pages use their own names", () => {
    expect(breadcrumbFor("/physical-count/approvals").map((c) => c.label)).toEqual(["Home", "Physical Count", "Count Approvals"]);
    expect(breadcrumbFor("/grn/new").map((c) => c.label)).toEqual(["Home", "GRN", "New"]);
    expect(breadcrumbFor("/settings/danger-zone").map((c) => c.label)).toEqual(["Home", "Settings", "Danger Zone"]);
  });
  it("never throws on an address it does not know", () => {
    expect(breadcrumbFor("/some-new-page").map((c) => c.label)).toEqual(["Home", "Some new page"]);
  });

  it("every section in the route table has a name", () => {
    const app = readFileSync(resolve(process.cwd(), "src/App.tsx"), "utf-8");
    const sections = new Set(
      [...app.matchAll(/<Route path="\/([a-z0-9-]+)/g)].map((m) => m[1]).filter((s) => !["login", "reset-password", "setup"].includes(s))
    );
    expect(sections.size).toBeGreaterThan(40);
    const missing = [...sections].filter((s) => !LABELLED_SECTIONS.includes(s));
    expect(missing).toEqual([]);
  });
});
