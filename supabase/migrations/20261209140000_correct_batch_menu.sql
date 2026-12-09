-- Same correction as before, now also able to change the menu (the menu name snapshot follows the menu).
-- Let Front staff (and Website Admins) correct the meat option and the quantity of a production
-- batch that was entered wrongly, while the batch is still untouched. The stock ledger gets a
-- signed correction movement so on-hand stock stays equal to the corrected quantity, and the
-- production_batches activity trigger records the before and after values.
--
-- Front: only today's batches. Admin: any day. Both: the day must be open, and nothing may have
-- used the batch yet (waste, after-close removal, closing counts or sales).

drop function if exists public.correct_production_batch(uuid, uuid, integer);

create or replace function public.correct_production_batch(p_batch_id uuid, p_meat_option_id uuid, p_quantity_produced integer, p_menu_id uuid default null)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_batch public.production_batches%rowtype;
  v_is_admin boolean := app_private.has_admin_role();
  v_is_front boolean := app_private.has_app_role(array['front']);
  v_balance bigint;
  v_closed_day date;
  v_delta integer;
begin
  if not v_is_admin and not v_is_front then
    raise exception 'Only Front staff or a Website Admin can correct a production entry.' using errcode = '42501';
  end if;
  if p_meat_option_id is null or not exists (select 1 from public.meat_options where id = p_meat_option_id and active) then
    raise exception 'Choose an active meat option.' using errcode = '23514';
  end if;
  if p_menu_id is not null and not exists (select 1 from public.menu_items where id = p_menu_id and active and deleted_at is null) then
    raise exception 'Choose an active menu item.' using errcode = '23514';
  end if;
  if p_quantity_produced is null or p_quantity_produced < 1 or p_quantity_produced > 100000 then
    raise exception 'Enter a whole number of boxes from 1 to 100000.' using errcode = '22023';
  end if;

  select * into v_batch from public.production_batches where id = p_batch_id for update;
  if not found or v_batch.deleted_at is not null then
    raise exception 'This batch is archived or does not exist.' using errcode = '23503';
  end if;
  if v_is_front and not v_is_admin and v_batch.production_date <> timezone('Asia/Bangkok', now())::date then
    raise exception 'Front can correct only an entry from today.' using errcode = '42501';
  end if;
  if v_batch.meat_option_id is not distinct from p_meat_option_id and v_batch.quantity_produced = p_quantity_produced
     and (p_menu_id is null or v_batch.menu_id is not distinct from p_menu_id) then
    raise exception 'Nothing was changed.' using errcode = '22023';
  end if;

  if exists (select 1 from public.waste_records where production_batch_id = p_batch_id and deleted_at is null)
     or exists (select 1 from public.post_close_stock_outs where production_batch_id = p_batch_id and deleted_at is null) then
    raise exception 'This entry has been used by waste or after-close stock records, so it cannot be corrected.' using errcode = '23514';
  end if;

  select coalesce(sum(quantity_delta), 0) into v_balance
  from public.stock_movements where production_batch_id = p_batch_id;
  if v_balance <> v_batch.quantity_produced then
    raise exception 'This batch has already been sold or adjusted, so it cannot be corrected.' using errcode = '23514';
  end if;

  select latest.business_date into v_closed_day
  from (
    select distinct on (business_date) business_date, status
    from public.daily_closings
    where business_date >= v_batch.production_date
    order by business_date, version desc
  ) latest
  where latest.status = 'closed'
  order by latest.business_date desc
  limit 1;
  if v_closed_day is not null then
    raise exception 'A closed day (%) already counted this batch. Reopen it first.', v_closed_day using errcode = '23514';
  end if;

  v_delta := p_quantity_produced - v_batch.quantity_produced;
  update public.production_batches
  set meat_option_id = p_meat_option_id, quantity_produced = p_quantity_produced, menu_id = coalesce(p_menu_id, menu_id)
  where id = p_batch_id;

  if v_delta <> 0 then
    insert into public.stock_movements (production_batch_id, business_date, movement_type, quantity_delta, source_id, reason, created_by)
    values (p_batch_id, v_batch.production_date, 'production', v_delta, p_batch_id,
            'Production corrected from ' || v_batch.quantity_produced || ' to ' || p_quantity_produced, auth.uid());
  end if;
end;
$$;

revoke all on function public.correct_production_batch(uuid, uuid, integer, uuid) from public, anon;
grant execute on function public.correct_production_batch(uuid, uuid, integer, uuid) to authenticated;
