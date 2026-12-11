-- ============================================================================
-- 11 Dec 2026 — Reorder Alerts streamlined (stock_alerts view)
-- Run in the Supabase SQL Editor. View only: no table, no stock, no data change.
--
-- What changes (existing columns keep their names and types; 6 appended):
--  * on order: a PO in draft / pending approval now counts (po_awaiting_approval_qty)
--  * at_vendor_qty: qty still out on open DCs (issued / partially returned)
--  * open_job_cards (live, non-legacy), open_work_orders (not complete/cancelled)
--  * open_po_numbers: PO numbers linked to the item (no description matching)
--  * action_status: po_raised | in_production | needs_action
--  * suggested_reorder_qty: up to aimed qty (min when aimed is 0), net of
--    on order, awaiting approval and at vendor
--  * which items alert is unchanged: free < min_stock
-- The app works before and after this runs (PR falls back when the columns are absent).
-- ============================================================================

-- BLOCK 1 — apply
create or replace view public.stock_alerts with (security_invoker = true) as
 SELECT i.id, i.company_id, i.item_code, i.description, i.item_type, i.unit, i.hsn_sac_code, i.drawing_number,
    i.min_stock, i.aimed_stock, i.stock_free, i.stock_in_process, i.stock_in_subassembly_wip, i.stock_in_fg_wip, i.stock_in_fg_ready,
    COALESCE(i.stock_free, 0::numeric) AS effective_stock,
    i.min_stock - COALESCE(i.stock_free, 0::numeric) AS shortage,
    CASE WHEN COALESCE(i.stock_free, 0::numeric) = 0::numeric THEN 'zero'::text ELSE 'low'::text END AS alert_type,
    COALESCE(po.on_order_qty, 0::numeric) AS on_order_qty,
    i.min_stock - COALESCE(i.stock_free, 0::numeric) - COALESCE(po.on_order_qty, 0::numeric)
      - COALESCE(po.awaiting_approval_qty, 0::numeric) - COALESCE(dc.at_vendor_qty, 0::numeric) AS net_shortage,
    CASE
      WHEN COALESCE(i.stock_free, 0::numeric) < 0::numeric THEN 'negative'::text
      WHEN COALESCE(i.stock_free, 0::numeric) = 0::numeric THEN 'zero'::text
      WHEN (COALESCE(i.stock_free, 0::numeric) + COALESCE(po.on_order_qty, 0::numeric) + COALESCE(po.awaiting_approval_qty, 0::numeric)) >= i.min_stock THEN 'covered_by_po'::text
      ELSE 'low'::text
    END AS severity,
    GREATEST(0::numeric, COALESCE(NULLIF(i.aimed_stock, 0::numeric), i.min_stock) - COALESCE(i.stock_free, 0::numeric)
      - COALESCE(po.on_order_qty, 0::numeric) - COALESCE(po.awaiting_approval_qty, 0::numeric) - COALESCE(dc.at_vendor_qty, 0::numeric)) AS suggested_reorder_qty,
    i.procurement_category,
    COALESCE(po.awaiting_approval_qty, 0::numeric) AS po_awaiting_approval_qty,
    COALESCE(dc.at_vendor_qty, 0::numeric) AS at_vendor_qty,
    COALESCE(jc.open_job_cards, 0) AS open_job_cards,
    COALESCE(wo.open_work_orders, 0) AS open_work_orders,
    po.open_po_numbers,
    CASE
      WHEN po.open_po_numbers IS NOT NULL THEN 'po_raised'::text
      WHEN COALESCE(jc.open_job_cards, 0) > 0 OR COALESCE(wo.open_work_orders, 0) > 0 OR COALESCE(dc.at_vendor_qty, 0::numeric) > 0 THEN 'in_production'::text
      ELSE 'needs_action'::text
    END AS action_status
   FROM items i
     LEFT JOIN LATERAL (
       SELECT sum(pl.pending_quantity) FILTER (WHERE p.status::text = ANY (ARRAY['approved','issued','partially_received','received_pending_store'])) AS on_order_qty,
              sum(pl.pending_quantity) FILTER (WHERE p.status::text = ANY (ARRAY['draft','pending_approval'])) AS awaiting_approval_qty,
              string_agg(DISTINCT p.po_number::text, ', ') AS open_po_numbers
         FROM po_line_items pl JOIN purchase_orders p ON p.id = pl.po_id
        WHERE pl.item_id = i.id AND p.company_id = i.company_id
          AND p.status::text = ANY (ARRAY['draft','pending_approval','approved','issued','partially_received','received_pending_store'])
          AND COALESCE(pl.pending_quantity, 0::numeric) > 0::numeric) po ON true
     LEFT JOIN LATERAL (
       SELECT sum(r.pending_qty) AS at_vendor_qty
         FROM v_dc_line_return_position r JOIN delivery_challans d ON d.id = r.dc_id
        WHERE r.item_id = i.id AND d.company_id = i.company_id
          AND d.status::text = ANY (ARRAY['issued','partially_returned'])
          AND r.pending_qty > 0::numeric) dc ON true
     LEFT JOIN LATERAL (
       SELECT count(*)::integer AS open_job_cards FROM job_cards j
        WHERE j.item_id = i.id AND j.company_id = i.company_id AND j.status::text = 'in_progress' AND NOT COALESCE(j.legacy, false)) jc ON true
     LEFT JOIN LATERAL (
       SELECT count(*)::integer AS open_work_orders FROM assembly_work_orders w
        WHERE w.item_id = i.id AND w.company_id = i.company_id AND w.status::text <> ALL (ARRAY['complete','cancelled','deleted'])) wo ON true
  WHERE i.min_stock > 0::numeric AND i.item_type::text <> 'service'::text AND i.status::text = 'active'::text
    AND COALESCE(i.stock_free, 0::numeric) < i.min_stock
