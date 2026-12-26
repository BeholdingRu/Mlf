import type { ScheduledExercise } from './types'

/** Averages repetitions by set when at least one execution is a drop set. */
export function getRepetitionAveragesBySet(exercises: ScheduledExercise[]): (number | null)[] | null {
  const maxDropSets = exercises.reduce((max, exercise) => (
    exercise.drop_set_enabled ? Math.max(max, exercise.drop_set_parameters?.length ?? 0) : max
  ), 0)
  if (!maxDropSets) return null

  return Array.from({ length: maxDropSets }, (_, index) => {
    const values: number[] = []
    for (const exercise of exercises) {
      const repetitions = exercise.drop_set_enabled
        ? exercise.drop_set_parameters?.[index]?.repetitions
        : index < (exercise.sets ?? 0) ? exercise.repetitions : null
      if (typeof repetitions === 'number' && Number.isFinite(repetitions)) values.push(repetitions)
    }
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
  })
}
