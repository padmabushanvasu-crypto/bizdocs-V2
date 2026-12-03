import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Guard: the Item flow feature is display-only. If anyone later adds a write
// to one of these files, this test fails before it can reach production.

const FILES = [
  "src/lib/feature-flags.ts",
  "src/lib/paged-read.ts",
  "src/lib/item-flow.ts",
  "src/lib/item-flow-api.ts",
  "src/components/ItemFlowTrack.tsx",
  "src/components/ItemFlowPanel.tsx",
  "src/components/ItemFlowBody.tsx",
  "src/pages/ItemFlowPage.tsx",
];

const FORBIDDEN = [/\.insert\s*\(/, /\.update\s*\(/, /\.delete\s*\(/, /\.upsert\s*\(/, /\.rpc\s*\(/];

const ALLOWED_READS = [
  "bom_processing_routes",
  "items",
  "delivery_challans",
  "dc_line_items",
  "v_dc_line_return_position",
  "stock_alerts",
];

const read = (file: string) => readFileSync(resolve(process.cwd(), file), "utf-8");

describe("Item flow is read-only", () => {
  for (const file of FILES) {
    it(`${file} contains no write or RPC call`, () => {
      const source = read(file);
      for (const pattern of FORBIDDEN) expect(pattern.test(source), `${file} matches ${pattern}`).toBe(false);
    });
  }

  it("item-flow-api.ts reads only the listed tables and views", () => {
    const source = read("src/lib/item-flow-api.ts");
    const tables = [...source.matchAll(/\.from\(\s*"([^"]+)"\s*\)/g)].map((m) => m[1]);
    expect(tables.length).toBeGreaterThan(0);
    for (const t of tables) expect(ALLOWED_READS, `unexpected read of ${t}`).toContain(t);
  });

  it("the pure model and the display components never touch the database client", () => {
    for (const file of ["src/lib/item-flow.ts", "src/lib/paged-read.ts", "src/components/ItemFlowTrack.tsx", "src/components/ItemFlowPanel.tsx", "src/components/ItemFlowBody.tsx", "src/lib/feature-flags.ts"]) {
      const source = read(file);
      expect(/integrations\/supabase|supabase-js|from\s+["']@\/lib\/item-flow-api["']/.test(source), file).toBe(false);
    }
  });
});
