-- MLF: run this in the Supabase SQL editor (once per project).

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  weight_enabled boolean not null default false,
  target_weight numeric(6, 1),
  desired_weight numeric(6, 1),
  weight_started_on date,
  daily_calories_norm numeric(6, 1),
  calorie_adaptation_enabled boolean not null default false,
  calorie_adaptation_baseline_weight numeric(6, 1)
    check (calorie_adaptation_baseline_weight > 0),
  calorie_adaptation_baseline_on date,
  theme text not null default 'dark-gruvbox',
  interface_style text not null default 'style-1'
    check (interface_style in ('default', 'style-1', 'style-2')),
  font_scale numeric(3, 2) not null default 1 check (font_scale in (0.9, 1, 1.1, 1.2)),
  time_zone text not null default 'Europe/Moscow',
  city_name text not null default 'Москва',
  city_latitude numeric(7, 4) not null default 55.7558,
  city_longitude numeric(7, 4) not null default 37.6173,
  shabbat_enabled boolean not null default false,
  shabbat_theme text not null default 'shabbat-soft',
  annual_cycle_enabled boolean not null default false,
  last_bible_book_order smallint check (last_bible_book_order between 1 and 66),
  last_bible_chapter smallint check (last_bible_chapter >= 1),
  bible_chapter_positions jsonb not null default '{}'::jsonb
    check (jsonb_typeof(bible_chapter_positions) = 'object'),
  bible_bookmark_color_labels jsonb not null default '{}'::jsonb
    check (jsonb_typeof(bible_bookmark_color_labels) = 'object'),
  diary_statistics_targets jsonb not null default '{}'::jsonb
    check (jsonb_typeof(diary_statistics_targets) = 'object'),
  negative_habits_pin text check (negative_habits_pin ~ '^[0-9]{4}$'),
  negative_habits_pin_required boolean not null default true,
  daily_task_order uuid[] default null,
  created_at timestamptz not null default now()
);

alter table public.profiles
  add column if not exists daily_task_order uuid[] default null;

create table if not exists public.calorie_norm_history (
  user_id uuid not null references public.profiles (id) on delete cascade,
  effective_on date not null,
  daily_calories_norm numeric(6, 1),
  daily_calories_norm_override numeric(6, 1),
  calorie_adaptation_enabled boolean not null default false,
  calorie_adaptation_baseline_weight numeric(6, 1),
  calorie_adaptation_baseline_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, effective_on),
  check (daily_calories_norm is null or daily_calories_norm > 0),
  check (
    calorie_adaptation_baseline_weight is null
    or calorie_adaptation_baseline_weight > 0
  )
);

alter table public.calorie_norm_history
  add column if not exists daily_calories_norm_override numeric(6, 1);

alter table public.calorie_norm_history
  drop constraint if exists calorie_norm_history_daily_calories_norm_override_check;
alter table public.calorie_norm_history
  add constraint calorie_norm_history_daily_calories_norm_override_check
  check (daily_calories_norm_override is null or daily_calories_norm_override > 0);

create or replace function public.profile_local_date(
  selected_time_zone text,
  selected_instant timestamptz default now()
)
returns date
language plpgsql
stable
security invoker
set search_path = public
as $$
begin
  return timezone(
    coalesce(nullif(selected_time_zone, ''), 'Europe/Moscow'),
    selected_instant
  )::date;
exception
  when invalid_parameter_value then
    return timezone('Europe/Moscow', selected_instant)::date;
end;
$$;

create or replace function public.record_calorie_norm_history()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  selected_time_zone text;
  effective_date date;
begin
  selected_time_zone := new.time_zone;
  effective_date := public.profile_local_date(selected_time_zone, now());

  insert into public.calorie_norm_history (
    user_id,
    effective_on,
    daily_calories_norm,
    daily_calories_norm_override,
    calorie_adaptation_enabled,
    calorie_adaptation_baseline_weight,
    calorie_adaptation_baseline_on,
    updated_at
  )
  values (
    new.id,
    effective_date,
    new.daily_calories_norm,
    null,
    new.calorie_adaptation_enabled,
    new.calorie_adaptation_baseline_weight,
    new.calorie_adaptation_baseline_on,
    now()
  )
  on conflict (user_id, effective_on) do update
  set
    daily_calories_norm = excluded.daily_calories_norm,
    daily_calories_norm_override = null,
    calorie_adaptation_enabled = excluded.calorie_adaptation_enabled,
    calorie_adaptation_baseline_weight = excluded.calorie_adaptation_baseline_weight,
    calorie_adaptation_baseline_on = excluded.calorie_adaptation_baseline_on,
    updated_at = now();

  return new;
end;
$$;

drop trigger if exists record_calorie_norm_history_after_change on public.profiles;
create trigger record_calorie_norm_history_after_change
  after update of
    daily_calories_norm,
    calorie_adaptation_enabled,
    calorie_adaptation_baseline_weight,
    calorie_adaptation_baseline_on
  on public.profiles
  for each row execute function public.record_calorie_norm_history();

insert into public.calorie_norm_history (
  user_id,
  effective_on,
  daily_calories_norm,
  calorie_adaptation_enabled,
  calorie_adaptation_baseline_weight,
  calorie_adaptation_baseline_on
)
select
  profile.id,
  coalesce(
    profile.calorie_adaptation_baseline_on,
    public.profile_local_date(profile.time_zone, now())
  ),
  profile.daily_calories_norm,
  profile.calorie_adaptation_enabled,
  profile.calorie_adaptation_baseline_weight,
  profile.calorie_adaptation_baseline_on
from public.profiles as profile
where profile.daily_calories_norm is not null
on conflict (user_id, effective_on) do nothing;

create table if not exists public.user_roles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role = 'admin'),
  created_at timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.user_roles
    where user_id = auth.uid()
      and role = 'admin'
  );
$$;

insert into public.user_roles (user_id, role)
select id, 'admin'
from auth.users
where email = 'nick-p-89@mail.ru'
on conflict (user_id) do update set role = excluded.role;

alter table public.profiles
  add column if not exists theme text not null default 'dark-gruvbox';

alter table public.profiles
  alter column theme set default 'dark-gruvbox';

alter table public.profiles
  add column if not exists interface_style text not null default 'style-1';

alter table public.profiles
  alter column interface_style set default 'style-1';

alter table public.profiles
  drop constraint if exists profiles_interface_style_check;
alter table public.profiles
  add constraint profiles_interface_style_check
  check (interface_style in ('default', 'style-1', 'style-2'));

alter table public.profiles
  add column if not exists font_scale numeric(3, 2) not null default 1
  check (font_scale in (0.9, 1, 1.1, 1.2));

alter table public.profiles
  add column if not exists time_zone text default 'Europe/Moscow',
  add column if not exists city_name text default 'Москва',
  add column if not exists city_latitude numeric(7, 4) default 55.7558,
  add column if not exists city_longitude numeric(7, 4) default 37.6173,
  add column if not exists shabbat_enabled boolean not null default false,
  add column if not exists shabbat_theme text not null default 'shabbat-soft',
  add column if not exists annual_cycle_enabled boolean not null default false,
  add column if not exists last_bible_book_order smallint check (last_bible_book_order between 1 and 66),
  add column if not exists last_bible_chapter smallint check (last_bible_chapter >= 1),
  add column if not exists bible_chapter_positions jsonb not null default '{}'::jsonb
    check (jsonb_typeof(bible_chapter_positions) = 'object'),
  add column if not exists diary_statistics_targets jsonb not null default '{}'::jsonb
    check (jsonb_typeof(diary_statistics_targets) = 'object');

alter table public.profiles
  alter column time_zone set default 'Europe/Moscow',
  alter column city_name set default 'Москва',
  alter column city_latitude set default 55.7558,
  alter column city_longitude set default 37.6173,
  alter column shabbat_theme set default 'shabbat-soft';

