import { useRef, type JSX, type KeyboardEvent } from 'react'
import type { BoardService } from '@shared/board'
import { plainText } from '@shared/sanitize'

/** Which of the services that changed is shown. `id`: of what they belong to, whose panel is `<id>-flow`. */
export function ServiceTabs({ id, services, at, onAt }: { id: string; services: readonly BoardService[]; at: number; onAt(at: number): void }): JSX.Element {
  const list = useRef<HTMLDivElement>(null)
  const onKey = (e: KeyboardEvent, i: number): void => {
    const n = services.length
    const next = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i - 1 + n) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : null
    if (next === null) return
    e.preventDefault()
    onAt(next)
    list.current?.querySelectorAll<HTMLElement>('[role=tab]')[next]?.focus()
  }
  return (
    <div ref={list} className="board-tabs" role="tablist" aria-label="Services that changed">
      {services.map((s, i) => (
        <button key={i} type="button" role="tab" id={`${id}-tab-${i}`} aria-selected={i === at} aria-controls={`${id}-flow`} tabIndex={i === at ? 0 : -1} onClick={() => i !== at && onAt(i)} onKeyDown={(e) => onKey(e, i)}>
          <span dir="auto">{plainText(s.name)}</span>
        </button>
      ))}
    </div>
  )
}
