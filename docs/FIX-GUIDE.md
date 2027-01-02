# BizDocs fix guide

Use it to find the right place quickly. Rules are in `CLAUDE.md`; how stock must behave is in the governance document. Read **one row** of §1, check §2 for the symptom, then open only those files.

Last checked against the code and live database: 2 Jan 2027. If a row is wrong, correct the row in the same change.

## 1. Where things are

GOV = `STOCK_LIFECYCLE_GOVERNANCE.md`, STD = `STOCK_REGISTER_STANDARDS.md`. Paths are under `src/`. Tests are in `lib/__tests__/` unless a folder is given; run one set with `npx vitest run <name>`.

| Area | Screens (`pages/`) | Code (`lib/`) | Database | Read | Tests |
|---|---|---|---|---|---|
| Purchase order | PurchaseOrderForm, PurchaseOrderDetail, PurchaseOrdersList | purchase-orders-api, po-line-amount | `replace_po_line_items`; received/pending are trigger-owned | GOV Stage A, 3.1, 3.2 | po-line, grn-detail-po-pending |
| GRN, QC, Store confirm | GRNDetail, GRNForm, GRNRegister, GrnQueue, QcQueue, GrnStoreQueue, ReadyToMoveQueue | grn-api, grn-linked-doc, po-receipt-consumption | `rpc_record_grn`, `rpc_store_confirm_plain_lines`, `rpc_store_confirm_job_card_lines`, `rpc_credit_partial_stock` | GOV Stage B, B2, B3, 3.6 | grn- |
| DC, job work | DeliveryChallanForm, DeliveryChallanDetail, DeliveryChallansRegister | delivery-challans-api, dc-balance-api, dc-receipt-utils | `rpc_issue_dc_plain_lines`, `_dc_sync_plain_item`, `rpc_cancel_dc`, `rpc_delete_delivery_challan` | GOV Stage C, B3, 3.4, 3.8 | dc- |
| Job cards | JobWorks, JobWorkDetail, JobCardDetail | job-works-api, dc-intelligence-api | `rpc_open_job_card`, `rpc_confirm_internal_step`, `rpc_dispose_rejected`, `job_card_stage_ledger` | GOV Stage C | job-card |
| Sub-assembly, FG work orders | SubAssemblyWorkOrders, FinishedGoodWorkOrders, AssemblyWorkOrderDetail | production-api, assembly-orders-api, bom-api, fg-serials | `rpc_create_awo`, `rpc_accept_awo_and_produce`, `rpc_return_or_scrap_wip`, `rpc_delete_awo` | GOV Stage D, 3.5 | fg-serials, `UserQtyFields` |
| Material issue (MIR) | StorekeeperQueue (`/storekeeper`) | production-api, stock-free-api | `rpc_confirm_mir`, `rpc_confirm_material_issue` | GOV Stage D, B2 | none: test by rolled-back dry run |
| RM conversion | RmConversionNew, RmConversionRegister | rm-conversions-api, item-conversions-api | `rpc_post_rm_conversion`, `rpc_reverse_rm_conversion` | GOV Stage D2, B3 | rm-conversion, `RmConversion` |
| Stock Register, exports | StockRegister; `components/StockPeriodExportModal` | items-api, export-utils, stock-period-scope | `rpc_stock_register_range`, `rpc_stock_register_total_held` | STD 1, 2, 6 | stock-period, export-utils |
| Reorder Alerts | ReorderIntelligence; `components/StockAlertsBoard` | reorder-api, reorder-grouped-export, procurement-category | view `stock_alerts` | STD 1 | `StockAlertsBoard`, reorder- |
| Ledger, physical count | InventoryLedger, PhysicalCount, PhysicalCountApprovalQueue | inventory-ledger-api, physical-count-api | `rpc_submit_physical_count`, `rpc_approve_physical_count` | GOV 1, 4; STD 3, 4 | none: test by rolled-back dry run |
| Invoice | InvoiceForm, InvoiceDetail, InvoiceRegister | invoices-api, gst-utils, tax-utils | invoice posts no stock | GOV Stage E | none |
| Dispatch, serials | DispatchRecordForm, DispatchRecordDetail, SerialNumbers | dispatch-api, fg-serials | `rpc_confirm_dispatch_record`, `rpc_revert_dispatch_record` | GOV Stage E | dispatch- |
| Menu, home, access | HomeRoute, WorkQueue, `components/AppSidebar`, `components/MobileNav` | nav-layout, role-access, permissions, work-queue-api | RLS policies | STD 7 | newux, nav-layout, new-pages-access |
| Checks, trace, item flow | Controls, Trace, ItemFlowPage | controls-api, trace-api, item-flow, document-flow-api | read-only views | STD 1 rules 8–10 | -readonly, trace, item-flow |

Large files: search inside, don't read whole. `GRNDetail.tsx` is about 4,500 lines and `grn-api.ts` about 3,900.

**Two store queues:** `/storekeeper` is material issue (`StorekeeperQueue`); `/storekeeper-queue` is GRN store confirm (`GrnStoreQueue`).

## 2. Symptoms seen before

