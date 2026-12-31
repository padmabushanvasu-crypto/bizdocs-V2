import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { createFakeSupabase, hasCall, WRITE_METHODS } from "@/test/fake-supabase";

const COMPANY = "company-1";
const alert = (id: string, procurement_category: string[]) => ({
  id, company_id: COMPANY, item_code: id, description: `NAME ${id}`, item_type: "component",
  min_stock: 50, stock_free: 12, effective_stock: 12, shortage: 38, on_order_qty: 0, net_shortage: 38,
  severity: "low", suggested_reorder_qty: 68, procurement_category,
});
const DATA: Record<string, unknown[]> = {
  stock_alerts: [alert("P-1", ["DP"]), alert("P-2", [])],
  items: [{ id: "sa", item_code: "SA-A", description: "SA-A", item_type: "sub_assembly" }],
  bom_lines: [{ parent_item_id: "sa", child_item_id: "P-1" }, { parent_item_id: "sa", child_item_id: "P-2" }],
};

const h = vi.hoisted(() => ({ toast: vi.fn(), download: vi.fn(), flat: vi.fn(), build: vi.fn() }));
let fake = createFakeSupabase(() => ({ data: [] }));
let bomError: { message: string } | null = null;

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (t: string) => fake.client.from(t),
    rpc: (n: string) => fake.client.rpc(n),
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
  },
}));
vi.mock("@/lib/auth-helpers", () => ({ getCompanyId: vi.fn(async () => COMPANY) }));
vi.mock("@/lib/settings-api", () => ({ fetchCompanySettings: async () => ({ company_name: "Test Co" }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("@sentry/react", () => ({ captureException: vi.fn() }));
vi.mock("@/lib/export-utils", async (orig) => {
  const real = await orig<typeof import("@/lib/export-utils")>();
  h.build.mockImplementation(real.buildReorderGroupedWorkbook);
  return { ...real, exportToExcel: h.flat, downloadWorkbook: h.download, buildReorderGroupedWorkbook: h.build };
});

import { StockAlertsBoard } from "@/components/StockAlertsBoard";

const openMenu = async () => {
  await screen.findByText("NAME P-1");
  fireEvent.keyDown(screen.getByRole("button", { name: "Export" }), { key: "Enter" });
  await screen.findByRole("menu");
};
const GROUPED = "Current view, grouped by sub-assembly";

describe("StockAlertsBoard — grouped export", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    bomError = null;
    fake = createFakeSupabase((q) =>
      q.table === "bom_lines" && bomError ? { data: null, error: bomError } : { data: DATA[q.table] ?? [] });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter><StockAlertsBoard companyId={COMPANY} fullHeight /></MemoryRouter>
      </QueryClientProvider>,
    );
  });

  it("exports only the filtered rows, reads the BOM by company, writes nothing", async () => {
    await screen.findByText("NAME P-1");
    fireEvent.click(within(screen.getByRole("group", { name: "Filter by category" })).getByRole("button", { name: /Direct Purchase/ }));
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: GROUPED }));
    await waitFor(() => expect(h.download).toHaveBeenCalledTimes(1));
    expect(h.build.mock.calls[0][0]).toMatchObject([{ group: "SA-A", item_code: "P-1", shortage: 38, suggested_order: 68 }]);
    expect(h.build.mock.calls[0][0]).toHaveLength(1);
    expect(h.flat).not.toHaveBeenCalled();
    const bom = fake.queries.find((q) => q.table === "bom_lines")!;
    expect(bom.calls).toContainEqual({ method: "eq", args: ["company_id", COMPANY] });
    for (const q of fake.queries) for (const m of WRITE_METHODS) expect(hasCall(q, m)).toBe(false);
  });

  it("shows the error and downloads nothing when the BOM cannot be read", async () => {
    bomError = { message: "boom" };
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: GROUPED }));
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Export failed", description: "boom" })));
    expect(h.download).not.toHaveBeenCalled();
  });

  it("leaves the existing flat export as it was", async () => {
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "All (below min)" }));
    const [data, columns, file, sheet] = h.flat.mock.calls[0];
    expect(data).toHaveLength(2);
    expect(columns.map((c: { label: string }) => c.label)).toEqual([
      "Item Code", "Item Name", "Type", "Category", "Severity", "Current Stock", "Min Stock", "Aimed Qty",
      "Shortage", "Suggested Reorder", "On Order", "Status", "PO No.",
    ]);
    expect(file).toMatch(/^Reorder_All_\d{4}-\d\d-\d\d\.xlsx$/);
    expect(sheet).toBe("Reorder Alerts");
    expect(fake.queries.some((q) => q.table === "bom_lines")).toBe(false);
  });
});
