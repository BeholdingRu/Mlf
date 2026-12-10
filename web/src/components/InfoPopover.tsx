import { useEffect, useLayoutEffect, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'

type InfoPopoverProps = {
  id: string
  title: string
  text: string
  className: string
  anchorRef: RefObject<HTMLButtonElement | null>
  onClose: () => void
  alwaysDialog?: boolean
}

export function InfoPopover({ id, title, text, className, anchorRef, onClose, alwaysDialog = false }: InfoPopoverProps) {
  const [viewport, setViewport] = useState<{ body: HTMLElement; compact: boolean } | null>(null)

  useLayoutEffect(() => {
    const doc = anchorRef.current?.ownerDocument ?? document
    const media = doc.defaultView?.matchMedia('(max-width: 768px), (max-width: 1024px) and (max-height: 500px)')
    const updateViewport = () => setViewport({ body: doc.body, compact: media?.matches ?? false })
    updateViewport()
    media?.addEventListener('change', updateViewport)
    return () => media?.removeEventListener('change', updateViewport)
  }, [anchorRef])

  useEffect(() => {
    const doc = anchorRef.current?.ownerDocument ?? document
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      onClose()
      anchorRef.current?.focus()
    }
    doc.addEventListener('keydown', closeOnEscape)
    return () => doc.removeEventListener('keydown', closeOnEscape)
  }, [anchorRef, onClose])

  function close() {
    onClose()
    anchorRef.current?.focus()
  }

  if (!viewport || (!viewport.compact && !alwaysDialog)) return <div id={id} className={className} role="status">{text}</div>

  return createPortal(
    <div
      className="info-popover-backdrop"
      role="presentation"
      onClick={(event) => {
        event.stopPropagation()
        if (event.target === event.currentTarget) close()
      }}
    >
      <section
        id={id}
        className="info-popover-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        onKeyDown={(event) => {
          // This text-only dialog has just one focusable control.
          if (event.key === 'Tab') event.preventDefault()
        }}
      >
        <header className="info-popover-head">
          <h2 id={`${id}-title`}>{title}</h2>
          <button type="button" className="info-popover-close" onClick={close} aria-label="Закрыть информацию" autoFocus>×</button>
        </header>
        <div className="info-popover-body">{text}</div>
      </section>
    </div>,
    viewport.body,
  )
}
