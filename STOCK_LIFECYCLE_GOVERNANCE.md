# BizDocs V2 — Stock Lifecycle Governance Document

**Status:** Authoritative. This document is the governing reference for every SQL session, Claude Code session, and architectural decision touching stock, and it complements CLAUDE.md. Where CLAUDE.md defines *how to operate*, this document defines *how the system is supposed to behave*. Any proposed change that contradicts this document is wrong until this document is deliberately amended.

**Written:** August 2026, from ~6 months of production operation, incident history, and live-schema verification against project `mclskjvrkopowusevuyk` (company `45c14753-4e54-4327-bf77-dd9fb72899dc`).

**Audience:** Claude (chat), Claude Code, and any future engineer. Read it in full before designing anything new in the procurement → production → dispatch chain, or changing two or more stages. For a single fix, read §0, §1, §4 and §5 plus the sections `docs/FIX-GUIDE.md` names for the module.

---

## 0. Prime Directive

**Stock is the heart of this ERP.** Every document type in the system — PO, GRN, DC, Job Card, AWO, MIR, Invoice, Dispatch — exists to move material between states in a controlled, auditable way. A feature that produces correct-looking screens but incorrect stock movement is a failed feature. A fix that repairs one screen but breaks a downstream ledger balance is a regression, not a fix.

Before any change, the question is never "does this fix the reported symptom?" It is: **"after this change, does every unit of material still have exactly one truthful, ledger-backed location, across the forward flow AND every reverse path (edit, delete, cancel, reversal) of every stage it can pass through?"**

---

## 1. The Foundation: Buckets, States, and the Ledger

### 1.1 Physical bucket columns (on `items`)

Verified live:

| Column | Meaning |
|---|---|
| `stock_free` | Usable stock in the store. **The only bucket counted as closing stock.** |
| `stock_in_process` | Out at a vendor via DC / job work |
| `stock_awaiting_process` | **Awaiting next process (Dec 2026):** made but not finished — back in the factory, waiting for its next outside process. Not Store, not closing stock, never drawn by a work order. Ledger-owned (bucket `awaiting_process`). See §2 Stage B3 |
| `stock_in_subassembly_wip` | Issued to a sub-assembly build |
| `stock_in_fg_wip` | Issued to a finished-good build |
| `stock_in_fg_ready` | Finished goods on the floor, awaiting invoice/dispatch |
| `stock_wip`, `stock_raw_material`, `stock_finished_goods` | Legacy columns. Do not write to these. Do not build new logic reading them. |

Rules:

1. **Closing stock = `stock_free` only.** WIP buckets are never included in closing stock or stock-position calculations. The Stock Register and its Excel export already follow this; never regress it. The separate **Total stock held** export (bank view, `rpc_stock_register_total_held`, 31 Dec 2026) adds the buckets up on purpose and is never presented as closing stock — see STOCK_REGISTER_STANDARDS §1 rule 11.
2. Bucket columns are **derived caches** of the ledger. Every write must go through the ledger RPC stack (`rpc_increment_stock_bucket` and the guarded RPCs). No direct `UPDATE items SET stock_free = ...` outside a deliberate, signed-off reconciliation.
3. The WIP and FG-ready columns carry DB-level non-negative CHECK constraints; `stock_free`, `stock_in_process` and `stock_awaiting_process` do not (verified live 2027-01-02: they are ledger-owned and the guards sit in the posting RPCs; `stock_free` may go negative only through a confirmed sub-assembly over-issue, §2 Stage D, or a signed-off correction). A change that would otherwise drive a bucket negative must **fail loudly** (`RAISE EXCEPTION`), never clamp silently (`GREATEST(0, ...)` / JS `Math.max`). Silent clamping is how the 78-item / 4,575-unit phantom-stock incident happened.

### 1.2 The state machine

Canonical states: `incoming → free → {in_process | subassembly_wip | in_fg_wip} → ... → in_fg_ready → dispatched`, with terminal states `consumed`, `scrap`/`scrapped`, `returned_to_vendor`, `dispatched`.

Canonical transitions (verified against live ledger data):

