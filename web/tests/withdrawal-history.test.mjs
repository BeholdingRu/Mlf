import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import vm from 'node:vm'
import ts from 'typescript'
import { PGlite } from '@electric-sql/pglite'
import { getWithdrawalHistory, formatWithdrawalHistory, normalizeWithdrawalRestartHistory } from '../src/lib/withdrawal-history.ts'
import { parseISODate, localISODate } from '../src/lib/dates.ts'

const userA = 'a7000000-0000-4000-8000-000000000001'
const userB = 'a7000000-0000-4000-8000-000000000002'
const taskId = 'a7000000-0000-4000-8000-000000000003'
const fixture = (patch = {}) => ({
  id: taskId, user_id: userA, title: 'Test habit', withdrawal_syndrome: true,
  created_at: '2026-12-01T09:00:00Z', withdrawal_started_on: '2026-12-01',
  withdrawal_restart_on: null, withdrawal_restart_history: [], inverted_logic_history: [], ...patch,
})

test('withdrawal info shows total creation days and current period before any resets', () => {
  const history = getWithdrawalHistory(fixture(), '2026-12-10', 'Europe/Moscow')
  assert.equal(history.totalDays, 9)
  assert.equal(history.currentDays, 9)
  assert.deepEqual(history.resets, [])
  assert.equal(history.incomplete, false)
  assert.equal(history.historyAvailable, true)
})

test('each reset freezes its own period; the current period is the last line', () => {
  const task = fixture({ withdrawal_restart_on: '2026-12-10', withdrawal_restart_history: [{ reset_on: '2026-12-05' }, { reset_on: '2026-12-09' }] })
  const history = getWithdrawalHistory(task, '2026-12-10', 'Europe/Moscow')
  assert.equal(history.totalDays, 9)
  assert.deepEqual(history.resets.map(({ label, days }) => ({ label, days })), [{ label: '1-й сброс', days: 4 }, { label: '2-й сброс', days: 4 }])
  assert.equal(history.currentDays, 1)
  const text = formatWithdrawalHistory(task, '2026-12-10', 'Europe/Moscow')
  assert.match(text, /^Общее количество дней от создания задачи: 9 дней/)
  assert.match(text, /1-й сброс \(05\.12\.2026\): 4 дня/)
  assert.match(text, /2-й сброс \(09\.12\.2026\): 4 дня/)
  assert.equal(text.split('\n').filter(Boolean).at(-1), 'Последний отсчёт: 1 день')
})

test('creation/reset days are zero; pending tomorrow phase already records today reset', () => {
  const task = fixture({ created_at: '2026-12-10T09:00:00Z', withdrawal_started_on: '2026-12-10' })
  assert.equal(getWithdrawalHistory(task, '2026-12-10', 'Europe/Moscow').currentDays, 0)
  const reset = getWithdrawalHistory({ ...task, withdrawal_restart_on: '2026-12-11', withdrawal_restart_history: [{ reset_on: '2026-12-10' }] }, '2026-12-10', 'Europe/Moscow')
  assert.equal(reset.totalDays, 0)
  assert.equal(reset.resets[0].days, 0)
  assert.equal(reset.currentDays, 0)
})

test('creation date uses the profile time zone; calendar days ignore DST lengths', () => {
  const nearMidnight = fixture({ created_at: '2026-12-01T22:30:00Z' })
  assert.equal(getWithdrawalHistory(nearMidnight, '2026-12-03', 'Europe/Moscow').totalDays, 1)
  assert.equal(getWithdrawalHistory(nearMidnight, '2026-12-03', 'America/New_York').totalDays, 2)
  for (const [created, resetOn, today] of [
    ['2026-03-07T17:00:00Z', '2026-03-08', '2026-03-10'],
    ['2026-10-31T16:00:00Z', '2026-11-01', '2026-11-03'],
  ]) {
    const history = getWithdrawalHistory(fixture({ created_at: created, withdrawal_restart_history: [{ reset_on: resetOn }] }), today, 'America/New_York')
    assert.equal(history.totalDays, 3)
    assert.equal(history.resets[0].days, 1)
    assert.equal(history.currentDays, 2)
  }
})

