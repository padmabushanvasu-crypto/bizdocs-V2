import { useState, useEffect, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import {
  LayoutDashboard,
  FileText,
  Truck,
  ShoppingCart,
  PackageCheck,
  Users,
  Package,
  Package2,
  Receipt,
  Settings,
  BarChart3,
  AlertTriangle,
  Star,
  FileSpreadsheet,
  GitFork,
  Layers,
  BookOpen,
  Hash,
  ClipboardCheck,
  ShoppingBag,
  ChevronRight,
  ChevronDown,
  TrendingDown,
  TrendingUp,
  Trash2,
  PanelLeft,
  PanelLeftClose,
  Wrench,
  Search,
  Send,
  RotateCcw,
  CheckCircle,
  Activity,
  Archive,
  Phone,
  MapPin,
  Recycle,
  ShieldCheck,
  Waypoints,
  Inbox,
  MoreHorizontal,
} from "lucide-react";
import { NavLink } from "@/components/NavLink";
import { useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { useCurrentRole } from "@/hooks/useRoleAccess";
import type { AppRole } from "@/lib/role-access";
import { fetchFatStats } from "@/lib/fat-api";
import { fetchCompanySettings } from "@/lib/settings-api";
import { fetchAwoStats } from "@/lib/production-api";
import { fetchAwaitingStoreCount } from "@/lib/grn-api";
import { fetchDispatchStats } from "@/lib/dispatch-api";
import { supabase } from "@/integrations/supabase/client";
import { getCompanyId } from "@/lib/auth-helpers";
import { useFeatureFlag } from "@/hooks/useFeatureFlag";
import { activeNavGroup, activeNavUrl, loadNavOpenState, navLayoutForRole, saveNavOpenState } from "@/lib/nav-layout";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";

// ── Types ─────────────────────────────────────────────────────────────────────

type NavItem = {
  title: string;
  url: string;
  icon: React.ComponentType<any>;
  badge?: number;
  badgeColor?: "red" | "amber";
  allowedRoles?: AppRole[];   // undefined = all roles can see this item
};

// ── Tooltip content ───────────────────────────────────────────────────────────

const TOOLTIP_TEXT: Record<string, string> = {
  "Ready to Dispatch": "FAT-passed finished goods cleared for dispatch. Create a Dispatch Record to ship.",
  "Dispatch Records": "Permanent log of every shipment made — DR number, customer, serial numbers, driver details.",
  "Dashboard":
    "Your daily overview — alerts, production status, financial snapshot and quick actions.",
  "Work queue":
    "What is waiting for you, by kind of work. Each row opens the page where the work is done.",
  "WIP Register":
    "Live view of everything currently in progress — components at vendors and production runs being built.",
  "Job Cards":
    "Track components sent to vendors for job work. One job card per item per DC. Updated as processing progresses.",
  "DC / Job Work Order":
    "The gate pass for goods leaving the factory. Returnable for job work, non-returnable for customer deliveries.",
  "Purchase Orders":
    "Raise a formal buy request to a vendor. Triggered when stock falls below reorder point.",
  "GRN":
    "Record goods arriving from a vendor. Links to the original PO. Stock updates automatically when saved.",
  "DC Returns":
    "Record goods returning from job work vendors. Links to the Delivery Challan sent earlier.",
  "Invoices":
    "Raise a GST tax invoice to a customer. Only FAT-passed units can be invoiced.",
  "Receipts":
    "Record payment received from a customer against an invoice. Updates outstanding balance.",
  "Sales Orders":
    "Record a customer's order. In this system, sales orders are raised after goods are already in stock.",
  "Dispatch Notes":
    "The document that travels with the delivery truck. Has vehicle number, driver, LR number and packing list.",
  "Stock Register":
    "See current stock of every item — raw materials, components and finished goods. Red means below minimum, green means healthy.",
  "Stock Ledger":
    "The permanent record of every stock movement ever made — receipts, issues, returns, assembly. Full audit trail.",
  "Inventory Ledger":
    "Per-item subsidiary ledger with running balance (bin card), plus closing stock across all items. Reads the corrected stock views.",
  "Reorder Alerts":
    "Items that need to be purchased or produced now. The starting point of the pull cycle — check this every morning.",
  "Scrap Register":
    "Record rejected or scrapped material. Tracks the cost of poor quality and reduces stock automatically.",
  "Serial Numbers":
    "Every finished OLTC unit has a unique serial number. Tracks the unit from production through FAT, invoice, dispatch and warranty.",
  "FAT Certificates":
    "Factory Acceptance Test records. Every unit must pass FAT before it can be invoiced. 12 IEC standard tests per unit.",
  "GST Reports":
    "Download GSTR-1, GSTR-2 and GSTR-3B for filing. One click per report.",
  "Processor Invoices":
    "Record invoices received from job-work processors against DC lines, and compare billed rates with the DC estimate.",
  "Processor Invoice Reports":
    "DCs still awaiting a processor invoice, estimate vs actual billing, and processor price movement over time.",
  "Vendor Scorecards":
    "Automatic performance report per vendor — rejection rate, on-time delivery, turnaround time. Use in vendor review meetings.",
  "Parties":
    "All vendors and customers. Set up once — auto-fills on every PO, DC and invoice.",
  "Items":
    "Every raw material, component and finished product. The parts catalogue for the factory.",
  "Assets Register":
    "Tools, equipment, and other non-stock items that belong to the company. Filtered from the Stock Register.",
  "Bill of Materials":
    "The recipe for every product — what components go in, how many, and which vendors make them.",
  "Settings":
    "Company profile, document settings, data import, notifications and more.",

  "Sub-Assembly": "Manage sub-assembly work orders",
  "Finished Goods": "Manage finished good work orders",
  "Assembly Issue Queue": "Issue materials from store to production",
  "Inward Receipt Queue": "Confirm received materials into store",
  "Opening Stock": "Find an item and correct its stock via Physical Count",
  "Procurement Intelligence": "Smart view of what needs to be procured",
  "Jig Master": "Manage jigs and drilling tools",
  "RM Conversions": "Convert raw material inputs (from store or drawn directly off a GRN) into a produced output item.",
};

// ── Search items (all pages) ──────────────────────────────────────────────────

const ALL_SEARCH_ITEMS: { title: string; url: string }[] = [
  { title: "Ready to Dispatch", url: "/ready-to-dispatch" },
  { title: "Dispatch Records", url: "/dispatch-records" },
  { title: "Dashboard", url: "/" },
  { title: "WIP Register", url: "/wip-register" },
  { title: "Job Cards", url: "/job-works" },
  { title: "DC / Job Work Order", url: "/delivery-challans" },
  { title: "Purchase Orders", url: "/purchase-orders" },
  { title: "GRN", url: "/grn" },
  { title: "DC Returns", url: "/dc-grn" },
  { title: "Invoices", url: "/invoices" },
  { title: "Receipts", url: "/receipts" },
  { title: "Sales Orders", url: "/sales-orders" },
  { title: "Dispatch Notes", url: "/dispatch-notes" },
  { title: "Stock Register", url: "/stock-register" },
  { title: "Inventory Ledger", url: "/inventory-ledger" },
  { title: "Opening Stock", url: "/opening-stock" },
  { title: "Reorder Alerts", url: "/reorder-intelligence" },
  { title: "Scrap Register", url: "/scrap-register" },
  { title: "Consumables Issue", url: "/consumables" },
  { title: "Serial Numbers", url: "/serial-numbers" },
  { title: "FAT Certificates", url: "/fat-certificates" },
  { title: "GST Reports", url: "/gst-reports" },
  { title: "Processor Invoices", url: "/processor-invoices" },
  { title: "Processor Invoice Reports", url: "/processor-invoice-reports" },
  { title: "Controls", url: "/controls" },
  { title: "Trace", url: "/trace" },
  { title: "Vendor Scorecards", url: "/vendor-scorecards" },
  { title: "Parties", url: "/parties" },
  { title: "Items", url: "/items" },
  { title: "Assets Register", url: "/assets-register" },
  { title: "Bill of Materials", url: "/bill-of-materials" },
  { title: "Jig Master", url: "/jig-master" },
  { title: "RM Conversions", url: "/rm-conversions" },
  { title: "Settings", url: "/settings" },
];

// ── Group definitions ─────────────────────────────────────────────────────────

const STORAGE_KEY = "bizdocs_sidebar_state_v3";
const RAIL_MODE_KEY = "bizdocs_sidebar_mode";

const GROUP_PATHS: Record<string, string[]> = {
  "DASHBOARD":             ["/"],
  "PROCUREMENT":           ["/purchase-orders", "/delivery-challans", "/follow-up-tracker", "/vendor-scorecards", "/parties", "/reorder-intelligence"],
  "INWARD & QC":           ["/grn", "/storekeeper-queue", "/ready-to-move", "/dc-grn"],
  "PRODUCTION & JOB WORK": ["/job-works", "/wip-register", "/sub-assembly-work-orders", "/finished-good-work-orders", "/rm-conversions"],
  "INVENTORY & STORES":    ["/stock-register", "/inventory-ledger", "/opening-stock", "/storekeeper", "/store-locator", "/physical-count", "/physical-count/approvals", "/consumables", "/scrap-register"],
  "DISPATCH":              ["/ready-to-dispatch", "/dispatch-records", "/serial-numbers", "/fat-certificates"],
  "FINANCE & COMPLIANCE":  ["/gst-reports", "/processor-invoices", "/processor-invoice-reports", "/controls", "/trace"],
  "MASTERS & SETUP":       ["/items", "/bill-of-materials", "/jig-master", "/assets-register", "/settings"],
};

const DEFAULTS: Record<string, boolean> = {
  "DASHBOARD":             true,
  "PROCUREMENT":           false,
  "INWARD & QC":           false,
  "PRODUCTION & JOB WORK": false,
  "INVENTORY & STORES":    false,
  "DISPATCH":              false,
  "FINANCE & COMPLIANCE":  false,
  "MASTERS & SETUP":       false,
};

const GROUP_ICONS: Record<string, React.ComponentType<any>> = {
  "DASHBOARD":             LayoutDashboard,
  "PROCUREMENT":           ShoppingCart,
  "INWARD & QC":           PackageCheck,
  "PRODUCTION & JOB WORK": Layers,
  "INVENTORY & STORES":    Package,
  "DISPATCH":              Truck,
  "FINANCE & COMPLIANCE":  Receipt,
  "MASTERS & SETUP":       Settings,
};

const ALL_GROUP_NAMES = ["DASHBOARD", "PROCUREMENT", "INWARD & QC", "PRODUCTION & JOB WORK", "INVENTORY & STORES", "DISPATCH", "FINANCE & COMPLIANCE", "MASTERS & SETUP"];

function loadGroupState(): Record<string, boolean> {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) return { ...DEFAULTS, ...JSON.parse(saved) };
  } catch {}
  return { ...DEFAULTS };
}

