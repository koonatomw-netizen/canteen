-- Front and Admin can rename a menu (fix a typo) without wider write access to menu_items.
-- Batches keep a copy of the menu name, so the rename is carried over to this menu's batches that are
-- still on record; otherwise stock lists and reports would show the old spelling next to the new one.
create or replace function public.rename_menu_item(p_menu_id uuid, p_name text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_old text;
begin
  if not app_private.has_app_role(array['admin', 'front']) then
    raise exception 'Only Front staff or a Website Admin can rename a menu.' using errcode = '42501';
  end if;
  if v_name = '' or char_length(v_name) > 100 then
    raise exception 'Enter a menu name of 1 to 100 characters.' using errcode = '22023';
  end if;

  select name into v_old from public.menu_items where id = p_menu_id and deleted_at is null for update;
  if not found then
    raise exception 'This menu does not exist or was removed.' using errcode = '23503';
  end if;
  if v_old = v_name then
    raise exception 'Nothing was changed.' using errcode = '22023';
  end if;
  if exists (select 1 from public.menu_items where id <> p_menu_id and deleted_at is null and lower(btrim(name)) = lower(v_name)) then
    raise exception 'Another menu already uses this name.' using errcode = '23505';
  end if;

  update public.menu_items set name = v_name where id = p_menu_id;
  update public.production_batches set menu_name_snapshot = v_name
  where menu_id = p_menu_id and deleted_at is null and menu_name_snapshot is distinct from v_name;
end;
$$;

revoke all on function public.rename_menu_item(uuid, text) from public, anon;
grant execute on function public.rename_menu_item(uuid, text) to authenticated;
