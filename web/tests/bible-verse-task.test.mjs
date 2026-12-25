import test from 'node:test'
import assert from 'node:assert/strict'
import { isBibleVerseTaskTitle } from '../src/lib/bible-books.ts'

test('Bible verse task detection supports inflections and additional words', () => {
  for (const title of ['Стих Библии', 'Выучить стих из Библии', 'Чтение стихов Библии', 'Размышление над библейским стихом']) {
    assert.equal(isBibleVerseTaskTitle(title), true, title)
  }
  for (const title of ['Чтение Библии', 'Выучить стихотворение', 'Стих о природе', 'Библия']) {
    assert.equal(isBibleVerseTaskTitle(title), false, title)
  }
})
