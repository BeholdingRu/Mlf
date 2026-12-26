import test from 'node:test'
import assert from 'node:assert/strict'
import { exerciseActivityKey, getExerciseGroupActivity, getIndividualExerciseActivity } from '../src/lib/exercise-group-activity.ts'

const done = (category, planned_on, extra = {}) => ({ category, planned_on, completed: true, ...extra })

test('activity shows each group’s share of all completed exercises in the last 30 calendar days', () => {
  const history = [
    ...Array.from({ length: 80 }, () => done('Спина', '2026-12-01')),
    ...Array.from({ length: 20 }, () => done('Ноги', '2026-12-30')),
    done('Грудь', '2026-11-30'),
    done('Грудь', '2026-12-31'),
    done('Грудь', '2026-12-21', { completed: false }),
  ]
  const activity = getExerciseGroupActivity(history, '2026-12-30')
  assert.deepEqual(activity.get('Спина'), { executions: 80, percent: 80 })
  assert.deepEqual(activity.get('Ноги'), { executions: 20, percent: 20 })
  assert.equal(activity.has('Грудь'), false)
  assert.equal(getExerciseGroupActivity([], '2026-12-30').size, 0)
})

test('individual exercise shares use all completed exercises as the denominator', () => {
  const row = (name, category, date, type = 'Собственный вес', completed = true) => ({
    exercise_name: name, category, planned_on: date, exercise_type: type, completed,
  })
  const history = [
    row('Тяга', 'Спина', '2026-12-01'),
    row(' ТЯГА ', 'Спина', '2026-12-25'),
    row('Тяга', 'Спина', '2026-12-25', 'Свободные веса / в блоке'),
    row('Присед', 'Ноги', '2026-12-26'),
    row('Тяга', 'Спина', '2026-11-30'),
    row('Тяга', 'Спина', '2026-12-31'),
    row('Тяга', 'Спина', '2026-12-20', 'Собственный вес', false),
  ]
  const activity = getIndividualExerciseActivity(history, '2026-12-30')
  assert.deepEqual(activity.get(exerciseActivityKey('Спина', 'тяга', 'Собственный вес')), { executions: 2, percent: 50 })
  assert.deepEqual(activity.get(exerciseActivityKey('Спина', 'Тяга', 'Свободные веса / в блоке')), { executions: 1, percent: 25 })
  assert.deepEqual(activity.get(exerciseActivityKey('Ноги', 'Присед', 'Собственный вес')), { executions: 1, percent: 25 })
  assert.equal(getIndividualExerciseActivity([], '2026-12-30').size, 0)
})

test('all supported periods include their first day and exclude the preceding day for both scales', () => {
  const today = '2026-12-30'
  for (const days of [30, 60, 90, 120, 360]) {
    const first = new Date(2026, 11, 30)
    first.setDate(first.getDate() - days + 1)
    const previous = new Date(first)
    previous.setDate(previous.getDate() - 1)
    const iso = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    const history = [
      { ...done('Спина', iso(first)), exercise_name: 'Тяга', exercise_type: 'Собственный вес' },
      { ...done('Ноги', iso(previous)), exercise_name: 'Присед', exercise_type: 'Собственный вес' },
    ]
    assert.deepEqual(getExerciseGroupActivity(history, today, days).get('Спина'), { executions: 1, percent: 100 })
    assert.equal(getExerciseGroupActivity(history, today, days).has('Ноги'), false)
    assert.deepEqual(getIndividualExerciseActivity(history, today, days).get(exerciseActivityKey('Спина', 'Тяга', 'Собственный вес')), { executions: 1, percent: 100 })
    assert.equal(getIndividualExerciseActivity(history, today, days).size, 1)
  }
})
