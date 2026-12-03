import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Guard: Controls only reads. It must never post, reconcile, or run a check.

const FILES = ["src/lib/controls-api.ts", "src/pages/Controls.tsx"];
const FORBIDDEN = [/\.insert\s*\(/, /\.update\s*\(/, /\.delete\s*\(/, /\.upsert\s*\(/, /\.rpc\s*\(/, /rpc_run_stock_drift_check/, /rpc_reconcile/];
const ALLOWED_READS = ["stock_drift_runs", "v_stock_pending_verification", "v_dc_ledger_drift", "v_sale_reconciliation", "delivery_challans"];

const read = (file: string) => readFileSync(resolve(process.cwd(), file), "utf-8");

describe("Controls is read-only", () => {
  for (const file of FILES) {
    it(`${file} contains no write, RPC or reconciler call`, () => {
      const source = read(file);
      for (const pattern of FORBIDDEN) expect(pattern.test(source), `${file} matches ${pattern}`).toBe(false);
    });
  }

  it("controls-api.ts reads only the listed tables and views", () => {
    const tables = [...read("src/lib/controls-api.ts").matchAll(/\.from\(\s*"([^"]+)"\s*\)/g)].map((m) => m[1]);
    expect(tables.length).toBeGreaterThan(0);
    for (const t of tables) expect(ALLOWED_READS, `unexpected read of ${t}`).toContain(t);
  });

  it("the page never talks to the database client directly", () => {
    expect(/integrations\/supabase/.test(read("src/pages/Controls.tsx"))).toBe(false);
  });
});
