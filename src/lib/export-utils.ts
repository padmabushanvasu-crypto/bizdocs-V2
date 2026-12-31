import * as XLSX from "xlsx-js-style";
import { formatDateIN as formatPlainDateIN } from "@/lib/date-ist";
import { formatGrnLinkedDoc } from "@/lib/grn-linked-doc";
import type { DeliveryChallan, DcLineGrnStatus, DcExportLine } from "@/lib/delivery-challans-api";

const GST_MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

/** Returns date in DD-Mon-YYYY format required by GST portal (e.g. 21-Mar-2026) */
export function formatDateGST(value: any): string {
  if (!value) return "";
  const d = new Date(value);
  if (isNaN(d.getTime())) return String(value);
  const day = String(d.getDate()).padStart(2, "0");
  return `${day}-${GST_MONTHS[d.getMonth()]}-${d.getFullYear()}`;
}

export interface ExportColumn {
  key: string;
  label: string;
  type?: "text" | "date" | "currency" | "number" | "boolean";
  width?: number;
}

interface ExportSheetData {
  sheetName: string;
  columns: ExportColumn[];
  data: Record<string, any>[];
}

function formatDateIN(value: any): string {
  if (!value) return "";
  const d = new Date(value);
  if (isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function formatCurrencyIN(value: any): number {
  const n = parseFloat(value);
  return isNaN(n) ? 0 : Math.round(n * 100) / 100;
}

const STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  issued: "Issued",
  partially_received: "Partially Received",
  fully_received: "Fully Received",
  received_pending_store: "Received — Pending Store",
  cancelled: "Cancelled",
  closed: "Closed",
  partially_returned: "Partially Returned",
  fully_returned: "Fully Returned",
  closed_unprocessed: "Closed – Not Processed",
  sent: "Sent",
  partially_paid: "Partially Paid",
  fully_paid: "Paid",
  overdue: "Overdue",
  recorded: "Recorded",
  verified: "Verified",
  active: "Active",
  inactive: "Inactive",
  vendor: "Vendor",
  customer: "Customer",
  both: "Both",
  raw_material: "Raw Material",
  finished_good: "Finished Good",
  service: "Service",
  consumable: "Consumable",
};

function humanize(value: string): string {
  return STATUS_LABELS[value] || value;
}

function buildSheet(sheetData: ExportSheetData): XLSX.WorkSheet {
  const { columns, data } = sheetData;
  const headers = columns.map((c) => c.label);

  const rows = data.map((row) =>
    columns.map((col) => {
      let value = row[col.key];
      if (value === null || value === undefined) return "";
      if (col.type === "date") return formatDateIN(value);
      if (col.type === "currency") return formatCurrencyIN(value);
      if (col.type === "number") return parseFloat(value) || 0;
      if (col.type === "boolean") {
        const truthy = value === true || value === 1 || value === "true" || value === "1" || value === "yes" || value === "Yes";
        return truthy ? "Yes" : "No";
      }
      if (typeof value === "string" && STATUS_LABELS[value]) return humanize(value);
      return String(value);
    })
  );

  const wsData = [headers, ...rows];
  const ws = XLSX.utils.aoa_to_sheet(wsData);

  // Style header row - Deep Indigo background, white bold text
  for (let c = 0; c < columns.length; c++) {
    const ref = XLSX.utils.encode_cell({ r: 0, c });
    if (ws[ref]) {
      ws[ref].s = {
        font: { bold: true, color: { rgb: "FFFFFF" }, sz: 11 },
        fill: { fgColor: { rgb: "2D3282" } },
        alignment: { horizontal: "center" },
      };
    }
  }

  // Alternating row colors
  for (let r = 1; r <= rows.length; r++) {
    if (r % 2 === 0) {
      for (let c = 0; c < columns.length; c++) {
        const ref = XLSX.utils.encode_cell({ r, c });
        if (ws[ref]) {
          ws[ref].s = { fill: { fgColor: { rgb: "F8FAFC" } } };
        }
      }
    }
  }

  // Auto column widths
  ws["!cols"] = columns.map((col) => ({
    wch: Math.max(col.width || 14, col.label.length + 2),
  }));

  // Freeze header
  ws["!freeze"] = { xSplit: 0, ySplit: 1 };

  return ws;
}

export function exportToExcel(
  data: Record<string, any>[],
  columns: ExportColumn[],
  filename: string,
  sheetName: string = "Data"
): void {
  const ws = buildSheet({ sheetName, columns, data });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  XLSX.writeFile(wb, filename);
}

export function exportMultiSheet(
  sheets: ExportSheetData[],
  filename: string,
  disclaimer?: string
): void {
  const wb = XLSX.utils.book_new();

  if (disclaimer) {
    const noteWs = XLSX.utils.aoa_to_sheet([[disclaimer], [""], ["Generated: " + new Date().toLocaleString("en-IN")]]);
    noteWs["A1"].s = { font: { italic: true, color: { rgb: "555555" } }, fill: { fgColor: { rgb: "FFFBEB" } } };
    noteWs["!cols"] = [{ wch: 80 }];
    XLSX.utils.book_append_sheet(wb, noteWs, "Notes");
  }

  for (const sheet of sheets) {
    const ws = buildSheet(sheet);
    XLSX.utils.book_append_sheet(wb, ws, sheet.sheetName.substring(0, 31));
  }
  XLSX.writeFile(wb, filename);
}

// ── Column Definitions ──

export const PARTIES_EXPORT_COLS: ExportColumn[] = [
  { key: "party_type", label: "Party Type" },
  { key: "name", label: "Company Name", width: 24 },
  { key: "contact_person", label: "Contact Person", width: 18 },
  { key: "address_line1", label: "Address Line 1", width: 30 },
  { key: "address_line2", label: "Address Line 2", width: 30 },
  { key: "city", label: "City" },
  { key: "state", label: "State", width: 18 },
  { key: "pin_code", label: "PIN" },
  { key: "phone1", label: "Phone 1" },
  { key: "phone2", label: "Phone 2" },
  { key: "email1", label: "Email", width: 22 },
  { key: "gstin", label: "GSTIN", width: 18 },
  { key: "pan", label: "PAN" },
  { key: "payment_terms", label: "Payment Terms" },
  { key: "status", label: "Status" },
];

// Items export columns — must stay in lock-step with ITEMS_IMPORT_CONFIG below
// so a user can export → edit → re-import without renaming headers. The only
// addition here is "Current Stock" (read-only on import; ignored if present).
export const ITEMS_EXPORT_COLS: ExportColumn[] = [
  { key: "drawing_number", label: "Drawing No." },
  { key: "item_code", label: "Code" },
  { key: "description", label: "Description", width: 30 },
  { key: "item_type", label: "Type" },
  { key: "unit", label: "Unit" },
  { key: "hsn_sac_code", label: "HSN" },
  { key: "min_stock", label: "Min Stock", type: "number" },
  { key: "aimed_stock", label: "Aimed Qty", type: "number" },
  { key: "gst_rate", label: "GST%", type: "number" },
  { key: "standard_cost", label: "Standard Cost", type: "number" },
  { key: "is_consumable", label: "Consumable", type: "boolean" },
  { key: "current_stock", label: "Current Stock", type: "number" },
];

export const PO_EXPORT_COLS: ExportColumn[] = [
  { key: "po_number", label: "PO Number" },
  { key: "po_date", label: "Date", type: "date" },
  { key: "vendor_name", label: "Vendor Name", width: 24 },
  { key: "vendor_gstin", label: "Vendor GSTIN", width: 18 },
  { key: "reference_number", label: "Reference" },
  { key: "payment_terms", label: "Payment Terms" },
  { key: "sub_total", label: "Sub Total", type: "currency" },
  { key: "total_gst", label: "GST Amount", type: "currency" },
  { key: "grand_total", label: "Grand Total", type: "currency" },
  { key: "status", label: "Status" },
  { key: "created_at", label: "Created Date", type: "date" },
];

export const PO_LINE_ITEMS_EXPORT_COLS: ExportColumn[] = [
  { key: "po_number", label: "PO Number" },
  { key: "serial_number", label: "Serial No", type: "number" },
  { key: "description", label: "Description", width: 30 },
  { key: "drawing_number", label: "Drawing Number" },
  { key: "quantity", label: "Quantity", type: "number" },
  { key: "unit", label: "Unit" },
  { key: "unit_price", label: "Unit Price", type: "currency" },
  { key: "delivery_date", label: "Delivery Date", type: "date" },
  { key: "line_total", label: "Amount", type: "currency" },
  { key: "received_quantity", label: "Received Qty", type: "number" },
  { key: "pending_quantity", label: "Pending Qty", type: "number" },
];

export const DC_EXPORT_COLS: ExportColumn[] = [
  { key: "dc_number", label: "DC Number" },
  { key: "dc_date", label: "Date", type: "date" },
  { key: "dc_type", label: "DC Type" },
  { key: "party_name", label: "Party Name", width: 24 },
  { key: "reference_number", label: "Reference" },
  { key: "return_due_date", label: "Return Due Date", type: "date" },
  { key: "approximate_value", label: "Approximate Value", type: "currency" },
  { key: "total_items", label: "Total Items", type: "number" },
  { key: "total_qty", label: "Sent Qty", type: "number" },
  { key: "status", label: "Status" },
];

export const DC_LINE_ITEMS_EXPORT_COLS: ExportColumn[] = [
  { key: "dc_number", label: "DC Number" },
  { key: "serial_number", label: "Serial No", type: "number" },
  { key: "description", label: "Description", width: 30 },
  { key: "drawing_number", label: "Drawing Number" },
  { key: "qty_nos", label: "Qty (Nos)", type: "number" },
  { key: "qty_kg", label: "Qty (KG)", type: "number" },
  { key: "qty_sft", label: "Qty (SFT)", type: "number" },
  { key: "returned_qty_nos", label: "Returned (Nos)", type: "number" },
  { key: "returned_qty_kg", label: "Returned (KG)", type: "number" },
  { key: "nature_of_process", label: "Nature of Process" },
  { key: "material_type", label: "Material Type" },
];

export const INVOICE_EXPORT_COLS: ExportColumn[] = [
  { key: "invoice_number", label: "Invoice Number" },
  { key: "invoice_date", label: "Date", type: "date" },
  { key: "customer_name", label: "Customer Name", width: 24 },
  { key: "customer_gstin", label: "Customer GSTIN", width: 18 },
  { key: "customer_po_reference", label: "PO Reference" },
  { key: "sub_total", label: "Sub Total", type: "currency" },
  { key: "total_discount", label: "Discount", type: "currency" },
  { key: "taxable_value", label: "Taxable Value", type: "currency" },
  { key: "cgst_amount", label: "CGST", type: "currency" },
  { key: "sgst_amount", label: "SGST", type: "currency" },
  { key: "igst_amount", label: "IGST", type: "currency" },
  { key: "total_gst", label: "Total GST", type: "currency" },
  { key: "grand_total", label: "Grand Total", type: "currency" },
  { key: "amount_paid", label: "Amount Paid", type: "currency" },
  { key: "amount_outstanding", label: "Outstanding", type: "currency" },
  { key: "due_date", label: "Due Date", type: "date" },
  { key: "status", label: "Status" },
];

export const INVOICE_LINE_ITEMS_EXPORT_COLS: ExportColumn[] = [
  { key: "invoice_number", label: "Invoice Number" },
  { key: "serial_number", label: "Serial No", type: "number" },
  { key: "description", label: "Description", width: 30 },
  { key: "hsn_sac_code", label: "HSN/SAC" },
  { key: "quantity", label: "Qty", type: "number" },
  { key: "unit", label: "Unit" },
  { key: "unit_price", label: "Unit Price", type: "currency" },
  { key: "discount_percent", label: "Discount %", type: "number" },
  { key: "gst_rate", label: "GST %", type: "number" },
  { key: "taxable_amount", label: "Taxable", type: "currency" },
  { key: "line_total", label: "Amount", type: "currency" },
];

export const GRN_EXPORT_COLS: ExportColumn[] = [
  { key: "grn_number", label: "GRN Number" },
  { key: "grn_date", label: "Date", type: "date" },
  { key: "vendor_name", label: "Vendor", width: 24 },
  { key: "linked_doc", label: "Linked PO / DC", width: 18 },
  { key: "vendor_invoice_number", label: "Vendor Invoice" },
  { key: "total_received", label: "Received", type: "number" },
  { key: "total_accepted", label: "Accepted", type: "number" },
  { key: "total_rejected", label: "Rejected", type: "number" },
  { key: "status", label: "Status" },
];

export const GRN_LINE_ITEMS_EXPORT_COLS: ExportColumn[] = [
  { key: "grn_number", label: "GRN Number" },
  { key: "serial_number", label: "Serial No", type: "number" },
  { key: "description", label: "Description", width: 30 },
  { key: "drawing_number", label: "Drawing Number" },
  { key: "po_quantity", label: "PO Qty", type: "number" },
  { key: "previously_received", label: "Prev Received", type: "number" },
  { key: "receiving_now", label: "Receiving Now", type: "number" },
  { key: "accepted_quantity", label: "Accepted", type: "number" },
  { key: "rejected_quantity", label: "Rejected", type: "number" },
  { key: "unit", label: "Unit" },
];

export const PAYMENT_EXPORT_COLS: ExportColumn[] = [
  { key: "receipt_number", label: "Receipt Number" },
  { key: "payment_date", label: "Date", type: "date" },
  { key: "customer_name", label: "Customer Name", width: 24 },
  { key: "amount", label: "Amount Received", type: "currency" },
  { key: "payment_mode", label: "Payment Mode" },
  { key: "reference_number", label: "Reference" },
  { key: "invoice_number", label: "Against Invoice" },
  { key: "notes", label: "Notes", width: 24 },
];

export const COMPANY_EXPORT_COLS: ExportColumn[] = [
  { key: "company_name", label: "Company Name", width: 24 },
  { key: "gstin", label: "GSTIN", width: 18 },
  { key: "pan", label: "PAN" },
  { key: "address_line1", label: "Address Line 1", width: 24 },
  { key: "address_line2", label: "Address Line 2", width: 24 },
  { key: "city", label: "City" },
  { key: "state", label: "State" },
  { key: "state_code", label: "State Code" },
  { key: "pin_code", label: "PIN Code" },
  { key: "phone", label: "Phone" },
  { key: "email", label: "Email", width: 22 },
  { key: "bank_name", label: "Bank Name" },
  { key: "bank_account", label: "Account Number" },
  { key: "bank_ifsc", label: "IFSC" },
  { key: "bank_branch", label: "Branch" },
];

export const DOC_SETTINGS_EXPORT_COLS: ExportColumn[] = [
  { key: "document_type", label: "Document Type" },
  { key: "paper_size", label: "Paper Size" },
  { key: "copies_per_page", label: "Copies/Page", type: "number" },
  { key: "numbering_prefix", label: "Numbering Prefix" },
  { key: "numbering_current", label: "Current Number", type: "number" },
  { key: "show_logo", label: "Show Logo" },
  { key: "show_signature", label: "Show Signature" },
  { key: "show_bank_details", label: "Show Bank Details" },
  { key: "show_gst_breakup", label: "Show GST Breakup" },
];

// ── Date-range Report Builders ────────────────────────────────────────────────
// Used by the ExportModal flow on PO / DC / GRN list pages. Each builder takes
// the parent records (with embedded line_items where applicable) and writes a
// single-sheet summary or a two-sheet workbook (summary + line items).

const PO_REPORT_SUMMARY_COLS: ExportColumn[] = [
  { key: "po_number", label: "PO Number" },
  { key: "po_date", label: "PO Date", type: "date" },
  { key: "vendor_name", label: "Vendor", width: 24 },
  { key: "vendor_phone", label: "Vendor Phone", width: 16 },
  { key: "reference_number", label: "Reference" },
  { key: "payment_terms", label: "Payment Terms" },
  { key: "sub_total", label: "Sub Total", type: "currency" },
  { key: "total_gst", label: "GST Amount", type: "currency" },
  { key: "grand_total", label: "Grand Total", type: "currency" },
  { key: "status", label: "Status" },
];

const PO_REPORT_LINE_COLS: ExportColumn[] = [
  { key: "po_number", label: "PO Number" },
  { key: "vendor_name", label: "Vendor", width: 24 },
  { key: "drawing_number", label: "Drawing No." },
  { key: "description", label: "Description", width: 30 },
  { key: "hsn_sac_code", label: "HSN" },
  { key: "quantity", label: "Qty", type: "number" },
  { key: "unit", label: "Unit" },
  { key: "unit_price", label: "Unit Price", type: "currency" },
  { key: "line_total", label: "Line Total", type: "currency" },
  { key: "delivery_date", label: "Delivery Date", type: "date" },
];

export function exportPOReport(
  pos: any[],
  includeLineItems: boolean,
  dateFrom: string,
  dateTo: string
): void {
  const filename = `PO_Report_${dateFrom}_to_${dateTo}.xlsx`;
  if (!includeLineItems) {
    exportToExcel(pos, PO_REPORT_SUMMARY_COLS, filename, "PO Summary");
    return;
  }
  const lineRows = pos.flatMap((po) =>
    (po.line_items ?? []).map((li: any) => ({
      po_number: po.po_number,
      vendor_name: po.vendor_name,
      drawing_number: li.drawing_number,
      description: li.description,
      hsn_sac_code: li.hsn_sac_code,
      quantity: li.quantity,
      unit: li.unit,
      unit_price: li.unit_price,
      line_total: li.line_total,
      delivery_date: li.delivery_date,
    }))
  );
  exportMultiSheet(
    [
      { sheetName: "PO Summary", columns: PO_REPORT_SUMMARY_COLS, data: pos },
      { sheetName: "PO Line Items", columns: PO_REPORT_LINE_COLS, data: lineRows },
    ],
    filename
  );
}

const DC_REPORT_SUMMARY_COLS: ExportColumn[] = [
  { key: "dc_number", label: "DC Number" },
  { key: "dc_date", label: "DC Date", type: "date" },
  { key: "party_name", label: "Party", width: 24 },
  { key: "party_phone", label: "Party Phone", width: 16 },
  { key: "dc_type", label: "DC Type" },
  { key: "nature_of_job_work", label: "Nature of Job Work", width: 24 },
  { key: "reference_number", label: "Reference" },
  { key: "return_due_date", label: "Return Due Date", type: "date" },
  { key: "grand_total", label: "Grand Total", type: "currency" },
  { key: "status", label: "Status" },
];

const DC_REPORT_LINE_COLS: ExportColumn[] = [
  { key: "dc_number", label: "DC Number" },
  { key: "party_name", label: "Party", width: 24 },
  { key: "drawing_number", label: "Drawing No." },
  { key: "description", label: "Description", width: 30 },
  { key: "nature_of_process", label: "Stage / Process", width: 22 },
  { key: "quantity", label: "Qty", type: "number" },
  { key: "unit", label: "Unit" },
  { key: "rate", label: "Rate", type: "currency" },
  { key: "amount", label: "Amount", type: "currency" },
  { key: "grn_numbers", label: "GRN No(s)", width: 22 },
  { key: "grn_received", label: "Received", type: "number" },
  { key: "grn_accepted", label: "Accepted", type: "number" },
  { key: "grn_rejected", label: "Rejected", type: "number" },
  { key: "grn_pending", label: "Pending", type: "number" },
  { key: "grn_over_received", label: "Over-received", type: "number" },
  { key: "grn_status", label: "GRN Status" },
];

const DC_GRN_STATUS_LABEL: Record<string, string> = {
  pending: "Pending",
  partially_received: "Partially Received",
  fully_received: "Fully Received",
  closed_unprocessed: "Closed – Not Processed",
};

/** GRN columns for one DC line. `grn` is the v_dc_line_balance row (null for draft/cancelled DCs). */
export function dcLineGrnColumns(dcStatus: string | null | undefined, grn: DcLineGrnStatus | null) {
  if (!grn) {
    return {
      grn_numbers: null, grn_received: null, grn_accepted: null, grn_rejected: null, grn_pending: null, grn_over_received: null,
      grn_status: dcStatus === "draft" ? "Draft" : dcStatus === "cancelled" ? "Cancelled" : "",
    };
  }
  const over = Number(grn.received_qty) - Number(grn.plan_qty);
  return {
    grn_numbers: grn.grn_numbers ?? null,
    grn_received: grn.received_qty,
    grn_accepted: grn.accepted_qty,
    grn_rejected: grn.rejected_qty,
    grn_pending: grn.balance_qty,
    grn_over_received: over > 0 ? over : null,
    grn_status: DC_GRN_STATUS_LABEL[grn.line_status] ?? grn.line_status,
  };
}

export function buildDcReportLineRows(dcs: DeliveryChallan[]): Record<string, unknown>[] {
  return dcs.flatMap((dc) =>
    ((dc.line_items ?? []) as DcExportLine[]).map((li) => ({
      dc_number: dc.dc_number,
      party_name: dc.party_name,
      drawing_number: li.drawing_number,
      description: li.description,
      nature_of_process: li.nature_of_process,
      quantity: li.quantity ?? li.qty_nos,
      unit: li.unit,
      rate: li.rate,
      amount: li.amount,
      ...dcLineGrnColumns(dc.status, li.grn),
    }))
  );
}

export function exportDCReport(
  dcs: any[],
  includeLineItems: boolean,
  dateFrom: string,
  dateTo: string
): void {
  const filename = `DC_Report_${dateFrom}_to_${dateTo}.xlsx`;
  if (!includeLineItems) {
    exportToExcel(dcs, DC_REPORT_SUMMARY_COLS, filename, "DC Summary");
    return;
  }
  const lineRows = buildDcReportLineRows(dcs);
  exportMultiSheet(
    [
      { sheetName: "DC Summary", columns: DC_REPORT_SUMMARY_COLS, data: dcs },
      { sheetName: "DC Line Items", columns: DC_REPORT_LINE_COLS, data: lineRows },
    ],
    filename
  );
}

const DC_RETURNS_SUMMARY_COLS: ExportColumn[] = [
  { key: "dc_number", label: "DC Number" },
  { key: "dc_date", label: "DC Date", type: "date" },
  { key: "party_name", label: "Party", width: 24 },
  { key: "party_phone", label: "Party Phone", width: 16 },
  { key: "nature_of_job_work", label: "Nature of Job Work", width: 24 },
  { key: "return_due_date", label: "Return Due Date", type: "date" },
  { key: "status", label: "Status" },
];

const DC_RETURNS_LINE_COLS: ExportColumn[] = [
  { key: "dc_number", label: "DC Number" },
  { key: "party_name", label: "Party", width: 24 },
  { key: "drawing_number", label: "Drawing No." },
  { key: "description", label: "Description", width: 30 },
  { key: "qty_sent", label: "Qty Sent", type: "number" },
  { key: "qty_returned", label: "Qty Returned", type: "number" },
  { key: "qty_pending", label: "Qty Pending", type: "number" },
  { key: "unit", label: "Unit" },
];

export function exportDCReturnsReport(
  dcs: any[],
  includeLineItems: boolean,
  dateFrom: string,
  dateTo: string
): void {
  const filename = `DC_Returns_Report_${dateFrom}_to_${dateTo}.xlsx`;
  if (!includeLineItems) {
    exportToExcel(dcs, DC_RETURNS_SUMMARY_COLS, filename, "DC Returns Summary");
    return;
  }
  const lineRows = dcs.flatMap((dc) =>
    (dc.line_items ?? []).map((li: any) => {
      const sent = Number(li.qty_nos ?? li.quantity ?? 0);
      const returned = Number(li.returned_qty_nos ?? 0);
      const pending = Math.max(0, sent - returned);
      return {
        dc_number: dc.dc_number,
        party_name: dc.party_name,
        drawing_number: li.drawing_number,
        description: li.description,
        qty_sent: sent,
        qty_returned: returned,
        qty_pending: pending,
        unit: li.unit ?? "NOS",
      };
    })
  );
  exportMultiSheet(
    [
      { sheetName: "DC Returns Summary", columns: DC_RETURNS_SUMMARY_COLS, data: dcs },
      { sheetName: "Items Returned", columns: DC_RETURNS_LINE_COLS, data: lineRows },
    ],
    filename
  );
}

const GRN_REPORT_SUMMARY_COLS: ExportColumn[] = [
  { key: "inward_sl_no", label: "Inward Sl. No", type: "number" },
  { key: "grn_number", label: "GRN Number" },
  { key: "grn_date", label: "GRN Date", type: "date" },
  { key: "vendor_name", label: "Vendor", width: 24 },
  { key: "po_number", label: "Linked PO" },
  { key: "vendor_invoice_number", label: "Vendor Invoice" },
  { key: "total_received", label: "Total Received", type: "number" },
  { key: "total_accepted", label: "Total Accepted", type: "number" },
  { key: "total_rejected", label: "Total Rejected", type: "number" },
  { key: "status", label: "Status" },
];

const GRN_REPORT_LINE_COLS: ExportColumn[] = [
  { key: "inward_sl_no", label: "Inward Sl. No", type: "number" },
  { key: "grn_number", label: "GRN Number" },
  { key: "grn_date", label: "GRN Date", type: "date" },
  { key: "linked_doc", label: "Linked PO / DC" },
  { key: "vendor_invoice_number", label: "Vendor Invoice" },
  { key: "vendor_name", label: "Vendor", width: 24 },
  { key: "drawing_number", label: "Drawing No." },
  { key: "description", label: "Item Description", width: 30 },
  { key: "ordered_qty", label: "Ordered Qty", type: "number" },
  { key: "received_now", label: "Received", type: "number" },
  { key: "accepted_qty", label: "Accepted", type: "number" },
  { key: "rejected_qty", label: "Rejected", type: "number" },
  { key: "store_confirmed_qty", label: "Store Confirmed", type: "number" },
  { key: "unit", label: "Unit" },
  { key: "ordered_qty_2", label: "Alt Ordered", type: "number" },
  { key: "received_now_2", label: "Alt Received", type: "number" },
  { key: "accepted_qty_2", label: "Alt Accepted", type: "number" },
  { key: "unit_2", label: "Alt Unit" },
];

export function exportGRNReport(
  grns: any[],
  includeLineItems: boolean,
  dateFrom: string,
  dateTo: string
): void {
  const filename = `GRN_Report_${dateFrom}_to_${dateTo}.xlsx`;
  const summaryRows = grns.map((g) => ({ ...g, linked_doc: formatGrnLinkedDoc(g) }));
  if (!includeLineItems) {
    exportToExcel(summaryRows, GRN_REPORT_SUMMARY_COLS, filename, "GRN Summary");
    return;
  }
  const lineRows = grns.flatMap((g) =>
    (g.line_items ?? []).map((li: any) => ({
      inward_sl_no: g.inward_sl_no,
      grn_number: g.grn_number,
      grn_date: g.grn_date,
      linked_doc: formatGrnLinkedDoc(g),
      vendor_invoice_number: g.vendor_invoice_number,
      vendor_name: g.vendor_name,
      drawing_number: li.drawing_number,
      description: li.description,
      ordered_qty: li.ordered_qty ?? li.po_quantity,
      received_now: li.received_qty ?? li.receiving_now,
      accepted_qty: li.accepted_qty ?? li.accepted_quantity,
      rejected_qty: li.rejected_qty ?? li.rejected_quantity,
      store_confirmed_qty: li.store_confirmed_qty,
      unit: li.unit,
      ordered_qty_2: li.ordered_qty_2,
      received_now_2: li.received_now_2,
      accepted_qty_2: li.accepted_qty_2,
      unit_2: li.unit_2,
    }))
  );
  exportMultiSheet(
    [
      { sheetName: "GRN Summary", columns: GRN_REPORT_SUMMARY_COLS, data: summaryRows },
      { sheetName: "GRN Line Items", columns: GRN_REPORT_LINE_COLS, data: lineRows },
    ],
    filename
  );
}

// ── Stock Register workbook ───────────────────────────────────────────────────
// Built bespoke (not via buildSheet) because it needs real numeric cells with
// per-column number formats — buildSheet stringifies everything via the
// ExportColumn type system. The styling tokens still mirror buildSheet's
// header (deep-indigo bg, white bold text) and zebra (slate-50) so the file
// looks of a piece with the existing PO/DC/GRN exports.

interface StockStatusRowLike {
  item_code?: string;
  description?: string;
  item_type?: string;
  unit?: string;
  standard_cost?: number | null;
  stock_free?: number | null;
  stock_in_process?: number | null;
  stock_awaiting_process?: number | null;
  stock_on_grn?: number | null;
  stock_in_subassembly_wip?: number | null;
  stock_in_fg_wip?: number | null;
  stock_in_fg_ready?: number | null;
  cost_free?: number | null;
  cost_in_process?: number | null;
  cost_awaiting_process?: number | null;
  cost_on_grn?: number | null;
  cost_in_subassembly_wip?: number | null;
  cost_in_fg_wip?: number | null;
  cost_in_fg_ready?: number | null;
  cost_total?: number | null;
  effective_min_stock?: number | null;
  aimed_stock?: number | null;
  stock_alert_level?: string | null;
}

const RUPEE_FMT = '"₹"#,##,##0.00';
const QTY_INT_FMT = "#,##0";
const QTY_DEC_FMT = "#,##0.00";

function slugifyCompanyName(name: string): string {
  return (name || "client")
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "") || "client";
}

