import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// The PO, GRN and DC pages are daily screens. The Document flow panel must be
// the only thing the new layout adds to them, must be off unless the switch is
// on, and must sit inside SafePanel so it can never take the page down.

const PAGES: { file: string; type: string }[] = [
  { file: "src/pages/PurchaseOrderDetail.tsx", type: "po" },
  { file: "src/pages/GRNDetail.tsx", type: "grn" },
  { file: "src/pages/DeliveryChallanDetail.tsx", type: "dc" },
];

const read = (file: string) => readFileSync(resolve(process.cwd(), file), "utf-8");

describe("Document flow panel on the PO, GRN and DC pages", () => {
  for (const { file, type } of PAGES) {
    it(`${file}: one panel, behind the switch, inside SafePanel, hidden in print`, () => {
      const src = read(file);
      expect(src.match(/<DocumentFlowPanel\b/g) ?? []).toHaveLength(1);
      expect(src.match(/useFeatureFlag\("newux"\)/g) ?? []).toHaveLength(1);
      // newUx is used once: to guard the panel. Nothing else on the page depends on it.
      expect(src.match(/\bnewUx\b/g) ?? []).toHaveLength(2);
      const block = new RegExp(
        String.raw`\{newUx && id && \(\s*<div className="no-print print:hidden">\s*<SafePanel name="document flow">\s*<DocumentFlowPanel type="${type}" id=\{id\} status=\{[^}]+\} refreshKey=\{\w+LoadedAt\} />\s*</SafePanel>\s*</div>\s*\)\}`
      );
      expect(block.test(src), "panel must be guarded exactly as written").toBe(true);
    });
  }
});

describe("\"Where these items are now\" on the DC form", () => {
  it("one card, behind the switch, inside SafePanel; nothing else on the form depends on the switch", () => {
    const src = read("src/pages/DeliveryChallanForm.tsx");
    expect(src.match(/<DcItemsWherePanel\b/g) ?? []).toHaveLength(1);
    expect(src.match(/useFeatureFlag\("newux"\)/g) ?? []).toHaveLength(1);
    expect(src.match(/\bnewUx\b/g) ?? []).toHaveLength(2);
    const block = /\{newUx && \(\s*<SafePanel name="where these items are">\s*<DcItemsWherePanel itemIds=\{lineItems\.map\(\(li, i\) => li\.item_id \?\? itemIdByIndex\.get\(i\) \?\? null\)\} \/>\s*<\/SafePanel>\s*\)\}/;
    expect(block.test(src), "card must be guarded exactly as written").toBe(true);
    // The card is given item ids only: no setter, no handler, nothing it could change.
    const call = src.slice(src.indexOf("<DcItemsWherePanel"), src.indexOf("/>", src.indexOf("<DcItemsWherePanel")));
    expect(/set[A-Z]|on[A-Z]\w*=/.test(call)).toBe(false);
  });
});
