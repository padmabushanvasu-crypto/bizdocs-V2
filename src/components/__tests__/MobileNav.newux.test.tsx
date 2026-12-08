import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

let role = "admin";
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ role }) }));

import { MobileNav } from "@/components/MobileNav";

const draw = (url = "/") => render(<MemoryRouter initialEntries={[url]}><MobileNav /></MemoryRouter>);
const tabLabels = () => [...document.querySelectorAll("nav a")].map((a) => a.textContent);

describe("MobileNav — new layout", () => {
  beforeEach(() => {
    localStorage.clear();
    role = "admin";
  });

  it("is the old bar when the new layout is turned off", () => {
    localStorage.setItem("bizdocs_flag_newux", "off");
    draw();
    expect(tabLabels()).toEqual(["Home", "Work Orders", "Invoices", "Items"]);
    expect(screen.getByRole("button", { name: "More" })).toBeInTheDocument();
  });

  it("by default shows daily pages and the flow-order menu with More modules folded", () => {
    draw();
    expect(tabLabels()).toEqual(["Home", "GRN", "DC", "Stock"]);
    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    const menu = screen.getByTestId("mobile-nav-new-layout");
    const more = within(menu).getByRole("button", { name: /More modules/ });
    expect(more).toHaveAttribute("aria-expanded", "false");
    expect(within(menu).queryByText("Jig Master")).toBeNull();
    fireEvent.click(more);
    expect(within(menu).getByRole("link", { name: "Jig Master" })).toHaveAttribute("href", "/jig-master");
    expect(within(menu).getByRole("link", { name: "Reorder Alerts" })).toBeInTheDocument();
  });

  it("shows only the tabs and pages the role can open", () => {
    role = "storekeeper";
    localStorage.setItem("bizdocs_flag_newux", "on");
    draw();
    expect(tabLabels()).toEqual(["Home", "Stock"]);
    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    const menu = screen.getByTestId("mobile-nav-new-layout");
    expect(within(menu).queryByText("Purchase Orders")).toBeNull();
    expect(within(menu).getByText("Inward Receipt Queue")).toBeInTheDocument();
  });
});
