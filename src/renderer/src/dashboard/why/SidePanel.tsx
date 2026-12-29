// The chat beside Why / Impact: a side session that branches off the ticket's main one, reads and answers. Nothing is asked without a press.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX, type KeyboardEvent, type RefObject } from 'react'
import { plainText } from '@shared/sanitize'
import { getApi } from '../../api'
import { MAX_KEPT_CHARS, MAX_QUESTION_CHARS, type SideChat, type SideTurn } from '@shared/sideChat'
import { cameByItself } from '../../popout/front'
import { useLeadsToApp } from '../../popout/onlyReads'
import { Icon } from '../../shell/Icon'
import { usePhone } from '../../shell/usePhone'
import { selectStatus, useUi } from '../../store'
import { noRepeat } from '../../terminal/presses'
import { atTime } from '../../util/time'
import { ask, askTyped, clear, isAtWork, renew, selectBusy, setDraft, stop, useSide } from './sideStore'
import { LeavingButton } from './LeavingButton'
import { SideCannot } from './SideCannot'
import { SideDear } from './SideDear'
import { SideTurnView } from './SideTurnView'
import { useHandsOn } from './useHandsOn'
import type { useSideChat } from './useSideChat'
import { useStaysInSight } from './useStaysInSight'

/** They fit any change, also one without a summary. `asks`: what is sent, where the words of the button alone are taken for something else. */
export const FIRST_QUESTIONS: ReadonlyArray<{ words: string; asks?: string }> = [
  { words: 'Walk me through it' },
  { words: 'Why this way and not another?' },
  { words: 'What could go wrong?' },
  // On its own it was answered with what Claude itself had understood.
  { words: 'Check whether I understood it', asks: 'Ask me one question to check whether I understood this change.' }
]

const OWN_WINDOW = 'Open the chat in its own window'

/** So near to the end counts as being there. */
const NEAR_END = 32

/** Most of it takes a moment, and what comes and goes within one is only unrest. */
const SLOW_MS = 250

/** The value once it has stood for that long, and undefined at once when it goes. */
function useSlow<T>(value: T | undefined): T | undefined {
  const [slow, setSlow] = useState<T>()
  useEffect(() => {
    if (value === undefined) return
    const timer = setTimeout(() => setSlow(value), SLOW_MS)
    return () => clearTimeout(timer)
  }, [value])
  return slow === value ? value : undefined
}

export function SidePanel({ ticketId, side: { chat, unread, again }, panel, field, isBeside, led, onClose }: { ticketId: string; side: ReturnType<typeof useSideChat>; panel: RefObject<HTMLElement | null>; field: RefObject<HTMLTextAreaElement | null>; isBeside: boolean; /** Counts how often a button of the page has led here. */ led: number; /** Not in a window of its own, which has its own ways to close. */ onClose?: () => void }): JSX.Element {
  const toField = useCallback(() => field.current?.focus({ preventScroll: true }), [field])
  const bringIntoSight = useStaysInSight(panel, !isBeside)
  useEffect(() => {
    if (led === 0) return
    bringIntoSight()
    const target = field.current ?? panel.current
    target?.focus({ preventScroll: true })
  }, [led, field, panel, bringIntoSight])

  const say = useCallback(
    (text: string, about?: string) => {
      if (cameByItself()) return
      // The button goes with the press.
      toField()
      void ask(ticketId, text, about)
    },
    [ticketId, toField]
  )
  // Until main has taken it, a question stands in the talk by the window's own word: what it costs may still be looked at. It has its id already, so it stays where it is.
  const onItsWay = useSlow(useSide((s) => s.sending[ticketId]))
  const turns = useMemo((): readonly SideTurn[] => {
    if (!chat) return []
    if (!onItsWay || chat.turns.some((t) => t.id === onItsWay.id)) return chat.turns
    return [...chat.turns, { id: onItsWay.id, at: 0, question: onItsWay.text, ...(onItsWay.about !== undefined && { about: onItsWay.about }), answer: '', state: 'waiting', doing: 'Getting ready' }]
  }, [chat, onItsWay])
  const toPanel = useCallback(() => panel.current?.focus({ preventScroll: true }), [panel])
  return (
    <aside ref={panel} className="talk" aria-label="Ask about this change" tabIndex={-1}>
      <SideHead ticketId={ticketId} chat={chat} {...(onClose && { onClose })} toField={toField} />
      {chat?.cannot && chat.turns.length === 0 ? null : chat ? (
        <SideLog ticketId={ticketId} turns={turns} canAsk={!chat.cannot} onSay={say} />
      ) : (
        <div className="talk-log" aria-busy={unread === undefined}>
          {unread !== undefined && (
            <p className="why-error" role="alert">
              Couldn&apos;t read what was said here: {unread}{' '}
              <button
                type="button"
                className="btn btn-small"
                onClick={() => {
                  // The button goes when it can be read: what reads on from here is the chat.
                  toPanel()
                  void again()
                }}
              >
                Retry
              </button>
            </p>
          )}
        </div>
      )}
      {chat?.cannot ? <SideCannot ticketId={ticketId} why={chat.cannot} onLook={again} toChat={toPanel} /> : <SideField ticketId={ticketId} chat={chat} isUnread={unread !== undefined} field={field} toField={toField} toPanel={toPanel} />}
    </aside>
  )
}

