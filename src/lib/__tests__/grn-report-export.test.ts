import { describe, it, expect, vi } from "vitest";

const written: { wb: any; filename: string }[] = [];

vi.mock("xlsx-js-style", async () => {
  const actual: any = await vi.importActual("xlsx-js-style");
  const writeFile = (wb: any, filename: string) => {
    written.push({ wb, filename });
  };
  const real: any = actual.default ?? actual;
  return { ...real, ...actual, utils: actual.utils ?? real.utils, default: { ...real, writeFile }, writeFile };
});

import * as XLSX from "xlsx-js-style";
import { exportGRNReport } from "@/lib/export-utils";

describe("exportGRNReport line sheet", () => {
  it("exports received_qty (not the always-0 received_now) plus date, linked doc and invoice", () => {
    written.length = 0;
    exportGRNReport(
      [
        {
          inward_sl_no: 1,
          grn_number: "GRN-1",
          grn_date: "2026-12-01",
          grn_type: "dc_grn",
          linked_dc_number: "DC-7",
          vendor_invoice_number: "INV-9",
          vendor_name: "V",
          line_items: [
            { description: "Bolt", received_now: 0, received_qty: 181, accepted_qty: 181, rejected_qty: 0 },
          ],
        },
      ],
      true,
      "2026-12-01",
      "2026-12-31"
    );
    const wb = written[0].wb;
    const ws = wb.Sheets["GRN Line Items"];
    const rows: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false });
    const header = rows[0].map(String);
    expect(header).toEqual(expect.arrayContaining(["GRN Date", "Linked PO / DC", "Vendor Invoice"]));
    const data = rows[1];
    expect(data[header.indexOf("Received")]).toBe("181");
    expect(data[header.indexOf("Linked PO / DC")]).toBe("DC: DC-7");
    expect(data[header.indexOf("Vendor Invoice")]).toBe("INV-9");
  });
});