function getActiveGroupForPath(pathname: string): string | null {
  for (const [group, paths] of Object.entries(GROUP_PATHS)) {
    for (const p of paths) {
      if (p === "/" ? pathname === "/" : pathname.startsWith(p)) return group;
    }
  }
  return null;
}

// ── Static nav arrays ─────────────────────────────────────────────────────────

const billingNav: NavItem[] = [
  { title: "Invoices", url: "/invoices", icon: FileText },
  { title: "Receipts", url: "/receipts", icon: Receipt },
  { title: "Sales Orders", url: "/sales-orders", icon: ShoppingBag },
  { title: "Dispatch Notes", url: "/dispatch-notes", icon: Send },
];

// ── NavItemWithTooltip ────────────────────────────────────────────────────────

function NavItemWithTooltip({
  item,
  isActiveFn,
}: {
  item: NavItem;
  isActiveFn: (path: string) => boolean;
}) {
  const active = isActiveFn(item.url);
  const tooltip = TOOLTIP_TEXT[item.title];
  const badgeClass =
    item.badgeColor === "amber"
      ? "bg-amber-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full leading-none"
      : "bg-red-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full leading-none";

  const link = (
    <SidebarMenuButton asChild isActive={active}>
      <NavLink
        to={item.url}
        end={item.url === "/"}
        className="text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
        activeClassName="text-white bg-blue-900/40 border-l-[3px] border-blue-500"
      >
        <item.icon className="h-4 w-4 shrink-0" />
        {item.badge != null && item.badge > 0 ? (
          <span className="flex-1 flex items-center justify-between">
            {item.title}
            <span className={badgeClass}>{item.badge}</span>
          </span>
        ) : (
          <span>{item.title}</span>
        )}
      </NavLink>
    </SidebarMenuButton>
  );

  if (!tooltip) {
    return <SidebarMenuItem>{link}</SidebarMenuItem>;
  }

  return (
    <SidebarMenuItem>
      <Tooltip delayDuration={600}>
        <TooltipTrigger asChild>{link}</TooltipTrigger>
        <TooltipContent side="right" className="max-w-[220px] text-xs leading-relaxed">
          {tooltip}
        </TooltipContent>
      </Tooltip>
    </SidebarMenuItem>
  );
}

// ── NavGroup ──────────────────────────────────────────────────────────────────