| Event | transaction_type | from_state → to_state |
|---|---|---|
| PO goods accepted + store-confirmed | `grn_receipt` | `incoming → free` |
| Material sent to vendor (DC) | `dc_issue` | `free → in_process`, or `awaiting_process → in_process` for parts awaiting their next process (drawn first) |
| Store confirm, GRN not Final, route still has an outside step | `dc_return` / `grn_receipt` | `in_process → awaiting_process` / `incoming → awaiting_process` |
| Exception move (missed Final tick, last step in-house, correction) | `manual_adjustment` (`reference_type='awaiting_process_move'`) | `awaiting_process ↔ free` via `rpc_move_awaiting_process` |
| Material returned from vendor (DC-return GRN, final, store-confirmed) | `dc_return` | `in_process → free` |
| Components issued to sub-assembly build | `assembly_issue` | `free → subassembly_wip` |
| Components issued to FG build | `assembly_issue` | `free → in_fg_wip` |
| Components consumed on AWO acceptance | `assembly_consumption` | `subassembly_wip → consumed` (or `in_fg_wip → consumed`) |
| Built output enters stock | `assembly_output` | `null → free` (sub-assembly) or `null → in_fg_ready` (FG) |
| Unused components returned from a build | `assembly_return` | `subassembly_wip → free` / `in_fg_wip → free` (also valid: `consumed → free` for completed-WO reversal) |
| WIP scrapped | `scrap_write_off` | `subassembly_wip → scrap` |
| QC rejection, scrap disposition | `rejection_writeoff` | source → `scrapped` (ledger-only leg; FREE untouched) |
| QC rejection, return-to-vendor | `vendor_return` leg pattern | source → `returned_to_vendor` (ledger-only leg) |
| Dispatch Record confirmed | `invoice_dispatch` | `in_fg_ready → dispatched` (resale: `free → dispatched`) |
| Consumables | `consumable_issue` / `consumable_return` | `free → consumed` / `consumed → free` |
| RM Conversion: raw material used | `assembly_consumption` (`reference_type='rm_conversion'`) | `free → consumed` — the whole quantity used, once |
| RM Conversion: offcut/scrap inside that draw | `scrap_write_off` | `consumed → scrap` (a label on the draw; FREE untouched) |
| RM Conversion: each item produced | `assembly_output` | `null → awaiting_process` when the item's route still has an outside step after step 1, else `null → free`; one row per output line |
| RM Conversion reversed | `assembly_return` (+ `manual_adjustment` for the scrap label) | outputs out of the bucket they went into; inputs `consumed → free`; `scrap → consumed` |
| Opening stock | `opening_stock` | `null → free` |
| Corrections, merges, reconciliations | `manual_adjustment` | any → any, with explicit states |

Rules:

4. **`from_state` and `to_state` must be populated on every new ledger row.** Single-row transition model, not double-entry pairs. Live data contains historical NULL-state rows (`opening_stock`, early `dc_return`, `manual_adjustment`); those are legacy — never add more.
5. **Canonical label is `subassembly_wip`.** Live data contains legacy variants (`in_subassembly_wip`, `wip`, `stock_free`, `stock_in_fg_ready` as *state labels*). All write paths were standardized; display maps (`STATE_LABELS`) translate historical variants. New code writes canonical labels only. Reconciliation queries must treat legacy labels as aliases, not as separate states.
6. **The ledger is append-only.** Never edit or delete historical rows. Corrections are compensating forward entries. The only exception ever made was archiving verified-spurious rows into a `z_spurious_ledger`-style archive table during a signed-off incident cleanup — that is an incident procedure, not a pattern.
7. The `stock_ledger` CHECK constraint enumerates allowed transaction types (verified live: `grn_receipt, job_card_issue, job_card_return, assembly_consumption, assembly_output, assembly_issue, assembly_return, scrap_write_off, consumable_issue, consumable_return, invoice_dispatch, dc_issue, dc_return, opening_stock, manual_adjustment, rejection_writeoff`). Adding a type means amending the constraint deliberately, with a migration file, not casting around it.

### 1.3 UOM rule (enforced at every stage)

Every item has a **primary quantity** (authoritative UOM) and an optional **alternate quantity** (`_2` columns: `quantity_2`, `unit_2`, `conforming_qty_2`, ...).

- Alternate qty exists for goods movement and physical measurement only: PO ordering reference, GRN receiving, DC send/receive, QC capture.
- **All stock math — buckets, ledger quantities, closing stock, shortage, reorder — uses primary qty only. Never alternate.**
- `rate_basis` (`primary`/`alternate`, snapshotted from DC/PO lines onto GRN lines at creation) governs *pricing* only, never stock.
- The inward/QC/store chain may *display* alternate figures for audit; it must *credit* primary. A recurring bug class is agents "fixing" alt-basis flows by routing stock through `_2` columns — this is always wrong (see §7, alt-GRN incident).

---

## 2. Forward Flow, Stage by Stage

This is the canonical happy path. Every stage lists its stock effect. **A stage with no listed stock effect must not touch stock.**

### Stage A — Purchase Order

1. PO created (`purchase_orders` + `po_line_items`) → status `pending_approval` → approved → issued. **No stock effect.** A PO is a promise, not material.
2. `po_line_items.received_quantity` and `pending_quantity` are **trigger-owned computed columns** (`grn_line_items_sync_po_received`, `trg_po_line_items_sync_pending_quantity`, `recompute_po_line_received_quantity`). They have exactly one writer: the trigger stack. No RPC, no client code, and no fix may write them directly.
3. `recompute_po_line_received_quantity` reads `accepted_quantity` until store confirmation, then switches to `store_confirmed_qty`. This asymmetry is deliberate; do not "simplify" it.
4. `trg_prevent_po_over_receipt` is the authoritative over-receipt ceiling. Any additional over-receipt guard inside an RPC is redundant and, because triggers also write, race-prone. Remove rather than duplicate.

### Stage B — GRN (PO receipt): three gates before stock exists

The two-stage GRN plus store confirmation is the single most important sequencing invariant in the system:

