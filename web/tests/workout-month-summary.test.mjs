import test from 'node:test'
import assert from 'node:assert/strict'
import { getWorkoutMonthSummary, formatWorkedWeight } from '../src/lib/workout-month-summary.ts'

const exercise = (planned_on, completed, weight_kg) => ({
  planned_on, completed, weight_kg, repetitions: 10, sets: 2,
  exercise_type: 'Свободные веса / в блоке', double_volume: false,
})

test('future month with planned workouts shows the plan forecast', () => {
  const exercises = [
    exercise('2026-12-10', true, 50),
    exercise('2026-12-28', false, 50),
    exercise('2027-01-05', false, 100),
    exercise('2027-01-15', false, 50),
  ]
  const now = new Date(2026, 11, 27)
  const summary = getWorkoutMonthSummary(exercises, new Date(2027, 0, 1), now)
  assert.equal(summary.showPlanForecast, true)
  assert.equal(summary.plannedWorkedWeight, 3000)
  assert.deepEqual(summary.previousWorkedWeights, [1000, 0, 0])
  assert.deepEqual(summary.plannedMonthComparisons, ['+50%', '—', '—'])
  assert.equal(getWorkoutMonthSummary(exercises, new Date(2027, 1, 1), now).showPlanForecast, false)
})

test('month summary uses completed and planned volume, comparing with three preceding months', () => {
  const exercises = [
    exercise('2026-12-10', true, 100),
    exercise('2026-12-20', false, 50),
    exercise('2026-11-10', true, 50),
    exercise('2026-10-10', true, 100),
  ]
  const summary = getWorkoutMonthSummary(exercises, new Date(2026, 11, 1), new Date(2026, 11, 10))
  assert.equal(summary.workedWeight, 2000)
  assert.equal(summary.plannedWorkedWeight, 3000)
  assert.equal(summary.showPlanForecast, true)
  assert.deepEqual(summary.workedWeightComparisons, ['+100%', '+0%', '—'])
  assert.deepEqual(summary.plannedMonthComparisons, ['+200%', '+50%', '—'])
  assert.equal(formatWorkedWeight(2000), '2 т')
  assert.equal(formatWorkedWeight(999), '999 кг')
  assert.equal(getWorkoutMonthSummary(exercises, new Date(2026, 10, 1), new Date(2026, 11, 10)).showPlanForecast, false)
  assert.equal(getWorkoutMonthSummary(exercises, new Date(2026, 11, 1), new Date(2026, 11, 31)).showPlanForecast, false)
})

test('history reaches the earliest exercise and retains months without exercises', () => {
  const exercises = [exercise('2026-03-15', true, 50), exercise('2026-11-15', true, 100), exercise('2026-12-01', true, 100)]
  const summary = getWorkoutMonthSummary(exercises, new Date(2026, 11, 1), new Date(2026, 11, 10))
  assert.equal(summary.historyWeights.length, 9)
  assert.equal(summary.historyWeights[0], 2000)
  assert.equal(summary.historyWeights[1], 0)
  assert.equal(summary.historyWeights[8], 1000)
  assert.equal(summary.workedWeightHistoryComparisons[8], '+100%')
})
