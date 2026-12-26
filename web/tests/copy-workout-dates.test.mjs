import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCopiedWorkoutRows } from '../src/lib/copy-workout.ts'

const exercise = (id, planned_on, sort_order, extra = {}) => ({
  id, planned_on, sort_order, user_id: 'user', exercise_name: id, category: 'Спина',
  exercise_type: 'Свободные веса / в блоке', rest_timer_enabled: true, double_volume: false,
  weight_kg: 50, repetitions: 10, sets: 2, rest_duration: '01:00',
  parameters_locked: true, completed: true, ...extra,
})

test('one batch copies edited exercises to all selected dates, preserving order and existing workouts', () => {
  const source = [exercise('b', '2026-12-01', 1), exercise('a', '2026-12-01', 0), exercise('existing', '2027-01-03', 5)]
  const before = structuredClone(source)
  const rows = buildCopiedWorkoutRows('user', source, '2026-12-01', ['2026-12-31', '2027-01-03', '2026-12-31'], {
    a: { weight_kg: 65, repetitions: 8, sets: 2, rest_duration: '01:00' },
  })
  assert.deepEqual(rows.map(({ planned_on, exercise_name, sort_order }) => [planned_on, exercise_name, sort_order]), [
    ['2026-12-31', 'a', 0], ['2026-12-31', 'b', 1], ['2027-01-03', 'a', 6], ['2027-01-03', 'b', 7],
  ])
  assert.deepEqual(rows.filter((row) => row.exercise_name === 'a').map((row) => [row.weight_kg, row.repetitions]), [[65, 8], [65, 8]])
  assert.ok(rows.every((row) => !row.completed && !row.parameters_locked))
  assert.deepEqual(source, before)
})

test('drop-set details are copied to every day and invalid or source dates are rejected before insertion', () => {
  const rows = [{ weight_kg: 50, repetitions: 10, rest_duration: '01:00' }, { weight_kg: 40, repetitions: 8, rest_duration: '00:30' }]
  const source = [exercise('a', '2026-12-01', 0, { drop_set_enabled: true, drop_set_parameters: rows })]
  const copied = buildCopiedWorkoutRows('user', source, '2026-12-01', ['2026-12-02', '2026-12-03'])
  assert.deepEqual(copied.map((row) => row.drop_set_parameters), [rows, rows])
  assert.throws(() => buildCopiedWorkoutRows('user', source, '2026-12-01', []))
  assert.throws(() => buildCopiedWorkoutRows('user', source, '2026-12-01', ['2026-12-02', '2026-12-01']))
  assert.throws(() => buildCopiedWorkoutRows('user', source, '2026-12-01', ['2026-02-30']))
})

test('edited drop-set parameters survive copying to every date without changing the source', () => {
  const originalRows = [{ weight_kg: 50, repetitions: 10, rest_duration: '01:00' }, { weight_kg: 40, repetitions: 8, rest_duration: '00:30' }]
  const source = [exercise('a', '2026-12-01', 0, { drop_set_enabled: true, drop_set_parameters: originalRows })]
  const editedRows = [{ weight_kg: 55, repetitions: 9, rest_duration: '01:10' }, { weight_kg: 35, repetitions: 12, rest_duration: '00:45' }]
  const rows = buildCopiedWorkoutRows('user', source, '2026-12-01', ['2026-12-02', '2026-12-03'], {
    a: { weight_kg: 55, repetitions: 9, rest_duration: '01:10', sets: 2, drop_set_parameters: editedRows },
  })
  assert.deepEqual(rows.map((row) => row.drop_set_parameters), [editedRows, editedRows])
  assert.deepEqual(source[0].drop_set_parameters, originalRows)
  assert.throws(() => buildCopiedWorkoutRows('user', source, '2026-12-01', ['2026-12-02'], {
    a: { drop_set_parameters: [originalRows[0], { ...originalRows[1], repetitions: 0 }] },
  }))
})
