import test from 'node:test'
import assert from 'node:assert/strict'
import { externalMealToFood, validateExternalMealInput, validateExternalMealCommand, isCalendarDate, isExternalMealTableMissing, normalizeFoodLog, getExternalShopping, validateFoodBatch } from '../src/lib/external-meals.ts'
import { readDatabaseOnce, invalidateDatabaseReads } from '../src/lib/database-read-cache.ts'
import { combinePlanNutrition } from '../src/lib/external-meals.ts'

const meal = { planned_on: '2026-12-04', name: 'Банановые оладьи', kcal: 795, protein_g: 48.6, fat_g: 18, carbs_g: 107.4, weight_grams: 619, ingredients: [{ name: 'Банан', weight_grams: 124 }, { name: 'Йогурт', weight_grams: 280 }, { name: 'Мука', weight_grams: 100 }, { name: 'Яйца', weight_grams: 115 }] }
const command = { schema_version: 1, external_request_id: 'a6000000-0000-4000-8000-000000000001', date: meal.planned_on, name: meal.name, kcal: meal.kcal, protein_g: meal.protein_g, fat_g: meal.fat_g, carbs_g: meal.carbs_g, weight_grams: meal.weight_grams, ingredients: meal.ingredients }

test('full/optional/zero meals, date, limits and structure validation', () => {
  assert.deepEqual(validateExternalMealInput(meal), meal)
  const optional = { ...meal, weight_grams: undefined, ingredients: undefined, kcal: 0 }
  assert.equal(validateExternalMealInput(optional).weight_grams, null)
  assert.deepEqual(validateExternalMealInput(optional).ingredients, [])
  assert.equal(validateExternalMealInput({ ...meal, weight_grams: 500 }).ingredients.length, 4) // no weight equality requirement
  for (const date of ['2026-02-29', '2026-04-31', '0000-01-01', '2026-12-04T00:00:00Z', '2026-2-03']) assert.equal(isCalendarDate(date), false)
  assert.equal(isCalendarDate('2028-02-29'), true)
  for (const patch of [{ name: ' ' }, { name: 'a'.repeat(121) }, { kcal: NaN }, { fat_g: Infinity }, { carbs_g: -1 }, { protein_g: 1e10 }, { kcal: 1.111 }, { weight_grams: 0 }, { weight_grams: 1.11 }, { ingredients: {} }, { ingredients: [null] }, { ingredients: [{ name: 'x', weight_grams: 0 }] }, { ingredients: Array(101).fill({ name: 'x', weight_grams: 1 }) }]) assert.throws(() => validateExternalMealInput({ ...meal, ...patch }))
})

test('external-only and mixed totals include all meals without fabricating unknown weights', () => {
  const empty = { weight: 0, calories: 0, proteins: 0, fats: 0, carbohydrates: 0 }
  assert.equal(combinePlanNutrition(empty, [meal, meal]).totals.calories, 1590)
  const base = { weight: 100, calories: 200, proteins: 10, fats: 5, carbohydrates: 20 }
  const totals = combinePlanNutrition(base, [meal, { ...meal, weight_grams: null }])
  assert.equal(totals.totals.calories, 1790)
  assert.equal(totals.totals.weight, 719)
  assert.equal(totals.hasUnknownWeight, true)
  assert.equal(totals.totals.proteins, 107.2)
  assert.equal(base.weight, 100)
})

test('real XLSX round trip preserves catalog UUID and external namespace, weights, prices and notes', async () => {
  const { default: writeExcelFile } = await import('write-excel-file/node')
  const { readSheet } = await import('read-excel-file/node')
  const catalogId = 'a6000000-0000-4000-8000-000000000099'
  const external = getExternalShopping([{ ...meal, id: 'm' }]).items[0]
  const headers = ['Продукт', 'Вес', 'Вес покупки', 'Цена', 'Стоимость', 'Примечание', 'ID продукта']
  const rows = [headers, ['Обычный продукт', 100, 1000, 250, null, 'catalog note', catalogId], [external.name, external.weightGrams, 500, 300, null, 'external note', external.productId]]
  const buffer = await writeExcelFile(rows.map((row) => row.map((value) => value == null ? null : { value, ...(typeof value === 'number' ? { type: Number } : {}) })), { sheet: 'Закупки' }).toBuffer()
  const parsed = await readSheet(buffer, 'Закупки')
  const imported = new Map(parsed.slice(1).map((row) => [row[6], { weight: row[2], price: row[3], note: row[5] }]))
  assert.deepEqual(imported.get(catalogId), { weight: 1000, price: 250, note: 'catalog note' })
  assert.deepEqual(imported.get(external.productId), { weight: 500, price: 300, note: 'external note' })
})

test('future command rejects identity injection, unknown schema and bad UUID; keeps calendar date', () => {
  assert.equal(validateExternalMealCommand(command).date, '2026-12-04')
  for (const patch of [{ user_id: 'u' }, { source: 'manual' }, { schema_version: 2 }, { external_request_id: 'bad' }, { weight_grams: null }, { ingredients: null }]) assert.throws(() => validateExternalMealCommand({ ...command, ...patch }))
})