function SideHead({ ticketId, chat, onClose, toField }: { ticketId: string; chat: SideChat | undefined; onClose?: () => void; toField(): void }): JSX.Element {
  const isBusy = useSide((s) => selectBusy(s, ticketId))
  const isWorking = useUi((s) => ['working', 'helpers-running'].includes(selectStatus(s, ticketId)))
  const [isClearing, setClearing] = useState(false)
  const isPhone = usePhone()
  const keep = useRef<HTMLButtonElement>(null)
  const clearButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (isClearing) keep.current?.focus()
  }, [isClearing])
  const hasTurns = (chat?.turns.length ?? 0) > 0
  const says = ((): string => {
    if (!chat || chat.cannot) return ''
    if (chat.knowsUntil === undefined)
      return hasTurns ? 'Your next question branches off the main session anew, with all that it knows by then.' : `Your first question branches off the main session, with all that it knows.`
    return `It knows what the main session knew ${atTime(chat.knowsUntil, Date.now())}.${chat.isBehind ? ' That one went on since.' : ''}`
  })()
  return (
    <header className="talk-head">
      <div className="talk-title">
        <h3>Ask about this change</h3>
        {hasTurns && (
          <button
            ref={clearButton}
            type="button"
            className="talk-tool"
            aria-expanded={isClearing}
            onKeyDown={noRepeat}
            onClick={() => setClearing(!isClearing)}
          >
            Clear
          </button>
        )}
        {onClose && !isPhone && (
          <button
            type="button"
            className="talk-tool is-icon"
            aria-label={OWN_WINDOW}
            title={OWN_WINDOW}
            data-tour="own-side"
            onKeyDown={noRepeat}
            onClick={(e) => e.detail <= 1 && void getApi().popouts.openOwnPage(ticketId, 'side').catch(() => undefined)}
          >
            <Icon name="picture-in-picture-2" size={13} />
          </button>
        )}
        {onClose && (
          <button type="button" className="talk-tool is-icon" aria-label="Close the chat" title="Close the chat" onClick={onClose}>
            <Icon name="x" />
          </button>
        )}
      </div>
      {isClearing && hasTurns ? (
        <div className="talk-clear" role="group" aria-label="Clear">
          <p>Take away all that was said here? It cannot be brought back.</p>
          <button
            type="button"
            className="btn btn-small"
            onKeyDown={noRepeat}
            onClick={() => {
              if (cameByItself()) return
              setClearing(false)
              toField()
              void clear(ticketId)
            }}
          >
            Take it away
          </button>
          <button
            ref={keep}
            type="button"
            className="btn btn-small"
            onKeyDown={noRepeat}
            onClick={() => {
              setClearing(false)
              clearButton.current?.focus()
            }}
          >
            Keep it
          </button>
        </div>
      ) : says === '' ? null : (
        <div className="talk-branch">
          <svg viewBox="0 0 54 30" aria-hidden="true">
            <path d="M2 8H46M12 8C23 8 21 24 32 24H46" />
            <circle className={`is-main${isWorking ? ' is-live' : ''}`} cx="49" cy="8" r="4.5" />
            <circle className={chat?.knowsUntil === undefined ? 'is-side is-open' : 'is-side'} cx="49" cy="24" r="4.5" />
          </svg>
          <p>
            {says}
            {chat?.knowsUntil === undefined && !hasTurns && isWorking && <span className="talk-goes-on"> The main one goes on by itself.</span>}
            {chat?.isBehind && !chat.cannot && (
              <>
                {' '}
                <LeavingButton
                  to={toField}
                  className="why-link"
                  aria-disabled={isBusy}
                  onKeyDown={noRepeat}
                  onClick={() => {
                    if (isBusy) return
                    toField()
                    void renew(ticketId)
                  }}
                >
                  Bring it up to date
                </LeavingButton>
              </>
            )}
          </p>
        </div>
      )}
    </header>
  )
}