function NavGroup({
  label,
  items,
  isActiveFn,
  open,
  onToggle,
  step,
  separated,
}: {
  label: string;
  items: NavItem[];
  isActiveFn: (path: string) => boolean;
  open: boolean;
  onToggle: () => void;
  /** New layout only: the group's step in the material flow. */
  step?: string;
  /** New layout only: a line above the group (More modules). */
  separated?: boolean;
}) {
  return (
    <SidebarGroup className={separated ? "border-t border-white/10 mt-2 pt-2" : undefined}>
      <SidebarGroupLabel
        className="text-white/40 text-[10px] font-semibold tracking-widest uppercase cursor-pointer flex items-center justify-between hover:text-white/70 transition-colors select-none"
        onClick={onToggle}
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onToggle();
          }
        }}
      >
        <span className="flex items-center gap-2">
          {step ? <span className="text-white/30 tabular-nums">{step}</span> : null}
          {label}
          {separated && !open ? <span className="text-white/30 normal-case tracking-normal">({items.length})</span> : null}
        </span>
        {open ? (
          <ChevronDown className="h-3 w-3 shrink-0 opacity-70" />
        ) : (
          <ChevronRight className="h-3 w-3 shrink-0 opacity-70" />
        )}
      </SidebarGroupLabel>
      <div
        className="overflow-hidden transition-all duration-200"
        style={{ maxHeight: open ? 1000 : 0 }}
      >
        <SidebarGroupContent>
          <SidebarMenu>
            {items.map((item) => (
              <NavItemWithTooltip key={item.url} item={item} isActiveFn={isActiveFn} />
            ))}
          </SidebarMenu>
        </SidebarGroupContent>
      </div>
    </SidebarGroup>
  );
}

// ── AppSidebar ────────────────────────────────────────────────────────────────

