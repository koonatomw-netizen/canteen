-- Food thrown away after the day was closed used to be recorded as a "removal" and was left out of
-- every waste total. Removal reasons can now say they are waste, and reports count those rows as waste.
alter table public.stock_out_reasons add column if not exists counts_as_waste boolean not null default false;

insert into public.stock_out_reasons (name, counts_as_waste) values
  ('Discarded after closing', true), ('Expired', true), ('Spoiled', true)
on conflict do nothing;
-- If a reason with one of these names already existed (added by hand), make sure it counts as waste too.
update public.stock_out_reasons set counts_as_waste = true
where lower(trim(name)) in ('discarded after closing', 'expired', 'spoiled') and not counts_as_waste;

alter table public.post_close_stock_outs add column if not exists counts_as_waste boolean not null default false;

-- The flag is copied from the chosen reason when the row is created and never changed by the client.
create or replace function app_private.set_post_close_counts_as_waste()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    new.counts_as_waste := old.counts_as_waste;
  else
    new.counts_as_waste := coalesce((
      select r.counts_as_waste from public.stock_out_reasons r
      where lower(trim(r.name)) = lower(trim(new.reason)) limit 1
    ), false);
  end if;
  return new;
end;
$$;
revoke all on function app_private.set_post_close_counts_as_waste() from public, anon;

drop trigger if exists post_close_stock_outs_counts_as_waste on public.post_close_stock_outs;
create trigger post_close_stock_outs_counts_as_waste
before insert or update on public.post_close_stock_outs
for each row execute function app_private.set_post_close_counts_as_waste();

create index if not exists post_close_stock_outs_waste_idx on public.post_close_stock_outs (removal_date desc)
  where counts_as_waste and deleted_at is null;
