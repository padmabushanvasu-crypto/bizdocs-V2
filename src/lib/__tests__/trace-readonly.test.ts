import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Guard: Trace only reads and links to existing pages.

const FILES = ["src/lib/trace-api.ts", "src/pages/Trace.tsx"];
const FORBIDDEN = [/\.insert\s*\(/, /\.update\s*\(/, /\.delete\s*\(/, /\.upsert\s*\(/, /\.rpc\s*\(/];
const ALLOWED_READS = [
  "grns", "grn_line_items", "delivery_challans", "dc_line_items", "items",
  "dc_grn_allocations", "rm_conversion_grn_allocations", "awo_grn_allocations", "job_card_grn_allocations",
  "v_grn_line_next_action", "v_dc_line_return_position", "awo_line_items", "assembly_work_orders", "job_cards",
];

const read = (file: string) => readFileSync(resolve(process.cwd(), file), "utf-8");

describe("Trace is read-only", () => {
  for (const file of FILES) {
    it(`${file} contains no write or RPC call`, () => {
      const source = read(file);
      for (const pattern of FORBIDDEN) expect(pattern.test(source), `${file} matches ${pattern}`).toBe(false);
    });
  }

  it("trace-api.ts names only the listed tables and views", () => {
    const source = read("src/lib/trace-api.ts");
    const named = [
      ...[...source.matchAll(/\.from\(\s*"([^"]+)"\s*\)/g)].map((m) => m[1]),
      ...[...source.matchAll(/byIds<[^>]+>\(\s*"[^"]*",\s*"([^"]+)"/g)].map((m) => m[1]),
    ];
    expect(named.length).toBeGreaterThan(10);
    for (const t of named) expect(ALLOWED_READS, `unexpected read of ${t}`).toContain(t);
  });

  it("the page never talks to the database client directly", () => {
    expect(/integrations\/supabase/.test(read("src/pages/Trace.tsx"))).toBe(false);
  });
});
