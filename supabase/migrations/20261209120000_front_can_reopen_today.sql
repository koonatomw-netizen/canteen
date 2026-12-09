-- Let Front reopen the current business day (with a reason) after an early close.
create or replace function public.reopen_canteen_day(p_business_date date, p_reason text)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_closing public.daily_closings%rowtype;
  v_row record;
begin
  if not app_private.has_app_role(array['admin', 'front']) then
    raise exception 'Only a Website Admin or Front can reopen a closed day.' using errcode = '42501';
  end if;
  -- Front can reopen today so the kitchen can keep working after an early close; earlier days stay with the admin.
  if not app_private.has_app_role(array['admin']) and p_business_date is distinct from timezone('Asia/Bangkok', now())::date then
    raise exception 'Front can reopen only today. Ask a Website Admin to reopen an earlier day.' using errcode = '42501';
  end if;
  if p_business_date is null or nullif(trim(p_reason), '') is null or length(trim(p_reason)) > 1000 then
    raise exception 'Enter a reason of 1 to 1000 characters.' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_business_date::text));
  if exists (select 1 from public.daily_closings where business_date > p_business_date and status = 'closed') then
    raise exception 'Reopen later days before changing this closing.' using errcode = '23514';
  end if;
  select * into v_closing from public.daily_closings
  where business_date = p_business_date and status = 'closed'
  order by version desc limit 1 for update;
  if not found then raise exception 'This day is not currently closed.' using errcode = '23514'; end if;

  for v_row in
    select production_batch_id, sum(quantity_delta)::integer as closing_delta
    from public.stock_movements
    where source_id = v_closing.id and movement_type in ('daily_closing', 'closing_reversal', 'adjustment')
    group by production_batch_id having sum(quantity_delta) <> 0
  loop
    insert into public.stock_movements (production_batch_id, business_date, movement_type, quantity_delta, source_id, reason, created_by)
    values (v_row.production_batch_id, p_business_date, 'closing_reversal', -v_row.closing_delta, v_closing.id, 'Closing reversed for reopening: ' || trim(p_reason), auth.uid());
  end loop;
  update public.daily_closings
  set status = 'reopened', reopened_at = now(), reopen_reason = trim(p_reason), updated_at = now()
  where id = v_closing.id;
  return v_closing.id;
end;
$$;
revoke all on function public.reopen_canteen_day(date, text) from public, anon;
grant execute on function public.reopen_canteen_day(date, text) to authenticated;