create or replace function public.apply_profile_time_zone_location()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  new.time_zone := coalesce(nullif(new.time_zone, ''), 'Europe/Moscow');

  case new.time_zone
    when 'Europe/Kaliningrad' then
      new.city_name := 'Калининград';
      new.city_latitude := 54.7104;
      new.city_longitude := 20.4522;
    when 'Europe/Moscow' then
      new.city_name := 'Москва';
      new.city_latitude := 55.7558;
      new.city_longitude := 37.6173;
    when 'Europe/Samara' then
      new.city_name := 'Самара';
      new.city_latitude := 53.1959;
      new.city_longitude := 50.1002;
    when 'Asia/Yekaterinburg' then
      new.city_name := 'Екатеринбург';
      new.city_latitude := 56.8389;
      new.city_longitude := 60.6057;
    when 'Asia/Omsk' then
      new.city_name := 'Омск';
      new.city_latitude := 54.9885;
      new.city_longitude := 73.3242;
    when 'Asia/Krasnoyarsk' then
      new.city_name := 'Красноярск';
      new.city_latitude := 56.0153;
      new.city_longitude := 92.8932;
    when 'Asia/Irkutsk' then
      new.city_name := 'Иркутск';
      new.city_latitude := 52.2864;
      new.city_longitude := 104.3050;
    when 'Asia/Yakutsk' then
      new.city_name := 'Якутск';
      new.city_latitude := 62.0355;
      new.city_longitude := 129.6755;
    when 'Asia/Vladivostok' then
      new.city_name := 'Владивосток';
      new.city_latitude := 43.1155;
      new.city_longitude := 131.8855;
    when 'Asia/Magadan' then
      new.city_name := 'Магадан';
      new.city_latitude := 59.5612;
      new.city_longitude := 150.8301;
    when 'Asia/Kamchatka' then
      new.city_name := 'Петропавловск-Камчатский';
      new.city_latitude := 53.0370;
      new.city_longitude := 158.6559;
    else
      new.time_zone := 'Europe/Moscow';
      new.city_name := 'Москва';
      new.city_latitude := 55.7558;
      new.city_longitude := 37.6173;
  end case;

  return new;
end;
$$;

drop trigger if exists apply_profile_time_zone_location_before_write on public.profiles;
create trigger apply_profile_time_zone_location_before_write
  before insert or update on public.profiles
  for each row execute function public.apply_profile_time_zone_location();

update public.profiles
set time_zone = coalesce(nullif(time_zone, ''), 'Europe/Moscow');

alter table public.profiles
  alter column time_zone set not null,
  alter column city_name set not null,
  alter column city_latitude set not null,
  alter column city_longitude set not null;

alter table public.profiles
  drop constraint if exists profiles_time_zone_check;
alter table public.profiles
  add constraint profiles_time_zone_check
  check (time_zone in (
    'Europe/Kaliningrad',
    'Europe/Moscow',
    'Europe/Samara',
    'Asia/Yekaterinburg',
    'Asia/Omsk',
    'Asia/Krasnoyarsk',
    'Asia/Irkutsk',
    'Asia/Yakutsk',
    'Asia/Vladivostok',
    'Asia/Magadan',
    'Asia/Kamchatka'
  ));

revoke all on function public.apply_profile_time_zone_location() from public, anon, authenticated;

update public.profiles
set bible_chapter_positions = bible_chapter_positions || jsonb_build_object(
  last_bible_book_order::text,
  last_bible_chapter
)
where last_bible_book_order is not null
  and last_bible_chapter is not null;

create or replace function public.save_bible_reading_position(
  p_book_order smallint,
  p_chapter smallint
)
returns public.profiles
language plpgsql
security invoker
set search_path = public
as $$
declare
  current_user_id uuid := auth.uid();
  updated_profile public.profiles%rowtype;
begin
  if current_user_id is null then
    raise exception 'Authentication required';
  end if;
  if p_book_order not between 1 and 66 or p_chapter < 1 then
    raise exception 'Invalid Bible chapter';
  end if;

  update public.profiles as profiles
  set
    last_bible_book_order = p_book_order,
    last_bible_chapter = p_chapter,
    bible_chapter_positions = jsonb_set(
      coalesce(profiles.bible_chapter_positions, '{}'::jsonb),
      array[p_book_order::text],
      to_jsonb(p_chapter),
      true
    )
  where profiles.id = current_user_id
  returning profiles.* into updated_profile;

  if not found then
    raise exception 'Profile not found';
  end if;

  return updated_profile;
end;
$$;

revoke all on function public.save_bible_reading_position(smallint, smallint) from public;
grant execute on function public.save_bible_reading_position(smallint, smallint) to authenticated;

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  title text not null,
  separator_style text,
  task_kind text,
  bible_daily_chapter_target integer,
  habit_days integer not null default 21 check (habit_days >= 1),
  sort_order integer not null default 0,
  withdrawal_syndrome boolean not null default false,
  inverted_logic boolean not null default false,
  inverted_logic_history jsonb not null default '[]'::jsonb,
  countdown_enabled boolean not null default false,
  withdrawal_started_on date,
  withdrawal_restart_on date,
  created_at timestamptz not null default now()
);

alter table public.tasks
  add column if not exists task_kind text,
  add column if not exists separator_style text,
  add column if not exists bible_daily_chapter_target integer,
  add column if not exists withdrawal_syndrome boolean not null default false,
  add column if not exists inverted_logic boolean not null default false,
  add column if not exists inverted_logic_history jsonb not null default '[]'::jsonb,
  add column if not exists countdown_enabled boolean not null default false,
  add column if not exists withdrawal_started_on date,
  add column if not exists withdrawal_restart_on date;

-- Negative-habit reset history (same as add_withdrawal_restart_history.sql).
-- Owner applies manually in Supabase SQL Editor. Do not rerun schema.sql.
-- Historical reset dates were overwritten by old versions and cannot be restored.
begin;

alter table public.tasks
  add column if not exists withdrawal_restart_history jsonb not null default '[]'::jsonb;

alter table public.tasks drop constraint if exists tasks_withdrawal_restart_history_check;
alter table public.tasks add constraint tasks_withdrawal_restart_history_check
  check (pg_catalog.jsonb_typeof(withdrawal_restart_history) = 'array');

create or replace function public.maintain_task_withdrawal_restart_history()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.withdrawal_restart_history := '[]'::jsonb;
    return new;
  end if;

  -- History is server-maintained. A stale client cannot erase or replace it.
  new.withdrawal_restart_history := old.withdrawal_restart_history;
  if not new.withdrawal_syndrome or new.withdrawal_restart_on is not distinct from old.withdrawal_restart_on then
    return new;
  end if;

  if new.withdrawal_restart_on is null
    or (old.withdrawal_restart_on is not null and new.withdrawal_restart_on < old.withdrawal_restart_on) then
    raise exception 'Reset date cannot move backwards' using errcode = '23514';
  end if;

  if pg_catalog.jsonb_array_length(new.withdrawal_restart_history) = 0 and old.withdrawal_restart_on is not null then
    new.withdrawal_restart_history := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'reset_on', pg_catalog.to_char(old.withdrawal_restart_on - 1, 'YYYY-MM-DD'), 'legacy', true
    ));
  end if;

  -- Existing phases start tomorrow. Their reset was pressed the day before.
  new.withdrawal_restart_history := new.withdrawal_restart_history || pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('reset_on', pg_catalog.to_char(new.withdrawal_restart_on - 1, 'YYYY-MM-DD'))
  );
  return new;
end $$;

alter function public.maintain_task_withdrawal_restart_history() owner to postgres;
revoke all on function public.maintain_task_withdrawal_restart_history() from public, anon, authenticated, service_role;
drop trigger if exists maintain_task_withdrawal_restart_history on public.tasks;
create trigger maintain_task_withdrawal_restart_history
before insert or update on public.tasks
for each row execute function public.maintain_task_withdrawal_restart_history();

notify pgrst, 'reload schema';
commit;

alter table public.tasks
  drop constraint if exists tasks_task_kind_check;
alter table public.tasks
  add constraint tasks_task_kind_check
  check (task_kind is null or task_kind in ('nutrition', 'bible_reading'));

alter table public.tasks
  drop constraint if exists tasks_bible_daily_chapter_target_check;
alter table public.tasks
  add constraint tasks_bible_daily_chapter_target_check
  check (bible_daily_chapter_target is null or bible_daily_chapter_target >= 1);

update public.tasks
set
  task_kind = null,
  bible_daily_chapter_target = null
where withdrawal_syndrome = true
  and task_kind is not null;

alter table public.tasks
  drop constraint if exists tasks_default_kind_regular_check;
alter table public.tasks
  add constraint tasks_default_kind_regular_check
  check (not withdrawal_syndrome or task_kind is null);

with nutrition_candidates as (
  select
    task.id,
    row_number() over (
      partition by task.user_id
      order by task.sort_order, task.created_at, task.id
    ) as candidate_number
  from public.tasks as task
  where task.task_kind is null
    and task.withdrawal_syndrome = false
    and lower(regexp_replace(btrim(task.title), '\s*:\s*', ':', 'g')) = 'телостроительство:питание'
    and not exists (
      select 1
      from public.tasks as linked_task
      where linked_task.user_id = task.user_id
        and linked_task.task_kind = 'nutrition'
    )
)
update public.tasks as task
set task_kind = 'nutrition'
from nutrition_candidates as candidate
where candidate.id = task.id
  and candidate.candidate_number = 1;

