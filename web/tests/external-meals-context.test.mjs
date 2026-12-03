import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import * as cache from '../src/lib/database-read-cache.ts'
import * as meals from '../src/lib/external-meals.ts'
import { isoDateInTimeZone } from '../src/lib/dates.ts'

const transpile = (source) => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2023 } }).outputText
const fixture = { id: 'm', user_id: 'a', planned_on: '2026-12-04', name: 'External', kcal: 100, protein_g: 0, fat_g: 0, carbs_g: 0, weight_grams: 100, ingredients: [], source: 'manual', external_request_id: null }
const tick = () => new Promise((resolve) => setImmediate(resolve))

// Small hook runner: state, memo and effect lifetimes; all database calls mocked.
function harness(database) {
  const slots = [], layouts = [], effects = []
  let cursor = 0, userId
  const memo = (factory, deps) => {
    const index = cursor++, old = slots[index]
    if (!old || deps.some((item, i) => !Object.is(item, old.deps[i]))) slots[index] = { value: factory(), deps }
    return slots[index].value
  }
  const effect = (queue) => (factory, deps) => {
    const index = cursor++, old = slots[index]
    if (!old || deps.some((item, i) => !Object.is(item, old.deps[i]))) {
      slots[index] = { deps, cleanup: old?.cleanup }
      queue.push(() => { slots[index].cleanup?.(); slots[index].cleanup = factory() })
    }
  }
  const react = {
    useMemo: memo, useCallback: (callback, deps) => memo(() => callback, deps),
    useRef: (initial) => { const index = cursor++; return slots[index] ??= { current: initial } },
    useState: (initial) => { const index = cursor++; slots[index] ??= { value: typeof initial === 'function' ? initial() : initial }; return [slots[index].value, (update) => { slots[index].value = typeof update === 'function' ? update(slots[index].value) : update }] },
    useLayoutEffect: effect(layouts), useEffect: effect(effects),
  }
  const exports = {}
  vm.runInNewContext(transpile(fs.readFileSync(new URL('../src/hooks/useExternalMealPlans.ts', import.meta.url), 'utf8')), {
    exports, AbortSignal, require: (path) => path === 'react' ? react : path.includes('database-read-cache') ? cache : path.includes('external-meals') ? meals : { requireSupabase: () => database },
  })
  const render = (nextUser = userId) => {
    userId = nextUser
    cursor = 0
    const result = exports.useExternalMealPlans(userId)
    while (layouts.length) layouts.shift()()
    while (effects.length) effects.shift()()
    return result
  }
  const settle = async () => { await tick(); return render() }
  const unmount = () => slots.forEach((slot) => slot?.cleanup?.())
  return { render, settle, unmount }
}

function databaseMock() {
  const state = { rows: [structuredClone(fixture)], error: null, gate: null, reads: 0, writes: 0 }
  const database = { from: () => {
    let action = 'read', data, id, owner
    const query = {
      insert: (input) => { action = 'insert'; data = input; return query },
      update: (input) => { action = 'update'; data = input; return query },
      delete: () => { action = 'delete'; return query },
      eq: (key, value) => { if (key === 'id') id = value; if (key === 'user_id') owner = value; return query },
      select: () => query, order: () => query, abortSignal: () => query,
      range: async () => {
        state.reads++
        const rows = state.rows.filter((row) => row.user_id === owner).map((row) => ({ ...row })), error = state.error
        if (state.gate) await state.gate
        return { data: error ? null : rows, error }
      },
      single: async () => {
        state.writes++
        if (state.error) return { error: state.error }
        let row
        if (action === 'insert') { row = { ...fixture, ...data, id: 'new-' + state.writes }; state.rows.push(row) }
        else { row = { ...state.rows.find((item) => item.id === id && item.user_id === owner), ...data }; state.rows = state.rows.map((item) => item.id === id && item.user_id === owner ? row : item) }
        return { data: row }
      },
      then: (resolve) => { if (action === 'delete') { state.writes++; state.rows = state.rows.filter((row) => !(row.id === id && row.user_id === owner)); resolve({ error: state.error }) } },
    }
    return query
  } }
  return { state, database }
}

