import type { ExternalMealPlan } from '../lib/types'

const numberFormatter = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })

export function ExternalMealCard({ meal, busy, onEdit, onDelete }: {
  meal: ExternalMealPlan
  busy: boolean
  onEdit: () => void
  onDelete: () => void
}) {
  const nutrition = [
    { label: 'Калории', value: meal.kcal, unit: 'ккал' },
    { label: 'Белки', value: meal.protein_g, unit: 'г' },
    { label: 'Жиры', value: meal.fat_g, unit: 'г' },
    { label: 'Углеводы', value: meal.carbs_g, unit: 'г' },
  ]

  return (
    <article className="meal-menu-day-plan external-meal-card">
      <header className="external-meal-card-head">
        <div className="external-meal-card-heading">
          <h4>{meal.name}</h4>
          {meal.source === 'chatgpt' && <span className="external-meal-source">ChatGPT</span>}
        </div>
        <span className="external-meal-card-weight">
          {meal.weight_grams == null ? 'Вес не указан' : `${numberFormatter.format(meal.weight_grams)} г`}
        </span>
        <div className="meal-menu-day-plan-actions external-meal-card-actions">
          <button type="button" className="edit-button meal-menu-day-plan-edit" disabled={busy} onClick={onEdit} aria-label={`Редактировать приём пищи «${meal.name}»`} title="Редактировать приём пищи">✎</button>
          <button type="button" className="delete-button" disabled={busy} onClick={onDelete} aria-label={`Удалить приём пищи «${meal.name}»`} title="Удалить приём пищи">×</button>
        </div>
      </header>

      <dl className="external-meal-card-nutrition" aria-label="КБЖУ на всё блюдо">
        {nutrition.map(({ label, value, unit }, index) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd><span className={['', 'macro-protein', 'macro-fat', 'macro-carbohydrate'][index]}>{numberFormatter.format(value)}</span> <span>{unit}</span></dd>
          </div>
        ))}
      </dl>

      {meal.ingredients.length > 0 ? (
        <details className="external-meal-composition">
          <summary>Состав блюда <span>({meal.ingredients.length})</span></summary>
          <ul>
            {meal.ingredients.map((ingredient, index) => (
              <li key={index}><span>{ingredient.name}</span><span>{numberFormatter.format(ingredient.weight_grams)} г</span></li>
            ))}
          </ul>
        </details>
      ) : (
        <p className="external-meal-card-note">Состав не указан — блюдо не учитывается в закупках.</p>
      )}

    </article>
  )
}
