import { useEffect, useId, useRef, useState } from 'react'
import type { ExternalMealPlanInput } from '../lib/types'
import { EXTERNAL_NUTRITION_MAX, FOOD_WEIGHT_MAX, validateExternalMealInput } from '../lib/external-meals'

const NUTRITION_FIELDS = [
  { key: 'kcal', label: 'Калории', unit: 'ккал' },
  { key: 'protein_g', label: 'Белки', unit: 'г' },
  { key: 'fat_g', label: 'Жиры', unit: 'г' },
  { key: 'carbs_g', label: 'Углеводы', unit: 'г' },
] as const

export function ExternalMealEditor({ initial, onSave, onClose }: {
  initial: ExternalMealPlanInput
  onSave: (data: ExternalMealPlanInput) => Promise<void>
  onClose: () => void
}) {
  const [draft, setDraft] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const busyRef = useRef(false)
  const id = useId()

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null
    formRef.current?.querySelector<HTMLInputElement>('[name="meal-name"]')?.focus({ preventScroll: true })
    return () => previousFocus?.focus({ preventScroll: true })
  }, [])

  return (
    <div className="modal-overlay external-meal-editor-overlay" onClick={() => { if (!busyRef.current) onClose() }}>
      <form
        ref={formRef}
        className="modal-content external-meal-editor"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-description`}
        aria-busy={busy}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !busyRef.current) onClose()
          if (event.key !== 'Tab') return
          const controls = Array.from(formRef.current?.querySelectorAll<HTMLElement>('input:not(:disabled),button:not(:disabled)') ?? [])
          const first = controls[0], last = controls[controls.length - 1]
          if (!first) { event.preventDefault(); formRef.current?.focus() }
          else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
        }}
        onSubmit={async (event) => {
          event.preventDefault()
          if (busyRef.current) return
          busyRef.current = true
          setBusy(true)
          setError(null)
          try { await onSave(validateExternalMealInput(draft)); onClose() }
          catch (caught) { setError(caught instanceof Error ? caught.message : 'Не удалось сохранить блюдо') }
          finally { busyRef.current = false; setBusy(false) }
        }}
      >
        <header className="external-meal-editor-head">
          <div>
            <h3 id={`${id}-title`}>Приём пищи с готовым КБЖУ</h3>
            <p id={`${id}-description`}>Укажите общие показатели блюда, а не значения на 100 г.</p>
          </div>
          <button type="button" className="icon-close" aria-label="Закрыть форму" disabled={busy} onClick={onClose}>×</button>
        </header>

        <div className="external-meal-editor-body">
          <fieldset className="external-meal-editor-fields" aria-label="Данные приёма пищи" disabled={busy}>
            <div className="external-meal-meta-fields">
              <label className="external-meal-name-field">
                <span>Название блюда</span>
                <input name="meal-name" type="text" placeholder="Например, банановые оладьи" maxLength={120} required value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
              </label>
              <label>
                <span>Дата</span>
                <input type="date" min="0001-01-01" max="9999-12-31" required value={draft.planned_on} onChange={(event) => setDraft({ ...draft, planned_on: event.target.value })} />
              </label>
            </div>

            <section className="external-meal-editor-section" aria-labelledby={`${id}-nutrition`}>
              <h4 id={`${id}-nutrition`}>КБЖУ на всё блюдо</h4>
              <div className="external-meal-fields">
                {NUTRITION_FIELDS.map(({ key, label, unit }) => (
                  <label key={key}>
                    <span>{label}</span>
                    <span className="external-meal-input-wrap">
                      <input type="number" inputMode="decimal" min="0" max={EXTERNAL_NUTRITION_MAX} step="0.01" required value={Number.isNaN(draft[key]) ? '' : draft[key]} onChange={(event) => setDraft({ ...draft, [key]: event.target.value === '' ? NaN : Number(event.target.value) })} />
                      <span className="external-meal-input-unit" aria-hidden="true">{unit}</span>
                    </span>
                  </label>
                ))}
              </div>
              <label className="external-meal-weight-field">
                <span>Вес готового блюда <small>необязательно</small></span>
                <span className="external-meal-input-wrap">
                  <input type="number" inputMode="decimal" min="0.1" max={FOOD_WEIGHT_MAX} step="0.1" placeholder="Не указан" value={draft.weight_grams ?? ''} onChange={(event) => setDraft({ ...draft, weight_grams: event.target.value === '' ? null : Number(event.target.value) })} />
                  <span className="external-meal-input-unit" aria-hidden="true">г</span>
                </span>
              </label>
            </section>

            <section className="external-meal-editor-section" aria-labelledby={`${id}-ingredients`}>
              <div className="external-meal-section-heading">
                <h4 id={`${id}-ingredients`}>Состав блюда</h4>
                <span>необязательно</span>
              </div>
              <p className="external-meal-section-hint">Добавьте ингредиенты, чтобы включить блюдо в список закупок.</p>
              <div className="external-meal-ingredients">
                {draft.ingredients.map((ingredient, index) => (
                  <div className="external-meal-ingredient" key={index}>
                    <label className="external-meal-ingredient-name">
                      <span>Ингредиент {index + 1}</span>
                      <input type="text" placeholder="Название продукта" required maxLength={120} value={ingredient.name} onChange={(event) => setDraft({ ...draft, ingredients: draft.ingredients.map((item, i) => i === index ? { ...item, name: event.target.value } : item) })} />
                    </label>
                    <label>
                      <span>Вес, г</span>
                      <input type="number" inputMode="decimal" required min="0.1" max={FOOD_WEIGHT_MAX} step="0.1" placeholder="0" value={Number.isNaN(ingredient.weight_grams) ? '' : ingredient.weight_grams} onChange={(event) => setDraft({ ...draft, ingredients: draft.ingredients.map((item, i) => i === index ? { ...item, weight_grams: event.target.value === '' ? NaN : Number(event.target.value) } : item) })} />
                    </label>
                    <button type="button" className="delete-button external-meal-remove-ingredient" aria-label={`Удалить ингредиент ${index + 1}`} onClick={() => setDraft({ ...draft, ingredients: draft.ingredients.filter((_, i) => i !== index) })}>×</button>
                  </div>
                ))}
              </div>
              <button type="button" className="ghost compact external-meal-add-ingredient" disabled={draft.ingredients.length >= 100} onClick={() => setDraft({ ...draft, ingredients: [...draft.ingredients, { name: '', weight_grams: NaN }] })}>+ Добавить ингредиент</button>
            </section>
          </fieldset>
        </div>

        {error && <p className="banner error external-meal-editor-error" role="alert">{error}</p>}
        <footer className="external-meal-editor-actions">
          <button type="button" className="ghost" disabled={busy} onClick={onClose}>Отмена</button>
          <button type="submit" className="primary" disabled={busy}>{busy ? 'Сохранение…' : 'Сохранить'}</button>
        </footer>
      </form>
    </div>
  )
}