1. **Stage 1 — Inward (quantitative):** physical receipt recorded. Optionally in alternate UOM. **No stock effect.**
2. **Stage 2 — QC (qualitative):** `accepted_quantity` / `conforming_qty` / `non_conforming_qty` recorded, measurements captured, dispositions set. **Accepted quantity credits stock only per the established stock-posting path (`stock_posted_at` gating)** — the accepted-side delta logic is a NO-TOUCH zone unless the change is specifically about it.
3. **Store confirmation:** storekeeper (Latha/Priyanka/Swapna's daily queue) confirms physical placement (`store_confirmed`, `store_confirmed_qty`, location/rack). **Superseded 2026-09-16:** every QC'd line, final or not, goes to `awaiting_store` and posts stock only at store confirmation (`rpc_store_confirm_plain_lines` → `rpc_credit_partial_stock`, store gate). A line that is not store-posted stays **GRN-held** — see §2 Stage B2.
4. Ledger effect when complete: `grn_receipt`, `incoming → free`, primary qty.
5. **Rejection legs are ledger-only.** `scrap` → `rejection_writeoff` to `scrapped`; `return_to_vendor` → vendor-return leg to `returned_to_vendor`; `rework` → no leg. Rejected units were never in a bucket, so these legs never touch `stock_free` or any bucket. Re-saves use reverse-then-repost for idempotency; `scrap_register` uses delete-then-insert keyed on the line id.
6. `rpc_record_grn` is the atomic save path. GRN edits after QC follow the edit-QC reopen gating; never bypass it.

### Stage B2 — GRN-held material (QC done, not posted to Store) — amended 2026-11-26

Material on a GRN line at `awaiting_store` that the store has not posted sits in **no stock bucket**; it exists only on the line. Available qty = `_grn_line_held_available(line)` = accepted − store-confirmed − damaged − every live draw (DC, RM conversion, work order, job card allocations). Lines linked to a job card never take part (they post through `rpc_confirm_grn_store`).

1. **Origin (Vasu, 2026-09-19):** raw material whose GRN QC leaves "Final GRN" unticked does not go into Store; the next document takes it off the GRN line. Built for DC issue (`dc_grn_allocations`), then RM Conversion (`rm_conversion_grn_allocations`), sub-assembly work orders (`awo_grn_allocations`, 2026-09-21) and job-card opening (`job_card_grn_allocations`, 2026-09-24).
2. **"Final GRN" is not a finished flag.** QC also uses it for "last delivery against the PO", and in practice the store posts many non-final lines to Store (209 DC-return + 278 PO lines, 19 Sep–25 Nov). Never infer "finished" from `is_final_grn`. (Since 2026-12-07 a *non*-Final tick plus an unfinished route keeps a store-confirmed line out of Store — both signals must say "not finished"; see Stage B3. A Final tick alone still posts to Store, as before.)
3. **Finished = route complete.** `_grn_line_route_position(line)` reads the item's `bom_processing_routes`: completed stage from the DC line's `stage_number` (else process-name match; a PO receipt = first stage); `finished` when no external stage remains; an item without a route is finished; a routed item whose stage cannot be told is **not** finished (fail safe).
4. **Who may take GRN-held material:**
   - DC issue, RM Conversion, job-card opening — yes, finished or not: they send it on to its next process.
   - Sub-assembly / FG work orders — **finished parts only** (`_awo_draw_grn_held` skips unfinished lines). Added 2026-11-26 after every WO draw to date took parts with processing left (230248 BR before silver plating, 230056 BR before tinny, 230092 W before welding).
   - A WO draws only `qty − max(Store, 0)`: a negative Store balance is never filled from a GRN (2026-11-25, GRN-3051/3052).
5. **Draw posting:** a draw of a DC-return line is `dc_return` `in_process → free` keyed `reference_type='grn_line'` (a `grn_receipt` `incoming → free` for a PO line), then the consuming document's normal posting. Draws must never post `from_state` NULL (fixed 2026-11-25 for WO and job-card draws).
6. **Settlement:** a line closes when store-posted + damaged + drawn covers it (`_grn_line_settle`, triggers on all four allocation tables; `settled_by_draw_at` marks it; the GRN header closes when no line is open; a reversed draw reopens line and header). Logged in `grn_settle_log`.
7. **What the store sees:** `v_grn_line_next_action.after_message` says what remains: "Not finished — still needs <process>. Send it on the next DC; not for assembly." for unfinished plain lines, or how much was already used and where. **Amended 2026-12-07:** the store may still confirm a mid-route line (it closes the GRN line), but a line on a GRN not marked Final whose route still has an outside step now posts to **Awaiting next process**, not Store (Stage B3).
8. **One read for every screen:** `v_item_grn_held` (per item: held, held from vendor, finished, not finished, next processes, GRNs). The Stock Register shows it as **On GRN** (with "not finished"), and **At Vendor = `stock_in_process` − DC returns already on a GRN**, so a lot is never shown in two places. Closing stock stays `stock_free` only; stock value includes On GRN. The work-order material issue screen shows finished GRN stock (used if Store is short) and not-finished GRN stock (never used) under Available, and its over-issue warning uses the same rule as the database.
9. **Correction applied 2026-11-26:** SA-WO-2627-669 (in progress) returned the 34 unfinished 230248 BR it had taken; the draws on GRN-3050/3051/3052 were released so the full lots go on to their next DC. SA-WO-2627-693/699/700 were complete, so Store for 230056 BR / 230092 W stays short by what they used — a physical question for the team, not a posting to invent.

### Stage B3 — Awaiting next process (added 2026-12-07)

**Why:** one item code covers a part at every stage of its route. Cut or part-processed parts (e.g. 230206 Fixed Contact straight after RM Conversion, before Milling/Folding/Drilling/Tinning) were landing in Store, sub-assembly took them as finished (over-issue is allowed), Store went negative and the DC for the next process was blocked. Decision (Vasu): Store holds finished parts only.

1. **Bucket:** `awaiting_process` on the ledger; `items.stock_awaiting_process` is ledger-owned (`trg_stock_ledger_sync_awaiting_process`; direct writes are coerced and logged by `trg_items_stock_awaiting_ledger_owned`, source `items_trigger_awaiting`). Not closing stock.
2. **In:** RM Conversion output when `_item_has_further_process(item)` (an active external route step after the first step) — `_rm_output_bucket`. Store confirm (`rpc_credit_partial_stock`, plain lines) when `_grn_line_store_bucket(line)` = not Final (line or header) **and** `_grn_line_route_position(line).finished` is false. Items with no route behave as before (Store). Transform / like-for-like receipts are unchanged (Store).
3. **Out:** `rpc_issue_dc_plain_lines` draws Awaiting first, then GRN-held lots, then Store (user-chosen GRN sources first, then Awaiting). A DC edit after issue (`_dc_sync_plain_item`) draws an increase from Awaiting first; a reduction, cancel (`rpc_cancel_dc_plain_lines`) or delete (`rpc_delete_delivery_challan`) returns to Awaiting what the DC drew from there (`_dc_awaiting_net`), the rest to Store. Notes: the free leg keeps `DC issued: X`; the awaiting leg is `DC X — drawn from Awaiting next process` (or `DC issued: X — from Awaiting next process` when it is the only leg) so `block_duplicate_dc_issue` still sees one "DC issued" row.
4. **Never:** sub-assembly / FG material issue, sales backflush and job-card opening read Store only; none of them touch Awaiting.
5. **Exception path:** `rpc_move_awaiting_process(item, qty, 'to_store' | 'to_awaiting', reason)` — stock approvers only (`is_stock_count_approver`), reason required, fails loud; Store cannot go below zero through it. UI: Stock Register item panel.
6. **GRN delete** (`softDeleteGRN`, return-to-vendor / duplicate) reverses each credit from the bucket it went into (`to_bucket`).
7. **Known gaps:** a mid-route GRN marked Final still posts to Store (14 lines, 1 Nov–7 Dec); a routed item whose route is wrong or missing steps is classified by its route as recorded; Physical Count asserts Store only (the worklist shows Awaiting beside System Free so it is left out of the count).
8. **Correction applied 2026-12-07:** 230206, the 5 Dec RM conversion output (400) moved Store → Awaiting (`reference_type='correction'`, ledger row `9d2abc25`) so DC-26-27/1468 (Milling) could issue. Store 230206 then −715 — a count of finished contacts is pending (see `supabase/migrations/LIVE_APPLIED_2026-12-07_awaiting_process.md`).

### Stage C — DC / Job Work (the out-and-back loop)

1. DC issued (`delivery_challans` + `dc_line_items`, `dc_type`: returnable / non-returnable / job work) → ledger `dc_issue`, `free → in_process`, one row per line, **atomic across all lines** (a failing line must never leave a DC issued-but-partially-relieved). `block_duplicate_dc_issue` (BEFORE INSERT trigger on `stock_ledger`) plus API/UI idempotency guards prevent double-posting — this exists because DCs /507, /570, /676 historically posted 2–3×.
2. A **Job Card** is raised from the DC for stage tracking (`job_cards` + `job_card_steps`, linked by DC id). Job cards follow the item's `bom_processing_routes` stages (unique on `(company_id, item_id, stage_number)`). Job cards are **tracking documents — no direct stock effect**; stock moves only via DC issue and DC-return GRN.
3. Multi-stage processing = a chain of DCs: return from stage 1 → new DC to stage 2 → etc. Stage suggestion keys off accepted return quantity and the route's `is_final_stage` flag — **not** `is_final_grn`; the two are orthogonal.
4. **DC-return GRN:** same Stage 1 → Stage 2 → store gates. **Superseded 2026-09-16: nothing credits at QC.** A line credits at store confirmation, or leaves the GRN line through a draw (§2 Stage B2) — each unit credits **exactly once** (`dc_return`, `in_process → free`). `trg_prevent_dc_over_receipt` is the ceiling and is inert on `is_final_grn`-only updates. PO-sync triggers hard-return on NULL `po_line_item_id` and are fully inert on DC lines.
5. Known open item: **multi-batch DC** (same item, same process, separate DC batches) is currently blocked by the cumulative tracking gap; do not "fix" it by weakening the duplicate-issue guard.

### Stage D — Assembly (sub-assembly and finished-good builds)

Both live in `assembly_work_orders`, discriminated by `awo_type`. The type decides the WIP bucket — this is why hardcoded buckets in return paths caused drift.

1. AWO raised via `rpc_create_awo` (atomic, advisory-lock dedup-guarded). No stock effect.
2. **Material issue** via MIR (`rpc_confirm_material_issue` / `rpc_confirm_mir`): `assembly_issue`, `free → subassembly_wip` (or `in_fg_wip` per `awo_type`), advisory-locked per item, ledger-first, idempotent under re-submit, **cumulative-target contract** (partial issues accrue toward BOM requirement; the storekeeper's "amount to issue now" field converts to a cumulative target internally). When Store is short, the shortfall (`qty − max(Store,0)`) may be drawn from **finished** GRN-held lines only (§2 Stage B2). A sub-assembly issue may still go negative (confirmed over-issue, Oct 2026); an FG issue may not.
3. BOM is the requirement source (`bom_lines`, fully populated quantities). **Open question, never verified: whether MIR snapshots the BOM at creation or reads it live** — treat any change touching this as requiring that discovery first.
4. **Return / scrap** via `rpc_return_or_scrap_wip` / `returnAssemblyComponents`: capped at `issued − returned − damage`, tracks `returned_qty`, posts `assembly_return` (WIP → free) or `scrap_write_off` (WIP → scrap), bucket chosen by `awo_type`, ledger-first, idempotent. **Known defect (verified live 2027-01-02):** `rpc_return_or_scrap_wip` does not look at `awo_type`. It always uses the sub-assembly bucket and clamps with `GREATEST(0, …)`, so a finished-good return lands in the wrong bucket. Needs its own signed-off fix.
5. **Acceptance** via `rpc_accept_awo_and_produce`: consumes components (`assembly_consumption`, WIP → `consumed`) and produces output (`assembly_output`, `null → free` for sub-assemblies, `null → in_fg_ready` for FGs). Verified live 2026-10-03: no silent clamping — it raises if the WIP bucket is short of the consumable quantity (WIP/ledger drift).
6. **Deletion** via `rpc_delete_awo`: state-machine-aware soft delete (`deleted_at`). Draft = simple delete; in-progress/awaiting-store = WIP return per disposition; **completed = component reversal via `assembly_return` with `consumed → free`** and output reversal. The delete dialog sends `reverseOutput=true` for completed WOs and offers a Keep/Return choice for the consumed components (default Keep = components stay consumed; Return posts `consumed → free`). All AWO list/stat queries must filter `deleted_at IS NULL`.

### Stage D2 — RM Conversion (raw material → one or more produced items)

Recorded **after the fact**: the shop converts physically, the office enters the actuals. No conversion factor and no output template — one purchase item (a tube, rod or sheet) may come out as one item or many, in any quantities.

1. One conversion = one atomic posting via `rpc_post_rm_conversion`: inputs out (`free → consumed`, from Store or drawn off a GRN-held line), every output line in — `null → awaiting_process` when the item's route still has an outside step (Stage B3), else `null → free`. Header in `rm_conversions`, inputs in `rm_conversion_inputs`, **every produced item in `rm_conversion_outputs`**. The header's `output_item_id` / `output_qty_base` mirror the *first* line only — never read them as the whole conversion.
2. Per output line the RPC requires a positive qty in the item's own base unit, and an item may appear on one line only. Raw-material value is shared across lines by quantity.
3. **Scrap/offcut is part of the quantity used**, not on top of it: the full draw leaves Store once and the scrap portion is a `consumed → scrap` label. There is no "return" quantity — the RPC rejects one; enter only what was actually used.
4. **Reversal** via `rpc_reverse_rm_conversion` is all-or-nothing: every output line comes back out of the bucket it went into (Store or Awaiting next process) and every input goes back. If any output item is short (already issued or used), nothing is reversed.
5. Both RPCs are ledger-only for `stock_free` (no direct `items` writes), take item locks in one fixed order, restrict a logged-in caller to their own company, and are not executable anonymously. `rm_conversion_outputs` is read-only to the app.

### Stage E — Finished Goods, Invoice, Dispatch (the least-built stage)

**Honesty marker: this stage is partially built and lightly exercised (one `invoice_dispatch` ledger row exists in production). Treat everything here as design-intent + confirmed decisions, not battle-tested behavior. Any work here starts with fresh discovery.**

Confirmed decisions:

1. Completed FGs sit in `in_fg_ready` on the floor (serialization, FAT certificates, Ready-to-Dispatch queue are tracking layers).
2. **The Dispatch Record confirmation is the consumption event** (amended 2026-10-03; previously the invoice). `invoice_dispatch`, `in_fg_ready → dispatched` (resale: `free → dispatched`). Backflush — the automatic downward consumption of the model's BOM — if built, triggers **on dispatch confirmation only**, never on DC-out, never on dispatch-record creation, never on invoice.
3. **Double-deduction landmine (resolved 2026-10-03):** the invoice path and `dispatch-api`'s `confirmDispatch` both deducted under `invoice_dispatch`. Decision (Vasu): the **Dispatch Record is the single "goods leave" event** for finished goods (`in_fg_ready → dispatched`) and resale items (`free → dispatched`, `items.is_resale`). `issueInvoice` no longer touches stock. Backflush design below is still open and must hang off the Dispatch Record, not the invoice.
4. **Build-to-stock vs assemble-to-order decides backflush depth.** If the model was built via an FG AWO, its sub-assemblies were already consumed at acceptance — backflushing them again at invoice is double consumption. The staged-movement model Vasu described (free → sub-WIP → sub-assembly → FG-WIP → FG-ready → dispatched) implies consumption happens at each build step, and the invoice moves only the finished model out. Backflush must **complement** that movement, never re-run it.
5. **Dispatch Record confirm / revert / delete are atomic DB functions (2026-10-13).** `rpc_confirm_dispatch_record` posts the `invoice_dispatch` rows, the `in_fg_ready` bucket, serials and the status flip in one transaction (refuses non-drafts, missing items, insufficient stock). `rpc_revert_dispatch_record` (→ draft) and `rpc_delete_dispatch_record` (soft delete, `deleted_at`) reverse via compensating `manual_adjustment` rows (`dispatched → in_fg_ready`, or `→ free` for resale), `reference_type='dispatch_record_reversal'`, **`reference_id` = the original ledger row id**, unique-indexed so each posting can be reversed exactly once and repeated confirm/revert cycles pair correctly. Posted records are frozen except vehicle/driver/contact/customer-PO-ref/notes (`rpc_update_dispatch_record`); anything else = revert → edit → re-confirm. Drift guard: `select * from v_dispatch_ledger_check` must always return zero rows.
6. **Finished-good identity is the serial number, one per unit (2026-10-26).** Each built unit is one `serial_numbers` row linked to its work order (`serial_numbers.awo_id`). Unique per company on `upper(btrim(serial_number))` among non-cancelled rows (`uq_serial_numbers_company_serial`); a cancelled or deleted work order releases its serials (`status='cancelled'`) so the number can be reused. Lifecycle: `in_production` (entered on the work order via `rpc_set_awo_serials`, count ≤ `quantity_to_build`) → `in_stock` (moved by `rpc_accept_awo_and_produce` in the same transaction as the `assembly_output` row; the serial count must equal the quantity accepted) → `dispatched` (by `rpc_confirm_dispatch_record`; one serial per FG unit, resale items exempt) → back to `in_stock` on dispatch revert/delete. Serials are a tracking layer: they never post stock, and `in_fg_ready` stays ledger-owned. Serials backfilled on 2026-10-26 from the old free-text field carry `needs_verification=true` until the team confirms each with `rpc_verify_serial` (still in factory → `in_stock`; already gone → `dispatched`, status only). `assembly_work_orders.serial_number` is kept as a display copy (comma-joined) written by `rpc_set_awo_serials` — never read it as the unit list.

---

## 3. Reverse Engineering: Edits, Deletes, Cancels, Reversals

This is where the pipes entangle. For every stage, the reverse paths and their known landmines:

### 3.1 The destructive-edit pattern (systemic, two confirmed instances)

**PO edit** (`replace_po_line_items`) and **DC edit** both used DELETE + re-INSERT of line items. **Since then:** the PO function updates lines in place by serial number and deletes only removed lines (verified live 2027-01-02), and GRN-referenced DC lines are updated in place (§3.8). The function saves **only the columns it lists**, so a new PO line field must be added there as well as in the create payload. Consequences of the old pattern, confirmed in production:

- FK links from existing GRN lines are severed (`ON DELETE SET NULL`) → broken received-quantity rollups (PO-26-27/354, /350, /235 incidents).
- Column defaults reset on re-insert (e.g. `rate_basis`), so every persistent value must be threaded through **both** create and update payloads.
- Recomputation of `pending_quantity` doesn't fire automatically for orphaned links.

**Rules:** never introduce this pattern in new code — edits should update in place, preserve FKs, and recompute. When touching an existing destructive-edit flow, the checklist is: what FKs point at these rows, what defaults reset, what computed columns need recompute, what downstream documents (GRNs, job cards) reference the old ids. A PO with receipts must additionally preserve approval/receiving provenance on edit (never reset to `pending_approval`).

### 3.2 Ordered-quantity snapshots

GRN `ordered_qty` is snapshotted at GRN creation, never re-read. Editing a PO line quantity after a GRN exists therefore does not propagate; the unblock is a new GRN reading live quantities. This stored-vs-derived divergence is a recurring root-cause class — before storing any derived value, justify why it can't be computed live, and if stored, name its single owner.

### 3.3 Opening-stock edit bug (closed 2026-09-18; history remains)

**Closed:** `opening_stock` rows are "stock is now X" anchors that `rpc_stock_position_as_of` reads as the base, and the database refuses a second manual opening-stock entry on an item with history (verified live 2027-01-02). Corrections go through Physical Count. For old rows, a plain ledger SUM is still misleading: use `rpc_stock_position_as_of`.

Before the fix, the opening-stock edit flow **appended a full new ledger row on every correction instead of posting a delta.** Consequence: ledger SUM is inflated/noisy across hundreds of items while `items.stock_free` is usually correct. **For opening-stock-affected items the ledger SUM is not evidence of drift by itself.** Never "reconcile" such an item by trusting the SUM.

### 3.4 DC deletion / cancellation

- Hard-delete of a DC mid-flow is the go-live blocker: whether a raised Job Card cascades, orphans, or survives is **unverified**. The agreed direction is **Cancel (soft), not delete** — a `cancelled` status with explicit reversal of the `dc_issue` ledger rows (`in_process → free` compensating entries) and explicit Job Card handling.
- Any DC reversal must respect the credit-exactly-once property of returns already received: cancel of a partially-returned DC reverses only the un-returned balance.

### 3.5 AWO deletion — the +4 lesson

SA-WO-2627-179–182 (phantom WOs): a prior **manual opening-stock "+4" correction may have already corrected `stock_free`**, so a standard output reversal would drive the count to 0 incorrectly. Generalized rule: **before reversing any document, check whether a manual adjustment already compensated for it.** Reversal math is `document effect − manual compensations already applied`, verified against physical count where stakes are high.

### 3.6 QC edits and dispositions

Reopening closed QC follows reverse-then-repost: reverse the prior rejection leg using snapshotted old disposition/qty, post the new leg. Accept↔reject flips are two independent passes (accepted-delta pulls units from FREE; rejection leg is ledger-only). Never collapse them into one "smart" update.

### 3.7 Item merges and duplicates

Merge pattern: repoint order/transaction tables to the keeper; **never repoint `stock_ledger`** (each item's balance chain is internally consistent); fold stranded stock via `manual_adjustment` with `item_merge` reference. `~MERGED` / `~DUPLICATE-IMPORT` suffixes mark retired records. Watch `bom_processing_routes` unique constraint on repoints. Duplicate items are the root cause of phantom-shortage bugs (BOM lines pointing at inactive duplicates create ghost MIR lines) — the structural fix (unique functional index on normalized `item_code`) is designed but not yet applied.

### 3.8 DC edit after issue — the database owns the stock (2026-11-19)

Editing is an integral part of issuing a DC: the team edits issued DCs as normal work and an edit must never affect stock adversely. The model:

- An edit always re-saves the DC as `pending_approval` with `issued_at` NULL. `trg_dc_line_stock_sync` is inert in that state; **stock does not move at edit time**.
- Stock follows the document when it is re-approved: `rpc_issue_dc_plain_lines` nets every item the DC has posted (`dc_issue`/`dc_return` keyed `reference_type='delivery_challan'`) to the current plain lines — changed qty, added item, **and items no longer on the DC** (item swapped out, line removed). The last case was added 2026-11-19; before that a swapped-out item stayed At Vendor.
- **The frontend must never post stock for a DC edit.** The client-side `manual_adjustment` "DC quantity edited after issuance — net delta applied" (in `updateDeliveryChallan`) was removed 2026-11-19: the DB reconciliation ignores `manual_adjustment` rows, so every such row was a second movement on top of the DB's own. This path caused the Jul-2026 and Oct-2026 double-posting incidents as well. Do not reintroduce it.
- GRN-referenced DC lines are updated in place (FK is `ON DELETE RESTRICT`; deleted GRNs still hold it). An item change on such a line is saved (`item_id` written) when only deleted/cancelled GRNs reference it, and refused before any write when a live GRN does. Never save `item_code`/`description` without `item_id` — that is the silent text-vs-link split behind DC-26-27/1349.

---

## 4. Ownership Map: Who Writes What

Single-writer discipline is non-negotiable. Verified live:

| Value | Sole owner | Everyone else |
|---|---|---|
| `po_line_items.received_quantity`, `pending_quantity` | Trigger stack (`grn_line_items_sync_po_received`, `trg_po_line_items_sync_pending_quantity`, `recompute_po_line_received_quantity`) | Read-only |
| PO over-receipt ceiling | `trg_prevent_po_over_receipt` | No duplicate guards in RPCs |
| DC over-receipt ceiling | `trg_prevent_dc_over_receipt` | Same |
| DC duplicate issue | `block_duplicate_dc_issue` trigger + API idempotency | Never weaken for feature work |
| Bucket columns on `items` | Ledger RPC stack | No direct writes |
| GRN reject handling | `saveQualityStage` (single writer; the dormant duplicate was removed) | Do not reintroduce parallel writers |
| Document numbers | `*_assign_number` BEFORE INSERT triggers | Never client-generated |
| Stock movement RPCs | `rpc_confirm_material_issue`, `rpc_confirm_mir`, `rpc_return_or_scrap_wip`, `rpc_accept_awo_and_produce`, `rpc_record_grn`, `rpc_delete_awo`, `rpc_create_awo`, `rpc_post_rm_conversion`, `rpc_reverse_rm_conversion`, `rpc_move_awaiting_process` | Client code orchestrates, never re-implements |
| `items.stock_awaiting_process` | Ledger triggers (`trg_stock_ledger_sync_awaiting_process`; writes coerced by `trg_items_stock_awaiting_ledger_owned`) | Read-only; never in closing stock |

**Before touching any trigger-owned or single-writer value:** search every other function that writes it (`pg_get_functiondef(p.oid)` over `pg_proc`), then dry-run the most common end-to-end workflow — not just the reported case. This rule exists because RPC-vs-trigger double-writes have caused real race conditions here.

Concurrency: item-level advisory locks via `pg_advisory_xact_lock(hashtextended(item_id::text, 0))` are the established pattern for any multi-step stock movement. `SECURITY DEFINER` functions must set `SET search_path = public`.

---

## 5. Decision Rules for Any Agent (Claude Code or SQL)

Run through these before proposing or making any change in the flow:

1. **Locate the change on the map.** Which stage (§2), which reverse path (§3), which owner (§4)? If it doesn't fit the map, the map is incomplete — stop and flag, don't improvise.
2. **Discovery before assumption.** Live DB over migration files over memory. `information_schema` for schema; `pg_get_functiondef` for function bodies; live ledger data for actual state labels. Both standard and sub-assembly WOs live in `assembly_work_orders` (`awo_type`); UUID literals need `::uuid`.
3. **Verify the bug before fixing it.** Reproduce or evidence it in data. A screenshot from the shop floor describes a symptom, not a cause (the alt-GRN incident: symptom "wrong measure," actual cause `is_final_grn` gating).
4. **Trace both directions.** For any stage touched, enumerate its reverse paths (edit/delete/cancel/reversal) and confirm the change survives each. A fix that only works forward is half a fix.
5. **Credit exactly once.** Any path that credits stock must be idempotent under re-submit, re-save, and edit. Reverse-then-repost for edits; delete-then-insert keyed on a deterministic id for derived registers; idempotency guards on issue paths.
6. **Fail loudly.** No silent clamps, no `.maybeSingle()` swallowing ambiguous matches, no empty-BOM-explosion proceeding as "nothing to consume." Loud failure at the shop floor beats silent drift discovered months later.
7. **Primary qty for stock, always.** Any change routing stock math through `_2` columns is wrong by definition.
8. **Don't fix what's parked.** §7 lists known anomalies deliberately left alone (stranded stock, ledger drift, dedup clusters). An agent encountering these must not "helpfully" reconcile them — each needs its own signed-off session with physical-count context.
9. **Destructive actions need explicit authorization.** Deletes and data mutations: show, wait, then act. DDL may proceed once logic is shown. Dry-run pattern: `BEGIN; [op]; [verify]; ROLLBACK;` → confirm → re-run with `COMMIT` (in one submission — the SQL editor rolls back across submissions).
10. **Repo and live DB stay in sync.** Live changes first, migration file recorded after as documentation. Single-concern commits, heredoc messages, package files excluded, no push without sign-off.

---

## 6. Environment Gotchas (repeated incident causes)

- PostgREST truncates unscoped fetches at **1,000 rows silently**. All list queries need `.range()` pagination or batched scoped fetches (`fetchAllCompanyItems` pattern with loud abort guard). Confirmed victims: store receipt queue, stock alerts fallback path (still open at 732/1,000).
- `execute_sql` returns only the **final statement's** result of a multi-statement submission — run verification SELECTs separately. `execute_sql` over `apply_migration` for DDL in live sessions.
- Auth lookups: use the session-cached `auth-helpers.getCompanyId` resolver, not repeated `getUser()` + `profiles` round trips.
- File transfer between Claude Code and chat: agent's `Write` tool + integrity check (`sha256sum`, `wc -l`), never copy-paste relay.

---

## 7. Known Open Anomalies (do not "fix" in passing)

Each of these is known, parked, and awaiting its own dedicated session. Encountering them is expected; acting on them unilaterally is prohibited.

- **DC-delete → Job Card cascade**: unverified; go-live gate. Direction: Cancel-not-delete.
- **Item `f2df02c0` (230331 U V2)**: ledger drift from historical DC double-posting; needs physical-count reconciliation.
- **Item `230237`**: 881 stranded units on an inactive record.
- **SA-WO-2627-179–182**: four phantom WOs; reversal blocked on physical gear-box count (+4 compensation ambiguity, §3.5); frontend disposition-radio gap.
- **GRN-1 / GRN-245 (MS Bright Bar, 54 KGS)**: store-confirmed but never posted; backfill teed up, not executed.
- **V-item family** (V869, V876, V904, V907 A, V923 A) and parked dedup clusters (E98, E277, E106, E119, E309, E310, ~23 others): duplicate rows with conflicting stock.
- **INS-3 sheet**: 71 items absent from items master.
- **RM Conversion, pre-allocated GRN-direct branch**: `rpc_post_rm_conversion` still has a path for an input that carries an `allocation_id` (material parked in `subassembly_wip` by a separate allocate call). It writes `stock_in_subassembly_wip` directly with a `GREATEST(0, …)` clamp. The screen never uses it (it always self-allocates), so it was left untouched on 2026-11-19 — do not start using it without fixing the clamp first.
- **Tank-frame tube parts with duplicate active codes**: `230370 DB R1` (4 active items, two different lengths) and `230381 DB R1` (2 active). The RM Conversion output picker shows drawing no. and description together, but these need a dedup pass before the cutting list is loaded as suggestions.
- **`updateStockBucket` → `rpc_increment_stock_bucket`** uncommitted; **unique `item_code` index** unapplied; **stock-alerts pagination** unpatched; **`min_stock` vs `min_stock_override`** mapping; **multi-batch DC**; **weldment pool** (designed in `SUBSTORE_ARCHITECTURE.md`, blocked on client mapping sheet).

---

## 8. Amendment Rule

This document is authoritative but not frozen. When reality and this document disagree: verify against the live DB, and if the document is wrong, amend it in the same session as the change — the document, CLAUDE.md, the migration files, and the live DB move together. A change that is correct but undocumented here is unfinished work.