test('legacy last reset never fabricates earlier durations or absolute reset ordinals', () => {
  const legacy = fixture({ withdrawal_restart_on: '2026-12-06', withdrawal_restart_history: undefined })
  const history = getWithdrawalHistory(legacy, '2026-12-10', 'Europe/Moscow')
  assert.equal(history.historyAvailable, false)
  assert.equal(history.totalDays, 9)
  assert.equal(history.incomplete, true)
  assert.equal(history.resets[0].label, 'Сброс до начала учёта')
  assert.equal(history.resets[0].days, null)
  assert.equal(history.currentDays, 5)
  assert.doesNotMatch(formatWithdrawalHistory(legacy, '2026-12-10', 'Europe/Moscow'), /1-й сброс/)
  const recorded = getWithdrawalHistory(fixture({ withdrawal_restart_on: '2026-12-10', withdrawal_restart_history: [{ reset_on: '2026-12-05', legacy: true }, { reset_on: '2026-12-09' }] }), '2026-12-10', 'Europe/Moscow')
  assert.equal(recorded.resets[0].days, null)
  assert.equal(recorded.resets[1].label, '1-й сброс')
  assert.equal(recorded.resets[1].days, 4)
  assert.equal(recorded.currentDays, 1)
})

test('past admin date hides future resets and does not create negative counters', () => {
  const task = fixture({ withdrawal_restart_history: [{ reset_on: '2026-12-05' }, { reset_on: '2026-12-09' }] })
  assert.deepEqual(getWithdrawalHistory(task, '2026-12-04', 'Europe/Moscow').resets, [])
  assert.equal(getWithdrawalHistory(task, '2026-12-04', 'Europe/Moscow').currentDays, 3)
  assert.equal(getWithdrawalHistory(task, '2026-11-30', 'Europe/Moscow').totalDays, 0)
  assert.throws(() => getWithdrawalHistory(task, '2026-02-29', 'Europe/Moscow'))
})

test('history normalization ignores malformed dates, deduplicates and sorts saved entries', () => {
  assert.deepEqual(normalizeWithdrawalRestartHistory([null, 'bad', { reset_on: '2026-02-29' }, { reset_on: '2026-12-09' }, { reset_on: '2026-12-05' }, { reset_on: '2026-12-09', legacy: true }]), [{ reset_on: '2026-12-05' }, { reset_on: '2026-12-09', legacy: true }])
  assert.equal(getWithdrawalHistory(fixture({ created_at: 'invalid' }), '2026-12-10').totalDays, null)
})

// Real local PostgreSQL/WASM only, with minimal task/profile/auth fixtures.
// No connection to Supabase, and no production migration is executed.
const migration = await fs.readFile(new URL('../supabase/add_withdrawal_restart_history.sql', import.meta.url), 'utf8')
const bootstrap = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to authenticated;
  create table public.profiles(id uuid primary key);
  insert into public.profiles values('${userA}'),('${userB}');
  create table public.tasks(id uuid primary key, user_id uuid not null references public.profiles(id), title text not null,
    created_at timestamptz not null, withdrawal_syndrome boolean not null default false,
    withdrawal_started_on date, withdrawal_restart_on date);
  alter table public.tasks enable row level security;
  revoke all on public.tasks from public, anon;
  grant select,insert,update,delete on public.tasks to authenticated;
  create policy task_own_select on public.tasks for select to authenticated using(auth.uid()=user_id);
  create policy task_own_insert on public.tasks for insert to authenticated with check(auth.uid()=user_id);
  create policy task_own_update on public.tasks for update to authenticated using(auth.uid()=user_id) with check(auth.uid()=user_id);
  create policy task_own_delete on public.tasks for delete to authenticated using(auth.uid()=user_id);
