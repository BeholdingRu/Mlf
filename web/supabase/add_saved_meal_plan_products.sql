-- Run after add_saved_meals.sql for an existing database.
-- Existing meal plans retain their contents; product plans store live product IDs and per-date weights.
begin;

alter table public.saved_meal_plans
  add column if not exists product_items jsonb not null default '[]'::jsonb;
alter table public.saved_meal_plans
  alter column saved_meal_ids set default '[]'::jsonb;
alter table public.saved_meal_plans
  drop constraint if exists saved_meal_plans_saved_meal_ids_check;
alter table public.saved_meal_plans
  drop constraint if exists saved_meal_plans_content_check;
alter table public.saved_meal_plans
  add constraint saved_meal_plans_content_check check (
    case
      when jsonb_typeof(saved_meal_ids) = 'array' and jsonb_typeof(product_items) = 'array' then
        (jsonb_array_length(saved_meal_ids) between 1 and 100 and jsonb_array_length(product_items) = 0)
        or (jsonb_array_length(saved_meal_ids) = 0 and jsonb_array_length(product_items) between 1 and 100)
      else false
    end
  );

-- Grouping only modifies meal plans. This also protects product plans when an
-- older open client tries to remove or reuse them during automatic grouping.
create or replace function public.sync_saved_meal_plans(
  replacement_rows jsonb default '[]'::jsonb,
  removed_ids uuid[] default '{}'::uuid[]
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  current_user_id uuid := auth.uid();
begin
  if current_user_id is null then
    raise exception 'Authentication required';
  end if;
  if jsonb_typeof(replacement_rows) <> 'array' then
    raise exception 'replacement_rows must be a JSON array';
  end if;

  insert into public.saved_meal_plans (
    id,
    user_id,
    planned_on,
    saved_meal_ids,
    detached_group_signature,
    created_at
  )
  select
    replacement.id,
    current_user_id,
    replacement.planned_on,
    replacement.saved_meal_ids,
    replacement.detached_group_signature,
    coalesce(replacement.created_at, now())
  from jsonb_to_recordset(replacement_rows) as replacement (
    id uuid,
    planned_on date,
    saved_meal_ids jsonb,
    detached_group_signature text,
    created_at timestamptz
  )
  on conflict (id) do update
  set
    planned_on = excluded.planned_on,
    saved_meal_ids = excluded.saved_meal_ids,
    detached_group_signature = excluded.detached_group_signature
  where public.saved_meal_plans.user_id = current_user_id
    and public.saved_meal_plans.product_items = '[]'::jsonb;

  delete from public.saved_meal_plans as plan
  where plan.user_id = current_user_id
    and plan.product_items = '[]'::jsonb
    and plan.id = any(coalesce(removed_ids, '{}'::uuid[]))
    and not exists (
      select 1
      from jsonb_array_elements(replacement_rows) as replacement
      where (replacement ->> 'id')::uuid = plan.id
    );

  return (
    select coalesce(jsonb_agg(to_jsonb(plan) order by plan.created_at), '[]'::jsonb)
    from public.saved_meal_plans as plan
    where plan.user_id = current_user_id
      and exists (
        select 1
        from jsonb_array_elements(replacement_rows) as replacement
        where (replacement ->> 'id')::uuid = plan.id
      )
  );
end;
$$;

revoke all on function public.sync_saved_meal_plans(jsonb, uuid[]) from public, anon;
grant execute on function public.sync_saved_meal_plans(jsonb, uuid[]) to authenticated;

notify pgrst, 'reload schema';

commit;
