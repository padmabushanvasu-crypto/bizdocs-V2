# Live-applied 7 Dec 2026 — Awaiting next process

Applied through Supabase MCP `apply_migration`; file names match the live versions.
Dry-run first in one transaction ended by RAISE (nothing kept): DC issue, DC edit
400→300→400, DC delete, DC cancel, four store confirms (PO not Final, DC not Final,
DC not Final but route finished, DC Final), RM conversion post + reverse with and
without route, exception move, direct-write guard. Columns matched the ledger at
every step; one overload per patched function.

| Version | File | What it does | Inverse |
|---|---|---|---|
| 20261207031451 | awaiting_next_process_bucket | New ledger bucket `awaiting_process` + ledger-owned `items.stock_awaiting_process`; RM conversion output, non-final store confirm, DC issue / edit / cancel / delete and RM reversal routed through it; `rpc_move_awaiting_process`; stock registers accept the bucket | None written. Functions were patched in place from their live bodies; to undo, re-apply the previous bodies (`pg_get_functiondef` captured in the session) and drop the triggers/column only after `stock_awaiting_process` is zero everywhere |
| 20261207033005 | awaiting_next_process_function_acl | No PUBLIC/anon EXECUTE on the new SECURITY DEFINER functions; standard search_path on invoker helpers | n/a |

## Data correction (Vasu approved, 7 Dec 2026)

One ledger row, `execute_sql`:

```sql
INSERT INTO stock_ledger (company_id, item_id, item_code, item_description, transaction_date, transaction_type, qty_in, qty_out,
  balance_qty, unit_cost, total_value, reference_type, reference_id, reference_number, notes, from_state, to_state)
SELECT i.company_id, i.id, i.item_code, i.description, CURRENT_DATE, 'manual_adjustment', 0, 400, public._stock_ledger_last_balance(i.id), 0, 0,
  'correction', '94f9be12-4eb4-43b1-9617-6750b51a48bb', NULL,
  'Reclassified: 5 Dec RM conversion output still needs Milling - VMC (DC-26-27/1468) — Store to Awaiting next process (Vasu approved 7 Dec 2026)',
  'free', 'awaiting_process'
FROM items i WHERE i.id = 'c0051562-0163-4591-b44e-6108c0f046a5';
-- ledger row 9d2abc25-3a6c-49ef-ba47-344abd7df40f
```

After: 230206 Store −715, Awaiting next process 400 (both equal the ledger). Inverse: one
`manual_adjustment` `awaiting_process → free` of 400 with `reverses_ledger_id` set — only
while the 400 are still in Awaiting (i.e. before DC-26-27/1468 is issued).