function nowStampLocal(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
}

export function buildStockRegisterWorkbook(
  rows: StockStatusRowLike[],
  opts: { companyName: string; mode: "view" | "all" }
): { workbook: XLSX.WorkBook; filename: string } {
  // Header titles (display order matches the spec)
  const headers = [
    "Item Code",                  // 1
    "Description",                // 2
    "Type",                       // 3
    "UOM",                        // 4
    "Standard Cost (₹)",          // 5
    "Stock — In Store",           // 6
    "Stock — Awaiting Next Process (not in Store)", // 6b
    "Stock — At Vendor",          // 7
    "Stock — On GRN (not in Store)", // 7b
    "Stock — Sub-Assy WIP",       // 8
    "Stock — FG WIP",             // 9
    "Stock — FG Ready",           // 10
    "Stock — Closing Stock",      // 11
    "Closing Stock Value (₹)",    // 12  (free stock × standard cost = cost_free)
    "Cost — In Store (₹)",        // 13
    "Cost — Awaiting Next Process (₹)", // 13a
    "Cost — At Vendor (₹)",       // 13
    "Cost — On GRN (₹)",          // 13b
    "Cost — Sub-Assy WIP (₹)",    // 14
    "Cost — FG WIP (₹)",          // 15
    "Cost — FG Ready (₹)",        // 16
    "Cost — TOTAL (₹)",           // 17
    "Min Required",               // 18
    "Aimed Stock",                // 19
    "Alert Level",                // 20
  ];

  // Coerce + derive each row's numeric values. Keep numbers as numbers so the
  // sheet writes real numeric cells (sortable/summable in Excel).
  type RowVals = {
    code: string;
    desc: string;
    type: string;
    uom: string;
    std: number;
    s_free: number;
    s_await: number;
    s_proc: number;
    s_grn: number;
    s_sa: number;
    s_fgwip: number;
    s_fgr: number;
    s_total: number;
    c_free: number;
    c_await: number;
    c_proc: number;
    c_grn: number;
    c_sa: number;
    c_fgwip: number;
    c_fgr: number;
    c_total: number;
    minreq: number;
    aimed: number;
    alert: string;
  };
  const rowVals: RowVals[] = rows.map((r) => {
    const s_free   = Number(r.stock_free               ?? 0);
    const s_await  = Number(r.stock_awaiting_process   ?? 0);
    const s_proc   = Number(r.stock_in_process         ?? 0);
    const s_grn    = Number(r.stock_on_grn             ?? 0);
    const s_sa     = Number(r.stock_in_subassembly_wip ?? 0);
    const s_fgwip  = Number(r.stock_in_fg_wip          ?? 0);
    const s_fgr    = Number(r.stock_in_fg_ready        ?? 0);
    return {
      code:    r.item_code ?? "",
      desc:    r.description ?? "",
      type:    humanize(r.item_type ?? ""),
      uom:     r.unit ?? "",
      std:     Number(r.standard_cost ?? 0),
      s_free, s_await, s_proc, s_grn, s_sa, s_fgwip, s_fgr,
      // Closing stock = free stock only (matches the Stock Register page). The
      // other buckets stay in their own columns; none count toward closing stock.
      s_total: s_free,
      c_free:  Number(r.cost_free               ?? 0),
      c_await: Number(r.cost_awaiting_process   ?? 0),
      c_proc:  Number(r.cost_in_process         ?? 0),
      c_grn:   Number(r.cost_on_grn             ?? 0),
      c_sa:    Number(r.cost_in_subassembly_wip ?? 0),
      c_fgwip: Number(r.cost_in_fg_wip          ?? 0),
      c_fgr:   Number(r.cost_in_fg_ready        ?? 0),
      c_total: Number(r.cost_total              ?? 0),
      minreq:  Number(r.effective_min_stock ?? 0),
      aimed:   Number(r.aimed_stock         ?? 0),
      alert:   r.stock_alert_level ?? "",
    };
  });

  // Decide qty format — integer if every qty across the dataset is whole, else
  // 2 decimals. Standard Cost / Cost cols always use the rupee format.
  const allWholeQty = rowVals.every(
    (v) =>
      Number.isInteger(v.s_free) &&
      Number.isInteger(v.s_await) &&
      Number.isInteger(v.s_proc) &&
      Number.isInteger(v.s_grn) &&
      Number.isInteger(v.s_sa) &&
      Number.isInteger(v.s_fgwip) &&
      Number.isInteger(v.s_fgr) &&
      Number.isInteger(v.s_total) &&
      Number.isInteger(v.minreq) &&
      Number.isInteger(v.aimed),
  );
  const qtyFmt = allWholeQty ? QTY_INT_FMT : QTY_DEC_FMT;

  // Column-index → number-format map (omit text columns)
  const numFmtByCol: Record<number, string> = {
    4:  RUPEE_FMT, // Standard Cost
    5:  qtyFmt,    // Stock — In Store
    6:  qtyFmt,    // Stock — Awaiting Next Process
    7:  qtyFmt,    // Stock — At Vendor
    8:  qtyFmt,    // Stock — On GRN
    9:  qtyFmt,    // Stock — Sub-Assy WIP
    10: qtyFmt,    // Stock — FG WIP
    11: qtyFmt,    // Stock — FG Ready
    12: qtyFmt,    // Stock — Closing Stock
    13: RUPEE_FMT, // Closing Stock Value
    14: RUPEE_FMT, // Cost — In Store
    15: RUPEE_FMT, // Cost — Awaiting Next Process
    16: RUPEE_FMT, // Cost — At Vendor
    17: RUPEE_FMT, // Cost — On GRN
    18: RUPEE_FMT, // Cost — Sub-Assy WIP
    19: RUPEE_FMT, // Cost — FG WIP
    20: RUPEE_FMT, // Cost — FG Ready
    21: RUPEE_FMT, // Cost — TOTAL
    22: qtyFmt,    // Min Required
    23: qtyFmt,    // Aimed Stock
  };

  // Build AOA: header + rows + totals
  const aoa: any[][] = [headers];
  for (const v of rowVals) {
    aoa.push([
      v.code, v.desc, v.type, v.uom,
      v.std,
      v.s_free, v.s_await, v.s_proc, v.s_grn, v.s_sa, v.s_fgwip, v.s_fgr, v.s_total,
      v.c_free, // Closing Stock Value = closing stock (free) valued at standard cost
      v.c_free, v.c_await, v.c_proc, v.c_grn, v.c_sa, v.c_fgwip, v.c_fgr, v.c_total,
      v.minreq, v.aimed,
      humanize(v.alert),
    ]);
  }

  // Footer totals — precomputed sums (aligns with the on-page tfoot)
  const sum = (k: keyof RowVals): number =>
    rowVals.reduce((s, r) => s + Number((r[k] ?? 0) as number), 0);

  const footer: any[] = [
    "TOTAL", "", "", "",
    "",                    // standard cost — meaningless to sum
    sum("s_free"), sum("s_await"), sum("s_proc"), sum("s_grn"), sum("s_sa"), sum("s_fgwip"), sum("s_fgr"), sum("s_total"),
    sum("c_free"),
    sum("c_free"), sum("c_await"), sum("c_proc"), sum("c_grn"), sum("c_sa"), sum("c_fgwip"), sum("c_fgr"), sum("c_total"),
    "", "", "",
  ];
  aoa.push(footer);

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const headerRow = 0;
  const totalsRow = aoa.length - 1;

  // Apply per-cell formats and styling.
  for (let r = 0; r < aoa.length; r++) {
    for (let c = 0; c < headers.length; c++) {
      const ref = XLSX.utils.encode_cell({ r, c });
      const cell: any = ws[ref];
      if (!cell) continue;

      if (r === headerRow) {
        // Header — match buildSheet's existing PO/DC/GRN export tokens
        cell.s = {
          font: { bold: true, color: { rgb: "FFFFFF" }, sz: 11 },
          fill: { fgColor: { rgb: "2D3282" } },
          alignment: { horizontal: "center", vertical: "center" },
        };
        continue;
      }

      const isTotalsRow = r === totalsRow;
      const fmt = numFmtByCol[c];
      const isNumericCol = fmt !== undefined;

      // Coerce numeric cells — make sure they're real numbers, not strings
      if (isNumericCol && typeof cell.v === "number") {
        cell.t = "n";
        cell.z = fmt;
      }

      const baseFill = !isTotalsRow && r % 2 === 0
        ? { fill: { fgColor: { rgb: "F8FAFC" } } }
        : {};

      if (isTotalsRow) {
        cell.s = {
          ...baseFill,
          font: { bold: true, sz: 11 },
          alignment: { horizontal: isNumericCol ? "right" : "left", vertical: "center" },
          border: {
            top: { style: "medium", color: { rgb: "94A3B8" } },
          },
          ...(isNumericCol ? { numFmt: fmt } : {}),
        };
      } else {
        cell.s = {
          ...baseFill,
          alignment: { horizontal: isNumericCol ? "right" : "left", vertical: "center" },
          ...(isNumericCol ? { numFmt: fmt } : {}),
        };
      }
    }
  }

  // Column widths
  ws["!cols"] = [
    { wch: 14 }, // Item Code
    { wch: 40 }, // Description
    { wch: 14 }, // Type
    { wch: 8  }, // UOM
    { wch: 16 }, // Standard Cost
    { wch: 16 }, // Stock — In Store
    { wch: 20 }, // Stock — Awaiting Next Process
    { wch: 16 }, // Stock — At Vendor
    { wch: 18 }, // Stock — On GRN
    { wch: 18 }, // Stock — Sub-Assy WIP
    { wch: 16 }, // Stock — FG WIP
    { wch: 16 }, // Stock — FG Ready
    { wch: 16 }, // Stock — Closing Stock
    { wch: 20 }, // Closing Stock Value
    { wch: 18 }, // Cost — In Store
    { wch: 20 }, // Cost — Awaiting Next Process
    { wch: 18 }, // Cost — At Vendor
    { wch: 18 }, // Cost — On GRN
    { wch: 20 }, // Cost — Sub-Assy WIP
    { wch: 18 }, // Cost — FG WIP
    { wch: 18 }, // Cost — FG Ready
    { wch: 20 }, // Cost — TOTAL
    { wch: 14 }, // Min Required
    { wch: 14 }, // Aimed Stock
    { wch: 14 }, // Alert Level
  ];

  // Freeze pane intentionally not set — xlsx-js-style v1.2.0 has no
  // frozen-pane writer (ws['!freeze'] / '!sheetView' / '!views' are all
  // silently dropped on write). The existing PO / DC / GRN exports share
  // this limitation. Excel users will need to freeze row 1 manually if
  // they want a sticky header while scrolling.

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Stock Register");

  // Filename: stock-register_<slug>_<mode>_YYYY-MM-DD_HHmm.xlsx
  const slug = slugifyCompanyName(opts.companyName);
  const stamp = nowStampLocal();
  const filename = `stock-register_${slug}_${opts.mode}_${stamp}.xlsx`;

  return { workbook: wb, filename };
}

