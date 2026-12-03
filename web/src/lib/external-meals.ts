import type { ExternalMealCommand, ExternalMealPlan, ExternalMealPlanInput, FoodLog, FoodLogInput, SavedProduct } from './types'

export const EXTERNAL_NUTRITION_MAX = 9_999_999_999.99 // numeric(12,2)
export const FOOD_WEIGHT_MAX = 9_999_999.9 // numeric(8,1)
export const FOOD_NUTRITION_MAX = 9999.99 // numeric(6,2)
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '0001-01-01') return false
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function name(value: unknown): string {
  if (typeof value !== 'string' || [...value.trim()].length < 1 || [...value.trim()].length > 120) throw new Error('Название должно содержать от 1 до 120 символов')
  return value.trim()
}
function numeric(value: unknown, maximum: number, positive = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value > maximum || (positive ? value <= 0 : value < 0)) throw new Error('Проверьте числовые значения: они должны быть конечными и в допустимом диапазоне')
  return value
}
function precision(value: number, digits: number): number {
  const scale = 10 ** digits
  if (Math.abs(value * scale - Math.round(value * scale)) > 0.0001) throw new Error(`Допускается не более ${digits} знаков после запятой`)
  return value
}

export function validateExternalMealInput(value: unknown): ExternalMealPlanInput {
  if (!value || typeof value !== 'object') throw new Error('Некорректные данные приёма пищи')
  const row = value as Record<string, unknown>
  if (!isCalendarDate(row.planned_on)) throw new Error('Укажите корректную календарную дату')
  const ingredients = row.ingredients === undefined ? [] : row.ingredients
  if (!Array.isArray(ingredients) || ingredients.length > 100) throw new Error('Состав должен быть массивом, не более 100 ингредиентов')
  return {
    planned_on: row.planned_on,
    name: name(row.name),
    kcal: precision(numeric(row.kcal, EXTERNAL_NUTRITION_MAX), 2),
    protein_g: precision(numeric(row.protein_g, EXTERNAL_NUTRITION_MAX), 2),
    fat_g: precision(numeric(row.fat_g, EXTERNAL_NUTRITION_MAX), 2),
    carbs_g: precision(numeric(row.carbs_g, EXTERNAL_NUTRITION_MAX), 2),
    weight_grams: row.weight_grams == null ? null : precision(numeric(row.weight_grams, FOOD_WEIGHT_MAX, true), 1),
    ingredients: ingredients.map((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Некорректный ингредиент')
      return { name: name(item.name), weight_grams: precision(numeric(item.weight_grams, FOOD_WEIGHT_MAX, true), 1) }
    }),
  }
}

// Future bridge payload only: no user_id, credentials, API or database write here.
export function validateExternalMealCommand(value: unknown): ExternalMealCommand {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Ожидается JSON-объект команды')
  const row = value as Record<string, unknown>
  const allowed = new Set(['schema_version', 'external_request_id', 'date', 'name', 'kcal', 'protein_g', 'fat_g', 'carbs_g', 'weight_grams', 'ingredients'])
  if (Object.keys(row).some((key) => !allowed.has(key))) throw new Error('Команда содержит неизвестные поля')
  if (row.schema_version !== 1 || typeof row.external_request_id !== 'string' || !uuidPattern.test(row.external_request_id)) throw new Error('Проверьте версию команды и external_request_id')
  if (row.weight_grams === null || row.ingredients === null) throw new Error('Необязательные поля нужно опустить, если значения неизвестны')
  const data = validateExternalMealInput({ ...row, planned_on: row.date })
  return { schema_version: 1, external_request_id: row.external_request_id, date: data.planned_on, name: data.name, kcal: data.kcal, protein_g: data.protein_g, fat_g: data.fat_g, carbs_g: data.carbs_g, ...(data.weight_grams == null ? {} : { weight_grams: data.weight_grams }), ingredients: data.ingredients }
}

