import { useState } from "react";
import {
  LayoutDashboard,
  Package,
  MoreHorizontal,
  ClipboardList,
  FileText,
  ShoppingCart,
  PackageCheck,
  Users,
  GitFork,
  BarChart3,
  Truck,
  Receipt,
  Settings,
  ShoppingBag,
  Hash,
  ClipboardCheck,
  FileSpreadsheet,
  Star,
  Send,
  TrendingDown,
  Trash2,
  Activity,
  RotateCcw,
  AlertCircle,
  Wrench,
  Layers,
  X,
  ChevronRight,
  Inbox,
  CheckCircle,
  MapPin,
  Recycle,
  ShieldCheck,
  Waypoints,
} from "lucide-react";
import { NavLink, useNavigate, useLocation } from "react-router-dom";
import { cn } from "@/lib/utils";
import { Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useCurrentRole } from "@/hooks/useRoleAccess";
import type { AppRole } from "@/lib/role-access";
import { useFeatureFlag } from "@/hooks/useFeatureFlag";
import { NAV_LAYOUT, activeNavGroup, activeNavUrl, canSeeItem, navLayoutForRole } from "@/lib/nav-layout";

// TODO: Add badge query for critical alerts (e.g. from reorder-api)
// const criticalCount = 0;

// Items with `allowedRoles` are shown only to those roles (same semantics as the
// sidebar's NavItem.allowedRoles); items without it are shown to everyone.
type MoreItem = { label: string; to: string; icon: typeof FileText; allowedRoles?: AppRole[] };
type MoreGroup = { label: string; items: MoreItem[] };

const MORE_GROUPS: MoreGroup[] = [
  {
    label: "DAILY WORK",
    items: [
      { label: "WIP Register", to: "/wip-register", icon: Activity },
      { label: "Stock Register", to: "/stock-register", icon: BarChart3 },
      { label: "Store Locator", to: "/store-locator", icon: MapPin },
      { label: "Physical Count", to: "/physical-count", icon: ClipboardCheck },
      { label: "Count Approvals", to: "/physical-count/approvals", icon: CheckCircle },
    ],
  },
  {
    label: "PRODUCTION",
    items: [
      { label: "Sub-Assembly Work Orders", to: "/sub-assembly-work-orders", icon: Layers },
      { label: "Finished Good Work Orders", to: "/finished-good-work-orders", icon: Package },
      { label: "Storekeeper Queue", to: "/storekeeper", icon: PackageCheck },
      { label: "RM Conversions", to: "/rm-conversions", icon: Recycle },
    ],
  },
  {
    label: "FINISHED GOODS",
    items: [
      { label: "Ready to Dispatch", to: "/ready-to-dispatch", icon: CheckCircle },
      { label: "Dispatch Records", to: "/dispatch-records", icon: Truck },
    ],
  },
  {
    label: "PURCHASING",
    items: [
      { label: "Purchase Orders", to: "/purchase-orders", icon: ShoppingCart },
      { label: "GRN", to: "/grn", icon: PackageCheck },
    ],
  },
  {
    label: "BILLING",
    items: [
      { label: "Sales Orders", to: "/sales-orders", icon: ShoppingBag },
      { label: "DC / Job Work Order", to: "/delivery-challans", icon: Truck },
      { label: "DC Returns", to: "/dc-grn", icon: RotateCcw },
      { label: "Dispatch Notes", to: "/dispatch-notes", icon: Send },
      { label: "Receipts", to: "/receipts", icon: Receipt },
    ],
  },
  {
    label: "MASTER DATA",
    items: [
      { label: "Parties", to: "/parties", icon: Users },
      { label: "Bill of Materials", to: "/bill-of-materials", icon: GitFork },
      { label: "Jig Master", to: "/jig-master", icon: Wrench },
    ],
  },
  {
    label: "QUALITY & COMPLIANCE",
    items: [
      { label: "Serial Numbers", to: "/serial-numbers", icon: Hash },
      { label: "FAT Certificates", to: "/fat-certificates", icon: ClipboardCheck },
      { label: "Warranty Tracker", to: "/warranty-tracker", icon: AlertCircle },
    ],
  },
  {
    label: "REPORTS",
    items: [
      { label: "Vendor Scorecards", to: "/vendor-scorecards", icon: Star },
      { label: "GST Reports", to: "/gst-reports", icon: FileSpreadsheet },
      { label: "Processor Invoices", to: "/processor-invoices", icon: FileText, allowedRoles: ['admin', 'finance'] },
      { label: "Processor Invoice Reports", to: "/processor-invoice-reports", icon: BarChart3, allowedRoles: ['admin', 'finance'] },
      { label: "Controls", to: "/controls", icon: ShieldCheck, allowedRoles: ['admin', 'finance'] },
      { label: "Trace", to: "/trace", icon: Waypoints, allowedRoles: ['admin', 'finance'] },
      { label: "Open Items", to: "/open-items", icon: FileText },
      { label: "Reorder Alerts", to: "/reorder-intelligence", icon: TrendingDown },
      { label: "Reorder Rules", to: "/reorder-rules", icon: RotateCcw },
      { label: "Scrap Register", to: "/scrap-register", icon: Trash2 },
    ],
  },
  {
    label: "SETTINGS",
    items: [
      { label: "Settings", to: "/settings", icon: Settings },
    ],
  },
];

const MAIN_TABS = [
  { label: "Home", icon: LayoutDashboard, to: "/", end: true },
  { label: "Work Orders", icon: ClipboardList, to: "/job-works", end: false },
  { label: "Invoices", icon: FileText, to: "/invoices", end: false },
  { label: "Items", icon: Package, to: "/items", end: false },
];

