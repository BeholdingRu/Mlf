import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { parseBridgeCommandJSON } from '../supabase/functions/_shared/bridge-command.ts'

// Real PostgreSQL/WASM statements, ACL, RLS and rollback; NOT a Supabase stack.
// PGlite has one backend: Promise.all here cannot establish cross-backend lock
// contention correctness. The two-client hosted test is documented separately.
const userA = 'a6000000-0000-4000-8000-000000000001'
const userB = 'a6000000-0000-4000-8000-000000000002'
const requestId = 'a6000000-0000-4000-8000-000000000003'
const command = { schema_version: 1, external_request_id: requestId, date: '2026-12-04', name: 'Тестовое блюдо', kcal: 795, protein_g: 48.6, fat_g: 18, carbs_g: 107.4, weight_grams: 619, ingredients: [{ name: 'Тестовый ингредиент', weight_grams: 619 }] }
const stage4SQL = await fs.readFile(new URL('../supabase/add_external_meal_plans.sql', import.meta.url), 'utf8')
const stage5SQL = await fs.readFile(new URL('../supabase/add_mlf_bridge_import.sql', import.meta.url), 'utf8')
const controlSQL = await fs.readFile(new URL('../supabase/verify_mlf_bridge_import.sql', import.meta.url), 'utf8')
const db = new PGlite()
before(async () => {
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $fn$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $fn$;
    grant usage on schema auth to anon, authenticated;
    create table public.profiles(id uuid primary key);
    insert into public.profiles values ('${userA}'), ('${userB}');
    create table public.daily_food_logs(id integer primary key, marker text);
    create table public.saved_products(id integer primary key, marker text);
    create table public.saved_meals(id integer primary key, marker text);
    create table public.saved_meal_plans(id integer primary key, marker text);
    insert into public.daily_food_logs values(1, 'unchanged');
    insert into public.saved_products values(1, 'unchanged');
    insert into public.saved_meals values(1, 'unchanged');
    insert into public.saved_meal_plans values(1, 'unchanged');
  `)
  await db.exec(stage4SQL)
  await db.exec(stage5SQL)
})
beforeEach(async () => { await db.exec('truncate mlf_bridge_private.mlf_bridge_processed_requests, public.external_meal_plans') })
after(async () => { await db.close() })

async function asRole(role, work, subject = userA) {
  assert.ok(['service_role', 'authenticated', 'anon'].includes(role))
  return db.transaction(async (tx) => {
    await tx.exec(`set local role ${role}`)
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [subject])
    return work(tx)
  })
}
const rpc = (payload = command, owner = userA, role = 'service_role') => asRole(role, async (tx) => (
  await tx.query('select public.import_external_meal_from_bridge($1::uuid, $2::jsonb) as receipt', [owner, JSON.stringify(payload)])
).rows[0].receipt)
const counts = async () => (await db.query('select (select count(*)::int from public.external_meal_plans) as meals, (select count(*)::int from mlf_bridge_private.mlf_bridge_processed_requests) as receipts')).rows[0]
const code = (expected) => (error) => error.code === expected

test('SQL creates meal + durable receipt atomically; migration is rerunnable without changing rows', async () => {
  const receipt = await rpc()
  assert.equal(receipt.status, 'created')
  assert.equal(receipt.meal_exists, true)
  assert.deepEqual(await counts(), { meals: 1, receipts: 1 })
  const meal = (await db.query('select * from public.external_meal_plans')).rows[0]
  assert.equal(meal.source, 'chatgpt')
  assert.equal(meal.name, command.name)
  assert.equal(Number(meal.kcal), 795)
  assert.equal(meal.external_request_id, requestId)
  await db.exec(stage5SQL)
  assert.deepEqual(await counts(), { meals: 1, receipts: 1 })
  const journal = (await db.query('select * from mlf_bridge_private.mlf_bridge_processed_requests')).rows[0]
  assert.match(journal.content_hash, /^[0-9a-f]{64}$/)
  assert.equal(journal.meal_id, receipt.meal_id)
  assert.equal(Object.keys(journal).includes('payload'), false)
  const checks = (await db.query(controlSQL)).rows
  for (const check of checks) assert.equal(check.passed, true, check.check_name)
  const schemaSQL = await fs.readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8')
  assert.ok(schemaSQL.replaceAll('\r\n', '\n').trimEnd().endsWith(stage5SQL.replaceAll('\r\n', '\n').trimEnd()), 'fresh schema must include the same stage-5 migration')
})

test('SQL optional weight/ingredients and zero nutrition do not fabricate data', async () => {
  const optional = { ...command, weight_grams: undefined, ingredients: undefined, kcal: 0, protein_g: 0 }
  assert.equal((await rpc(optional)).status, 'created')
  const row = (await db.query('select * from public.external_meal_plans')).rows[0]
  assert.equal(row.weight_grams, null)
  assert.deepEqual(row.ingredients, [])
  assert.equal(Number(row.kcal), 0)
})

test('SQL deterministic normalization: key order, whitespace, UUID case, decimal scale and omitted defaults', async () => {
  const minimal = { ...command, weight_grams: undefined, ingredients: undefined }
  const first = await rpc(minimal)
  const variant = { ...minimal, ingredients: [], name: '\u00a0' + command.name + '\u3000', external_request_id: requestId.toUpperCase() }
  const reversed = Object.fromEntries(Object.entries(variant).reverse())
  assert.equal((await rpc(reversed)).status, 'already_processed')
  const raw = JSON.stringify(reversed).replace('795', '795.0000')
  const second = await asRole('service_role', async (tx) => (await tx.query('select public.import_external_meal_from_bridge($1,$2::jsonb) as receipt', [userA, raw])).rows[0].receipt)
  assert.equal(second.meal_id, first.meal_id)
  assert.deepEqual(await counts(), { meals: 1, receipts: 1 })
})

test('SQL changed content is conflict; UI edits are not overwritten on identical delivery', async () => {
  const first = await rpc()
  await assert.rejects(rpc({ ...command, kcal: 796 }), code('PT409'))
  await asRole('authenticated', (tx) => tx.query('update public.external_meal_plans set kcal=123 where id=$1', [first.meal_id]))
  const repeat = await rpc()
  assert.equal(repeat.status, 'already_processed')
  assert.equal(Number((await db.query('select kcal from public.external_meal_plans')).rows[0].kcal), 123)
  assert.deepEqual(await counts(), { meals: 1, receipts: 1 })
})

test('SQL receipt survives user meal deletion; duplicate never recreates it', async () => {
  const first = await rpc()
  await asRole('authenticated', (tx) => tx.query('delete from public.external_meal_plans where id=$1', [first.meal_id]))
  const repeat = await rpc()
  assert.equal(repeat.status, 'already_processed')
  assert.equal(repeat.meal_exists, false)
  assert.equal(repeat.meal_id, first.meal_id)
  assert.deepEqual(await counts(), { meals: 0, receipts: 1 })
  await assert.rejects(rpc({ ...command, name: 'Другое блюдо' }), code('PT409'))
})

test('SQL concurrent callers queued on local single backend yield one creation', async () => {
  const results = await Promise.all(Array.from({ length: 10 }, () => rpc()))
  assert.equal(results.filter((result) => result.status === 'created').length, 1)
  assert.equal(results.filter((result) => result.status === 'already_processed').length, 9)
  assert.equal(new Set(results.map((result) => result.meal_id)).size, 1)
  assert.deepEqual(await counts(), { meals: 1, receipts: 1 })
})

test('SQL failure after meal INSERT rolls both operations back', async () => {
  await db.exec(`create function mlf_bridge_private.fail_receipt_test() returns trigger language plpgsql as $$ begin raise exception 'test failure'; end $$;
    create trigger fail_receipt_test before insert on mlf_bridge_private.mlf_bridge_processed_requests for each row execute function mlf_bridge_private.fail_receipt_test();`)
  try {
    await assert.rejects(rpc(), code('P0001'))
    assert.deepEqual(await counts(), { meals: 0, receipts: 0 })
  } finally { await db.exec('drop trigger fail_receipt_test on mlf_bridge_private.mlf_bridge_processed_requests; drop function mlf_bridge_private.fail_receipt_test()') }
  assert.equal((await rpc()).status, 'created')
})

test('SQL old stage-4 request IDs conflict, without overwriting/adopting legacy data', async () => {
  await db.query(`insert into public.external_meal_plans(user_id,planned_on,name,kcal,protein_g,fat_g,carbs_g,source,external_request_id)
    values($1,$2,'legacy',10,0,0,0,'chatgpt',$3)`, [userA, command.date, requestId])
  await assert.rejects(rpc(), code('PT409'))
  assert.deepEqual(await counts(), { meals: 1, receipts: 0 })
  assert.equal((await db.query('select name from public.external_meal_plans')).rows[0].name, 'legacy')
})

test('SQL RPC/journal deny anon and authenticated; server role cannot read/write journal directly', async () => {
  for (const role of ['anon', 'authenticated']) {
    await assert.rejects(rpc(command, userA, role), code('42501'))
    await assert.rejects(asRole(role, (tx) => tx.query('select * from mlf_bridge_private.mlf_bridge_processed_requests')), code('42501'))
  }
  await assert.rejects(asRole('service_role', (tx) => tx.query('select * from mlf_bridge_private.mlf_bridge_processed_requests')), code('42501'))
  for (const role of ['anon', 'authenticated', 'service_role']) {
    for (const statement of [
      'insert into mlf_bridge_private.mlf_bridge_processed_requests default values',
      'update mlf_bridge_private.mlf_bridge_processed_requests set protocol_version=1',
      'delete from mlf_bridge_private.mlf_bridge_processed_requests',
    ]) await assert.rejects(asRole(role, (tx) => tx.exec(statement)), code('42501'))
  }
  const privilege = (await db.query(`select p.prosecdef, r.rolname as owner, p.proconfig,
    has_function_privilege('anon',p.oid,'execute') as anon,
    has_function_privilege('authenticated',p.oid,'execute') as authenticated,
    has_function_privilege('service_role',p.oid,'execute') as service_role
    from pg_proc p join pg_roles r on r.oid=p.proowner
    where p.oid='public.import_external_meal_from_bridge(uuid,jsonb)'::regprocedure`)).rows[0]
  assert.equal(privilege.owner, 'postgres')
  assert.equal(privilege.prosecdef, true)
  assert.equal(privilege.anon, false)
  assert.equal(privilege.authenticated, false)
  assert.equal(privilege.service_role, true)
  assert.ok(privilege.proconfig.some((item) => item.startsWith('search_path=')))
})

test('SQL account isolation: same request UUID is independent for two profiles; existing RLS unchanged', async () => {
  const a = await rpc(), b = await rpc(command, userB)
  assert.notEqual(a.meal_id, b.meal_id)
  const rowsA = await asRole('authenticated', (tx) => tx.query('select user_id from public.external_meal_plans'), userA)
  const rowsB = await asRole('authenticated', (tx) => tx.query('select user_id from public.external_meal_plans'), userB)
  assert.deepEqual(rowsA.rows.map((row) => row.user_id), [userA])
  assert.deepEqual(rowsB.rows.map((row) => row.user_id), [userB])
  const crossUpdate = await asRole('authenticated', (tx) => tx.query('update public.external_meal_plans set kcal=1 where id=$1 returning id', [b.meal_id]), userA)
  const crossDelete = await asRole('authenticated', (tx) => tx.query('delete from public.external_meal_plans where id=$1 returning id', [b.meal_id]), userA)
  assert.equal(crossUpdate.rows.length, 0)
  assert.equal(crossDelete.rows.length, 0)
  assert.deepEqual(await counts(), { meals: 2, receipts: 2 })
  await assert.rejects(rpc(command, 'a6000000-0000-4000-8000-000000000099'), code('PT503'))
})

test('SQL validates raw precision/unknown fields and matches canonical contract values', async () => {
  for (const patch of [{ user_id: userB }, { schema_version: 2 }, { external_request_id: 'bad' }, { date: '2026-02-29' }, { kcal: -1 }, { fat_g: null }, { carbs_g: 1.001 }, { weight_grams: 1.01 }, { ingredients: [{ name: 'x', weight_grams: 1, extra: true }] }, { ingredients: null }]) await assert.rejects(rpc({ ...command, ...patch }), code('PT400'))
  const raw = JSON.stringify(command).replace('795', '795.000000000000001')
  await assert.rejects(asRole('service_role', (tx) => tx.query('select public.import_external_meal_from_bridge($1,$2::jsonb)', [userA, raw])), code('PT400'))
  const rawVariant = JSON.stringify(command).replace('795', '7.9500e2')
  const js = parseBridgeCommandJSON(rawVariant)
  const normalized = (await db.query('select mlf_bridge_private.normalize_command($1::jsonb) as normalized', [rawVariant])).rows[0].normalized
  assert.deepEqual(normalized, js)
  assert.deepEqual(await counts(), { meals: 0, receipts: 0 })
})

test('SQL import never changes actual consumption, catalog, menus or ordinary plans', async () => {
  await rpc()
  for (const table of ['daily_food_logs', 'saved_products', 'saved_meals', 'saved_meal_plans']) assert.deepEqual((await db.query(`select * from public.${table}`)).rows, [{ id: 1, marker: 'unchanged' }])
})
