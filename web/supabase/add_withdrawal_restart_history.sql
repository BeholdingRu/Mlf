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
