# Open work — BizDocs V2

Only what is open. Delete a line when it ships; git keeps the history. Older list: `docs/archive/PROGRESS-2026-07.md`.

_Checked against the live system on 2 Jan 2027._

| # | Open item | Next step | Who |
|---|---|---|---|
| 1 | 21 items where At Vendor is lower than the returns waiting for store confirm. Traced 2 Jan: 6 ready to correct, 7 probably counted into Store already, 6 need the team to say where the goods are, V869 and 230370 G separate | Correct the 6 after a dry run; team answers for the 13 | Vasu approves; store team |
| 2 | 75 active items negative in Store, −14,267 in total (35 and −9,273 on 11 Dec) | Book missing returns, fix duplicate items, then count | Store team, Vasu |
| 3 | Sub-assembly and FG WIP are not ledger-owned; `rpc_return_or_scrap_wip` still clamps with `GREATEST(0)` and always uses the sub-assembly bucket | Fix the function, then make the buckets ledger-owned | Vasu approves |
| 4 | No unique index on normalised `item_code`; duplicates split stock | Merge duplicates, then add the index | Vasu approves |
| 5 | Seven tables readable with the public key ("OLTC dashboard read"), and this repo is public | Give the dashboard its own sign-in, then drop the policies | Vasu decides |
