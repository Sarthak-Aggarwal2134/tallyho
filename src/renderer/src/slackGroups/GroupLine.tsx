// The quiet line in the list: Slack groups were tagged, and the app does not know which are the user's. Its button opens the question,
// which never opens by itself.
import { useEffect, useState, type RefObject } from 'react'
import { isGroupId } from '@shared/settings'
import { useUi } from '../store'
import { noRepeat } from '../terminal/presses'
import { onPress } from '../tickets/TodoButton'
import { lineWords, openGroups, useGroups } from './groupStore'

/** What it says now, or null. It moves the rows below it, so it comes only while the pointer is not over the list. */
export function useGroupLine(listRef: RefObject<HTMLElement | null>): string | null {
  const view = useGroups((s) => s.view)
  const hasGroups = useUi((s) => s.settings?.teamHandles.some(isGroupId) === true)
  const words = lineWords(view, hasGroups)
  const [isIn, setIn] = useState(false)
  const isWanted = words !== null
  useEffect(() => {
    if (!isWanted) return setIn(false)
    const list = listRef.current
    if (!list?.matches(':hover')) return setIn(true)
    const come = (): void => setIn(true)
    list.addEventListener('pointerleave', come, { once: true })
    return () => list.removeEventListener('pointerleave', come)
  }, [isWanted, listRef])
  return isIn ? words : null
}

export function GroupLine({ words }: { words: string }) {
  return (
    <div className="group-line">
      <p>{words}</p>
      <button type="button" className="btn btn-small" onKeyDown={noRepeat} onClick={onPress(openGroups)}>
        Which are yours?
      </button>
    </div>
  )
}
