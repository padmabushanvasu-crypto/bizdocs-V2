// Page names for the breadcrumb bar. These are the words the menu already uses
// (AppSidebar / MobileNav); nothing is renamed here.

const FIRST: Record<string, string> = {
  "purchase-orders": "Purchase Orders",
  "delivery-challans": "DC / Job Work Order",
  "follow-up-tracker": "Follow-Up Tracker",
  "vendor-scorecards": "Vendor Scorecards",
  parties: "Parties",
  "reorder-intelligence": "Reorder Alerts",
  "reorder-rules": "Reorder Rules",
  grn: "GRN",
  "grn-queue": "Receiving Queue",
  "qc-queue": "QC Queue",
  "storekeeper-queue": "Inward Receipt Queue",
  "ready-to-move": "Awaiting Goods Receipt",
  "dc-grn": "DC Returns",
  "edit-approvals": "Edit Approvals",
  "job-works": "Job Cards",
  "wip-register": "WIP Register",
  "component-journey": "Process Flow",
  "stage-templates": "Stage Templates",
  "sub-assembly-work-orders": "Sub-Assembly",
  "finished-good-work-orders": "Finished Goods",
  "assembly-work-orders": "Work Order",
  "rm-conversions": "RM Conversions",
  "stock-register": "Stock Register",
  "inventory-ledger": "Inventory Ledger",
  "opening-stock": "Opening Stock",
  storekeeper: "Assembly Issue Queue",
  "store-locator": "Store Locator",
  "physical-count": "Physical Count",
  consumables: "Consumables Issue",
  "scrap-register": "Scrap Register",
  "ready-to-dispatch": "Ready to Dispatch",
  "dispatch-records": "Dispatch Records",
  "dispatch-notes": "Dispatch Notes",
  "serial-numbers": "Serial Numbers",
  "fat-certificates": "FAT Certificates",
  "warranty-tracker": "Warranty Tracker",
  invoices: "Invoices",
  receipts: "Receipts",
  "sales-orders": "Sales Orders",
  "open-items": "Open Items",
  "gst-reports": "GST Reports",
  "processor-invoices": "Processor Invoices",
  "processor-invoice-reports": "Processor Invoice Reports",
  controls: "Controls",
  trace: "Trace",
  items: "Items",
  "bill-of-materials": "Bill of Materials",
  "jig-master": "Jig Master",
  "assets-register": "Assets Register",
  settings: "Settings",
  "audit-log": "Audit Log",
  "how-to-use": "How to Use",
  notifications: "Notifications",
  dashboard: "Dashboard",
  more: "More",
};

const SECOND: Record<string, string> = {
  new: "New",
  edit: "Edit",
  approvals: "Count Approvals",
  notifications: "Notifications",
  documents: "Documents",
  import: "Data Import",
  "cost-master": "Cost Master",
  users: "Users",
  company: "Company",
  "process-library": "Process Library",
  "jig-mould": "Jig and Mould",
  "danger-zone": "Danger Zone",
  "how-to-use": "How to Use",
};

export interface Crumb {
  label: string;
  /** Present for every crumb except the page you are on. */
  to?: string;
}

function fallbackLabel(segment: string): string {
  const t = segment.replace(/-/g, " ").trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : segment;
}

/** Known first path segments, for the test that keeps this list in step with the routes. */
export const LABELLED_SECTIONS = Object.keys(FIRST);

/**
 * Breadcrumb trail for a path. Home, then the section, then what you are doing
 * in it. A record's own number is not known from the address, so a record page
 * reads "Details". Never throws: an unknown segment is shown as written.
 */
export function breadcrumbFor(pathname: string): Crumb[] {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length === 0) return [{ label: "Home" }];

  const crumbs: Crumb[] = [{ label: "Home", to: "/" }];
  const first = segments[0];
  crumbs.push({ label: FIRST[first] ?? fallbackLabel(first), to: `/${first}` });

  for (let i = 1; i < segments.length; i++) {
    const seg = segments[i];
    const label = SECOND[seg] ?? "Details";
    // "…/<id>/edit": the record crumb links back to the record.
    crumbs.push({ label, to: `/${segments.slice(0, i + 1).join("/")}` });
  }
  delete crumbs[crumbs.length - 1].to;
  return crumbs;
}