// New layout (?newux=on): the bottom bar keeps the pages used every day, and
// the menu is the same flow-order list as the desktop sidebar (nav-layout.ts),
// with More modules folded. The old bar and drawer below stay the default.
const NEW_TABS = [
  { label: "Home", icon: Inbox, to: "/", end: true },
  { label: "GRN", icon: PackageCheck, to: "/grn", end: false },
  { label: "DC", icon: Truck, to: "/delivery-challans", end: false },
  { label: "Stock", icon: BarChart3, to: "/stock-register", end: false },
];
const NAV_ITEM_BY_URL = new Map(NAV_LAYOUT.flatMap((g) => g.items).map((i) => [i.url, i]));

export function MobileNav() {
  const [sheetOpen, setSheetOpen] = useState(false);
  const location = useLocation();
  const currentRole = useCurrentRole();
  const newUx = useFeatureFlag("newux");
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => {
    const active = activeNavGroup(location.pathname);
    return Object.fromEntries(NAV_LAYOUT.map((g) => [g.id, g.openByDefault || g.id === active]));
  });
  const tabs = newUx
    ? NEW_TABS.filter((t) => {
        const item = NAV_ITEM_BY_URL.get(t.to);
        return !!item && canSeeItem(item, currentRole);
      })
    : MAIN_TABS;

  const isActive = (to: string, end: boolean) => {
    if (end) return location.pathname === to;
    return location.pathname.startsWith(to);
  };

  return (
    <>
      {/* Bottom bar — 5 tabs */}
      <nav className="fixed bottom-0 left-0 right-0 z-50 bg-card border-t border-border md:hidden">
        <div className="flex items-center justify-around h-14">
          {tabs.map((tab) => {
            const active = isActive(tab.to, tab.end);
            return (
              <NavLink
                key={tab.to}
                to={tab.to}
                end={tab.end}
                className={cn(
                  "flex flex-col items-center justify-center gap-0.5 flex-1 h-full transition-colors",
                  active ? "text-primary" : "text-muted-foreground"
                )}
              >
                <tab.icon className="h-5 w-5" />
                <span className="text-[10px] font-medium">{tab.label}</span>
              </NavLink>
            );
          })}

          {/* More button */}
          <button
            onClick={() => setSheetOpen(true)}
            className="flex flex-col items-center justify-center gap-0.5 flex-1 h-full text-muted-foreground transition-colors relative"
          >
            <div className="relative">
              <MoreHorizontal className="h-5 w-5" />
              {/* TODO: show red dot badge for critical alerts */}
            </div>
            <span className="text-[10px] font-medium">{newUx ? "Menu" : "More"}</span>
          </button>
        </div>
      </nav>

      {/* More drawer */}
      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent side="bottom" className="md:hidden h-[80vh] rounded-t-2xl p-0 overflow-y-auto [&>button]:hidden">
          <SheetHeader className="px-5 pt-4 pb-3 border-b border-border sticky top-0 bg-background z-10 flex flex-row items-center justify-between">
            <SheetTitle className="text-base font-bold">Menu</SheetTitle>
            <SheetClose asChild>
              <button
                style={{ background: "none", border: "none", cursor: "pointer", padding: 4 }}
                aria-label="Close"
              >
                <X className="h-5 w-5 text-slate-500" />
              </button>
            </SheetClose>
          </SheetHeader>

          {newUx ? (
          <div className="px-4 py-3 space-y-2" data-testid="mobile-nav-new-layout">
            {navLayoutForRole(currentRole).map((group) => {
              const open = !!openGroups[group.id];
              return (
                <div key={group.id} className={group.id === "more" ? "border-t border-border pt-2" : undefined}>
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setOpenGroups((prev) => ({ ...prev, [group.id]: !prev[group.id] }))}
                    className="w-full min-h-[40px] flex items-center justify-between px-1 text-[11px] uppercase tracking-widest font-semibold text-muted-foreground"
                  >
                    <span className="flex items-center gap-2">
                      {group.step ? <span className="tabular-nums opacity-60">{group.step}</span> : null}
                      {group.label}
                      {group.id === "more" && !open ? <span className="normal-case tracking-normal opacity-60">({group.items.length})</span> : null}
                    </span>
                    <ChevronRight className={cn("h-4 w-4 transition-transform", open && "rotate-90")} />
                  </button>
                  {open && (
                    <div className="space-y-0.5 pb-2">
                      {group.items.map((item) => {
                        const active = activeNavUrl(location.pathname) === item.url;
                        return (
                          <NavLink
                            key={item.url}
                            to={item.url}
                            end={item.url === "/"}
                            onClick={() => setSheetOpen(false)}
                            className={cn(
                              "flex items-center min-h-[44px] px-3 rounded-lg text-sm transition-colors",
                              active ? "bg-primary/10 text-primary font-medium" : "text-foreground hover:bg-muted"
                            )}
                          >
                            {item.title}
                          </NavLink>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          ) : (
          <div className="px-4 py-3 space-y-5">
            {MORE_GROUPS.map((group) => ({
              ...group,
              items: group.items.filter((i) => !i.allowedRoles || i.allowedRoles.includes(currentRole)),
            })).filter((group) => group.items.length > 0).map((group) => (
              <div key={group.label}>
                <p className="text-[10px] uppercase tracking-widest font-semibold text-muted-foreground px-1 mb-1.5">
                  {group.label}
                </p>
                <div className="space-y-0.5">
                  {group.items.map((item) => {
                    const active = isActive(item.to, false);
                    return (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        onClick={() => setSheetOpen(false)}
                        className={cn(
                          "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors",
                          active
                            ? "bg-primary/10 text-primary font-medium"
                            : "text-foreground hover:bg-muted"
                        )}
                      >
                        <item.icon className="h-4 w-4 shrink-0" />
                        {item.label}
                      </NavLink>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
