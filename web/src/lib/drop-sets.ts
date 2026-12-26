import type { DropSetParameters, ScheduledExercise, ScheduledExercisePatch } from './types'

export const MAX_EXERCISE_SETS = 8
const WEIGHTED_EXERCISE = 'Свободные веса / в блоке'
const REST_PATTERN = /^\d{2}:[0-5]\d$/

export function validateDropSets(exercise: Pick<ScheduledExercise,
  'exercise_type' | 'sets' | 'weight_kg' | 'repetitions' | 'rest_duration'
  | 'drop_set_enabled' | 'drop_set_parameters'
>) {
  if (!exercise.drop_set_enabled) return
  const rows = exercise.drop_set_parameters
  if (!Number.isInteger(exercise.sets) || !exercise.sets || exercise.sets < 1
    || exercise.sets > MAX_EXERCISE_SETS || !Array.isArray(rows) || rows.length !== exercise.sets) {
    throw new Error('Для дроп-сета задайте параметры каждого подхода. Допустимо от 1 до 8 подходов.')
  }
  for (const [index, row] of rows.entries()) {
    if (!row || !Number.isInteger(row.repetitions) || row.repetitions < 1 || row.repetitions > 2147483647
      || typeof row.rest_duration !== 'string' || !REST_PATTERN.test(row.rest_duration)
      || (exercise.exercise_type === WEIGHTED_EXERCISE
        ? typeof row.weight_kg !== 'number' || !Number.isFinite(row.weight_kg)
          || row.weight_kg < 0 || row.weight_kg > 999999.9
          || Math.abs(row.weight_kg * 10 - Math.round(row.weight_kg * 10)) > 1e-6
        : row.weight_kg !== null)) {
      throw new Error(`Проверьте вес, повторения и время отдыха в подходе ${index + 1}.`)
    }
  }
  const first = rows[0]
  if (first.weight_kg !== exercise.weight_kg || first.repetitions !== exercise.repetitions
    || first.rest_duration !== exercise.rest_duration) {
    throw new Error('Основные параметры должны совпадать с первым подходом.')
  }
}

export function prepareExercisePatch(exercise: ScheduledExercise, patch: ScheduledExercisePatch) {
  if (patch.sets !== undefined && patch.sets !== null
    && (!Number.isInteger(patch.sets) || patch.sets < 1 || patch.sets > MAX_EXERCISE_SETS)) {
    throw new Error('Допустимо от 1 до 8 подходов.')
  }
  const next = { ...exercise, ...patch }
  validateDropSets(next)
  return patch
}

// Copying keeps the remaining sets and applies the edited summary to the first set.
export function copyDropSets(exercise: ScheduledExercise, patch: ScheduledExercisePatch): ScheduledExercisePatch {
  if (!exercise.drop_set_enabled) return patch
  const next = { ...exercise, ...patch }
  if (!Number.isInteger(next.sets) || !next.sets || next.sets < 1 || next.sets > MAX_EXERCISE_SETS) {
    throw new Error('Допустимо от 1 до 8 подходов.')
  }
  const first = {
    weight_kg: next.exercise_type === WEIGHTED_EXERCISE ? next.weight_kg : null,
    repetitions: next.repetitions,
    rest_duration: next.rest_duration ?? '00:00',
  } as DropSetParameters
  const rows = Array.from({ length: next.sets }, (_, index) => ({
    ...(index === 0 ? first : patch.drop_set_parameters?.[index] ?? exercise.drop_set_parameters?.[index] ?? first),
  }))
  const result = { ...patch, drop_set_enabled: true, drop_set_parameters: rows, rest_duration: first.rest_duration }
  return prepareExercisePatch(exercise, result)
}

export function getExerciseSet(exercise: ScheduledExercise, remainingSets: number) {
  if (!exercise.drop_set_enabled) return null
  const index = (exercise.sets ?? 0) - remainingSets
  return exercise.drop_set_parameters?.[index] ?? null
}

export function finishExerciseSet(exercise: ScheduledExercise, remainingSets: number, now = Date.now()) {
  const remaining = Math.max(remainingSets - 1, 0)
  const current = getExerciseSet(exercise, remainingSets)
  const [minutes, seconds] = (current?.rest_duration ?? exercise.rest_duration ?? '00:00').split(':').map(Number)
  const restSeconds = minutes * 60 + seconds
  const restEnabled = exercise.drop_set_enabled || exercise.rest_timer_enabled
  return {
    remainingSets: remaining,
    completed: remaining === 0,
    restEndsAt: remaining > 0 && restEnabled && Number.isFinite(restSeconds) && restSeconds > 0
      ? now + restSeconds * 1000 : null,
    now,
  }
}

export function getExerciseWorkedWeight(exercise: Pick<ScheduledExercise,
  'exercise_type' | 'weight_kg' | 'repetitions' | 'sets' | 'double_volume'
  | 'drop_set_enabled' | 'drop_set_parameters'
>) {
  if (exercise.exercise_type !== WEIGHTED_EXERCISE) return null
  const multiplier = exercise.double_volume ? 2 : 1
  if (exercise.drop_set_enabled) {
    const rows = exercise.drop_set_parameters
    if (!rows || rows.length !== exercise.sets || rows.some(row => row.weight_kg === null)) return null
    return rows.reduce((sum, row) => sum + row.weight_kg! * row.repetitions, 0) * multiplier
  }
  if (exercise.weight_kg === null || exercise.repetitions === null || exercise.sets === null) return null
  return exercise.weight_kg * exercise.repetitions * exercise.sets * multiplier
}
