begin;
select plan(11);

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000000008001', 'correct-batch-front@local.test'),
  ('00000000-0000-4000-8000-000000008002', 'correct-batch-kitchen@local.test');
update public.app_members set display_name = 'Correct batch front', role = 'front', active = true where user_id = '00000000-0000-4000-8000-000000008001';
update public.app_members set display_name = 'Correct batch kitchen', role = 'kitchen', active = true where user_id = '00000000-0000-4000-8000-000000008002';

insert into public.menu_items (id, name, default_shelf_life_days) values ('00000000-0000-4000-8000-000000008101', 'Correct batch test menu', 3);
insert into public.production_batches (id, menu_id, meat_option_id, production_date, quantity_produced, expiry_date) values
  ('00000000-0000-4000-8000-000000008201', '00000000-0000-4000-8000-000000008101', (select id from public.meat_options where name = 'Beef'), timezone('Asia/Bangkok', now())::date, 10, timezone('Asia/Bangkok', now())::date + 3),
  ('00000000-0000-4000-8000-000000008202', '00000000-0000-4000-8000-000000008101', (select id from public.meat_options where name = 'Beef'), timezone('Asia/Bangkok', now())::date, 5, timezone('Asia/Bangkok', now())::date + 3),
  ('00000000-0000-4000-8000-000000008203', '00000000-0000-4000-8000-000000008101', (select id from public.meat_options where name = 'Beef'), timezone('Asia/Bangkok', now())::date - 1, 5, timezone('Asia/Bangkok', now())::date + 2);

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000008002', true);
select throws_ok(
  $$select public.correct_production_batch('00000000-0000-4000-8000-000000008201', (select id from public.meat_options where name = 'Chicken'), 12)$$,
  '42501', 'Only Front staff or a Website Admin can correct a production entry.', 'Kitchen cannot correct production');

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000008001', true);
select lives_ok(
  $$select public.correct_production_batch('00000000-0000-4000-8000-000000008201', (select id from public.meat_options where name = 'Chicken'), 12)$$,
  'Front can correct meat option and quantity of an untouched batch from today');
select is((select quantity_produced from public.production_batches where id = '00000000-0000-4000-8000-000000008201'), 12, 'the batch quantity is corrected');
select is((select m.name from public.production_batches b join public.meat_options m on m.id = b.meat_option_id where b.id = '00000000-0000-4000-8000-000000008201'), 'Chicken', 'the meat option is corrected');
select is((select quantity_remaining from public.v_stock_by_batch where id = '00000000-0000-4000-8000-000000008201'), 12, 'stock follows the corrected quantity');
select throws_ok(
  $$select public.correct_production_batch('00000000-0000-4000-8000-000000008201', (select id from public.meat_options where name = 'Chicken'), 12)$$,
  '22023', 'Nothing was changed.', 'a correction with no change is rejected');
select throws_ok(
  $$select public.correct_production_batch('00000000-0000-4000-8000-000000008203', (select id from public.meat_options where name = 'Beef'), 6)$$,
  '42501', 'Front can correct only an entry from today.', 'Front cannot correct an older day');

insert into public.waste_records (production_batch_id, quantity, reason) values ('00000000-0000-4000-8000-000000008202', 1, 'Spoiled');
select throws_ok(
  $$select public.correct_production_batch('00000000-0000-4000-8000-000000008202', (select id from public.meat_options where name = 'Beef'), 6)$$,
  '23514', 'This entry has been used by waste or after-close stock records, so it cannot be corrected.', 'a batch with waste cannot be corrected');
select throws_ok(
  $$select public.correct_production_batch('00000000-0000-4000-8000-000000008201', (select id from public.meat_options where name = 'Beef'), 0)$$,
  '22023', 'Enter a whole number of boxes from 1 to 100000.', 'quantity must be at least 1');

update public.meat_options set active = false where name = 'Pork';
select throws_ok(
  $$select public.correct_production_batch('00000000-0000-4000-8000-000000008201', (select id from public.meat_options where name = 'Pork'), 12)$$,
  '23514', 'Choose an active meat option.', 'an inactive meat option is rejected');

insert into public.daily_closings (business_date, version, status, closed_at) values (timezone('Asia/Bangkok', now())::date, 1, 'closed', now());
select throws_like(
  $$select public.correct_production_batch('00000000-0000-4000-8000-000000008201', (select id from public.meat_options where name = 'Beef'), 11)$$,
  'A closed day (%) already counted this batch. Reopen it first.', 'a closed day blocks the correction');

select * from finish();
rollback;