test('context loads once, CRUD persists on reload and refresh keeps prior rows on network/access errors', async () => {
  const { database, state } = databaseMock(), runner = harness(database)
  runner.render('a')
  let view = await runner.settle()
  assert.equal(view.externalMealPlans.length, 1)
  runner.render(); runner.render()
  assert.equal(state.reads, 1)
  await view.createExternalMealPlan({ ...fixture, name: 'second' })
  view = runner.render()
  assert.equal(view.externalMealPlans.length, 2)
  await view.updateExternalMealPlan('m', { ...fixture, kcal: 222 })
  await view.refreshExternalMealPlans()
  view = runner.render()
  assert.equal(view.externalMealPlans.find((row) => row.id === 'm').kcal, 222)
  state.error = { code: '42501', message: 'permission denied external_meal_plans' }
  await view.refreshExternalMealPlans()
  view = runner.render()
  assert.equal(view.externalMealPlansAvailability, 'available')
  assert.equal(view.externalMealPlans.length, 2)
  assert.match(view.externalMealPlansError, /permission/)
  state.error = null
  await view.deleteExternalMealPlan('m')
  await view.refreshExternalMealPlans()
  view = runner.render()
  assert.equal(view.externalMealPlans.length, 1)
  runner.unmount()
})

test('missing table is cached without polling and explicit refresh recovers after migration', async () => {
  const { database, state } = databaseMock(), runner = harness(database)
  state.error = { code: 'PGRST205', message: 'Could not find public.external_meal_plans' }
  runner.render('missing-user')
  let view = await runner.settle()
  assert.equal(view.externalMealPlansAvailability, 'missing')
  runner.render(); await tick()
  assert.equal(state.reads, 1)
  state.error = null
  await view.refreshExternalMealPlans()
  view = runner.render()
  assert.equal(view.externalMealPlansAvailability, 'available')
  runner.unmount()
})

test('late account response, stale actions and logout cannot leak external meals', async () => {
  const { database, state } = databaseMock(), runner = harness(database)
  let release
  state.gate = new Promise((resolve) => { release = resolve })
  const old = runner.render('a')
  await tick()
  state.gate = null
  runner.render('b')
  await runner.settle()
  release()
  await tick()
  let view = runner.render()
  assert.equal(view.externalMealPlans.length, 0)
  await assert.rejects(old.createExternalMealPlan(fixture), /Сессия/)
  assert.equal(state.writes, 0)
  view = runner.render(null)
  assert.equal(view.externalMealPlans.length, 0)
  runner.unmount()
})

test('refresh racing update is ordered; stale read never overwrites later mutation', async () => {
  const { database, state } = databaseMock(), runner = harness(database)
  runner.render('a')
  let view = await runner.settle(), release
  state.gate = new Promise((resolve) => { release = resolve })
  const refresh = view.refreshExternalMealPlans()
  await tick()
  const mutation = view.updateExternalMealPlan('m', { ...fixture, kcal: 456 })
  release(); state.gate = null
  await Promise.all([refresh, mutation])
  view = runner.render()
  assert.equal(view.externalMealPlans[0].kcal, 456)
  runner.unmount()
})

test('actual logFoodsToday method validates all, inserts once, uses returned rounded rows and snapshot flag', async () => {
  const source = fs.readFileSync(new URL('../src/context/DataContext.tsx', import.meta.url), 'utf8')
  const method = source.slice(source.indexOf('      async logFoodsToday('), source.indexOf('      async logFoodOnDate(')).trim().replace(/,$/, '')
  const foodHistoryLogsRef = { current: [] }
  let foodLogs = [], history = [], writes = 0, sent, ids = 0
  const context = {
    user: { id: 'a' }, profile: { time_zone: 'Europe/Moscow' }, validateFoodBatch: meals.validateFoodBatch,
    isoDateInTimeZone: (zone) => isoDateInTimeZone(zone, new Date('2026-12-03T22:00:00Z')),
    createClientUuid: () => String(++ids), foodHistoryLogsRef,
    setFoodLogs: (fn) => { foodLogs = fn(foodLogs) }, setFoodHistoryLogs: (rows) => { history = rows },
    requireSupabase: () => ({ from: () => ({ insert: (rows) => {
      writes++; sent = rows
      return { select: async () => ({ data: rows.map((row) => ({ ...row, weight_grams: Math.round(row.weight_grams * 10) / 10, calories_per_100g: Math.round(row.calories_per_100g * 100) / 100 })) }) }
    } }) }),
  }
  const action = vm.runInNewContext(transpile(`const action = {${method}}; action.logFoodsToday`), context)
  const food = meals.externalMealToFood(fixture)
  await assert.rejects(action([food, { ...food, caloriesPer100g: 0 }]))
  assert.equal(writes, 0)
  await action([{ ...food, caloriesPer100g: 12.3456 }, { ...food, nutritionIsSnapshot: false }])
  assert.equal(writes, 1)
  assert.equal(sent[0].nutrition_is_snapshot, true)
  assert.equal(sent[1].nutrition_is_snapshot, false)
  assert.equal(sent[0].logged_on, '2026-12-04')
  assert.equal(foodLogs[0].calories_per_100g, 12.35)
  assert.equal(history.length, 2)
  await action([{ ...food, nutritionIsSnapshot: false }])
  assert.equal(sent[0].nutrition_is_snapshot, undefined) // works before migration
})
