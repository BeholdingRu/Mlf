import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { copyDropSets, finishExerciseSet, getExerciseSet, getExerciseWorkedWeight, prepareExercisePatch, validateDropSets } from '../src/lib/drop-sets.ts'

const row = (weight_kg, repetitions, rest_duration = '00:02') => ({ weight_kg, repetitions, rest_duration })
const exercise = {
  id: 'preview', exercise_type: 'Свободные веса / в блоке', sets: 3, weight_kg: 100,
  repetitions: 6, rest_duration: '00:02', double_volume: false,
  drop_set_enabled: true, drop_set_parameters: [row(100, 6), row(80, 8, '00:01'), row(60, 10, '00:00')],
}

test('drop sets use each current and next set, distinct rests and summed work including doubled volume', () => {
  validateDropSets(exercise)
  assert.deepEqual(getExerciseSet(exercise, 3), row(100, 6))
  assert.deepEqual(getExerciseSet(exercise, 2), row(80, 8, '00:01'))
  assert.deepEqual(getExerciseSet(exercise, 1), row(60, 10, '00:00'))
  assert.equal(getExerciseSet(exercise, 0), null)
  assert.equal(getExerciseWorkedWeight(exercise), 1840)
  assert.equal(getExerciseWorkedWeight({ ...exercise, double_volume: true }), 3680)
  assert.equal(getExerciseWorkedWeight({ ...exercise, drop_set_enabled: false }), 1800)
  assert.equal(getExerciseSet({ ...exercise, drop_set_enabled: false }, 3), null)
})

test('one to eight sets are allowed; incomplete, mismatched and malformed per-set data fail before saving', () => {
  for (const sets of [1, 8]) {
    const complete = { ...exercise, sets, drop_set_parameters: Array.from({ length: sets }, () => row(100, 6)) }
    assert.doesNotThrow(() => prepareExercisePatch(complete, { sets }))
  }
  for (const patch of [
    { sets: 9 }, { sets: 0 }, { sets: 2.5 }, { sets: null }, { drop_set_parameters: [] },
    { weight_kg: 90 }, { repetitions: 7 }, { rest_duration: '01:00' },
    ...[row(null, 8), row(-1, 8), row(1.11, 8), row(10, 0), row(10, 1.5), row(10, 8, '00:60'), row(10, 8, ''), row(Infinity, 8)]
      .map(invalid => ({ drop_set_parameters: [exercise.drop_set_parameters[0], invalid, exercise.drop_set_parameters[2]] })),
  ]) {
    assert.throws(() => prepareExercisePatch(exercise, patch))
  }
  assert.doesNotThrow(() => prepareExercisePatch(exercise, { completed: true }))
})

test('finishing a set uses its own rest, advances once and skips rest after the final set', () => {
  const start = 1_000_000
  const first = finishExerciseSet({ ...exercise, rest_timer_enabled: false }, 3, start)
  assert.deepEqual(first, { remainingSets: 2, completed: false, restEndsAt: start + 2000, now: start })
  const second = finishExerciseSet(exercise, 2, start + 2000)
  assert.equal(second.restEndsAt, start + 3000)
  assert.deepEqual(finishExerciseSet(exercise, 1, start), {
    remainingSets: 0, completed: true, restEndsAt: null, now: start,
  })
  assert.equal(finishExerciseSet({ ...exercise, drop_set_enabled: false, rest_timer_enabled: false }, 3, start).restEndsAt, null)
  assert.equal(finishExerciseSet({ ...exercise, drop_set_enabled: false, rest_timer_enabled: true, rest_duration: '01:30' }, 3, start).restEndsAt, start + 90_000)
})

test('copy preserves all set parameters, applies edited first parameters and adjusts set count without mutating source', () => {
  const original = structuredClone(exercise)
  const copied = copyDropSets(exercise, { sets: 4, weight_kg: 90, repetitions: 7, rest_duration: '00:03' })
  assert.deepEqual(copied.drop_set_parameters, [row(90, 7, '00:03'), row(80, 8, '00:01'), row(60, 10, '00:00'), row(90, 7, '00:03')])
  assert.equal(copyDropSets(exercise, { sets: 1 }).drop_set_parameters.length, 1)
  assert.throws(() => copyDropSets(exercise, { sets: 9 }))
  assert.deepEqual(exercise, original)
})

