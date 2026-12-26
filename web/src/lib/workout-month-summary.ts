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
  const showMonthForecast = (isCurrentMonth && now.getDate() < daysInMonth) || (isFutureMonth && hasPlannedExercises)
  const elapsedDays = isCurrentMonth ? now.getDate() : daysInMonth
  const forecastWorkedWeight = isFutureMonth ? null : workedWeight / elapsedDays * daysInMonth
  const previousWeights = [1, 2, 3].map((offset) => sumMonth(-offset, true))
  const comparisons = (value: number) => previousWeights.map((previous) => previous > 0
    ? `${((value - previous) / previous * 100).toLocaleString('ru-RU', { maximumFractionDigits: 1, signDisplay: 'always' })}%`
    : '—')
  return {
    workedWeight, plannedWorkedWeight, forecastWorkedWeight, showMonthForecast,
    workedWeightComparisons: comparisons(workedWeight),
    previousMonthComparisons: forecastWorkedWeight === null ? ['—', '—', '—'] : comparisons(forecastWorkedWeight),
    plannedMonthComparisons: comparisons(plannedWorkedWeight),
  }
}

export function formatWorkedWeight(value: number) {
  return value > 999
    ? `${(value / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} т`
    : `${value.toLocaleString('ru-RU', { maximumFractionDigits: 1 })} кг`
}