with bible_candidates as (
  select
    task.id,
    row_number() over (
      partition by task.user_id
      order by task.sort_order, task.created_at, task.id
    ) as candidate_number
  from public.tasks as task
  where task.task_kind is null
    and task.withdrawal_syndrome = false
    and regexp_replace(lower(btrim(task.title)), '\s+', ' ', 'g')
      ~ '^(чтение библии|чтение бибили)($|[[:space:]]|:|—|-)'
    and not exists (
      select 1
      from public.tasks as linked_task
      where linked_task.user_id = task.user_id
        and linked_task.task_kind = 'bible_reading'
    )
)
update public.tasks as task
set
  task_kind = 'bible_reading',
  bible_daily_chapter_target = coalesce(task.bible_daily_chapter_target, 5)
from bible_candidates as candidate
where candidate.id = task.id
  and candidate.candidate_number = 1;

update public.tasks
set bible_daily_chapter_target = 5
where task_kind = 'bible_reading'
  and bible_daily_chapter_target is null;

-- Built-in tasks always use regular completion semantics. Temporarily suspend
-- the same-day edit guard while converting an older matching inverted task;
-- the history trigger remains active and records the switch for statistics.
do $$
declare
  logic_guard_state text;
begin
  select trigger_row.tgenabled
  into logic_guard_state
  from pg_trigger as trigger_row
  where trigger_row.tgrelid = 'public.tasks'::regclass
    and trigger_row.tgname = 'prevent_marked_inverted_task_logic_change'
    and not trigger_row.tgisinternal;

  if logic_guard_state is not null and logic_guard_state <> 'D' then
    alter table public.tasks disable trigger prevent_marked_inverted_task_logic_change;
  end if;

  begin
    update public.tasks
    set inverted_logic = false
    where task_kind in ('nutrition', 'bible_reading')
      and inverted_logic = true;
  exception
    when others then
      case logic_guard_state
        when 'A' then alter table public.tasks enable always trigger prevent_marked_inverted_task_logic_change;
        when 'R' then alter table public.tasks enable replica trigger prevent_marked_inverted_task_logic_change;
        when 'O' then alter table public.tasks enable trigger prevent_marked_inverted_task_logic_change;
        else null;
      end case;
      raise;
  end;

  case logic_guard_state
    when 'A' then alter table public.tasks enable always trigger prevent_marked_inverted_task_logic_change;
    when 'R' then alter table public.tasks enable replica trigger prevent_marked_inverted_task_logic_change;
    when 'O' then alter table public.tasks enable trigger prevent_marked_inverted_task_logic_change;
    else null;
  end case;
end;
$$;

alter table public.tasks
  drop constraint if exists tasks_default_kind_inverted_logic_check;
alter table public.tasks
  add constraint tasks_default_kind_inverted_logic_check
  check (task_kind is null or inverted_logic = false);

create unique index if not exists tasks_user_task_kind_unique
  on public.tasks (user_id, task_kind)
  where task_kind is not null;

update public.tasks
set inverted_logic = false
where withdrawal_syndrome = true
  and inverted_logic = true;

alter table public.tasks
  drop constraint if exists tasks_withdrawal_inverted_logic_check;
alter table public.tasks
  add constraint tasks_withdrawal_inverted_logic_check
  check (not (withdrawal_syndrome and inverted_logic));

update public.tasks
set inverted_logic_history = '[]'::jsonb
where inverted_logic_history is null;

alter table public.tasks
  drop constraint if exists tasks_inverted_logic_history_check;
alter table public.tasks
  add constraint tasks_inverted_logic_history_check
  check (jsonb_typeof(inverted_logic_history) = 'array');

create table if not exists public.task_completions (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  completed_on date not null,
  progress_neutral boolean not null default false,
  unique (task_id, completed_on)
);

drop trigger if exists maintain_task_inverted_logic_history on public.tasks;

update public.tasks as task
set inverted_logic_history = jsonb_build_array(
  jsonb_build_object(
    'effective_on', timezone(
      coalesce(nullif(profile.time_zone, ''), 'Europe/Moscow'),
      now()
    )::date,
    'inverted_logic', true
  )
)
from public.profiles as profile
where profile.id = task.user_id
  and task.inverted_logic = true
  and jsonb_array_length(task.inverted_logic_history) = 0;

create or replace function public.maintain_task_inverted_logic_history()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  selected_time_zone text;
  effective_date date;
  retained_history jsonb;
begin
  select coalesce(nullif(profile.time_zone, ''), 'Europe/Moscow')
  into selected_time_zone
  from public.profiles as profile
  where profile.id = new.user_id;

  selected_time_zone := coalesce(selected_time_zone, 'Europe/Moscow');

  if tg_op = 'INSERT' then
    new.inverted_logic_history := '[]'::jsonb;

    if new.inverted_logic then
      begin
        effective_date := timezone(selected_time_zone, coalesce(new.created_at, now()))::date;
      exception
        when invalid_parameter_value then
          effective_date := timezone('Europe/Moscow', coalesce(new.created_at, now()))::date;
      end;

      new.inverted_logic_history := jsonb_build_array(
        jsonb_build_object(
          'effective_on', effective_date,
          'inverted_logic', true
        )
      );
    end if;

    return new;
  end if;

  new.inverted_logic_history := coalesce(old.inverted_logic_history, '[]'::jsonb);
  if new.inverted_logic is not distinct from old.inverted_logic then
    return new;
  end if;

  begin
    effective_date := timezone(selected_time_zone, now())::date;
  exception
    when invalid_parameter_value then
      effective_date := timezone('Europe/Moscow', now())::date;
  end;

  select coalesce(
    jsonb_agg(history_entry.value order by history_entry.position),
    '[]'::jsonb
  )
  into retained_history
  from jsonb_array_elements(new.inverted_logic_history)
    with ordinality as history_entry(value, position)
  where history_entry.value ->> 'effective_on' <> effective_date::text;

  new.inverted_logic_history := retained_history || jsonb_build_array(
    jsonb_build_object(
      'effective_on', effective_date,
      'inverted_logic', new.inverted_logic
    )
  );

  return new;
end;
$$;

drop trigger if exists maintain_task_inverted_logic_history on public.tasks;
create trigger maintain_task_inverted_logic_history
before insert or update on public.tasks
for each row
execute function public.maintain_task_inverted_logic_history();

create or replace function public.prevent_marked_inverted_task_logic_change()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  selected_time_zone text;
  user_today date;
begin
  if new.inverted_logic is distinct from old.inverted_logic then
    select coalesce(nullif(profile.time_zone, ''), 'Europe/Moscow')
    into selected_time_zone
    from public.profiles as profile
    where profile.id = old.user_id;

    begin
      user_today := timezone(coalesce(selected_time_zone, 'Europe/Moscow'), now())::date;
    exception
      when invalid_parameter_value then
        user_today := timezone('Europe/Moscow', now())::date;
    end;

    if exists (
      select 1
      from public.task_completions as completion
      where completion.task_id = old.id
        and completion.completed_on = user_today
    ) then
      raise exception 'Инверсию логики нельзя изменить после отметки задачи за сегодня';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists prevent_marked_inverted_task_logic_change on public.tasks;
create trigger prevent_marked_inverted_task_logic_change
before update of inverted_logic on public.tasks
for each row
execute function public.prevent_marked_inverted_task_logic_change();

-- A countdown can be selected only for a regular task. Older rows are
-- normalized before constraints are restored so rerunning the schema is safe.
update public.tasks
set countdown_enabled = false
where countdown_enabled
  and (
    withdrawal_syndrome
    or inverted_logic
    or task_kind is not null
    or lower(regexp_replace(btrim(title), '\s*:\s*', ':', 'g')) = 'телостроительство:питание'
    or regexp_replace(lower(btrim(title)), '\s+', ' ', 'g')
      ~ '^(чтение библии|чтение бибили)($|[[:space:]]|:|—|-)'
  );

alter table public.tasks
  drop constraint if exists tasks_countdown_regular_check;
alter table public.tasks
  add constraint tasks_countdown_regular_check
  check (
    not countdown_enabled
    or (
      withdrawal_syndrome = false
      and inverted_logic = false
      and task_kind is null
      and lower(regexp_replace(btrim(title), '\s*:\s*', ':', 'g')) <> 'телостроительство:питание'
      and regexp_replace(lower(btrim(title)), '\s+', ' ', 'g')
        !~ '^(чтение библии|чтение бибили)($|[[:space:]]|:|—|-)'
    )
  );

create or replace function public.prevent_task_countdown_change()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.countdown_enabled is distinct from old.countdown_enabled then
    raise exception 'Режим обратного отсчёта можно выбрать только при создании задачи';
  end if;

  return new;
end;
$$;

drop trigger if exists prevent_task_countdown_change on public.tasks;
create trigger prevent_task_countdown_change
before update on public.tasks
for each row
execute function public.prevent_task_countdown_change();

