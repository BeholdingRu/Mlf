import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'
import { canDeleteScheduledExercise } from '../src/lib/scheduled-exercise-deletion.ts'

const source = await readFile(new URL('../src/context/DataContext.tsx', import.meta.url), 'utf8')
const start = source.indexOf('      async deleteScheduledExercises(ids) {')
const end = source.indexOf('      async moveScheduledExercise', start)
assert.ok(start >= 0 && end > start)
const method = source.slice(start, end).trim().replace(/,\s*$/, '')
const compiled = ts.transpileModule(`return ({${method}}).deleteScheduledExercises`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText

function makeHandler({ data, error, user = { id: 'owner' } }) {
  const calls = []
  let state = [{ id: 'a' }, { id: 'b' }, { id: 'other' }]
  const query = {
    delete() { calls.push(['delete']); return this },
    eq(field, value) { calls.push(['eq', field, value]); return this },
    gte(field, value) { calls.push(['gte', field, value]); return this },
    in(field, values) { calls.push(['in', field, values]); return this },
    async select(field) { calls.push(['select', field]); return { data, error } },
  }
  const client = { from(table) { calls.push(['from', table]); return query } }
  const setState = (update) => { state = update(state) }
  const handler = new Function('user', 'profile', 'isoDateInTimeZone', 'requireSupabase', 'setScheduledExercises', compiled)(user, { time_zone: 'Europe/Moscow' }, () => '2026-12-26', () => client, setState)
  return { handler, calls, state: () => state }
}

test('bulk deletion scopes the request to the owner and exact unique IDs, and updates only returned rows', async () => {
  const fixture = makeHandler({ data: [{ id: 'a' }], error: null })
  assert.equal(await fixture.handler(['a', 'b', 'a']), 1)
  assert.deepEqual(fixture.calls, [
    ['from', 'scheduled_exercises'], ['delete'], ['eq', 'user_id', 'owner'], ['eq', 'completed', false],
    ['gte', 'planned_on', '2026-12-26'], ['in', 'id', ['a', 'b']], ['select', 'id'],
  ])
  assert.deepEqual(fixture.state().map((row) => row.id), ['b', 'other'])
})

test('only unfinished exercises today or in the future are eligible for deletion', () => {
  const today = '2026-12-26'
  assert.equal(canDeleteScheduledExercise({ planned_on: '2026-12-25', completed: false }, today), false)
  assert.equal(canDeleteScheduledExercise({ planned_on: '2026-12-26', completed: true }, today), false)
  assert.equal(canDeleteScheduledExercise({ planned_on: '2026-12-27', completed: true }, today), false)
  assert.equal(canDeleteScheduledExercise({ planned_on: '2026-12-26', completed: false }, today), true)
  assert.equal(canDeleteScheduledExercise({ planned_on: '2026-12-27', completed: false }, today), true)
})

test('bulk deletion rejects empty selection and leaves state intact on database error', async () => {
  const fixture = makeHandler({ data: null, error: new Error('database unavailable') })
  await assert.rejects(fixture.handler([]))
  assert.deepEqual(fixture.calls, [])
  await assert.rejects(fixture.handler(['a']), /database unavailable/)
  assert.deepEqual(fixture.state().map((row) => row.id), ['a', 'b', 'other'])
})

test('single deletion applies the same server-side guards and does not remove blocked rows locally', async () => {
  const singleStart = source.indexOf('      async deleteScheduledExercise(id) {')
  const singleEnd = source.indexOf('      async deleteScheduledExercises(ids)', singleStart)
  assert.ok(singleStart >= 0 && singleEnd > singleStart)
  const code = ts.transpileModule(`return ({${source.slice(singleStart, singleEnd).trim().replace(/,\s*$/, '')}}).deleteScheduledExercise`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText
  const calls = []
  let state = [{ id: 'a' }]
  const query = {
    delete() { return this },
    eq(field, value) { calls.push(['eq', field, value]); return this },
    gte(field, value) { calls.push(['gte', field, value]); return this },
    select() { return this },
    async maybeSingle() { return { data: null, error: null } },
  }
  const handler = new Function('user', 'profile', 'isoDateInTimeZone', 'requireSupabase', 'setScheduledExercises', code)(
    { id: 'owner' }, { time_zone: 'Europe/Moscow' }, () => '2026-12-26', () => ({ from: () => query }), (update) => { state = update(state) },
  )
  await assert.rejects(handler('a'), /уже завершено/)
  assert.deepEqual(calls, [['eq', 'id', 'a'], ['eq', 'user_id', 'owner'], ['eq', 'completed', false], ['gte', 'planned_on', '2026-12-26']])
  assert.deepEqual(state, [{ id: 'a' }])
})

test('completed exercise deletion is limited to the owner and today and changes state only on success', async () => {
  const start = source.indexOf('      async deleteCompletedExerciseToday(id) {')
  const end = source.indexOf('      async deleteScheduledExercise(id)', start)
  assert.ok(start >= 0 && end > start)
  const code = ts.transpileModule(`return ({${source.slice(start, end).trim().replace(/,\s*$/, '')}}).deleteCompletedExerciseToday`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText
  const calls = []
  let state = [{ id: 'a' }, { id: 'b' }]
  let data = null
  const query = {
    delete() { return this },
    eq(field, value) { calls.push(['eq', field, value]); return this },
    select() { return this },
    async maybeSingle() { return { data, error: null } },
  }
  const handler = new Function('user', 'profile', 'isoDateInTimeZone', 'requireSupabase', 'setScheduledExercises', code)(
    { id: 'owner' }, { time_zone: 'Europe/Moscow' }, () => '2026-12-28', () => ({ from: () => query }), (update) => { state = update(state) },
  )
  await assert.rejects(handler('a'))
  assert.deepEqual(state, [{ id: 'a' }, { id: 'b' }])
  assert.deepEqual(calls, [['eq', 'id', 'a'], ['eq', 'user_id', 'owner'], ['eq', 'completed', true], ['eq', 'planned_on', '2026-12-28']])
  data = { id: 'a' }
  await handler('a')
  assert.deepEqual(state, [{ id: 'b' }])
})
