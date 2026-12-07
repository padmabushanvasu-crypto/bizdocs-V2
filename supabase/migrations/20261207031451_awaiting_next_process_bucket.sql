-- Migration: awaiting_next_process_bucket (7 Dec 2026)
-- Store (free) holds finished parts only. Parts that are made but still have an outside process to come
-- sit in a new ledger bucket 'awaiting_process' (items.stock_awaiting_process, ledger-owned).
--   * RM Conversion output -> awaiting_process when the item's route still has an outside process.
--   * Store confirm of a line on a GRN not marked Final -> awaiting_process when the route is not finished.
--   * DC issue draws: Awaiting next process -> GRN-held -> Store.
--   * DC edit / cancel / delete returns what the DC drew from awaiting_process back there.
--   * Sub-assembly issue reads Store only, so it can never take unfinished parts.

-- 0. patch helpers (session only) -------------------------------------------------------------------
CREATE OR REPLACE FUNCTION pg_temp._swap(d text, o text, n text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE c int;
BEGIN
  c := (length(d) - length(replace(d, o, ''))) / length(o);
  IF c <> 1 THEN RAISE EXCEPTION 'swap anchor found % times: %', c, left(o, 100); END IF;
  RETURN replace(d, o, n);
END $f$;

CREATE OR REPLACE FUNCTION pg_temp._rx(d text, pat text, rep text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE c int;
BEGIN
  SELECT count(*) INTO c FROM regexp_matches(d, pat, 'g');
  IF c <> 1 THEN RAISE EXCEPTION 'regex anchor found % times: %', c, left(pat, 100); END IF;
  RETURN regexp_replace(d, pat, rep);
END $f$;

CREATE OR REPLACE FUNCTION pg_temp._splice(d text, s text, e text, n text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE ps int; pe int;
BEGIN
  IF (length(d) - length(replace(d, s, ''))) / length(s) <> 1 THEN RAISE EXCEPTION 'splice start not unique: %', left(s, 100); END IF;
  IF (length(d) - length(replace(d, e, ''))) / length(e) <> 1 THEN RAISE EXCEPTION 'splice end not unique: %', left(e, 100); END IF;
  ps := strpos(d, s); pe := strpos(d, e) + length(e);
  IF pe <= ps THEN RAISE EXCEPTION 'splice end before start: %', left(s, 60); END IF;
  RETURN substr(d, 1, ps - 1) || n || substr(d, pe);
END $f$;

-- 1. bucket, column, ledger ownership ---------------------------------------------------------------
ALTER TABLE public.stock_ledger DROP CONSTRAINT chk_stock_ledger_from_bucket;
ALTER TABLE public.stock_ledger ADD CONSTRAINT chk_stock_ledger_from_bucket CHECK (from_bucket IS NULL OR from_bucket = ANY (ARRAY[
  'free','incoming','in_process','subassembly_wip','fg_wip','fg_ready','substore','consumed','scrap','dispatched','damaged','rejected_hold','awaiting_process']));
ALTER TABLE public.stock_ledger DROP CONSTRAINT chk_stock_ledger_to_bucket;
ALTER TABLE public.stock_ledger ADD CONSTRAINT chk_stock_ledger_to_bucket CHECK (to_bucket IS NULL OR to_bucket = ANY (ARRAY[
  'free','incoming','in_process','subassembly_wip','fg_wip','fg_ready','substore','consumed','scrap','dispatched','damaged','rejected_hold','awaiting_process']));

ALTER TABLE public.items ADD COLUMN IF NOT EXISTS stock_awaiting_process numeric NOT NULL DEFAULT 0;
COMMENT ON COLUMN public.items.stock_awaiting_process IS
  'Made but not finished: parts waiting for their next outside process. Not Store stock; sub-assembly cannot draw it. Ledger-owned (bucket awaiting_process).';

CREATE OR REPLACE FUNCTION public.trg_stock_ledger_sync_awaiting_process()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
declare v_ledger numeric;
begin
  if new.from_bucket is distinct from 'awaiting_process' and new.to_bucket is distinct from 'awaiting_process' then return new; end if;
  v_ledger := rpc_stock_position_as_of(new.item_id, 'awaiting_process', now());
  perform set_config('bizdocs.stock_awaiting_sync', 'on', true);
  update items set stock_awaiting_process = v_ledger, last_stock_check = now() where id = new.item_id;
  perform set_config('bizdocs.stock_awaiting_sync', 'off', true);
  return new;
end $f$;

CREATE TRIGGER trg_stock_ledger_sync_awaiting_process AFTER INSERT ON public.stock_ledger
  FOR EACH ROW EXECUTE FUNCTION public.trg_stock_ledger_sync_awaiting_process();

CREATE OR REPLACE FUNCTION public.trg_items_stock_awaiting_ledger_owned()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
declare v_ledger numeric;
begin
  if current_setting('bizdocs.stock_awaiting_sync', true) = 'on' then return new; end if;
  if new.stock_awaiting_process is not distinct from old.stock_awaiting_process then return new; end if;
  v_ledger := rpc_stock_position_as_of(new.id, 'awaiting_process', now());
  if abs(coalesce(new.stock_awaiting_process,0) - v_ledger) > 0.001 then
    insert into stock_bucket_sync_log(item_id, item_code, requested_delta, stored_before, ledger_position, caller_intended, created_by, source)
    values (new.id, new.item_code, coalesce(new.stock_awaiting_process,0) - coalesce(old.stock_awaiting_process,0), old.stock_awaiting_process,
            v_ledger, new.stock_awaiting_process, auth.uid(), 'items_trigger_awaiting');
  end if;
  new.stock_awaiting_process := v_ledger;
  return new;
end $f$;

CREATE TRIGGER trg_items_stock_awaiting_ledger_owned BEFORE UPDATE OF stock_awaiting_process ON public.items
  FOR EACH ROW EXECUTE FUNCTION public.trg_items_stock_awaiting_ledger_owned();

-- 2. rules ------------------------------------------------------------------------------------------
-- An item still needs an outside process if its route has an outside step after the first (purchase) step.
CREATE OR REPLACE FUNCTION public._item_has_further_process(p_item_id uuid)
 RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'public'
AS $f$
  SELECT EXISTS (
    SELECT 1 FROM bom_processing_routes r
    WHERE r.item_id = p_item_id AND r.is_active AND r.stage_type = 'external'
      AND r.stage_number > (SELECT min(r2.stage_number) FROM bom_processing_routes r2 WHERE r2.item_id = p_item_id AND r2.is_active));
$f$;

CREATE OR REPLACE FUNCTION public._rm_output_bucket(p_item_id uuid)
 RETURNS text LANGUAGE sql STABLE SET search_path TO 'public'
AS $f$
  SELECT CASE WHEN public._item_has_further_process(p_item_id) THEN 'awaiting_process' ELSE 'free' END;
$f$;

-- Store confirm destination for a GRN line: Final GRN -> Store. Otherwise Store only if the route says
-- no outside process is left (or the item has no route); else Awaiting next process.
CREATE OR REPLACE FUNCTION public._grn_line_store_bucket(p_line_id uuid)
 RETURNS text LANGUAGE plpgsql STABLE SET search_path TO 'public'
AS $f$
DECLARE v_final boolean; v_finished boolean;
BEGIN
  SELECT COALESCE(gl.is_final_grn, false) OR COALESCE(g.is_final_grn, false) INTO v_final
  FROM grn_line_items gl JOIN grns g ON g.id = gl.grn_id WHERE gl.id = p_line_id;
  IF COALESCE(v_final, true) THEN RETURN 'free'; END IF;
  SELECT rp.finished INTO v_finished FROM public._grn_line_route_position(p_line_id) rp;
  RETURN CASE WHEN COALESCE(v_finished, true) THEN 'free' ELSE 'awaiting_process' END;
END $f$;

-- Net quantity a DC has taken out of Awaiting next process for an item (ledger rows keyed to the DC).
CREATE OR REPLACE FUNCTION public._dc_awaiting_net(p_dc_id uuid, p_item_id uuid)
 RETURNS numeric LANGUAGE sql STABLE SET search_path TO 'public'
AS $f$
  SELECT COALESCE(SUM(CASE WHEN from_bucket = 'awaiting_process' THEN qty ELSE 0 END), 0)
       - COALESCE(SUM(CASE WHEN to_bucket = 'awaiting_process' THEN qty ELSE 0 END), 0)
  FROM stock_ledger
  WHERE reference_type = 'delivery_challan' AND reference_id = p_dc_id AND item_id = p_item_id;
$f$;

-- Exception path: move between Awaiting next process and Store (missed Final tick, last step done in-house, corrections).
CREATE OR REPLACE FUNCTION public.rpc_move_awaiting_process(p_item_id uuid, p_qty numeric, p_direction text, p_reason text)
 RETURNS TABLE(out_stock_free numeric, out_stock_awaiting_process numeric)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
DECLARE v_item record; v_pos numeric;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_stock_count_approver() THEN
    RAISE EXCEPTION 'Not allowed: only stock approvers can move stock between Awaiting next process and Store' USING ERRCODE = '42501';
  END IF;
  IF p_direction IS NULL OR p_direction NOT IN ('to_store','to_awaiting') THEN
    RAISE EXCEPTION 'Direction must be to_store or to_awaiting';
  END IF;
  IF p_qty IS NULL OR p_qty <= 0 THEN RAISE EXCEPTION 'Quantity must be more than zero'; END IF;
  IF p_reason IS NULL OR trim(p_reason) = '' THEN RAISE EXCEPTION 'A reason is required'; END IF;
  SELECT * INTO v_item FROM items WHERE id = p_item_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item % not found', p_item_id; END IF;
  IF auth.uid() IS NOT NULL AND v_item.company_id IS DISTINCT FROM public.get_company_id() THEN
    RAISE EXCEPTION 'Not allowed: this login does not belong to the item''s company' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_item_id::text, 0));
  IF p_direction = 'to_store' THEN
    v_pos := rpc_stock_position_as_of(p_item_id, 'awaiting_process', now());
    IF v_pos < p_qty - 0.0005 THEN
      RAISE EXCEPTION 'Item % has only % awaiting next process, % requested', v_item.item_code, v_pos, p_qty USING ERRCODE = 'check_violation';
    END IF;
    PERFORM rpc_post_stock_ledger_row(p_item_id, v_item.item_code, v_item.description, CURRENT_DATE, 'manual_adjustment', p_qty, 0, 0, 0,
      'awaiting_process_move', NULL, NULL, 'Moved to Store, processing complete: ' || p_reason, 'awaiting_process', 'free');
  ELSE
    PERFORM rpc_post_stock_ledger_row(p_item_id, v_item.item_code, v_item.description, CURRENT_DATE, 'manual_adjustment', 0, p_qty, 0, 0,
      'awaiting_process_move', NULL, NULL, 'Moved to Awaiting next process, still needs processing: ' || p_reason, 'free', 'awaiting_process');
  END IF;
  RETURN QUERY SELECT i.stock_free, i.stock_awaiting_process FROM items i WHERE i.id = p_item_id;
END $f$;
REVOKE EXECUTE ON FUNCTION public.rpc_move_awaiting_process(uuid, numeric, text, text) FROM anon;

-- 3. function patches -------------------------------------------------------------------------------
DO $mig$
DECLARE d text;
BEGIN
  -- 3a. RM conversion output: Awaiting next process when the route still has an outside step
  d := pg_get_functiondef('public.rpc_post_rm_conversion(uuid,jsonb,uuid,uuid)'::regprocedure);
  d := pg_temp._rx(d,
    $p$'rm_conversion', v_conv_id, 'free',(\s+)'RM conversion output -- '$p$,
    $r$'rm_conversion', v_conv_id, public._rm_output_bucket(v_out_item.id),\1CASE WHEN public._rm_output_bucket(v_out_item.id) = 'awaiting_process' THEN 'RM conversion output (awaiting next process) -- ' ELSE 'RM conversion output -- ' END$r$);
  EXECUTE d;

  -- 3b. RM conversion reversal: take the output back from the bucket it went to
  d := pg_get_functiondef('public.rpc_reverse_rm_conversion(uuid,uuid,text,uuid)'::regprocedure);
  d := pg_temp._rx(d, $p$v_item RECORD;(\s+)BEGIN$p$, $r$v_item RECORD;\1v_bucket text; v_pos numeric;\1BEGIN$r$);
  d := pg_temp._splice(d,
    $s$IF COALESCE(v_output_item.stock_free,0) < v_out.qty_base - 0.0005 THEN$s$,
    $e$v_out.qty_base - v_output_item.stock_free;$e$,
    $n$SELECT COALESCE((SELECT s.to_bucket FROM public.stock_ledger s
      WHERE s.reference_type = 'rm_conversion' AND s.reference_id = p_rm_conversion_id AND s.item_id = v_out.item_id
        AND s.transaction_type = 'assembly_output' ORDER BY s.created_at LIMIT 1), 'free') INTO v_bucket;
    v_pos := public.rpc_stock_position_as_of(v_output_item.id, v_bucket, now());
    IF v_pos < v_out.qty_base - 0.0005 THEN
      RAISE EXCEPTION 'Cannot reverse: item % has only % % (need %) -- % units have already been issued/dispatched, reverse those first',
        v_output_item.item_code, v_pos, CASE WHEN v_bucket = 'awaiting_process' THEN 'awaiting next process' ELSE 'in Store' END,
        v_out.qty_base, v_out.qty_base - v_pos;$n$);
  d := pg_temp._swap(d, $o$p_rm_conversion_id, 'free', 'Reversal: '$o$, $n$p_rm_conversion_id, v_bucket, 'Reversal: '$n$);
  EXECUTE d;

  -- 3c. Store confirm (plain lines): non-final, route not finished -> Awaiting next process
  d := pg_get_functiondef('public.rpc_credit_partial_stock(uuid,uuid,uuid,numeric,text,text,text,uuid,uuid)'::regprocedure);
  d := pg_temp._rx(d, $p$v_dc_desc text;(\s+)BEGIN$p$, $r$v_dc_desc text; v_dest text;\1BEGIN$r$);
  d := pg_temp._splice(d,
    $s$PERFORM 1 FROM items i WHERE i.id = v_item_id FOR UPDATE;$s$,
    $e$'incoming', 'free', auth.uid());$e$,
    $n$PERFORM 1 FROM items i WHERE i.id = v_item_id FOR UPDATE;
  -- 7 Dec 2026: Store holds finished parts only. A line on a GRN not marked Final, for an item whose route still has an
  -- outside process to come, goes to Awaiting next process. Postings go through rpc_post_stock_ledger_row (ledger owns the columns).
  v_dest := public._grn_line_store_bucket(p_line_id);
  IF v_is_dc_return THEN
    IF rpc_stock_position_as_of(v_item_id, 'in_process', now()) < p_store_qty - 0.0005 THEN
      RAISE EXCEPTION 'Insufficient in_process stock for item % — % available, % being returned (GRN %)', v_item_code,
        rpc_stock_position_as_of(v_item_id, 'in_process', now()), p_store_qty, p_grn_number
        USING ERRCODE = 'check_violation';
    END IF;
    PERFORM rpc_post_stock_ledger_row(v_item_id, v_item_code, v_item_desc, v_today, 'dc_return', p_store_qty, 0, 0, 0,
      'grn', p_grn_id, p_grn_number,
      CASE WHEN v_dest = 'awaiting_process' THEN 'DC return — storekeeper confirmed (partial) — awaiting next process'
           ELSE 'DC return — storekeeper confirmed (partial)' END,
      'in_process', v_dest);
    SELECT stock_free, stock_in_process INTO v_new_free, v_new_in_process FROM items WHERE id = v_item_id;
  ELSE
    PERFORM rpc_post_stock_ledger_row(v_item_id, v_item_code, v_item_desc, v_today, 'grn_receipt', p_store_qty, 0, 0, 0,
      'grn', p_grn_id, p_grn_number,
      trim('GRN ' || COALESCE(p_grn_number,'') || ' store confirmed (partial)')
        || CASE WHEN v_dest = 'awaiting_process' THEN ' — awaiting next process' ELSE '' END,
      'incoming', v_dest);
    SELECT stock_free, stock_in_process INTO v_new_free, v_new_in_process FROM items WHERE id = v_item_id;$n$);
  EXECUTE d;

  -- 3d. DC issue: Awaiting next process first, then GRN-held, then Store
  d := pg_get_functiondef('public.rpc_issue_dc_plain_lines(uuid)'::regprocedure);
  d := pg_temp._rx(d, $p$v_bad record; v_prev numeric;(\s+)BEGIN$p$,
    $r$v_bad record; v_prev numeric; v_await numeric; v_await_used numeric; v_need numeric;\1BEGIN$r$);
  d := pg_temp._splice(d,
    $s$SELECT COALESCE(SUM(available),0) INTO v_held_total FROM _grn_held_lines_for_item(v_dc.company_id, v_agg.item_id);$s$,
    $e$COALESCE(public._item_open_card_hint(v_agg.item_id), '') USING ERRCODE = 'check_violation';$e$,
    $n$SELECT COALESCE(SUM(available),0) INTO v_held_total FROM _grn_held_lines_for_item(v_dc.company_id, v_agg.item_id);
    -- 7 Dec 2026: parts awaiting their next process are part of what a DC can send.
    v_await := GREATEST(rpc_stock_position_as_of(v_agg.item_id, 'awaiting_process', now()), 0);
    v_need := v_agg.qty - LEAST(v_await, v_agg.qty);
    IF v_need > 0.0005 AND v_free + v_held_total < v_need - 0.0005 THEN
      RAISE EXCEPTION 'Insufficient stock for item % — % awaiting next process + % in Store + % GRN-held (not yet store-confirmed), % requested (DC %)%',
        v_agg.item_code, v_await, v_free, v_held_total, v_agg.qty, v_dc.dc_number,
        COALESCE(public._item_open_card_hint(v_agg.item_id), '') USING ERRCODE = 'check_violation';$n$);
  d := pg_temp._swap(d, $o$v_remaining := v_agg.qty;$o$,
    $n$v_remaining := v_agg.qty;
    v_await_used := 0;
    IF NOT v_custom THEN
      v_await_used := LEAST(v_await, v_remaining);
      v_remaining := v_remaining - v_await_used;
    END IF;$n$);
  d := pg_temp._swap(d, $o$IF v_custom AND v_remaining > 0.0005 AND v_free < v_remaining - 0.0005 THEN$o$,
    $n$IF v_custom AND v_remaining > 0.0005 THEN
      v_await_used := LEAST(v_await, v_remaining);
      v_remaining := v_remaining - v_await_used;
    END IF;
    IF v_custom AND v_remaining > 0.0005 AND v_free < v_remaining - 0.0005 THEN$n$);
  d := pg_temp._splice(d,
    $s$PERFORM rpc_post_stock_ledger_row(v_agg.item_id, v_agg.item_code, v_agg.description, v_today, 'dc_issue',$s$,
    $e$'DC issued: ' || v_dc.dc_number, 'free', 'in_process');$e$,
    $n$IF v_agg.qty - v_await_used > 0.0005 THEN
      PERFORM rpc_post_stock_ledger_row(v_agg.item_id, v_agg.item_code, v_agg.description, v_today, 'dc_issue',
        0, v_agg.qty - v_await_used, 0, 0, 'delivery_challan', p_dc_id, v_dc.dc_number, 'DC issued: ' || v_dc.dc_number, 'free', 'in_process');
    END IF;
    IF v_await_used > 0.0005 THEN
      PERFORM rpc_post_stock_ledger_row(v_agg.item_id, v_agg.item_code, v_agg.description, v_today, 'dc_issue',
        0, v_await_used, 0, 0, 'delivery_challan', p_dc_id, v_dc.dc_number,
        CASE WHEN v_agg.qty - v_await_used > 0.0005 THEN 'DC ' || v_dc.dc_number || ' — drawn from Awaiting next process'
             ELSE 'DC issued: ' || v_dc.dc_number || ' — from Awaiting next process' END,
        'awaiting_process', 'in_process');
    END IF;$n$);
  EXECUTE d;

  -- 3e. DC edit after issue: returns go back where the DC drew them; increases draw Awaiting next process first
  d := pg_get_functiondef('public._dc_sync_plain_item(uuid,uuid)'::regprocedure);
  d := pg_temp._rx(d, $p$v_received numeric; v_note text;(\s+)BEGIN$p$, $r$v_received numeric; v_note text; v_aw numeric;\1BEGIN$r$);
  d := pg_temp._splice(d,
    $s$IF v_delta < 0 THEN$s$,
    $e$v_note || ': outstanding ' || v_posted || ' → ' || v_target, 'free', 'in_process');$e$,
    $n$IF v_delta < 0 THEN
    -- 7 Dec 2026: what this DC drew from Awaiting next process goes back there; the rest to Store.
    v_aw := LEAST(-v_delta, GREATEST(public._dc_awaiting_net(p_dc_id, p_item_id), 0));
    IF -v_delta - v_aw > 0.0005 THEN
      PERFORM rpc_post_stock_ledger_row(p_item_id, v_item.item_code, v_item.description, CURRENT_DATE, 'dc_return', -v_delta - v_aw, 0, 0, 0, 'delivery_challan', p_dc_id, v_dc.dc_number, v_note || ': outstanding ' || v_posted || ' → ' || v_target, 'in_process', 'free');
    END IF;
    IF v_aw > 0.0005 THEN
      PERFORM rpc_post_stock_ledger_row(p_item_id, v_item.item_code, v_item.description, CURRENT_DATE, 'dc_return', v_aw, 0, 0, 0, 'delivery_challan', p_dc_id, v_dc.dc_number, v_note || ': outstanding ' || v_posted || ' → ' || v_target || ' (back to Awaiting next process)', 'in_process', 'awaiting_process');
    END IF;
  ELSE
    v_aw := LEAST(v_delta, GREATEST(rpc_stock_position_as_of(p_item_id, 'awaiting_process', now()), 0));
    IF v_aw > 0.0005 THEN
      PERFORM rpc_post_stock_ledger_row(p_item_id, v_item.item_code, v_item.description, CURRENT_DATE, 'dc_issue', 0, v_aw, 0, 0, 'delivery_challan', p_dc_id, v_dc.dc_number, v_note || ': outstanding ' || v_posted || ' → ' || v_target || ' (from Awaiting next process)', 'awaiting_process', 'in_process');
    END IF;
    IF v_delta - v_aw > 0.0005 THEN
      PERFORM rpc_post_stock_ledger_row(p_item_id, v_item.item_code, v_item.description, CURRENT_DATE, 'dc_issue', 0, v_delta - v_aw, 0, 0, 'delivery_challan', p_dc_id, v_dc.dc_number, v_note || ': outstanding ' || v_posted || ' → ' || v_target, 'free', 'in_process');
    END IF;$n$);
  EXECUTE d;

  -- 3f. DC cancel: same split
  d := pg_get_functiondef('public.rpc_cancel_dc_plain_lines(uuid,text,text,text)'::regprocedure);
  d := pg_temp._rx(d, $p$v_step_ids uuid\[\];(\s+)BEGIN$p$, $r$v_step_ids uuid[]; v_aw numeric;\1BEGIN$r$);
  d := pg_temp._splice(d,
    $s$v_new_free := v_new_free + v_outstanding;$s$,
    $e$'in_process', 'free', auth.uid());$e$,
    $n$IF v_new_in_process < 0 THEN
          RAISE EXCEPTION 'Insufficient in_process stock for item % — % available, % being cancelled-back (DC %)', v_line.item_code,
            (SELECT stock_in_process FROM items WHERE id=v_line.item_id), v_outstanding, v_dc.dc_number
            USING ERRCODE = 'check_violation';
        END IF;
        -- 7 Dec 2026: what this DC drew from Awaiting next process goes back there; the rest to Store.
        v_aw := LEAST(v_outstanding, GREATEST(public._dc_awaiting_net(p_dc_id, v_line.item_id), 0));
        IF v_outstanding - v_aw > 0.0005 THEN
          PERFORM rpc_post_stock_ledger_row(v_line.item_id, v_line.item_code, v_line.description, v_today, 'dc_return', v_outstanding - v_aw, 0, 0, 0,
            'delivery_challan', p_dc_id, v_dc.dc_number, 'DC cancelled — stock returned to free: ' || p_reason, 'in_process', 'free');
        END IF;
        IF v_aw > 0.0005 THEN
          PERFORM rpc_post_stock_ledger_row(v_line.item_id, v_line.item_code, v_line.description, v_today, 'dc_return', v_aw, 0, 0, 0,
            'delivery_challan', p_dc_id, v_dc.dc_number, 'DC cancelled — stock returned to Awaiting next process: ' || p_reason, 'in_process', 'awaiting_process');
        END IF;
        SELECT stock_free, stock_in_process INTO v_new_free, v_new_in_process FROM items WHERE id = v_line.item_id;$n$);
  EXECUTE d;

  -- 3g. DC delete: same split
  d := pg_get_functiondef('public.rpc_delete_delivery_challan(uuid,text,text)'::regprocedure);
  d := pg_temp._rx(d, $p$v_grn_released jsonb := '\[\]'::jsonb;(\s+)BEGIN$p$, $r$v_grn_released jsonb := '[]'::jsonb; v_aw numeric;\1BEGIN$r$);
  d := pg_temp._splice(d,
    $s$PERFORM rpc_post_stock_ledger_row(v_line.item_id, v_line.item_code, v_line.description, CURRENT_DATE, 'dc_return', v_outstanding, 0, 0, 0,$s$,
    $e$'DC deleted — net outstanding stock returned to free'), 'in_process', 'free');$e$,
    $n$v_aw := LEAST(v_outstanding, GREATEST(public._dc_awaiting_net(p_dc_id, v_line.item_id), 0));
        IF v_outstanding - v_aw > 0.0005 THEN
          PERFORM rpc_post_stock_ledger_row(v_line.item_id, v_line.item_code, v_line.description, CURRENT_DATE, 'dc_return', v_outstanding - v_aw, 0, 0, 0,
            'delivery_challan', p_dc_id, v_dc.dc_number,
            COALESCE('DC deleted — net outstanding stock returned to free: ' || p_deletion_reason, 'DC deleted — net outstanding stock returned to free'), 'in_process', 'free');
        END IF;
        IF v_aw > 0.0005 THEN
          PERFORM rpc_post_stock_ledger_row(v_line.item_id, v_line.item_code, v_line.description, CURRENT_DATE, 'dc_return', v_aw, 0, 0, 0,
            'delivery_challan', p_dc_id, v_dc.dc_number,
            COALESCE('DC deleted — net outstanding stock returned to Awaiting next process: ' || p_deletion_reason, 'DC deleted — net outstanding stock returned to Awaiting next process'), 'in_process', 'awaiting_process');
        END IF;$n$);
  EXECUTE d;

  -- 3h. free-sync alert level counts parts awaiting their next process as pipeline
  d := pg_get_functiondef('public.trg_stock_ledger_sync_free()'::regprocedure);
  d := pg_temp._swap(d, $o$coalesce(v_item.stock_in_fg_ready,0);$o$, $n$coalesce(v_item.stock_in_fg_ready,0) + coalesce(v_item.stock_awaiting_process,0);$n$);
  EXECUTE d;

  -- 3i. stock registers accept the new bucket
  d := pg_get_functiondef('public.rpc_stock_register_period(date,date,text)'::regprocedure);
  d := pg_temp._swap(d, $o$'rejected_hold','damaged','scrap')$o$, $n$'rejected_hold','damaged','scrap','awaiting_process')$n$);
  EXECUTE d;
  d := pg_get_functiondef('public.rpc_stock_register_range(date,date,text)'::regprocedure);
  d := pg_temp._swap(d, $o$'rejected_hold','damaged','scrap')$o$, $n$'rejected_hold','damaged','scrap','awaiting_process')$n$);
  EXECUTE d;
END $mig$;
