import { isBibleReadingTask } from './bible-books.ts'
import { isNutritionTask } from './nutrition-task.ts'
import { isTaskSeparator } from './task-separators.ts'
import type { Task } from './types'

export function applyDailyTaskOrder(tasks: Task[], taskIds: string[]): Task[] {
  const remainingTasks = new Map(tasks.map((task) => [task.id, task]))
  const orderedTasks: Task[] = []

  for (const id of taskIds) {
    const task = remainingTasks.get(id)
    if (!task) continue
    orderedTasks.push(task)
    remainingTasks.delete(id)
  }

  for (const task of tasks) {
    if (remainingTasks.has(task.id)) orderedTasks.push(task)
  }

  return orderedTasks
}

export function getRegularTaskDisplayPriority(
  task: Task,
  automaticNutritionEnabled: boolean,
) {
  if (task.inverted_logic) return 1
  if (isBibleReadingTask(task) || (automaticNutritionEnabled && isNutritionTask(task))) return 2
  return 0
}

export function compareRegularTasksForDisplay(
  first: Task,
  second: Task,
  automaticNutritionEnabled: boolean,
) {
  return getRegularTaskDisplayPriority(first, automaticNutritionEnabled)
    - getRegularTaskDisplayPriority(second, automaticNutritionEnabled)
    || first.sort_order - second.sort_order
    || first.created_at.localeCompare(second.created_at)
    || first.id.localeCompare(second.id)
}

export function getDisplayedRegularTasks(tasks: Task[], taskIds: string[], automaticNutritionEnabled: boolean): Task[] {
  return applyDailyTaskOrder(
    tasks.filter((task) => !task.withdrawal_syndrome)
      .sort((first, second) => compareRegularTasksForDisplay(first, second, automaticNutritionEnabled)),
    taskIds,
  )
}

export function getPrimaryDailyTasks(tasks: Task[], separators: Task[], taskIds: string[], automaticNutritionEnabled: boolean): Task[] {
  const displayed = getDisplayedRegularTasks([...tasks, ...separators], taskIds, automaticNutritionEnabled)
  const firstSeparatorIndex = displayed.findIndex(isTaskSeparator)
  return firstSeparatorIndex === -1 ? tasks : displayed.slice(0, firstSeparatorIndex)
}
