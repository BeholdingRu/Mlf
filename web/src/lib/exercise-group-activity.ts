import type { ExerciseCategory, ExerciseType, ScheduledExercise } from './types'
import { localISODate, parseISODate } from './dates.ts'

export function getExerciseGroupActivity(
  scheduledExercises: ScheduledExercise[],
  today: string,
  days = 30,
): Map<ExerciseCategory, { executions: number; percent: number }> {
  const start = parseISODate(today)
  start.setDate(start.getDate() - (days - 1))
  const from = localISODate(start)
  const counts = new Map<ExerciseCategory, number>()
  let total = 0
  for (const exercise of scheduledExercises) {
    if (!exercise.completed || exercise.planned_on < from || exercise.planned_on > today) continue
    counts.set(exercise.category, (counts.get(exercise.category) ?? 0) + 1)
    total += 1
  }
  return new Map([...counts].map(([category, executions]) => [category, {
    executions, percent: total ? executions / total * 100 : 0,
  }]))
}

export function exerciseActivityKey(category: ExerciseCategory, name: string, type: ExerciseType): string {
  return JSON.stringify([category, name.trim().toLocaleLowerCase('ru-RU'), type])
}

export function getIndividualExerciseActivity(
  scheduledExercises: ScheduledExercise[],
  today: string,
  days = 30,
): Map<string, { executions: number; percent: number }> {
  const start = parseISODate(today)
  start.setDate(start.getDate() - (days - 1))
  const from = localISODate(start)
  const counts = new Map<string, number>()
  let total = 0
  for (const exercise of scheduledExercises) {
    if (!exercise.completed || exercise.planned_on < from || exercise.planned_on > today) continue
    const key = exerciseActivityKey(exercise.category, exercise.exercise_name, exercise.exercise_type)
    counts.set(key, (counts.get(key) ?? 0) + 1)
    total += 1
  }
  return new Map([...counts].map(([key, executions]) => [key, {
    executions, percent: total ? executions / total * 100 : 0,
  }]))
}