-- Task separators share the tasks table and are created/removed atomically with their order.
create unique index if not exists tasks_user_separator_title_unique
  on public.tasks (user_id, title)
  where title ~ '^__mlf_task_separator_[1-5]__$';

alter table public.tasks
  drop constraint if exists tasks_separator_shape_check;
alter table public.tasks
  add constraint tasks_separator_shape_check
  check (
    lower(btrim(title)) !~ '^__mlf_task_separator_'
    or (
      title ~ '^__mlf_task_separator_[1-5]__$'
      and task_kind is null
      and bible_daily_chapter_target is null
      and habit_days = 1
      and inverted_logic = false
      and inverted_logic_history = '[]'::jsonb
      and countdown_enabled = false
      and withdrawal_started_on is null
      and withdrawal_restart_on is null
    )
  );

alter table public.tasks
  drop constraint if exists tasks_separator_style_check;
alter table public.tasks
  add constraint tasks_separator_style_check
  check (
    separator_style is null
    or (
      title ~ '^__mlf_task_separator_[1-5]__$'
      and separator_style in (
        'line', 'wave', 'snake', 'zigzag', 'dots',
        'dashes', 'double', 'diamonds', 'braid', 'fade'
      )
    )
  );

create or replace function public.prevent_task_separator_update()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if old.title ~ '^__mlf_task_separator_[1-5]__$' then
    if (to_jsonb(new) - 'separator_style') is distinct from (to_jsonb(old) - 'separator_style') then
      raise exception 'Разделитель нельзя редактировать как обычную задачу';
    end if;
  elsif lower(btrim(new.title)) ~ '^__mlf_task_separator_'
    and to_jsonb(new) is distinct from to_jsonb(old) then
    raise exception 'Разделитель нельзя редактировать как обычную задачу';
  end if;
  return new;
end;
$$;

drop trigger if exists prevent_task_separator_update on public.tasks;
create trigger prevent_task_separator_update
before update on public.tasks
for each row
execute function public.prevent_task_separator_update();

create or replace function public.prevent_task_separator_completion()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if exists (
    select 1
    from public.tasks as task
    where task.id = new.task_id
      and task.title ~ '^__mlf_task_separator_[1-5]__$'
  ) then
    raise exception 'Разделители не имеют отметок выполнения';
  end if;
  return new;
end;
$$;

drop trigger if exists prevent_task_separator_completion on public.task_completions;
create trigger prevent_task_separator_completion
before insert or update on public.task_completions
for each row
execute function public.prevent_task_separator_completion();

create or replace function public.create_task_separator(
  anchor_task_id uuid,
  ordered_task_ids uuid[]
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  current_user_id uuid := auth.uid();
  anchor_task public.tasks%rowtype;
  created_separator public.tasks%rowtype;
  separator_number integer;
  next_sort_order integer;
  current_order uuid[];
  missing_task_ids uuid[];
  next_order uuid[];
  anchor_position integer;
begin
  if current_user_id is null then
    raise exception 'Пользователь не авторизован';
  end if;

  -- Serialize separator mutations for one user, including slot allocation.
  perform 1
  from public.profiles as profile
  where profile.id = current_user_id
  for update;
  if not found then
    raise exception 'Профиль не найден';
  end if;

  select task.*
  into anchor_task
  from public.tasks as task
  where task.id = anchor_task_id
    and task.user_id = current_user_id
    and task.title !~ '^__mlf_task_separator_[1-5]__$'
  for share;
  if not found then
    raise exception 'Добавьте хотя бы одну задачу для создания разделителя';
  end if;

  select available.number
  into separator_number
  from generate_series(1, 5) as available(number)
  where not exists (
    select 1
    from public.tasks as task
    where task.user_id = current_user_id
      and task.title = '__mlf_task_separator_' || available.number::text || '__'
  )
  order by available.number
  limit 1;
  if separator_number is null then
    raise exception 'Можно добавить не больше пяти разделителей';
  end if;

  if exists (
    select 1
    from unnest(coalesce(ordered_task_ids, '{}'::uuid[])) as requested(task_id)
    where requested.task_id is null
      or not exists (
        select 1
        from public.tasks as task
        where task.id = requested.task_id
          and task.user_id = current_user_id
      )
  ) then
    raise exception 'Список задач изменился. Обновите страницу и попробуйте ещё раз';
  end if;

  select coalesce(array_agg(requested.task_id order by requested.first_position), '{}'::uuid[])
  into current_order
  from (
    select item.task_id, min(item.position) as first_position
    from unnest(coalesce(ordered_task_ids, '{}'::uuid[]))
      with ordinality as item(task_id, position)
    group by item.task_id
  ) as requested;

  -- Keep rows created by another tab after this client's list was loaded.
  select coalesce(
    array_agg(task.id order by task.withdrawal_syndrome, task.sort_order, task.created_at, task.id),
    '{}'::uuid[]
  )
  into missing_task_ids
  from public.tasks as task
  where task.user_id = current_user_id
    and not (task.id = any(current_order));

  current_order := current_order || missing_task_ids;
  anchor_position := array_position(current_order, anchor_task_id);

  select coalesce(max(task.sort_order), -1) + 1
  into next_sort_order
  from public.tasks as task
  where task.user_id = current_user_id;

  insert into public.tasks (
    user_id,
    title,
    task_kind,
    habit_days,
    sort_order,
    withdrawal_syndrome,
    inverted_logic,
    countdown_enabled
  )
  values (
    current_user_id,
    '__mlf_task_separator_' || separator_number::text || '__',
    null,
    1,
    next_sort_order,
    anchor_task.withdrawal_syndrome,
    false,
    false
  )
  returning * into created_separator;

  next_order := current_order[1:anchor_position]
    || array[created_separator.id]
    || coalesce(current_order[anchor_position + 1:cardinality(current_order)], '{}'::uuid[]);

  update public.profiles as profile
  set daily_task_order = next_order
  where profile.id = current_user_id;

  return jsonb_build_object(
    'task', to_jsonb(created_separator),
    'daily_task_order', to_jsonb(next_order)
  );
end;
$$;

create or replace function public.delete_task_separator(separator_task_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  current_user_id uuid := auth.uid();
  next_order uuid[];
begin
  if current_user_id is null then
    raise exception 'Пользователь не авторизован';
  end if;

  perform 1
  from public.profiles as profile
  where profile.id = current_user_id
  for update;
  if not found then
    raise exception 'Профиль не найден';
  end if;

  perform 1
  from public.tasks as task
  where task.id = separator_task_id
    and task.user_id = current_user_id
    and task.title ~ '^__mlf_task_separator_[1-5]__$'
  for update;
  if not found then
    raise exception 'Разделитель не найден';
  end if;

  delete from public.tasks as task
  where task.id = separator_task_id
    and task.user_id = current_user_id;

  update public.profiles as profile
  set daily_task_order = array_remove(profile.daily_task_order, separator_task_id)
  where profile.id = current_user_id
  returning profile.daily_task_order into next_order;

  return jsonb_build_object('daily_task_order', to_jsonb(next_order));
end;
$$;

revoke all on function public.create_task_separator(uuid, uuid[]) from public;
revoke all on function public.delete_task_separator(uuid) from public;
grant execute on function public.create_task_separator(uuid, uuid[]) to authenticated;
grant execute on function public.delete_task_separator(uuid) to authenticated;

create or replace function public.set_task_separator_style(
  separator_task_id uuid,
  visual_style text
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  current_user_id uuid := auth.uid();
  updated_separator public.tasks%rowtype;
begin
  if current_user_id is null then
    raise exception 'Пользователь не авторизован';
  end if;

  if visual_style is null or visual_style not in (
    'line', 'wave', 'snake', 'zigzag', 'dots',
    'dashes', 'double', 'diamonds', 'braid', 'fade'
  ) then
    raise exception 'Выберите доступный вид разделителя';
  end if;

  update public.tasks as task
  set separator_style = visual_style
  where task.id = separator_task_id
    and task.user_id = current_user_id
    and task.title ~ '^__mlf_task_separator_[1-5]__$'
  returning task.* into updated_separator;

  if not found then
    raise exception 'Разделитель не найден';
  end if;

  return to_jsonb(updated_separator);
end;
$$;

revoke all on function public.set_task_separator_style(uuid, text) from public;
grant execute on function public.set_task_separator_style(uuid, text) to authenticated;

create table if not exists public.weight_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  value numeric(6, 1) not null,
  logged_on date not null,
  unique (user_id, logged_on)
);

create table if not exists public.path_day_confirmations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  cycle_started_on date not null,
  day text not null check (day in ('saturday', 'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday')),
  created_at timestamptz not null default now(),
  unique (user_id, cycle_started_on, day)
);

create table if not exists public.course_lesson_completions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  course_id text not null,
  lesson_number integer not null check (lesson_number > 0),
  created_at timestamptz not null default now(),
  unique (user_id, course_id, lesson_number)
);

