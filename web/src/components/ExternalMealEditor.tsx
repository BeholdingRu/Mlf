import { useEffect, useRef, useState } from 'react'
import type { ExternalMealPlanInput } from '../lib/types'
import { EXTERNAL_NUTRITION_MAX, FOOD_WEIGHT_MAX, validateExternalMealInput } from '../lib/external-meals'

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
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null
    formRef.current?.querySelector<HTMLInputElement>('input')?.focus()
    return () => previousFocus?.focus()
  }, [])
  const fields = [
    ['kcal', 'Калории, ккал'], ['protein_g', 'Белки, г'], ['fat_g', 'Жиры, г'], ['carbs_g', 'Углеводы, г'],
  ] as const
  return (
    <div className="modal-overlay" onClick={() => { if (!busyRef.current) onClose() }}>
      <form ref={formRef} className="modal-content external-meal-editor" role="dialog" aria-modal="true" aria-labelledby="external-meal-editor-title" aria-busy={busy} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => {
        if (event.key === 'Escape' && !busyRef.current) onClose()
        if (event.key === 'Tab') {
          const controls = Array.from(formRef.current?.querySelectorAll<HTMLElement>('input:not(:disabled),button:not(:disabled)') ?? [])
          const first = controls[0], last = controls[controls.length - 1]
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
        }
      }} onSubmit={async (event) => {
        event.preventDefault()
        if (busyRef.current) return
        busyRef.current = true
        setBusy(true)
        setError(null)
        try { await onSave(validateExternalMealInput(draft)); onClose() }
        catch (caught) { setError(caught instanceof Error ? caught.message : 'Не удалось сохранить блюдо') }
        finally { busyRef.current = false; setBusy(false) }
      }}>
        <h3 id="external-meal-editor-title">Приём пищи с готовым КБЖУ</h3>
        <p>Все показатели относятся ко всему блюду. Вес и состав можно не указывать.</p>
        <fieldset disabled={busy}>
          <label>Дата<input type="date" min="0001-01-01" max="9999-12-31" required value={draft.planned_on} onChange={(event) => setDraft({ ...draft, planned_on: event.target.value })} /></label>
          <label>Название<input type="text" maxLength={120} required value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
          <div className="external-meal-fields">
            {fields.map(([key, label]) => <label key={key}>{label}<input type="number" min="0" max={EXTERNAL_NUTRITION_MAX} step="0.01" required value={Number.isNaN(draft[key]) ? '' : draft[key]} onChange={(event) => setDraft({ ...draft, [key]: event.target.value === '' ? NaN : Number(event.target.value) })} /></label>)}
            <label>Вес блюда, г<input type="number" min="0.1" max={FOOD_WEIGHT_MAX} step="0.1" value={draft.weight_grams ?? ''} onChange={(event) => setDraft({ ...draft, weight_grams: event.target.value === '' ? null : Number(event.target.value) })} /></label>
          </div>
          <h4>Состав (необязательно)</h4>
          {draft.ingredients.map((ingredient, index) => <div className="external-meal-ingredient" key={index}>
            <label>Ингредиент {index + 1}<input required maxLength={120} value={ingredient.name} onChange={(event) => setDraft({ ...draft, ingredients: draft.ingredients.map((item, i) => i === index ? { ...item, name: event.target.value } : item) })} /></label>
            <label>Граммы<input type="number" required min="0.1" max={FOOD_WEIGHT_MAX} step="0.1" value={Number.isNaN(ingredient.weight_grams) ? '' : ingredient.weight_grams} onChange={(event) => setDraft({ ...draft, ingredients: draft.ingredients.map((item, i) => i === index ? { ...item, weight_grams: event.target.value === '' ? NaN : Number(event.target.value) } : item) })} /></label>
            <button type="button" className="delete-button" aria-label={`Удалить ингредиент ${index + 1}`} onClick={() => setDraft({ ...draft, ingredients: draft.ingredients.filter((_, i) => i !== index) })}>×</button>
          </div>)}
          <button type="button" className="ghost compact" disabled={draft.ingredients.length >= 100} onClick={() => setDraft({ ...draft, ingredients: [...draft.ingredients, { name: '', weight_grams: NaN }] })}>Добавить ингредиент</button>
        </fieldset>
        {error && <p className="banner error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button type="submit" className="save-button" disabled={busy}>{busy ? 'Сохранение…' : 'Сохранить'}</button>
          <button type="button" className="cancel-button" disabled={busy} onClick={onClose}>Отмена</button>
        </div>
      </form>
    </div>
  )
}
