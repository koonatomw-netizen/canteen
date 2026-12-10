-- Fixed weekly cleaning timetable for the guest rooms. Front reads it to know when to check a room and
-- may change it. It records the plan only, not whether a room was actually cleaned.
create table public.housekeeping_slots (
  id uuid primary key default gen_random_uuid(),
  hotel text not null check (hotel in ('4seas', 'patitta', 'nimmana', 'hillside3')),
  room text not null check (char_length(btrim(room)) between 1 and 20),
  weekday smallint not null check (weekday between 1 and 7), -- 1 = Monday
  start_time time not null,
  end_time time not null,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  constraint housekeeping_slots_time_order check (end_time > start_time)
);

create index housekeeping_slots_day_idx on public.housekeeping_slots (weekday, start_time);

alter table public.housekeeping_slots enable row level security;
revoke all on table public.housekeeping_slots from public, anon, authenticated;
grant select on table public.housekeeping_slots to authenticated;
grant all on table public.housekeeping_slots to service_role;

create policy housekeeping_slots_read_allowed_roles
  on public.housekeeping_slots for select to authenticated
  using ((select app_private.has_app_role(array['admin', 'front', 'auditor'])));

-- Replaces whole hotel-and-weekday lists in one transaction, so a half-saved day is never visible.
-- p_days: [{"hotel": "4seas", "weekday": 4, "slots": [{"room": "E11", "start": "09:15", "end": "10:00"}]}]
create or replace function public.save_housekeeping_days(p_days jsonb)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_day jsonb;
begin
  if not app_private.has_app_role(array['admin', 'front']) then
    raise exception 'Only Front staff or a Website Admin can change the cleaning schedule.' using errcode = '42501';
  end if;
  if p_days is null or jsonb_typeof(p_days) <> 'array' then
    raise exception 'Nothing was changed.' using errcode = '22023';
  end if;

  for v_day in select value from jsonb_array_elements(p_days) loop
    delete from public.housekeeping_slots
    where hotel = v_day ->> 'hotel' and weekday = (v_day ->> 'weekday')::smallint;

    insert into public.housekeeping_slots (hotel, room, weekday, start_time, end_time, created_by)
    select v_day ->> 'hotel', btrim(s ->> 'room'), (v_day ->> 'weekday')::smallint,
      (s ->> 'start')::time, (s ->> 'end')::time, auth.uid()
    from jsonb_array_elements(v_day -> 'slots') as s;
  end loop;
end;
$$;

revoke all on function public.save_housekeeping_days(jsonb) from public, anon;
grant execute on function public.save_housekeeping_days(jsonb) to authenticated;

notify pgrst, 'reload schema';
