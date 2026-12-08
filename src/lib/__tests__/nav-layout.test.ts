import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  NAV_LAYOUT, NAV_STATE_KEY, activeNavGroup, activeNavUrl, canSeeItem, loadNavOpenState, navLayoutForRole, saveNavOpenState,
} from "@/lib/nav-layout";

// The old menu, read from AppSidebar.tsx itself: every { title, url, …, allowedRoles } entry.
function oldMenu(): Map<string, { title: string; roles: string | null }> {
  const src = readFileSync(resolve(process.cwd(), "src/components/AppSidebar.tsx"), "utf-8");
  const start = src.indexOf("const dashboardNav");
  const end = src.indexOf("// Group items map for rail flyout");
  const body = src.slice(start, end);
  const out = new Map<string, { title: string; roles: string | null }>();
  for (const m of body.matchAll(/\{\s*title:\s*"([^"]+)",\s*url:\s*"([^"]+)"([\s\S]*?)\n?\s*\}/g)) {
    const roles = m[3].match(/allowedRoles:\s*\[([^\]]*)\]/);
    out.set(m[2], { title: m[1], roles: roles ? roles[1].replace(/['"\s]/g, "").split(",").filter(Boolean).sort().join(",") : null });
  }
  return out;
}

const ROLES = ["admin", "finance", "purchase_team", "inward_team", "qc_team", "storekeeper", "assembly_team"] as const;

describe("new menu layout", () => {
  beforeEach(() => localStorage.clear());

  it("has every page of the old menu exactly once, and nothing else", () => {
    const old = oldMenu();
    expect(old.size).toBe(39);
    const urls = NAV_LAYOUT.flatMap((g) => g.items.map((i) => i.url));
    expect(urls.length).toBe(39);
    expect(new Set(urls).size).toBe(39);
    expect([...urls].sort()).toEqual([...old.keys()].sort());
  });

  it("keeps each page's own name (Home is now the work queue) and exactly the same roles", () => {
    const old = oldMenu();
    for (const g of NAV_LAYOUT) {
      for (const i of g.items) {
        const was = old.get(i.url)!;
        expect(i.title, i.url).toBe(i.url === "/" ? "Work queue" : was.title);
        const now = i.allowedRoles ? [...i.allowedRoles].sort().join(",") : null;
        expect(now, `roles for ${i.url}`).toBe(was.roles);
      }
    }
  });

  it("follows the flow, with the seldom-used pages folded in More modules", () => {
    expect(NAV_LAYOUT.map((g) => g.label)).toEqual([
      "Home", "Purchase", "GRN and QC", "Stores", "Production", "Job work", "Dispatch", "Check", "Masters and setup", "More modules",
    ]);
    const more = NAV_LAYOUT.find((g) => g.id === "more")!;
    expect(more.openByDefault).toBe(false);
    expect(more.items.map((i) => i.title)).toEqual([
      "Job Cards", "Follow-Up Tracker", "Consumables Issue", "FAT Certificates", "Processor Invoices",
      "Processor Invoice Reports", "Store Locator", "Jig Master", "Opening Stock",
    ]);
    expect(NAV_LAYOUT.filter((g) => g.id !== "more").every((g) => g.openByDefault)).toBe(true);
  });

  it("a role sees exactly the pages it saw before, and no empty group", () => {
    const old = oldMenu();
    for (const role of ROLES) {
      const before = [...old.entries()].filter(([, v]) => v.roles === null || v.roles.split(",").includes(role)).map(([u]) => u).sort();
      const groups = navLayoutForRole(role);
      expect(groups.every((g) => g.items.length > 0), role).toBe(true);
      expect(groups.flatMap((g) => g.items.map((i) => i.url)).sort(), role).toEqual(before);
    }
    expect(navLayoutForRole("storekeeper").map((g) => g.id)).toEqual(["home", "grn", "stores", "setup", "more"]);
  });

  it("a login with no role sees only the pages open to everyone", () => {
    expect(navLayoutForRole(null).flatMap((g) => g.items.map((i) => i.url))).toEqual(["/", "/items"]);
    expect(canSeeItem({ title: "x", url: "/x", allowedRoles: ["admin"] }, null)).toBe(false);
  });

  it("marks the right page for an address", () => {
    expect(activeNavUrl("/")).toBe("/");
    expect(activeNavUrl("/storekeeper-queue")).toBe("/storekeeper-queue");
    expect(activeNavUrl("/storekeeper")).toBe("/storekeeper");
    expect(activeNavUrl("/physical-count/approvals")).toBe("/physical-count/approvals");
    expect(activeNavUrl("/physical-count")).toBe("/physical-count");
    expect(activeNavUrl("/grn/abc")).toBe("/grn");
    expect(activeNavUrl("/grn-something")).toBeNull();
    expect(activeNavUrl("/dashboard")).toBeNull();
    expect(activeNavGroup("/jig-master")).toBe("more");
    expect(activeNavGroup("/delivery-challans/9/edit")).toBe("jobwork");
  });

  it("remembers which groups are open, and survives bad stored data", () => {
    expect(loadNavOpenState().more).toBe(false);
    saveNavOpenState({ ...loadNavOpenState(), more: true, stores: false });
    expect(loadNavOpenState()).toMatchObject({ more: true, stores: false, grn: true });
    localStorage.setItem(NAV_STATE_KEY, "{not json");
    expect(loadNavOpenState().more).toBe(false);
  });
});
