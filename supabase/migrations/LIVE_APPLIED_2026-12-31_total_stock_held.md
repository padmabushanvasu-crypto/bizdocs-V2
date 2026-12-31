# Live-applied 31 Dec 2026 — Total stock held register (bank view)

Applied through Supabase MCP `apply_migration` (Vasu: "Create this and make it available as a distinct option under the stock register").
Read-only: creates one STABLE, security-invoker function. No table, column, trigger or data change.

| Migration | What it does | Inverse |
|---|---|---|
| stock_register_total_held | `rpc_stock_register_total_held(p_from date, p_to date)` — first version | `drop function public.rpc_stock_register_total_held(date, date)` |
| stock_register_total_held_fix_ambiguity | Same function, re-created with `#variable_conflict use_column` and aliased CTE columns (the first version raised "column reference item_id is ambiguous") | same as above |

## What it returns

Per item, whole IST days: `opening, purchased, produced, consumed, despatched, scrapped, adjustment, closing` and the closing split `closing_store` (free + substore), `closing_at_vendor` (in_process), `closing_awaiting`, `closing_wip` (subassembly_wip + fg_wip), `closing_fg_ready`.

- Held buckets: free, substore, in_process, awaiting_process, subassembly_wip, fg_wip, fg_ready. Moves between them cancel out.
- Positions use the same assert-anchor logic as `rpc_stock_register_range`, bucket by bucket, then add up.
- Purchased = `grn_receipt` into a held bucket. Produced = `assembly_output` into a held bucket (sub-assembly, FG, RM conversion output).
- Consumed / Despatched / Scrapped = out to `consumed` (or `consumable_issue`) / `dispatched` / `scrap` (or `rejection_writeoff`, `scrap_write_off`), net of rows coming back.
- Adjustment = closing − opening − purchased − produced + consumed + despatched + scrapped (physical counts, opening-stock resets, manual corrections).

## Verified (November 2026, 31 Dec)

- `closing_store` = `rpc_stock_register_range(…,'free').closing` and `closing_at_vendor` = `rpc_stock_register_range(…,'in_process').closing` on all 5,220 items.
- The five parts add up to `closing` on every item.
- November adjustment is almost all physical counts (805 count rows).
- 96 items close negative in total (79 negative Store, 30 negative WIP) — the open sub-assembly WIP drift and negative Store items (stock audit 11 Dec).
- About 0.6 s for one month.