;
comment on view public.stock_alerts is 'Reorder alerts: free < min_stock. action_status: po_raised (open PO incl. draft/pending approval) | in_production (live job card, open work order, or qty pending on an open DC) | needs_action. suggested_reorder_qty nets on-order, awaiting-approval and at-vendor qty.';

-- BLOCK 2 — verify (expect 276-ish alerts; split ≈ 59 po_raised / 52 in_production / 165 needs_action on 11 Dec)
select action_status, count(*), sum(suggested_reorder_qty) suggested
from stock_alerts where company_id = '45c14753-4e54-4327-bf77-dd9fb72899dc'
group by rollup(action_status) order by 1;

-- BLOCK 3 — inverse (only if needed). Postgres cannot drop view columns with
-- CREATE OR REPLACE, so drop and re-create the 11 Dec morning version.
-- begin;
-- drop view public.stock_alerts;
-- create view public.stock_alerts with (security_invoker = true) as
--  SELECT i.id, i.company_id, i.item_code, i.description, i.item_type, i.unit, i.hsn_sac_code, i.drawing_number,
--     i.min_stock, i.aimed_stock, i.stock_free, i.stock_in_process, i.stock_in_subassembly_wip, i.stock_in_fg_wip, i.stock_in_fg_ready,
--     COALESCE(i.stock_free, 0::numeric) AS effective_stock,
--     i.min_stock - COALESCE(i.stock_free, 0::numeric) AS shortage,
--     CASE WHEN COALESCE(i.stock_free, 0::numeric) = 0::numeric THEN 'zero'::text ELSE 'low'::text END AS alert_type,
--     COALESCE(oo.on_order_qty, 0::numeric) AS on_order_qty,
--     i.min_stock - COALESCE(i.stock_free, 0::numeric) - COALESCE(oo.on_order_qty, 0::numeric) AS net_shortage,
--     CASE WHEN COALESCE(i.stock_free, 0::numeric) < 0::numeric THEN 'negative'::text
--          WHEN COALESCE(i.stock_free, 0::numeric) = 0::numeric THEN 'zero'::text
--          WHEN (COALESCE(i.stock_free, 0::numeric) + COALESCE(oo.on_order_qty, 0::numeric)) >= i.min_stock THEN 'covered_by_po'::text
--          ELSE 'low'::text END AS severity,
--     GREATEST(0::numeric, COALESCE(i.aimed_stock, i.min_stock) - COALESCE(i.stock_free, 0::numeric) - COALESCE(oo.on_order_qty, 0::numeric)) AS suggested_reorder_qty,
--     i.procurement_category
--    FROM items i
--      LEFT JOIN LATERAL ( SELECT sum(pl.pending_quantity) AS on_order_qty
--            FROM po_line_items pl JOIN purchase_orders po ON po.id = pl.po_id
--           WHERE pl.item_id = i.id
--             AND po.status::text = ANY (ARRAY['approved','issued','partially_received','received_pending_store'])
--             AND COALESCE(pl.pending_quantity, 0::numeric) > 0::numeric) oo ON true
--   WHERE i.min_stock > 0::numeric AND i.item_type::text <> 'service'::text AND i.status::text = 'active'::text
--     AND COALESCE(i.stock_free, 0::numeric) < i.min_stock;
-- grant select on public.stock_alerts to anon, authenticated, powerbi_reader;
-- grant all on public.stock_alerts to service_role;
-- commit;
