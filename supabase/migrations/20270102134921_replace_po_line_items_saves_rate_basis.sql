-- Applied live 2 Jan 2027 with Vasu's approval, after a rolled-back dry run. Do not run again.
-- BD-0019: a PO edit saved the new amount but not the Primary/Alternate basis.
CREATE OR REPLACE FUNCTION public.replace_po_line_items(p_po_id uuid, p_company_id uuid, p_line_items jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_count int;
begin
  if not exists (
    select 1 from purchase_orders
    where id = p_po_id and company_id = p_company_id
  ) then
    raise exception 'Purchase order not found for this company'
      using errcode = '22023', hint = 'check po_id and company_id';
  end if;

  delete from po_line_items
  where po_id = p_po_id
    and serial_number not in (
      select coalesce((item->>'serial_number')::int, -1)
      from jsonb_array_elements(coalesce(p_line_items, '[]'::jsonb)) item
    );

  if p_line_items is not null and jsonb_array_length(p_line_items) > 0 then
    insert into po_line_items (
      po_id, company_id, serial_number, description, drawing_number,
      quantity, unit, unit_price, delivery_date, line_total, gst_rate,
      hsn_sac_code, received_quantity, item_id, quantity_2, unit_2, rate_basis
    )
    select
      p_po_id,
      p_company_id,
      (item->>'serial_number')::int,
      item->>'description',
      item->>'drawing_number',
      (item->>'quantity')::numeric,
      item->>'unit',
      coalesce((item->>'unit_price')::numeric, 0),
      (item->>'delivery_date')::date,
      coalesce((item->>'line_total')::numeric, 0),
      coalesce((item->>'gst_rate')::numeric, 18),
      item->>'hsn_sac_code',
      -- received_quantity is server-authoritative: use the live row if it exists,
      -- never trust the client's payload (closes the read-then-write race with GRN posting).
      coalesce(existing.received_quantity, 0),
      (item->>'item_id')::uuid,
      (item->>'quantity_2')::numeric,
      item->>'unit_2',
      -- pricing basis: payload, else keep what is stored, else primary
      coalesce(item->>'rate_basis', existing.rate_basis, 'primary')
    from jsonb_array_elements(p_line_items) as item
    left join po_line_items existing
      on existing.po_id = p_po_id
     and existing.serial_number = (item->>'serial_number')::int
    on conflict (po_id, serial_number) do update
      set description = excluded.description,
          drawing_number = excluded.drawing_number,
          quantity = excluded.quantity,
          unit = excluded.unit,
          unit_price = excluded.unit_price,
          delivery_date = excluded.delivery_date,
          line_total = excluded.line_total,
          gst_rate = excluded.gst_rate,
          hsn_sac_code = excluded.hsn_sac_code,
          -- deliberately NOT overwriting received_quantity from excluded here either;
          -- po_line_items.received_quantity stays whatever it already was (GRN-owned).
          item_id = excluded.item_id,
          quantity_2 = excluded.quantity_2,
          unit_2 = excluded.unit_2,
          rate_basis = excluded.rate_basis;

    get diagnostics v_count = row_count;
  else
    v_count := 0;
  end if;

  return v_count;
end;
$function$;
