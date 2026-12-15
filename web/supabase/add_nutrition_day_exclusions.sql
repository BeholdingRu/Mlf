-- Only the exception is stored. Food, weight and the original task result stay intact.
begin;

create table if not exists public.nutrition_day_exclusions (
  user_id uuid not null references public.profiles (id) on delete cascade,
  logged_on date not null check (isfinite(logged_on)),
  primary key (user_id, logged_on)
);

alter table public.nutrition_day_exclusions enable row level security;
revoke all on public.nutrition_day_exclusions from public, anon, authenticated;
grant select, insert, delete on public.nutrition_day_exclusions to authenticated;

drop policy if exists nutrition_day_exclusions_own on public.nutrition_day_exclusions;
create policy nutrition_day_exclusions_own on public.nutrition_day_exclusions
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and logged_on <= (
      select timezone(coalesce(nullif(p.time_zone, ''), 'Europe/Moscow'), now())::date
      from public.profiles p where p.id = (select auth.uid())
    )
  );

notify pgrst, 'reload schema';
commit;