create table if not exists public.mindfulness_categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 80),
  created_at timestamptz not null default now(),
  unique (user_id, name)
);

create table if not exists public.mindfulness_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  category_id uuid not null references public.mindfulness_categories (id) on delete restrict,
  title text not null check (char_length(trim(title)) between 1 and 160),
  content text not null check (char_length(trim(content)) between 1 and 7000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.bible_bookmarks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  book_order smallint not null check (book_order between 1 and 66),
  chapter smallint not null check (chapter > 0),
  verse smallint not null check (verse > 0),
  title text not null check (char_length(trim(title)) between 1 and 160),
  color text not null default '#fff2a8' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  created_at timestamptz not null default now(),
  unique (user_id, book_order, chapter, verse)
);

create table if not exists public.daily_food_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  logged_on date not null,
  product_name text not null,
  weight_grams numeric(8, 1) not null check (weight_grams > 0),
  calories_per_100g numeric(6, 2) not null check (calories_per_100g > 0),
  proteins_per_100g numeric(6, 2) not null default 0 check (proteins_per_100g >= 0),
  fats_per_100g numeric(6, 2) not null default 0 check (fats_per_100g >= 0),
  carbohydrates_per_100g numeric(6, 2) not null default 0 check (carbohydrates_per_100g >= 0),
  created_at timestamptz not null default now()
);

-- Diary day exclusions (same as add_nutrition_day_exclusions.sql).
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

create table if not exists public.saved_products (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(trim(name)) > 0),
  calories_per_100g numeric(6, 2) not null check (calories_per_100g > 0),
  proteins_per_100g numeric(6, 2) not null default 0 check (proteins_per_100g >= 0),
  fats_per_100g numeric(6, 2) not null default 0 check (fats_per_100g >= 0),
  carbohydrates_per_100g numeric(6, 2) not null default 0 check (carbohydrates_per_100g >= 0),
  is_favorite boolean not null default false,
  category text not null default 'Мясо и мясные продукты' check (category in (
    'Мясо и мясные продукты', 'Рыба и морепродукты', 'Молочные продукты и яйца',
    'Овощи, зелень, грибы', 'Фрукты и ягоды', 'Крупы, макаронные изделия и мука',
    'Хлебобулочные изделия', 'Бобовые и орехи', 'Масла, жиры и соусы',
    'Готовые блюда и фастфуд', 'Напитки'
  )),
  created_at timestamptz not null default now(),
  unique (user_id, name)
);

create table if not exists public.saved_meal_filters (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (
    name = btrim(name)
    and char_length(name) between 1 and 60
    and lower(name) not in ('группы', 'без фильтра')
  ),
  sort_order smallint not null check (sort_order between 0 and 5),
  created_at timestamptz not null default now()
);

create table if not exists public.saved_meals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 120),
  items jsonb not null check (
    case
      when jsonb_typeof(items) = 'array'
        then jsonb_array_length(items) between 1 and 100
      else false
    end
  ),
  filter_id uuid references public.saved_meal_filters (id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.saved_meals
  add column if not exists filter_id uuid;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'saved_meals_filter_id_fkey'
      and conrelid = 'public.saved_meals'::regclass
  ) then
    alter table public.saved_meals
      add constraint saved_meals_filter_id_fkey
      foreign key (filter_id)
      references public.saved_meal_filters (id)
      on delete set null;
  end if;
end;
$$;

create or replace function public.validate_saved_meal_filter_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.filter_id is not null and not exists (
    select 1
    from public.saved_meal_filters as filter
    where filter.id = new.filter_id
      and filter.user_id = new.user_id
  ) then
    raise exception using
      errcode = '23514',
      message = 'Meal filter must belong to the same user';
  end if;
  return new;
end;
$$;

drop trigger if exists validate_saved_meal_filter_owner_before_write on public.saved_meals;
create trigger validate_saved_meal_filter_owner_before_write
  before insert or update of user_id, filter_id
  on public.saved_meals
  for each row execute function public.validate_saved_meal_filter_owner();

revoke all on function public.validate_saved_meal_filter_owner() from public, anon;

create table if not exists public.saved_meal_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  planned_on date not null,
  saved_meal_ids jsonb not null default '[]'::jsonb,
  product_items jsonb not null default '[]'::jsonb,
  detached_group_signature text,
  created_at timestamptz not null default now()
);

alter table public.saved_meal_plans
  add column if not exists detached_group_signature text;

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

create table if not exists public.saved_exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(trim(name)) > 0),
  category text not null check (category in ('Спина', 'Грудь', 'Плечи', 'Руки', 'Ноги', 'Кор')),
  exercise_type text not null default 'Свободные веса / в блоке'
    check (exercise_type in ('Свободные веса / в блоке', 'Собственный вес')),
  rest_timer_enabled boolean not null default true,
  double_volume boolean not null default false,
  created_at timestamptz not null default now(),
  unique (user_id, category, name)
);

create table if not exists public.scheduled_exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  planned_on date not null,
  exercise_name text not null check (char_length(trim(exercise_name)) > 0),
  category text not null check (category in ('Спина', 'Грудь', 'Плечи', 'Руки', 'Ноги', 'Кор')),
  exercise_type text not null check (exercise_type in ('Свободные веса / в блоке', 'Собственный вес')),
  rest_timer_enabled boolean not null default true,
  double_volume boolean not null default false,
  sort_order integer not null default 0 check (sort_order >= 0),
  weight_kg numeric(7, 1) check (weight_kg >= 0),
  repetitions integer check (repetitions > 0),
  sets integer check (sets > 0),
  rest_duration text check (rest_duration is null or rest_duration ~ '^\d+:[0-5][0-9]$'),
  parameters_locked boolean not null default false,
  completed boolean not null default false,
  created_at timestamptz not null default now()
);

-- Per-set workout parameters (same as add_exercise_drop_sets.sql).
-- Apply once in Supabase SQL Editor for an existing installation.
-- The new columns keep per-set parameters on the scheduled exercise.
begin;

alter table public.scheduled_exercises
  add column if not exists drop_set_enabled boolean not null default false,
  add column if not exists drop_set_parameters jsonb not null default '[]'::jsonb;

create or replace function public.validate_scheduled_exercise_drop_sets()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  item jsonb;
  first_set jsonb;
  set_weight numeric;
  set_repetitions numeric;
  parameters_changed boolean;
begin
  if tg_op = 'INSERT' then
    parameters_changed := true;
  else
    parameters_changed := new.sets is distinct from old.sets;
  end if;
  -- Existing workouts with more than eight sets can still be finished.
  if (parameters_changed or new.drop_set_enabled)
    and (new.sets < 1 or new.sets > 8) then
    raise exception 'Set count must be between 1 and 8' using errcode = '23514';
  end if;
  if pg_catalog.jsonb_typeof(new.drop_set_parameters) <> 'array' then
    raise exception 'Drop set parameters must be an array' using errcode = '23514';
  end if;
  if not new.drop_set_enabled then
    new.drop_set_parameters := '[]'::jsonb;
    return new;
  end if;
  if new.sets is null or pg_catalog.jsonb_array_length(new.drop_set_parameters) <> new.sets then
    raise exception 'Provide one parameter row per set' using errcode = '23514';
  end if;
  for item in select value from pg_catalog.jsonb_array_elements(new.drop_set_parameters) loop
    if pg_catalog.jsonb_typeof(item) <> 'object'
      or not (item ?& array['weight_kg', 'repetitions', 'rest_duration'])
      or item - array['weight_kg', 'repetitions', 'rest_duration'] <> '{}'::jsonb then
      raise exception 'Invalid drop set row' using errcode = '23514';
    end if;
    if pg_catalog.jsonb_typeof(item->'repetitions') <> 'number'
      or pg_catalog.jsonb_typeof(item->'rest_duration') <> 'string'
      or (item->>'rest_duration') !~ '^[0-9]{2}:[0-5][0-9]$' then
      raise exception 'Invalid repetitions or rest duration' using errcode = '23514';
    end if;
    set_repetitions := (item->>'repetitions')::numeric;
    if set_repetitions < 1 or set_repetitions > 2147483647 or set_repetitions <> pg_catalog.trunc(set_repetitions) then
      raise exception 'Invalid repetitions' using errcode = '23514';
    end if;
    if new.exercise_type = 'Свободные веса / в блоке' then
      if pg_catalog.jsonb_typeof(item->'weight_kg') <> 'number' then
        raise exception 'Invalid drop set weight' using errcode = '23514';
      end if;
      set_weight := (item->>'weight_kg')::numeric;
      if set_weight < 0 or set_weight > 999999.9 or set_weight <> pg_catalog.round(set_weight, 1) then
        raise exception 'Invalid drop set weight' using errcode = '23514';
      end if;
    elsif item->'weight_kg' <> 'null'::jsonb then
      raise exception 'Bodyweight sets must not have a load' using errcode = '23514';
    end if;
  end loop;
  first_set := new.drop_set_parameters->0;
  if new.weight_kg is distinct from (first_set->>'weight_kg')::numeric
    or new.repetitions is distinct from (first_set->>'repetitions')::integer
    or new.rest_duration is distinct from first_set->>'rest_duration' then
    raise exception 'Summary must match the first set' using errcode = '23514';
  end if;
  return new;