| The team says | Check first | Seen in |
|---|---|---|
| "GRN can't be confirmed", "Insufficient in_process stock" | At Vendor for the item is lower than what is coming back. Usually an old double posting (a GRN from before the 28 Jul 2026 correction, store-confirmed after it), a mixed-unit DC, or a receipt booked another way, not the current GRN. Trace that item, then one correcting ledger entry after a dry run. If Store was counted since, correct At Vendor only; otherwise move it from Store. **Don't remove the check.** Run §3 A for others that will fail | GRN 2659, 3221, 3413, 3414, 3465, 3049, 3442 |
| "Accepted, but not in Store stock" | It may be in **Awaiting next process**: GRN not Final and the route has an outside step left. Check the route, then the bucket | BD-0014 |
| Store is negative | For sub-assembly parts this is allowed (confirmed over-issue). Look for a DC return not booked, a duplicate item splitting stock, or late entry | 230206, 230207, V869 |
| Stock is on the wrong item | Two active items with the same code. There is no unique index on `item_code` | V869, 230370 G R0 |
| A record is missing from a list or queue | Filters first: date or month, status, 1,000-row cut-off, `deleted_at`. Then whether the step that creates it ran. **More than one cause is common** | BD-0018 (two fixes in one day) |
| Export lacks a column or shows 0 | The export's own column list and source field, not the screen's | BD-0012, BD-0013 |
| Retired items still show | Parent or child `status` is not filtered | BD-0017 |
| A saved field is lost or wrong after edit | Create and edit are separate paths. Check that the save function lists the column | BD-0019, `rate_basis` |
| Pending or ordered qty differs between screens | GRN lines hold a snapshot; the PO value is live. Rejected units don't use up PO balance | BD-0011, GRN 614 |
| Figures double | Same part on two BOM lines, or two writers for one effect | duplicate BOM items |

Deeper history: `grep` the symptom in `ERP-ENGINEERING-KNOWLEDGE/03-FAILURE-CATALOGUE.md`. Don't read it whole.

## 3. Ready checks (read-only)

**A. Returned lines that will fail store confirm** (At Vendor is less than what is waiting; plain lines only). For like-for-like returns the stock comes from the item that was **sent**. `counted since` = Store was counted after the GRN arrived: the goods may already be in Store stock, so **confirming can count them twice**. Check the counts before unblocking.
```sql
with w as (
  select coalesce(s.id, i.id) as item_id, coalesce(s.item_code, i.item_code) as item_code,
         coalesce(s.stock_in_process, i.stock_in_process) as at_vendor,
         g.grn_number, public._grn_line_held_available(gl.id) as waiting,
         exists (select 1 from physical_counts pc where pc.item_id = gl.item_id
                 and pc.status = 'approved' and pc.reviewed_at > g.created_at) as counted_since
  from grn_line_items gl
  join grns g on g.id = gl.grn_id
  join items i on i.id = gl.item_id
  join dc_line_items d on d.id = gl.dc_line_item_id
  left join items s on s.id = d.item_id and d.item_id <> gl.item_id
  where g.company_id = '45c14753-4e54-4327-bf77-dd9fb72899dc'
    and g.status not in ('deleted','cancelled') and g.grn_stage = 'awaiting_store'
    and d.job_card_id is null and not coalesce(gl.store_confirmed, false)
    and not public._grn_line_is_transform(d.item_id, gl.item_id))
select item_code, max(at_vendor) at_vendor, sum(waiting) waiting,
       string_agg(distinct grn_number || case when counted_since then ' (counted since)' else '' end, ', ') grns
from w where waiting > 0 group by item_id, item_code having max(at_vendor) < sum(waiting) - 0.001;
```

**B. Which functions write or mention a column** (before adding or changing one)
```sql
select p.oid::regprocedure from pg_proc p
where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
  and pg_get_functiondef(p.oid) ilike '%COLUMN_NAME%';
```

**C. Dry run of a correction or function change:** wrap it in a `DO` block that ends with `RAISE EXCEPTION 'DRYRUN_OK …'`. Everything rolls back and the message carries the result. This is still SQL against production: get the same approval as for the real run.

## 4. Live database facts that surprise people
- The nightly drift check compares screen with **ledger** only. 100% clean does not mean the ledger matches the documents or the shelf.
- `stock_free`, `stock_in_process` and `stock_awaiting_process` are ledger-owned: a direct write is overridden and logged. The WIP buckets are **not** yet.
- `recompute_po_line_received_quantity` is live but not in the migration files. `trg_grn_stage_update` no longer exists; don't recreate it, it double-posted stock.
- Open GRN lines can also be used up by DCs, conversions, work orders and job cards. Use `_grn_line_held_available(line_id)`, not accepted − confirmed.

## 5. Closing a fix
Keep something only if it will save the next person time, and only in one place:

| What was learned | Where it goes |
|---|---|
| A bug that can be reproduced in code | A test |
| A rule the database can enforce | Propose the constraint or trigger |
| A rule or flow changed | The governance section, amended in place |
| The same symptom a second time | One row in §2 |
| Anything else | The commit message. No new file |