`
const db = new PGlite()
before(async () => { await db.exec(bootstrap); await db.exec(migration) })
beforeEach(async () => { await db.exec('truncate public.tasks') })
after(async () => { await db.close() })
async function insertTask(patch = {}) {
  const task = fixture(patch)
  return (await db.query(`insert into public.tasks(id,user_id,title,created_at,withdrawal_syndrome,withdrawal_started_on,withdrawal_restart_on,withdrawal_restart_history)
    values($1,$2,$3,$4,$5,$6,$7,$8::jsonb) returning *`, [task.id, task.user_id, task.title, task.created_at, task.withdrawal_syndrome, task.withdrawal_started_on, task.withdrawal_restart_on, JSON.stringify(task.withdrawal_restart_history ?? [])])).rows[0]
}
const savedTask = async () => (await db.query('select * from public.tasks where id=$1', [taskId])).rows[0]
async function restart(nextStart, subject = userA) {
  return db.transaction(async (tx) => {
    await tx.exec('set local role authenticated')
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [subject])
    return (await tx.query('update public.tasks set withdrawal_restart_on=$1 where id=$2 returning *', [nextStart, taskId])).rows[0]
  })
}

test('SQL records each reset atomically and returns durable history on a fresh read', async () => {
  await insertTask()
  await restart('2026-12-06')
  const updated = await restart('2026-12-10')
  assert.deepEqual(updated.withdrawal_restart_history, [{ reset_on: '2026-12-05' }, { reset_on: '2026-12-09' }])
  assert.deepEqual((await savedTask()).withdrawal_restart_history, updated.withdrawal_restart_history)
  const summary = getWithdrawalHistory(updated, '2026-12-10', 'Europe/Moscow')
  assert.deepEqual(summary.resets.map(row => row.days), [4,4])
  assert.equal(summary.currentDays, 1)
  assert.equal(new Date(updated.withdrawal_started_on).toISOString().slice(0, 10), '2026-12-01')
})

test('SQL same-day retries are idempotent and client payload cannot replace history', async () => {
  await insertTask({ withdrawal_restart_history: [{ reset_on: '2026-01-01' }] })
  assert.deepEqual((await savedTask()).withdrawal_restart_history, [])
  await Promise.all(Array.from({ length: 8 }, () => restart('2026-12-06')))
  // PGlite queues one backend, not a hosted multi-connection concurrency test.
  await db.query(`update public.tasks set title='Renamed',withdrawal_restart_history='[]'::jsonb where id=$1`, [taskId])
  const task = await savedTask()
  assert.deepEqual(task.withdrawal_restart_history, [{ reset_on: '2026-12-05' }])
  assert.equal(task.title, 'Renamed')
})

test('SQL preserves an old last reset as explicitly incomplete when recording the next one', async () => {
  await insertTask({ withdrawal_restart_on: '2026-12-06' })
  const task = await restart('2026-12-10')
  assert.deepEqual(task.withdrawal_restart_history, [{ reset_on: '2026-12-05', legacy: true }, { reset_on: '2026-12-09' }])
  assert.equal(getWithdrawalHistory(task, '2026-12-10', 'Europe/Moscow').resets[0].days, null)
  await db.exec(migration)
  assert.deepEqual((await savedTask()).withdrawal_restart_history, task.withdrawal_restart_history)
})

test('SQL backward/cleared reset fails and rolls back both date and history', async () => {
  await insertTask()
  await restart('2026-12-10')
  const before = await savedTask()
  for (const date of ['2026-12-06', null]) await assert.rejects(restart(date), error => error.code === '23514')
  assert.deepEqual(await savedTask(), before)
})

test('SQL trigger stays within RLS permissions and does not affect ordinary tasks', async () => {
  await insertTask()
  assert.equal(await restart('2026-12-06', userB), undefined)
  assert.equal((await savedTask()).withdrawal_restart_on, null)
  const ordinary = await insertTask({ id: 'a7000000-0000-4000-8000-000000000004', withdrawal_syndrome: false })
  await db.query('update public.tasks set title=$1 where id=$2', ['Other title', ordinary.id])
  assert.deepEqual((await db.query('select withdrawal_restart_history from public.tasks where id=$1', [ordinary.id])).rows[0].withdrawal_restart_history, [])
  const fn = (await db.query(`select prosecdef,proconfig,has_function_privilege('authenticated',oid,'execute') as client_execute
    from pg_proc where oid='public.maintain_task_withdrawal_restart_history()'::regprocedure`)).rows[0]
  assert.equal(fn.prosecdef, false)
  assert.equal(fn.client_execute, false)
  assert.ok(fn.proconfig.some(value => value.startsWith('search_path=')))
})

test('SQL history dates are ISO regardless of DateStyle and canonical migration is included in schema', async () => {
  await insertTask()
  await db.transaction(async tx => {
    await tx.exec("set local datestyle='SQL, DMY'")
    await tx.query("update public.tasks set withdrawal_restart_on=date '2026-12-06' where id=$1", [taskId])
  })
  assert.deepEqual((await savedTask()).withdrawal_restart_history, [{ reset_on: '2026-12-05' }])
  const schema = await fs.readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8')
  assert.ok(schema.replaceAll('\r\n','\n').includes(migration.replaceAll('\r\n','\n').trimEnd()))
})

test('fresh migration preserves pre-existing task metadata without inventing backfilled history', async () => {
  const legacyDB = new PGlite()
  try {
    await legacyDB.exec(bootstrap)
    await legacyDB.query(`insert into public.tasks(id,user_id,title,created_at,withdrawal_syndrome,withdrawal_started_on,withdrawal_restart_on)
      values($1,$2,'Legacy','2026-12-01T09:00:00Z',true,'2026-12-01','2026-12-06')`, [taskId,userA])
    const before = (await legacyDB.query('select * from public.tasks')).rows[0]
    await legacyDB.exec(migration)
    const after = (await legacyDB.query('select * from public.tasks')).rows[0]
    assert.deepEqual(after.withdrawal_restart_history, [])
    delete after.withdrawal_restart_history
    assert.deepEqual(after, before)
  } finally { await legacyDB.close() }
})

const contextSource = await fs.readFile(new URL('../src/context/DataContext.tsx', import.meta.url), 'utf8')
const restartBody = contextSource.replaceAll('\r\n', '\n').match(/async restartWithdrawalTask\(taskId\) \{([\s\S]*?)\n      \},\n      async deleteTask/)[1]
const restartJS = ts.transpileModule(`module.exports = async function(taskId) {${restartBody}}`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText
function restartContext(task, serverRow) {
  const calls = []
  let rows = [task]
  const query = { update(payload) { calls.push(payload); return this }, eq() { return this }, select() { return this }, single: async () => ({ data: serverRow, error: null }) }
  const scope = { module: { exports: null }, tasks: rows, profile: { time_zone: 'Europe/Moscow' },
    isTaskSeparator: () => false, isoDateInTimeZone: () => '2026-12-09', parseISODate, localISODate,
    requireSupabase: () => ({ from: () => query }), setTasks: callback => { rows = callback(rows) }, normalizeTaskInvertedLogicHistory: value => value }
  vm.runInNewContext(restartJS, scope)
  return { restart: scope.module.exports, calls, rows: () => rows }
}

test('actual context blocks resets before migration and keeps the server-returned history after save', async () => {
  const unavailable = restartContext(fixture({ withdrawal_restart_history: undefined }))
  await assert.rejects(unavailable.restart(taskId), /истории сбросов требуется обновление базы данных/)
  assert.equal(unavailable.calls.length, 0)
  const serverRow = fixture({ withdrawal_restart_on: '2026-12-10', withdrawal_restart_history: [{ reset_on: '2026-12-09' }] })
  const available = restartContext(fixture(), serverRow)
  await available.restart(taskId)
  assert.equal(JSON.stringify(available.calls), JSON.stringify([{ withdrawal_restart_on: '2026-12-10' }]))
  assert.deepEqual(available.rows()[0].withdrawal_restart_history, serverRow.withdrawal_restart_history)
})