/** Goes along with an answer while its end is in sight. Scrolled up, it stays where the reader is. */
function SideLog({ ticketId, turns, canAsk, onSay }: { ticketId: string; turns: readonly SideTurn[]; canAsk: boolean; onSay(text: string, about?: string): void }): JSX.Element {
  const log = useRef<HTMLDivElement>(null)
  const atEnd = useRef(true)
  const before = useRef<{ id: string | undefined; isWorking: boolean }>({ id: undefined, isWorking: false })
  const [isAway, setAway] = useState(false)
  const last = turns.at(-1)
  /** Where toEnd() left it. */
  const left = useRef(0)
  const toEnd = useCallback((): void => {
    const el = log.current
    if (!el) return
    el.scrollTop = el.scrollHeight
    left.current = el.scrollTop
  }, [])
  const toLog = (): void => log.current?.focus({ preventScroll: true })
  const isNearEnd = (el: HTMLElement): boolean => el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_END
  useLayoutEffect(() => {
    const was = before.current
    before.current = { id: last?.id, isWorking: isAtWork(last) }
    if (last?.id !== was.id) atEnd.current = true
    // An answer that ends leaves the page as it stands: what comes under it may be a little out of sight, and the reader is not moved.
    else if (was.isWorking && !isAtWork(last)) return
    // He has scrolled up, and the browser tells of it only with the next frame.
    else if (atEnd.current && log.current && log.current.scrollTop < left.current && !isNearEnd(log.current)) {
      atEnd.current = false
      setAway(true)
    }
    if (atEnd.current && last) toEnd()
  }, [turns, last, toEnd])
  // The terminal opens below, or the field grows.
  useEffect(() => {
    if (!log.current || typeof ResizeObserver !== 'function') return
    const size = new ResizeObserver(() => atEnd.current && before.current.id !== undefined && toEnd())
    size.observe(log.current)
    return () => size.disconnect()
  }, [toEnd])
  const onScroll = (): void => {
    const el = log.current
    if (!el) return
    atEnd.current = isNearEnd(el)
    setAway(!atEnd.current)
  }

  // The finished answer is told once. Its single words are not, nor what was said before this page was opened.
  const [told, setTold] = useState('')
  const heard = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!last) return
    if (isAtWork(last)) {
      heard.current = last.id
      setTold('')
    } else if (heard.current === last.id) {
      heard.current = undefined
      setTold(last.state === 'failed' ? `The answer failed. ${plainText(last.why ?? '')}` : `${last.state === 'stopped' ? 'Stopped. ' : ''}${plainText(last.answer)}`)
    }
  }, [last])

  return (
    <div className="talk-middle">
      <div ref={log} className="talk-log" role="region" aria-label="What was said" tabIndex={0} onScroll={onScroll}>
        {turns.length > 0 ? (
          <ol role="list">
            {turns.map((t) => (
              <SideTurnView key={t.id} ticketId={ticketId} turn={t} isLast={t === last && canAsk} onSay={onSay} />
            ))}
          </ol>
        ) : (
          canAsk && (
            <div className="talk-first">
              <p>It can walk you through the change, answer your questions, or check what you understood.</p>
              <div className="talk-chips" role="group" aria-label="Questions to begin with">
                {FIRST_QUESTIONS.map(({ words, asks }) => (
                  <button key={words} type="button" className="talk-chip" onKeyDown={noRepeat} onClick={(e) => e.detail <= 1 && onSay(asks ?? words)}>
                    {words}
                  </button>
                ))}
              </div>
            </div>
          )
        )}
      </div>
      {isAway && isAtWork(last) && (
        <LeavingButton
          to={toLog}
          className="talk-down"
          onClick={() => {
            toEnd()
            toLog()
          }}
        >
          <Icon name="chevron-down" /> To the newest words
        </LeavingButton>
      )}
      <p className="sr-only" role="status">
        {told}
      </p>
    </div>
  )
}

