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
