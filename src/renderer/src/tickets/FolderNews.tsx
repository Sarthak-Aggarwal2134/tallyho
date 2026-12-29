// What stands over the list about folders: one that was deleted, with the way back for as long as that line stands there, and beside it why a
// ticket did not go where it was dropped, or a folder was not deleted or is not back. No clock takes either away.
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { Icon } from '../shell/Icon'
import { noRepeat } from '../terminal/presses'
import { putAwayNews, undoDelete, useFolderNews } from './moveTicket'
import { onPress } from './TodoButton'

function Line({ role, text, onAway, children }: { role: 'status' | 'alert'; text: string; onAway(): void; children?: ReactNode }) {
  return (
    // A press with the pointer leaves the keyboard where it is.
    <div className="folder-news" onMouseDown={(e) => e.preventDefault()}>
      <p role={role} dir="auto">
        {text}
      </p>
      {children}
      <button type="button" className="folders-offer-cross" aria-label="Put this line away" title="Put this line away" onKeyDown={noRepeat} onClick={onPress(onAway)}>
        <Icon name="x" size={12} />
      </button>
    </div>
  )
}

/**
 * `onBack`: the folder is there again. `after`: where the keyboard goes when the last line goes with it; from the first of two it goes to
 * the other. When the heading that was deleted had the keyboard, the way back has it next.
 */
export function FolderNews({ onBack, after }: { onBack(id: string): void; after(): HTMLElement | null }) {
  const { deleted, problem } = useFolderNews()
  const ref = useRef<HTMLDivElement>(null)
  // Read while rendering, the last moment before React changes the page.
  const hadFocus = ref.current?.contains(document.activeElement) === true
  useLayoutEffect(() => {
    if (hadFocus && (!document.activeElement || document.activeElement === document.body)) (ref.current?.querySelector('button') ?? after())?.focus()
  })
  // The heading had the keyboard. It may be gone since main has told of it, and the list has then given that to a row. Whoever has gone on
  // elsewhere meanwhile, as into a terminal, keeps it there.
  const deletion = deleted?.n
  useLayoutEffect(() => {
    const el = document.activeElement
    if (deletion !== undefined && (el === null || el === document.body || el.closest('.ticket-groups'))) ref.current?.querySelector('button')?.focus({ preventScroll: true })
  }, [deletion])
  if (!deleted && problem === undefined) return null
  return (
    <div ref={ref} className="folder-news-lines">
      {deleted && (
        <Line role="status" text={`Deleted the folder “${deleted.name}”. No ticket was deleted.`} onAway={() => putAwayNews('deleted')}>
          <button type="button" className="btn btn-small" aria-label={`Undo: bring ${deleted.name} back`} onKeyDown={noRepeat} onClick={onPress(() => void undoDelete().then((id) => id !== undefined && onBack(id)))}>
            Undo
          </button>
        </Line>
      )}
      {problem !== undefined && <Line role="alert" text={problem} onAway={() => putAwayNews('problem')} />}
    </div>
  )
}
