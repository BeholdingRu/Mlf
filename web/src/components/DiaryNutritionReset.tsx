import { useId, useRef, useState, type FormEvent } from 'react'
import { useData } from '../hooks/useData'
import { InfoPopover } from './InfoPopover'

type Props = {
  date: string | null
  dateLabel: string
  today: string
}

export function DiaryNutritionReset({ date, dateLabel, today }: Props) {
  const { excludedNutritionDates, setNutritionDayExcluded } = useData()
  const excluded = date !== null && excludedNutritionDates.has(date)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const infoButton = useRef<HTMLButtonElement>(null)
  const infoId = useId()
  const titleId = useId()
  const [infoOpen, setInfoOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!date || busy) return
    setBusy(true)
    setError(null)
    try {
      await setNutritionDayExcluded(date, !excluded)
      dialogRef.current?.close()
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Не удалось сохранить отметку.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="diary-reset">
      <button
        type="button"
        className="ghost compact"
        aria-haspopup="dialog"
        disabled={!date || (!excluded && date > today) || busy}
        onClick={() => {
          setError(null)
          dialogRef.current?.showModal()
        }}
      >
        {excluded ? 'Отменить обнуление' : 'Обнулить'}
      </button>
      <button
        ref={infoButton}
        type="button"
        className="info-button"
        aria-label="Об обнулении питания"
        aria-expanded={infoOpen}
        aria-controls={infoOpen ? infoId : undefined}
        onClick={() => setInfoOpen(true)}
      >
        i
      </button>
      {infoOpen && (
        <InfoPopover
          id={infoId}
          title="Обнуление питания"
          text="расчет суток не учитывается, считать день невыполненным"
          className="diary-reset-info"
          anchorRef={infoButton}
          onClose={() => setInfoOpen(false)}
          alwaysDialog
        />
      )}
      <dialog
        ref={dialogRef}
        className="diary-reset-dialog"
        aria-labelledby={titleId}
        aria-busy={busy}
        onCancel={(event) => { if (busy) event.preventDefault() }}
        onClick={(event) => {
          if (!busy && event.target === event.currentTarget) event.currentTarget.close()
        }}
      >
        <form onSubmit={confirm}>
          <h2 id={titleId}>{excluded ? 'Отменить обнуление' : 'Обнулить питание'} за {dateLabel}?</h2>
          <p>
            {excluded
              ? 'КБЖУ снова войдут в статистику. Результат задачи питания будет рассчитываться по обычным правилам.'
              : 'День засчитается как пропуск по питанию со снижением прогресса. КБЖУ не войдут в статистику. Продукты и вес останутся в дневнике.'}
          </p>
          {error && <p className="banner error" role="alert">{error}</p>}
          <div className="diary-reset-actions">
            <button type="button" className="ghost compact" disabled={busy} onClick={() => dialogRef.current?.close()}>
              Отмена
            </button>
            <button type="submit" className={excluded ? 'primary compact' : 'danger compact'} disabled={busy}>
              {busy ? 'Сохранение…' : excluded ? 'Вернуть в расчёт' : 'Обнулить'}
            </button>
          </div>
        </form>
      </dialog>
    </div>
  )
}
