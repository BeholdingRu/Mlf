-- Owner runs manually; old records remain false, no historical nutrition changes.
begin;
alter table public.daily_food_logs
  add column if not exists nutrition_is_snapshot boolean not null default false;
notify pgrst, 'reload schema';
commit;