// ── Enterprise report sheet (header block + styled table + totals + print) ──
// Shared builder used by the store-receipt / store-acceptance exports. Lays out a
// report-header block (company / title / filters / generated-at), a styled
// column-header row, zebra data rows with right-aligned numerics, and a
// medium-bordered totals row — reusing the app's existing #2D3282 / #F8FAFC /
// QTY_DEC_FMT / #94A3B8 tokens (no new styling). Numbers are written as real
// numeric cells + numFmt so Excel keeps them summable at 2 dp.
const REPORT_HEADER_ROWS = 5; // company, title, filters, generated, spacer

interface ReportSheetSpec {
  sheetName: string;
  title: string;
  companyName: string;
  generatedAt: string;
  filters: string;
  headers: string[];
  dataRows: (string | number)[][];
  /** Omit to write no totals row. */
  totalsRow?: (string | number)[];
  colWidths: number[];
  numFmtByCol: Record<number, string>; // 0-based col index -> Excel numFmt
}

function buildReportWorkbook(spec: ReportSheetSpec): XLSX.WorkBook {
  const ncols = spec.headers.length;
  const aoa: any[][] = [
    [spec.companyName],
    [spec.title],
    [`Filters:  ${spec.filters}`],
    [`Generated:  ${spec.generatedAt}`],
    [],
    spec.headers,
    ...spec.dataRows,
    ...(spec.totalsRow ? [spec.totalsRow] : []),
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);

  const headerRow = REPORT_HEADER_ROWS; // 0-based row index of the column headers
  const firstDataRow = headerRow + 1;
  const totalsRow = spec.totalsRow ? aoa.length - 1 : -1;

  // Merge each report-header line across the full table width.
  ws["!merges"] = [0, 1, 2, 3].map((r) => ({ s: { r, c: 0 }, e: { r, c: ncols - 1 } }));

  // Report-header block styling (style lives on the merge's top-left cell).
  const blockStyles: Record<number, any> = {
    0: { font: { bold: true, sz: 14, color: { rgb: "2D3282" } } },
    1: { font: { bold: true, sz: 12 } },
    2: { font: { italic: true, sz: 10, color: { rgb: "64748B" } } },
    3: { font: { italic: true, sz: 10, color: { rgb: "64748B" } } },
  };
  for (const [r, s] of Object.entries(blockStyles)) {
    const ref = XLSX.utils.encode_cell({ r: Number(r), c: 0 });
    if (ws[ref]) ws[ref].s = s;
  }

  // Column-header row + data + totals.
  for (let r = headerRow; r < aoa.length; r++) {
    for (let c = 0; c < ncols; c++) {
      const ref = XLSX.utils.encode_cell({ r, c });
      const cell: any = ws[ref];
      if (!cell) continue;

      if (r === headerRow) {
        cell.s = {
          font: { bold: true, color: { rgb: "FFFFFF" }, sz: 11 },
          fill: { fgColor: { rgb: "2D3282" } },
          alignment: { horizontal: "center", vertical: "center" },
        };
        continue;
      }

      const fmt = spec.numFmtByCol[c];
      const isNumericCol = fmt !== undefined;
      if (isNumericCol && typeof cell.v === "number") {
        cell.t = "n";
        cell.z = fmt;
      }
      const isTotals = r === totalsRow;
      const zebra =
        !isTotals && (r - firstDataRow) % 2 === 1
          ? { fill: { fgColor: { rgb: "F8FAFC" } } }
          : {};
      cell.s = {
        ...zebra,
        alignment: { horizontal: isNumericCol ? "right" : "left", vertical: "center" },
        ...(isNumericCol ? { numFmt: fmt } : {}),
        ...(isTotals
          ? {
              font: { bold: true, sz: 11 },
              border: { top: { style: "medium", color: { rgb: "94A3B8" } } },
            }
          : {}),
      };
    }
  }

  ws["!cols"] = spec.colWidths.map((wch) => ({ wch }));

  // Print setup — best-effort. The pinned xlsx-js-style (v1.2.0) drops view/print
  // features on write (see buildStockRegisterWorkbook's freeze-pane note); these
  // are attempted per spec and simply no-op if the library ignores them.
  ws["!margins"] = { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 };
  (ws as any)["!pageSetup"] = { orientation: "landscape", fitToWidth: 1, fitToHeight: 0, scale: 100 };

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, spec.sheetName);

  // Repeat the column-header row on every printed page (Print_Titles).
  (wb as any).Workbook = {
    Names: [
      {
        Name: "_xlnm.Print_Titles",
        Sheet: 0,
        Ref: `'${spec.sheetName}'!$${headerRow + 1}:$${headerRow + 1}`,
      },
    ],
  };

  return wb;
}

