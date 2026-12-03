-- Owner runs manually in Supabase SQL Editor. No data backfill/deletion.
begin;

create or replace function public.external_meal_ingredients_valid(value jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare ingredient jsonb; grams numeric;
begin
  if jsonb_typeof(value) is distinct from 'array' then return false; end if;
  if jsonb_array_length(value) > 100 then return false; end if;
  for ingredient in select * from jsonb_array_elements(value) loop
    if jsonb_typeof(ingredient) is distinct from 'object'
      or jsonb_typeof(ingredient->'name') is distinct from 'string'
      or char_length(btrim(ingredient->>'name')) not between 1 and 120
      or jsonb_typeof(ingredient->'weight_grams') is distinct from 'number'
    then return false; end if;
    grams := (ingredient->>'weight_grams')::numeric;
    if not (grams > 0 and grams <= 9999999.9 and grams = round(grams, 1)) then return false; end if;
  end loop;
  return true;
exception when others then return false;
end $$;

create table if not exists public.external_meal_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  planned_on date not null check (planned_on between date '0001-01-01' and date '9999-12-31'),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 120),
  kcal numeric(12,2) not null check (kcal between 0 and 9999999999.99),
  protein_g numeric(12,2) not null check (protein_g between 0 and 9999999999.99),
  fat_g numeric(12,2) not null check (fat_g between 0 and 9999999999.99),
  carbs_g numeric(12,2) not null check (carbs_g between 0 and 9999999999.99),
  weight_grams numeric(8,1) check (weight_grams > 0 and weight_grams <= 9999999.9),
  ingredients jsonb not null default '[]'::jsonb check (public.external_meal_ingredients_valid(ingredients)),
  source text not null default 'manual' check (source in ('manual', 'chatgpt')),
  external_request_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (source <> 'chatgpt' or external_request_id is not null),
  unique (user_id, external_request_id)
);
create index if not exists external_meal_plans_user_date_idx on public.external_meal_plans(user_id, planned_on);

-- BEFORE INSERT also rejects a duplicate delivered with ON CONFLICT DO UPDATE:
-- explicit UI edits use UPDATE and remain available. Unique handles concurrent
-- INSERT deliveries which cannot yet see one another's uncommitted rows.
create or replace function public.external_meal_reject_duplicate_request()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.external_request_id is not null and exists (
    select 1 from public.external_meal_plans
    where user_id = new.user_id and external_request_id = new.external_request_id
  ) then
    raise exception 'External request already exists' using errcode = '23505';
  end if;
  return new;
end $$;
drop trigger if exists external_meal_duplicate_request on public.external_meal_plans;
create trigger external_meal_duplicate_request before insert on public.external_meal_plans
for each row execute function public.external_meal_reject_duplicate_request();
revoke all on function public.external_meal_reject_duplicate_request() from public, anon;

create or replace function public.external_meal_plan_before_update()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.id is distinct from old.id or new.user_id is distinct from old.user_id
    or new.source is distinct from old.source or new.external_request_id is distinct from old.external_request_id
    or new.created_at is distinct from old.created_at then
    raise exception 'External meal identity and provenance cannot be changed' using errcode = '23514';
  end if;
  new.updated_at := clock_timestamp();
  return new;
end $$;
drop trigger if exists external_meal_plan_updated_at on public.external_meal_plans;
create trigger external_meal_plan_updated_at before update on public.external_meal_plans
for each row execute function public.external_meal_plan_before_update();

alter table public.external_meal_plans enable row level security;
revoke all on public.external_meal_plans from public, anon, authenticated;
grant select, insert, update, delete on public.external_meal_plans to authenticated;
revoke all on function public.external_meal_ingredients_valid(jsonb) from public, anon;
grant execute on function public.external_meal_ingredients_valid(jsonb) to authenticated;
revoke all on function public.external_meal_plan_before_update() from public, anon;

drop policy if exists external_meals_select_own on public.external_meal_plans;
create policy external_meals_select_own on public.external_meal_plans for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists external_meals_insert_own on public.external_meal_plans;
create policy external_meals_insert_own on public.external_meal_plans for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists external_meals_update_own on public.external_meal_plans;
create policy external_meals_update_own on public.external_meal_plans for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists external_meals_delete_own on public.external_meal_plans;
create policy external_meals_delete_own on public.external_meal_plans for delete to authenticated using ((select auth.uid()) = user_id);

notify pgrst, 'reload schema';
commit;

-- Duplicate deliveries MUST use INSERT, never UPSERT/ON CONFLICT DO UPDATE.
-- A durable processed-command ledger (including deleted meals) belongs to the
-- next server integration stage; this table alone is not that ledger.
