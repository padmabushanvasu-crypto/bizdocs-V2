# Open work — BizDocs V2

Only what is open. Delete a line when it ships; git keeps the history. Older list: `docs/archive/PROGRESS-2026-07.md`.

_Checked against the live system on 2 Jan 2027._

| # | Open item | Next step | Who |
|---|---|---|---|
| 1 | 23 items where At Vendor is lower than the returns waiting for store confirm (35 GRN lines) | Trace each, one correction per item after a dry run (`docs/FIX-GUIDE.md` §3 A) | Vasu approves; 230309 needs a count |
| 2 | 75 active items negative in Store, −14,267 in total (35 and −9,273 on 11 Dec) | Book missing returns, fix duplicate items, then count | Store team, Vasu |
| 3 | Sub-assembly and FG WIP are not ledger-owned; `rpc_return_or_scrap_wip` still clamps with `GREATEST(0)` and always uses the sub-assembly bucket | Fix the function, then make the buckets ledger-owned | Vasu approves |
| 4 | No unique index on normalised `item_code`; duplicates split stock | Merge duplicates, then add the index | Vasu approves |
| 5 | Seven tables readable with the public key ("OLTC dashboard read"), and this repo is public | Give the dashboard its own sign-in, then drop the policies | Vasu decides |