interface StoreReceiptCardLike {
  grn_number: string;
  grn_date: string | null;
  vendor_name: string | null;
  line_items: Array<{
    description: string;
    drawing_number: string | null;
    unit: string | null;
    conforming_qty: number | null;
    store_confirmed_qty: number | null;
    damaged_qty: number | null;
    remaining_qty: number | null;
    store_confirmed: boolean;
    store_location: string | null;
  }>;
}

export function buildStoreReceiptWorkbook(
  cards: StoreReceiptCardLike[],
  opts: { companyName: string; generatedAt: string; filters: string },
): { workbook: XLSX.WorkBook; filename: string } {
  const headers = [
    "GRN #", "GRN Date", "Vendor", "Drawing #", "Item / Description", "UOM",
    "QC Accepted", "Store Confirmed", "Damaged", "Remaining", "Status", "Location",
  ];
  const dataRows: (string | number)[][] = [];
  let tAcc = 0, tConf = 0, tDmg = 0, tRem = 0;
  for (const card of cards) {
    for (const li of card.line_items) {
      const acc = Number(li.conforming_qty ?? 0);
      const conf = Number(li.store_confirmed_qty ?? 0);
      const dmg = Number(li.damaged_qty ?? 0);
      const rem = Number(li.remaining_qty ?? 0);
      tAcc += acc; tConf += conf; tDmg += dmg; tRem += rem;
      dataRows.push([
        card.grn_number,
        card.grn_date ? formatDateGST(card.grn_date) : "",
        card.vendor_name ?? "",
        li.drawing_number ?? "",
        li.description ?? "",
        li.unit ?? "",
        acc, conf, dmg, rem,
        li.store_confirmed ? "Confirmed" : "Pending",
        li.store_location ?? "",
      ]);
    }
  }
  const totalsRow = ["TOTAL", "", "", "", "", "", tAcc, tConf, tDmg, tRem, "", ""];
  const numFmtByCol = { 6: QTY_DEC_FMT, 7: QTY_DEC_FMT, 8: QTY_DEC_FMT, 9: QTY_DEC_FMT };
  const colWidths = [16, 13, 24, 16, 40, 8, 14, 16, 12, 12, 12, 16];
  const wb = buildReportWorkbook({
    sheetName: "Inward Receipt Queue",
    title: "Inward Receipt Queue",
    companyName: opts.companyName,
    generatedAt: opts.generatedAt,
    filters: opts.filters,
    headers, dataRows, totalsRow, colWidths, numFmtByCol,
  });
  const filename = `inward-receipt-queue_${slugifyCompanyName(opts.companyName)}_${nowStampLocal()}.xlsx`;
  return { workbook: wb, filename };
}

