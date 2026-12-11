# Live-applied 11 Dec 2026 — Item procurement category

Applied through Supabase MCP `apply_migration` (Vasu's go: "Incorporate that to the app now").
Source: the client's `CATEGORY_INS-4.xls` sub-assembly sheets, column "Category".

| Code | Sheet | Meaning |
|---|---|---|
| OTP | 01 | Other State Purchase |
| DP | 02 | Direct Purchase |
| RMP | 03 | Raw Material Purchase |
| INN | 04 | In-house |
| FINI | 05 | Finishing |

| Migration | What it does | Inverse |
|---|---|---|
| item_procurement_category | `items.procurement_category text[] not null default '{}'` + CHECK `items_procurement_category_valid` (subset of the five codes); staging table `item_category_import_20261211` (RLS on, no policies); `stock_alerts` view re-created with `procurement_category` appended as the last column (security_invoker kept, every other column unchanged) | Re-create `stock_alerts` without the last column, then `alter table items drop column procurement_category` |
| item_category_import_20261211_rows | 312 drawing-numbered rows from the sheet into the staging table (`drg_norm` = upper, whitespace stripped); 40 flagged `is_conflict` (same drawing, different codes on different sheets — mostly ASGB 9 vs 17) | `truncate item_category_import_20261211` |
| item_procurement_category_load_20261211 | Sets `items.procurement_category` where empty, matching `drg_norm` to normalised `drawing_number` or `item_code`; conflicts skipped; raw-material items skipped when a non-raw item shares the drawing (the rod is not the part) | `update items set procurement_category = '{}' where procurement_category <> '{}'` (nothing else wrote the column before this load) |

## Result (verified 11 Dec 2026)

- 271 of 272 non-conflicting drawings applied; 730 items tagged (286 active — the rest are inactive `~MERGED` / `~DUPLICATE-IMPORT` copies)
- 68 of the 266 current `stock_alerts` rows carry a category
- Not loaded: the 40 conflicting drawings (`select * from item_category_import_20261211 where is_conflict`) and ~200 generic hardware rows (screws, washers, MCBs) that have no drawing number to match on — set from the item master form
