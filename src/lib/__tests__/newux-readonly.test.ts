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
});