end $$;

revoke all on function public.validate_scheduled_exercise_drop_sets() from public, anon, authenticated;
drop trigger if exists validate_scheduled_exercise_drop_sets on public.scheduled_exercises;
create trigger validate_scheduled_exercise_drop_sets
  before insert or update on public.scheduled_exercises
  for each row execute function public.validate_scheduled_exercise_drop_sets();

notify pgrst, 'reload schema';
commit;

create or replace function public.sync_saved_exercise_double_volume()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.double_volume is distinct from old.double_volume then
    update public.scheduled_exercises
    set double_volume = new.double_volume
    where user_id = old.user_id
      and category = old.category
      and exercise_name = old.name;
  end if;
  return new;
end;
$$;

drop trigger if exists sync_saved_exercise_double_volume_after_update on public.saved_exercises;
create trigger sync_saved_exercise_double_volume_after_update
  after update of double_volume on public.saved_exercises
  for each row execute function public.sync_saved_exercise_double_volume();

create index if not exists tasks_user_id_idx on public.tasks (user_id, sort_order);
create index if not exists completions_user_on_idx on public.task_completions (user_id, completed_on);
create index if not exists completions_task_on_idx on public.task_completions (task_id, completed_on);
create index if not exists weight_logs_user_on_idx on public.weight_logs (user_id, logged_on desc);
create index if not exists path_day_confirmations_user_cycle_idx on public.path_day_confirmations (user_id, cycle_started_on);
create index if not exists course_lesson_completions_user_course_idx on public.course_lesson_completions (user_id, course_id);
create index if not exists mindfulness_notes_user_updated_idx on public.mindfulness_notes (user_id, updated_at desc);
create index if not exists mindfulness_categories_user_created_idx on public.mindfulness_categories (user_id, created_at);
create index if not exists bible_bookmarks_user_created_idx on public.bible_bookmarks (user_id, created_at desc);
create index if not exists food_logs_user_on_idx on public.daily_food_logs (user_id, logged_on desc);
create index if not exists saved_products_user_name_idx on public.saved_products (user_id, name);
create unique index if not exists saved_meals_user_name_unique_idx
  on public.saved_meals (user_id, lower(trim(name)));
create index if not exists saved_meals_user_created_idx on public.saved_meals (user_id, created_at);
create index if not exists saved_meals_filter_user_idx on public.saved_meals (filter_id, user_id);
create unique index if not exists saved_meal_filters_user_name_unique_idx
  on public.saved_meal_filters (user_id, lower(name));
create unique index if not exists saved_meal_filters_user_order_unique_idx
  on public.saved_meal_filters (user_id, sort_order);
create index if not exists saved_meal_plans_user_date_idx on public.saved_meal_plans (user_id, planned_on, created_at);
create index if not exists saved_exercises_user_category_name_idx on public.saved_exercises (user_id, category, name);

with normalized_scheduled_exercise_order as (
  select
    exercise.id,
    (row_number() over (
      partition by exercise.user_id, exercise.planned_on
      order by exercise.sort_order, exercise.created_at, exercise.id
    ) - 1)::integer as sort_order
  from public.scheduled_exercises as exercise
)
update public.scheduled_exercises as exercise
set sort_order = normalized_scheduled_exercise_order.sort_order
from normalized_scheduled_exercise_order
where exercise.id = normalized_scheduled_exercise_order.id
  and exercise.sort_order <> normalized_scheduled_exercise_order.sort_order;

create index if not exists scheduled_exercises_user_date_order_idx on public.scheduled_exercises (user_id, planned_on, sort_order);

create or replace function public.swap_scheduled_exercise_order(
  first_exercise_id uuid,
  second_exercise_id uuid
)
returns setof public.scheduled_exercises
language plpgsql
security invoker
set search_path = public
as $$
declare
  current_user_id uuid := auth.uid();
  first_exercise public.scheduled_exercises%rowtype;
  second_exercise public.scheduled_exercises%rowtype;
begin
  if current_user_id is null then
    raise exception 'Authentication required';
  end if;

  perform 1
  from public.scheduled_exercises as exercise
  where exercise.id in (first_exercise_id, second_exercise_id)
    and exercise.user_id = current_user_id
  order by exercise.id
  for update;

  select exercise.* into first_exercise
  from public.scheduled_exercises as exercise
  where exercise.id = first_exercise_id
    and exercise.user_id = current_user_id;

  select exercise.* into second_exercise
  from public.scheduled_exercises as exercise
  where exercise.id = second_exercise_id
    and exercise.user_id = current_user_id;

  if first_exercise.id is null or second_exercise.id is null then
    raise exception 'Scheduled exercise not found';
  end if;
  if first_exercise.planned_on <> second_exercise.planned_on then
    raise exception 'Exercises must belong to the same date';
  end if;

  update public.scheduled_exercises as exercise
  set sort_order = case
    when exercise.id = first_exercise.id then second_exercise.sort_order
    else first_exercise.sort_order
  end
  where exercise.id in (first_exercise.id, second_exercise.id)
    and exercise.user_id = current_user_id;

  return query
  select exercise.*
  from public.scheduled_exercises as exercise
  where exercise.id in (first_exercise.id, second_exercise.id)
    and exercise.user_id = current_user_id;
end;
$$;

revoke all on function public.swap_scheduled_exercise_order(uuid, uuid) from public, anon;
grant execute on function public.swap_scheduled_exercise_order(uuid, uuid) to authenticated;

-- Remove the legacy registration-code gate when this schema is rerun for an
-- existing project. Standard Supabase Authentication settings remain in force.
drop trigger if exists validate_registration_access_before_create on auth.users;
drop function if exists public.validate_registration_access();
drop function if exists public.is_valid_registration_code(text);
drop table if exists public.registration_access_codes;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email)
  values (new.id, coalesce(new.email, ''))
  on conflict (id) do nothing;
  insert into public.mindfulness_categories (user_id, name)
  values (new.id, 'Субботняя школа'), (new.id, 'Неотсортированные')
  on conflict (user_id, name) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

alter table public.profiles enable row level security;
alter table public.calorie_norm_history enable row level security;
alter table public.user_roles enable row level security;
alter table public.tasks enable row level security;
alter table public.task_completions enable row level security;
alter table public.weight_logs enable row level security;
alter table public.path_day_confirmations enable row level security;
alter table public.course_lesson_completions enable row level security;
alter table public.mindfulness_notes enable row level security;
alter table public.mindfulness_categories enable row level security;
alter table public.bible_bookmarks enable row level security;
alter table public.daily_food_logs enable row level security;
alter table public.saved_products enable row level security;
alter table public.saved_meal_filters enable row level security;
alter table public.saved_meals enable row level security;
alter table public.saved_meal_plans enable row level security;
alter table public.saved_exercises enable row level security;
alter table public.scheduled_exercises enable row level security;

revoke all on table public.user_roles from anon, authenticated;
revoke all on table public.calorie_norm_history from anon;
grant select, insert, update on table public.calorie_norm_history to authenticated;
revoke all on table public.saved_meals from anon;
grant select, insert, update, delete on table public.saved_meals to authenticated;
revoke all on table public.saved_meal_filters from anon;
grant select, insert, update, delete on table public.saved_meal_filters to authenticated;
revoke all on table public.saved_meal_plans from anon;
grant select, insert, update, delete on table public.saved_meal_plans to authenticated;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to authenticated;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select using (auth.uid() = id);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert with check (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = id);

