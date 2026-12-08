import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { createFakeSupabase } from "@/test/fake-supabase";

// The sidebar must look exactly as before unless this browser has the new
// layout on. With it on: flow order, More modules folded, same pages per role.

let role = "admin";
const fake = createFakeSupabase(() => ({ data: [], count: 0 }));

vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: (t: string) => fake.client.from(t), rpc: (n: string) => fake.client.rpc(n) } }));
vi.mock("@/lib/auth-helpers", () => ({ getCompanyId: vi.fn(async () => "company-1") }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ role }) }));
vi.mock("@/lib/fat-api", () => ({ fetchFatStats: vi.fn(async () => ({ pending: 0 })) }));
vi.mock("@/lib/settings-api", () => ({ fetchCompanySettings: vi.fn(async () => ({ gstin: "X", company_name: "Test Co" })) }));
vi.mock("@/lib/production-api", () => ({ fetchAwoStats: vi.fn(async () => ({ pending_materials: 0, in_progress: 0 })) }));
vi.mock("@/lib/grn-api", () => ({ fetchAwaitingStoreCount: vi.fn(async () => 0) }));
vi.mock("@/lib/dispatch-api", () => ({ fetchDispatchStats: vi.fn(async () => ({ ready_to_dispatch: 0 })) }));

import { AppSidebar } from "@/components/AppSidebar";

function draw(url = "/") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <TooltipProvider>
          <SidebarProvider>
            <AppSidebar />
          </SidebarProvider>
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const labels = () => [...document.querySelectorAll('[data-sidebar="group-label"]')].map((n) => n.textContent?.replace(/\s+/g, " ").trim());

describe("AppSidebar — new layout", () => {
  beforeEach(() => {
    localStorage.clear();
    role = "admin";
  });

  it("is the old menu when the new layout is turned off", () => {
    localStorage.setItem("bizdocs_flag_newux", "off");
    draw();
    expect(labels()).toEqual([
      "DASHBOARD", "PROCUREMENT", "INWARD & QC", "PRODUCTION & JOB WORK", "INVENTORY & STORES", "DISPATCH", "FINANCE & COMPLIANCE", "MASTERS & SETUP",
    ]);
    expect(screen.queryByTestId("nav-new-layout")).toBeNull();
    expect(screen.getByText("Dashboard")).toBeInTheDocument();
  });

  it("by default follows the flow and keeps More modules folded", () => {
    draw();
    expect(labels()).toEqual([
      "Home", "1Purchase", "2GRN and QC", "3Stores", "4Production", "5Job work", "6Dispatch", "Check", "Masters and setup", "More modules(9)",
    ]);
    expect(screen.getByRole("link", { name: /Work queue/ })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: /Reorder Alerts/ })).toBeInTheDocument();
    // Folded: the nine pages are in the page but not shown.
    const more = screen.getByRole("button", { name: /More modules/ });
    expect(more).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: /Jig Master/ })).toHaveAttribute("href", "/jig-master");
  });

  it("remembers a folded or opened group", () => {
    localStorage.setItem("bizdocs_flag_newux", "on");
    const first = draw();
    fireEvent.click(screen.getByRole("button", { name: /More modules/ }));
    fireEvent.click(screen.getByRole("button", { name: /Stores/ }));
    first.unmount();
    draw();
    expect(screen.getByRole("button", { name: /More modules/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: /Stores/ })).toHaveAttribute("aria-expanded", "false");
  });

  it("opens More modules when the current page is in it", () => {
    localStorage.setItem("bizdocs_flag_newux", "on");
    draw("/jig-master");
    expect(screen.getByRole("button", { name: /More modules/ })).toHaveAttribute("aria-expanded", "true");
  });

  it("a storekeeper sees only their own pages", () => {
    role = "storekeeper";
    localStorage.setItem("bizdocs_flag_newux", "on");
    draw();
    expect(labels()).toEqual(["Home", "2GRN and QC", "3Stores", "Masters and setup", "More modules(2)"]);
    const nav = screen.getByTestId("nav-new-layout");
    expect(within(nav).queryByText("Purchase Orders")).toBeNull();
    expect(within(nav).getByText("Inward Receipt Queue")).toBeInTheDocument();
  });

  it("the Inward Receipt Queue is not marked as the Assembly Issue Queue", () => {
    role = "storekeeper";
    localStorage.setItem("bizdocs_flag_newux", "on");
    draw("/storekeeper-queue");
    const current = [...document.querySelectorAll('[data-active="true"]')].map((n) => n.textContent);
    expect(current).toEqual(["Inward Receipt Queue"]);
  });
});
