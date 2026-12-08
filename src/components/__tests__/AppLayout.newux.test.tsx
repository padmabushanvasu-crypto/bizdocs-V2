import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

// The app shell must look exactly as before unless this browser has the new
// layout switch on. Heavy children are stubbed; only the shell is under test.

vi.mock("@/components/AppSidebar", () => ({ AppSidebar: () => <div>sidebar</div> }));
vi.mock("@/components/MobileNav", () => ({ MobileNav: () => <div>mobile-nav</div> }));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => <div>bell</div> }));
vi.mock("@/components/GlobalSearch", () => ({ GlobalSearch: () => null, OPEN_GLOBAL_SEARCH_EVENT: "open-search" }));
vi.mock("@/components/ChangePasswordDialog", () => ({ ChangePasswordDialog: () => null }));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { email: "a@b.c" }, profile: { full_name: "Test User" }, signOut: vi.fn(), role: "admin" }),
}));
vi.mock("@/hooks/useTheme", () => ({ useTheme: () => ({ theme: "light", toggleTheme: vi.fn() }) }));

import { AppLayout } from "@/components/AppLayout";

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="/grn/:id" element={<h1>GRN page</h1>} />
          <Route path="/grn" element={<h1>GRN list</h1>} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}

describe("AppLayout — new layout switch", () => {
  beforeEach(() => localStorage.clear());

  it("shows no breadcrumb bar when the new layout is turned off", () => {
    localStorage.setItem("bizdocs_flag_newux", "off");
    renderAt("/grn/abc");
    expect(screen.getByText("GRN page")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "breadcrumb" })).toBeNull();
  });

  it("shows the breadcrumb bar by default", () => {
    renderAt("/grn/abc");
    const nav = screen.getByRole("navigation", { name: "breadcrumb" });
    expect(nav.textContent).toContain("Home");
    expect(nav.textContent).toContain("GRN");
    expect(nav.textContent).toContain("Details");
    expect(screen.getByText("GRN page")).toBeInTheDocument();
  });

  it("the switch can be turned on and off from the address on any page", () => {
    const first = renderAt("/grn?newux=on");
    expect(screen.getByRole("navigation", { name: "breadcrumb" })).toBeInTheDocument();
    first.unmount();
    renderAt("/grn?newux=off");
    expect(screen.queryByRole("navigation", { name: "breadcrumb" })).toBeNull();
    expect(localStorage.getItem("bizdocs_flag_newux")).toBe("off");
  });

  it("item flow alone does not turn the breadcrumb bar on", () => {
    localStorage.setItem("bizdocs_flag_newux", "off");
    localStorage.setItem("bizdocs_flag_itemflow", "on");
    renderAt("/grn");
    expect(screen.queryByRole("navigation", { name: "breadcrumb" })).toBeNull();
  });
});
