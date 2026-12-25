import { useEffect, useMemo, useRef, useState } from 'react'
import { HabitBar } from './HabitBar'
import { InfoPopover } from './InfoPopover'
import { useData } from '../hooks/useData'
import { useTaskOrderDrag } from '../hooks/useTaskOrderDrag'
import { daysInclusive, isoDateInTimeZone, millisecondsUntilNextDayInTimeZone, parseISODate, percent } from '../lib/dates'
import { isNutritionTask } from '../lib/nutrition-task'
import {
  getCountdownTaskProgress,
  getRegularTaskProgressDays,
  russianDays,
  russianMissedDays,
} from '../lib/task-progress'
import { getWithdrawalPhase } from '../lib/withdrawal-phase'
import { formatWithdrawalHistory } from '../lib/withdrawal-history'
import { isBibleReadingTask, isBibleVerseTaskTitle } from '../lib/bible-books'
import { isSabbathSchoolTask } from '../lib/sabbath-school-task'
import { SabbathSchoolLessons } from './SabbathSchoolLessons'
import doveIcon from '../assets/dove.svg'
import bibleIcon from '../assets/bible.svg'
import { BibleView } from './BibleView'
import {
  applyDailyTaskOrder,
  compareRegularTasksForDisplay,
} from '../lib/daily-task-order'
import { NegativeHabitsPinForm } from './NegativeHabitsPinForm'
import { DefaultTaskSettings } from './DefaultTaskSettings'
import { FluidSubtabIndicator } from './FluidSubtabIndicator'
import { getTaskSeparatorNumber, isTaskSeparator, MAX_TASK_SEPARATORS } from '../lib/task-separators'
import { TaskSeparatorVisual } from './TaskSeparatorVisual'
import { TaskSeparatorAppearanceModal } from './TaskSeparatorAppearanceModal'

type DailyTasksSubTab = 'list' | 'manage' | 'order'

const DAILY_TASKS_SUB_TAB_STORAGE_KEY = 'mlf:daily-tasks-sub-tab'
const TASK_SETTINGS_DRAFT_STORAGE_KEY = 'mlf:task-settings-draft'
const WITHDRAWAL_TEST_DATE_STORAGE_KEY = 'mlf:withdrawal-test-date'
type TaskEditDraft = {
  title: string
  habit_days: string
  inverted_logic: boolean
}

type TaskSettingsDraft = {
  newTitle: string
  newDays: string
  newWithdrawalSyndrome: boolean
  newInvertedLogic: boolean
  newCountdownEnabled: boolean
  edits: Record<string, TaskEditDraft>
}

function getSavedDailyTasksSubTab(): DailyTasksSubTab {
  const savedTab = window.sessionStorage.getItem(DAILY_TASKS_SUB_TAB_STORAGE_KEY)
  return savedTab === 'manage' || savedTab === 'order' ? savedTab : 'list'
}

function getSavedTaskSettingsDraft(): TaskSettingsDraft | null {
  try {
    const savedDraft = window.sessionStorage.getItem(TASK_SETTINGS_DRAFT_STORAGE_KEY)
    if (!savedDraft) return null

    const draft = JSON.parse(savedDraft) as Partial<TaskSettingsDraft>
    if (
      typeof draft.newTitle !== 'string'
      || typeof draft.newDays !== 'string'
      || (draft.newWithdrawalSyndrome !== undefined && typeof draft.newWithdrawalSyndrome !== 'boolean')
      || (draft.newInvertedLogic !== undefined && typeof draft.newInvertedLogic !== 'boolean')
      || (draft.newCountdownEnabled !== undefined && typeof draft.newCountdownEnabled !== 'boolean')
      || !draft.edits
      || typeof draft.edits !== 'object'
      || Object.values(draft.edits).some(
        (edit) => (
          !edit
          || typeof edit.title !== 'string'
          || typeof edit.habit_days !== 'string'
          || (edit.inverted_logic !== undefined && typeof edit.inverted_logic !== 'boolean')
        ),
      )
    ) {
      window.sessionStorage.removeItem(TASK_SETTINGS_DRAFT_STORAGE_KEY)
      return null
    }

    return {
      newTitle: draft.newTitle,
      newDays: draft.newDays,
      newWithdrawalSyndrome: draft.newWithdrawalSyndrome ?? false,
      newInvertedLogic: draft.newWithdrawalSyndrome ? false : draft.newInvertedLogic ?? false,
      newCountdownEnabled: draft.newWithdrawalSyndrome || draft.newInvertedLogic
        ? false
        : draft.newCountdownEnabled ?? false,
      edits: Object.fromEntries(Object.entries(draft.edits).map(([taskId, edit]) => [
        taskId,
        { ...edit, inverted_logic: edit.inverted_logic ?? false },
      ])),
    }
  } catch {
    window.sessionStorage.removeItem(TASK_SETTINGS_DRAFT_STORAGE_KEY)
    return null
  }
}

