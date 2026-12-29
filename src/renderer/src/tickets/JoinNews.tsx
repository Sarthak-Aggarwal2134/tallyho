// "SLACK-8 is joined to SHOP-214. Undo": over the list, right after a join, until it is put away or another one takes its place. No clock takes it away.
import { useLayoutEffect, useRef, type JSX } from 'react'
import { Icon } from '../shell/Icon'
import { useUi } from '../store'
import { noRepeat } from '../terminal/presses'
import { keysOf, putAwayJoin, undoJoin, useJoins } from './joinTickets'
import { onPress } from './TodoButton'

/** `after`: where the keyboard goes when this line goes with it. */
export function JoinNews({ after }: { after(): HTMLElement | null }): JSX.Element | null {
  const { last, problem, left } = useJoins()
  const files = useUi((s) => s.merged)
  const ref = useRef<HTMLDivElement>(null)
  // Read while rendering, the last moment before React changes the page.
  const hadFocus = ref.current?.contains(document.activeElement) === true
  useLayoutEffect(() => {
    if (hadFocus && (!document.activeElement || document.activeElement === document.body)) (ref.current?.querySelector('button') ?? after())?.focus()
  })
  if (!last && left === null) return null
  const joined = (last?.joined ?? []).flatMap((id) => files[id] ?? [])
  return (
    <div ref={ref} className="folder-news-lines">
      <div className="folder-news" onMouseDown={(e) => e.preventDefault()}>
        <p role="status" dir="auto">
          {last?.words ?? left}
        </p>
        {last && <button type="button" className="btn btn-small" aria-label={`Undo: ${keysOf(joined)} ${joined.length === 1 ? 'is by itself' : 'are by themselves'} again`} onKeyDown={noRepeat} onClick={onPress(() => void undoJoin())}>
          Undo
        </button>}
        {problem !== null && (
          <p className="inline-error" role="alert">
            {problem}
          </p>
        )}
        <button type="button" className="folders-offer-cross" aria-label="Put this line away" title="Put this line away" onKeyDown={noRepeat} onClick={onPress(putAwayJoin)}>
          <Icon name="x" size={12} />
        </button>
      </div>
    </div>
  )
}
