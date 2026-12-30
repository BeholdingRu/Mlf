import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { useData } from '../hooks/useData'
import { isoDateInTimeZone, localISODate, parseISODate } from '../lib/dates'
import type { ExerciseCategory, ExerciseType, SavedExercise, ScheduledExercise } from '../lib/types'
import { ExerciseStatistics } from './ExerciseStatistics'
import { FluidSubtabIndicator } from './FluidSubtabIndicator'
import { copyDropSets, finishExerciseSet, getExerciseSet, getExerciseWorkedWeight, MAX_EXERCISE_SETS, prepareExercisePatch } from '../lib/drop-sets'
import type { ScheduledExercisePatch } from '../lib/types'
import { exerciseActivityKey, getExerciseGroupActivity, getIndividualExerciseActivity } from '../lib/exercise-group-activity'
import { canDeleteScheduledExercise } from '../lib/scheduled-exercise-deletion'
import { formatWorkedWeight } from '../lib/workout-month-summary'

const WORKOUT_BACKGROUND_VARIANT = 'diagonal'

type TrainingSubTab = 'workouts' | 'schedule' | 'exercises'

const TRAINING_SUB_TAB_STORAGE_KEY = 'mlf:training-sub-tab'
const EXERCISE_DRAFT_STORAGE_KEY = 'mlf:exercise-draft'
const TRAINING_SUB_TABS: TrainingSubTab[] = ['workouts', 'schedule', 'exercises']

function getSavedTrainingSubTab(hasTodayExercises: boolean): TrainingSubTab {
  const savedTab = window.sessionStorage.getItem(TRAINING_SUB_TAB_STORAGE_KEY)
  return TRAINING_SUB_TABS.includes(savedTab as TrainingSubTab)
    ? savedTab as TrainingSubTab
    : hasTodayExercises ? 'workouts' : 'schedule'
}

const EXERCISE_GROUPS: ExerciseCategory[] = ['Спина', 'Грудь', 'Плечи', 'Руки', 'Ноги', 'Кор']
const EXERCISE_TYPES: ExerciseType[] = ['Свободные веса / в блоке', 'Собственный вес']

type ExerciseDraft = {
  category: ExerciseCategory
  name: string
  exerciseType: ExerciseType
  restTimerEnabled: boolean
  doubleVolume: boolean
}

function getSavedExerciseDraft(): ExerciseDraft | null {
  try {
    const savedDraft = window.sessionStorage.getItem(EXERCISE_DRAFT_STORAGE_KEY)
    if (!savedDraft) return null

    const draft = JSON.parse(savedDraft) as Partial<ExerciseDraft>
    if (
      !EXERCISE_GROUPS.includes(draft.category as ExerciseCategory)
      || typeof draft.name !== 'string'
      || !EXERCISE_TYPES.includes(draft.exerciseType as ExerciseType)
      || typeof draft.restTimerEnabled !== 'boolean'
    ) {
      window.sessionStorage.removeItem(EXERCISE_DRAFT_STORAGE_KEY)
      return null
    }

    return {
      category: draft.category as ExerciseCategory,
      name: draft.name,
      exerciseType: draft.exerciseType as ExerciseType,
      restTimerEnabled: draft.restTimerEnabled,
      doubleVolume: draft.doubleVolume === true,
    }
  } catch {
    window.sessionStorage.removeItem(EXERCISE_DRAFT_STORAGE_KEY)
    return null
  }
}

const MONTHS = [
  'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
  'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь',
]
const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']

function DoubleVolumeIcon() {
  return (
    <svg
      className="double-volume-icon"
      viewBox="0 0 28 18"
      role="img"
      aria-label="Удвоенный объём работы"
    >
      <title>Удвоенный объём работы</title>
      <rect x="0.75" y="0.75" width="26.5" height="16.5" rx="5" />
      <path d="M6.25 5.25l5.5 7.5m0-7.5l-5.5 7.5M16 6.25c.55-.85 1.45-1.35 2.55-1.35 1.55 0 2.7.9 2.7 2.2 0 1.05-.65 1.75-1.75 2.55L16 12.25h5.5" />
    </svg>
  )
}

