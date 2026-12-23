import { useEffect, useMemo, useState } from 'react'
import { useData } from './useData'
import { isoDateInTimeZone } from '../lib/dates'
import { isNutritionTask } from '../lib/nutrition-task'
import { getRegularTaskProgress } from '../lib/task-progress'
import { getCountedNutritionByDate } from '../lib/diary-nutrition'

export function useNutritionCalendarStatus(statisticsMonthStart: string, statisticsMonthEnd: string) {
  const { tasks, completions, profile, foodHistoryLogs, excludedNutritionDates, getCalorieNormOnDate } = useData()
  const actualToday = isoDateInTimeZone(profile?.time_zone)
  const nutritionFoodDates = useMemo(() => profile?.weight_enabled
    ? new Set(foodHistoryLogs.map((log) => log.logged_on)) : undefined,
  [foodHistoryLogs, profile?.weight_enabled])
  const datesWithMissedTasks = useMemo(
    () => new Set(
      tasks
        .filter(isNutritionTask)
        .flatMap((task) => getRegularTaskProgress(task, completions, actualToday, profile?.time_zone, excludedNutritionDates, nutritionFoodDates).missedDates),
    ),
    [actualToday, completions, excludedNutritionDates, nutritionFoodDates, profile?.time_zone, tasks],
  )
  const [datesWithModerateCalorieOverrun, setDatesWithModerateCalorieOverrun] = useState<Set<string>>(
    () => new Set(),
  )
  const countedNutrition = useMemo(
    () => getCountedNutritionByDate(foodHistoryLogs, excludedNutritionDates),
    [foodHistoryLogs, excludedNutritionDates],
  )
  useEffect(() => {
    let cancelled = false
    const missedDates = [...datesWithMissedTasks].filter((date) => (
      date >= statisticsMonthStart
      && date <= statisticsMonthEnd
      && date < actualToday
      && !excludedNutritionDates.has(date)
    ))

    if (missedDates.length === 0) {
      const clearDatesTimer = window.setTimeout(() => {
        if (!cancelled) setDatesWithModerateCalorieOverrun(new Set())
      }, 0)
      return () => {
        cancelled = true
        window.clearTimeout(clearDatesTimer)
      }
    }

    const loadModerateOverruns = async () => {
      const results = await Promise.all(missedDates.map(async (date) => {
        try {
          const calorieNorm = await getCalorieNormOnDate(date)
          const totalCalories = countedNutrition.get(date)?.calories ?? 0
          return calorieNorm !== null
            && calorieNorm > 0
            && totalCalories > calorieNorm
            && totalCalories <= calorieNorm * 1.5
            ? date
            : null
        } catch {
          return null
        }
      }))

      if (!cancelled) {
        setDatesWithModerateCalorieOverrun(new Set(
          results.filter((date): date is string => date !== null),
        ))
      }
    }

    void loadModerateOverruns()
    return () => {
      cancelled = true
    }
  }, [
    actualToday,
    datesWithMissedTasks,
    countedNutrition,
    excludedNutritionDates,
    getCalorieNormOnDate,
    statisticsMonthEnd,
    statisticsMonthStart,
  ])

  return { datesWithMissedTasks, datesWithModerateCalorieOverrun, excludedNutritionDates }
}
