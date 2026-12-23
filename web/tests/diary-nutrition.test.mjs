import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { getCountedNutritionByDate, getDiaryNutritionPeriod } from '../src/lib/diary-nutrition.ts'
import { getRegularTaskProgress } from '../src/lib/task-progress.ts'

const day = (n) => `2026-12-${String(n).padStart(2, '0')}`
const food = (n, grams) => ({
  logged_on: day(n), weight_grams: grams, calories_per_100g: 200,
  proteins_per_100g: 20, fats_per_100g: 10, carbohydrates_per_100g: 15,
})

test('a reset removes all meals from averages and the day count, preserving weight and original logs', () => {
  const foods = [food(1, 150), food(1, 50), food(2, 500), food(2, 200), food(3, 100), food(4, 600)]
  const weights = [{ logged_on: day(2), value: 81 }]
  const original = structuredClone(foods)
  const counted = getCountedNutritionByDate(foods, new Set([day(2)]))
  const period = getDiaryNutritionPeriod(counted, weights, day(1), day(3))
  assert.equal(period.trackedDays, 2)
  assert.deepEqual(period.averages, { calories: 300, proteins: 30, fats: 15, carbohydrates: 22.5 })
  assert.deepEqual(period.details.map(row => row.date), [day(1), day(2), day(3)])
  assert.deepEqual(period.details[1], { date: day(2), weight: 81, nutrition: null })
  assert.deepEqual(getDiaryNutritionPeriod(counted, [], day(2), day(2)), {
    trackedDays: 0, averages: null, details: [],
  })
  assert.deepEqual(foods, original)
  const restored = getDiaryNutritionPeriod(getCountedNutritionByDate(foods, new Set()), weights, day(1), day(3))
  assert.equal(restored.trackedDays, 3)
  assert.equal(restored.details[1].nutrition.calories, 1400)
  assert.equal(restored.averages.calories, 2000 / 3)
})

test('new meals on an excluded date only affect statistics after undo, including a real zero-calorie day', () => {
  const foods = [{ ...food(1, 100), calories_per_100g: 0 }, food(2, 100)]
  const period = (excluded) => getDiaryNutritionPeriod(getCountedNutritionByDate(foods, excluded), [], day(1), day(2))
  const exclusions = new Set([day(2)])
  const before = period(exclusions)
  foods.push(food(2, 200))
  assert.deepEqual(period(exclusions), before)
  assert.equal(before.trackedDays, 1)
  assert.equal(before.averages.calories, 0)
  assert.equal(period(new Set()).averages.calories, 300)
})

const nutrition = {
  id: 'task', task_kind: 'nutrition', title: 'Food', created_at: '2026-11-30T22:30:00Z',
  habit_days: 21, inverted_logic: false, inverted_logic_history: [],
}
const marked = (n, neutral = false) => ({ task_id: 'task', completed_on: day(n), progress_neutral: neutral })
const progress = (marks, excluded, today = 4, task = nutrition) =>
  getRegularTaskProgress(task, marks, day(today), 'Europe/Moscow', new Set(excluded.map(day)))

test('empty nutrition days are neutral even with old success marks or missing marks; explicit resets still fail', () => {
  const foodDates = new Set([day(1), day(4)])
  const marks = [marked(1), marked(2), marked(4)]
  const result = getRegularTaskProgress(nutrition, marks, day(5), 'Europe/Moscow', new Set(), foodDates)
  assert.deepEqual(result, { progressDays: 2, successfulDays: 2, missedDays: 0, missedDates: [] })
  const reset = getRegularTaskProgress(nutrition, marks, day(5), 'Europe/Moscow', new Set([day(3)]), foodDates)
  assert.deepEqual(reset, { progressDays: 1, successfulDays: 2, missedDays: 1, missedDates: [day(3)] })
  const withZeroCalorieFood = getRegularTaskProgress(nutrition, marks, day(5), 'Europe/Moscow', new Set(), new Set([day(1), day(3), day(4)]))
  assert.deepEqual(withZeroCalorieFood.missedDates, [day(3)])
  const manualTask = { ...nutrition, task_kind: null, title: 'Other' }
  assert.deepEqual(getRegularTaskProgress(manualTask, marks, day(5), 'Europe/Moscow', new Set(), foodDates).missedDates, [day(3)])
})

