// The line over the list by status that offers the folders, to somebody who has not found the switch. Any choice of a view is the answer
// for good (`isViewChosen` in the store): its button chooses the folders, its cross the list as it is.
import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { plural } from '../dashboard/change/parts'
import { useMeetings } from '../meetings/meetingsStore'
import { SETTLES_MS } from '../meetings/useStrip'
import { Icon } from '../shell/Icon'
import type { ListView } from '../store'
import { noRepeat } from '../terminal/presses'
import { useQuestionIsNext } from '../watcher/slackQuestion'
import type { sharedEpics } from './folders'
import { onPress } from './TodoButton'

type Shared = ReturnType<typeof sharedEpics>
const wordsOf = ({ tickets, epics, own }: NonNullable<Shared>): string => `${plural(tickets, 'ticket')} ${tickets === 1 ? 'belongs' : 'belong'} to ${own > 0 ? plural(epics + own, 'folder') : plural(epics, 'epic')}.`

/**
 * What the line says now, or null, and what the rows below it need. They move down when it comes and up when it goes. So it comes only
 * while the pointer is not over them. When it goes while the pointer is on it or on them, a press right after that was meant for what
 * stood there before. `shared` is null when there is nothing to offer. It waits for the questions about Slack and the meetings, and
 * until main has said whether there is one.
 */
export function useFoldersOffer(shared: Shared) {
  const meetings = useMeetings()
  const isAsked = useQuestionIsNext() || meetings === null || meetings.from === undefined
  const isOffered = shared !== null && !isAsked
  const [isIn, setIn] = useState(false)
  const mayCome = useRef(false)
  const isOver = useRef(false)
  const isOnLine = useRef(false)
  const wentAt = useRef(-Infinity)
  // A key has no count, and is meant for what has the focus.
  const notYet = (e: MouseEvent): void => {
    if (e.detail === 0 || performance.now() - wentAt.current >= SETTLES_MS) return
    e.preventDefault()
    e.stopPropagation()
  }
  useLayoutEffect(() => {
    mayCome.current = isOffered
    if (isOffered && !isOver.current) setIn(true)
    if (isOffered || !isIn) return
    setIn(false)
    if (isOver.current || isOnLine.current) wentAt.current = performance.now()
    isOnLine.current = false
  }, [isOffered, isIn])
  return {
    words: isIn && isOffered ? wordsOf(shared) : null,
    overLine: {
      onPointerEnter: () => void (isOnLine.current = true),
      onPointerLeave: () => void (isOnLine.current = false)
    },
    overRows: {
      onPointerEnter: () => void (isOver.current = true),
      onPointerLeave: () => {
        isOver.current = false
        if (mayCome.current) setIn(true)
      },
      onMouseDownCapture: notYet,
      onClickCapture: notYet
    }
  }
}

/** It is always there, to give the keyboard to the switch when the line goes with it. */
export function FoldersOffer({ words, overLine, onAnswer }: Pick<ReturnType<typeof useFoldersOffer>, 'words' | 'overLine'> & { onAnswer(view: ListView): void }) {
  const ref = useRef<HTMLDivElement>(null)
  // Read while rendering, the last moment before React changes the page.
  const hadFocus = ref.current?.contains(document.activeElement) === true
  useLayoutEffect(() => {
    if (hadFocus && ref.current === null) document.querySelector<HTMLElement>('.side-head [role="radio"][aria-checked="true"]')?.focus()
  })
  if (words === null) return null
  return (
    // A press with the pointer leaves the keyboard where it is.
    <div ref={ref} className="folders-offer" onMouseDown={(e) => e.preventDefault()} {...overLine}>
      <p>{words}</p>
      <button type="button" className="btn btn-small" onKeyDown={noRepeat} onClick={onPress(() => onAnswer('folders'))}>
        Show in folders
      </button>
      <button type="button" className="folders-offer-cross" aria-label="Put this line away" title="Put this line away" onKeyDown={noRepeat} onClick={onPress(() => onAnswer('status'))}>
        <Icon name="x" size={12} />
      </button>
    </div>
  )
}
