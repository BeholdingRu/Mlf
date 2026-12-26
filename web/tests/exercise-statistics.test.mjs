import test from 'node:test'
import assert from 'node:assert/strict'
import { getRepetitionAveragesBySet } from '../src/lib/exercise-statistics.ts'

const drop = (...repetitions) => ({ drop_set_enabled: true, drop_set_parameters: repetitions.map((value) => ({ repetitions: value })) })
const normal = (repetitions, sets) => ({ drop_set_enabled: false, repetitions, sets })

test('drop-set repetitions are averaged separately by set, including ordinary executions where present', () => {
  assert.deepEqual(getRepetitionAveragesBySet([drop(12, 10, 8), drop(10, 8), normal(6, 2)]), [28 / 3, 8, 8])
  assert.deepEqual(getRepetitionAveragesBySet([drop(12, 10, 8)]), [12, 10, 8])
  assert.equal(getRepetitionAveragesBySet([normal(10, 3)]), null)
})