drop policy if exists "calorie_norm_history_all_own" on public.calorie_norm_history;
create policy "calorie_norm_history_all_own" on public.calorie_norm_history
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "tasks_all_own" on public.tasks;
create policy "tasks_all_own" on public.tasks
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "completions_all_own" on public.task_completions;
create policy "completions_all_own" on public.task_completions
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "weight_logs_all_own" on public.weight_logs;
create policy "weight_logs_all_own" on public.weight_logs
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "path_day_confirmations_all_own" on public.path_day_confirmations;
create policy "path_day_confirmations_all_own" on public.path_day_confirmations
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "course_lesson_completions_all_own" on public.course_lesson_completions;
create policy "course_lesson_completions_all_own" on public.course_lesson_completions
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "mindfulness_notes_all_own" on public.mindfulness_notes;
create policy "mindfulness_notes_all_own" on public.mindfulness_notes
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "mindfulness_categories_all_own" on public.mindfulness_categories;
create policy "mindfulness_categories_all_own" on public.mindfulness_categories
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "bible_bookmarks_all_own" on public.bible_bookmarks;
create policy "bible_bookmarks_all_own" on public.bible_bookmarks
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "food_logs_all_own" on public.daily_food_logs;
create policy "food_logs_all_own" on public.daily_food_logs
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "saved_products_all_own" on public.saved_products;
create policy "saved_products_all_own" on public.saved_products
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "saved_meals_all_own" on public.saved_meals;
create policy "saved_meals_all_own" on public.saved_meals
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "saved_meal_filters_all_own" on public.saved_meal_filters;
create policy "saved_meal_filters_all_own" on public.saved_meal_filters
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "saved_meal_plans_all_own" on public.saved_meal_plans;
create policy "saved_meal_plans_all_own" on public.saved_meal_plans
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop function if exists public.sync_saved_meal_plans(jsonb, uuid[]);
create function public.sync_saved_meal_plans(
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

drop policy if exists "saved_exercises_all_own" on public.saved_exercises;
create policy "saved_exercises_all_own" on public.saved_exercises
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "scheduled_exercises_all_own" on public.scheduled_exercises;
create policy "scheduled_exercises_all_own" on public.scheduled_exercises
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Bible reading tree: one progress step equals 0.3%.
create table if not exists public.bible_chapter_reads (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  read_on date not null,
  book_order smallint not null check (book_order between 1 and 66),
  chapter smallint not null check (chapter > 0),
  opened_at timestamptz not null default now(),
  unique (user_id, read_on, book_order, chapter)
);

create table if not exists public.bible_tree_progress (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  progress_steps smallint not null default 0 check (progress_steps between 0 and 668),
  started_on date not null,
  last_processed_on date not null,
  updated_at timestamptz not null default now()
);

alter table public.bible_tree_progress
  drop constraint if exists bible_tree_progress_progress_steps_check;
alter table public.bible_tree_progress
  add constraint bible_tree_progress_progress_steps_check
  check (progress_steps between 0 and 668);

create index if not exists bible_chapter_reads_user_date_idx
  on public.bible_chapter_reads (user_id, read_on);

alter table public.bible_chapter_reads enable row level security;
alter table public.bible_tree_progress enable row level security;

drop policy if exists "bible_chapter_reads_all_own" on public.bible_chapter_reads;
create policy "bible_chapter_reads_all_own" on public.bible_chapter_reads
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "bible_tree_progress_all_own" on public.bible_tree_progress;
create policy "bible_tree_progress_all_own" on public.bible_tree_progress
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create or replace function public.bible_progress_local_date()
returns date
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  selected_time_zone text;
  local_date date;
begin
  select coalesce(nullif(profiles.time_zone, ''), 'Europe/Moscow')
    into selected_time_zone
  from public.profiles
  where profiles.id = auth.uid();
  selected_time_zone := coalesce(selected_time_zone, 'Europe/Moscow');
  begin
    local_date := timezone(selected_time_zone, now())::date;
  exception when invalid_parameter_value then
    local_date := timezone('Europe/Moscow', now())::date;
  end;
  return local_date;
end;
$$;

create or replace function public.refresh_bible_tree_progress()
returns table (progress_steps integer, chapters_today integer, started_on date)
language plpgsql
security invoker
set search_path = public
as $$
declare
  current_user_id uuid := auth.uid();
  today date;
  progress_row public.bible_tree_progress%rowtype;
  processing_date date;
  chapter_count integer;
  next_progress integer;
begin
  if current_user_id is null then raise exception 'Authentication required'; end if;
  today := public.bible_progress_local_date();

  select progress.* into progress_row
  from public.bible_tree_progress as progress
  where progress.user_id = current_user_id
  for update;

  if not found then
    return query
      select 0, count(*)::integer, null::date
      from public.bible_chapter_reads as reads
      where reads.user_id = current_user_id and reads.read_on = today;
    return;
  end if;

  next_progress := progress_row.progress_steps;
  processing_date := progress_row.last_processed_on + 1;
  while processing_date < today loop
    select count(*)::integer into chapter_count
    from public.bible_chapter_reads as reads
    where reads.user_id = current_user_id and reads.read_on = processing_date;
    if chapter_count >= 5 then
      next_progress := least(668, next_progress + 1);
    else
      next_progress := greatest(0, next_progress - 1);
    end if;
    processing_date := processing_date + 1;
  end loop;

  if progress_row.last_processed_on < today - 1 then
    update public.bible_tree_progress as progress
    set progress_steps = next_progress, last_processed_on = today - 1, updated_at = now()
    where progress.user_id = current_user_id;
  end if;

  select count(*)::integer into chapter_count
  from public.bible_chapter_reads as reads
  where reads.user_id = current_user_id and reads.read_on = today;

  return query select next_progress, chapter_count, progress_row.started_on;
end;
$$;

create or replace function public.record_bible_chapter_read(p_book_order smallint, p_chapter smallint)
returns table (progress_steps integer, chapters_today integer, started_on date)
language plpgsql
security invoker
set search_path = public
as $$
declare
  current_user_id uuid := auth.uid();
  today date;
  chapter_count integer;
begin
  if current_user_id is null then raise exception 'Authentication required'; end if;
  if p_book_order not between 1 and 66 or p_chapter < 1 then raise exception 'Invalid Bible chapter'; end if;
  today := public.bible_progress_local_date();

  insert into public.bible_tree_progress (user_id, progress_steps, started_on, last_processed_on)
  values (current_user_id, 0, today, today - 1)
  on conflict (user_id) do nothing;

  perform 1
  from public.bible_tree_progress as progress
  where progress.user_id = current_user_id
  for update;

  select count(*)::integer into chapter_count
  from public.bible_chapter_reads as reads
  where reads.user_id = current_user_id and reads.read_on = today;

  if chapter_count < 5 then
    insert into public.bible_chapter_reads (user_id, read_on, book_order, chapter)
    values (current_user_id, today, p_book_order, p_chapter)
    on conflict (user_id, read_on, book_order, chapter) do nothing;
  end if;

  return query select * from public.refresh_bible_tree_progress();
end;
$$;

revoke all on function public.bible_progress_local_date() from public;
revoke all on function public.refresh_bible_tree_progress() from public;
revoke all on function public.record_bible_chapter_read(smallint, smallint) from public;
grant execute on function public.bible_progress_local_date() to authenticated;
grant execute on function public.refresh_bible_tree_progress() to authenticated;
grant execute on function public.record_bible_chapter_read(smallint, smallint) to authenticated;

-- Independent meals (MLF Bridge stage 4).
-- Owner runs manually; old records remain false, no historical nutrition changes.
begin;
alter table public.daily_food_logs
  add column if not exists nutrition_is_snapshot boolean not null default false;
notify pgrst, 'reload schema';
commit;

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
-- The durable processed-command ledger is installed below in stage 5.

-- MLF Bridge stage 5: server-only atomic import and durable command receipts.
-- Stage 5. Owner applies manually after stage-4 migrations. No historical DML.
begin;

create schema if not exists mlf_bridge_private authorization postgres;
alter schema mlf_bridge_private owner to postgres;
revoke all on schema mlf_bridge_private from public, anon, authenticated, service_role;

create table if not exists mlf_bridge_private.mlf_bridge_processed_requests (
  user_id uuid not null references public.profiles(id) on delete cascade,
  external_request_id uuid not null,
  meal_id uuid not null, -- deliberately NO FK: meal deletion must preserve this receipt
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  protocol_version smallint not null check (protocol_version = 1),
  processed_at timestamptz not null default clock_timestamp(),
  primary key (user_id, external_request_id)
);
alter table mlf_bridge_private.mlf_bridge_processed_requests owner to postgres;
alter table mlf_bridge_private.mlf_bridge_processed_requests enable row level security;
revoke all on mlf_bridge_private.mlf_bridge_processed_requests from public, anon, authenticated, service_role;

create or replace function mlf_bridge_private.meal_name(p_value jsonb)
returns text language plpgsql immutable set search_path = '' as $$
declare v_name text;
begin
  if pg_catalog.jsonb_typeof(p_value) is distinct from 'string' then
    raise exception 'Invalid bridge command' using errcode = 'PT400';
  end if;
  -- ECMAScript String.trim whitespace, including NBSP and Unicode separators.
  v_name := pg_catalog.btrim(p_value #>> '{}', U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF');
  if pg_catalog.char_length(v_name) not between 1 and 120 then
    raise exception 'Invalid bridge command' using errcode = 'PT400';
  end if;
  return v_name;
end $$;

create or replace function mlf_bridge_private.exact_number(p_value jsonb, p_scale integer, p_max numeric, p_positive boolean)
returns numeric language plpgsql immutable set search_path = '' as $$
declare v_number numeric;
begin
  if pg_catalog.jsonb_typeof(p_value) is distinct from 'number' then
    raise exception 'Invalid bridge command' using errcode = 'PT400';
  end if;
  v_number := (p_value #>> '{}')::numeric;
  if not (v_number between 0 and p_max) or (p_positive and v_number = 0)
    or v_number <> pg_catalog.round(v_number, p_scale) then
    raise exception 'Invalid bridge command' using errcode = 'PT400';
  end if;
  return v_number;
end $$;

create or replace function mlf_bridge_private.normalize_command(p_value jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  v_date date;
  v_result jsonb;
  v_ingredients jsonb := '[]'::jsonb;
  v_ingredient jsonb;
begin
  if pg_catalog.jsonb_typeof(p_value) is distinct from 'object' then
    raise exception 'Invalid bridge command' using errcode = 'PT400';
  end if;
  if exists (select 1 from pg_catalog.jsonb_object_keys(p_value) as fields(key)
    where key not in ('schema_version','external_request_id','date','name','kcal','protein_g','fat_g','carbs_g','weight_grams','ingredients'))
    or p_value->'schema_version' is distinct from '1'::jsonb
    or pg_catalog.jsonb_typeof(p_value->'external_request_id') is distinct from 'string'
    or not (p_value->>'external_request_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    or pg_catalog.jsonb_typeof(p_value->'date') is distinct from 'string'
    or not (p_value->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') then
    raise exception 'Invalid bridge command' using errcode = 'PT400';
  end if;
  begin
    v_date := (p_value->>'date')::date;
    if v_date not between date '0001-01-01' and date '9999-12-31' then
      raise exception 'Invalid bridge command' using errcode = 'PT400';
    end if;
  exception when invalid_datetime_format or datetime_field_overflow then
    raise exception 'Invalid bridge command' using errcode = 'PT400';
  end;
  if p_value ? 'ingredients' then
    if pg_catalog.jsonb_typeof(p_value->'ingredients') is distinct from 'array' then
      raise exception 'Invalid bridge command' using errcode = 'PT400';
    end if;
    if pg_catalog.jsonb_array_length(p_value->'ingredients') > 100 then
      raise exception 'Invalid bridge command' using errcode = 'PT400';
    end if;
    for v_ingredient in select * from pg_catalog.jsonb_array_elements(p_value->'ingredients') loop
      if pg_catalog.jsonb_typeof(v_ingredient) is distinct from 'object' then
        raise exception 'Invalid bridge command' using errcode = 'PT400';
      end if;
      if exists (select 1 from pg_catalog.jsonb_object_keys(v_ingredient) as fields(key) where key not in ('name','weight_grams')) then
        raise exception 'Invalid bridge command' using errcode = 'PT400';
      end if;
      v_ingredients := v_ingredients || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'name', mlf_bridge_private.meal_name(v_ingredient->'name'),
        'weight_grams', mlf_bridge_private.exact_number(v_ingredient->'weight_grams', 1, 9999999.9, true)::numeric(8,1)
      ));
    end loop;
  end if;
  v_result := pg_catalog.jsonb_build_object(
    'schema_version', 1,
    'external_request_id', ((p_value->>'external_request_id')::uuid)::text,
    'date', pg_catalog.to_char(v_date, 'YYYY-MM-DD'),
    'name', mlf_bridge_private.meal_name(p_value->'name'),
    'kcal', mlf_bridge_private.exact_number(p_value->'kcal', 2, 9999999999.99, false)::numeric(12,2),
    'protein_g', mlf_bridge_private.exact_number(p_value->'protein_g', 2, 9999999999.99, false)::numeric(12,2),
    'fat_g', mlf_bridge_private.exact_number(p_value->'fat_g', 2, 9999999999.99, false)::numeric(12,2),
    'carbs_g', mlf_bridge_private.exact_number(p_value->'carbs_g', 2, 9999999999.99, false)::numeric(12,2),
    'ingredients', v_ingredients
  );
  if p_value ? 'weight_grams' then
    v_result := v_result || pg_catalog.jsonb_build_object('weight_grams',
      mlf_bridge_private.exact_number(p_value->'weight_grams', 1, 9999999.9, true)::numeric(8,1));
  end if;
  return v_result;
end $$;

alter function mlf_bridge_private.meal_name(jsonb) owner to postgres;
alter function mlf_bridge_private.exact_number(jsonb, integer, numeric, boolean) owner to postgres;
alter function mlf_bridge_private.normalize_command(jsonb) owner to postgres;
revoke all on function mlf_bridge_private.meal_name(jsonb) from public, anon, authenticated, service_role;
revoke all on function mlf_bridge_private.exact_number(jsonb, integer, numeric, boolean) from public, anon, authenticated, service_role;
revoke all on function mlf_bridge_private.normalize_command(jsonb) from public, anon, authenticated, service_role;

create or replace function public.import_external_meal_from_bridge(p_user_id uuid, p_command jsonb)
returns jsonb language plpgsql volatile security definer
set search_path = '' set lock_timeout = '5s' set statement_timeout = '10s' as $$
declare
  v_command jsonb;
  v_request_id uuid;
  v_hash text;
  v_meal_id uuid;
  v_receipt mlf_bridge_private.mlf_bridge_processed_requests%rowtype;
begin
  -- Only the Edge's injected server role has EXECUTE. p_user_id never comes
  -- from external JSON: the Edge obtains it from MLF_BRIDGE_USER_ID.
  if p_user_id is null then raise exception 'Bridge owner unavailable' using errcode = 'PT503'; end if;
  v_command := mlf_bridge_private.normalize_command(p_command);
  v_request_id := (v_command->>'external_request_id')::uuid;
  v_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_command::text, 'UTF8')), 'hex');
  perform 1 from public.profiles where id = p_user_id for key share;
  if not found then raise exception 'Bridge owner unavailable' using errcode = 'PT503'; end if;

  -- Transaction-scoped lock shared by every delivery of this account/UUID.
  -- Hash collisions only serialize unrelated commands, never merge identities.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text || ':' || v_request_id::text, 0));
  select * into v_receipt from mlf_bridge_private.mlf_bridge_processed_requests
    where user_id = p_user_id and external_request_id = v_request_id;
  if found then
    if v_receipt.content_hash <> v_hash or v_receipt.protocol_version <> 1 then
      raise exception 'Bridge request conflict' using errcode = 'PT409';
    end if;
    return pg_catalog.jsonb_build_object('ok', true, 'status', 'already_processed',
      'external_request_id', v_request_id, 'meal_id', v_receipt.meal_id, 'date', v_command->>'date',
      'meal_exists', exists(select 1 from public.external_meal_plans where id = v_receipt.meal_id and user_id = p_user_id));
  end if;

  -- Never adopt or overwrite pre-ledger stage-4 rows with the same request ID.
  if exists(select 1 from public.external_meal_plans where user_id = p_user_id and external_request_id = v_request_id) then
    raise exception 'Bridge request conflict' using errcode = 'PT409';
  end if;
  begin
    insert into public.external_meal_plans(user_id, planned_on, name, kcal, protein_g, fat_g, carbs_g, weight_grams, ingredients, source, external_request_id)
    values(p_user_id, (v_command->>'date')::date, v_command->>'name',
      (v_command->>'kcal')::numeric, (v_command->>'protein_g')::numeric,
      (v_command->>'fat_g')::numeric, (v_command->>'carbs_g')::numeric,
      (v_command->>'weight_grams')::numeric, v_command->'ingredients', 'chatgpt', v_request_id)
    returning id into v_meal_id;
    insert into mlf_bridge_private.mlf_bridge_processed_requests(user_id, external_request_id, meal_id, content_hash, protocol_version)
      values(p_user_id, v_request_id, v_meal_id, v_hash, 1);
  exception when unique_violation then
    raise exception 'Bridge request conflict' using errcode = 'PT409';
  end;
  return pg_catalog.jsonb_build_object('ok', true, 'status', 'created',
    'external_request_id', v_request_id, 'meal_id', v_meal_id, 'date', v_command->>'date', 'meal_exists', true);
end $$;

alter function public.import_external_meal_from_bridge(uuid, jsonb) owner to postgres;
revoke all on function public.import_external_meal_from_bridge(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.import_external_meal_from_bridge(uuid, jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