export function DailyTasks({ onContinueBibleReading }: { onContinueBibleReading?: () => void }) {
  const [sabbathSchoolLessonsTaskId, setSabbathSchoolLessonsTaskId] = useState<string | null>(null)
  const [bibleVerseModalOpen, setBibleVerseModalOpen] = useState(false)
  const {
    tasks,
    taskSeparators,
    completions,
    foodHistoryLogs,
    excludedNutritionDates,
    completeToday,
    profile,
    addTask,
    updateTask,
    restartWithdrawalTask,
    deleteTask,
    saveNegativeHabitsSecurity,
    saveDailyTaskOrder,
    addTaskSeparator,
    deleteTaskSeparator,
    saveTaskSeparatorStyle,
    adminMode,
    bibleChaptersReadToday,
  } = useData()
  useEffect(() => {
    if (!bibleVerseModalOpen) return
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setBibleVerseModalOpen(false)
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [bibleVerseModalOpen])
  const nutritionFoodDates = useMemo(() => profile?.weight_enabled
    ? new Set(foodHistoryLogs.map((log) => log.logged_on)) : undefined,
  [foodHistoryLogs, profile?.weight_enabled])
  const [taskSettingsDraft] = useState<TaskSettingsDraft | null>(getSavedTaskSettingsDraft)
  const [subTab, setSubTab] = useState<DailyTasksSubTab>(getSavedDailyTasksSubTab)
  const [taskOrderBusy, setTaskOrderBusy] = useState(false)
  const [pendingTaskOrder, setPendingTaskOrder] = useState<string[] | null>(null)
  const [taskOrderError, setTaskOrderError] = useState<string | null>(null)
  const [selectedSeparatorId, setSelectedSeparatorId] = useState<string | null>(null)
  const [separatorAppearanceId, setSeparatorAppearanceId] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [newTitle, setNewTitle] = useState(taskSettingsDraft?.newTitle ?? '')
  const [newDays, setNewDays] = useState(taskSettingsDraft?.newDays ?? '21')
  const [newWithdrawalSyndrome, setNewWithdrawalSyndrome] = useState(taskSettingsDraft?.newWithdrawalSyndrome ?? false)
  const [newInvertedLogic, setNewInvertedLogic] = useState(taskSettingsDraft?.newInvertedLogic ?? false)
  const [newCountdownEnabled, setNewCountdownEnabled] = useState(taskSettingsDraft?.newCountdownEnabled ?? false)
  const [withdrawalSyndromeInfoOpen, setWithdrawalSyndromeInfoOpen] = useState(false)
  const [invertedLogicInfoOpen, setInvertedLogicInfoOpen] = useState(false)
  const withdrawalInfoButtonRef = useRef<HTMLButtonElement>(null)
  const invertedInfoButtonRef = useRef<HTMLButtonElement>(null)
  const [negativeHabitsListOpen, setNegativeHabitsListOpen] = useState(false)
  const [negativeHabitsSettingsOpen, setNegativeHabitsSettingsOpen] = useState(false)
  const [negativeHabitsListPinOpen, setNegativeHabitsListPinOpen] = useState(false)
  const [negativeHabitsSettingsPinOpen, setNegativeHabitsSettingsPinOpen] = useState(false)
  const [negativeHabitsListPin, setNegativeHabitsListPin] = useState('')
  const [negativeHabitsSettingsPin, setNegativeHabitsSettingsPin] = useState('')
  const [negativeHabitsListPinError, setNegativeHabitsListPinError] = useState<string | null>(null)
  const [negativeHabitsSettingsPinError, setNegativeHabitsSettingsPinError] = useState<string | null>(null)
  const [newNegativeHabitPin, setNewNegativeHabitPin] = useState('')
  const [negativeHabitsChangePinOpen, setNegativeHabitsChangePinOpen] = useState(false)
  const [currentNegativeHabitPin, setCurrentNegativeHabitPin] = useState('')
  const [replacementNegativeHabitPin, setReplacementNegativeHabitPin] = useState('')
  const [negativeHabitsEnablePinOpen, setNegativeHabitsEnablePinOpen] = useState(false)
  const [negativeHabitsEnablePin, setNegativeHabitsEnablePin] = useState('')
  const [negativeHabitsEnablePinError, setNegativeHabitsEnablePinError] = useState<string | null>(null)
  const [negativeHabitsSecurityBusy, setNegativeHabitsSecurityBusy] = useState(false)
  const [negativeHabitsSecurityError, setNegativeHabitsSecurityError] = useState<string | null>(null)
  const [negativeHabitsSecurityMessage, setNegativeHabitsSecurityMessage] = useState<string | null>(null)
  const [taskEditorOpen, setTaskEditorOpen] = useState(false)
  const [edits, setEdits] = useState<Record<string, TaskEditDraft>>(taskSettingsDraft?.edits ?? {})
  const [invertedConfirmationTaskId, setInvertedConfirmationTaskId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [currentTime, setCurrentTime] = useState(() => new Date())
  const today = isoDateInTimeZone(profile?.time_zone, currentTime)
  const bibleToday = today
  const [testDate, setTestDate] = useState(() => window.sessionStorage.getItem(WITHDRAWAL_TEST_DATE_STORAGE_KEY) ?? today)
  const testToday = adminMode && testDate ? testDate : today
  useEffect(() => {
    let timer: number | undefined
    const updateDay = () => {
      window.clearTimeout(timer)
      setCurrentTime(new Date())
      timer = window.setTimeout(updateDay, millisecondsUntilNextDayInTimeZone(profile?.time_zone))
    }
    const updateWhenVisible = () => {
      if (document.visibilityState === 'visible') updateDay()
    }
    timer = window.setTimeout(updateDay, 0)
    document.addEventListener('visibilitychange', updateWhenVisible)
    window.addEventListener('focus', updateDay)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', updateWhenVisible)
      window.removeEventListener('focus', updateDay)
    }
  }, [profile?.time_zone])
  const newTaskIsAutomatic = isNutritionTask({ title: newTitle }) || isBibleReadingTask({ title: newTitle })
  const taskOrder = pendingTaskOrder ?? profile?.daily_task_order ?? []
  const displayItems = [...tasks, ...taskSeparators]
  const withdrawalTasks = applyDailyTaskOrder(displayItems.filter((task) => task.withdrawal_syndrome), taskOrder)
  const negativeHabitsPin = profile?.negative_habits_pin ?? (withdrawalTasks.length > 0 ? '0000' : null)
  const negativeHabitsPinRequired = profile?.negative_habits_pin_required !== false
  const regularTasks = tasks.filter((task) => !task.withdrawal_syndrome)
  const displayedRegularTasks = applyDailyTaskOrder(displayItems.filter((task) => !task.withdrawal_syndrome).sort((first, second) => (
    compareRegularTasksForDisplay(first, second, Boolean(profile?.weight_enabled))
  )), taskOrder)
  const nutritionDefaultTask = regularTasks.find((task) => task.task_kind === 'nutrition')
    ?? regularTasks.find(isNutritionTask)
  const bibleDefaultTask = regularTasks.find((task) => task.task_kind === 'bible_reading')
    ?? regularTasks.find(isBibleReadingTask)
  const taskGroups = [
    { id: 'regular', tasks: displayedRegularTasks },
    { id: 'withdrawal', tasks: withdrawalTasks },
  ].filter((group) => group.tasks.length > 0)
  const appearanceSeparator = taskSeparators.find((task) => task.id === separatorAppearanceId)
  const { activeTaskId, overTaskId, overTrash, rowProps } = useTaskOrderDrag({
    enabled: subTab === 'order' && !taskOrderBusy && !appearanceSeparator,
    onDrop: reorderTask,
    canDelete: (taskId) => taskSeparators.some((task) => task.id === taskId),
    onDelete: (taskId) => void removeSeparator(taskId),
  })
  const taskOrderInteractionBusy = taskOrderBusy || activeTaskId !== null
  const activeSeparator = taskSeparators.find((task) => task.id === activeTaskId)
  const selectedSeparator = taskSeparators.find((task) => (
    task.id === selectedSeparatorId && (!task.withdrawal_syndrome || negativeHabitsListOpen)
  ))
  const firstTask = taskGroups.flatMap((group) => group.tasks).find((task) => !isTaskSeparator(task))

  async function createSeparator() {
    if (taskOrderInteractionBusy || !firstTask || taskSeparators.length >= MAX_TASK_SEPARATORS) return
    setTaskOrderBusy(true)
    setTaskOrderError(null)
    try {
      await addTaskSeparator(firstTask.id)
    } catch (createError) {
      setTaskOrderError(createError instanceof Error ? createError.message : 'Не удалось добавить разделитель.')
    } finally {
      setTaskOrderBusy(false)
    }
  }

  async function removeSeparator(taskId: string) {
    if (taskOrderBusy || !taskSeparators.some((task) => task.id === taskId)) return
    setTaskOrderBusy(true)
    setTaskOrderError(null)
    try {
      await deleteTaskSeparator(taskId)
      setSelectedSeparatorId((current) => current === taskId ? null : current)
    } catch (deleteError) {
      setTaskOrderError(deleteError instanceof Error ? deleteError.message : 'Не удалось удалить разделитель.')
    } finally {
      setTaskOrderBusy(false)
    }
  }

  async function updateTaskOrder(taskIds: string[]) {
    if (taskOrderBusy) return
    setTaskOrderBusy(true)
    setPendingTaskOrder(taskIds)
    setTaskOrderError(null)
    try {
      await saveDailyTaskOrder(taskIds.length > 0 ? taskIds : null)
    } catch (saveError) {
      setTaskOrderError(saveError instanceof Error
        ? saveError.message
        : 'Не удалось сохранить порядок задач. Попробуйте ещё раз.')
    } finally {
      setPendingTaskOrder(null)
      setTaskOrderBusy(false)
    }
  }

  function reorderTask(taskId: string, targetTaskId: string) {
    if (taskOrderBusy || taskId === targetTaskId) return
    const group = taskGroups.find((item) => item.tasks.some((task) => task.id === taskId))
    if (!group) return
    const reorderedTasks = [...group.tasks]
    const index = reorderedTasks.findIndex((task) => task.id === taskId)
    const targetIndex = reorderedTasks.findIndex((task) => task.id === targetTaskId)
    if (targetIndex < 0) return
    const [movedTask] = reorderedTasks.splice(index, 1)
    reorderedTasks.splice(targetIndex, 0, movedTask)
    void updateTaskOrder(taskGroups.flatMap((item) => (
      (item.id === group.id ? reorderedTasks : item.tasks).map((task) => task.id)
    )))
  }

  function moveTask(taskId: string, direction: 'up' | 'down') {
    const group = taskGroups.find((item) => item.tasks.some((task) => task.id === taskId))
    if (!group) return
    const index = group.tasks.findIndex((task) => task.id === taskId)
    const targetTask = group.tasks[index + (direction === 'up' ? -1 : 1)]
    if (targetTask) reorderTask(taskId, targetTask.id)
  }

  useEffect(() => {
    window.sessionStorage.setItem(DAILY_TASKS_SUB_TAB_STORAGE_KEY, subTab)
  }, [subTab])

  useEffect(() => {
    if (!newTitle && newDays === '21' && !newWithdrawalSyndrome && !newInvertedLogic && !newCountdownEnabled && Object.keys(edits).length === 0) {
      window.sessionStorage.removeItem(TASK_SETTINGS_DRAFT_STORAGE_KEY)
      return
    }

    window.sessionStorage.setItem(
      TASK_SETTINGS_DRAFT_STORAGE_KEY,
      JSON.stringify({ newTitle, newDays, newWithdrawalSyndrome, newInvertedLogic, newCountdownEnabled, edits }),
    )
  }, [edits, newCountdownEnabled, newDays, newInvertedLogic, newTitle, newWithdrawalSyndrome])

  useEffect(() => {
    window.sessionStorage.setItem(WITHDRAWAL_TEST_DATE_STORAGE_KEY, testDate)
  }, [testDate])

  useEffect(() => {
    if (!invertedConfirmationTaskId) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && busyId !== invertedConfirmationTaskId) {
        setInvertedConfirmationTaskId(null)
      }
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [busyId, invertedConfirmationTaskId])

  function toggleNegativeHabitsList() {
    if (negativeHabitsListOpen) {
      setNegativeHabitsListOpen(false)
      return
    }
    if (!negativeHabitsPinRequired) {
      setNegativeHabitsListOpen(true)
      return
    }
    setNegativeHabitsListPin('')
    setNegativeHabitsListPinError(null)
    setNegativeHabitsListPinOpen(true)
  }

  function toggleNegativeHabitsSettings() {
    if (negativeHabitsSettingsOpen) {
      setNegativeHabitsSettingsOpen(false)
      setNegativeHabitsChangePinOpen(false)
      setNegativeHabitsEnablePinOpen(false)
      setCurrentNegativeHabitPin('')
      setReplacementNegativeHabitPin('')
      setNegativeHabitsEnablePin('')
      setNegativeHabitsEnablePinError(null)
      setNegativeHabitsSecurityError(null)
      setNegativeHabitsSecurityMessage(null)
      return
    }
    if (!negativeHabitsPinRequired) {
      setNegativeHabitsSettingsOpen(true)
      return
    }
    setNegativeHabitsSettingsPin('')
    setNegativeHabitsSettingsPinError(null)
    setNegativeHabitsSettingsPinOpen(true)
  }

  function unlockNegativeHabitsList() {
    if (negativeHabitsListPin !== negativeHabitsPin) {
      setNegativeHabitsListPinError('Неверный PIN')
      return
    }
    setNegativeHabitsListPinOpen(false)
    setNegativeHabitsListPin('')
    setNegativeHabitsListPinError(null)
    setNegativeHabitsListOpen(true)
  }

  function unlockNegativeHabitsSettings() {
    if (negativeHabitsSettingsPin !== negativeHabitsPin) {
      setNegativeHabitsSettingsPinError('Неверный PIN')
      return
    }
    setNegativeHabitsSettingsPinOpen(false)
    setNegativeHabitsSettingsPin('')
    setNegativeHabitsSettingsPinError(null)
    setNegativeHabitsSettingsOpen(true)
  }

  async function updateNegativeHabitsPinRequired(required: boolean) {
    if (required && !negativeHabitsPinRequired) {
      setNegativeHabitsChangePinOpen(false)
      setCurrentNegativeHabitPin('')
      setReplacementNegativeHabitPin('')
      setNegativeHabitsEnablePin('')
      setNegativeHabitsEnablePinError(null)
      setNegativeHabitsEnablePinOpen(true)
      setNegativeHabitsSecurityError(null)
      setNegativeHabitsSecurityMessage(null)
      return
    }

    setNegativeHabitsSecurityBusy(true)
    setNegativeHabitsSecurityError(null)
    setNegativeHabitsSecurityMessage(null)
    try {
      await saveNegativeHabitsSecurity({ requirePin: required })
      setNegativeHabitsChangePinOpen(false)
      setCurrentNegativeHabitPin('')
      setReplacementNegativeHabitPin('')
      setNegativeHabitsEnablePinOpen(false)
      setNegativeHabitsEnablePin('')
      setNegativeHabitsSecurityMessage(required ? 'Защита PIN включена' : 'Защита PIN отключена')
    } catch (securityError) {
      setNegativeHabitsSecurityError(
        securityError instanceof Error ? securityError.message : 'Не удалось сохранить настройку PIN',
      )
    } finally {
      setNegativeHabitsSecurityBusy(false)
    }
  }

  async function confirmNegativeHabitsPinRequired() {
    if (negativeHabitsEnablePin !== negativeHabitsPin) {
      setNegativeHabitsEnablePinError('Неверный PIN')
      return
    }

    setNegativeHabitsSecurityBusy(true)
    setNegativeHabitsEnablePinError(null)
    setNegativeHabitsSecurityError(null)
    setNegativeHabitsSecurityMessage(null)
    try {
      await saveNegativeHabitsSecurity({ requirePin: true })
      setNegativeHabitsEnablePinOpen(false)
      setNegativeHabitsEnablePin('')
      setNegativeHabitsSecurityMessage('Защита PIN включена')
    } catch (securityError) {
      setNegativeHabitsEnablePinError(
        securityError instanceof Error ? securityError.message : 'Не удалось включить защиту PIN',
      )
    } finally {
      setNegativeHabitsSecurityBusy(false)
    }
  }

  async function changeNegativeHabitsPin() {
    if (!negativeHabitsPinRequired && currentNegativeHabitPin !== negativeHabitsPin) {
      setNegativeHabitsSecurityError('Неверный действующий PIN')
      return
    }
    if (!/^\d{4}$/.test(replacementNegativeHabitPin)) {
      setNegativeHabitsSecurityError('PIN должен состоять из четырёх цифр')
      return
    }
    setNegativeHabitsSecurityBusy(true)
    setNegativeHabitsSecurityError(null)
    setNegativeHabitsSecurityMessage(null)
    try {
      await saveNegativeHabitsSecurity({ pin: replacementNegativeHabitPin })
      setNegativeHabitsChangePinOpen(false)
      setCurrentNegativeHabitPin('')
      setReplacementNegativeHabitPin('')
      setNegativeHabitsSecurityMessage('PIN изменён')
    } catch (securityError) {
      setNegativeHabitsSecurityError(
        securityError instanceof Error ? securityError.message : 'Не удалось изменить PIN',
      )
    } finally {
      setNegativeHabitsSecurityBusy(false)
    }
  }

  async function onAdd() {
    const title = newTitle.trim()
    const days = Number(newDays)
    if (!title) {
      setError('Введите название задачи')
      return
    }
    if (isNutritionTask({ title }) || isBibleReadingTask({ title })) {
      setError('Добавьте эту стандартную задачу отдельной кнопкой в разделе редактирования')
      return
    }
    if (!newWithdrawalSyndrome && (!Number.isInteger(days) || days < 1)) {
      setError('Количество дней шкалы должно быть целым числом от 1')
      return
    }
    if (newWithdrawalSyndrome && !negativeHabitsPin && !/^\d{4}$/.test(newNegativeHabitPin)) {
      setError('Создайте PIN из четырёх цифр для негативной привычки/зависимости')
      return
    }
    setBusy(true)
    setError(null)
    try {
      if (newWithdrawalSyndrome && !negativeHabitsPin) {
        await saveNegativeHabitsSecurity({ pin: newNegativeHabitPin, requirePin: true })
      }
      await addTask(title, days, newWithdrawalSyndrome, newInvertedLogic, {
        countdownEnabled: newCountdownEnabled,
      })
      setNewTitle('')
      setNewDays('21')
      setNewWithdrawalSyndrome(false)
      setNewInvertedLogic(false)
      setNewCountdownEnabled(false)
      setNewNegativeHabitPin('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось добавить задачу')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="daily-tasks-view">
      <nav className="daily-tasks-tabs" aria-label="Разделы ежедневных задач">
        <FluidSubtabIndicator activeKey={subTab} />
        <button
          type="button"
          className={subTab === 'list' ? 'daily-tasks-tab active' : 'daily-tasks-tab'}
          onClick={() => setSubTab('list')}
        >
          Задачи
        </button>
        <button
          type="button"
          className={subTab === 'manage' ? 'daily-tasks-tab task-settings-tab active' : 'daily-tasks-tab task-settings-tab'}
          onClick={() => setSubTab('manage')}
          aria-label="Настроить задачи"
          title="Настроить задачи"
        >
          <span aria-hidden="true">⚙</span>
        </button>
        <button
          type="button"
          className={`daily-tasks-tab task-order-tab${subTab === 'order' ? ' active' : ''}`}
          onClick={() => setSubTab('order')}
          aria-pressed={subTab === 'order'}
          aria-label="Изменить порядок задач"
          title="Изменить порядок задач"
        >
          <TaskOrderIcon />
        </button>
      </nav>

      {subTab === 'order' && (
        <div className="task-order-toolbar">
          <p className="hint" role="status">
            {taskOrderBusy
              ? 'Сохраняем изменения…'
              : 'Перетаскивайте задачи и разделители мышкой, а на телефоне — удерживайте пальцем. Чтобы удалить разделитель, перетащите его в корзину или выберите и нажмите корзину.'}
          </p>
          <div className="task-order-tools">
            <button
              type="button"
              className="ghost compact"
              disabled={taskOrderInteractionBusy || !firstTask || taskSeparators.length >= MAX_TASK_SEPARATORS}
              onClick={() => void createSeparator()}
              title={taskSeparators.length >= MAX_TASK_SEPARATORS ? 'Можно добавить не более пяти разделителей' : 'Добавить разделитель под первой задачей'}
            >
              Добавить разделитель
              <span className="task-separator-count">{taskSeparators.length}/{MAX_TASK_SEPARATORS}</span>
            </button>
            <button
              type="button"
              className={`ghost compact task-order-trash${overTrash ? ' is-over' : ''}`}
              data-task-order-trash=""
              disabled={taskOrderBusy || (activeTaskId !== null ? !activeSeparator : !selectedSeparator)}
              onClick={() => {
                if (!activeTaskId && selectedSeparator) void removeSeparator(selectedSeparator.id)
              }}
              aria-label="Удалить выбранный разделитель"
              title={selectedSeparator ? 'Удалить выбранный разделитель' : 'Перетащите сюда разделитель или выберите его нажатием'}
            >
              <TrashIcon />
            </button>
            <button
              type="button"
              className="ghost compact"
              disabled={taskOrderInteractionBusy || taskOrder.length === 0}
              onClick={() => void updateTaskOrder([])}
            >
              Стандартный порядок
            </button>
          </div>
          {taskOrderError && <p className="banner error" role="alert">{taskOrderError}</p>}
        </div>
      )}

      {subTab !== 'manage' ? (
        tasks.length || (subTab === 'order' && taskSeparators.length) ? (
          <>
            {adminMode && subTab === 'list' && (
              <label className="withdrawal-test-date">
                Тестовая дата
                <input
                  type="date"
                  value={testDate}
                  onChange={(event) => setTestDate(event.target.value)}
                />
                <span className="hint">Используется только для тестового отображения прогресса задач в этой вкладке.</span>
              </label>
            )}
            <ul className={`task-list${activeTaskId ? ' is-reordering' : ''}`}>
              {taskGroups.map((group) => (
                <li key={group.id} className={`task-group${group.id === 'withdrawal' ? ' negative-habits-group' : ''}`}>
                  {group.id === 'withdrawal' && (
                    <button
                      type="button"
                      className="ghost compact negative-habits-toggle"
                      aria-expanded={negativeHabitsListOpen}
                      aria-controls="negative-habits-task-list"
                      disabled={activeTaskId !== null}
                      onClick={toggleNegativeHabitsList}
                    >
                      <span>Негативные привычки/зависимости</span>
                      <span aria-hidden="true">{negativeHabitsListOpen ? '⌃' : '⌄'}</span>
                    </button>
                  )}
                  {group.id === 'withdrawal' && negativeHabitsListPinOpen && (
                    <NegativeHabitsPinForm
                      id="negative-habits-list-pin"
                      value={negativeHabitsListPin}
                      error={negativeHabitsListPinError}
                      onChange={(value) => {
                        setNegativeHabitsListPin(value)
                        setNegativeHabitsListPinError(null)
                      }}
                      onSubmit={unlockNegativeHabitsList}
                      onCancel={() => {
                        setNegativeHabitsListPinOpen(false)
                        setNegativeHabitsListPin('')
                        setNegativeHabitsListPinError(null)
                      }}
                    />
                  )}
                  {(group.id !== 'withdrawal' || negativeHabitsListOpen) && (
                  <ul
                    id={group.id === 'withdrawal' ? 'negative-habits-task-list' : undefined}
                    className="task-group-list"
                  >
                  {group.tasks.map((task, index) => {
              const separator = isTaskSeparator(task)
              const itemLabel = separator ? `Разделитель ${getTaskSeparatorNumber(task)}` : task.title
              if (subTab === 'order') {
                const activeIndex = group.tasks.findIndex((item) => item.id === activeTaskId)
                const dropIndicator = overTaskId === task.id && activeTaskId !== task.id && activeIndex >= 0
                  ? activeIndex > index ? ' is-drop-before' : ' is-drop-after'
                  : ''
                return (
                  <li
                    key={task.id}
                    className={`task-order-row${separator ? ' task-separator-row' : ''}${separator && selectedSeparator?.id === task.id ? ' is-selected' : ''}${activeTaskId === task.id ? ' is-dragging' : ''}${dropIndicator}`}
                    {...rowProps(task.id, group.id)}
                    tabIndex={separator ? 0 : undefined}
                    aria-label={separator ? itemLabel : undefined}
                    onClick={() => {
                      if (separator && !taskOrderInteractionBusy) setSelectedSeparatorId(task.id)
                    }}
                    onFocus={() => {
                      if (separator && !taskOrderInteractionBusy) setSelectedSeparatorId(task.id)
                    }}
                    onKeyDown={(event) => {
                      if (!separator || event.target !== event.currentTarget || taskOrderInteractionBusy) return
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        setSelectedSeparatorId(task.id)
                      } else if (event.key === 'Delete' || event.key === 'Backspace') {
                        event.preventDefault()
                        void removeSeparator(task.id)
                      }
                    }}
                  >
                    <TaskOrderIcon />
                    {separator
                      ? <TaskSeparatorVisual style={task.separator_style} />
                      : <strong>{task.title}</strong>}
                    <div className="task-order-actions">
                      {separator && (
                        <button
                          type="button"
                          className="ghost compact task-separator-appearance-button"
                          disabled={taskOrderInteractionBusy}
                          onClick={() => setSeparatorAppearanceId(task.id)}
                          aria-label={`Изменить вид «${itemLabel}»`}
                          title="Изменить вид разделителя"
                        >
                          <PaletteIcon />
                        </button>
                      )}
                      <button
                        type="button"
                        className="ghost compact"
                        disabled={taskOrderInteractionBusy || index === 0}
                        onClick={() => moveTask(task.id, 'up')}
                        aria-label={`Переместить «${itemLabel}» выше`}
                      >
                        Выше
                      </button>
                      <button
                        type="button"
                        className="ghost compact"
                        disabled={taskOrderInteractionBusy || index === group.tasks.length - 1}
                        onClick={() => moveTask(task.id, 'down')}
                        aria-label={`Переместить «${itemLabel}» ниже`}
                      >
                        Ниже
                      </button>
                    </div>
                  </li>
                )
              }
              if (separator) {
                return (
                  <li key={task.id} className="task-separator">
                    <span className="task-separator-graphic" role="separator" aria-label={itemLabel} aria-orientation="horizontal">
                      <TaskSeparatorVisual style={task.separator_style} />
                    </span>
                  </li>
                )
              }
              const taskToday = isBibleReadingTask(task) ? bibleToday : today
              const bibleChapterTarget = task.bible_daily_chapter_target ?? 5
              const bibleChaptersRemaining = isBibleReadingTask(task)
                ? Math.max(0, bibleChapterTarget - bibleChaptersReadToday)
                : 0
              const withdrawalPhase = getWithdrawalPhase(
                task.withdrawal_syndrome,
                task.withdrawal_started_on,
                task.withdrawal_restart_on,
                testToday,
              )
              const nutritionTask = isNutritionTask(task)
              const nutritionFailed = nutritionTask && excludedNutritionDates.has(taskToday)
              const doneToday = !nutritionFailed && !(nutritionTask && nutritionFoodDates && !nutritionFoodDates.has(taskToday)) && completions.some(
                (c) => c.task_id === task.id
                  && c.completed_on === taskToday
                  && c.progress_neutral !== true,
              )
              const countdownProgress = task.countdown_enabled
                ? getCountdownTaskProgress(task, completions, testToday, profile?.time_zone)
                : null
              const actualTotalDays = countdownProgress?.progressDays
                ?? getRegularTaskProgressDays(task, completions, taskToday, profile?.time_zone, excludedNutritionDates, nutritionFoodDates)
              const totalDays = adminMode && !task.withdrawal_syndrome && !task.countdown_enabled && !nutritionTask
                ? getVirtualCompletionDays(task.created_at, testToday)
                : actualTotalDays
              const habitFormed = !task.withdrawal_syndrome && !task.countdown_enabled && totalDays >= task.habit_days
              const countdownFinished = countdownProgress?.finished ?? false
              const taskFinished = habitFormed || countdownFinished
              const habit = withdrawalPhase
                ? percent(withdrawalPhase.remainingDays, withdrawalPhase.durationDays)
                : percent(totalDays, task.habit_days)
              const automaticNutritionTask = profile?.weight_enabled && nutritionTask
              const taskResultClass = nutritionFailed || (doneToday && task.inverted_logic)
                ? ' inverted-failed'
                : doneToday ? ' done' : ''
              const usesAutomaticCompletion = automaticNutritionTask
                || isBibleReadingTask(task)
                || isSabbathSchoolTask(task)
              const usesYellowCompletionIndicator = task.inverted_logic || usesAutomaticCompletion
              return (
                <li
                  key={task.id}
                  className={`task-row${taskFinished ? '' : taskResultClass}${automaticNutritionTask && !nutritionFailed ? ' automatic' : ''}${usesYellowCompletionIndicator ? ' yellow-completion-indicator' : ''}${habitFormed ? ' habit-formed' : ''}${countdownFinished ? ' countdown-finished' : ''}${withdrawalPhase ? ` withdrawal-${withdrawalPhase.tone}` : ''}`}
                >
                  {withdrawalPhase ? (
                    <button
                      type="button"
                      className="ghost compact withdrawal-restart-button"
                      disabled={busyId === task.id || withdrawalPhase.preparing}
                      aria-label="Начать заново"
                      title="Начать заново"
                      onClick={async () => {
                        if (!window.confirm('Вы подтверждаете прерывание задачи?')) return
                        setBusyId(task.id)
                        try {
                          await restartWithdrawalTask(task.id)
                          window.alert('Завтра отсчёт начнётся сначала. Не сдавайтесь!')
                        } finally {
                          setBusyId(null)
                        }
                      }}
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M20 11a8 8 0 1 1-2.34-5.66L20 8" />
                        <path d="M20 3v5h-5" />
                      </svg>
                    </button>
                  ) : !taskFinished && (
                    <button
                      type="button"
                      className={`check${task.inverted_logic ? ' inverted' : ''}`}
                      disabled={busyId === task.id || doneToday || automaticNutritionTask || nutritionFailed}
                      onClick={async () => {
                        if (task.inverted_logic) {
                          setInvertedConfirmationTaskId(task.id)
                          return
                        }
                        setBusyId(task.id)
                        try {
                          await completeToday(task.id)
                        } finally {
                          setBusyId(null)
                        }
                      }}
                      aria-pressed={doneToday}
                      aria-label={
                        nutritionFailed ? 'Питание за сегодня обнулено в дневнике' : automaticNutritionTask
                          ? 'Ручное выполнение недоступно: задача отмечается автоматически по калориям'
                          : doneToday
                            ? task.inverted_logic ? 'Провал отмечен сегодня' : 'Выполнено сегодня'
                            : task.inverted_logic ? 'Отметить невыполнение задачи' : 'Отметить выполнение'
                      }
                    >
                      {nutritionFailed ? '!' : doneToday ? task.inverted_logic ? '!' : '✓' : ''}
                    </button>
                  )}
                  <div className="task-body">
                    <div className="task-title-line">
                      <strong>{task.title}</strong>
                      {isBibleVerseTaskTitle(task.title) && (
                        <button type="button" className="bible-verse-task-button" onClick={() => setBibleVerseModalOpen(true)} aria-label="Открыть Библию" title="Открыть Библию">
                          <img src={bibleIcon} alt="" aria-hidden="true" />
                        </button>
                      )}
                      {isSabbathSchoolTask(task) && (
                        <button
                          type="button"
                          className="sabbath-school-task-button"
                          aria-label="Открыть уроки Субботней школы"
                          title="Открыть уроки Субботней школы"
                          aria-expanded={sabbathSchoolLessonsTaskId === task.id}
                          aria-controls={sabbathSchoolLessonsTaskId === task.id ? `sabbath-school-lessons-${task.id}` : undefined}
                          onClick={() => setSabbathSchoolLessonsTaskId((current) => current === task.id ? null : task.id)}
                        >
                          <img src={doveIcon} alt="" aria-hidden="true" />
                        </button>
                      )}
                      {isBibleReadingTask(task) && onContinueBibleReading && (
                        <button
                          type="button"
                          className="bible-continue-button"
                          onClick={onContinueBibleReading}
                        >
                          Продолжить чтение
                        </button>
                      )}
                      {bibleChaptersRemaining > 0 && (
                        <span
                          className="bible-chapter-countdown"
                          aria-label={`Осталось прочитать глав: ${bibleChaptersRemaining}`}
                        >
                          Осталось глав: {bibleChaptersRemaining}
                        </span>
                      )}
                    </div>
                    {!taskFinished && (
                      <span className="hint">
                        {nutritionFailed
                          ? 'День не выполнен. Обнуление можно отменить в дневнике.'
                          : automaticNutritionTask
                          ? doneToday
                            ? 'Выполнено автоматически по дневной норме калорий'
                            : 'Будет отмечена автоматически в 00:00, если норма калорий не превышена'
                          : withdrawalPhase
                            ? withdrawalPhase.preparing
                              ? 'Перезапуск запланирован на завтра'
                              : 'Отсчёт фазы выполняется автоматически'
                            : doneToday
                              ? task.inverted_logic ? 'Провалено сегодня' : 'Выполнено сегодня'
                              : (
                                <span className="task-hint-line">
                                  <span>
                                    {task.inverted_logic
                                      ? 'Будет автоматически отмечена успешно в 00:00'
                                      : 'Можно отметить один раз в сутки'}
                                  </span>
                                  {task.inverted_logic && (
                                    <span
                                      className="inverted-logic-indicator"
                                      title="инверсия логики"
                                      aria-label="инверсия логики"
                                      tabIndex={0}
                                    >
                                      И
                                    </span>
                                  )}
                                </span>
                              )}
                      </span>
                    )}
                  </div>
                  <HabitBar
                    value={habit}
                    label={withdrawalPhase?.label ?? (task.countdown_enabled && countdownProgress
                      ? `Осталось ${russianDays(countdownProgress.remainingDays)}${countdownProgress.missedDays > 0 ? ` · ${russianMissedDays(countdownProgress.missedDays)}` : ''}`
                      : habitFormed ? 'привычка сформирована' : undefined)}
                    valueLabel={withdrawalPhase ? withdrawalPhase.preparing ? null : withdrawalPhase.clean ? `${withdrawalPhase.freedomDays} дней свободы` : `осталось ${withdrawalPhase.remainingDays} дн.` : undefined}
                    phaseInfo={withdrawalPhase ? formatWithdrawalHistory(task, testToday, profile?.time_zone) : undefined}
                    hideTrack={withdrawalPhase?.clean}
                  />
                  {sabbathSchoolLessonsTaskId === task.id && isSabbathSchoolTask(task) && (
                    <SabbathSchoolLessons id={`sabbath-school-lessons-${task.id}`} onClose={() => setSabbathSchoolLessonsTaskId(null)} />
                  )}
                  {task.inverted_logic && invertedConfirmationTaskId === task.id && !doneToday && (
                    <div
                      className="modal-overlay"
                      role="presentation"
                      onClick={() => {
                        if (busyId !== task.id) setInvertedConfirmationTaskId(null)
                      }}
                    >
                      <form
                        className="modal-content inverted-task-confirmation"
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby={`inverted-task-confirmation-title-${task.id}`}
                        onClick={(event) => event.stopPropagation()}
                        onSubmit={async (event) => {
                          event.preventDefault()
                          setBusyId(task.id)
                          try {
                            await completeToday(task.id)
                            setInvertedConfirmationTaskId(null)
                          } finally {
                            setBusyId(null)
                          }
                        }}
                      >
                        <h3 id={`inverted-task-confirmation-title-${task.id}`}>
                          Подтвердите, что задача не выполнена сегодня
                        </h3>
                        <div className="modal-actions">
                          <button type="submit" className="danger compact" disabled={busyId === task.id}>
                            Подтвердить
                          </button>
                          <button
                            type="button"
                            className="ghost compact"
                            disabled={busyId === task.id}
                            onClick={() => setInvertedConfirmationTaskId(null)}
                            autoFocus
                          >
                            Отмена
                          </button>
                        </div>
                      </form>
                    </div>
                  )}
                </li>
              )
                  })}
                  </ul>
                  )}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <div className="empty">Пока нет задач. Добавьте первую привычку в настройках задач.</div>
        )
      ) : (
        <div className="task-settings">
          <p className="hint">
            Для каждой задачи укажите, сколько дней нужно, чтобы шкала «% формирования привычки»
            достигла 100%.
          </p>
          <div className={`task-editor-add${newWithdrawalSyndrome ? ' withdrawal-task-editor-add' : ''}`}>
            <input
              placeholder="Название задачи"
              value={newTitle}
              onChange={(event) => {
                setNewTitle(event.target.value)
                if (isNutritionTask({ title: event.target.value }) || isBibleReadingTask({ title: event.target.value })) {
                  setNewInvertedLogic(false)
                  setNewCountdownEnabled(false)
                }
              }}
            />
            <div className="withdrawal-syndrome-setting">
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={newWithdrawalSyndrome}
                  disabled={newInvertedLogic || newCountdownEnabled}
                  onChange={(event) => {
                    setNewWithdrawalSyndrome(event.target.checked)
                    if (event.target.checked) {
                      setNewInvertedLogic(false)
                      setNewCountdownEnabled(false)
                    }
                    else setNewNegativeHabitPin('')
                  }}
                />
                <span>Негативная привычка/зависимость</span>
              </label>
              <button
                ref={withdrawalInfoButtonRef}
                type="button"
                className="info-button"
                aria-label="Информация о негативной привычке или зависимости"
                aria-expanded={withdrawalSyndromeInfoOpen}
                aria-controls="withdrawal-syndrome-info"
                onClick={() => setWithdrawalSyndromeInfoOpen((open) => {
                  if (!open) setInvertedLogicInfoOpen(false)
                  return !open
                })}
              >
                i
              </button>
              {withdrawalSyndromeInfoOpen && (
                <InfoPopover
                  id="withdrawal-syndrome-info"
                  title="Негативная привычка/зависимость"
                  text="Если у вас есть биохимическая зависимость (алкогольная, никотиновая или другая), вы можете использовать эту функцию. Она покажет, сколько примерно времени осталось до момента, когда зависимость перестанет влиять на вашу жизнь. Всего будет три этапа: острый, подострый и пролонгированный. Отмечать эту задачу не нужно: она будет фиксироваться как выполненная автоматически. Сроки этапов взяты из личного опыта автора; это максимальные сроки, которые приводят различные исследования."
                  className="withdrawal-syndrome-info"
                  anchorRef={withdrawalInfoButtonRef}
                  onClose={() => setWithdrawalSyndromeInfoOpen(false)}
                />
              )}
            </div>
            <div className="task-logic-flags">
              <div className="withdrawal-syndrome-setting inverted-logic-setting-wrap">
                <label className="toggle inverted-logic-setting">
                  <input
                    type="checkbox"
                    checked={newInvertedLogic}
                    disabled={newWithdrawalSyndrome || newCountdownEnabled || newTaskIsAutomatic}
                    onChange={(event) => {
                      setNewInvertedLogic(event.target.checked)
                      if (event.target.checked) setNewCountdownEnabled(false)
                    }}
                  />
                  <span>Инверсия логики</span>
                </label>
                <button
                  ref={invertedInfoButtonRef}
                  type="button"
                  className="info-button"
                  aria-label="Информация об инверсии логики"
                  aria-expanded={invertedLogicInfoOpen}
                  aria-controls="inverted-logic-info"
                  onClick={() => setInvertedLogicInfoOpen((open) => {
                    if (!open) setWithdrawalSyndromeInfoOpen(false)
                    return !open
                  })}
                >
                  i
                </button>
                {invertedLogicInfoOpen && (
                  <InfoPopover
                    id="inverted-logic-info"
                    title="Инверсия логики"
                    text="Если включить, то подтверждение задачи будет считаться провалом, редактирование задачи при этом будет заблокированно на сутки"
                    className="withdrawal-syndrome-info"
                    anchorRef={invertedInfoButtonRef}
                    onClose={() => setInvertedLogicInfoOpen(false)}
                  />
                )}
              </div>
              <div className="withdrawal-syndrome-setting countdown-setting">
                <label className="toggle inverted-logic-setting">
                  <input
                    type="checkbox"
                    checked={newCountdownEnabled}
                    disabled={newWithdrawalSyndrome || newInvertedLogic || newTaskIsAutomatic}
                    onChange={(event) => {
                      setNewCountdownEnabled(event.target.checked)
                      if (event.target.checked) {
                        setNewWithdrawalSyndrome(false)
                        setNewInvertedLogic(false)
                      }
                    }}
                  />
                  <span>Обратный отсчёт</span>
                </label>
              </div>
            </div>
            {newWithdrawalSyndrome && !negativeHabitsPin && (
              <label className="negative-habits-create-pin">
                Создайте четырёхзначный пин
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  pattern="[0-9]{4}"
                  maxLength={4}
                  value={newNegativeHabitPin}
                  onChange={(event) => {
                    setNewNegativeHabitPin(normalizePin(event.target.value))
                    setError(null)
                  }}
                  placeholder="0000"
                  aria-label="PIN для негативной привычки или зависимости"
                />
              </label>
            )}
            {!newWithdrawalSyndrome && (
              <input
                type="number"
                min={1}
                className="days"
                value={newDays}
                onChange={(e) => setNewDays(e.target.value)}
                aria-label="Дней до 100%"
              />
            )}
            <button type="button" className="primary compact" onClick={onAdd} disabled={busy}>
              Добавить задачу
            </button>
          </div>

          <button
            type="button"
            className="ghost compact task-editor-toggle"
            aria-expanded={taskEditorOpen}
            aria-controls="task-settings-list"
            onClick={() => setTaskEditorOpen((open) => {
              if (open) {
                setNegativeHabitsSettingsOpen(false)
                setNegativeHabitsSettingsPinOpen(false)
                setNegativeHabitsSettingsPin('')
                setNegativeHabitsSettingsPinError(null)
              }
              return !open
            })}
          >
            {taskEditorOpen ? 'Скрыть редактирование' : 'Редактировать задачи/привычки'}
          </button>

          {taskEditorOpen && (
            <div id="task-settings-list" className="task-settings-editor">
              <DefaultTaskSettings
                nutritionTask={nutritionDefaultTask}
                bibleTask={bibleDefaultTask}
              />
              {tasks.some((task) => task.withdrawal_syndrome) && (
                <button
                  type="button"
                  className="ghost compact negative-habits-toggle negative-habits-settings-toggle"
                  aria-expanded={negativeHabitsSettingsOpen}
                  aria-controls="negative-habits-settings-list"
                  onClick={toggleNegativeHabitsSettings}
                >
                  <span>Негативные привычки/зависимости</span>
                  <span aria-hidden="true">{negativeHabitsSettingsOpen ? '⌃' : '⌄'}</span>
                </button>
              )}
              {negativeHabitsSettingsPinOpen && (
                <NegativeHabitsPinForm
                  id="negative-habits-settings-pin"
                  value={negativeHabitsSettingsPin}
                  error={negativeHabitsSettingsPinError}
                  onChange={(value) => {
                    setNegativeHabitsSettingsPin(value)
                    setNegativeHabitsSettingsPinError(null)
                  }}
                  onSubmit={unlockNegativeHabitsSettings}
                  onCancel={() => {
                    setNegativeHabitsSettingsPinOpen(false)
                    setNegativeHabitsSettingsPin('')
                    setNegativeHabitsSettingsPinError(null)
                  }}
                />
              )}
              {negativeHabitsSettingsOpen && (
                <div className="negative-habits-security-settings">
                  <label className="toggle negative-habits-pin-required">
                    <input
                      type="checkbox"
                      checked={negativeHabitsPinRequired}
                      disabled={negativeHabitsSecurityBusy}
                      onChange={(event) => void updateNegativeHabitsPinRequired(event.target.checked)}
                    />
                    <span>Требовать пин для раскрытия поля</span>
                  </label>
                  {negativeHabitsEnablePinOpen && (
                    <NegativeHabitsPinForm
                      id="negative-habits-enable-pin"
                      value={negativeHabitsEnablePin}
                      error={negativeHabitsEnablePinError}
                      label="Введите действующий PIN"
                      submitLabel="Включить защиту"
                      disabled={negativeHabitsSecurityBusy}
                      onChange={(value) => {
                        setNegativeHabitsEnablePin(value)
                        setNegativeHabitsEnablePinError(null)
                      }}
                      onSubmit={() => void confirmNegativeHabitsPinRequired()}
                      onCancel={() => {
                        setNegativeHabitsEnablePinOpen(false)
                        setNegativeHabitsEnablePin('')
                        setNegativeHabitsEnablePinError(null)
                      }}
                    />
                  )}
                  <button
                    type="button"
                    className="ghost compact negative-habits-change-pin-button"
                    disabled={negativeHabitsSecurityBusy}
                    onClick={() => {
                      setNegativeHabitsEnablePinOpen(false)
                      setNegativeHabitsEnablePin('')
                      setNegativeHabitsEnablePinError(null)
                      setNegativeHabitsChangePinOpen((open) => !open)
                      setCurrentNegativeHabitPin('')
                      setReplacementNegativeHabitPin('')
                      setNegativeHabitsSecurityError(null)
                      setNegativeHabitsSecurityMessage(null)
                    }}
                  >
                    Сменить пин
                  </button>
                  {negativeHabitsChangePinOpen && (
                    <form
                      className="negative-habits-change-pin-form"
                      onSubmit={(event) => {
                        event.preventDefault()
                        void changeNegativeHabitsPin()
                      }}
                    >
                      {!negativeHabitsPinRequired && (
                        <label>
                          Действующий пин
                          <input
                            type="password"
                            inputMode="numeric"
                            autoComplete="current-password"
                            pattern="[0-9]{4}"
                            maxLength={4}
                            value={currentNegativeHabitPin}
                            disabled={negativeHabitsSecurityBusy}
                            onChange={(event) => {
                              setCurrentNegativeHabitPin(normalizePin(event.target.value))
                              setNegativeHabitsSecurityError(null)
                              setNegativeHabitsSecurityMessage(null)
                            }}
                            autoFocus
                          />
                        </label>
                      )}
                      <label>
                        Новый пин
                        <input
                          type="password"
                          inputMode="numeric"
                          autoComplete="new-password"
                          pattern="[0-9]{4}"
                          maxLength={4}
                          value={replacementNegativeHabitPin}
                          disabled={negativeHabitsSecurityBusy}
                          onChange={(event) => {
                            setReplacementNegativeHabitPin(normalizePin(event.target.value))
                            setNegativeHabitsSecurityError(null)
                            setNegativeHabitsSecurityMessage(null)
                          }}
                          autoFocus={negativeHabitsPinRequired}
                        />
                      </label>
                      <div className="negative-habits-change-pin-actions">
                        <button
                          type="submit"
                          className="primary compact"
                          disabled={
                            negativeHabitsSecurityBusy
                            || replacementNegativeHabitPin.length !== 4
                            || (!negativeHabitsPinRequired && currentNegativeHabitPin.length !== 4)
                          }
                        >
                          Сохранить пин
                        </button>
                        <button
                          type="button"
                          className="ghost compact"
                          disabled={negativeHabitsSecurityBusy}
                          onClick={() => {
                            setNegativeHabitsChangePinOpen(false)
                            setCurrentNegativeHabitPin('')
                            setReplacementNegativeHabitPin('')
                            setNegativeHabitsSecurityError(null)
                          }}
                        >
                          Отмена
                        </button>
                      </div>
                    </form>
                  )}
                  {negativeHabitsSecurityError && <p className="banner error">{negativeHabitsSecurityError}</p>}
                  {negativeHabitsSecurityMessage && <p className="hint negative-habits-security-message">{negativeHabitsSecurityMessage}</p>}
                </div>
              )}
              <ul id="negative-habits-settings-list" className="task-settings-list">
                {tasks.filter((task) => (
                  task.id !== nutritionDefaultTask?.id
                  && task.id !== bibleDefaultTask?.id
                  && (!task.withdrawal_syndrome || negativeHabitsSettingsOpen)
                )).map((task) => {
                const edit = edits[task.id] ?? {
                  title: task.title,
                  habit_days: String(task.habit_days),
                  inverted_logic: task.countdown_enabled ? false : task.inverted_logic,
                }
                const inversionLockedToday = completions.some(
                  (completion) => completion.task_id === task.id
                    && completion.completed_on === (isBibleReadingTask(task) ? bibleToday : today),
                )
                const effectiveEdit = inversionLockedToday || task.countdown_enabled
                  ? { ...edit, inverted_logic: task.countdown_enabled ? false : task.inverted_logic }
                  : edit
                return (
                  <li key={task.id} className={`task-editor-row${task.withdrawal_syndrome ? ' withdrawal-task-editor-row' : ''}`}>
                    <input
                      value={effectiveEdit.title}
                      onChange={(e) =>
                        setEdits((prev) => ({
                          ...prev,
                          [task.id]: {
                            ...effectiveEdit,
                            title: e.target.value,
                            inverted_logic: task.countdown_enabled
                              || isNutritionTask({ title: e.target.value })
                              || isBibleReadingTask({ title: e.target.value })
                              ? false
                              : effectiveEdit.inverted_logic,
                          },
                        }))
                      }
                      aria-label="Название"
                    />
                    {!task.withdrawal_syndrome && (
                      <>
                        <input
                          type="number"
                          min={1}
                          className="days"
                          value={effectiveEdit.habit_days}
                          onChange={(e) =>
                            setEdits((prev) => ({
                              ...prev,
                              [task.id]: { ...effectiveEdit, habit_days: e.target.value },
                            }))
                          }
                          aria-label="Дней до заполнения шкалы"
                        />
                        <label className="toggle inverted-logic-setting task-edit-inverted-logic">
                          <input
                            type="checkbox"
                            checked={effectiveEdit.inverted_logic}
                            disabled={
                              inversionLockedToday
                              || task.countdown_enabled
                              || isNutritionTask({ title: effectiveEdit.title })
                              || isBibleReadingTask({ title: effectiveEdit.title })
                            }
                            title={
                              task.countdown_enabled
                                ? 'Для задачи с обратным отсчётом инверсия недоступна'
                                : inversionLockedToday
                                  ? 'Логику нельзя изменить после отметки за сегодня'
                                  : undefined
                            }
                            onChange={(event) => setEdits((prev) => ({
                              ...prev,
                              [task.id]: { ...effectiveEdit, inverted_logic: event.target.checked },
                            }))}
                          />
                          <span>Инверсия логики</span>
                        </label>
                      </>
                    )}
                    <button
                      type="button"
                      className="ghost compact"
                      disabled={busy}
                      onClick={async () => {
                        const days = Number(effectiveEdit.habit_days)
                        if (!effectiveEdit.title.trim() || (!task.withdrawal_syndrome && (!Number.isInteger(days) || days < 1))) {
                          setError('Проверьте название и число дней')
                          return
                        }
                        setBusy(true)
                        setError(null)
                        try {
                          await updateTask(task.id, task.withdrawal_syndrome
                            ? { title: effectiveEdit.title.trim() }
                            : {
                                title: effectiveEdit.title.trim(),
                                habit_days: days,
                                inverted_logic: task.countdown_enabled ? false : effectiveEdit.inverted_logic,
                              },
                          )
                          setEdits((prev) => {
                            const { [task.id]: _, ...next } = prev
                            return next
                          })
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Ошибка сохранения')
                        } finally {
                          setBusy(false)
                        }
                      }}
                    >
                      Сохранить
                    </button>
                    <button
                      type="button"
                      className="danger compact"
                      disabled={busy}
                      onClick={async () => {
                        if (!confirm(`Удалить задачу «${task.title}»?`)) return
                        setBusy(true)
                        setError(null)
                        try {
                          await deleteTask(task.id)
                          setEdits((prev) => {
                            const { [task.id]: _, ...next } = prev
                            return next
                          })
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Ошибка удаления')
                        } finally {
                          setBusy(false)
                        }
                      }}
                    >
                      Удалить
                    </button>
                  </li>
                )
                })}
              </ul>
            </div>
          )}
          {error && <p className="banner error">{error}</p>}
        </div>
      )}
      {subTab === 'order' && appearanceSeparator && (
        <TaskSeparatorAppearanceModal
          separator={appearanceSeparator}
          onClose={() => setSeparatorAppearanceId(null)}
          onSave={(style) => saveTaskSeparatorStyle(appearanceSeparator.id, style)}
        />
      )}
      {bibleVerseModalOpen && (
        <div className="modal-overlay bible-task-modal-overlay" onClick={() => setBibleVerseModalOpen(false)}>
          <section className="modal-content bible-task-modal" role="dialog" aria-modal="true" aria-label="Библия" onClick={(event) => event.stopPropagation()}>
            <div className="bible-task-modal-head">
              <h2>Библия</h2>
              <button type="button" className="icon-close" aria-label="Закрыть Библию" onClick={() => setBibleVerseModalOpen(false)} autoFocus>×</button>
            </div>
            <BibleView />
          </section>
        </div>
      )}
    </section>
  )
}

function TaskOrderIcon() {
  return (
    <svg
      className="task-order-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M5 9h14M5 15h14" />
    </svg>
  )
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M3 6h18M9 6V4h6v2M5 6l1 14h12l1-14M10 10v6M14 10v6" />
    </svg>
  )
}

function PaletteIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M12 3a9 9 0 1 0 0 18h1.3a2.2 2.2 0 0 0 1.5-3.8 1.6 1.6 0 0 1 1.1-2.8h1.4A3.7 3.7 0 0 0 21 10.7C21 6.4 17 3 12 3Z" />
      <circle cx="7.5" cy="10" r=".7" />
      <circle cx="10.5" cy="6.8" r=".7" />
      <circle cx="15" cy="7.5" r=".7" />
      <circle cx="6.7" cy="14.3" r=".7" />
    </svg>
  )
}

function getVirtualCompletionDays(createdAt: string, testDate: string): number {
  const createdOn = createdAt.slice(0, 10)
  if (testDate < createdOn) return 0
  return daysInclusive(parseISODate(createdOn), parseISODate(testDate))
}

function normalizePin(value: string) {
  return value.replace(/\D/g, '').slice(0, 4)
}