function SideField({ ticketId, chat, isUnread, field, toField, toPanel }: { ticketId: string; chat: SideChat | undefined; isUnread: boolean; field: RefObject<HTMLTextAreaElement | null>; toField(): void; toPanel(): void }): JSX.Element {
  const root = useHandsOn<HTMLDivElement>(toPanel)
  const draft = useSide((s) => s.drafts[ticketId])
  const held = useSide((s) => s.held[ticketId])
  const problem = useSide((s) => s.problems[ticketId])
  const isBusy = useSide((s) => selectBusy(s, ticketId))
  const isAnswering = chat?.turns.some(isAtWork) ?? false
  const text = draft?.text ?? ''
  const isLong = text.trim().length > MAX_QUESTION_CHARS
  // Main keeps no more of it for the app (sideIpc.ts).
  const staysHere = useLeadsToApp() !== undefined && text.length > MAX_KEPT_CHARS
  const canSend = chat !== undefined && !isBusy && !isLong && text.trim() !== ''
  const isReading = useSlow(chat === undefined && !isUnread ? true : undefined)
  const notYet = chat ? undefined : isUnread ? 'What was said here could not be read. Press Retry, then ask.' : isReading && 'It still reads what was said here. You can ask in a moment.'
  const send = (): void => {
    if (!canSend || cameByItself()) return
    toField()
    void askTyped(ticketId)
  }
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
    e.preventDefault()
    // One that is held down was pressed for the question before.
    if (!e.repeat) send()
  }
  return (
    <div ref={root} className="talk-foot">
      {held && <SideDear key={held.id} ticketId={ticketId} held={held} isBusy={isBusy} toField={toField} />}
      {problem !== undefined && (
        <p className="why-error" role="alert">
          {problem}
        </p>
      )}
      {draft?.about !== undefined && (
        <p className="talk-chosen">
          <span>
            About: <b>{plainText(draft.about)}</b>
          </span>
          <button
            type="button"
            className="talk-tool is-icon"
            aria-label="Not about this part"
            title="Not about this part"
            onKeyDown={noRepeat}
            onClick={() => {
              setDraft(ticketId, { text })
              toField()
            }}
          >
            <Icon name="x" size={12} />
          </button>
        </p>
      )}
      <div className="talk-field">
        <textarea ref={field} rows={1} dir="auto" value={text} placeholder="Ask anything about this change" aria-label="Your question" aria-invalid={isLong} onChange={(e) => setDraft(ticketId, { ...draft, text: e.target.value })} onKeyDown={onKey} />
        <button type="button" className="btn btn-primary" aria-disabled={!canSend} title={notYet ?? (isBusy ? 'One question at a time' : undefined)} onKeyDown={noRepeat} onClick={(e) => e.detail <= 1 && send()}>
          Ask
        </button>
      </div>
      <div className="talk-note">
        <p role={isLong ? 'alert' : undefined} className={isLong ? 'why-error' : undefined}>
          {isLong ? `${text.trim().length.toLocaleString('en-US')} characters. ${MAX_QUESTION_CHARS.toLocaleString('en-US')} are the most.${staysHere ? ' So much is lost when this window closes.' : ''}` : (notYet ?? 'It reads and answers. Claude changes no file here.')}
        </p>
        {isAnswering && (
          <LeavingButton
            to={toField}
            className="btn btn-small"
            onKeyDown={noRepeat}
            onClick={() => {
              toField()
              void stop(ticketId)
            }}
          >
            Stop
          </LeavingButton>
        )}
      </div>
    </div>
  )
}