interface StoreAcceptedLineLike {
  store_confirmed_at: string | null;
  grn_number: string;
  drawing_number: string | null;
  description: string;
  store_confirmed_qty: number | null;
  unit: string | null;
  store_confirmed_by: string | null;
}

export function buildStoreAcceptanceWorkbook(
  rows: StoreAcceptedLineLike[],
  opts: { companyName: string; generatedAt: string; filters: string },
): { workbook: XLSX.WorkBook; filename: string } {
  const headers = ["Date Accepted", "GRN #", "Drawing #", "Item / Description", "Qty", "UOM", "Accepted By"];
  const dataRows: (string | number)[][] = [];
  let tQty = 0;
  for (const r of rows) {
    const qty = Number(r.store_confirmed_qty ?? 0);
    tQty += qty;
    dataRows.push([
      r.store_confirmed_at ? formatDateGST(r.store_confirmed_at) : "",
      r.grn_number,
      r.drawing_number ?? "",
      r.description ?? "",
      qty,
      r.unit ?? "",
      r.store_confirmed_by ?? "",
    ]);
  }
  const totalsRow = ["TOTAL", "", "", "", tQty, "", ""];
  const numFmtByCol = { 4: QTY_DEC_FMT };
  const colWidths = [14, 16, 16, 40, 14, 8, 18];
  const wb = buildReportWorkbook({
    sheetName: "Store Acceptance",
    title: "Store Acceptance Report",
    companyName: opts.companyName,
    generatedAt: opts.generatedAt,
    filters: opts.filters,
    headers, dataRows, totalsRow, colWidths, numFmtByCol,
  });
  const filename = `store-acceptance_${slugifyCompanyName(opts.companyName)}_${nowStampLocal()}.xlsx`;
  return { workbook: wb, filename };
}

// ── Stock Register — period export (multi-sheet) ──────────────────────────────
// Own sheet builder (not buildReportWorkbook): needs several sheets, free-form
// header lines and a footnote. Quantities are written at full precision with
// a display-only format, and totals sum the full-precision values (never rounded
// ones) per STOCK_REGISTER_STANDARDS §2.

const PERIOD_QTY_FMT = "#,##0.###";

export interface StockPeriodSheetInput {
  sheetName: string;
  title: string;
  rows: Array<{
    item_code: string;
    drawing_number: string | null;
    description: string;
    item_type: string;
    unit: string;
    opening: number;
    inward: number;
    outward: number;
    adjustment: number;
    closing: number;
    /** items.standard_cost; only read when includeValues is true. */
    standard_cost?: number;
  }>;
  /** Add Standard Cost + Opening/Inward/Outward/Adjustment/Closing value columns. */
  includeValues?: boolean;
  /**
   * Grouped export (BOM components under each sub-assembly / finished good):
   * adds a first column with the parent for each row, same order as `rows`, and
   * drops the TOTAL row (a component listed under several parents repeats).
   */
  group?: { columnTitle: string; labels: string[] };
}

const PERIOD_FOOTNOTE =
  "Adjustment = physical counts / opening-stock resets in the period. Opening + Inward − Outward + Adjustment = Closing.";

