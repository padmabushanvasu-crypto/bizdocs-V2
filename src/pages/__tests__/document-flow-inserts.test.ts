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
      // newUx only guards the new blocks. Nothing else on the page depends on it.
      expect(src.match(/\bnewUx\b/g) ?? []).toHaveLength(type === "dc" ? 3 : 2);
      const block = new RegExp(
        String.raw`\{newUx && id && \(\s*<div className="no-print print:hidden">\s*<SafePanel name="document flow">\s*<DocumentFlowPanel type="${type}" id=\{id\} status=\{[^}]+\} docNumber=\{[\w.]+\} nextStep=\{\w+NextStep\} refreshKey=\{\w+LoadedAt\} />\s*</SafePanel>\s*</div>\s*\)\}`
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

describe("Next step on the PO, GRN and DC pages", () => {
  const nextStepBlock = (src: string, name: string) => {
    const start = src.indexOf(`const ${name}: NextStep | null =`);
    expect(start, `${name} defined`).toBeGreaterThan(0);
    return src.slice(start, src.indexOf(";\n", start));
  };

  it("PO: only the page's own approve, issue and record-receipt actions", () => {
    const block = nextStepBlock(read("src/pages/PurchaseOrderDetail.tsx"), "poNextStep");
    const handlers = [...block.matchAll(/onClick: \(\) => (\w+)\.mutate\(\)/g)].map((m) => m[1]);
    expect([...new Set(handlers)].sort()).toEqual(["approveMutation", "createGrnMutation", "issueMutation"]);
  });

  it("DC: only the page's own approve, issue and record-return actions", () => {
    const block = nextStepBlock(read("src/pages/DeliveryChallanDetail.tsx"), "dcNextStep");
    const handlers = [...block.matchAll(/onClick: (?:\(\) => )?(\w+)/g)].map((m) => m[1]);
    expect([...new Set(handlers)].sort()).toEqual(["approveMutation", "createGrnMutation", "handleIssue"]);
  });

  it("GRN: only scrolls to a stage or opens the Inward Receipt Queue; it saves nothing", () => {
    const block = nextStepBlock(read("src/pages/GRNDetail.tsx"), "grnNextStep");
    expect(block).not.toMatch(/mutate|save|rpc|supabase/i);
    expect([...block.matchAll(/goToStage\("([\w-]+)"\)/g)].map((m) => m[1])).toEqual(["grn-stage-1", "grn-stage-2"]);
    expect(block).toContain('navigate("/storekeeper-queue")');
    const src = read("src/pages/GRNDetail.tsx");
    expect(src).toContain('id="grn-stage-1"');
    expect(src).toContain('id="grn-stage-2"');
  });
});

describe("Refusal box on the DC page", () => {
  it("is guarded by the switch, inside SafePanel, and the issue handler only records the message", () => {
    const src = read("src/pages/DeliveryChallanDetail.tsx");
    expect(/\{newUx && stockRefusal && \(\s*<SafePanel name="stock refusal">\s*<DcStockRefusal/.test(src)).toBe(true);
    const onError = src.slice(src.indexOf("onError: async (err: any) => {", src.indexOf("const issueMutation")));
    expect(onError.split("\n")[1].trim()).toBe("setStockRefusal(refusedItemCode(err?.message) ? err.message : null);");
    // The existing toast is still shown for every refusal.
    expect(onError).toContain('toast({ title: "Error", description: err.message, variant: "destructive" });');
  });
});
