begin;
select plan(10);

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000000007001', 'closing-order-front@local.test'),
  ('00000000-0000-4000-8000-000000007002', 'closing-order-admin@local.test');
update public.app_members set display_name = 'Closing order front', role = 'front', active = true
where user_id = '00000000-0000-4000-8000-000000007001';
update public.app_members set display_name = 'Closing order admin', role = 'admin', active = true
where user_id = '00000000-0000-4000-8000-000000007002';

insert into public.menu_items (id, name, default_shelf_life_days)
values ('00000000-0000-4000-8000-000000007101', 'Closing order test menu', 3);
insert into public.production_batches (id, menu_id, meat_option_id, production_date, quantity_produced, expiry_date)
values
  ('00000000-0000-4000-8000-000000007201', '00000000-0000-4000-8000-000000007101', (select id from public.meat_options where name = 'Beef'), timezone('Asia/Bangkok', now())::date - 2, 6, timezone('Asia/Bangkok', now())::date + 1),
  ('00000000-0000-4000-8000-000000007202', '00000000-0000-4000-8000-000000007101', (select id from public.meat_options where name = 'Beef'), timezone('Asia/Bangkok', now())::date - 1, 4, timezone('Asia/Bangkok', now())::date + 2);

-- Front staff cannot use the admin repair route.
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000007001', true);
select throws_ok(
  $$select public.close_canteen_day_from_system_stock(timezone('Asia/Bangkok', now())::date - 2, 'Front attempt')$$,
  '42501', 'Only a Website Admin can close a day from system stock.', 'Front cannot close a day from system stock');

-- A day with production blocks every later day until it is closed.
select throws_like(
  $$select public.close_canteen_day(timezone('Asia/Bangkok', now())::date - 1, '[]'::jsonb, null)$$,
  'Close the earlier days first, oldest first: %', 'a skipped day blocks closing the next day');

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000007002', true);
select throws_ok(
  $$select public.close_canteen_day_from_system_stock(timezone('Asia/Bangkok', now())::date, 'Today is not past')$$,
  '22023', 'Only a past day can be closed from system stock.', 'today cannot be closed from system stock');
select throws_ok(
  $$select public.close_canteen_day_from_system_stock(timezone('Asia/Bangkok', now())::date - 2, 'ab')$$,
  '22023', 'Enter a reason of 3 to 1000 characters.', 'system-stock closing needs a reason');

select ok(public.close_canteen_day_from_system_stock(timezone('Asia/Bangkok', now())::date - 2, 'Nobody counted stock that day') is not null,
  'a Website Admin can close a past day from system stock');
select is((select count(*)::integer from public.closing_batch_counts c join public.daily_closings d on d.id = c.daily_closing_id
           where d.business_date = timezone('Asia/Bangkok', now())::date - 2 and c.production_batch_id = '00000000-0000-4000-8000-000000007201'), 1,
  'the system-stock closing records the batch');
select is((select physical_remaining_quantity from public.closing_batch_counts c join public.daily_closings d on d.id = c.daily_closing_id
           where d.business_date = timezone('Asia/Bangkok', now())::date - 2 and c.production_batch_id = '00000000-0000-4000-8000-000000007201'), 6,
  'the system-stock closing keeps the calculated stock and infers no sales');
select is((select count(*)::integer from public.stock_movements where movement_type in ('daily_closing', 'adjustment')
           and production_batch_id = '00000000-0000-4000-8000-000000007201'), 0,
  'the system-stock closing writes no sold or adjustment movements');
select throws_ok(
  $$select public.close_canteen_day_from_system_stock(timezone('Asia/Bangkok', now())::date - 2, 'Again')$$,
  '23505', 'This day is already closed.', 'a closed day cannot be closed again from system stock');

-- Closing an older day while later days are closed names the days to reopen.
select public.close_canteen_day_from_system_stock(timezone('Asia/Bangkok', now())::date - 1, 'Nobody counted stock that day');
select throws_like(
  $$select public.close_canteen_day(timezone('Asia/Bangkok', now())::date - 3, '[]'::jsonb, null)$$,
  'Later days are already closed. Reopen them first, newest first: %', 'the reopen error lists the later closed days');

select * from finish();
rollback;
