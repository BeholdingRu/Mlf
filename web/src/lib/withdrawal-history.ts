import { isoDateInTimeZone } from './dates.ts'
import type { Task, WithdrawalRestartHistoryEntry } from './types'

type HistoryTask = Pick<Task, 'created_at' | 'withdrawal_started_on' | 'withdrawal_restart_on' | 'withdrawal_restart_history'>
const dayFormatter = new Intl.NumberFormat('ru-RU', { style: 'unit', unit: 'day', unitDisplay: 'long', maximumFractionDigits: 0 })

function calendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '0001-01-01') return false
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function elapsedDays(from: string | null, to: string) {
  return from === null ? null : Math.max(0, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000))
}

function previousDay(value: string | null) {
  if (!calendarDate(value)) return null
  const date = new Date(`${value}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() - 1)
  const previous = date.toISOString().slice(0, 10)
  return calendarDate(previous) ? previous : null
}

export function normalizeWithdrawalRestartHistory(value: unknown): WithdrawalRestartHistoryEntry[] {
  if (!Array.isArray(value)) return []
  const byDate = new Map<string, WithdrawalRestartHistoryEntry>()
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || !calendarDate(entry.reset_on)) continue
    const previous = byDate.get(entry.reset_on)
    byDate.set(entry.reset_on, { reset_on: entry.reset_on, ...(entry.legacy === true || previous?.legacy ? { legacy: true } : {}) })
  }
  return [...byDate.values()].sort((first, second) => first.reset_on.localeCompare(second.reset_on))
}

export function getWithdrawalHistory(task: HistoryTask, today: string, timeZone?: string | null) {
  if (!calendarDate(today)) throw new Error('Некорректная дата отсчёта')
  const createdAt = new Date(task.created_at)
  const createdOn = Number.isFinite(createdAt.getTime()) ? isoDateInTimeZone(timeZone, createdAt) : null
  const historyAvailable = Array.isArray(task.withdrawal_restart_history)
  const history = normalizeWithdrawalRestartHistory(task.withdrawal_restart_history)
  // Old versions kept only the next phase-start date, not past reset dates.
  // Preserve the last known reset, but never invent the streak before it.
  const legacyReset = previousDay(task.withdrawal_restart_on)
  if (history.length === 0 && legacyReset) history.push({ reset_on: legacyReset, legacy: true })

  let periodStartedOn = createdOn
  let number = 0
  const resets = history.filter((entry) => entry.reset_on <= today).map((entry) => {
    const result = {
      label: entry.legacy ? 'Сброс до начала учёта' : `${++number}-й сброс`,
      resetOn: entry.reset_on,
      days: entry.legacy ? null : elapsedDays(periodStartedOn, entry.reset_on),
      legacy: entry.legacy === true,
    }
    periodStartedOn = entry.reset_on
    return result
  })

  return {
    totalDays: elapsedDays(createdOn, today),
    resets,
    currentDays: elapsedDays(periodStartedOn, today),
    incomplete: resets.some((reset) => reset.legacy),
    historyAvailable,
  }
}

export function formatWithdrawalHistory(task: HistoryTask, today: string, timeZone?: string | null) {
  const history = getWithdrawalHistory(task, today, timeZone)
  const duration = (days: number | null) => days === null ? 'нет сохранённых данных' : dayFormatter.format(days)
  const lines = [`Общее количество дней от создания задачи: ${duration(history.totalDays)}`]
  if (!history.historyAvailable) lines.push('\nДля сохранения истории новых сбросов требуется обновление базы данных.')
  for (const reset of history.resets) {
    const date = `${reset.resetOn.slice(8, 10)}.${reset.resetOn.slice(5, 7)}.${reset.resetOn.slice(0, 4)}`
    lines.push(`\n${reset.label} (${date}): ${duration(reset.days)}`)
  }
  lines.push(`\nПоследний отсчёт: ${duration(history.currentDays)}`)
  return lines.join('\n')
}
