import type { ScheduledExercise } from './types'
import { getExerciseWorkedWeight } from './drop-sets.ts'
import { localISODate } from './dates.ts'

export function getWorkoutMonthSummary(exercises: ScheduledExercise[], month: Date, now = new Date()) {
  const year = month.getFullYear()
  const monthIndex = month.getMonth()
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate()
  const sumMonth = (offset: number, completedOnly: boolean) => {
    const from = localISODate(new Date(year, monthIndex + offset, 1))
    const to = localISODate(new Date(year, monthIndex + offset + 1, 0))
    return exercises.filter((exercise) => (!completedOnly || exercise.completed)
      && exercise.planned_on >= from && exercise.planned_on <= to)
      .reduce((sum, exercise) => sum + (getExerciseWorkedWeight(exercise) ?? 0), 0)
  }
  const workedWeight = sumMonth(0, true)
  const plannedWorkedWeight = sumMonth(0, false)
  const isCurrentMonth = now.getFullYear() === year && now.getMonth() === monthIndex
  const isFutureMonth = new Date(year, monthIndex, 1) > new Date(now.getFullYear(), now.getMonth(), 1)
  const hasPlannedExercises = exercises.some((exercise) => !exercise.completed
    && exercise.planned_on >= localISODate(new Date(year, monthIndex, 1))
    && exercise.planned_on <= localISODate(new Date(year, monthIndex + 1, 0)))
  const showPlanForecast = (isCurrentMonth && now.getDate() < daysInMonth) || (isFutureMonth && hasPlannedExercises)
  const previousWeights = [1, 2, 3].map((offset) => sumMonth(-offset, true))
  const monthNumber = year * 12 + monthIndex
  const earliestMonth = exercises.reduce((earliest, exercise) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(exercise.planned_on)) return earliest
    const [exerciseYear, exerciseMonth] = exercise.planned_on.split('-').map(Number)
    if (exerciseMonth < 1 || exerciseMonth > 12) return earliest
    return Math.min(earliest, exerciseYear * 12 + exerciseMonth - 1)
  }, monthNumber)
  const historyLength = Math.max(3, monthNumber - earliestMonth)
  const historyWeights = Array.from({ length: historyLength }, (_, index) => sumMonth(-index - 1, true))
  const historyPlanWeights = isFutureMonth
    ? Array.from({ length: historyLength }, (_, index) => sumMonth(-index - 1, false))
    : historyWeights
  const comparisons = (value: number, weights = previousWeights) => weights.map((previous) => previous > 0
    ? `${((value - previous) / previous * 100).toLocaleString('ru-RU', { maximumFractionDigits: 1, signDisplay: 'always' })}%`
    : '—')
  return {
    workedWeight, plannedWorkedWeight, showPlanForecast,
    previousWorkedWeights: previousWeights,
    historyWeights,
    workedWeightHistoryComparisons: comparisons(workedWeight, historyWeights),
    plannedHistoryComparisons: comparisons(plannedWorkedWeight, historyPlanWeights),
    workedWeightComparisons: comparisons(workedWeight),
    plannedMonthComparisons: comparisons(plannedWorkedWeight, isFutureMonth
      ? [1, 2, 3].map((offset) => sumMonth(-offset, false))
      : previousWeights),
  }
}

export function formatWorkedWeight(value: number) {
  return value > 999
    ? `${(value / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} т`
    : `${value.toLocaleString('ru-RU', { maximumFractionDigits: 1 })} кг`
}
