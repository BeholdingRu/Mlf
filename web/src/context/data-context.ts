import { createContext } from 'react'
import type { useExternalMealPlans } from '../hooks/useExternalMealPlans'
import type {
  ExerciseCategory,
  ExerciseType,
  CourseLessonCompletion,
  BibleBookmark,
  BibleTreeProgress,
  BibleVerse,
  DiaryStatisticsTargets,
  FoodLog,
  FoodLogInput,
  MindfulnessCategory,
  MindfulnessNote,
  PathDay,
  PathDayConfirmation,
  Profile,
  ScheduledExercise,
  SavedExercise,
  SavedMeal,
  SavedMealFilter,
  SavedMealItem,
  SavedMealPlan,
  SavedProduct,
  Task,
  TaskKind,
  TaskCompletion,
  TorahPortion,
  WeightLog,
} from '../lib/types'
import type { FontScale, InterfaceStyleId, ShabbatThemeId, ThemeId } from '../lib/theme'
import type { ProductCategory } from '../lib/product-categories'
import type { TaskSeparatorStyle } from '../lib/task-separator-styles'

export type DataContextValue = ReturnType<typeof useExternalMealPlans> & {
  profile: Profile | null
  tasks: Task[]
  taskSeparators: Task[]
  completions: TaskCompletion[]
  weightLogs: WeightLog[]
  foodLogs: FoodLog[]
  foodHistoryLogs: FoodLog[]
  excludedNutritionDates: ReadonlySet<string>
  setNutritionDayExcluded: (loggedOn: string, excluded: boolean) => Promise<void>
  bibleBookmarks: BibleBookmark[]
  bibleTreeProgress: BibleTreeProgress
  bibleTreeProgressDate: string | null
  bibleChaptersReadToday: number
  pathDayConfirmations: PathDayConfirmation[]
  courseLessonCompletions: CourseLessonCompletion[]
  mindfulnessCategories: MindfulnessCategory[]
  mindfulnessNotes: MindfulnessNote[]
  savedMeals: SavedMeal[]
  savedMealFilters: SavedMealFilter[]
  savedMealPlans: SavedMealPlan[]
  savedProducts: SavedProduct[]
  savedExercises: SavedExercise[]
  scheduledExercises: ScheduledExercise[]
  loading: boolean
  error: string | null
  isAdmin: boolean
  adminMode: boolean
  setAdminMode: (enabled: boolean) => void
  refresh: () => Promise<void>
  completeToday: (taskId: string) => Promise<void>
  addTask: (
    title: string,
    habitDays: number,
    withdrawalSyndrome?: boolean,
    invertedLogic?: boolean,
    options?: {
      taskKind?: TaskKind | null
      bibleDailyChapterTarget?: number | null
      countdownEnabled?: boolean
    },
  ) => Promise<void>
  updateTask: (id: string, patch: {
    title?: string
    habit_days?: number
    inverted_logic?: boolean
    task_kind?: TaskKind | null
    bible_daily_chapter_target?: number | null
  }) => Promise<void>
  restartWithdrawalTask: (taskId: string) => Promise<void>
  deleteTask: (id: string) => Promise<void>
  addTaskSeparator: (anchorTaskId: string) => Promise<void>
  deleteTaskSeparator: (id: string) => Promise<void>
  saveTaskSeparatorStyle: (id: string, style: TaskSeparatorStyle) => Promise<void>
  saveDailyTaskOrder: (taskIds: string[] | null) => Promise<void>
  saveNegativeHabitsSecurity: (patch: { pin?: string; requirePin?: boolean }) => Promise<void>
  saveWeightSettings: (target: number | null) => Promise<void>
  saveWeightVisibility: (enabled: boolean) => Promise<void>
  logTodayWeight: (value: number) => Promise<void>
  saveCaloriesNorm: (norm: number | null) => Promise<void>
  getCalorieNormOnDate: (loggedOn: string) => Promise<number | null>
  saveCalorieNormOnDate: (loggedOn: string, norm: number) => Promise<void>
  saveCalorieAdaptationEnabled: (enabled: boolean) => Promise<void>
  saveDesiredWeight: (desired: number | null) => Promise<void>
  saveDiaryStatisticsTargets: (targets: DiaryStatisticsTargets) => Promise<void>
  saveTheme: (theme: ThemeId) => Promise<void>
  saveInterfaceStyle: (style: InterfaceStyleId) => Promise<void>
  saveFontScale: (scale: FontScale) => Promise<void>
  saveLocation: (timeZone: string) => Promise<void>
  saveAnnualCycleEnabled: (enabled: boolean) => Promise<void>
  saveShabbatTheme: (theme: ShabbatThemeId) => Promise<void>
  saveBibleReadingPosition: (bookOrder: number, chapter: number) => Promise<void>
  recordBibleChapterRead: (bookOrder: number, chapter: number) => Promise<BibleTreeProgress | null>
  refreshBibleTreeProgress: () => Promise<void>
  addBibleBookmark: (bookOrder: number, chapter: number, verse: number, title: string, color: string) => Promise<BibleBookmark>
  updateBibleBookmark: (id: string, title: string, color: string) => Promise<void>
  deleteBibleBookmark: (id: string) => Promise<void>
  saveBibleBookmarkColorLabel: (color: string, label: string) => Promise<void>
  getBibleChapter: (bookOrder: number, chapter: number, includeTorahPortions?: boolean) => Promise<BibleVerse[]>
  getTorahPortions: (bookOrder: number) => Promise<TorahPortion[]>
  confirmPathDay: (day: PathDay, cycleStartedOn: string) => Promise<void>
  completeCourseLesson: (courseId: string, lessonNumber: number) => Promise<void>
  addMindfulnessCategory: (name: string) => Promise<MindfulnessCategory>
  deleteMindfulnessCategory: (id: string, destinationCategoryId: string) => Promise<void>
  addMindfulnessNote: (title: string, content: string, categoryId: string) => Promise<MindfulnessNote>
  updateMindfulnessNote: (id: string, title: string, content: string, categoryId: string) => Promise<void>
  deleteMindfulnessNote: (id: string) => Promise<void>
  logFoodToday: (productName: string, weightGrams: number, caloriesPer100g: number, proteinsPer100g: number, fatsPer100g: number, carbohydratesPer100g: number) => Promise<void>
  logFoodsToday: (foods: FoodLogInput[]) => Promise<void>
  logFoodOnDate: (loggedOn: string, productName: string, weightGrams: number, caloriesPer100g: number, proteinsPer100g: number, fatsPer100g: number, carbohydratesPer100g: number) => Promise<void>
  updateFoodLogWeight: (id: string, weightGrams: number) => Promise<void>
  updateFoodLogProductName: (id: string, productName: string) => Promise<void>
  deleteFoodLog: (id: string) => Promise<void>
  addSavedProduct: (name: string, caloriesPer100g: number, proteinsPer100g: number, fatsPer100g: number, carbohydratesPer100g: number, category: ProductCategory, isFavorite: boolean) => Promise<SavedProduct>
  updateSavedProduct: (id: string, name: string, caloriesPer100g: number, proteinsPer100g: number, fatsPer100g: number, carbohydratesPer100g: number, category: ProductCategory, isFavorite: boolean) => Promise<void>
  setSavedProductFavorite: (id: string, isFavorite: boolean) => Promise<void>
  deleteSavedProduct: (id: string) => Promise<void>
  addSavedMeal: (name: string, items: SavedMealItem[], filterId?: string | null) => Promise<void>
  updateSavedMeal: (id: string, name: string, items: SavedMealItem[], filterId?: string | null) => Promise<void>
  updateSavedMeals: (updates: Array<{
    id: string
    name: string
    items: SavedMealItem[]
    filter_id: string | null
  }>) => Promise<void>
  deleteSavedMeal: (id: string) => Promise<void>
  addSavedMealFilter: (name: string) => Promise<void>
  updateSavedMealFilter: (id: string, name: string) => Promise<void>
  deleteSavedMealFilter: (id: string) => Promise<void>
  refreshSavedMealFilters: () => Promise<void>
  scheduleSavedMeals: (plannedOn: string, savedMealIdGroups: string[][], productItems?: SavedMealItem[]) => Promise<void>
  updateSavedMealPlanProducts: (id: string, items: SavedMealItem[]) => Promise<void>
  ungroupSavedMealPlan: (id: string) => Promise<void>
  regroupSavedMealPlans: (planIds: string[]) => Promise<void>
  syncSavedMealPlanGrouping: (mealGroups: string[][]) => Promise<void>
  deleteSavedMealPlan: (id: string) => Promise<void>
  addSavedExercise: (name: string, category: ExerciseCategory, exerciseType: ExerciseType, restTimerEnabled: boolean, doubleVolume: boolean) => Promise<void>
  updateSavedExercise: (id: string, name: string, exerciseType: ExerciseType, restTimerEnabled: boolean, doubleVolume: boolean) => Promise<void>
  deleteSavedExercise: (id: string) => Promise<void>
  scheduleExercise: (plannedOn: string, exercise: SavedExercise) => Promise<void>
  copyScheduledWorkout: (sourceDate: string, targetDate: string, parameters?: Partial<Record<string, Pick<ScheduledExercise, 'weight_kg' | 'repetitions' | 'sets' | 'rest_duration' | 'rest_timer_enabled' | 'double_volume'>>>) => Promise<void>
  deleteScheduledExercise: (id: string) => Promise<void>
  moveScheduledExercise: (id: string, direction: 'up' | 'down') => Promise<void>
  updateScheduledExercise: (id: string, patch: { weight_kg?: number | null; repetitions?: number | null; sets?: number | null; rest_duration?: string | null; parameters_locked?: boolean; completed?: boolean }) => Promise<void>
}

export const DataContext = createContext<DataContextValue | null>(null)