export function AppSidebar() {
  const location = useLocation();
  const navigate = useNavigate();
  const { role } = useAuth(); // kept for any existing references
  const currentRole = useCurrentRole();

  // A group is visible when the current role can see at least one item in it.
  // Derived from the per-item allowedRoles arrays defined on each nav item below.
  // admin and finance see everything; other roles are checked explicitly.
  const GROUP_ROLE_MAP: Record<string, AppRole[]> = {
    'DASHBOARD':             ['purchase_team', 'inward_team', 'qc_team', 'storekeeper', 'assembly_team'],
    'PROCUREMENT':           ['purchase_team', 'inward_team', 'assembly_team'],
    'INWARD & QC':           ['purchase_team', 'inward_team', 'qc_team', 'storekeeper'],
    'PRODUCTION & JOB WORK': ['inward_team', 'qc_team', 'assembly_team'],
    'INVENTORY & STORES':    ['purchase_team', 'inward_team', 'qc_team', 'storekeeper', 'assembly_team'],
    'DISPATCH':              ['purchase_team', 'qc_team', 'assembly_team'],
    'FINANCE & COMPLIANCE':  [],
    'MASTERS & SETUP':       ['purchase_team', 'inward_team', 'qc_team', 'storekeeper', 'assembly_team'],
  };

  const canSeeGroup = (groupName: string): boolean => {
    if (currentRole === 'admin' || currentRole === 'finance') return true;
    return (GROUP_ROLE_MAP[groupName] ?? []).includes(currentRole);
  };

  // Filter a nav array to only items the current role can see.
  const filterByRole = (items: NavItem[]): NavItem[] =>
    items.filter(item => !item.allowedRoles || item.allowedRoles.includes(currentRole));

  const [groupOpen, setGroupOpen] = useState<Record<string, boolean>>(loadGroupState);
  // New layout (?newux=on): the menu in flow order, from nav-layout.ts. The
  // old menu below is untouched and stays the default.
  const newUx = useFeatureFlag("newux");
  const [newGroupOpen, setNewGroupOpen] = useState<Record<string, boolean>>(loadNavOpenState);
  const [railMode, setRailMode] = useState<boolean>(() => {
    try { return localStorage.getItem(RAIL_MODE_KEY) === "rail"; } catch { return false; }
  });
  const [hoveredGroup, setHoveredGroup] = useState<string | null>(null);
  const [flyoutY, setFlyoutY] = useState(0);
  const closeTimer = useRef<ReturnType<typeof setTimeout>>();

  // Search
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);

  // Close search on click outside
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Clear search on navigation
  useEffect(() => {
    setSearchQuery("");
    setSearchOpen(false);
  }, [location.pathname]);

  // Persist rail mode
  useEffect(() => {
    try {
      localStorage.setItem(RAIL_MODE_KEY, railMode ? "rail" : "full");
    } catch {}
  }, [railMode]);

  const toggleRailMode = () => {
    setRailMode((prev) => !prev);
    setHoveredGroup(null);
  };

  // Auto-expand the group containing the current page
  useEffect(() => {
    const activeGroup = getActiveGroupForPath(location.pathname);
    if (activeGroup && !groupOpen[activeGroup]) {
      setGroupOpen((prev) => ({ ...prev, [activeGroup]: true }));
    }
  }, [location.pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  // New layout: open the group holding the current page, and remember the state.
  useEffect(() => {
    if (!newUx) return;
    const g = activeNavGroup(location.pathname);
    if (g && !newGroupOpen[g]) setNewGroupOpen((prev) => ({ ...prev, [g]: true }));
  }, [location.pathname, newUx]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (newUx) saveNavOpenState(newGroupOpen);
  }, [newGroupOpen, newUx]);

  // Persist group state to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(groupOpen));
    } catch {}
  }, [groupOpen]);

  const toggleGroup = useCallback((group: string) => {
    setGroupOpen((prev) => ({ ...prev, [group]: !prev[group] }));
  }, []);

  const isActive = (path: string) =>
    path === "/" ? location.pathname === "/" : location.pathname.startsWith(path);

  const isGroupActive = (groupName: string) => {
    const paths = GROUP_PATHS[groupName] ?? [];
    return paths.some((p) =>
      p === "/" ? location.pathname === "/" : location.pathname.startsWith(p)
    );
  };

  // Rail mode hover handlers
  const cancelClose = () => clearTimeout(closeTimer.current);

  const startClose = () => {
    cancelClose();
    closeTimer.current = setTimeout(() => setHoveredGroup(null), 300);
  };

  const handleGroupEnter = (groupName: string, e: React.MouseEvent) => {
    cancelClose();
    setHoveredGroup(groupName);
    setFlyoutY((e.currentTarget as HTMLElement).getBoundingClientRect().top);
  };

  const handleGroupLeave = () => startClose();
  const handleFlyoutEnter = () => cancelClose();
  const handleFlyoutLeave = () => startClose();

  // Queries
  const { data: fatStats } = useQuery({
    queryKey: ["fat-stats-sidebar"],
    queryFn: async () => { try { return await fetchFatStats(); } catch { return null; } },
    refetchInterval: 10 * 60 * 1000,
  });

  const { data: reorderSummary } = useQuery({
    queryKey: ["reorder-summary-sidebar"],
    queryFn: async () => {
      try {
        const companyId = await getCompanyId();
        if (!companyId) return { critical: 0, warning: 0 };
        const { count, error } = await (supabase as any)
          .from("stock_alerts")
          .select("*", { count: "exact", head: true })
          .eq("company_id", companyId);
        if (error) return { critical: 0, warning: 0 };
        return { critical: count ?? 0, warning: 0 };
      } catch {
        return { critical: 0, warning: 0 };
      }
    },
    refetchInterval: 600000,
  });

  const reorderCritical = reorderSummary?.critical ?? 0;

  const { data: companySettingsData } = useQuery({
    queryKey: ["company-settings"],
    queryFn: fetchCompanySettings,
    staleTime: 5 * 60 * 1000,
  });

  const { data: awoStats } = useQuery({
    queryKey: ["awo-stats-sidebar"],
    queryFn: async () => {
      try {
        const [sa, fg] = await Promise.all([
          fetchAwoStats("sub_assembly"),
          fetchAwoStats("finished_good"),
        ]);
        return {
          sa_active: (sa.pending_materials ?? 0) + (sa.in_progress ?? 0),
          fg_active: (fg.pending_materials ?? 0) + (fg.in_progress ?? 0),
        };
      } catch {
        return { sa_active: 0, fg_active: 0 };
      }
    },
    staleTime: 5 * 60 * 1000,
  });

  const { data: dispatchStats } = useQuery({
    queryKey: ["dispatch-stats-sidebar"],
    queryFn: async () => {
      try { return await fetchDispatchStats(); } catch { return { ready_to_dispatch: 0 }; }
    },
    staleTime: 5 * 60 * 1000,
  });

  const { data: overduePOCount } = useQuery({
    queryKey: ["overdue-po-count-sidebar"],
    queryFn: async () => {
      try {
        const { count, error } = await (supabase as any)
          .from("purchase_orders")
          .select("*", { count: "exact", head: true })
          .in("status", ["draft", "approved", "issued", "partially_received", "received_pending_store"]);
        if (error) return 0;
        return count ?? 0;
      } catch { return 0; }
    },
    staleTime: 5 * 60 * 1000,
    refetchInterval: 600000,
  });

  const { data: pendingApprovalCount = 0 } = useQuery({
    queryKey: ["po-pending-approval-count"],
    queryFn: async () => {
      try {
        const companyId = await getCompanyId();
        if (!companyId) return 0;
        const { count, error } = await (supabase as any)
          .from("purchase_orders")
          .select("*", { count: "exact", head: true })
          .eq("company_id", companyId)
          .eq("status", "pending_approval");
        if (error) return 0;
        return count ?? 0;
      } catch { return 0; }
    },
    enabled: currentRole === 'admin' || currentRole === 'finance',
    staleTime: 5 * 60 * 1000,
    refetchInterval: 600000,
  });

  const { data: unreadRejectionCount = 0 } = useQuery({
    queryKey: ["po-unread-rejection-count"],
    queryFn: async () => {
      try {
        const companyId = await getCompanyId();
        if (!companyId) return 0;
        const { count, error } = await (supabase as any)
          .from("purchase_orders")
          .select("*", { count: "exact", head: true })
          .eq("company_id", companyId)
          .eq("status", "rejected")
          .eq("rejection_noted", false);
        if (error) return 0;
        return count ?? 0;
      } catch { return 0; }
    },
    enabled: currentRole === 'purchase_team',
    staleTime: 5 * 60 * 1000,
    refetchInterval: 600000,
  });

  const { data: awaitingStoreCount = 0 } = useQuery({
    queryKey: ["awaiting-store-count"],
    queryFn: async () => { try { return await fetchAwaitingStoreCount(); } catch { return 0; } },
    staleTime: 5 * 60 * 1000,
    refetchInterval: 10 * 60 * 1000,
  });

  const { data: grnQCCount = 0 } = useQuery({
    queryKey: ["grn-qc-count-sidebar"],
    queryFn: async () => {
      try {
        const companyId = await getCompanyId();
        if (!companyId) return 0;
        const { count, error } = await (supabase as any)
          .from("grns")
          .select("id", { count: "exact", head: true })
          .eq("company_id", companyId)
          .eq("grn_stage", "quality_pending")
          .neq("status", "deleted")
          .neq("status", "cancelled");
        if (error) return 0;
        return count ?? 0;
      } catch { return 0; }
    },
    staleTime: 5 * 60 * 1000,
    refetchInterval: 10 * 60 * 1000,
  });

  const { data: openDCCount = 0 } = useQuery({
    queryKey: ["open-dc-count-sidebar"],
    queryFn: async () => {
      try {
        const companyId = await getCompanyId();
        if (!companyId) return 0;
        const { count, error } = await (supabase as any)
          .from("delivery_challans")
          .select("id", { count: "exact", head: true })
          .eq("company_id", companyId)
          .in("status", ["issued", "partially_returned"]);
        if (error) return 0;
        return count ?? 0;
      } catch { return 0; }
    },
    staleTime: 5 * 60 * 1000,
    refetchInterval: 10 * 60 * 1000,
  });

  const { data: dcReturnQCCount = 0 } = useQuery({
    queryKey: ["dc-return-qc-count-sidebar"],
    queryFn: async () => {
      try {
        const companyId = await getCompanyId();
        if (!companyId) return 0;
        const { count, error } = await (supabase as any)
          .from("grns")
          .select("id", { count: "exact", head: true })
          .eq("company_id", companyId)
          .eq("grn_type", "dc_grn")
          .eq("grn_stage", "quality_pending")
          .neq("status", "deleted")
          .neq("status", "cancelled");
        if (error) return 0;
        return count ?? 0;
      } catch { return 0; }
    },
    staleTime: 5 * 60 * 1000,
    refetchInterval: 10 * 60 * 1000,
  });

  const { data: jobCardCount = 0 } = useQuery({
    queryKey: ["job-card-count-sidebar"],
    queryFn: async () => {
      try {
        const companyId = await getCompanyId();
        if (!companyId) return 0;
        const { count, error } = await (supabase as any)
          .from("job_cards")
          .select("id", { count: "exact", head: true })
          .eq("company_id", companyId)
          .eq("status", "in_progress");
        if (error) return 0;
        return count ?? 0;
      } catch { return 0; }
    },
    staleTime: 5 * 60 * 1000,
    refetchInterval: 10 * 60 * 1000,
  });

  const { data: pendingMIRCount = 0 } = useQuery({
    queryKey: ["pending-mir-count-sidebar"],
    queryFn: async () => {
      try {
        const companyId = await getCompanyId();
        if (!companyId) return 0;
        const { count, error } = await (supabase as any)
          .from("material_issue_requests")
          .select("id", { count: "exact", head: true })
          .eq("company_id", companyId)
          .eq("status", "pending");
        if (error) return 0;
        return count ?? 0;
      } catch { return 0; }
    },
    staleTime: 5 * 60 * 1000,
    refetchInterval: 10 * 60 * 1000,
  });

  const { data: pendingDCApprovalCount = 0 } = useQuery({
    queryKey: ["dc-pending-approval-count"],
    queryFn: async () => {
      try {
        const companyId = await getCompanyId();
        if (!companyId) return 0;
        const { count, error } = await (supabase as any)
          .from("delivery_challans")
          .select("id", { count: "exact", head: true })
          .eq("company_id", companyId)
          .eq("status", "pending_approval");
        if (error) return 0;
        return count ?? 0;
      } catch { return 0; }
    },
    enabled: currentRole === 'admin' || currentRole === 'finance' || currentRole === 'purchase_team',
    staleTime: 5 * 60 * 1000,
    refetchInterval: 10 * 60 * 1000,
  });

  const { data: unreadDCRejectionCount = 0 } = useQuery({
    queryKey: ["dc-unread-rejection-count"],
    queryFn: async () => {
      try {
        const companyId = await getCompanyId();
        if (!companyId) return 0;
        const { count, error } = await (supabase as any)
          .from("delivery_challans")
          .select("id", { count: "exact", head: true })
          .eq("company_id", companyId)
          .eq("status", "rejected")
          .eq("rejection_noted", false);
        if (error) return 0;
        return count ?? 0;
      } catch { return 0; }
    },
    enabled: currentRole === 'inward_team',
    staleTime: 5 * 60 * 1000,
    refetchInterval: 10 * 60 * 1000,
  });

  const companyNeedsSetup = !companySettingsData?.gstin ||
    !companySettingsData?.company_name ||
    companySettingsData.company_name === "My Company";

  // Nav arrays
  // ── Group 1: Dashboard ──
  const dashboardNav: NavItem[] = [
    { title: "Dashboard", url: "/", icon: LayoutDashboard },
    // Dashboard is visible to all roles — no allowedRoles restriction
  ];

  // ── Group 2: Procurement — POs, Vendors/Parties, reorder triggers ──
  const procurementNav: NavItem[] = [
    {
      title: "Purchase Orders",
      url: "/purchase-orders",
      icon: ShoppingCart,
      badge: (currentRole === 'admin' || currentRole === 'finance')
        ? (pendingApprovalCount > 0 ? pendingApprovalCount : undefined)
        : currentRole === 'purchase_team'
        ? (unreadRejectionCount > 0 ? unreadRejectionCount : undefined)
        : (overduePOCount && overduePOCount > 0 ? overduePOCount : undefined),
      badgeColor: (currentRole === 'admin' || currentRole === 'finance') ? "amber" as const : "red" as const,
      allowedRoles: ['admin', 'finance', 'purchase_team'],
    },
    {
      title: "DC / Job Work Order",
      url: "/delivery-challans",
      icon: Truck,
      badge: (currentRole === 'admin' || currentRole === 'finance' || currentRole === 'purchase_team')
        ? (pendingDCApprovalCount > 0 ? pendingDCApprovalCount : undefined)
        : currentRole === 'inward_team'
        ? (unreadDCRejectionCount > 0 ? unreadDCRejectionCount : openDCCount > 0 ? openDCCount : undefined)
        : (openDCCount > 0 ? openDCCount : undefined),
      badgeColor: (currentRole === 'admin' || currentRole === 'finance' || currentRole === 'purchase_team')
        ? ("amber" as const)
        : currentRole === 'inward_team' && unreadDCRejectionCount > 0
        ? ("red" as const)
        : ("amber" as const),
      allowedRoles: ['admin', 'finance', 'purchase_team', 'inward_team', 'assembly_team'],
    },
    {
      title: "Follow-Up Tracker",
      url: "/follow-up-tracker",
      icon: Phone,
      allowedRoles: ['admin', 'finance', 'purchase_team', 'inward_team'],
    },
    {
      title: "Vendor Scorecards",
      url: "/vendor-scorecards",
      icon: Star,
      allowedRoles: ['admin', 'finance', 'purchase_team'],
    },
    {
      title: "Parties",
      url: "/parties",
      icon: Users,
      allowedRoles: ['admin', 'finance', 'purchase_team'],
    },
    {
      title: "Reorder Alerts",
      url: "/reorder-intelligence",
      icon: TrendingDown,
      badge: reorderCritical > 0 ? reorderCritical : undefined,
      allowedRoles: ['admin', 'finance', 'purchase_team', 'assembly_team'],
    },
  ];

  // ── Group 3: Inward & QC ──
  const inwardQCNav: NavItem[] = [
    {
      title: "GRN",
      url: "/grn",
      icon: PackageCheck,
      badge: grnQCCount > 0 ? grnQCCount : undefined,
      badgeColor: "red" as const,
      allowedRoles: ['admin', 'finance', 'purchase_team', 'inward_team', 'qc_team'],
    },
    {
      title: "Inward Receipt Queue",
      url: "/storekeeper-queue",
      icon: PackageCheck,
      badge: awaitingStoreCount > 0 ? awaitingStoreCount : undefined,
      badgeColor: "amber" as const,
      allowedRoles: ['admin', 'finance', 'storekeeper', 'purchase_team', 'inward_team'],
    },
    {
      title: "Awaiting Goods Receipt",
      url: "/ready-to-move",
      icon: PackageCheck,
      badge: awaitingStoreCount > 0 ? awaitingStoreCount : undefined,
      badgeColor: "amber" as const,
      allowedRoles: ['admin', 'finance', 'inward_team'],
    },
    {
      title: "DC Returns",
      url: "/dc-grn",
      icon: RotateCcw,
      badge: dcReturnQCCount > 0 ? dcReturnQCCount : undefined,
      badgeColor: "amber" as const,
      allowedRoles: ['admin', 'finance', 'purchase_team', 'inward_team', 'qc_team'],
    },
  ];

  // ── Group 4: Production & Job Work — Job Cards, Assembly Orders, Job-work DCs ──
  const productionNav: NavItem[] = [
    {
      title: "Job Cards",
      url: "/job-works",
      icon: Activity,
      badge: jobCardCount > 0 ? jobCardCount : undefined,
      badgeColor: "amber" as const,
      allowedRoles: ['admin', 'finance', 'inward_team', 'qc_team', 'assembly_team'],
    },
    {
      title: "WIP Register",
      url: "/wip-register",
      icon: AlertTriangle,
      allowedRoles: ['admin', 'finance', 'qc_team', 'assembly_team'],
    },
    {
      title: "Sub-Assembly",
      url: "/sub-assembly-work-orders",
      icon: Layers,
      badge: awoStats?.sa_active && awoStats.sa_active > 0 ? awoStats.sa_active : undefined,
      badgeColor: "amber" as const,
      allowedRoles: ['admin', 'finance', 'assembly_team'],
    },
    {
      title: "Finished Goods",
      url: "/finished-good-work-orders",
      icon: Package,
      badge: awoStats?.fg_active && awoStats.fg_active > 0 ? awoStats.fg_active : undefined,
      badgeColor: "amber" as const,
      allowedRoles: ['admin', 'finance', 'qc_team', 'assembly_team'],
    },
    {
      title: "RM Conversions",
      url: "/rm-conversions",
      icon: Recycle,
      allowedRoles: ['admin', 'finance', 'purchase_team', 'inward_team', 'assembly_team'],
    },
  ];

  // ── Group 5: Inventory & Stores ──
  const inventoryNav: NavItem[] = [
    {
      title: "Stock Register",
      url: "/stock-register",
      icon: BarChart3,
      allowedRoles: ['admin', 'finance', 'purchase_team', 'inward_team', 'storekeeper', 'assembly_team'],
    },
    {
      title: "Inventory Ledger",
      url: "/inventory-ledger",
      icon: BookOpen,
      allowedRoles: ['admin', 'finance', 'purchase_team', 'inward_team', 'storekeeper'],
    },
    {
      title: "Opening Stock",
      url: "/opening-stock",
      icon: Archive,
      allowedRoles: ['admin', 'finance'],
    },
    {
      title: "Assembly Issue Queue",
      url: "/storekeeper",
      icon: PackageCheck,
      badge: pendingMIRCount > 0 ? pendingMIRCount : undefined,
      badgeColor: "amber" as const,
      allowedRoles: ['admin', 'finance', 'storekeeper'],
    },
    {
      title: "Store Locator",
      url: "/store-locator",
      icon: MapPin,
      allowedRoles: ['admin', 'finance', 'purchase_team', 'inward_team', 'storekeeper'],
    },
    {
      title: "Physical Count",
      url: "/physical-count",
      icon: ClipboardCheck,
      allowedRoles: ['admin', 'finance', 'purchase_team', 'inward_team', 'storekeeper'],
    },
    {
      title: "Count Approvals",
      url: "/physical-count/approvals",
      icon: CheckCircle,
      allowedRoles: ['admin', 'qc_team', 'purchase_team', 'inward_team', 'finance'],
    },
    {
      title: "Consumables Issue",
      url: "/consumables",
      icon: Wrench,
      allowedRoles: ['admin', 'finance', 'storekeeper'],
    },
    {
      title: "Scrap Register",
      url: "/scrap-register",
      icon: Trash2,
      allowedRoles: ['admin', 'finance', 'qc_team', 'storekeeper'],
    },
  ];

  // ── Group 6: Dispatch — Outward DCs, Invoices ──
  const dispatchNav: NavItem[] = [
    {
      title: "Ready to Dispatch",
      url: "/ready-to-dispatch",
      icon: CheckCircle,
      badge: dispatchStats?.ready_to_dispatch && dispatchStats.ready_to_dispatch > 0 ? dispatchStats.ready_to_dispatch : undefined,
      badgeColor: "amber" as const,
      allowedRoles: ['admin', 'finance', 'qc_team', 'assembly_team'],
    },
    {
      title: "Dispatch Records",
      url: "/dispatch-records",
      icon: Truck,
      allowedRoles: ['admin', 'finance', 'purchase_team', 'assembly_team'],
    },
    {
      title: "Serial Numbers",
      url: "/serial-numbers",
      icon: Hash,
      allowedRoles: ['admin', 'finance', 'qc_team', 'assembly_team'],
    },
    {
      title: "FAT Certificates",
      url: "/fat-certificates",
      icon: ClipboardCheck,
      badge: fatStats?.pending && fatStats.pending > 0 ? fatStats.pending : undefined,
      badgeColor: "amber" as const,
      allowedRoles: ['admin', 'finance', 'qc_team', 'assembly_team'],
    },
  ];

  // ── Group 7: Finance & Compliance — Receipts, GST ──
  const financeNav: NavItem[] = [
    {
      title: "GST Reports",
      url: "/gst-reports",
      icon: FileSpreadsheet,
      allowedRoles: ['admin', 'finance'],
    },
    {
      title: "Processor Invoices",
      url: "/processor-invoices",
      icon: FileText,
      allowedRoles: ['admin', 'finance'],
    },
    {
      title: "Processor Invoice Reports",
      url: "/processor-invoice-reports",
      icon: BarChart3,
      allowedRoles: ['admin', 'finance'],
    },
    {
      title: "Controls",
      url: "/controls",
      icon: ShieldCheck,
      allowedRoles: ['admin', 'finance'],
    },
    {
      title: "Trace",
      url: "/trace",
      icon: Waypoints,
      allowedRoles: ['admin', 'finance'],
    },
  ];

  // ── Group 8: Masters & Setup — Items, BOM, Settings/Danger Zone ──
  const mastersNav: NavItem[] = [
    { title: "Items", url: "/items", icon: Package },
    {
      title: "Bill of Materials",
      url: "/bill-of-materials",
      icon: GitFork,
      allowedRoles: ['admin', 'finance', 'assembly_team'],
    },
    {
      title: "Jig Master",
      url: "/jig-master",
      icon: Wrench,
      allowedRoles: ['admin', 'finance', 'assembly_team'],
    },
    {
      title: "Assets Register",
      url: "/assets-register",
      icon: Package2,
      allowedRoles: ['admin', 'finance'],
    },
    {
      title: "Settings",
      url: "/settings",
      icon: Settings,
      badge: companyNeedsSetup ? 1 : undefined,
      badgeColor: "amber" as const,
      allowedRoles: ['admin', 'finance'],
    },
  ];

  // Group items map for rail flyout
  const GROUP_ITEMS_MAP: Record<string, NavItem[]> = {
    "DASHBOARD":             dashboardNav,
    "PROCUREMENT":           procurementNav,
    "INWARD & QC":           inwardQCNav,
    "PRODUCTION & JOB WORK": productionNav,
    "INVENTORY & STORES":    inventoryNav,
    "DISPATCH":              dispatchNav,
    "FINANCE & COMPLIANCE":  financeNav,
    "MASTERS & SETUP":       mastersNav,
  };

  // New layout: the same items (icon, badge, roles) arranged by nav-layout.ts.
  const oldItemByUrl = new Map<string, NavItem>(
    Object.values(GROUP_ITEMS_MAP).flat().map((item) => [item.url, item])
  );
  const NEW_GROUP_ICONS: Record<string, React.ComponentType<any>> = {
    home: Inbox,
    purchase: ShoppingCart,
    grn: PackageCheck,
    stores: Package,
    production: Layers,
    jobwork: Truck,
    dispatch: Send,
    check: ShieldCheck,
    setup: Settings,
    more: MoreHorizontal,
  };
  const newGroups = navLayoutForRole(currentRole).map((g) => ({
    ...g,
    navItems: g.items.map((i): NavItem => {
      const old = oldItemByUrl.get(i.url);
      return {
        title: i.title,
        url: i.url,
        icon: i.url === "/" ? Inbox : old?.icon ?? FileText,
        badge: old?.badge,
        badgeColor: old?.badgeColor,
        allowedRoles: i.allowedRoles,
      };
    }),
  }));
  const isActiveNew = (url: string) => activeNavUrl(location.pathname) === url;
  const toggleNewGroup = (id: string) => setNewGroupOpen((prev) => ({ ...prev, [id]: !prev[id] }));
  const flyoutTitle = newUx ? newGroups.find((g) => g.id === hoveredGroup)?.label ?? "" : hoveredGroup;
  const flyoutItems = newUx
    ? newGroups.find((g) => g.id === hoveredGroup)?.navItems ?? []
    : filterByRole(GROUP_ITEMS_MAP[hoveredGroup ?? ""] ?? []);

  // URLs the current role is allowed to navigate to (derived from filtered nav arrays)
  const allowedUrls = new Set<string>(
    [
      ...filterByRole(dashboardNav),
      ...filterByRole(procurementNav),
      ...filterByRole(inwardQCNav),
      ...filterByRole(productionNav),
      ...filterByRole(inventoryNav),
      ...filterByRole(dispatchNav),
      ...filterByRole(financeNav),
      ...filterByRole(mastersNav),
    ].map((item) => item.url)
  );

  // Search filtering
  const searchItems = newUx
    ? ALL_SEARCH_ITEMS.map((item) => (item.url === "/" ? { ...item, title: "Work queue" } : item))
    : ALL_SEARCH_ITEMS;
  const searchResults =
    searchQuery.trim().length > 0
      ? searchItems.filter(
          (item) =>
            allowedUrls.has(item.url) &&
            item.title.toLowerCase().includes(searchQuery.toLowerCase())
        )
      : [];

  return (
    <>
      {/* ── Sidebar ── */}
      <div
        data-rail={String(railMode)}
        style={{
          width: railMode ? 52 : 240,
          minWidth: railMode ? 52 : 240,
          transition: "width 0.2s ease",
          background: "hsl(var(--sidebar-background))",
          height: "100vh",
          display: "flex",
          flexDirection: "column",
          position: "relative",
          flexShrink: 0,
          overflowX: "hidden",
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: "20px 16px",
            flexShrink: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: railMode ? "center" : "flex-start",
          }}
        >
          {!railMode && (
            <div
              style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}
              onClick={() => navigate("/")}
            >
              {/* Radial glow behind logo — matches HTML design exactly */}
              <div style={{
                position: 'absolute',
                top: '-20px',
                left: '-20px',
                width: '220px',
                height: '80px',
                background: 'radial-gradient(ellipse at 25% 50%, rgba(80, 130, 255, 0.28), transparent 65%)',
                filter: 'blur(12px)',
                pointerEvents: 'none',
                zIndex: 0,
              }} />
              <div
                className="w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0"
                style={{
                  background: "linear-gradient(135deg, #1e40af 0%, #3b82f6 100%)",
                  boxShadow: "inset 0 1px 0 rgba(255,255,255,0.15)",
                  position: 'relative',
                  zIndex: 1,
                }}
              >
                <FileText className="h-4 w-4 text-white" />
              </div>
              <span className="text-lg" style={{ letterSpacing: "-0.3px", position: 'relative', zIndex: 1 }}>
                <span style={{ color: 'white', fontWeight: 700 }}>Biz</span>
                <span style={{ color: '#60a5fa', fontWeight: 700 }}>Docs</span>
              </span>
            </div>
          )}
          {railMode && (
            <div
              className="w-8 h-8 rounded-xl flex items-center justify-center cursor-pointer flex-shrink-0"
              style={{
                background: "linear-gradient(135deg, #1e40af 0%, #3b82f6 100%)",
                boxShadow: "inset 0 1px 0 rgba(255,255,255,0.15)",
              }}
              onClick={() => navigate("/")}
            >
              <FileText className="h-4 w-4 text-white" />
            </div>
          )}
        </div>

        {/* Search bar — full mode only */}
        {!railMode && (
          <div className="px-3 pb-2 flex-shrink-0 relative" ref={searchRef}>
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-white/40 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchOpen(true);
                }}
                onFocus={() => setSearchOpen(true)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setSearchQuery("");
                    setSearchOpen(false);
                    (e.target as HTMLInputElement).blur();
                  }
                }}
                placeholder="Jump to..."
                className="w-full h-8 pl-8 pr-3 text-sm bg-white/10 border border-white/20 rounded-lg text-white placeholder:text-white/40 outline-none focus:bg-white/20 focus:border-white/40 transition-colors"
              />
            </div>
            {/* Search dropdown */}
            {searchOpen && searchQuery.trim().length > 0 && (
              <div
                className="absolute left-3 right-3 top-full mt-1 z-50 rounded-lg overflow-hidden shadow-lg"
                style={{
                  background: "hsl(var(--sidebar-background))",
                  border: "1px solid rgba(100,116,139,0.4)",
                }}
              >
                {searchResults.length === 0 ? (
                  <p className="text-xs text-slate-400 px-3 py-2.5">No pages found</p>
                ) : (
                  searchResults.map((item) => (
                    <button
                      key={item.url}
                      onClick={() => {
                        navigate(item.url);
                        setSearchQuery("");
                        setSearchOpen(false);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-300 hover:text-white hover:bg-white/10 transition-colors text-left"
                    >
                      {item.title}
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        )}

        {/* Scrollable content */}
        <div style={{ flex: 1, overflowY: "auto", overflowX: "hidden" }}>
          {railMode ? (
            /* Rail mode: one icon per group */
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                padding: "8px 0",
                gap: 2,
              }}
            >
              {(newUx ? newGroups.map((g) => g.id) : ALL_GROUP_NAMES.filter(canSeeGroup)).map((groupName) => {
                const GroupIcon = (newUx ? NEW_GROUP_ICONS[groupName] : GROUP_ICONS[groupName]) ?? LayoutDashboard;
                const active = newUx ? activeNavGroup(location.pathname) === groupName : isGroupActive(groupName);
                const hovered = hoveredGroup === groupName;
                return (
                  <div
                    key={groupName}
                    style={{
                      width: 52,
                      height: 44,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      cursor: "pointer",
                      borderRadius: 8,
                      background: active
                        ? "rgba(30,58,138,0.5)"
                        : hovered
                        ? "rgba(255,255,255,0.1)"
                        : "transparent",
                      color: active || hovered ? "#ffffff" : "hsl(var(--sidebar-muted))",
                      transition: "background 0.15s, color 0.15s",
                    }}
                    onMouseEnter={(e) => handleGroupEnter(groupName, e)}
                    onMouseLeave={handleGroupLeave}
                    title={newUx ? newGroups.find((g) => g.id === groupName)?.label : groupName}
                  >
                    <GroupIcon style={{ width: 18, height: 18 }} />
                  </div>
                );
              })}
            </div>
          ) : (
            /* Full mode: collapsible nav groups */
            newUx ? (
            <div data-testid="nav-new-layout">
              {newGroups.map((g) => (
                <NavGroup
                  key={g.id}
                  label={g.label}
                  step={g.step}
                  separated={g.id === "more"}
                  items={g.navItems}
                  isActiveFn={isActiveNew}
                  open={!!newGroupOpen[g.id]}
                  onToggle={() => toggleNewGroup(g.id)}
                />
              ))}
            </div>
            ) : (
            <div>
              {canSeeGroup("DASHBOARD") && (
                <NavGroup
                  label="DASHBOARD"
                  items={filterByRole(dashboardNav)}
                  isActiveFn={isActive}
                  open={groupOpen["DASHBOARD"]}
                  onToggle={() => toggleGroup("DASHBOARD")}
                />
              )}
              {canSeeGroup("PROCUREMENT") && (
                <NavGroup
                  label="PROCUREMENT"
                  items={filterByRole(procurementNav)}
                  isActiveFn={isActive}
                  open={groupOpen["PROCUREMENT"]}
                  onToggle={() => toggleGroup("PROCUREMENT")}
                />
              )}
              {canSeeGroup("INWARD & QC") && (
                <NavGroup
                  label="INWARD & QC"
                  items={filterByRole(inwardQCNav)}
                  isActiveFn={isActive}
                  open={groupOpen["INWARD & QC"]}
                  onToggle={() => toggleGroup("INWARD & QC")}
                />
              )}
              {canSeeGroup("PRODUCTION & JOB WORK") && (
                <NavGroup
                  label="PRODUCTION & JOB WORK"
                  items={filterByRole(productionNav)}
                  isActiveFn={isActive}
                  open={groupOpen["PRODUCTION & JOB WORK"]}
                  onToggle={() => toggleGroup("PRODUCTION & JOB WORK")}
                />
              )}
              {canSeeGroup("INVENTORY & STORES") && (
                <NavGroup
                  label="INVENTORY & STORES"
                  items={filterByRole(inventoryNav)}
                  isActiveFn={isActive}
                  open={groupOpen["INVENTORY & STORES"]}
                  onToggle={() => toggleGroup("INVENTORY & STORES")}
                />
              )}
              {canSeeGroup("DISPATCH") && (
                <NavGroup
                  label="DISPATCH"
                  items={filterByRole(dispatchNav)}
                  isActiveFn={isActive}
                  open={groupOpen["DISPATCH"]}
                  onToggle={() => toggleGroup("DISPATCH")}
                />
              )}
              {canSeeGroup("FINANCE & COMPLIANCE") && (
                <NavGroup
                  label="FINANCE & COMPLIANCE"
                  items={filterByRole(financeNav)}
                  isActiveFn={isActive}
                  open={groupOpen["FINANCE & COMPLIANCE"]}
                  onToggle={() => toggleGroup("FINANCE & COMPLIANCE")}
                />
              )}
              {canSeeGroup("MASTERS & SETUP") && (
                <NavGroup
                  label="MASTERS & SETUP"
                  items={filterByRole(mastersNav)}
                  isActiveFn={isActive}
                  open={groupOpen["MASTERS & SETUP"]}
                  onToggle={() => toggleGroup("MASTERS & SETUP")}
                />
              )}
            </div>
            )
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            padding: "12px 16px",
            flexShrink: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: railMode ? "center" : "space-between",
            borderTop: "1px solid rgba(100,116,139,0.15)",
          }}
        >
          {!railMode && (
            <p className="text-slate-500 text-xs font-mono">
              {(() => {
                const fyRaw = companySettingsData?.fy_year;
                if (fyRaw && fyRaw.length === 4) return `FY ${fyRaw.slice(0, 2)}-${fyRaw.slice(2, 4)}`;
                const now = new Date();
                const y = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
                return `FY ${String(y).slice(2)}-${String(y + 1).slice(2)}`;
              })()}
            </p>
          )}
          <button
            onClick={toggleRailMode}
            title={railMode ? "Expand sidebar" : "Switch to icon rail"}
            className="flex items-center justify-center h-7 w-7 rounded-md text-slate-500 hover:text-slate-300 hover:bg-white/10 transition-colors"
          >
            {railMode ? (
              <PanelLeft className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
        </div>
      </div>

      {/* Rail mode flyout — rendered into document.body via portal */}
      {railMode &&
        hoveredGroup &&
        createPortal(
          <div
            style={{
              position: "fixed",
              left: 52,
              top: flyoutY,
              zIndex: 9999,
              minWidth: 210,
              maxHeight: "70vh",
              overflowY: "auto",
              background: "hsl(var(--sidebar-background))",
              border: "1px solid rgba(100,116,139,0.5)",
              borderRadius: "0 12px 12px 0",
              boxShadow: "0 8px 32px rgba(0,0,0,0.5)",
            }}
            onMouseEnter={handleFlyoutEnter}
            onMouseLeave={handleFlyoutLeave}
          >
            <p
              style={{
                fontSize: 10,
                textTransform: "uppercase",
                letterSpacing: "0.1em",
                fontWeight: 600,
                padding: "12px 12px 6px",
                color: "hsl(var(--sidebar-muted))",
                borderBottom: "1px solid rgba(100,116,139,0.3)",
              }}
            >
              {flyoutTitle}
            </p>
            <div style={{ padding: "4px 0" }}>
              {flyoutItems.map((item) => (
                <NavLink
                  key={item.url}
                  to={item.url}
                  end={item.url === "/"}
                  onClick={() => setHoveredGroup(null)}
                  className="flex items-center gap-2.5 px-3 py-2 text-sm text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
                  activeClassName="text-white bg-blue-900/50"
                >
                  <item.icon className="h-4 w-4 shrink-0" />
                  <span className="flex-1">{item.title}</span>
                  {item.badge != null && item.badge > 0 && (
                    <span
                      className={
                        item.badgeColor === "amber"
                          ? "bg-amber-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full leading-none"
                          : "bg-red-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full leading-none"
                      }
                    >
                      {item.badge}
                    </span>
                  )}
                </NavLink>
              ))}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
