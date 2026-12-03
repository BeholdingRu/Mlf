-- Read-only owner checks AFTER add_mlf_bridge_import.sql. Every passed = true.
-- Does not call the import RPC, disclose credentials, or change any data.
with rpc as (
  select * from pg_catalog.pg_proc
  where oid = pg_catalog.to_regprocedure('public.import_external_meal_from_bridge(uuid,jsonb)')
), journal as (
  select * from pg_catalog.pg_class
  where oid = pg_catalog.to_regclass('mlf_bridge_private.mlf_bridge_processed_requests')
), checks(check_name, passed) as (
  select 'rpc_exists', exists(select 1 from rpc)
  union all select 'rpc_owner_postgres', (select pg_catalog.pg_get_userbyid(proowner) = 'postgres' from rpc)
  union all select 'rpc_security_definer', (select prosecdef from rpc)
  union all select 'rpc_empty_search_path', (select exists (
    select 1 from pg_catalog.unnest(proconfig) as settings(value)
    where value in ('search_path=""', 'search_path=')
  ) from rpc)
  union all select 'rpc_no_public_execute', (select not exists (
    select 1 from pg_catalog.aclexplode(coalesce(proacl, pg_catalog.acldefault('f', proowner)))
    where grantee = 0 and privilege_type = 'EXECUTE'
  ) from rpc)
  union all select 'rpc_no_anon_execute', (select not pg_catalog.has_function_privilege('anon', oid, 'EXECUTE') from rpc)
  union all select 'rpc_no_authenticated_execute', (select not pg_catalog.has_function_privilege('authenticated', oid, 'EXECUTE') from rpc)
  union all select 'rpc_service_role_execute', (select pg_catalog.has_function_privilege('service_role', oid, 'EXECUTE') from rpc)
  union all select 'private_schema_owner_postgres', exists (
    select 1 from pg_catalog.pg_namespace where nspname = 'mlf_bridge_private'
      and pg_catalog.pg_get_userbyid(nspowner) = 'postgres'
  )
  union all select 'private_schema_no_client_usage', not exists (
    select 1 from (values ('anon'), ('authenticated'), ('service_role')) as roles(name)
    where pg_catalog.has_schema_privilege(name, 'mlf_bridge_private', 'USAGE')
  )
  union all select 'journal_exists', exists(select 1 from journal)
  union all select 'journal_owner_postgres', (select pg_catalog.pg_get_userbyid(relowner) = 'postgres' from journal)
  union all select 'journal_rls_enabled', (select relrowsecurity from journal)
  union all select 'journal_no_client_table_grants', (select not exists (
    select 1 from (values ('anon'), ('authenticated'), ('service_role')) as roles(name)
    where pg_catalog.has_table_privilege(name, oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
  ) from journal)
  union all select 'journal_no_policies', (select not exists (
    select 1 from pg_catalog.pg_policy where polrelid = journal.oid
  ) from journal)
  union all select 'journal_unique_user_request', (select exists (
    select 1 from pg_catalog.pg_constraint where conrelid = journal.oid and contype = 'p'
      and pg_catalog.pg_get_constraintdef(oid) = 'PRIMARY KEY (user_id, external_request_id)'
  ) from journal)
  union all select 'journal_no_meal_foreign_key', (select not exists (
    select 1 from pg_catalog.pg_constraint where conrelid = journal.oid and contype = 'f'
      and confrelid = pg_catalog.to_regclass('public.external_meal_plans')
  ) from journal)
  union all select 'private_helpers_not_executable', not exists (
    select 1 from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    cross join (values ('anon'), ('authenticated'), ('service_role')) as roles(name)
    where n.nspname = 'mlf_bridge_private' and pg_catalog.has_function_privilege(name, p.oid, 'EXECUTE')
  )
  union all select 'existing_external_meals_rls_enabled', (select relrowsecurity from pg_catalog.pg_class
    where oid = pg_catalog.to_regclass('public.external_meal_plans'))
)
select check_name, coalesce(passed, false) as passed from checks order by check_name;
