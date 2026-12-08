import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Guard: everything the new layout adds is display-only. If a write or an RPC
// call is ever added to one of these files, this test fails before it can
// reach production. Files marked "display" must not touch the database at all.

const FILES: { file: string; display: boolean }[] = [
  { file: "src/hooks/useFeatureFlag.ts", display: true },
  { file: "src/components/SafePanel.tsx", display: true },
  { file: "src/components/StatusChip.tsx", display: true },
  { file: "src/lib/route-labels.ts", display: true },
  { file: "src/components/AppBreadcrumbs.tsx", display: true },
  { file: "src/components/StockAlertsFlowView.tsx", display: true },
  { file: "src/lib/document-flow-api.ts", display: false },
  { file: "src/components/DocumentFlowPanel.tsx", display: true },
  { file: "src/components/DocumentFlowView.tsx", display: true },
  { file: "src/components/DcItemsWherePanel.tsx", display: true },
  { file: "src/lib/work-queue-api.ts", display: false },
  { file: "src/components/WorkQueueTable.tsx", display: true },
  { file: "src/components/DcStockRefusal.tsx", display: true },
  { file: "src/lib/nav-layout.ts", display: true },
  { file: "src/pages/WorkQueue.tsx", display: true },
  { file: "src/pages/HomeRoute.tsx", display: true },
];

const FORBIDDEN = [/\.insert\s*\(/, /\.update\s*\(/, /\.delete\s*\(/, /\.upsert\s*\(/, /\.rpc\s*\(/];

const read = (file: string) => readFileSync(resolve(process.cwd(), file), "utf-8");

describe("The new layout is read-only", () => {
  for (const { file, display } of FILES) {
    it(`${file} contains no write or RPC call`, () => {
      const source = read(file);
      for (const pattern of FORBIDDEN) expect(pattern.test(source), `${file} matches ${pattern}`).toBe(false);
    });
    if (display) {
      it(`${file} does not touch the database`, () => {
        const source = read(file);
        expect(/integrations\/supabase/.test(source), `${file} imports supabase`).toBe(false);
        expect(/useMutation/.test(source), `${file} uses a mutation`).toBe(false);
      });
    }
  }

  it("work-queue-api.ts reads only the listed tables", () => {
    const source = read("src/lib/work-queue-api.ts");
    const tables = [...source.matchAll(/\.from\(\s*["'`]([a-z_]+)["'`]/g)].map((m) => m[1]);
    expect([...new Set(tables)].sort()).toEqual(["assembly_work_orders", "delivery_challans", "items", "purchase_orders", "stock_alerts"]);
  });

  it("document-flow-api.ts reads only the listed tables", () => {
    const source = read("src/lib/document-flow-api.ts");
    const tables = [...source.matchAll(/\.from\(\s*["'`]([a-z_]+)["'`]/g)].map((m) => m[1]);
    const viaConfig = [...source.matchAll(/lineTable:\s*"([a-z_]+)"/g)].map((m) => m[1]);
    expect([...new Set([...tables, ...viaConfig])].sort()).toEqual(["dc_line_items", "grn_line_items", "grns", "items", "stock_ledger"]);
    // Balances come only from v_stock_ledger / v_stock_current, never from here.
    expect(/balance_qty/.test(source.replace(/\/\/.*$/gm, ""))).toBe(false);
  });
});