test('bodyweight drop sets use repetitions and rest only, and legacy normal workouts retain their behavior', () => {
  const bodyweight = { ...exercise, exercise_type: 'Собственный вес', weight_kg: null,
    drop_set_parameters: exercise.drop_set_parameters.map(item => ({ ...item, weight_kg: null })) }
  assert.doesNotThrow(() => validateDropSets(bodyweight))
  assert.equal(getExerciseWorkedWeight(bodyweight), null)
  const normal = { ...exercise, drop_set_enabled: false, drop_set_parameters: [] }
  assert.doesNotThrow(() => prepareExercisePatch(normal, { completed: true }))
  assert.throws(() => prepareExercisePatch(normal, { sets: 9 }))
  assert.doesNotThrow(() => prepareExercisePatch({ ...normal, sets: 12 }, { completed: true }))
})

test('PostgreSQL persists and validates drop sets atomically, rerunning migration preserves data and existing long workouts', async () => {
  const sql = await readFile(new URL('../supabase/add_exercise_drop_sets.sql', import.meta.url), 'utf8')
  const schema = await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8')
  assert.ok(schema.replaceAll('\r\n', '\n').includes(sql.replaceAll('\r\n', '\n').trim()))
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create table public.scheduled_exercises (
        id text primary key, exercise_type text, sets integer, weight_kg numeric(7,1), repetitions integer,
        rest_duration text, completed boolean default false, parameters_locked boolean default false
      );
      insert into public.scheduled_exercises (id, sets) values ('old', 12);
      grant select, insert, update on public.scheduled_exercises to authenticated;
    `)
    await db.exec(sql)
    await db.exec('set role authenticated')
    const insert = `insert into public.scheduled_exercises
      (id, exercise_type, sets, weight_kg, repetitions, rest_duration, drop_set_enabled, drop_set_parameters)
      values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb) returning *`
    const values = ['drop', exercise.exercise_type, 3, 100, 6, '00:02', true, JSON.stringify(exercise.drop_set_parameters)]
    const saved = (await db.query(insert, values)).rows[0]
    assert.deepEqual(saved.drop_set_parameters, exercise.drop_set_parameters)
    for (const parameters of [
      [row(100, 6)], [row(99, 6), ...exercise.drop_set_parameters.slice(1)],
      [row(100, 6), row(80, 8, '00:60'), row(60, 10)],
      [row(100, 6), row(null, 8), row(60, 10)], [row(100, 6), row(80, 1.5), row(60, 10)],
    ]) {
      await assert.rejects(db.query('update public.scheduled_exercises set drop_set_parameters=$1 where id=$2',
        [JSON.stringify(parameters), 'drop']), { code: '23514' })
    }
    assert.deepEqual((await db.query("select drop_set_parameters from public.scheduled_exercises where id='drop'")).rows[0].drop_set_parameters, saved.drop_set_parameters)
    await assert.rejects(db.query(insert, ['new', exercise.exercise_type, 9, 100, 6, '00:02', false, '[]']), { code: '23514' })
    const eight = Array.from({ length: 8 }, () => row(100, 6))
    await db.query(insert, ['eight', exercise.exercise_type, 8, 100, 6, '00:02', true, JSON.stringify(eight)])
    const body = exercise.drop_set_parameters.map(item => ({ ...item, weight_kg: null }))
    await db.query(insert, ['body', 'Собственный вес', 3, null, 6, '00:02', true, JSON.stringify(body)])
    await db.exec("update public.scheduled_exercises set parameters_locked=true, completed=true where id in ('drop','old')")
    await db.exec('reset role')
    await db.exec(sql)
    assert.equal((await db.query("select sets from public.scheduled_exercises where id='old'")).rows[0].sets, 12)
    assert.deepEqual((await db.query("select drop_set_parameters from public.scheduled_exercises where id='drop'")).rows[0].drop_set_parameters, saved.drop_set_parameters)
    await db.exec("update public.scheduled_exercises set drop_set_enabled=false where id='drop'")
    assert.deepEqual((await db.query("select drop_set_parameters from public.scheduled_exercises where id='drop'")).rows[0].drop_set_parameters, [])
  } finally { await db.close() }
})
