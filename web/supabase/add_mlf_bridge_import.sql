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