export function isExternalMealTableMissing(error: { code?: string; message?: string } | null): boolean {
  return Boolean(error && ['42P01', 'PGRST205'].includes(error.code ?? '') && /(?:public\.)?external_meal_plans\b/.test(error.message ?? ''))
}

export function externalMealToFood(meal: ExternalMealPlanInput, weight = meal.weight_grams): FoodLogInput {
  validateExternalMealInput(meal)
  if (weight == null) throw new Error(`Укажите реальный вес блюда «${meal.name}» перед копированием`)
  precision(numeric(weight, FOOD_WEIGHT_MAX, true), 1)
  const food: FoodLogInput = {
    productName: meal.name,
    weightGrams: weight,
    caloriesPer100g: meal.kcal * 100 / weight,
    proteinsPer100g: meal.protein_g * 100 / weight,
    fatsPer100g: meal.fat_g * 100 / weight,
    carbohydratesPer100g: meal.carbs_g * 100 / weight,
    nutritionIsSnapshot: true,
  }
  validateFoodBatch([food])
  return food
}

// Validate the full package against values PostgreSQL will actually store.
export function validateFoodBatch(foods: FoodLogInput[]): void {
  for (const food of foods) {
    if (!food.productName.trim()) throw new Error('Введите название продукта')
    const weight = numeric(food.weightGrams, FOOD_WEIGHT_MAX, true)
    if (Math.round(weight * 10) / 10 <= 0) throw new Error('Вес после округления должен быть не меньше 0,1 г')
    const values = [food.caloriesPer100g, food.proteinsPer100g, food.fatsPer100g, food.carbohydratesPer100g]
    values.forEach((value) => numeric(value, FOOD_NUTRITION_MAX))
    if (Math.round(food.caloriesPer100g * 100) / 100 <= 0) throw new Error(`«${food.productName}»: калорийность на 100 г после округления должна быть не меньше 0,01 ккал. Нулевую калорийность можно хранить только в плане`)
  }
}

export function normalizeFoodLog(food: FoodLog, products: Map<string, SavedProduct>): FoodLog {
  if (food.nutrition_is_snapshot || food.proteins_per_100g || food.fats_per_100g || food.carbohydrates_per_100g) return food
  const product = products.get(food.product_name.trim().toLocaleLowerCase('ru-RU'))
  return { ...food, proteins_per_100g: product?.proteins_per_100g ?? 0, fats_per_100g: product?.fats_per_100g ?? 0, carbohydrates_per_100g: product?.carbohydrates_per_100g ?? 0 }
}

export function externalIngredientId(mealId: string, ingredientName: string, occurrence: number): string {
  return `external:${mealId}:ingredient:${encodeURIComponent(ingredientName.trim())}:${occurrence}`
}

export function getExternalShopping(meals: ExternalMealPlan[]) {
  return {
    items: meals.flatMap((meal) => {
      const occurrences = new Map<string, number>()
      return meal.ingredients.map((ingredient) => {
        const occurrence = occurrences.get(ingredient.name) ?? 0
        occurrences.set(ingredient.name, occurrence + 1)
        return { productId: externalIngredientId(meal.id, ingredient.name, occurrence), name: ingredient.name, weightGrams: ingredient.weight_grams }
      })
    }),
    omitted: meals.filter((meal) => meal.ingredients.length === 0).map((meal) => meal.name),
  }
}

type PlanNutrition = { weight: number; calories: number; proteins: number; fats: number; carbohydrates: number }
export function combinePlanNutrition(base: PlanNutrition, meals: ExternalMealPlan[]) {
  return {
    totals: meals.reduce<PlanNutrition>((result, meal) => ({
      weight: result.weight + (meal.weight_grams ?? 0), calories: result.calories + meal.kcal,
      proteins: result.proteins + meal.protein_g, fats: result.fats + meal.fat_g, carbohydrates: result.carbohydrates + meal.carbs_g,
    }), base),
    hasUnknownWeight: meals.some((meal) => meal.weight_grams == null),
  }
}
