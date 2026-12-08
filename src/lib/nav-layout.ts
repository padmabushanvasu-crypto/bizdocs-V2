import type { AppRole } from "@/lib/role-access";

// The menu of the new layout (?newux=on), in the order material moves through
// the factory. One definition for the desktop sidebar and the phone menu.
//
// It only re-orders what the old menu already has: every page, its name and
// the roles that may see it are the old menu's own (AppSidebar.tsx). A test
// (nav-layout.test.ts) fails if a page is added, lost, renamed or given
// different roles here. Pages the team seldom uses sit in "More modules",
// folded until its arrow is clicked; nothing is removed.

export interface NavLayoutItem {
  title: string;
  url: string;
  /** undefined = every role. Same meaning as NavItem.allowedRoles. */
  allowedRoles?: AppRole[];
}

export interface NavLayoutGroup {
  id: string;
  label: string;
  /** Step number in the material flow; empty for groups outside the flow. */
  step: string;
  /** Open the first time someone sees the new layout. */
  openByDefault: boolean;
  items: NavLayoutItem[];
}

export const NAV_LAYOUT: NavLayoutGroup[] = [
  {
    id: "home", label: "Home", step: "", openByDefault: true,
    items: [{ title: "Work queue", url: "/" }],
  },
  {
    id: "purchase", label: "Purchase", step: "1", openByDefault: true,
    items: [
      { title: "Reorder Alerts", url: "/reorder-intelligence", allowedRoles: ["admin", "finance", "purchase_team", "assembly_team"] },
      { title: "Purchase Orders", url: "/purchase-orders", allowedRoles: ["admin", "finance", "purchase_team"] },
    ],
  },
  {
    id: "grn", label: "GRN and QC", step: "2", openByDefault: true,
    items: [
      { title: "GRN", url: "/grn", allowedRoles: ["admin", "finance", "purchase_team", "inward_team", "qc_team"] },
      { title: "Inward Receipt Queue", url: "/storekeeper-queue", allowedRoles: ["admin", "finance", "storekeeper", "purchase_team", "inward_team"] },
      { title: "Awaiting Goods Receipt", url: "/ready-to-move", allowedRoles: ["admin", "finance", "inward_team"] },
      { title: "DC Returns", url: "/dc-grn", allowedRoles: ["admin", "finance", "purchase_team", "inward_team", "qc_team"] },
    ],
  },
  {
    id: "stores", label: "Stores", step: "3", openByDefault: true,
    items: [
      { title: "Stock Register", url: "/stock-register", allowedRoles: ["admin", "finance", "purchase_team", "inward_team", "storekeeper", "assembly_team"] },
      { title: "Inventory Ledger", url: "/inventory-ledger", allowedRoles: ["admin", "finance", "purchase_team", "inward_team", "storekeeper"] },
      { title: "Assembly Issue Queue", url: "/storekeeper", allowedRoles: ["admin", "finance", "storekeeper"] },
      { title: "Physical Count", url: "/physical-count", allowedRoles: ["admin", "finance", "purchase_team", "inward_team", "storekeeper"] },
      { title: "Count Approvals", url: "/physical-count/approvals", allowedRoles: ["admin", "qc_team", "purchase_team", "inward_team", "finance"] },
      { title: "RM Conversions", url: "/rm-conversions", allowedRoles: ["admin", "finance", "purchase_team", "inward_team", "assembly_team"] },
      { title: "Scrap Register", url: "/scrap-register", allowedRoles: ["admin", "finance", "qc_team", "storekeeper"] },
    ],
  },
  {
    id: "production", label: "Production", step: "4", openByDefault: true,
    items: [
      { title: "Sub-Assembly", url: "/sub-assembly-work-orders", allowedRoles: ["admin", "finance", "assembly_team"] },
      { title: "Finished Goods", url: "/finished-good-work-orders", allowedRoles: ["admin", "finance", "qc_team", "assembly_team"] },
      { title: "WIP Register", url: "/wip-register", allowedRoles: ["admin", "finance", "qc_team", "assembly_team"] },
    ],
  },
  {
    id: "jobwork", label: "Job work", step: "5", openByDefault: true,
    items: [
      { title: "DC / Job Work Order", url: "/delivery-challans", allowedRoles: ["admin", "finance", "purchase_team", "inward_team", "assembly_team"] },
    ],
  },
  {
    id: "dispatch", label: "Dispatch", step: "6", openByDefault: true,
    items: [
      { title: "Ready to Dispatch", url: "/ready-to-dispatch", allowedRoles: ["admin", "finance", "qc_team", "assembly_team"] },
      { title: "Dispatch Records", url: "/dispatch-records", allowedRoles: ["admin", "finance", "purchase_team", "assembly_team"] },
      { title: "Serial Numbers", url: "/serial-numbers", allowedRoles: ["admin", "finance", "qc_team", "assembly_team"] },
    ],
  },
  {
    id: "check", label: "Check", step: "", openByDefault: true,
    items: [
      { title: "Controls", url: "/controls", allowedRoles: ["admin", "finance"] },
      { title: "Trace", url: "/trace", allowedRoles: ["admin", "finance"] },
      { title: "Vendor Scorecards", url: "/vendor-scorecards", allowedRoles: ["admin", "finance", "purchase_team"] },
      { title: "GST Reports", url: "/gst-reports", allowedRoles: ["admin", "finance"] },
    ],
  },
  {
    id: "setup", label: "Masters and setup", step: "", openByDefault: true,
    items: [
      { title: "Items", url: "/items" },
      { title: "Bill of Materials", url: "/bill-of-materials", allowedRoles: ["admin", "finance", "assembly_team"] },
      { title: "Parties", url: "/parties", allowedRoles: ["admin", "finance", "purchase_team"] },
      { title: "Assets Register", url: "/assets-register", allowedRoles: ["admin", "finance"] },
      { title: "Settings", url: "/settings", allowedRoles: ["admin", "finance"] },
    ],
  },
  {
    id: "more", label: "More modules", step: "", openByDefault: false,
    items: [
      { title: "Job Cards", url: "/job-works", allowedRoles: ["admin", "finance", "inward_team", "qc_team", "assembly_team"] },
      { title: "Follow-Up Tracker", url: "/follow-up-tracker", allowedRoles: ["admin", "finance", "purchase_team", "inward_team"] },
      { title: "Consumables Issue", url: "/consumables", allowedRoles: ["admin", "finance", "storekeeper"] },
      { title: "FAT Certificates", url: "/fat-certificates", allowedRoles: ["admin", "finance", "qc_team", "assembly_team"] },
      { title: "Processor Invoices", url: "/processor-invoices", allowedRoles: ["admin", "finance"] },
      { title: "Processor Invoice Reports", url: "/processor-invoice-reports", allowedRoles: ["admin", "finance"] },
      { title: "Store Locator", url: "/store-locator", allowedRoles: ["admin", "finance", "purchase_team", "inward_team", "storekeeper"] },
      { title: "Jig Master", url: "/jig-master", allowedRoles: ["admin", "finance", "assembly_team"] },
      { title: "Opening Stock", url: "/opening-stock", allowedRoles: ["admin", "finance"] },
    ],
  },
];

