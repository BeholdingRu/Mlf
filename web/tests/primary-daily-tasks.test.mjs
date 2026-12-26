import test from 'node:test'
import assert from 'node:assert/strict'
import { getPrimaryDailyTasks } from '../src/lib/daily-task-order.ts'

const task = (id, title, sort_order, extra = {}) => ({
  id, title, sort_order, created_at: '2026-01-01T00:00:00Z', withdrawal_syndrome: false, inverted_logic: false, ...extra,
})
const ids = (items) => items.map((item) => item.id)

test('main tasks follow the displayed order and end at the first separator', () => {
  const a = task('a', 'Первая', 0)
  const b = task('b', 'Вторая', 1)
  const c = task('c', 'Третья', 2)
  const s1 = task('s1', '__mlf_task_separator_1__', 3)
  const s2 = task('s2', '__mlf_task_separator_2__', 4)
  const habit = task('habit', 'Привычка', 5, { withdrawal_syndrome: true })
  const tasks = [a, b, c, habit]
  assert.deepEqual(ids(getPrimaryDailyTasks(tasks, [s1, s2], ['b', 'a', 's1', 'c', 's2', 'habit'], false)), ['b', 'a'])
  assert.deepEqual(ids(getPrimaryDailyTasks(tasks, [s1, s2], ['a', 'c', 's2', 'b', 's1'], false)), ['a', 'c'])
  assert.deepEqual(ids(getPrimaryDailyTasks(tasks, [], [], false)), ['a', 'b', 'c', 'habit'])
  assert.deepEqual(ids(getPrimaryDailyTasks(tasks, [s1], ['s1', 'a', 'b', 'c'], false)), [])
})