function buildStockPeriodSheet(
  input: StockPeriodSheetInput,
  opts: { companyName: string; periodLabel: string; generatedAt: string },
): XLSX.WorkSheet {
  const withValues = !!input.includeValues;
  const group = input.group;
  if (group && group.labels.length !== input.rows.length) {
    throw new Error("Grouped stock export: one parent label is needed per row");
  }
  const g = group ? 1 : 0; // column offset when the parent column is added
  const headers = [
    ...(group ? [group.columnTitle] : []),
    "S.No", "Item Code", "Drawing No", "Description", "Type", "UOM",
    "Opening", "Inward", "Outward", "Adjustment", "Closing",
    ...(withValues
      ? ["Standard Cost (₹)", "Opening Value (₹)", "Inward Value (₹)", "Outward Value (₹)", "Adjustment Value (₹)", "Closing Value (₹)"]
      : []),
  ];
  const ncols = headers.length;
  const typeLabel = (t: string) => t.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

  const tot = { opening: 0, inward: 0, outward: 0, adjustment: 0, closing: 0 };
  const val = { opening: 0, inward: 0, outward: 0, adjustment: 0, closing: 0 };
  let noCostWithStock = 0;
  const dataRows = input.rows.map((r, i) => {
    tot.opening += r.opening;
    tot.inward += r.inward;
    tot.outward += r.outward;
    tot.adjustment += r.adjustment;
    tot.closing += r.closing;
    const base = [
      ...(group ? [group.labels[i]] : []),
      i + 1, r.item_code, r.drawing_number ?? "", r.description, typeLabel(r.item_type), r.unit,
      r.opening, r.inward, r.outward, r.adjustment, r.closing,
    ];
    if (!withValues) return base;
    // Value = quantity × standard cost at full precision (same rule as the live
    // register's Stock Value); totals sum these, never rounded figures.
    const c = r.standard_cost ?? 0;
    const v = {
      opening: r.opening * c, inward: r.inward * c, outward: r.outward * c,
      adjustment: r.adjustment * c, closing: r.closing * c,
    };
    val.opening += v.opening; val.inward += v.inward; val.outward += v.outward;
    val.adjustment += v.adjustment; val.closing += v.closing;
    if (c === 0 && (r.opening !== 0 || r.closing !== 0 || r.inward !== 0 || r.outward !== 0)) noCostWithStock++;
    return [...base, c, v.opening, v.inward, v.outward, v.adjustment, v.closing];
  });
  const totalsRow = [
    ...(group ? [""] : []),
    "", "TOTAL", "", "", "", "", tot.opening, tot.inward, tot.outward, tot.adjustment, tot.closing,
    ...(withValues ? ["", val.opening, val.inward, val.outward, val.adjustment, val.closing] : []),
  ];
  const valueNote = withValues
    ? ` Value = quantity × standard cost (as on the Stock Register).${
        noCostWithStock ? ` ${noCostWithStock} item(s) with stock/movement have no standard cost and are valued at ₹0.` : ""
      }`
    : "";
  const groupNote = group
    ? ` Rows are the direct BOM components of each ${group.columnTitle.toLowerCase()}; a component used in several is listed under each, so there is no grand total.`
    : "";

  const aoa: any[][] = [
    [opts.companyName],
    [input.title],
    [`Period: ${opts.periodLabel}`],
    [`Generated: ${opts.generatedAt}`],
    [],
    headers,
    ...dataRows,
    ...(group ? [] : [totalsRow]),
    [],
    [PERIOD_FOOTNOTE + valueNote + groupNote],
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);

  const headerRow = 5;
  // Last styled row: the TOTAL row, or the last data row in a grouped sheet.
  const totalsIdx = group ? -1 : headerRow + 1 + dataRows.length;
  const lastStyledIdx = group ? headerRow + dataRows.length : totalsIdx;
  const footnoteIdx = lastStyledIdx + 2;
  ws["!merges"] = [0, 1, 2, 3, footnoteIdx].map((r) => ({ s: { r, c: 0 }, e: { r, c: ncols - 1 } }));

  const blockStyles: Record<number, any> = {
    0: { font: { bold: true, sz: 14, color: { rgb: "2D3282" } } },
    1: { font: { bold: true, sz: 12 } },
    2: { font: { italic: true, sz: 10, color: { rgb: "64748B" } } },
    3: { font: { italic: true, sz: 10, color: { rgb: "64748B" } } },
    [footnoteIdx]: { font: { italic: true, sz: 9, color: { rgb: "64748B" } } },
  };
  for (const [r, s] of Object.entries(blockStyles)) {
    const ref = XLSX.utils.encode_cell({ r: Number(r), c: 0 });
    if (ws[ref]) ws[ref].s = s;
  }

  for (let r = headerRow; r <= lastStyledIdx; r++) {
    for (let c = 0; c < ncols; c++) {
      const cell: any = ws[XLSX.utils.encode_cell({ r, c })];
      if (!cell) continue;
      if (r === headerRow) {
        cell.s = {
          font: { bold: true, color: { rgb: "FFFFFF" }, sz: 11 },
          fill: { fgColor: { rgb: "2D3282" } },
          alignment: { horizontal: "center", vertical: "center" },
        };
        continue;
      }
      const isQty = c >= 6 + g;
      const fmt = c >= 11 + g ? RUPEE_FMT : PERIOD_QTY_FMT;
      if (isQty && typeof cell.v === "number") {
        cell.t = "n";
        cell.z = fmt;
      }
      const isTotals = r === totalsIdx;
      const zebra = !isTotals && (r - headerRow - 1) % 2 === 1 ? { fill: { fgColor: { rgb: "F8FAFC" } } } : {};
      cell.s = {
        ...zebra,
        alignment: { horizontal: isQty ? "right" : c === g ? "center" : "left", vertical: "center" },
        ...(isQty ? { numFmt: fmt } : {}),
        ...(isTotals
          ? { font: { bold: true, sz: 11 }, border: { top: { style: "medium", color: { rgb: "94A3B8" } } } }
          : {}),
      };
    }
  }

  ws["!cols"] = [...(group ? [36] : []), 6, 18, 18, 42, 14, 8, 14, 14, 14, 14, 14, ...(withValues ? [16, 18, 18, 18, 18, 18] : [])].map((wch) => ({ wch }));
  // Freeze below the column-header row. NOTE: the pinned xlsx-js-style (1.2.0) has
  // no frozen-pane writer and silently drops this on write (same limitation as
  // buildStockRegisterWorkbook); it is set so it takes effect if the library is upgraded.
  ws["!freeze"] = { xSplit: 0, ySplit: headerRow + 1 };
  ws["!margins"] = { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 };
  (ws as any)["!pageSetup"] = { orientation: "landscape", fitToWidth: 1, fitToHeight: 0, scale: 100 };
  return ws;
}

export function buildStockPeriodWorkbook(
  sheets: StockPeriodSheetInput[],
  opts: { companyName: string; from: string; to: string; generatedAt: string; fileSuffix?: string },
): { workbook: XLSX.WorkBook; filename: string } {
  const periodLabel = `${formatPlainDateIN(opts.from)} to ${formatPlainDateIN(opts.to)}`;
  const wb = XLSX.utils.book_new();
  for (const s of sheets) {
    XLSX.utils.book_append_sheet(
      wb,
      buildStockPeriodSheet(s, { companyName: opts.companyName, periodLabel, generatedAt: opts.generatedAt }),
      s.sheetName,
    );
  }
  const filename = `Stock-Register_${slugifyCompanyName(opts.companyName)}_${opts.from}_to_${opts.to}${opts.fileSuffix ?? ""}.xlsx`;
  return { workbook: wb, filename };
}

// ── Reorder Alerts — grouped by sub-assembly (BD-0016) ────────────────────────

export interface ReorderGroupedExportRow {
  group: string;
  item_code: string;
  item_name: string;
  type: string;
  category: string;
  severity: string;
  used_in: number;
  current_stock: number;
  min_stock: number;
  aimed_qty: number;
  shortage: number;
  suggested_order: number;
  on_order: number;
  status: string;
  po_no: string;
  /** Set on repeat rows: the parent whose row carries Shortage and Suggested Reorder. */
  see_parent: string | null;
}

/** No totals row: Current Stock and On Order repeat under every parent. */
export function buildReorderGroupedWorkbook(
  rows: ReorderGroupedExportRow[],
  opts: { companyName: string; generatedAt: string; filters: string; date: string },
): { workbook: XLSX.WorkBook; filename: string } {
  const headers = [
    "Sub-assembly", "S.No", "Item Code", "Item Name", "Type", "Category", "Severity",
    "Used In (sub-assemblies)", "Current Stock", "Min Stock", "Aimed Qty",
    "Shortage", "Suggested Reorder", "On Order", "Status", "PO No.",
  ];
  const dataRows: (string | number)[][] = rows.map((r, i) => {
    const see = r.see_parent === null ? null : `See ${r.see_parent}`;
    return [
      r.group, i + 1, r.item_code, r.item_name, r.type, r.category, r.severity, r.used_in,
      r.current_stock, r.min_stock, r.aimed_qty,
      see ?? r.shortage, see ?? r.suggested_order, r.on_order, r.status, r.po_no,
    ];
  });
  const numFmtByCol: Record<number, string> = {};
  for (const c of [7, 8, 9, 10, 11, 12, 13]) numFmtByCol[c] = PERIOD_QTY_FMT;
  const workbook = buildReportWorkbook({
    sheetName: "Reorder by Sub-assembly",
    title: "Reorder Alerts — Grouped by Sub-assembly",
    companyName: opts.companyName,
    generatedAt: opts.generatedAt,
    filters: `${opts.filters} · An item used in several sub-assemblies is listed under each; its Shortage and Suggested Reorder are for the whole item and shown once, on its first row. No grand total.`,
    headers, dataRows, numFmtByCol,
    colWidths: [36, 6, 18, 36, 16, 18, 16, 24, 14, 12, 12, 30, 30, 14, 20, 24],
  });
  return { workbook, filename: `Reorder_Sub-Assembly_Wise_${opts.date}.xlsx` };
}

// ── Stock Register — Total stock held (bank view, Dec 2026) ─────────────────────
// One sheet from rpc_stock_register_total_held rows. Display only: the figures are
// the RPC's own; this sums them for the TOTAL row and multiplies by standard cost
// for values, at full precision (STOCK_REGISTER_STANDARDS §2.4). Never Closing Stock.

export interface StockTotalHeldSheetInput {
  title: string;
  rows: Array<{
    item_code: string;
    drawing_number: string | null;
    description: string;
    item_type: string;
    unit: string;
    opening: number;
    purchased: number;
    produced: number;
    consumed: number;
    despatched: number;
    scrapped: number;
    adjustment: number;
    closing: number;
    closing_store: number;
    closing_at_vendor: number;
    closing_awaiting: number;
    closing_wip: number;
    closing_fg_ready: number;
    standard_cost?: number;
  }>;
  includeValues?: boolean;
  group?: { columnTitle: string; labels: string[] };
}

export const TOTAL_HELD_FORMULA =
  "Closing = Opening + Purchased + Produced − Consumed − Despatched − Scrapped ± Adjustment";

const TOTAL_HELD_FOOTNOTE =
  "Counts stock until it is despatched, consumed or scrapped: Store, At Vendor, Awaiting Process, WIP and FG Ready added up. " +
  "Moves between them (DC out and back, issues to work orders) cancel out. Adjustment = physical counts, opening-stock resets " +
  "and manual corrections in the period. Material on a GRN not yet store-confirmed is not included. " +
  "This is not Closing Stock — Closing Stock (Store only) is the In Store export.";

const TOTAL_HELD_KEYS = [
  "opening", "purchased", "produced", "consumed", "despatched", "scrapped", "adjustment", "closing",
  "closing_store", "closing_at_vendor", "closing_awaiting", "closing_wip", "closing_fg_ready",
] as const;

