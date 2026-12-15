import type { InterfaceStyleId, ShabbatThemeId, ThemeId } from './theme'
import type { TaskSeparatorStyle } from './task-separator-styles'

export type DiaryStatisticsTargets = {
  proteins?: number
  fats?: number
  carbohydrates?: number
  calculateMacroCalories?: boolean
  fatCaloriesPercent?: number
  proteinWeightMultiplier?: number
  weightDay?: number
  weight7Days?: number
  weight14Days?: number
  weight28Days?: number
}

export type Profile = {
  id: string
  email: string
  weight_enabled: boolean
  target_weight: number | null
  desired_weight: number | null
  weight_started_on: string | null
  daily_calories_norm: number | null
  calorie_adaptation_enabled: boolean
  calorie_adaptation_baseline_weight: number | null
  calorie_adaptation_baseline_on: string | null
  theme: ThemeId
  interface_style: InterfaceStyleId
  font_scale: number
  time_zone: string | null
  city_name: string | null
  city_latitude: number | null
  city_longitude: number | null
  shabbat_enabled: boolean
  shabbat_theme: ShabbatThemeId
  annual_cycle_enabled: boolean
  last_bible_book_order: number | null
  last_bible_chapter: number | null
  bible_chapter_positions: Record<string, number>
  bible_bookmark_color_labels: Record<string, string>
  diary_statistics_targets: DiaryStatisticsTargets
  daily_task_order: string[] | null
  negative_habits_pin: string | null
  negative_habits_pin_required: boolean
}

export type BibleVerse = {
  book_code: string
  book_name: string
  book_order: number
  chapter: number
  verse: number
  text: string
  start_portion_id?: number | null
  start_portion_number?: number | null
  start_portion_name_ru?: string | null
  start_portion_name_en?: string | null
  start_portion_name_he?: string | null
  start_portion_chapter?: number | null
  start_portion_verse?: number | null
  start_portion_end_chapter?: number | null
  start_portion_end_verse?: number | null
  end_portion_id?: number | null
  end_portion_number?: number | null
  end_portion_name_ru?: string | null
  end_portion_name_en?: string | null
  end_portion_name_he?: string | null
}

export type BibleBookmark = {
  id: string
  user_id: string
  book_order: number
  chapter: number
  verse: number
  title: string
  color: string
  created_at: string
}

export type BibleTreeProgress = {
  progressSteps: number
  chaptersToday: number
  startedOn: string | null
  available: boolean
}

export type TorahPortion = {
  id: number
  portion_number: number
  name_en: string
  name_he: string
  name_ru: string
  book_order: number
  book_code: string
  start_chapter: number
  start_verse: number
  end_chapter: number
  end_verse: number
}

export type TaskKind = 'nutrition' | 'bible_reading'

export type Task = {
  id: string
  user_id: string
  title: string
  separator_style?: TaskSeparatorStyle | null
  task_kind: TaskKind | null
  bible_daily_chapter_target: number | null
  habit_days: number
  sort_order: number
  withdrawal_syndrome: boolean
  inverted_logic: boolean
  inverted_logic_history: TaskInvertedLogicHistoryEntry[]
  countdown_enabled: boolean
  withdrawal_started_on: string | null
  withdrawal_restart_on: string | null
  withdrawal_restart_history?: WithdrawalRestartHistoryEntry[]
  created_at: string
}

export type WithdrawalRestartHistoryEntry = {
  reset_on: string
  legacy?: true
}

export type TaskInvertedLogicHistoryEntry = {
  effective_on: string
  inverted_logic: boolean
}

export type TaskCompletion = {
  id: string
  task_id: string
  user_id: string
  completed_on: string
  progress_neutral?: boolean
}

export type WeightLog = {
  id: string
  user_id: string
  value: number
  logged_on: string
}

export type PathDayConfirmation = {
  id: string
  user_id: string
  cycle_started_on: string
  day: PathDay
}