test('one explicit failure overrides success, neutral or absence, with no extra midnight penalty', () => {
  for (const result of [[marked(3)], [marked(3, true)], []]) {
    const marks = [marked(1), marked(2), ...result]
    const failed = { progressDays: 1, successfulDays: 2, missedDays: 1, missedDates: [day(3)] }
    assert.deepEqual(progress(marks, [3], 3), failed)
    assert.deepEqual(progress(marks, [3], 4), failed)
    assert.equal(progress(marks, [], 4).progressDays, result.length ? (result[0].progress_neutral ? 2 : 3) : 1)
  }
})

test('several excluded days replay in order, never go below zero and leave other tasks untouched', () => {
  const marks = [marked(1), marked(2), marked(3), marked(4)]
  assert.deepEqual(progress(marks, [1, 2, 4, 5]), {
    progressDays: 0, successfulDays: 1, missedDays: 3, missedDates: [day(1), day(2), day(4)],
  })
  const other = { ...nutrition, task_kind: null, title: 'Read' }
  assert.equal(progress(marks, [2], 4, other).progressDays, 4)
  const legacy = { ...other, title: 'Телостроительство : Питание' }
  assert.equal(progress(marks, [2], 4, legacy).progressDays, 2)
  const inverted = { ...other, inverted_logic: true, inverted_logic_history: [{ effective_on: day(1), inverted_logic: true }] }
  assert.deepEqual(progress([marked(2), marked(3, true)], [1, 2, 4], 4, inverted), {
    progressDays: 0, successfulDays: 1, missedDays: 1, missedDates: [day(2)],
  })
})

test('an explicit failure can reduce a full nutrition counter, ordinary days still respect the cap', () => {
  const task = { ...nutrition, habit_days: 2 }
  const marks = [marked(1), marked(2), marked(5)]
  assert.equal(progress(marks, [4], 4, task).progressDays, 1)
  assert.equal(progress(marks, [4], 5, task).progressDays, 2)
  assert.deepEqual(progress(marks, [], 5, task), {
    progressDays: 2, successfulDays: 2, missedDays: 0, missedDates: [],
  })
})

test('the per-user exclusion survives reload, is idempotent and can only be removed by its owner', async () => {
  const migration = await readFile(new URL('../supabase/add_nutrition_day_exclusions.sql', import.meta.url), 'utf8')
  const schema = await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8')
  assert.ok(schema.replaceAll('\r\n', '\n').includes(migration.replaceAll('\r\n', '\n').trim()))
  const db = new PGlite()
  const owner = 'a7000000-0000-4000-8000-000000000001'
  const other = 'a7000000-0000-4000-8000-000000000002'
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$
        select current_setting('request.jwt.claim.sub')::uuid
      $$;
      grant usage on schema auth to authenticated;
      create table public.profiles (id uuid primary key, time_zone text);
      insert into public.profiles values ('${owner}', 'Europe/Moscow'), ('${other}', null);
      grant select on public.profiles to authenticated;
    `)
    await db.exec(migration)
    await db.exec(`set role authenticated; set request.jwt.claim.sub = '${owner}'`)
    const insert = `insert into public.nutrition_day_exclusions (user_id, logged_on)
      values ($1, timezone('Europe/Moscow', now())::date + $2::integer)
      on conflict (user_id, logged_on) do nothing`
    await db.query(insert, [owner, 0])
    await db.query(insert, [owner, 0])
    await db.query(insert, [owner, -1])
    await assert.rejects(db.query(insert, [other, 0]), { code: '42501' })
    await assert.rejects(db.query(insert, [owner, 1]), { code: '42501' })
    await db.exec('reset role')
    await db.exec(migration)
    await db.exec(`set role authenticated; set request.jwt.claim.sub = '${other}'`)
    assert.equal((await db.query('select * from public.nutrition_day_exclusions')).rows.length, 0)
    assert.equal((await db.query('delete from public.nutrition_day_exclusions')).affectedRows, 0)
    await db.exec(`set request.jwt.claim.sub = '${owner}'`)
    assert.equal((await db.query('select * from public.nutrition_day_exclusions')).rows.length, 2)
    await db.query(`delete from public.nutrition_day_exclusions
      where user_id = $1 and logged_on = timezone('Europe/Moscow', now())::date`, [owner])
    assert.equal((await db.query('select * from public.nutrition_day_exclusions')).rows.length, 1)
    await db.exec('reset role; set role anon')
    await assert.rejects(db.query('select * from public.nutrition_day_exclusions'), { code: '42501' })
  } finally {
    await db.close()
  }
})
