import type { ScheduledExercise } from './types'

export function canDeleteScheduledExercise(exercise: Pick<ScheduledExercise, 'planned_on' | 'completed'>, today: string): boolean {
  return exercise.completed === false && exercise.planned_on >= today
}
