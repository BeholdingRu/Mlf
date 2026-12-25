import test from 'node:test'
import assert from 'node:assert/strict'
import { monthFirstWeekdayIndex } from '../src/lib/dates.ts'

test('weekday columns starting at the first day match every date of the month', () => {
  for (const year of [2024, 2026, 2027]) {
    for (let month = 0; month < 12; month++) {
      const first = monthFirstWeekdayIndex(year, month)
      const days = new Date(year, month + 1, 0).getDate()
      for (let day = 1; day <= days; day++) {
        const displayedWeekday = (first + day - 1) % 7
        const actualWeekday = (new Date(year, month, day).getDay() + 6) % 7
        assert.equal(displayedWeekday, actualWeekday, `${year}-${month + 1}-${day}`)
      }
    }
  }
  assert.equal(monthFirstWeekdayIndex(2026, 9), 3) // 1 October is Thursday
  assert.equal(monthFirstWeekdayIndex(2026, 11), 1) // 1 December is Tuesday
})