export function TrainingView() {
  const {
    profile,
    savedExercises,
    scheduledExercises,
    addSavedExercise,
    updateSavedExercise,
    deleteSavedExercise,
    scheduleExercise,
    copyScheduledWorkout,
    deleteScheduledExercise,
    deleteCompletedExerciseToday,
    deleteScheduledExercises,
    moveScheduledExercise,
    updateScheduledExercise,
  } = useData()
  const today = isoDateInTimeZone(profile?.time_zone)
  const [activityPeriod, setActivityPeriod] = useState(30)
  const [activityFilterOpen, setActivityFilterOpen] = useState(false)
  const groupActivity = useMemo(() => getExerciseGroupActivity(scheduledExercises, today, activityPeriod), [scheduledExercises, today, activityPeriod])
  const individualActivity = useMemo(() => getIndividualExerciseActivity(scheduledExercises, today, activityPeriod), [scheduledExercises, today, activityPeriod])
  const hasTodayExercises = scheduledExercises.some((exercise) => exercise.planned_on === today)
  const [exerciseDraft] = useState<ExerciseDraft | null>(getSavedExerciseDraft)
  const [subTab, setSubTab] = useState<TrainingSubTab>(() => getSavedTrainingSubTab(hasTodayExercises))
  const [expandedTodayExercises, setExpandedTodayExercises] = useState<Set<string>>(() => new Set())
  const todayExerciseElements = useRef(new Map<string, HTMLLIElement>())
  const exerciseToCenter = useRef<string | null>(null)
  const [selectedCategory, setSelectedCategory] = useState<ExerciseCategory | null>(exerciseDraft?.category ?? null)
  const [name, setName] = useState(exerciseDraft?.name ?? '')
  const [exerciseType, setExerciseType] = useState<ExerciseType>(exerciseDraft?.exerciseType ?? EXERCISE_TYPES[0])
  const [restTimerEnabled, setRestTimerEnabled] = useState(exerciseDraft?.restTimerEnabled ?? true)
  const [doubleVolume, setDoubleVolume] = useState(exerciseDraft?.doubleVolume ?? false)
  const [persistExerciseDraft, setPersistExerciseDraft] = useState(Boolean(exerciseDraft))
  const [editingExercise, setEditingExercise] = useState<SavedExercise | null>(null)
  const [editName, setEditName] = useState('')
  const [editExerciseType, setEditExerciseType] = useState<ExerciseType>(EXERCISE_TYPES[0])
  const [editRestTimerEnabled, setEditRestTimerEnabled] = useState(false)
  const [editDoubleVolume, setEditDoubleVolume] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [plannedDate, setPlannedDate] = useState(() => today)
  const [visibleMonth, setVisibleMonth] = useState(() => {
    const todayDate = parseISODate(today)
    return new Date(todayDate.getFullYear(), todayDate.getMonth(), 1)
  })
  const [plannedCategory, setPlannedCategory] = useState<ExerciseCategory | null>(null)
  const [scheduleStatisticsOpen, setScheduleStatisticsOpen] = useState(false)
  const [scheduleCommonBlockOpen, setScheduleCommonBlockOpen] = useState(true)
  const [copyTargetDate, setCopyTargetDate] = useState<string | null>(null)
  const [copyTargetDates, setCopyTargetDates] = useState<string[]>([])
  const [multiDateSelection, setMultiDateSelection] = useState(false)
  const [selectedCopyDates, setSelectedCopyDates] = useState<Set<string>>(() => new Set())
  const [deleteSelectionBusy, setDeleteSelectionBusy] = useState(false)
  const [deleteSelectionError, setDeleteSelectionError] = useState('')
  const deleteSelectionInFlight = useRef(false)
  const selectedWorkoutCount = scheduledExercises.filter((exercise) => selectedCopyDates.has(exercise.planned_on)).length
  const selectedDeletableCount = scheduledExercises.filter((exercise) => selectedCopyDates.has(exercise.planned_on) && canDeleteScheduledExercise(exercise, today)).length
  const [copySourceDate, setCopySourceDate] = useState('')
  const [copyPage, setCopyPage] = useState(0)
  const [copySaving, setCopySaving] = useState(false)
  const [copyError, setCopyError] = useState('')
  const [copyDrafts, setCopyDrafts] = useState<Record<string, ExerciseParametersDraft & { restTimerEnabled: boolean; doubleVolume: boolean }>>({})
  const selectCopyWorkout = (date: string) => {
    setCopySourceDate(date)
    setCopyError('')
    setCopyDrafts(Object.fromEntries(scheduledExercises.filter((exercise) => exercise.planned_on === date).map((exercise) => [exercise.id, {
      weight: exercise.weight_kg?.toString() ?? '',
      repetitions: exercise.repetitions?.toString() ?? '',
      sets: exercise.sets?.toString() ?? '',
      restDuration: exercise.rest_duration ?? '',
      restTimerEnabled: exercise.rest_timer_enabled,
      doubleVolume: exercise.double_volume,
      dropRows: (exercise.drop_set_parameters ?? []).slice(1).map((row) => ({
        weight: row.weight_kg?.toString() ?? '',
        repetitions: String(row.repetitions),
        restDuration: row.rest_duration,
      })),
    }])))
  }
  const copyDialogRef = useRef<HTMLDivElement>(null)
  const renderCopyField = (exercise: ScheduledExercise, field: 'weight' | 'repetitions' | 'sets' | 'restDuration', label: string, fallback: string | number | null) => {
    const draft = copySourceDate === exercise.planned_on ? copyDrafts[exercise.id] : undefined
    if (!draft) return fallback ?? '—'
    return <input className="copy-workout-input" type="text" inputMode={field === 'restDuration' ? 'numeric' : field === 'weight' ? 'decimal' : 'numeric'} aria-label={`${label}: ${exercise.exercise_name}`} placeholder={field === 'restDuration' ? 'ММ:СС' : '—'} value={draft[field]} disabled={copySaving || (field === 'restDuration' && !draft.restTimerEnabled && !exercise.drop_set_enabled)} onChange={(event) => setCopyDrafts((previous) => ({ ...previous, [exercise.id]: { ...previous[exercise.id], [field]: field === 'restDuration' ? maskRestDurationInput(event.target.value) : event.target.value } }))} />
  }
  const copyButtonRef = useRef<HTMLButtonElement>(null)
  const workoutHistory = useMemo(() => {
    const groups = new Map<string, ScheduledExercise[]>()
    for (const exercise of scheduledExercises) {
      if (copyTargetDates.includes(exercise.planned_on)) continue
      const group = groups.get(exercise.planned_on) ?? []
      group.push(exercise)
      groups.set(exercise.planned_on, group)
    }
    return [...groups.entries()]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([date, items]) => ({ date, exercises: items.sort((a, b) => a.sort_order - b.sort_order) }))
  }, [scheduledExercises, copyTargetDates])
  const lastCopyPage = Math.max(0, Math.ceil(workoutHistory.length / 2) - 1)
  const activeCopyPage = Math.min(copyPage, lastCopyPage)
  const visibleWorkouts = workoutHistory.slice(activeCopyPage * 2, activeCopyPage * 2 + 2)

  useEffect(() => {
    if (!copyTargetDate) return
    const dialog = copyDialogRef.current
    const trigger = copyButtonRef.current
    dialog?.focus()
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !copySaving) setCopyTargetDate(null)
      if (event.key !== 'Tab' || !dialog) return
      const controls = Array.from(dialog.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)'))
      const first = controls[0]
      const last = controls[controls.length - 1]
      if (!first) { event.preventDefault(); return }
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog)) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('keydown', handleKey)
      trigger?.focus()
    }
  }, [copyTargetDate, copySaving])

  async function handleDeleteSelectedWorkouts() {
    if (!multiDateSelection || deleteSelectionInFlight.current) return
    const actualToday = isoDateInTimeZone(profile?.time_zone)
    const exercises = scheduledExercises.filter((exercise) => selectedCopyDates.has(exercise.planned_on) && canDeleteScheduledExercise(exercise, actualToday))
    if (!exercises.length) return
    deleteSelectionInFlight.current = true
    setDeleteSelectionBusy(true)
    setDeleteSelectionError('')
    try {
      const deleted = await deleteScheduledExercises(exercises.map((exercise) => exercise.id))
      if (deleted !== exercises.length) {
        setDeleteSelectionError(`Удалено упражнений: ${deleted} из ${exercises.length}. Часть записей могла быть изменена или уже удалена.`)
      } else {
        setSelectedCopyDates(new Set())
        setMultiDateSelection(false)
      }
    } catch (error) {
      setDeleteSelectionError(error instanceof Error ? error.message : 'Не удалось удалить упражнения')
    } finally {
      deleteSelectionInFlight.current = false
      setDeleteSelectionBusy(false)
    }
  }

  async function handleCopyWorkout() {
    if (!copyTargetDate || !copySourceDate || copySaving) return
    setCopySaving(true)
    setCopyError('')
    try {
      const parameters = Object.fromEntries(Object.entries(copyDrafts).map(([id, draft]) => {
        const numberValue = (raw: string, decimal: boolean) => {
          const value = raw.trim().replace(',', '.')
          if (!value) return null
          const number = Number(value)
          if (!(decimal ? /^\d+(?:\.\d)?$/ : /^\d+$/).test(value) || !Number.isFinite(number) || (decimal ? number < 0 || number > 999999.9 : number <= 0 || number > 2147483647)) {
            throw new Error(decimal ? 'Введите вес от 0 до 999999,9 с точностью до десятых' : 'Повторения и подходы должны быть целыми числами больше нуля')
          }
          return number
        }
        const rest = draft.restDuration.trim()
        if (draft.restTimerEnabled && rest && !/^\d+:[0-5][0-9]$/.test(rest)) throw new Error('Введите отдых в формате мм:сс, например 01:30')
        const source = scheduledExercises.find((exercise) => exercise.id === id)!
        const basePatch: ScheduledExercisePatch = {
          weight_kg: numberValue(draft.weight, true),
          repetitions: numberValue(draft.repetitions, false),
          sets: numberValue(draft.sets, false),
          rest_duration: draft.restTimerEnabled || source.drop_set_enabled ? rest || '00:00' : null,
        }
        const prepared = copyDropSets(source, basePatch)
        if (source.drop_set_enabled) {
          const extraRows = getCopyDropRows(draft).map((row) => ({
            weight_kg: source.exercise_type === 'Свободные веса / в блоке' ? numberValue(row.weight, true) : null,
            repetitions: numberValue(row.repetitions, false),
            rest_duration: row.restDuration.trim(),
          }))
          prepared.drop_set_parameters = [prepared.drop_set_parameters![0], ...extraRows] as typeof prepared.drop_set_parameters
        }
        return [id, prepareExercisePatch(source, prepared)]
      }))
      await copyScheduledWorkout(copySourceDate, copyTargetDates, parameters)
      setScheduleCommonBlockOpen(true)
      setCopyTargetDate(null)
      setSelectedCopyDates(new Set())
      setMultiDateSelection(false)
    } catch (error) {
      setCopyError(error instanceof Error ? error.message : 'Не удалось скопировать тренировку')
    } finally {
      setCopySaving(false)
    }
  }

  const exercises = selectedCategory
    ? savedExercises.filter((exercise) => exercise.category === selectedCategory)
    : []
  const todayExercisesInPlanOrder = scheduledExercises
    .filter((exercise) => exercise.planned_on === today)
    .sort((a, b) => a.sort_order - b.sort_order)
  const todayExerciseNumbers = new Map(todayExercisesInPlanOrder.map((exercise, index) => [exercise.id, index + 1]))
  const todayExercises = [...todayExercisesInPlanOrder]
    .sort((a, b) => Number(a.completed) - Number(b.completed) || a.sort_order - b.sort_order)
  const completedTodayExercises = todayExercises.filter((exercise) => exercise.completed)
  const todayWorkedWeight = completedTodayExercises.reduce((total, exercise) => total + (getExerciseWorkedWeight(exercise) ?? 0), 0)
  const primarySubTabs: Array<{ id: 'workouts' | 'schedule'; label: string }> = todayExercises.length > 0
    ? [
        { id: 'workouts', label: 'Тренировки' },
        { id: 'schedule', label: 'Запланировать тренировку' },
      ]
    : [
        { id: 'schedule', label: 'Запланировать тренировку' },
        { id: 'workouts', label: 'Тренировки' },
      ]
  const plannedExercises = scheduledExercises
    .filter((exercise) => exercise.planned_on === plannedDate)
    .sort((a, b) => a.sort_order - b.sort_order)
  const plannedWorkedWeight = plannedExercises.reduce((total, exercise) => total + (getExerciseWorkedWeight(exercise) ?? 0), 0)
  const exercisesForPlannedCategory = plannedCategory
    ? savedExercises.filter((exercise) => exercise.category === plannedCategory)
    : []
  const trainingDates = useMemo(() => {
    const dates = new Map<string, { completed: boolean; planned: boolean }>()

    scheduledExercises.forEach((exercise) => {
      const status = dates.get(exercise.planned_on) ?? { completed: false, planned: false }
      if (exercise.completed) status.completed = true
      else status.planned = true
      dates.set(exercise.planned_on, status)
    })

    return dates
  }, [scheduledExercises])
  const firstWeekday = (visibleMonth.getDay() + 6) % 7
  const daysInMonth = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 0).getDate()
  const monthDays = Array.from({ length: daysInMonth }, (_, index) => index + 1)

  useEffect(() => {
    window.sessionStorage.setItem(TRAINING_SUB_TAB_STORAGE_KEY, subTab)
  }, [subTab])

  useEffect(() => {
    if (!persistExerciseDraft || !selectedCategory) {
      window.sessionStorage.removeItem(EXERCISE_DRAFT_STORAGE_KEY)
      return
    }

    const draft: ExerciseDraft = {
      category: selectedCategory,
      name,
      exerciseType,
      restTimerEnabled,
      doubleVolume,
    }
    window.sessionStorage.setItem(EXERCISE_DRAFT_STORAGE_KEY, JSON.stringify(draft))
  }, [doubleVolume, exerciseType, name, persistExerciseDraft, restTimerEnabled, selectedCategory])

  const selectCategory = (category: ExerciseCategory) => {
    window.sessionStorage.removeItem(EXERCISE_DRAFT_STORAGE_KEY)
    setSelectedCategory(category)
    setName('')
    setExerciseType(EXERCISE_TYPES[0])
    setRestTimerEnabled(true)
    setDoubleVolume(false)
    setPersistExerciseDraft(true)
  }

  const handleAddExercise = async () => {
    if (!selectedCategory || !name.trim()) {
      alert('Введите название упражнения')
      return
    }

    setSubmitting(true)
    try {
      await addSavedExercise(name.trim(), selectedCategory, exerciseType, restTimerEnabled, doubleVolume)
      setName('')
      setExerciseType(EXERCISE_TYPES[0])
      setRestTimerEnabled(true)
      setDoubleVolume(false)
      setPersistExerciseDraft(false)
    } catch (err) {
      console.error('Error adding exercise:', err)
      alert('Не удалось сохранить упражнение. Возможно, оно уже есть в этой категории.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleEditClick = (exercise: SavedExercise) => {
    setEditingExercise(exercise)
    setEditName(exercise.name)
    setEditExerciseType(exercise.exercise_type)
    setEditRestTimerEnabled(exercise.rest_timer_enabled)
    setEditDoubleVolume(Boolean(exercise.double_volume))
  }

  const handleEditCancel = () => {
    setEditingExercise(null)
    setEditName('')
    setEditExerciseType(EXERCISE_TYPES[0])
    setEditRestTimerEnabled(false)
    setEditDoubleVolume(false)
  }

  const handleEditSave = async () => {
    if (!editingExercise || !editName.trim()) {
      alert('Введите название упражнения')
      return
    }

    setSubmitting(true)
    try {
      await updateSavedExercise(
        editingExercise.id,
        editName.trim(),
        editExerciseType,
        editRestTimerEnabled,
        editDoubleVolume,
      )
      handleEditCancel()
    } catch (err) {
      console.error('Error updating exercise:', err)
      alert('Не удалось обновить упражнение. Возможно, оно уже есть в этой категории.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleDeleteExercise = async (exercise: SavedExercise) => {
    if (!window.confirm(`Вы уверены, что хотите удалить упражнение «${exercise.name}»?`)) return

    try {
      await deleteSavedExercise(exercise.id)
    } catch (err) {
      console.error('Error deleting exercise:', err)
      alert('Не удалось удалить упражнение')
    }
  }

  const handleScheduleExercise = async (exercise: SavedExercise) => {
    setSubmitting(true)
    try {
      await scheduleExercise(plannedDate, exercise)
    } catch (err) {
      console.error('Error scheduling exercise:', err)
      alert('Не удалось добавить упражнение в тренировку')
    } finally {
      setSubmitting(false)
    }
  }

  const handleDeleteScheduledExercise = async (id: string, name: string) => {
    if (!window.confirm(`Вы уверены, что хотите удалить упражнение «${name}» из тренировки?`)) return

    try {
      await deleteScheduledExercise(id)
    } catch (err) {
      console.error('Error deleting scheduled exercise:', err)
      alert(err instanceof Error ? err.message : 'Не удалось удалить упражнение из тренировки')
    }
  }

  const handleDeleteCompletedToday = async (exercise: ScheduledExercise) => {
    if (!exercise.completed || exercise.planned_on !== isoDateInTimeZone(profile?.time_zone)) return
    if (!window.confirm(`Удалить выполненное упражнение «${exercise.exercise_name}»? Оно будет удалено из статистики.`)) return
    try {
      await deleteCompletedExerciseToday(exercise.id)
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Не удалось удалить упражнение')
    }
  }

  useEffect(() => {
    const id = exerciseToCenter.current
    if (!id || !expandedTodayExercises.has(id)) return
    exerciseToCenter.current = null
    const frame = requestAnimationFrame(() => {
      todayExerciseElements.current.get(id)?.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        block: 'center',
        inline: 'nearest',
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [expandedTodayExercises])

  const toggleTodayExercise = (id: string) => {
    exerciseToCenter.current = expandedTodayExercises.has(id) ? null : id
    setExpandedTodayExercises((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleMoveScheduledExercise = async (id: string, direction: 'up' | 'down') => {
    try {
      await moveScheduledExercise(id, direction)
    } catch (err) {
      console.error('Error moving scheduled exercise:', err)
      alert('Не удалось изменить порядок упражнений')
    }
  }

  const selectedDateLabel = parseISODate(plannedDate).toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })

  return (
    <div className="calories-view">
      <nav className="calories-tabs" aria-label="Разделы тренировок">
        <FluidSubtabIndicator activeKey={subTab} />
        {primarySubTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={subTab === tab.id ? 'calories-tab active' : 'calories-tab'}
            onClick={() => setSubTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
        <button
          type="button"
          className={subTab === 'exercises' ? 'calories-tab active' : 'calories-tab'}
          onClick={() => setSubTab('exercises')}
        >
          Упражнения
        </button>
      </nav>
      {subTab === 'workouts' && (
        <section className="today-workout food-list">
          <div className="today-workout-heading">
            <h2>Тренировка на сегодня</h2>
            {completedTodayExercises.length > 0 && (
              <span className="today-workout-total" aria-label={`Выполненный вес: ${formatWorkedWeight(todayWorkedWeight)}`}><strong>{formatWorkedWeight(todayWorkedWeight)}</strong></span>
            )}
          </div>
          {todayExercises.length === 0 ? (
            <p className="empty">На сегодня тренировка не запланирована</p>
          ) : (
            <ul>
              {todayExercises.map((exercise) => (
                <li key={exercise.id} ref={(element) => { if (element) todayExerciseElements.current.set(exercise.id, element); else todayExerciseElements.current.delete(exercise.id) }} className={`food-item today-exercise-item${exercise.completed ? ' today-exercise-completed' : ''}${expandedTodayExercises.has(exercise.id) ? ' today-exercise-expanded' : ''}`} onClick={(event) => {
                  if (exercise.parameters_locked && !exercise.completed) return
                  if ((event.target as HTMLElement).closest('button, input, select, textarea, a, label, .workout-exercise-fullscreen')) return
                  toggleTodayExercise(exercise.id)
                }}>
                  <div className="food-details today-exercise-details">
                    <div className="food-name workout-exercise-name">{todayExerciseNumbers.get(exercise.id)}. {exercise.exercise_name}{(exercise.completed || expandedTodayExercises.has(exercise.id)) && getExerciseWorkedWeight(exercise) !== null && <span className="today-workout-total" aria-label={`${exercise.completed ? 'Отработанный' : 'Запланированный'} вес: ${formatWorkedWeight(getExerciseWorkedWeight(exercise)!)}`}>{formatWorkedWeight(getExerciseWorkedWeight(exercise)!)}</span>}</div>
                    {expandedTodayExercises.has(exercise.id) && <div className="food-info">
                      {exercise.category} · {exercise.exercise_type} · Таймер отдыха: {exercise.rest_timer_enabled || exercise.drop_set_enabled ? 'включен' : 'выключен'}
                      {exercise.double_volume && ' · Объём работы: двойной'}
                    </div>}
                    <WorkoutExerciseFields
                      exercise={exercise}
                      showExecutionControls
                      detailsExpanded={expandedTodayExercises.has(exercise.id)}
                      onToggleDetails={() => toggleTodayExercise(exercise.id)}
                      onExerciseStarted={() => setExpandedTodayExercises((previous) => new Set(previous).add(exercise.id))}
                      onExerciseCompleted={() => setExpandedTodayExercises((previous) => {
                        const next = new Set(previous)
                        next.delete(exercise.id)
                        return next
                      })}
                      onSave={(patch) => updateScheduledExercise(exercise.id, patch)}
                    />
                  </div>
                  {expandedTodayExercises.has(exercise.id) && <div className="food-actions"><button type="button" className="delete-button" onClick={() => void (exercise.completed ? handleDeleteCompletedToday(exercise) : handleDeleteScheduledExercise(exercise.id, exercise.exercise_name))} aria-label={`Удалить ${exercise.completed ? 'выполненное ' : ''}упражнение ${exercise.exercise_name}`} title={exercise.completed ? 'Удалить выполненное упражнение' : 'Удалить упражнение'}>×</button></div>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {subTab === 'schedule' && (
        <section className="training-planner">
          <div className="diary-calendar">
            <div className="calendar-head">
              <button
                type="button"
                className="calendar-nav"
                onClick={() => setVisibleMonth(new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() - 1, 1))}
                aria-label="Предыдущий месяц"
              >
                ←
              </button>
              <h2>{MONTHS[visibleMonth.getMonth()]} {visibleMonth.getFullYear()}</h2>
              <button
                type="button"
                className="calendar-nav"
                onClick={() => setVisibleMonth(new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 1))}
                aria-label="Следующий месяц"
              >
                →
              </button>
            </div>
            <div className="calendar-grid" role="grid" aria-label="Календарь тренировок">
              {WEEKDAYS.map((weekday) => <span key={weekday} className="calendar-weekday">{weekday}</span>)}
              {Array.from({ length: firstWeekday }, (_, index) => <span key={`empty-${index}`} />)}
              {monthDays.map((day) => {
                const date = localISODate(new Date(visibleMonth.getFullYear(), visibleMonth.getMonth(), day))
                const trainingStatus = trainingDates.get(date)
                const isToday = today === date
                const classes = [
                  'calendar-day',
                  trainingStatus ? 'has-training' : '',
                  trainingStatus?.planned ? 'has-planned-training' : '',
                  trainingStatus?.completed ? 'has-completed-training' : '',
                  date < today ? 'past-training-date' : '',
                  !multiDateSelection && plannedDate === date ? 'selected' : '',
                  multiDateSelection && selectedCopyDates.has(date) ? 'copy-date-selected' : '',
                  isToday ? 'today' : '',
                ].filter(Boolean).join(' ')
                return (
                  <button key={date} type="button" className={classes} disabled={deleteSelectionBusy}
                    aria-label={`${parseISODate(date).toLocaleDateString('ru-RU')}${multiDateSelection ? selectedCopyDates.has(date) ? ', выбрана' : ', не выбрана' : ''}`}
                    aria-pressed={multiDateSelection ? selectedCopyDates.has(date) : undefined}
                    onClick={() => {
                      if (!multiDateSelection) { setPlannedDate(date); return }
                      setSelectedCopyDates((previous) => {
                        const next = new Set(previous)
                        if (next.has(date)) next.delete(date)
                        else next.add(date)
                        return next
                      })
                    }}>
                    <span className="calendar-day-number">{day}</span>
                    {isToday && <span className="calendar-today-hatch" aria-hidden="true" />}
                  </button>
                )
              })}
            </div>
            <button
              type="button"
              className="primary compact training-statistics-toggle"
              aria-expanded={scheduleStatisticsOpen}
              onClick={() => setScheduleStatisticsOpen((open) => !open)}
            >
              Статистика
              {plannedExercises.length > 0 && <span className="training-statistics-planned-weight" aria-label={`Запланированный вес: ${formatWorkedWeight(plannedWorkedWeight)}`}>{formatWorkedWeight(plannedWorkedWeight)}</span>}
            </button>
            <div className="calendar-multi-actions">
              <button type="button" className={`primary compact copy-multiple-dates-toggle${multiDateSelection ? ' active' : ''}`}
                disabled={deleteSelectionBusy}
                aria-pressed={multiDateSelection}
                aria-label={multiDateSelection ? 'Выключить выбор нескольких дат' : 'Выбрать несколько дат'}
                title={multiDateSelection ? 'Выключить выбор нескольких дат' : 'Выбрать несколько дат'}
                onClick={() => { setMultiDateSelection((current) => !current); setSelectedCopyDates(new Set()) }}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                  <rect x="3" y="4" width="18" height="17" rx="2" /><path d="M3 9h18M8 2v4M16 2v4M7 15l3 3 6-6" />
                </svg>
              </button>
              <button type="button" className="danger compact delete-selected-workouts-button" disabled={!multiDateSelection || selectedDeletableCount === 0 || deleteSelectionBusy}
                onClick={() => void handleDeleteSelectedWorkouts()}>
                <span className="delete-selected-workouts-arrow" aria-hidden="true">←</span>
                {deleteSelectionBusy ? 'Удаление…' : 'Удалить принудительно'}
              </button>
            </div>
            {multiDateSelection && <p className="copy-multiple-dates-hint" aria-live="polite">Выбрано дат: {selectedCopyDates.size} · Упражнений: {selectedWorkoutCount} · Можно удалить: {selectedDeletableCount}. Завершённые и прошлые упражнения защищены.</p>}
            {deleteSelectionError && <p className="banner error" role="alert">{deleteSelectionError}</p>}
          </div>

          <div className="planner-content">
            <header className="planner-head">
              <h2>{selectedDateLabel}</h2>
              <p>Выберите группу мышц, затем добавьте сохранённые упражнения в план.</p>
            </header>
            <div className="schedule-block-controls">
            <button
              type="button"
              className={`primary compact schedule-common-block-toggle${scheduleCommonBlockOpen ? ' active' : ''}`}
              aria-expanded={scheduleCommonBlockOpen}
              aria-controls="schedule-common-block"
              onClick={() => setScheduleCommonBlockOpen((open) => !open)}
            >
              Общий блок
            </button>
            <button type="button" className={`primary compact schedule-activity-filter-toggle${activityFilterOpen ? ' active' : ''}`}
              aria-expanded={activityFilterOpen} aria-controls="schedule-activity-filter"
              aria-label={`Фильтр периода шкал: ${activityPeriod} суток`} title={`Фильтр периода: ${activityPeriod} суток`}
              onClick={() => setActivityFilterOpen((open) => !open)}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                <path d="M3 5h18l-7 8v5l-4 2v-7L3 5Z" />
              </svg>
            </button>
            </div>
            {activityFilterOpen && (
              <div id="schedule-activity-filter" className="schedule-activity-filter" role="group" aria-label="Период шкал активности">
                {[30, 60, 90, 120, 360].map((days) => (
                  <button type="button" key={days} className="ghost compact" aria-pressed={activityPeriod === days}
                    onClick={() => setActivityPeriod(days)}>
                    {days} суток
                  </button>
                ))}
              </div>
            )}
            <div className="copy-workout-controls">
            <button
              ref={copyButtonRef}
              type="button"
              className="primary compact copy-workout-button"
              disabled={deleteSelectionBusy || (multiDateSelection && selectedCopyDates.size === 0)}
              onClick={() => {
                setCopySourceDate('')
                setCopyDrafts({})
                setCopyPage(0)
                setCopyError('')
                const targets = multiDateSelection ? [...selectedCopyDates].sort() : [plannedDate]
                setCopyTargetDates(targets)
                setCopyTargetDate(targets[0])
              }}
            >
              Копировать из…
            </button>
            </div>
            {scheduleCommonBlockOpen && (
              <div id="schedule-common-block" className="schedule-common-block">
                <div className="exercise-groups planner-groups">
              {EXERCISE_GROUPS.map((group) => {
                const activity = groupActivity.get(group)
                const percent = activity?.percent ?? 0
                return (
                <button
                  key={group}
                  type="button"
                  className={`exercise-group${plannedCategory === group ? ' active' : ''}`}
                  aria-label={`${group}, доля выполненных упражнений за ${activityPeriod} суток: ${percent.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%`}
                  title={`За последние ${activityPeriod} суток выполнений: ${activity?.executions ?? 0}; доля от всех выполнений: ${percent.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%`}
                  onClick={() => setPlannedCategory(group)}
                >
                  <span className="exercise-group-name">{group}</span>
                  <span className="exercise-group-activity" aria-hidden="true">
                    <span className="exercise-group-activity-track"><span className="exercise-group-activity-fill" style={{ width: `${percent}%` } as CSSProperties} /></span>
                    <span className="exercise-group-activity-percent">{percent.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%</span>
                  </span>
                </button>
              )})}
                </div>
                {plannedCategory && (
                  <div className="saved-exercises">
                <h3>Упражнения: {plannedCategory}</h3>
                {exercisesForPlannedCategory.length === 0 ? (
                  <p className="empty">В этой категории пока нет сохранённых упражнений</p>
                ) : (
                  <div className="saved-exercise-options">
                    {exercisesForPlannedCategory.map((exercise) => {
                      const activity = individualActivity.get(exerciseActivityKey(exercise.category, exercise.name, exercise.exercise_type))
                      const percent = activity?.percent ?? 0
                      const percentLabel = percent.toLocaleString('ru-RU', { maximumFractionDigits: 1 })
                      return (
                      <button
                        key={exercise.id}
                        type="button"
                        className="saved-exercise-option"
                        aria-label={`${exercise.name}, ${exercise.exercise_type}, доля выполненных упражнений за ${activityPeriod} суток: ${percentLabel}%`}
                        title={`За последние ${activityPeriod} суток выполнений: ${activity?.executions ?? 0}; доля от всех выполнений: ${percentLabel}%`}
                        onClick={() => handleScheduleExercise(exercise)}
                        disabled={submitting}
                      >
                        <strong>{exercise.name}</strong>
                        <span>{exercise.exercise_type}</span>
                        <span className="individual-exercise-activity" aria-hidden="true">
                          <span className="individual-exercise-activity-track"><span className="individual-exercise-activity-fill" style={{ width: `${percent}%` }} /></span>
                          <span className="individual-exercise-activity-percent">{percentLabel}%</span>
                        </span>
                      </button>
                    )})}
                  </div>
                )}
                  </div>
                )}
                <div className="food-list planned-exercises">
              <h3>Запланированные упражнения</h3>
              {plannedExercises.length === 0 ? (
                <p className="empty">Упражнения ещё не добавлены</p>
              ) : (
                <ul>
                  {plannedExercises.map((exercise, index) => (
                    <li key={exercise.id} className="food-item">
                      <div className="food-details">
                        <div className="food-name workout-exercise-name">{index + 1}. {exercise.exercise_name}{getExerciseWorkedWeight(exercise) !== null && <span className="today-workout-total">{formatWorkedWeight(getExerciseWorkedWeight(exercise)!)}</span>}</div>
                        <div className="food-info">
                          {exercise.category} · {exercise.exercise_type} · Таймер отдыха: {exercise.rest_timer_enabled || exercise.drop_set_enabled ? 'включен' : 'выключен'}
                          {exercise.double_volume && ' · Объём работы: двойной'}
                        </div>
                        <WorkoutExerciseFields
                          exercise={exercise}
                          onSave={(patch) => updateScheduledExercise(exercise.id, patch)}
                        />
                      </div>
                      <div className="food-actions">
                        <button
                          type="button"
                          className="edit-button"
                          onClick={() => handleMoveScheduledExercise(exercise.id, 'up')}
                          disabled={index === 0}
                          aria-label={`Переместить ${exercise.exercise_name} выше`}
                          title="Переместить выше"
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="edit-button"
                          onClick={() => handleMoveScheduledExercise(exercise.id, 'down')}
                          disabled={index === plannedExercises.length - 1}
                          aria-label={`Переместить ${exercise.exercise_name} ниже`}
                          title="Переместить ниже"
                        >
                          ↓
                        </button>
                        {canDeleteScheduledExercise(exercise, today) && (
                          <button
                            type="button"
                            className="delete-button"
                            onClick={() => handleDeleteScheduledExercise(exercise.id, exercise.exercise_name)}
                            aria-label={`Удалить ${exercise.exercise_name} из тренировки`}
                            title="Удалить из тренировки"
                          >
                            ×
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
                </div>
              </div>
            )}
          </div>
          {scheduleStatisticsOpen && (
            <ExerciseStatistics
              exercises={scheduledExercises}
              from={localISODate(new Date(visibleMonth.getFullYear(), visibleMonth.getMonth(), 1))}
              to={localISODate(new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 0))}
              periodLabel={`${MONTHS[visibleMonth.getMonth()].toLocaleLowerCase('ru-RU')} ${visibleMonth.getFullYear()}`}
              onClose={() => setScheduleStatisticsOpen(false)}
            />
          )}
        </section>
      )}
      {subTab === 'exercises' && (
        <div className="exercise-groups">
          {EXERCISE_GROUPS.map((group) => (
            <button
              key={group}
              type="button"
              className={selectedCategory === group ? 'exercise-group active' : 'exercise-group'}
              onClick={() => selectCategory(group)}
            >
              {group}
            </button>
          ))}
        </div>
      )}
      {subTab === 'exercises' && selectedCategory && (
        <section className="exercise-category">
          <div className="food-form">
            <h3>{selectedCategory}</h3>
            <div className="form-group">
              <label htmlFor="exercise-name">Введите название нового упражнения</label>
              <input
                id="exercise-name"
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                disabled={submitting}
              />
            </div>
            <div className="form-group">
              <label htmlFor="exercise-type">Тип упражнения</label>
              <select
                id="exercise-type"
                value={exerciseType}
                onChange={(event) => setExerciseType(event.target.value as ExerciseType)}
                disabled={submitting}
              >
                {EXERCISE_TYPES.map((type) => (
                  <option key={type} value={type}>{type}</option>
                ))}
              </select>
            </div>
            <label className="toggle exercise-option-toggle">
              <input
                type="checkbox"
                checked={restTimerEnabled}
                onChange={(event) => setRestTimerEnabled(event.target.checked)}
                disabled={submitting}
              />
              <span>Таймер отдыха между подходами</span>
            </label>
            <DoubleVolumeToggle
              checked={doubleVolume}
              onChange={setDoubleVolume}
              disabled={submitting}
            />
            <button type="button" className="add-button" onClick={handleAddExercise} disabled={submitting}>
              {submitting ? 'Сохранение...' : 'Сохранить упражнение'}
            </button>
          </div>

          <div className="food-list">
            <h3>Упражнения: {selectedCategory}</h3>
            {exercises.length === 0 ? (
              <p className="empty">В этой категории пока нет упражнений</p>
            ) : (
              <ul>
                {exercises.map((exercise) => (
                  <li key={exercise.id} className="food-item">
                    <div className="food-details">
                      <div className="food-name">{exercise.name}</div>
                      <div className="food-info">
                        {exercise.exercise_type} · Таймер отдыха: {exercise.rest_timer_enabled ? 'включен' : 'выключен'}
                        {exercise.double_volume && ' · Объём работы: двойной'}
                      </div>
                    </div>
                    <div className="food-actions">
                      <button
                        type="button"
                        className="edit-button"
                        onClick={() => handleEditClick(exercise)}
                        aria-label={`Редактировать ${exercise.name}`}
                        title="Редактировать упражнение"
                      >
                        ✎
                      </button>
                      <button
                        type="button"
                        className="delete-button"
                        onClick={() => handleDeleteExercise(exercise)}
                        aria-label={`Удалить ${exercise.name}`}
                        title="Удалить упражнение"
                      >
                        ×
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}
      {copyTargetDate && (
        <div className="modal-overlay" onClick={() => { if (!copySaving) setCopyTargetDate(null) }}>
          <div
            ref={copyDialogRef}
            className="modal-content copy-workout-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="copy-workout-title"
            tabIndex={-1}
            aria-busy={copySaving}
            onClick={(event) => event.stopPropagation()}
          >
            <h3 id="copy-workout-title">Копировать тренировку из…</h3>
            <p>Упражнения выбранного дня будут добавлены в план на {copyTargetDates.length === 1
              ? parseISODate(copyTargetDates[0]).toLocaleDateString('ru-RU')
              : `${copyTargetDates.length} дат: ${copyTargetDates.map((date) => parseISODate(date).toLocaleDateString('ru-RU')).join(', ')}`}.</p>
            {visibleWorkouts.length === 0 ? (
              <p className="empty">Пока нет тренировок для копирования.</p>
            ) : copySourceDate ? (
              <div className="copy-workout-edit-list">
                <p className="copy-workout-selected-date">Источник: <strong>{parseISODate(copySourceDate).toLocaleDateString('ru-RU')}</strong></p>
                {visibleWorkouts.filter((workout) => workout.date === copySourceDate).flatMap((workout) => workout.exercises.map((exercise) => {
                  const draft = copyDrafts[exercise.id]
                  if (!draft) return null
                  return (
                    <section key={exercise.id} className="copy-workout-edit-card" aria-label={`Копирование: ${exercise.exercise_name}`}>
                      <div className="copy-workout-edit-heading">
                        <strong>{exercise.exercise_name}</strong>
                        <span>{exercise.category}{exercise.double_volume && <DoubleVolumeIcon />}{exercise.drop_set_enabled && ' · Дроп-сет'}</span>
                      </div>
                      <fieldset className="copy-drop-set-row copy-workout-first-set" disabled={copySaving}>
                        <legend>{exercise.drop_set_enabled ? 'Подход 1' : 'Параметры упражнения'}</legend>
                        {exercise.exercise_type === 'Свободные веса / в блоке' && <label className="workout-weight-field">Вес, кг{renderCopyField(exercise, 'weight', 'Вес', exercise.weight_kg)}</label>}
                        <label className="workout-repetitions-field">Повторения{renderCopyField(exercise, 'repetitions', 'Повторения', exercise.repetitions)}</label>
                        <label className="workout-sets-field">Подходы{renderCopyField(exercise, 'sets', 'Подходы', exercise.sets)}</label>
                        <label className="workout-rest-field">Отдых{renderCopyField(exercise, 'restDuration', 'Отдых', exercise.rest_duration)}</label>
                      </fieldset>
                      {exercise.drop_set_enabled && getCopyDropRows(draft).length > 0 && (
                        <div className="copy-drop-set-list" aria-label={`Дополнительные подходы: ${exercise.exercise_name}`}>
                          {getCopyDropRows(draft).map((row, rowIndex) => {
                            const change = (field: keyof DropSetDraft, value: string) => {
                              setCopyDrafts((previous) => {
                                const current = previous[exercise.id]
                                const rows = [...(current.dropRows ?? [])]
                                rows[rowIndex] = { ...row, [field]: value }
                                return { ...previous, [exercise.id]: { ...current, dropRows: rows } }
                              })
                              setCopyError('')
                            }
                            return (
                              <fieldset key={rowIndex} className="copy-drop-set-row" disabled={copySaving}>
                                <legend>Подход {rowIndex + 2}</legend>
                                {exercise.exercise_type === 'Свободные веса / в блоке' && (
                                  <label className="workout-weight-field">Вес, кг<input type="text" inputMode="decimal" value={row.weight}
                                    onChange={(event) => change('weight', event.target.value.replace(/[^\d,.]/g, ''))} /></label>
                                )}
                                <label className="workout-repetitions-field">Повторения<input type="text" inputMode="numeric" value={row.repetitions}
                                  onChange={(event) => change('repetitions', event.target.value.replace(/\D/g, ''))} /></label>
                                <label className="copy-drop-set-remaining-label workout-sets-field">Подходы<input className="copy-drop-set-remaining" type="text"
                                  value={Math.max(0, Number(draft.sets) - rowIndex - 1)} disabled
                                  aria-label={`Оставшиеся подходы после подхода ${rowIndex + 1}`} /></label>
                                <label className="workout-rest-field">Отдых<input type="text" inputMode="numeric" value={row.restDuration} placeholder="ММ:СС" maxLength={5}
                                  onChange={(event) => change('restDuration', event.target.value.replace(/[^\d:]/g, ''))}
                                  onBlur={(event) => change('restDuration', maskRestDurationInput(event.target.value))} /></label>
                              </fieldset>
                            )
                          })}
                        </div>
                      )}
                    </section>
                  )
                }))}
              </div>
            ) : (
              <div className="copy-workout-table-scroll">
                <table className="copy-workout-table">
                  <thead>
                    <tr><th scope="col">День</th><th scope="col">Упражнение</th><th scope="col">Группа</th><th scope="col">Вес, кг</th><th scope="col">Повторения</th><th scope="col">Подходы</th><th scope="col">Отдых</th></tr>
                  </thead>
                  <tbody>
                    {visibleWorkouts.map((workout) => workout.exercises.map((exercise, index) => (
                      <tr key={exercise.id}>
                        {index === 0 && (
                          <td rowSpan={workout.exercises.length}>
                            <label className="copy-workout-date">
                              <input type="radio" name="copy-workout-date" value={workout.date} checked={copySourceDate === workout.date} disabled={copySaving} onChange={() => selectCopyWorkout(workout.date)} />
                              {parseISODate(workout.date).toLocaleDateString('ru-RU')}
                            </label>
                          </td>
                        )}
                        <td>{exercise.exercise_name}{exercise.double_volume && <DoubleVolumeIcon />}{exercise.drop_set_enabled && <small className="drop-set-heading"> · Дроп сет</small>}
                        </td>
                        <td>{exercise.category}</td>
                        <td className="workout-value-weight">{renderCopyField(exercise, 'weight', 'Вес', exercise.weight_kg)}</td>
                        <td className="workout-value-repetitions">{renderCopyField(exercise, 'repetitions', 'Повторения', exercise.repetitions)}</td>
                        <td className="workout-value-sets">{renderCopyField(exercise, 'sets', 'Подходы', exercise.sets)}</td>
                        <td className="workout-value-rest">{renderCopyField(exercise, 'restDuration', 'Отдых', exercise.rest_timer_enabled || exercise.drop_set_enabled ? exercise.rest_duration || '—' : 'Выключен')}</td>
                      </tr>
                    )))}
                  </tbody>
                </table>
              </div>
            )}
            {copySourceDate && (
              <button type="button" className="cancel-button" disabled={copySaving} onClick={() => { setCopySourceDate(''); setCopyDrafts({}); setCopyError('') }}>Выбрать другой день</button>
            )}
            {workoutHistory.length > 0 && !copySourceDate && (
              <nav className="copy-workout-pagination" aria-label="История тренировок">
                <button type="button" className="cancel-button" disabled={copySaving || activeCopyPage === lastCopyPage} onClick={() => { setCopyPage(activeCopyPage + 1); setCopySourceDate('') }}>← Более ранние</button>
                <span aria-live="polite">{activeCopyPage + 1} / {lastCopyPage + 1}</span>
                <button type="button" className="cancel-button" disabled={copySaving || activeCopyPage === 0} onClick={() => { setCopyPage(activeCopyPage - 1); setCopySourceDate('') }}>Более новые →</button>
              </nav>
            )}
            {copyError && <p className="banner error" role="alert">{copyError}</p>}
            <div className="modal-actions">
              <button type="button" className="save-button" disabled={copySaving || !workoutHistory.some((workout) => workout.date === copySourceDate)} onClick={handleCopyWorkout}>{copySaving ? 'Сохранение…' : 'Сохранить'}</button>
              <button type="button" className="cancel-button" disabled={copySaving} onClick={() => setCopyTargetDate(null)}>Отмена</button>
            </div>
          </div>
        </div>
      )}
      {editingExercise && (
        <div className="modal-overlay" onClick={handleEditCancel}>
          <div className="modal-content exercise-edit-modal" onClick={(event) => event.stopPropagation()}>
            <h3>Редактировать упражнение</h3>
            <div className="form-group">
              <label htmlFor="edit-exercise-name">Название упражнения</label>
              <input
                id="edit-exercise-name"
                type="text"
                value={editName}
                onChange={(event) => setEditName(event.target.value)}
                disabled={submitting}
              />
            </div>
            <div className="form-group">
              <label htmlFor="edit-exercise-type">Тип упражнения</label>
              <select
                id="edit-exercise-type"
                value={editExerciseType}
                onChange={(event) => setEditExerciseType(event.target.value as ExerciseType)}
                disabled={submitting}
              >
                {EXERCISE_TYPES.map((type) => (
                  <option key={type} value={type}>{type}</option>
                ))}
              </select>
            </div>
            <label className="toggle exercise-option-toggle">
              <input
                type="checkbox"
                checked={editRestTimerEnabled}
                onChange={(event) => setEditRestTimerEnabled(event.target.checked)}
                disabled={submitting}
              />
              <span>Таймер отдыха между подходами</span>
            </label>
            <DoubleVolumeToggle
              checked={editDoubleVolume}
              onChange={setEditDoubleVolume}
              disabled={submitting}
            />
            <div className="modal-actions">
              <button type="button" className="save-button" onClick={handleEditSave} disabled={submitting}>
                {submitting ? 'Сохранение...' : 'Сохранить'}
              </button>
              <button type="button" className="cancel-button" onClick={handleEditCancel} disabled={submitting}>
                Отмена
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

type WorkoutExerciseFieldsProps = {
  exercise: ScheduledExercise
  showExecutionControls?: boolean
  detailsExpanded?: boolean
  onToggleDetails?: () => void
  onExerciseStarted?: () => void
  onExerciseCompleted?: () => void
  onSave: (patch: ScheduledExercisePatch) => Promise<void>
}

type ExerciseExecutionState = {
  started: boolean
  setInProgress: boolean
  remainingSets: number
  restEndsAt: number | null
  completed: boolean
}

type ExerciseParametersDraft = {
  weight: string
  repetitions: string
  sets: string
  restDuration: string
  dropSetEnabled?: boolean
  dropRows?: DropSetDraft[]
}

type DropSetDraft = { weight: string; repetitions: string; restDuration: string }

function getCopyDropRows(draft: ExerciseParametersDraft): DropSetDraft[] {
  const count = Math.max(0, Math.min(MAX_EXERCISE_SETS, Number(draft.sets) || 0) - 1)
  return Array.from({ length: count }, (_, index) => draft.dropRows?.[index] ?? {
    weight: draft.weight,
    repetitions: draft.repetitions,
    restDuration: draft.restDuration || '00:00',
  })
}

function getExerciseExecutionStorageKey(exerciseId: string) {
  return `mlf:exercise-execution:${exerciseId}`
}

function getExerciseParametersDraftStorageKey(exerciseId: string) {
  return `mlf:exercise-parameters-draft:${exerciseId}`
}

function getSavedExerciseExecution(exerciseId: string): ExerciseExecutionState {
  const fallback: ExerciseExecutionState = {
    started: false,
    setInProgress: false,
    remainingSets: 0,
    restEndsAt: null,
    completed: false,
  }

  try {
    const rawState = window.sessionStorage.getItem(getExerciseExecutionStorageKey(exerciseId))
    if (!rawState) return fallback
    const state = JSON.parse(rawState) as Partial<ExerciseExecutionState>
    const remainingSets = state.remainingSets
    if (
      typeof state.started !== 'boolean'
      || !Number.isInteger(remainingSets)
      || remainingSets === undefined
      || remainingSets < 0
      || (state.restEndsAt !== null && typeof state.restEndsAt !== 'number')
      || typeof state.completed !== 'boolean'
    ) return fallback

    return {
      started: state.started,
      setInProgress: typeof state.setInProgress === 'boolean' ? state.setInProgress
        : state.started && remainingSets > 0 && state.restEndsAt === null && !state.completed,
      remainingSets,
      restEndsAt: state.restEndsAt,
      completed: state.completed,
    }
  } catch {
    return fallback
  }
}

function getSavedExerciseParametersDraft(exerciseId: string): ExerciseParametersDraft | null {
  try {
    const rawDraft = window.sessionStorage.getItem(getExerciseParametersDraftStorageKey(exerciseId))
    if (!rawDraft) return null

    const draft = JSON.parse(rawDraft) as Partial<ExerciseParametersDraft>
    if (
      typeof draft.weight !== 'string'
      || typeof draft.repetitions !== 'string'
      || typeof draft.sets !== 'string'
      || typeof draft.restDuration !== 'string'
    ) {
      window.sessionStorage.removeItem(getExerciseParametersDraftStorageKey(exerciseId))
      return null
    }

    return {
      weight: draft.weight,
      repetitions: draft.repetitions,
      sets: draft.sets,
      restDuration: draft.restDuration,
      dropSetEnabled: draft.dropSetEnabled === true,
      dropRows: Array.isArray(draft.dropRows) ? draft.dropRows.slice(0, MAX_EXERCISE_SETS - 1).filter(
        (row) => row && typeof row.weight === 'string' && typeof row.repetitions === 'string' && typeof row.restDuration === 'string',
      ) : [],
    }
  } catch {
    window.sessionStorage.removeItem(getExerciseParametersDraftStorageKey(exerciseId))
    return null
  }
}

function WorkoutExerciseFields({ exercise, showExecutionControls = false, detailsExpanded = true, onToggleDetails, onExerciseStarted, onExerciseCompleted, onSave }: WorkoutExerciseFieldsProps) {
  const [parametersDraft] = useState<ExerciseParametersDraft | null>(() => getSavedExerciseParametersDraft(exercise.id))
  const [editing, setEditing] = useState(Boolean(parametersDraft))
  const [weight, setWeight] = useState(parametersDraft?.weight ?? exercise.weight_kg?.toString() ?? '')
  const [repetitions, setRepetitions] = useState(parametersDraft?.repetitions ?? exercise.repetitions?.toString() ?? '')
  const [sets, setSets] = useState(parametersDraft?.sets ?? exercise.sets?.toString() ?? '')
  const [restDuration, setRestDuration] = useState(parametersDraft?.restDuration ?? formatRestDuration(exercise.rest_duration))
  const [dropSetEnabled, setDropSetEnabled] = useState(parametersDraft?.dropSetEnabled ?? exercise.drop_set_enabled === true)
  const savedDropRows = () => (exercise.drop_set_parameters ?? []).slice(1).map(row => ({
    weight: row.weight_kg?.toString() ?? '', repetitions: String(row.repetitions), restDuration: row.rest_duration,
  }))
  const [dropRows, setDropRows] = useState<DropSetDraft[]>(parametersDraft?.dropRows ?? savedDropRows)
  const [saveError, setSaveError] = useState<string | null>(null)
  const actionInFlight = useRef(false)
  const extraSetCount = Math.max(0, Math.min(MAX_EXERCISE_SETS, Number(sets) || 0) - 1)
  const visibleDropRows = Array.from({ length: extraSetCount }, (_, index) =>
    dropRows[index] ?? { weight, repetitions, restDuration })
  const [saving, setSaving] = useState(false)
  const [execution, setExecution] = useState(() => {
    const savedExecution = getSavedExerciseExecution(exercise.id)
    return exercise.completed
      ? { ...savedExecution, started: true, remainingSets: 0, restEndsAt: null, completed: true }
      : savedExecution
  })
  const [currentTime, setCurrentTime] = useState(() => Date.now())
  const [fullscreenDismissed, setFullscreenDismissed] = useState(false)
  const [diagonalPattern, setDiagonalPattern] = useState('')
  const fullscreenRef = useRef<HTMLDivElement>(null)
  const fullscreenActive = showExecutionControls && execution.started && !execution.completed && !fullscreenDismissed
  const currentSet = getExerciseSet(exercise, execution.remainingSets)
  const activeDropSet = showExecutionControls && execution.started && !execution.completed ? currentSet : null
  const nextDropSet = activeDropSet && execution.setInProgress
    ? getExerciseSet(exercise, execution.remainingSets - 1) : null
  const reserveNextDropSetSpace = showExecutionControls && execution.started && !execution.completed && exercise.drop_set_enabled
  const restSeconds = execution.restEndsAt === null
    ? null
    : Math.max(0, Math.ceil((execution.restEndsAt - currentTime) / 1000))

  useEffect(() => {
    if (!fullscreenActive || WORKOUT_BACKGROUND_VARIANT !== 'diagonal' || diagonalPattern) return
    const controller = new AbortController()
    void fetch(`${import.meta.env.BASE_URL}images/workout-speed-lines.svg`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error('Не удалось загрузить узор тренировки')
        return response.text()
      })
      .then(setDiagonalPattern)
      .catch((error: unknown) => {
        if (!controller.signal.aborted) console.error('Не удалось загрузить узор тренировки', error)
      })
    return () => controller.abort()
  }, [fullscreenActive, diagonalPattern])

  useEffect(() => {
    if (!fullscreenActive) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFullscreenDismissed(true)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [fullscreenActive])

  useEffect(() => {
    if (!fullscreenActive) return
    const container = fullscreenRef.current
    if (!container) return
    let frame = 0
    const updateMask = () => {
      const bounds = container.getBoundingClientRect()
      if (!bounds.width || !bounds.height) return
      const rectangles = [...container.querySelectorAll('input, button, select, textarea')].map((element) => {
        const rect = element.getBoundingClientRect()
        const x = (rect.left - bounds.left) / bounds.width * 1000
        const y = (rect.top - bounds.top) / bounds.height * 1000
        const width = rect.width / bounds.width * 1000
        const height = rect.height / bounds.height * 1000
        return `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="black"/>`
      }).join('')
      const mask = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" preserveAspectRatio="none"><rect width="1000" height="1000" fill="white"/>${rectangles}</svg>`
      container.style.setProperty('--workout-pattern-mask', `url("data:image/svg+xml,${encodeURIComponent(mask)}")`)
    }
    const schedule = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(updateMask)
    }
    const resizeObserver = new ResizeObserver(schedule)
    const observeControls = () => {
      resizeObserver.disconnect()
      resizeObserver.observe(container)
      container.querySelectorAll('input, button, select, textarea').forEach((element) => resizeObserver.observe(element))
      schedule()
    }
    const mutationObserver = new MutationObserver(observeControls)
    mutationObserver.observe(container, { childList: true, subtree: true })
    container.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    observeControls()
    return () => {
      cancelAnimationFrame(frame)
      resizeObserver.disconnect()
      mutationObserver.disconnect()
      container.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      container.style.removeProperty('--workout-pattern-mask')
    }
  }, [fullscreenActive])

  useEffect(() => {
    if (!showExecutionControls) return
    window.sessionStorage.setItem(getExerciseExecutionStorageKey(exercise.id), JSON.stringify(execution))
  }, [exercise.id, execution, showExecutionControls])

  useEffect(() => {
    const storageKey = getExerciseParametersDraftStorageKey(exercise.id)
    if (!editing || exercise.parameters_locked) {
      window.sessionStorage.removeItem(storageKey)
      return
    }

    window.sessionStorage.setItem(storageKey, JSON.stringify({ weight, repetitions, sets, restDuration, dropSetEnabled, dropRows }))
  }, [editing, exercise.id, exercise.parameters_locked, repetitions, restDuration, sets, weight, dropSetEnabled, dropRows])

  useEffect(() => {
    if (execution.restEndsAt === null) return

    const updateCountdown = () => {
      const secondsLeft = Math.ceil((execution.restEndsAt! - Date.now()) / 1000)
      if (secondsLeft <= 0) {
        playSound('/sounds/rest-finished.mp3')
        setExecution((current) => ({
          ...current,
          restEndsAt: null,
          setInProgress: current.completed ? false : true,
        }))
        return
      }

      if (
        (secondsLeft <= 14 && secondsLeft > 6 && secondsLeft % 2 === 0)
        || (secondsLeft <= 6)
      ) playSound('/sounds/countdown.mp3')
      setCurrentTime(Date.now())
    }

    const initialTimeout = window.setTimeout(updateCountdown, 0)
    const interval = window.setInterval(updateCountdown, 1000)

    return () => {
      window.clearTimeout(initialTimeout)
      window.clearInterval(interval)
    }
  }, [execution.remainingSets, execution.restEndsAt])

  const parseNumber = (
    rawValue: string,
    allowDecimal: boolean,
  ): number | null | undefined => {
    const value = rawValue.trim().replace(',', '.')
    if (!value) return null

    const valid = allowDecimal ? /^\d+(?:\.\d)?$/ : /^\d+$/
    const number = Number(value)
    if (!valid.test(value) || !Number.isFinite(number)
      || (allowDecimal ? number < 0 || number > 999999.9 : number <= 0 || number > 2147483647)) {
      alert(allowDecimal ? 'Введите вес числом с точностью до десятых' : 'Введите целое число больше нуля')
      return undefined
    }

    return number
  }

  const handleEdit = () => {
    if (exercise.parameters_locked) return
    setWeight(exercise.weight_kg?.toString() ?? '')
    setRepetitions(exercise.repetitions?.toString() ?? '')
    setSets(exercise.sets?.toString() ?? '')
    setRestDuration(formatRestDuration(exercise.rest_duration))
    setDropSetEnabled(exercise.drop_set_enabled === true)
    setDropRows(savedDropRows())
    setSaveError(null)
    setEditing(true)
  }

  const handleStartExercise = async () => {
    if (actionInFlight.current || execution.started || exercise.parameters_locked || editing) return
    const totalSets = exercise.sets ?? 0
    if (totalSets <= 0) {
      alert('Сначала укажите количество подходов и сохраните упражнение')
      return
    }

    actionInFlight.current = true
    setSaving(true)
    setSaveError(null)
    try {
      await onSave({ parameters_locked: true })
      setFullscreenDismissed(false)
      onExerciseStarted?.()
      setExecution({
        started: true,
        setInProgress: true,
        remainingSets: totalSets,
        restEndsAt: null,
        completed: false,
      })
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Не удалось начать упражнение')
    } finally {
      actionInFlight.current = false
      setSaving(false)
    }
  }

  const handleSetButtonClick = async () => {
    if (actionInFlight.current || !execution.started || execution.completed || execution.restEndsAt !== null) return
    if (!execution.setInProgress) {
      setExecution((current) => ({ ...current, setInProgress: true }))
      return
    }
    actionInFlight.current = true
    setSaveError(null)
    const { remainingSets, completed, restEndsAt, now } = finishExerciseSet(exercise, execution.remainingSets)
    try {
      if (completed) {
        setSaving(true)
        await onSave({ completed: true })
        playSound('/sounds/exercise-completed.mp3')
      }
      setCurrentTime(now)
      setExecution({ ...execution, setInProgress: !completed && !exercise.drop_set_enabled, remainingSets, restEndsAt, completed })
      if (completed) onExerciseCompleted?.()
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Не удалось завершить упражнение')
    } finally {
      actionInFlight.current = false
      setSaving(false)
    }
  }

  const handleSave = async () => {
    if (exercise.parameters_locked || actionInFlight.current) return
    const weightValue = exercise.exercise_type === 'Свободные веса / в блоке'
      ? parseNumber(weight, true)
      : null
    const repetitionsValue = parseNumber(repetitions, false)
    const setsValue = parseNumber(sets, false)
    const restValue = restDuration.trim()

    if (weightValue === undefined || repetitionsValue === undefined || setsValue === undefined) return
    if (setsValue !== null && (setsValue < 1 || setsValue > MAX_EXERCISE_SETS)) {
      setSaveError('Допустимо от 1 до 8 подходов.')
      return
    }
    if ((exercise.rest_timer_enabled || dropSetEnabled) && !/^\d{2}:[0-5]\d$/.test(restValue)) {
      alert('Введите время в формате ММ:СС')
      return
    }

    setSaveError(null)
    try {
      const dropParameters = dropSetEnabled ? [
        { weight_kg: weightValue, repetitions: repetitionsValue!, rest_duration: restValue },
        ...visibleDropRows.map(row => ({
          weight_kg: exercise.exercise_type === 'Свободные веса / в блоке' ? Number(row.weight.replace(',', '.')) : null,
          repetitions: Number(row.repetitions), rest_duration: row.restDuration,
        })),
      ] : []
      const patch: ScheduledExercisePatch = {
        weight_kg: weightValue,
        repetitions: repetitionsValue,
        sets: setsValue,
        rest_duration: exercise.rest_timer_enabled || dropSetEnabled ? restValue || null : null,
        ...(dropSetEnabled || exercise.drop_set_enabled !== undefined
          ? { drop_set_enabled: dropSetEnabled, drop_set_parameters: dropParameters } : {}),
      }
      if (dropSetEnabled && visibleDropRows.some(row => exercise.exercise_type === 'Свободные веса / в блоке' && !row.weight.trim())) {
        throw new Error('Укажите вес каждого подхода.')
      }
      prepareExercisePatch(exercise, patch)
      actionInFlight.current = true
      setSaving(true)
      await onSave(patch)
      setEditing(false)
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Не удалось сохранить параметры упражнения')
    } finally {
      actionInFlight.current = false
      setSaving(false)
    }
  }

  const content = (
    <div ref={fullscreenRef} data-workout-background={fullscreenActive ? WORKOUT_BACKGROUND_VARIANT : undefined} className={`workout-exercise-form${showExecutionControls && execution.started && !execution.completed ? ' workout-exercise-active' : ''}${fullscreenActive ? ' workout-exercise-fullscreen' : ''}`} role={fullscreenActive ? 'dialog' : undefined} aria-modal={fullscreenActive || undefined} aria-label={fullscreenActive ? `Выполнение: ${exercise.exercise_name}` : undefined}>

      {fullscreenActive && <div className="workout-diagonal-layer" aria-hidden="true" dangerouslySetInnerHTML={{ __html: diagonalPattern }} />}
      {fullscreenActive && <header className="workout-fullscreen-header"><h2 title={exercise.exercise_name}>{exercise.exercise_name}</h2></header>}
      {showExecutionControls && execution.started && !execution.completed && fullscreenDismissed && <button type="button" className="ghost compact workout-fullscreen-reopen" onClick={() => setFullscreenDismissed(false)}>На весь экран</button>}
      {(editing || exercise.drop_set_enabled) && !(showExecutionControls && execution.started && !execution.completed) && (
        <label className="toggle drop-set-toggle" onClick={(event) => event.stopPropagation()}>
          <input
            type="checkbox"
            checked={editing ? dropSetEnabled : exercise.drop_set_enabled === true}
            disabled={!editing || saving || exercise.parameters_locked}
            onChange={(event) => {
              setDropSetEnabled(event.target.checked)
              setSaveError(null)
            }}
          />
          <span>Дроп сет</span>
        </label>
      )}
      {editing && dropSetEnabled && <p className="drop-set-heading">Подход 1</p>}
      <div className="workout-exercise-fields">
        {exercise.exercise_type === 'Свободные веса / в блоке' && (
          <label className="workout-weight-field">
            <span className="workout-field-title">
              Вес снаряда
              {exercise.double_volume && <DoubleVolumeIcon />}
            </span>
            <span className="workout-input-with-next">
            <input
              type="text"
              inputMode="decimal"
              value={editing ? weight : (activeDropSet?.weight_kg ?? exercise.weight_kg)?.toString() ?? ''}
              onChange={(event) => setWeight(event.currentTarget.value.replace(/[^\d,.]/g, ''))}
              placeholder="0,0"
              disabled={!editing || saving || exercise.parameters_locked}
            />
            {(reserveNextDropSetSpace || (nextDropSet && nextDropSet.weight_kg !== null)) && (
              <span className={`drop-set-next-value${nextDropSet?.weight_kg == null ? ' drop-set-next-placeholder' : ''}`} aria-hidden={nextDropSet?.weight_kg == null}>{nextDropSet?.weight_kg == null ? '\u00a0' : `(${formatWeight(nextDropSet.weight_kg)} кг)`}</span>
            )}
            </span>
          </label>
        )}
        <label className="workout-repetitions-field">
          <span className="workout-field-title">Повторения</span>
          <span className="workout-input-with-next">
          <input
            type="text"
            inputMode="numeric"
            value={editing ? repetitions : (activeDropSet?.repetitions ?? exercise.repetitions)?.toString() ?? ''}
            onChange={(event) => setRepetitions(event.currentTarget.value.replace(/\D/g, ''))}
            placeholder="0"
            disabled={!editing || saving || exercise.parameters_locked}
          />
          {(reserveNextDropSetSpace || nextDropSet) && <span className={`drop-set-next-value${nextDropSet ? '' : ' drop-set-next-placeholder'}`} aria-hidden={!nextDropSet}>{nextDropSet ? `(${nextDropSet.repetitions})` : '\u00a0'}</span>}
          </span>
        </label>
        <label className="workout-sets-field">
          <span className="workout-field-title">Подходы</span>
          <input
            type="text"
            inputMode="numeric"
            value={editing ? sets : showExecutionControls && execution.started && !execution.completed ? String(execution.remainingSets) : exercise.sets?.toString() ?? ''}
            aria-label={showExecutionControls && execution.started && !execution.completed ? 'Осталось подходов' : 'Подходы'}
            maxLength={1}
            onChange={(event) => setSets(event.currentTarget.value.replace(/\D/g, ''))}
            placeholder="0"
            disabled={!editing || saving || exercise.parameters_locked}
          />
        </label>
        {(exercise.rest_timer_enabled || (editing ? dropSetEnabled : exercise.drop_set_enabled)) && (
          <label className="workout-rest-field">
            <span className="workout-field-title">Время между подходами</span>
            <span className="workout-input-with-next">
            <input
              type="text"
              inputMode="numeric"
              value={editing ? restDuration : showExecutionControls && restSeconds !== null ? formatCountdown(restSeconds) : formatRestDuration(activeDropSet?.rest_duration ?? exercise.rest_duration)}
              aria-label={showExecutionControls && restSeconds !== null ? 'Осталось времени отдыха' : 'Время между подходами'}
              onKeyDown={(event) => {
                if (!editing || saving || exercise.parameters_locked) return
                const input = event.currentTarget
                const start = input.selectionStart ?? 0
                const end = input.selectionEnd ?? start

                if (/^\d$/.test(event.key)) {
                  event.preventDefault()
                  const digitIndex = start === 2 ? 3 : Math.min(start, 4)
                  const next = `${restDuration.slice(0, digitIndex)}${event.key}${restDuration.slice(digitIndex + 1)}`
                  setRestDuration(next)
                  requestAnimationFrame(() => input.setSelectionRange(Math.min(digitIndex + 1, 5), Math.min(digitIndex + 1, 5)))
                  return
                }

                if (event.key === 'Backspace' || event.key === 'Delete') {
                  event.preventDefault()
                  const digitIndex = event.key === 'Backspace'
                    ? (start <= 3 ? Math.max(start - 1, 0) : start - 1)
                    : (start === 2 ? 3 : Math.min(start, 4))
                  if (digitIndex === 2) return
                  const next = `${restDuration.slice(0, digitIndex)}0${restDuration.slice(digitIndex + 1)}`
                  setRestDuration(next)
                  requestAnimationFrame(() => input.setSelectionRange(digitIndex, digitIndex))
                  return
                }

                if (event.key === ':') event.preventDefault()
                if (end > start && ['Backspace', 'Delete'].includes(event.key)) event.preventDefault()
              }}
              onChange={() => undefined}
              maxLength={5}
              disabled={!editing || saving || exercise.parameters_locked}
            />
            {(reserveNextDropSetSpace || nextDropSet) && <span className={`drop-set-next-value${nextDropSet ? '' : ' drop-set-next-placeholder'}`} aria-hidden={!nextDropSet}>{nextDropSet ? `(${nextDropSet.rest_duration})` : '\u00a0'}</span>}
            </span>
          </label>
        )}
      </div>
      {editing && dropSetEnabled && (
        <div className="drop-set-rows">
          {visibleDropRows.map((row, index) => {
            const change = (field: keyof DropSetDraft, value: string) => {
              setDropRows(visibleDropRows.map((item, rowIndex) => rowIndex === index ? { ...item, [field]: value } : item))
              setSaveError(null)
            }
            return (
              <fieldset key={index} className="drop-set-row" disabled={saving || exercise.parameters_locked}>
                <legend>Подход {index + 2}</legend>
                <div className="workout-exercise-fields">
                  {exercise.exercise_type === 'Свободные веса / в блоке' && (
                    <label className="workout-weight-field">
                      Вес снаряда, кг
                      <input type="text" inputMode="decimal" value={row.weight}
                        onChange={(event) => change('weight', event.target.value.replace(/[^\d,.]/g, ''))} />
                    </label>
                  )}
                  <label className="workout-repetitions-field">
                    Повторения
                    <input type="text" inputMode="numeric" value={row.repetitions}
                      onChange={(event) => change('repetitions', event.target.value.replace(/\D/g, ''))} />
                  </label>
                  <label className="workout-rest-field">
                    Отдых после подхода
                    <input type="text" inputMode="text" value={row.restDuration} placeholder="ММ:СС" maxLength={5}
                      onChange={(event) => change('restDuration', maskRestDurationInput(event.target.value))} />
                  </label>
                </div>
              </fieldset>
            )
          })}
        </div>
      )}
      {saveError && <p className="banner error" role="alert">{saveError}</p>}
      {!execution.started && <div className="workout-exercise-actions">
        {editing ? (
          <button type="button" className="primary compact" onClick={() => void handleSave()} disabled={saving || exercise.parameters_locked}>
            {saving ? 'Сохранение...' : 'Сохранить'}
          </button>
        ) : (
          <button type="button" className="ghost compact workout-exercise-edit" onClick={handleEdit} disabled={exercise.parameters_locked}>
            <span className="workout-exercise-edit-label">Редактировать</span>
          </button>
        )}
      </div>}
      {showExecutionControls && (
        <div className="exercise-execution">
          {(!execution.started || execution.completed) && <button
            type="button"
            className={execution.completed ? 'primary compact exercise-completed' : 'primary compact workout-exercise-start-button'}
            onClick={() => void handleStartExercise()}
            disabled={execution.started || exercise.parameters_locked || saving || editing}
          >
            {execution.completed ? 'Упражнение выполнено' : exercise.parameters_locked ? 'Упражнение начато' : 'Начать упражнение'}
          </button>}
          {execution.completed && getWorkedWeight(exercise) !== null && (
            <p className="worked-weight">
              Отработанный вес: <strong>{formatWeight(getWorkedWeight(exercise)!)} кг</strong>
            </p>
          )}
          {execution.started && !execution.completed && (
            <div className="exercise-set-status">
              {currentSet && (
                <div className="drop-set-current" aria-live="polite">
                  <strong>Подход <span className="workout-active-number workout-active-sets">{(exercise.sets ?? 0) - execution.remainingSets + 1}</span> из <span className="workout-active-number workout-active-sets">{exercise.sets}</span></strong>
                </div>
              )}
              <button
                type="button"
                className="danger compact"
                onClick={handleSetButtonClick}
                disabled={restSeconds !== null || execution.completed || saving}
              >
                Закончить подход
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
  const portalTarget = document.querySelector('.cabinet')
  const isActive = execution.started && !execution.completed
  const controls = showExecutionControls && !isActive && (
    <div className="today-exercise-compact-actions">
      {!detailsExpanded && <button type="button" className="edit-button today-exercise-start" aria-label={`Начать упражнение ${exercise.exercise_name}`} title={exercise.completed ? 'Упражнение выполнено' : 'Начать упражнение'} disabled={exercise.completed || exercise.parameters_locked || saving || editing} onClick={() => void handleStartExercise()}>▶</button>}
      {!detailsExpanded && <button type="button" className="today-exercise-expand" aria-expanded={false} aria-label={`Развернуть ${exercise.exercise_name}`} title="Развернуть" onClick={onToggleDetails}>▾</button>}
    </div>
  )
  return <>{controls}{(!showExecutionControls || detailsExpanded || isActive) && (fullscreenActive && portalTarget ? createPortal(content, portalTarget) : content)}{!detailsExpanded && saveError && <p className="banner error" role="alert">{saveError}</p>}</>
}

function formatRestDuration(value: string | null) {
  const [minutes = '', seconds = ''] = (value ?? '').split(':')
  const normalizedMinutes = minutes.replace(/\D/g, '').slice(0, 2).padStart(2, '0')
  const normalizedSeconds = seconds.replace(/\D/g, '').slice(0, 2).padEnd(2, '0')
  return `${normalizedMinutes}:${normalizedSeconds}`
}

function maskRestDurationInput(value: string) {
  const digits = value.replace(/\D/g, '').slice(0, 4)
  if (!digits) return ''
  const minutes = digits.slice(0, 2).padStart(2, '0')
  const seconds = digits.slice(2).padEnd(2, '0')
  return `${minutes}:${seconds}`
}

function formatCountdown(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60).toString().padStart(2, '0')
  const seconds = (totalSeconds % 60).toString().padStart(2, '0')
  return `${minutes}:${seconds}`
}

function getWorkedWeight(exercise: ScheduledExercise) {
  return getExerciseWorkedWeight(exercise)
}

type DoubleVolumeToggleProps = {
  checked: boolean
  onChange: (checked: boolean) => void
  disabled: boolean
}

function DoubleVolumeToggle({ checked, onChange, disabled }: DoubleVolumeToggleProps) {
  const [infoOpen, setInfoOpen] = useState(false)
  const infoId = useId()

  return (
    <div className="exercise-double-volume-setting">
      <div className="exercise-double-volume-control">
        <label className="toggle exercise-option-toggle">
          <input
            type="checkbox"
            checked={checked}
            onChange={(event) => onChange(event.target.checked)}
            disabled={disabled}
          />
          <span>Удвоить объём</span>
        </label>
        <button
          type="button"
          className="info-button"
          aria-label="Подробнее об удвоении объёма"
          aria-expanded={infoOpen}
          aria-controls={infoId}
          onClick={() => setInfoOpen((open) => !open)}
        >
          i
        </button>
      </div>
      {infoOpen && (
        <p id={infoId} className="exercise-double-volume-info">
          Для упражнений где поочереди зайдествованы руки или ноги будет учитываться двойной объем работы
        </p>
      )}
    </div>
  )
}

function formatWeight(value: number) {
  return value.toLocaleString('ru-RU', { maximumFractionDigits: 1 })
}

function playSound(source: string) {
  const audio = new Audio(source)
  audio.play().catch(() => undefined)
}
