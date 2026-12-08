// Canonical stock states for stock_ledger from_state / to_state.
//
// Each non-terminal state maps 1:1 to an items.* bucket column. Source/terminal
// states (INCOMING, CONSUMED, SCRAPPED, DISPATCHED) have no bucket — stock
// either enters from outside (INCOMING) or leaves the on-hand model entirely.
//
// These are the ONLY values that should appear in from_state/to_state on new
// postings, so a per-state ledger balance (free vs in_process vs wip …) is
// computable. Values are chosen to match the existing live data where it was
// already correct (free, in_process, incoming, consumed, scrapped, dispatched,
// in_fg_wip, in_fg_ready) so no historical backfill is needed. Sub-assembly WIP
// standardizes on 'subassembly_wip' (the value the live RPC writes); the older
// 'in_subassembly_wip' / 'wip' spellings are retired but remain in history.
export const STOCK_STATE = {
  INCOMING: 'incoming',                 // pre-acceptance — no bucket
  FREE: 'free',                         // -> stock_free (issuable)
  IN_PROCESS: 'in_process',             // -> stock_in_process (at vendor / job-work)
  AWAITING_PROCESS: 'awaiting_process', // -> stock_awaiting_process (made, still needs an outside process; not Store)
  SUBASSEMBLY_WIP: 'subassembly_wip',   // -> stock_in_subassembly_wip
  FG_WIP: 'in_fg_wip',                  // -> stock_in_fg_wip
  FG_READY: 'in_fg_ready',              // -> stock_in_fg_ready
  CONSUMED: 'consumed',                 // terminal — no bucket
  SCRAPPED: 'scrap',                    // terminal — no bucket. Must be 'scrap': stock_ledger's bucket CHECK rejects 'scrapped'
  DISPATCHED: 'dispatched',             // terminal — no bucket
  RETURNED_TO_VENDOR: 'returned_to_vendor', // terminal — no bucket (QC return-to-vendor)
} as const;

export type StockState = typeof STOCK_STATE[keyof typeof STOCK_STATE];

// Canonical state -> items bucket column (null = source/terminal, no bucket).
export const STATE_BUCKET: Record<StockState, string | null> = {
  incoming: null,
  free: 'stock_free',
  in_process: 'stock_in_process',
  awaiting_process: 'stock_awaiting_process',
  subassembly_wip: 'stock_in_subassembly_wip',
  in_fg_wip: 'stock_in_fg_wip',
  in_fg_ready: 'stock_in_fg_ready',
  consumed: null,
  scrap: null,
  dispatched: null,
  returned_to_vendor: null,
};
