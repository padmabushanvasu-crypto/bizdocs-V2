# Live-applied 14 Dec 2026: procurement category, full sheet

Source: client's full `CATEGORY_INS-4.xls` (14 Dec). It replaces the 11 Dec load. The Category text column is used as the authority.

| Migration | What it does |
|---|---|
| item_category_import_20261214_staging | Staging table `item_category_import_20261214` (RLS on): 473 keys (313 drawing numbers, 160 hardware codes), 31 flagged `is_conflict` |
| item_procurement_category_load_20261214 | Snapshot `item_category_backup_20261214` (RLS on) of every item's value; drawing keys set from the sheet (same raw-material rule as 11 Dec); conflict keys cleared where they held the 11 Dec value; hardware keys tagged DP where exactly one bought-out/consumable item matched |
| item_procurement_category_hardware_dp_20261214 | Remaining hardware keys (all DP in the sheet): every active exact match that is not made in-house (no process route, no own BOM, not sub-assembly/FG) set to DP |
| stock_alerts_action_status_and_pipeline (11 Dec, run 11 Dec on Vasu's go) | See `20261211_stock_alerts_action_status.sql` |

No hand edits existed before the load (checked: all 730 tagged items matched the 11 Dec load).

**Undo:** `update items i set procurement_category = b.before from item_category_backup_20261214 b where b.id = i.id;`

## Result (verified 14 Dec 2026)
- 290 active items changed; 487 active items tagged (11 Dec: 286)
- 115 of 289 current reorder alerts carry a category
- Open: 31 conflicting drawings, 39 rows where the tick columns disagree with the Category text, 33 hardware rows not set. Sent to Vasu as `Category open items 14 Dec.xlsx`.
- Not stored yet: the tick columns' process detail (in-house operation, finishing type).
