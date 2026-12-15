import type { FoodLog, WeightLog } from './types'

type Nutrition = {
  calories: number
  proteins: number
  fats: number
  carbohydrates: number
}

function emptyNutrition(): Nutrition {
  return { calories: 0, proteins: 0, fats: 0, carbohydrates: 0 }
}

// Keep the full food history for the selected day. Only statistics use this map.
export function getCountedNutritionByDate(foods: readonly FoodLog[], excluded: ReadonlySet<string>) {
  const days = new Map<string, Nutrition>()
  for (const food of foods) {
    if (excluded.has(food.logged_on)) continue
    const totals = days.get(food.logged_on) ?? emptyNutrition()
    const portion = food.weight_grams / 100
    totals.calories += portion * food.calories_per_100g
    totals.proteins += portion * food.proteins_per_100g
    totals.fats += portion * food.fats_per_100g
    totals.carbohydrates += portion * food.carbohydrates_per_100g
    days.set(food.logged_on, totals)
  }
  return days
}

export function getDiaryNutritionPeriod(
  days: ReadonlyMap<string, Nutrition>,
  weights: readonly WeightLog[],
  from: string,
  to: string,
) {
  if (!from || !to || from > to) return null
  const totals = emptyNutrition()
  const rows = new Map<string, { date: string; weight: number | null; nutrition: Nutrition | null }>()
  for (const [date, nutrition] of days) {
    if (date < from || date > to) continue
    rows.set(date, { date, weight: null, nutrition })
    totals.calories += nutrition.calories
    totals.proteins += nutrition.proteins
    totals.fats += nutrition.fats
    totals.carbohydrates += nutrition.carbohydrates
  }
  // Weight-only rows appear in the details but never count toward the nutrition average.
  const trackedDays = rows.size
  for (const { logged_on: date, value } of weights) {
    if (date < from || date > to) continue
    rows.set(date, { date, weight: value, nutrition: days.get(date) ?? null })
  }
  const details = [...rows.values()].sort((a, b) => a.date.localeCompare(b.date))
  const averages = trackedDays ? {
    calories: totals.calories / trackedDays,
    proteins: totals.proteins / trackedDays,
    fats: totals.fats / trackedDays,
    carbohydrates: totals.carbohydrates / trackedDays,
  } : null
  return { trackedDays, averages, details }
}
