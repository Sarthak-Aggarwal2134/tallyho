// In the place of the chat, while that is in a window of its own: where it is, and the way there and back. What the main session could be told
// is handed over here, as nothing goes into a terminal from that window.
import { useLayoutEffect, useRef, type JSX } from 'react'
import { plainParagraphs } from '@shared/sanitize'
import type { SideChat } from '@shared/sideChat'
import { getApi } from '../../api'
import { Icon } from '../../shell/Icon'
import { noRepeat } from '../../terminal/presses'
import { isAtWork, noteLed, useSide } from './sideStore'
import { ForMain } from './SideTurnView'

export const showChat = (ticketId: string): void => void getApi().popouts.openOwnPage(ticketId, 'side').catch(() => undefined)

/** `onBack`: the user wants the chat here again. */
export function SideOut({ ticketId, chat, onBack }: { ticketId: string; chat: SideChat | undefined; onBack(): void }): JSX.Element {
  const root = useRef<HTMLElement>(null)
  const problem = useSide((s) => s.problems[ticketId])
  const led = useSide((s) => (s.led?.ticketId === ticketId ? s.led : undefined))
  const turn = led && chat?.turns.find((t) => t.id === led.turnId)
  const words = turn?.state === 'done' ? plainParagraphs(turn.forMain ?? '') : ''
  // The button that was pressed went with the chat.
  useLayoutEffect(() => {
    if (document.activeElement === null || document.activeElement === document.body) root.current?.focus({ preventScroll: true })
  }, [])
  const isLed = led !== undefined && !led.isDone && words !== ''
  // He comes here for these words: once for each press there, and not when he comes by here later. No button gets the keyboard by itself.
  const isNew = isLed && !led.isSeen
  useLayoutEffect(() => {
    if (!isNew) return
    root.current?.focus({ preventScroll: true })
    root.current?.scrollIntoView?.({ block: 'nearest' })
    // Where not all of it has room, what is to be pressed goes first.
    root.current?.querySelector('.for-main-card .for-main-ways')?.scrollIntoView?.({ block: 'nearest' })
    noteLed({ isSeen: true })
  }, [isNew, led?.n])
  return (
    <aside ref={root} className={`talk talk-out${isLed ? ' is-led' : ''}`} aria-label="Ask about this change" tabIndex={-1}>
      <h3>Ask about this change</h3>
      <p className="talk-where">
        <Icon name="picture-in-picture-2" size={14} />
        <span>
          This chat is in its own window.
          {chat?.turns.some(isAtWork) && ' It is answering there.'}
        </span>
      </p>
      <div className="talk-out-ways">
        <button type="button" className="btn btn-small" onKeyDown={noRepeat} onClick={(e) => e.detail <= 1 && showChat(ticketId)}>
          Show the window
        </button>
        <button
          type="button"
          className="btn btn-small btn-ghost"
          onKeyDown={noRepeat}
          onClick={(e) => {
            if (e.detail > 1) return
            onBack()
            getApi().popouts.closeOwnPage(ticketId, 'side')
          }}
        >
          Bring it back
        </button>
      </div>
      {problem !== undefined && (
        <p className="why-error" role="alert">
          {problem}
        </p>
      )}
      {led && turn && words !== '' && (
        <div className="talk-out-hand">
          <ForMain
            // Each press there opens the card, and its half second begins anew.
            key={`${led.n} ${turn.id}`}
            ticketId={ticketId}
            turn={turn}
            words={words}
            led={{ isDone: led.isDone === true, onOver: () => noteLed({ isDone: true }) }}
          />
        </div>
      )}
    </aside>
  )
}
