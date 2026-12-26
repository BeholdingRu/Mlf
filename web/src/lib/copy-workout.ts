import type { ScheduledExercise, ScheduledExercisePatch } from './types'
import { copyDropSets, prepareExercisePatch } from './drop-sets.ts'
import { localISODate, parseISODate } from './dates.ts'

export function buildCopiedWorkoutRows(
  userId: string,
  exercises: ScheduledExercise[],
  sourceDate: string,
  targetDates: string[],
  parameters: Partial<Record<string, ScheduledExercisePatch>> = {},
) {
  const targets = [...new Set(targetDates)]
  if (!targets.length) throw new Error('Выберите хотя бы одну дату для копирования')
  if (targets.some((date) => !/^\d{4}-\d{2}-\d{2}$/.test(date) || localISODate(parseISODate(date)) !== date)) {
    throw new Error('Указана неверная дата тренировки')
  }
  if (targets.includes(sourceDate)) throw new Error('Исходный день не может быть выбран для копирования')
  const source = exercises.filter((exercise) => exercise.planned_on === sourceDate)
    .sort((a, b) => a.sort_order - b.sort_order)
  if (!source.length) throw new Error('В выбранном дне больше нет упражнений')
  return targets.flatMap((targetDate) => {
    const nextSortOrder = exercises.filter((exercise) => exercise.planned_on === targetDate)
      .reduce((maximum, exercise) => Math.max(maximum, exercise.sort_order), -1) + 1
    return source.map((exercise, index) => ({
      user_id: userId,
      planned_on: targetDate,
      exercise_name: exercise.exercise_name,
      category: exercise.category,
      exercise_type: exercise.exercise_type,
      rest_timer_enabled: exercise.rest_timer_enabled,
      double_volume: exercise.double_volume,
      sort_order: nextSortOrder + index,
      weight_kg: exercise.weight_kg,
      repetitions: exercise.repetitions,
      sets: exercise.sets,
      rest_duration: exercise.rest_duration,
      ...(exercise.drop_set_enabled !== undefined ? {
        drop_set_enabled: exercise.drop_set_enabled,
        drop_set_parameters: exercise.drop_set_parameters ?? [],
      } : {}),
      ...prepareExercisePatch(exercise, copyDropSets(exercise, parameters[exercise.id] ?? {})),
      parameters_locked: false,
      completed: false,
    }))
  })
}
