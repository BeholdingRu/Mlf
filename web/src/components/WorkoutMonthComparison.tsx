import { useState } from 'react'
import { formatWorkedWeight } from '../lib/workout-month-summary'

export function WorkoutMonthComparison({ values, workedWeights, monthIndex }: { values: string[], workedWeights: number[], monthIndex: number }) {
  const [expanded, setExpanded] = useState(false)
  const [showPercentages, setShowPercentages] = useState(false)
  const [page, setPage] = useState(0)
  const start = expanded ? page * 3 : 0
  const displayedValues = values.slice(start, start + (expanded ? 3 : 1))

  return (
    <span className="workout-month-comparison">
      <span className="workout-month-comparison-columns">
        {displayedValues.map((value, index) => (
          <span className="workout-month-comparison-column" key={index}>
            <span aria-hidden={!showPercentages} className={showPercentages ? undefined : 'workout-month-comparison-hidden'}>{index === 0 ? '(' : '/ '}{value}{index === displayedValues.length - 1 ? ')' : ''}</span>
            <span aria-hidden={showPercentages} className={showPercentages ? 'workout-month-comparison-hidden' : undefined}>{index === 0 ? '(' : '/ '}{formatWorkedWeight(workedWeights[start + index])}{index === displayedValues.length - 1 ? ')' : ''}</span>
            <small className="workout-month-comparison-month">{new Date(2026, monthIndex - start - index - 1, 1).toLocaleDateString('ru-RU', { month: 'long' })}</small>
          </span>
        ))}
      </span>
      <button
        type="button"
        className="diary-statistics-info-button workout-month-comparison-toggle"
        aria-expanded={expanded}
        aria-label={expanded ? 'Скрыть сравнение с двумя предыдущими месяцами' : 'Показать сравнение с двумя предыдущими месяцами'}
        title={expanded ? 'Скрыть сравнение' : 'Показать сравнение ещё за два месяца'}
        onClick={() => { setExpanded((value) => !value); setPage(0) }}
      >
        {expanded ? '−' : '+'}
      </button>
      {expanded && page > 0 && <button type="button" className="diary-statistics-info-button workout-month-comparison-toggle" aria-label="Показать более поздние месяцы" onClick={() => setPage((value) => value - 1)}>←</button>}
      {expanded && start + 3 < values.length && <button type="button" className="diary-statistics-info-button workout-month-comparison-toggle" aria-label="Показать более ранние месяцы" onClick={() => setPage((value) => value + 1)}>→</button>}
      <button
          type="button"
          className="diary-statistics-info-button workout-month-comparison-toggle"
          aria-pressed={showPercentages}
          aria-label={showPercentages ? 'Показать выполненный вес за предыдущие месяцы' : 'Показать проценты'}
          title={showPercentages ? 'Показать выполненный вес' : 'Показать проценты'}
          onClick={() => setShowPercentages((value) => !value)}
        >
          %
      </button>
    </span>
  )
}