export function buildStockTotalHeldWorkbook(
  input: StockTotalHeldSheetInput,
  opts: { companyName: string; from: string; to: string; generatedAt: string; fileSuffix?: string },
): { workbook: XLSX.WorkBook; filename: string } {
  const withValues = !!input.includeValues;
  const group = input.group;
  if (group && group.labels.length !== input.rows.length) {
    throw new Error("Grouped stock export: one parent label is needed per row");
  }
  const g = group ? 1 : 0;
  const nq = TOTAL_HELD_KEYS.length;
  const headers = [
    ...(group ? [group.columnTitle] : []),
    "S.No", "Item Code", "Drawing No", "Description", "Type", "UOM",
    "Opening", "Purchased", "Produced", "Consumed", "Despatched", "Scrapped", "Adjustment", "Closing",
    "In Store", "At Vendor", "Awaiting Process", "WIP", "FG Ready",
    ...(withValues ? ["Standard Cost (₹)", "Opening Value (₹)", "Closing Value (₹)"] : []),
  ];
  const ncols = headers.length;
  const typeLabel = (t: string) => t.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

  const tot: number[] = TOTAL_HELD_KEYS.map(() => 0);
  let valOpen = 0, valClose = 0, noCostWithStock = 0;
  const dataRows = input.rows.map((r, i) => {
    const q = TOTAL_HELD_KEYS.map((k) => r[k]);
    q.forEach((v, j) => (tot[j] += v));
    const base = [
      ...(group ? [group.labels[i]] : []),
      i + 1, r.item_code, r.drawing_number ?? "", r.description, typeLabel(r.item_type), r.unit, ...q,
    ];
    if (!withValues) return base;
    const c = r.standard_cost ?? 0;
    valOpen += r.opening * c;
    valClose += r.closing * c;
    if (c === 0 && q.some((v) => v !== 0)) noCostWithStock++;
    return [...base, c, r.opening * c, r.closing * c];
  });
  const totalsRow = [
    ...(group ? [""] : []),
    "", "TOTAL", "", "", "", "", ...tot,
    ...(withValues ? ["", valOpen, valClose] : []),
  ];
  const valueNote = withValues
    ? ` Value = quantity × standard cost (as on the Stock Register).${
        noCostWithStock ? ` ${noCostWithStock} item(s) with stock/movement have no standard cost and are valued at ₹0.` : ""
      }`
    : "";
  const groupNote = group
    ? ` Rows are the direct BOM components of each ${group.columnTitle.toLowerCase()}; a component used in several is listed under each, so there is no grand total.`
    : "";

  const periodLabel = `${formatPlainDateIN(opts.from)} to ${formatPlainDateIN(opts.to)}`;
  const aoa: any[][] = [
    [opts.companyName],
    [input.title],
    [`Period: ${periodLabel}`],
    [`Generated: ${opts.generatedAt}`],
    [TOTAL_HELD_FORMULA],
    [],
    headers,
    ...dataRows,
    ...(group ? [] : [totalsRow]),
    [],
    [TOTAL_HELD_FOOTNOTE + valueNote + groupNote],
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);

  const headerRow = 6;
  const totalsIdx = group ? -1 : headerRow + 1 + dataRows.length;
  const lastStyledIdx = group ? headerRow + dataRows.length : totalsIdx;
  const footnoteIdx = lastStyledIdx + 2;
  ws["!merges"] = [0, 1, 2, 3, 4, footnoteIdx].map((r) => ({ s: { r, c: 0 }, e: { r, c: ncols - 1 } }));

  const blockStyles: Record<number, any> = {
    0: { font: { bold: true, sz: 14, color: { rgb: "2D3282" } } },
    1: { font: { bold: true, sz: 12 } },
    2: { font: { italic: true, sz: 10, color: { rgb: "64748B" } } },
    3: { font: { italic: true, sz: 10, color: { rgb: "64748B" } } },
    4: { font: { bold: true, sz: 10, color: { rgb: "2D3282" } } },
    [footnoteIdx]: { font: { italic: true, sz: 9, color: { rgb: "64748B" } }, alignment: { wrapText: true, vertical: "top" } },
  };
  for (const [r, s] of Object.entries(blockStyles)) {
    const ref = XLSX.utils.encode_cell({ r: Number(r), c: 0 });
    if (ws[ref]) ws[ref].s = s;
  }

  const firstQty = 6 + g;
  const firstValue = firstQty + nq;
  for (let r = headerRow; r <= lastStyledIdx; r++) {
    for (let c = 0; c < ncols; c++) {
      const cell: any = ws[XLSX.utils.encode_cell({ r, c })];
      if (!cell) continue;
      if (r === headerRow) {
        cell.s = {
          font: { bold: true, color: { rgb: "FFFFFF" }, sz: 11 },
          fill: { fgColor: { rgb: c >= firstQty + 8 && c < firstValue ? "475569" : "2D3282" } },
          alignment: { horizontal: "center", vertical: "center", wrapText: true },
        };
        continue;
      }
      const isNum = c >= firstQty;
      const fmt = c >= firstValue ? RUPEE_FMT : PERIOD_QTY_FMT;
      if (isNum && typeof cell.v === "number") {
        cell.t = "n";
        cell.z = fmt;
      }
      const isTotals = r === totalsIdx;
      const isClosing = c === firstQty + 7;
      const zebra = !isTotals && (r - headerRow - 1) % 2 === 1 ? { fill: { fgColor: { rgb: "F8FAFC" } } } : {};
      cell.s = {
        ...zebra,
        alignment: { horizontal: isNum ? "right" : c === g ? "center" : "left", vertical: "center" },
        ...(isNum ? { numFmt: fmt } : {}),
        ...(isTotals || isClosing ? { font: { bold: true, sz: 11 } } : {}),
        ...(isTotals ? { border: { top: { style: "medium", color: { rgb: "94A3B8" } } } } : {}),
      };
    }
  }

  const rowMeta: XLSX.RowInfo[] = [];
  rowMeta[footnoteIdx] = { hpt: 42 };
  ws["!rows"] = rowMeta;
  ws["!cols"] = [
    ...(group ? [36] : []), 6, 18, 18, 42, 14, 8,
    ...TOTAL_HELD_KEYS.map(() => 13),
    ...(withValues ? [16, 18, 18] : []),
  ].map((wch) => ({ wch }));
  ws["!freeze"] = { xSplit: 0, ySplit: headerRow + 1 };
  ws["!margins"] = { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 };
  (ws as any)["!pageSetup"] = { orientation: "landscape", fitToWidth: 1, fitToHeight: 0, scale: 100 };

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Total Held");
  const filename = `Stock-Total-Held_${slugifyCompanyName(opts.companyName)}_${opts.from}_to_${opts.to}${opts.fileSuffix ?? ""}.xlsx`;
  return { workbook: wb, filename };
}

// ── DC Returns — Goods Returned from Vendors (one row per GRN line) ────────────

interface DcReturnsExportRowLike {
  dc_number: string;
  dc_date: string | null;
  grn_number: string;
  grn_date: string;
  inward_sl_no: number | null;
  vendor_name: string;
  item_code: string;
  drawing_number: string;
  description: string;
  nature_of_process: string;
  unit: string;
  qty_sent: number | null;
  received: number | null;
  accepted: number | null;
  rejected: number | null;
  store_confirmed: number | null;
  grn_stage: string;
  status: string;
}

const DC_RETURN_STATUS_LABEL: Record<string, string> = {
  draft: "Open",
  recorded: "Partially Complete",
  verified: "Complete",
  deleted: "Deleted",
};

export function buildDcReturnsWorkbook(
  rows: DcReturnsExportRowLike[],
  opts: {
    companyName: string;
    generatedAt: string;
    todayIST: string;
    filters: { search?: string; status?: string; month?: string; showDeleted?: boolean };
    /** Days a GRN has been open (same formula as the screen). */
    daysOpen: (grnDate: string) => number;
  },
): { workbook: XLSX.WorkBook; filename: string } {
  const f = opts.filters;
  const monthLabel = f.month ? formatPlainDateIN(`${f.month}-01`).slice(3).replace("-", " ") : "All months";
  const statusLabel = f.status && f.status !== "all" ? DC_RETURN_STATUS_LABEL[f.status] ?? f.status : "All statuses";
  const filtersText =
    `Month: ${monthLabel} · Status: ${statusLabel} · Search: ${f.search?.trim() ? `"${f.search.trim()}"` : "—"}` +
    ` · Deleted: ${f.showDeleted ? "shown" : "hidden"}`;

  const headers = [
    "S.No", "DC No", "DC Date", "DC Return No", "GRN Date", "Inward Sl No", "Vendor", "Item Code",
    "Drawing No", "Description", "Nature of Process", "UOM", "Qty Sent", "Received", "Accepted",
    "Rejected", "Store Confirmed", "GRN Stage", "Status", "Days Open",
  ];
  let tRecv = 0, tAcc = 0, tRej = 0, tConf = 0;
  const dataRows: (string | number)[][] = rows.map((r, i) => {
    tRecv += r.received ?? 0;
    tAcc += r.accepted ?? 0;
    tRej += r.rejected ?? 0;
    tConf += r.store_confirmed ?? 0;
    return [
      i + 1,
      r.dc_number,
      r.dc_date ? formatPlainDateIN(r.dc_date) : "",
      r.grn_number,
      r.grn_date ? formatPlainDateIN(r.grn_date) : "",
      r.inward_sl_no ?? "",
      r.vendor_name,
      r.item_code,
      r.drawing_number,
      r.description,
      r.nature_of_process,
      r.unit,
      r.qty_sent ?? "",
      r.received ?? "",
      r.accepted ?? "",
      r.rejected ?? "",
      r.store_confirmed ?? "",
      r.grn_stage,
      DC_RETURN_STATUS_LABEL[r.status] ?? r.status,
      r.status === "verified" ? "Done" : r.grn_date ? opts.daysOpen(r.grn_date) : "",
    ];
  });
  // Qty Sent is not totalled: one DC line can appear on several GRN lines (partial
  // returns), so a column sum would double-count what was sent.
  const totalsRow: (string | number)[] = headers.map(() => "");
  totalsRow[1] = "TOTAL";
  totalsRow[13] = tRecv;
  totalsRow[14] = tAcc;
  totalsRow[15] = tRej;
  totalsRow[16] = tConf;

  const numFmtByCol: Record<number, string> = {};
  for (const c of [12, 13, 14, 15, 16]) numFmtByCol[c] = PERIOD_QTY_FMT;
  const colWidths = [6, 16, 13, 16, 13, 12, 24, 16, 16, 36, 22, 8, 11, 11, 11, 11, 14, 18, 18, 10];

  const workbook = buildReportWorkbook({
    sheetName: "DC Returns",
    title: "DC Returns — Goods Returned from Vendors",
    companyName: opts.companyName,
    generatedAt: opts.generatedAt,
    filters: filtersText,
    headers, dataRows, totalsRow, colWidths, numFmtByCol,
  });
  const filename = `DC-Returns_${slugifyCompanyName(opts.companyName)}_${f.month ?? "All"}_${opts.todayIST}.xlsx`;
  return { workbook, filename };
}

// ── DC Balance — Plan vs Received (one row per DC line, from v_dc_line_balance) ──