test('conversion preserves source, requests weight, rejects zero/out-of-range package before writing', () => {
  const copy = structuredClone(meal)
  const food = externalMealToFood(meal)
  assert.equal(food.weightGrams, 619)
  assert.equal(food.nutritionIsSnapshot, true)
  assert.equal(food.caloriesPer100g, 79500 / 619)
  assert.deepEqual(meal, copy)
  assert.throws(() => externalMealToFood({ ...meal, weight_grams: null }), /вес/)
  assert.equal(externalMealToFood({ ...meal, weight_grams: null }, 600).weightGrams, 600)
  assert.throws(() => externalMealToFood({ ...meal, kcal: 0 }), /Нулевую/)
  assert.throws(() => externalMealToFood({ ...meal, kcal: 0.01, weight_grams: 1000 }), /Нулевую/)
  assert.throws(() => externalMealToFood({ ...meal, weight_grams: 0.1 }))
  assert.throws(() => validateFoodBatch([food, { ...food, weightGrams: 0 }]))
})

test('round trip food schema precision and analytic error bound for each macro', () => {
  const food = externalMealToFood(meal)
  const storedWeight = Math.round(food.weightGrams * 10) / 10
  const fields = [['caloriesPer100g', 'kcal'], ['proteinsPer100g', 'protein_g'], ['fatsPer100g', 'fat_g'], ['carbohydratesPer100g', 'carbs_g']]
  for (const [field, totalField] of fields) {
    const storedRate = Math.round(food[field] * 100) / 100
    const consumed = storedWeight * storedRate / 100
    assert.ok(Math.abs(consumed - meal[totalField]) <= storedWeight * 0.005 / 100 + 1e-10)
  }
  assert.ok(Math.abs(storedWeight * (Math.round(food.caloriesPer100g * 100) / 100) / 100 - 794.9817) < 1e-10)
})

test('zero snapshot macros never restored from same-name catalog; legacy behavior remains', () => {
  const product = { proteins_per_100g: 10, fats_per_100g: 20, carbohydrates_per_100g: 30 }
  const products = new Map([['same', product]])
  const log = { product_name: 'Same', proteins_per_100g: 0, fats_per_100g: 0, carbohydrates_per_100g: 0 }
  assert.equal(normalizeFoodLog({ ...log, nutrition_is_snapshot: true }, products).proteins_per_100g, 0)
  assert.equal(normalizeFoodLog(log, products).proteins_per_100g, 10)
})

test('shopping IDs separate external ingredients/catalog and survive reorder/weight edit', () => {
  const a = { ...meal, id: 'a' }, b = { ...meal, id: 'b' }, missing = { ...meal, id: 'c', ingredients: [] }
  const result = getExternalShopping([a, b, missing])
  assert.equal(result.items.length, 8)
  assert.equal(new Set(result.items.map((item) => item.productId)).size, 8)
  assert.ok(result.items.every((item) => item.productId.startsWith('external:')))
  assert.equal(result.omitted[0], meal.name)
  const reordered = getExternalShopping([{ ...a, ingredients: [...a.ingredients].reverse().map((i) => ({ ...i, weight_grams: i.weight_grams + 1 })) }])
  assert.deepEqual(result.items.slice(0, 4).map((i) => i.productId).sort(), reordered.items.map((i) => i.productId).sort())
  assert.equal(getExternalShopping([{ ...a, ingredients: [a.ingredients[0], a.ingredients[0]] }]).items.length, 2)
})

test('only targeted missing-table errors become migration notice', () => {
  assert.equal(isExternalMealTableMissing({ code: 'PGRST205', message: "Could not find the table 'public.external_meal_plans' in schema cache" }), true)
  for (const error of [{ code: '42501', message: 'permission denied external_meal_plans' }, { code: '42P01', message: 'relation other does not exist' }, { code: 'PGRST301', message: 'JWT expired' }, { message: 'Failed to fetch' }]) assert.equal(isExternalMealTableMissing(error), false)
})

test('cache coalesces, retries failures and prevents stale result recaching', async () => {
  let calls = 0, finish
  const key = 'external-test-cache'
  const first = readDatabaseOnce(key, () => { calls++; return new Promise((resolve) => { finish = resolve }) })
  assert.equal(readDatabaseOnce(key, () => { calls++; return [] }), first)
  invalidateDatabaseReads(key)
  finish(['old'])
  await first
  assert.deepEqual(await readDatabaseOnce(key, async () => { calls++; return ['new'] }), ['new'])
  assert.equal(calls, 2)
  invalidateDatabaseReads(key)
  await assert.rejects(readDatabaseOnce(key, async () => { throw Error('network') }))
  assert.deepEqual(await readDatabaseOnce(key, async () => ['retry']), ['retry'])
})
