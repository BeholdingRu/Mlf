import test from 'node:test'
import assert from 'node:assert/strict'
import { getWorkoutMonthSummary, formatWorkedWeight } from '../src/lib/workout-month-summary.ts'

const exercise = (planned_on, completed, weight_kg) => ({
  planned_on, completed, weight_kg, repetitions: 10, sets: 2,
  exercise_type: 'Свободные веса / в блоке', double_volume: false,
})

test('future month with planned workouts shows the plan but no extrapolation without elapsed days', () => {
  const exercises = [
    exercise('2026-12-10', true, 50),
    exercise('2027-01-05', false, 100),
    exercise('2027-01-15', false, 50),
  ]
  const now = new Date(2026, 11, 27)
  const summary = getWorkoutMonthSummary(exercises, new Date(2027, 0, 1), now)
  assert.equal(summary.showMonthForecast, true)
  assert.equal(summary.forecastWorkedWeight, null)
  assert.equal(summary.plannedWorkedWeight, 3000)
  assert.deepEqual(summary.plannedMonthComparisons, ['+200%', '—', '—'])
  assert.deepEqual(summary.previousMonthComparisons, ['—', '—', '—'])
  assert.equal(getWorkoutMonthSummary(exercises, new Date(2027, 1, 1), now).showMonthForecast, false)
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
  assert.equal(summary.forecastWorkedWeight, 6200)
  assert.equal(summary.showMonthForecast, true)
  assert.deepEqual(summary.workedWeightComparisons, ['+100%', '+0%', '—'])
  assert.deepEqual(summary.previousMonthComparisons, ['+520%', '+210%', '—'])
  assert.deepEqual(summary.plannedMonthComparisons, ['+200%', '+50%', '—'])
  assert.equal(formatWorkedWeight(2000), '2 т')
  assert.equal(formatWorkedWeight(999), '999 кг')
  assert.equal(getWorkoutMonthSummary(exercises, new Date(2026, 10, 1), new Date(2026, 11, 10)).showMonthForecast, false)
  assert.equal(getWorkoutMonthSummary(exercises, new Date(2026, 11, 1), new Date(2026, 11, 31)).showMonthForecast, false)
})