interface DcBalanceRowLike {
  dc_number: string;
  dc_date: string;
  vendor_name: string | null;
  item_code: string | null;
  drawing_number: string | null;
  description: string | null;
  nature_of_process: string | null;
  unit: string | null;
  plan_qty: number;
  plan_qty_2: number | null;
  unit_2: string | null;
  received_qty: number;
  balance_qty: number;
  accepted_qty: number;
  rejected_qty: number;
  store_confirmed_qty: number;
  grn_numbers: string | null;
  return_due_date: string | null;
  days_overdue: number | null;
  line_status: string;
}

export const DC_BALANCE_STATUS_LABEL: Record<string, string> = {
  pending: "Pending",
  partially_received: "Partial",
  fully_received: "Complete",
  closed_unprocessed: "Closed – Not Processed",
};

/**
 * Plan / Received / Balance totals — only meaningful when every row shares one
 * unit; with mixed units a sum would add NOS to KGS, so no totals are returned.
 */
export function dcBalanceTotals(
  rows: Array<Pick<DcBalanceRowLike, "unit" | "plan_qty" | "received_qty" | "balance_qty">>,
): { unit: string; plan: number; received: number; balance: number } | null {
  if (rows.length === 0) return null;
  const unit = rows[0].unit ?? "";
  if (rows.some((r) => (r.unit ?? "") !== unit)) return null;
  let plan = 0, received = 0, balance = 0;
  for (const r of rows) {
    plan += r.plan_qty;
    received += r.received_qty;
    balance += r.balance_qty;
  }
  return { unit, plan, received, balance };
}

export function buildDcBalanceWorkbook(
  rows: DcBalanceRowLike[],
  opts: {
    companyName: string;
    generatedAt: string;
    todayIST: string;
    filters: { search?: string; status?: string; vendor?: string; overdueOnly?: boolean; month?: string };
  },
): { workbook: XLSX.WorkBook; filename: string } {
  const f = opts.filters;
  const status = f.status ?? "open";
  const statusLabel = status === "open" ? "Pending + Partial" : status === "all" ? "All" : DC_BALANCE_STATUS_LABEL[status] ?? status;
  const monthLabel = f.month ? formatPlainDateIN(`${f.month}-01`).slice(3).replace("-", " ") : "All months";
  const filtersText =
    `Status: ${statusLabel} · Month: ${monthLabel} · Vendor: ${f.vendor || "All"}` +
    ` · Overdue only: ${f.overdueOnly ? "Yes" : "No"} · Search: ${f.search?.trim() ? `"${f.search.trim()}"` : "—"}`;

  const headers = [
    "S.No", "DC No", "DC Date", "Vendor", "Item Code", "Drawing No", "Description", "Process", "Unit",
    "Plan Qty", "Plan Qty 2", "Unit 2", "Received Qty", "Balance Qty", "Accepted", "Rejected", "Store Confirmed",
    "GRN Nos", "Due Date", "Overdue (days)", "Status",
  ];
  const dataRows: (string | number)[][] = rows.map((r, i) => [
    i + 1,
    r.dc_number,
    r.dc_date ? formatPlainDateIN(r.dc_date) : "",
    r.vendor_name ?? "",
    r.item_code ?? "",
    r.drawing_number ?? "",
    r.description ?? "",
    r.nature_of_process ?? "",
    r.unit ?? "",
    r.plan_qty,
    r.plan_qty_2 ?? "",
    r.unit_2 ?? "",
    r.received_qty,
    r.balance_qty,
    r.accepted_qty,
    r.rejected_qty,
    r.store_confirmed_qty,
    r.grn_numbers ?? "",
    r.return_due_date ? formatPlainDateIN(r.return_due_date) : "",
    r.days_overdue ?? "",
    DC_BALANCE_STATUS_LABEL[r.line_status] ?? r.line_status,
  ]);

  const t = dcBalanceTotals(rows);
  let totalsRow: (string | number)[] | undefined;
  if (t) {
    totalsRow = headers.map(() => "");
    totalsRow[1] = "TOTAL";
    totalsRow[8] = t.unit;
    totalsRow[9] = t.plan;
    totalsRow[12] = t.received;
    totalsRow[13] = t.balance;
  }

  const numFmtByCol: Record<number, string> = {};
  for (const c of [9, 10, 12, 13, 14, 15, 16]) numFmtByCol[c] = PERIOD_QTY_FMT;
  const colWidths = [6, 16, 13, 24, 16, 16, 36, 22, 8, 11, 11, 8, 12, 12, 11, 11, 14, 24, 13, 13, 11];

  const workbook = buildReportWorkbook({
    sheetName: "DC Balance",
    title: "DC Balance — Plan vs Received",
    companyName: opts.companyName,
    generatedAt: opts.generatedAt,
    filters: filtersText,
    headers, dataRows, totalsRow, colWidths, numFmtByCol,
  });

  const statusToken = status === "open" ? "Pending-Partial" : status === "all" ? "All" : DC_BALANCE_STATUS_LABEL[status] ?? status;
  const token = [
    f.month ?? statusToken,
    f.overdueOnly ? "Overdue" : "",
    f.search?.trim() || f.vendor ? "Filtered" : "",
  ].filter(Boolean).join("-");
  const filename = `DC-Balance_${slugifyCompanyName(opts.companyName)}_${token}_${opts.todayIST}.xlsx`;
  return { workbook, filename };
}

export function downloadWorkbook(workbook: XLSX.WorkBook, filename: string): void {
  XLSX.writeFile(workbook, filename);
}

// ── Dispatch Records export — one row per unit (serial), plus a record summary ──

export const DISPATCH_UNIT_EXPORT_COLS: ExportColumn[] = [
  { key: "serial_number", label: "Serial No.", width: 16 },
  { key: "dr_number", label: "DR Number", width: 16 },
  { key: "invoice_number", label: "Invoice No.", width: 14 },
  { key: "dispatch_date", label: "Dispatch Date", type: "date", width: 14 },
  { key: "status", label: "Status", width: 12 },
  { key: "customer_name", label: "Customer", width: 32 },
  { key: "customer_po_ref", label: "Customer PO", width: 16 },
  { key: "item_code", label: "Item Code", width: 28 },
  { key: "item_description", label: "Description", width: 32 },
  { key: "quantity", label: "Qty", type: "number", width: 8 },
  { key: "vehicle_number", label: "Vehicle", width: 14 },
  { key: "driver_name", label: "Driver", width: 18 },
  { key: "dispatched_by", label: "Dispatched By", width: 28 },
];

export const DISPATCH_RECORD_EXPORT_COLS: ExportColumn[] = [
  { key: "dr_number", label: "DR Number", width: 16 },
  { key: "invoice_number", label: "Invoice No.", width: 14 },
  { key: "dispatch_date", label: "Dispatch Date", type: "date", width: 14 },
  { key: "status", label: "Status", width: 12 },
  { key: "customer_name", label: "Customer", width: 32 },
  { key: "customer_po_ref", label: "Customer PO", width: 16 },
  { key: "serials", label: "Serial Nos.", width: 40 },
  { key: "units", label: "Units", type: "number", width: 8 },
  { key: "units_without_serial", label: "Units Without Serial", type: "number", width: 12 },
  { key: "vehicle_number", label: "Vehicle", width: 14 },
  { key: "driver_name", label: "Driver", width: 18 },
  { key: "driver_contact", label: "Driver Contact", width: 16 },
  { key: "dispatched_by", label: "Dispatched By", width: 28 },
  { key: "delivered_at", label: "Delivered On", type: "date", width: 14 },
];

type DispatchExportRecord = {
  dr_number: string;
  invoice_number?: string | null;
  dispatch_date: string | null;
  status: string;
  customer_name: string | null;
  customer_po_ref: string | null;
  vehicle_number: string | null;
  driver_name: string | null;
  driver_contact: string | null;
  dispatched_by: string | null;
  delivered_at: string | null;
  items?: Array<{
    item_code: string | null;
    item_description: string | null;
    quantity: number | string | null;
    serial_number: string | null;
  }>;
};

const DISPATCH_STATUS_LABEL: Record<string, string> = { draft: "Draft", dispatched: "Dispatched", delivered: "Delivered" };

/** One row per line; lines carrying a serial are one unit each. */
export function buildDispatchUnitRows(records: DispatchExportRecord[]): Record<string, unknown>[] {
  return records.flatMap((dr) =>
    (dr.items ?? []).map((li) => ({
      serial_number: li.serial_number ?? "",
      dr_number: dr.dr_number,
      invoice_number: dr.invoice_number ?? "",
      dispatch_date: dr.dispatch_date,
      status: DISPATCH_STATUS_LABEL[dr.status] ?? dr.status,
      customer_name: dr.customer_name ?? "",
      customer_po_ref: dr.customer_po_ref ?? "",
      item_code: li.item_code ?? "",
      item_description: li.item_description ?? "",
      quantity: Number(li.quantity ?? 0),
      vehicle_number: dr.vehicle_number ?? "",
      driver_name: dr.driver_name ?? "",
      dispatched_by: dr.dispatched_by ?? "",
    })),
  );
}

export function buildDispatchRecordRows(records: DispatchExportRecord[]): Record<string, unknown>[] {
  return records.map((dr) => {
    const items = dr.items ?? [];
    const serials = items.map((li) => li.serial_number).filter((s): s is string => !!s);
    return {
      dr_number: dr.dr_number,
      invoice_number: dr.invoice_number ?? "",
      dispatch_date: dr.dispatch_date,
      status: DISPATCH_STATUS_LABEL[dr.status] ?? dr.status,
      customer_name: dr.customer_name ?? "",
      customer_po_ref: dr.customer_po_ref ?? "",
      serials: serials.join(", "),
      units: items.reduce((n, li) => n + Number(li.quantity ?? 0), 0),
      units_without_serial: items.filter((li) => !li.serial_number).reduce((n, li) => n + Number(li.quantity ?? 0), 0),
      vehicle_number: dr.vehicle_number ?? "",
      driver_name: dr.driver_name ?? "",
      driver_contact: dr.driver_contact ?? "",
      dispatched_by: dr.dispatched_by ?? "",
      delivered_at: dr.delivered_at,
    };
  });
}

export function exportDispatchRecords(records: DispatchExportRecord[], filename: string): void {
  exportMultiSheet(
    [
      { sheetName: "Units", columns: DISPATCH_UNIT_EXPORT_COLS, data: buildDispatchUnitRows(records) },
      { sheetName: "Dispatch Records", columns: DISPATCH_RECORD_EXPORT_COLS, data: buildDispatchRecordRows(records) },
    ],
    filename,
  );
}
