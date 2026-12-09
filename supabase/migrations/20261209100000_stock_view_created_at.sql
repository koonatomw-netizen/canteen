-- Expose when each batch was added so Waste can take boxes in the same order as the
-- daily closing (production_date, created_at, id). The new column is appended, so
-- existing readers of v_stock_by_batch are unaffected.
create or replace view public.v_stock_by_batch
with (security_invoker = true)
as
select b.id, b.menu_id,
       coalesce(b.menu_name_snapshot, m.name) || case when meat.name is null then '' else ' · ' || meat.name end as menu_name,
       b.production_date, b.expiry_date,
       coalesce(sum(sm.quantity_delta), 0)::integer as quantity_remaining,
       b.created_at
from public.production_batches b
left join public.menu_items m on m.id = b.menu_id
left join public.meat_options meat on meat.id = b.meat_option_id
left join public.stock_movements sm on sm.production_batch_id = b.id
where b.deleted_at is null
group by b.id, b.menu_id, b.menu_name_snapshot, m.name, meat.name, b.production_date, b.expiry_date, b.created_at;
