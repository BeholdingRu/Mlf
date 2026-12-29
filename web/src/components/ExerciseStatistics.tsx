import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import type { ScheduledExercise } from '../lib/types'
import { getExerciseWorkedWeight } from '../lib/drop-sets'
import { getRepetitionAveragesBySet } from '../lib/exercise-statistics'
import { formatWorkedWeight, getWorkoutMonthSummary } from '../lib/workout-month-summary'
import { WorkoutMonthComparison } from './WorkoutMonthComparison'

type ExerciseStatisticsProps = {
  exercises: ScheduledExercise[]
  from: string
  to: string
  periodLabel: string
  onClose: () => void
}

type NumericField = 'weight_kg' | 'repetitions' | 'sets'

const MONTHS = [
  'январь', 'февраль', 'март', 'апрель', 'май', 'июнь',
  'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь',
]

export function ExerciseStatistics({ exercises, from, to, periodLabel, onClose }: ExerciseStatisticsProps) {
  const [allTimeEnabled, setAllTimeEnabled] = useState(false)
  const [monthOffset, setMonthOffset] = useState(0)
  const selectedPeriod = useMemo(() => {
    if (monthOffset === 0) return { from, to, label: periodLabel }

    const [year, month] = from.split('-').map(Number)
    const selectedMonth = new Date(year, month - 1 + monthOffset, 1)
    const selectedYear = selectedMonth.getFullYear()
    const selectedMonthIndex = selectedMonth.getMonth()
    const monthNumber = String(selectedMonthIndex + 1).padStart(2, '0')
    const lastDay = new Date(selectedYear, selectedMonthIndex + 1, 0).getDate()

    return {
      from: `${selectedYear}-${monthNumber}-01`,
      to: `${selectedYear}-${monthNumber}-${String(lastDay).padStart(2, '0')}`,
      label: `${MONTHS[selectedMonthIndex]} ${selectedYear}`,
    }
  }, [from, monthOffset, periodLabel, to])
  const statistics = useMemo(() => {
    const completed = exercises.filter(
      (exercise) => exercise.completed && (
        allTimeEnabled || (
          exercise.planned_on >= selectedPeriod.from
          && exercise.planned_on <= selectedPeriod.to
        )
      ),
    )
    const groups = new Map<string, ScheduledExercise[]>()

    for (const exercise of completed) {
      const key = [
        exercise.category.trim().toLocaleLowerCase('ru-RU'),
        exercise.exercise_type,
        exercise.exercise_name.trim().toLocaleLowerCase('ru-RU'),
      ].join('\u0000')
      groups.set(key, [...(groups.get(key) ?? []), exercise])
    }

    return [...groups.values()]
      .map((items) => ({
        name: items[0].exercise_name,
        category: items[0].category,
        exerciseType: items[0].exercise_type,
        count: items.length,
        averageWeight: averageNumericField(items, 'weight_kg'),
        averageRepetitions: averageNumericField(items, 'repetitions'),
        repetitionsBySet: getRepetitionAveragesBySet(items),
        averageSets: averageNumericField(items, 'sets'),
        averageRestSeconds: averageRestDuration(items),
      }))
      .sort((a, b) => (
        a.name.localeCompare(b.name, 'ru-RU')
        || a.category.localeCompare(b.category, 'ru-RU')
        || a.exerciseType.localeCompare(b.exerciseType, 'ru-RU')
      ))
  }, [allTimeEnabled, exercises, selectedPeriod])
  const totalWorkedWeight = useMemo(() => exercises
    .filter((exercise) => exercise.completed && (
      allTimeEnabled || (
        exercise.planned_on >= selectedPeriod.from
        && exercise.planned_on <= selectedPeriod.to
      )
    ))
    .reduce((total, exercise) => total + (getExerciseWorkedWeight(exercise) ?? 0), 0),
  [allTimeEnabled, exercises, selectedPeriod])
  const monthSummary = useMemo(() => {
    const [year, month] = selectedPeriod.from.split('-').map(Number)
    return getWorkoutMonthSummary(exercises, new Date(year, month - 1, 1))
  }, [exercises, selectedPeriod.from])

  const activePeriodLabel = allTimeEnabled ? 'за всё время' : selectedPeriod.label

  const changeMonth = (direction: -1 | 1) => {
    setAllTimeEnabled(false)
    setMonthOffset((offset) => offset + direction)
  }

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }

    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [onClose])

  return (
    <div className="modal-overlay exercise-statistics-overlay" role="presentation" onClick={onClose}>
      <section
        className="modal-content exercise-statistics exercise-statistics-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`Статистика тренировок: ${activePeriodLabel}`}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="exercise-statistics-heading">
          <h3>Статистика выполненных упражнений (средние значения)</h3>
          <div className="exercise-statistics-period">
            <button
              type="button"
              className="calendar-nav"
              aria-label="Показать предыдущий месяц"
              onClick={() => changeMonth(-1)}
            >
              ←
            </button>
            <span>{activePeriodLabel}</span>
            <button
              type="button"
              className="calendar-nav"
              aria-label="Показать следующий месяц"
              onClick={() => changeMonth(1)}
            >
              →
            </button>
            <button
              type="button"
              className={`chart-filter-button${allTimeEnabled ? ' active' : ''}`}
              aria-pressed={allTimeEnabled}
              onClick={() => setAllTimeEnabled((enabled) => !enabled)}
            >
              all
            </button>
            <button
              type="button"
              className="icon-close"
              aria-label="Закрыть статистику тренировок"
              onClick={onClose}
              autoFocus
            >
              ×
            </button>
          </div>
        </div>
        <p className="exercise-statistics-total-worked-weight">
          Общий выполненный вес: <strong className="exercise-statistics-current-weight">{formatAverage(totalWorkedWeight)} кг</strong>
        </p>
        <div className="exercise-statistics-month-summary" aria-label={`Сводка за ${selectedPeriod.label}`}>
          <SummaryLabel text={`Всего вес за ${selectedPeriod.label}:`} />
          <strong className="exercise-statistics-current-weight">{formatWorkedWeight(monthSummary.workedWeight)}</strong>
          <WorkoutMonthComparison key={`worked-${selectedPeriod.from}`} values={monthSummary.workedWeightHistoryComparisons} workedWeights={monthSummary.historyWeights} monthIndex={Number(selectedPeriod.from.slice(5, 7)) - 1} />
          {monthSummary.showPlanForecast && (
            <>
              <SummaryLabel text="Прогноз по плану:" />
              <strong>{formatWorkedWeight(monthSummary.plannedWorkedWeight)}</strong>
              <WorkoutMonthComparison key={`planned-${selectedPeriod.from}`} values={monthSummary.plannedHistoryComparisons} workedWeights={monthSummary.historyWeights} monthIndex={Number(selectedPeriod.from.slice(5, 7)) - 1} />
            </>
          )}
        </div>
        {statistics.length === 0 ? (
          <p className="empty">За этот период нет выполненных упражнений.</p>
        ) : (
          <div className="exercise-statistics-table-wrap">
            <table className="exercise-statistics-table">
            <thead>
              <tr>
                <th>Упражнение</th>
                <th>Выполнено</th>
                <th>Группа мышц</th>
                <th>Вес снаряда</th>
                <th>Повторения</th>
                <th>Подходы</th>
                <th>Время отдыха</th>
              </tr>
            </thead>
            <tbody>
              {statistics.map((stat) => (
                <tr key={`${stat.category}:${stat.exerciseType}:${stat.name}`}>
                  <th scope="row">{stat.name}</th>
                  <td>{stat.count}</td>
                  <td>{stat.category}</td>
                  <td className="workout-value-weight">{stat.averageWeight !== null ? `${formatAverage(stat.averageWeight)} кг` : '—'}</td>
                  <td className="workout-value-repetitions">{stat.repetitionsBySet
                    ? stat.repetitionsBySet.map((value) => value === null ? '—' : formatAverage(value)).join(' \\ ')
                    : stat.averageRepetitions !== null ? formatAverage(stat.averageRepetitions) : '—'}</td>
                  <td className="workout-value-sets">{stat.averageSets !== null ? formatAverage(stat.averageSets) : '—'}</td>
                  <td className="workout-value-rest">{stat.averageRestSeconds !== null ? formatDuration(stat.averageRestSeconds) : '—'}</td>
                </tr>
              ))}
            </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}

function SummaryLabel({ text }: { text: string }) {
  const characters = Array.from(text)
  const spaces = characters.filter((character) => character === ' ').length
  const spaceWeight = spaces ? 1 + 0.5625 * (characters.length - 1) / spaces : 1
  return (
    <span className="exercise-statistics-summary-label" aria-label={text} style={{ '--summary-space-weight': spaceWeight } as CSSProperties}>
      {characters.map((character, index) => (
        <span key={index} className={character === ' ' ? 'summary-word-space' : undefined} aria-hidden="true">{character === ' ' ? '\u00a0' : character}</span>
      ))}
    </span>
  )
}

function averageNumericField(exercises: ScheduledExercise[], field: NumericField) {
  const values = exercises
    .map((exercise) => {
      if (field !== 'sets' && exercise.drop_set_enabled && exercise.drop_set_parameters?.length) {
        const sets = exercise.drop_set_parameters
        if (sets.some(row => row[field] === null)) return null
        return sets.reduce((sum, row) => sum + row[field]!, 0) / sets.length
      }
      return exercise[field]
    })
    .filter((value): value is number => value !== null && Number.isFinite(value))
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
}

function averageRestDuration(exercises: ScheduledExercise[]) {
  const values = exercises
    .map((exercise) => {
      if (exercise.drop_set_enabled && exercise.drop_set_parameters?.length) {
        const rests = exercise.drop_set_parameters.slice(0, -1).map(row => parseDuration(row.rest_duration) ?? 0)
        return rests.length ? rests.reduce((sum, value) => sum + value, 0) / rests.length : null
      }
      return parseDuration(exercise.rest_duration)
    })
    .filter((value): value is number => value !== null)
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
}

function parseDuration(value: string | null) {
  if (!value) return null
  const [minutes, seconds] = value.split(':').map(Number)
  if (!Number.isFinite(minutes) || !Number.isFinite(seconds)) return null
  return minutes * 60 + seconds
}

function formatDuration(value: number) {
  const rounded = Math.round(value)
  const minutes = Math.floor(rounded / 60)
  const seconds = rounded % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

function formatAverage(value: number) {
  return value.toLocaleString('ru-RU', { maximumFractionDigits: 1 })
}
