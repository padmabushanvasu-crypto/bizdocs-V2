-- Live-applied 7 Dec 2026 as migration awaiting_next_process_function_acl (see LIVE_APPLIED_2026-12-07.md).
-- Match the 26 Nov 2026 hardening: no PUBLIC/anon EXECUTE on SECURITY DEFINER functions;
-- invoker helpers use the standard search_path.
REVOKE EXECUTE ON FUNCTION public.rpc_move_awaiting_process(uuid, numeric, text, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.trg_stock_ledger_sync_awaiting_process() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.trg_items_stock_awaiting_ledger_owned() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_move_awaiting_process(uuid, numeric, text, text) TO authenticated, service_role;
ALTER FUNCTION public._item_has_further_process(uuid) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public._rm_output_bucket(uuid) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public._grn_line_store_bucket(uuid) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public._dc_awaiting_net(uuid, uuid) SET search_path = public, extensions, pg_temp;