/** Same rule as the old menu: no list means every role. */
export function canSeeItem(item: NavLayoutItem, role: AppRole | null | undefined): boolean {
  if (!item.allowedRoles) return true;
  return !!role && item.allowedRoles.includes(role);
}

/** The groups this role sees, each with only the items it may open. Empty groups are left out. */
export function navLayoutForRole(role: AppRole | null | undefined): NavLayoutGroup[] {
  return NAV_LAYOUT.map((g) => ({ ...g, items: g.items.filter((i) => canSeeItem(i, role)) })).filter(
    (g) => g.items.length > 0
  );
}

function matches(url: string, pathname: string): boolean {
  if (url === "/") return pathname === "/";
  return pathname === url || pathname.startsWith(url + "/");
}

/**
 * The menu item for an address: the longest matching link, so
 * /storekeeper-queue is never mistaken for /storekeeper, and
 * /physical-count/approvals is not also Physical Count.
 */
export function activeNavUrl(pathname: string): string | null {
  let best: string | null = null;
  for (const g of NAV_LAYOUT) {
    for (const i of g.items) {
      if (matches(i.url, pathname) && (!best || i.url.length > best.length)) best = i.url;
    }
  }
  return best;
}

/** The group holding the page at this address, so it can be opened. */
export function activeNavGroup(pathname: string): string | null {
  const url = activeNavUrl(pathname);
  if (!url) return null;
  return NAV_LAYOUT.find((g) => g.items.some((i) => i.url === url))?.id ?? null;
}

export const NAV_STATE_KEY = "bizdocs_sidebar_state_newux_v1";

/** Which groups are open, remembered per browser. Never throws. */
export function loadNavOpenState(): Record<string, boolean> {
  const defaults = Object.fromEntries(NAV_LAYOUT.map((g) => [g.id, g.openByDefault]));
  try {
    const saved = localStorage.getItem(NAV_STATE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && typeof parsed === "object") return { ...defaults, ...parsed };
    }
  } catch {
    /* fall back to defaults */
  }
  return defaults;
}

export function saveNavOpenState(state: Record<string, boolean>): void {
  try {
    localStorage.setItem(NAV_STATE_KEY, JSON.stringify(state));
  } catch {
    /* storage unavailable: the menu still works, it just won't remember */
  }
}