export type PathDay = 'saturday' | 'sunday' | 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday'

export type CourseLessonCompletion = {
  id: string
  user_id: string
  course_id: string
  lesson_number: number
}

export type MindfulnessNote = {
  id: string
  user_id: string
  category_id: string
  title: string
  content: string
  created_at: string
  updated_at: string
}

export type MindfulnessCategory = {
  id: string
  user_id: string
  name: string
  created_at: string
}

export type CabinetTab = 'daily' | 'all' | 'calories' | 'training' | 'diary' | 'path'

export type FoodLog = {
  nutrition_is_snapshot?: boolean
  id: string
  user_id: string
  logged_on: string
  product_name: string
  weight_grams: number
  calories_per_100g: number
  proteins_per_100g: number
  fats_per_100g: number
  carbohydrates_per_100g: number
}

import type { ProductCategory } from './product-categories'

export type SavedProduct = {
  id: string
  user_id: string
  name: string
  calories_per_100g: number
  proteins_per_100g: number
  fats_per_100g: number
  carbohydrates_per_100g: number
  category: ProductCategory
  is_favorite: boolean
}

export type ExerciseCategory = 'Спина' | 'Грудь' | 'Плечи' | 'Руки' | 'Ноги' | 'Кор'
export type ExerciseType = 'Свободные веса / в блоке' | 'Собственный вес'

export type SavedMealItem = {
  saved_product_id: string
  weight_grams: number
}

export type SavedMeal = {
  id: string
  user_id: string
  name: string
  items: SavedMealItem[]
  filter_id: string | null
  created_at: string
}

export type SavedMealFilter = {
  id: string
  user_id: string
  name: string
  sort_order: number
  created_at: string
}

export type SavedMealPlan = {
  id: string
  user_id: string
  planned_on: string
  saved_meal_ids: string[]
  product_items?: SavedMealItem[]
  detached_group_signature?: string | null
  created_at: string
}

export type ExternalMealIngredient = { name: string; weight_grams: number }
export type ExternalMealPlanInput = {
  planned_on: string
  name: string
  kcal: number
  protein_g: number
  fat_g: number
  carbs_g: number
  weight_grams: number | null
  ingredients: ExternalMealIngredient[]
}
export type ExternalMealPlan = ExternalMealPlanInput & {
  id: string
  user_id: string
  source: 'manual' | 'chatgpt'
  external_request_id: string | null
  created_at: string
  updated_at: string
}
export type { BridgeCommand as ExternalMealCommand } from '../../supabase/functions/_shared/bridge-command'
export type FoodLogInput = {
  productName: string
  weightGrams: number
  caloriesPer100g: number
  proteinsPer100g: number
  fatsPer100g: number
  carbohydratesPer100g: number
  nutritionIsSnapshot?: boolean
}

export type SavedExercise = {
  id: string
  user_id: string
  name: string
  category: ExerciseCategory
  exercise_type: ExerciseType
  rest_timer_enabled: boolean
  double_volume: boolean
}

export type ScheduledExercise = {
  drop_set_enabled?: boolean
  drop_set_parameters?: DropSetParameters[]
  id: string
  user_id: string
  planned_on: string
  exercise_name: string
  category: ExerciseCategory
  exercise_type: ExerciseType
  rest_timer_enabled: boolean
  double_volume: boolean
  sort_order: number
  weight_kg: number | null
  repetitions: number | null
  sets: number | null
  rest_duration: string | null
  parameters_locked: boolean
  completed: boolean
}

export type DropSetParameters = {
  weight_kg: number | null
  repetitions: number
  rest_duration: string
}

export type ScheduledExercisePatch = Partial<Pick<ScheduledExercise,
  'weight_kg' | 'repetitions' | 'sets' | 'rest_duration' | 'parameters_locked' | 'completed'
  | 'drop_set_enabled' | 'drop_set_parameters'
>>
