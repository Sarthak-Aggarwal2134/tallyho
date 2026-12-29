// One question and what came back, with what can be done with it.
import { memo, useId, useLayoutEffect, useRef, useState, type JSX } from 'react'
import { plainParagraphs, plainText } from '@shared/sanitize'
import type { SideTurn } from '@shared/sideChat'
import { useLeadsToApp } from '../../popout/onlyReads'
import { getApi } from '../../api'
import { selectRunning, useUi, type UiState } from '../../store'
import { openTerminalOf } from '../../terminal/openTerminal'
import { noRepeat } from '../../terminal/presses'
import { atTime, clockOrDate } from '../../util/time'
import { reducesMotion } from '../../util/useMediaQuery'
import { pageOf } from '../change/inView'
import { PlanText } from '../PlanText'
import { LeavingButton } from './LeavingButton'
import { handOver, isAtWork, useSide } from './sideStore'
import { useMeant } from './useMeant'

/** What it is doing until it says so itself. */
const DOING = { waiting: 'Thinking', answering: 'Writing' } as const

interface Props {
  ticketId: string
  turn: SideTurn
  isLast: boolean
  /** Sends these words as the user's own question. The second click of a double click lands on whatever stands there by then, and asks nothing. */
  onSay(text: string, about?: string): void
}

/** Nothing below or above an answer moves when it ends: what it is doing stands in the room that the buttons take then. */
export const SideTurnView = memo(function SideTurnView({ ticketId, turn, isLast, onSay }: Props): JSX.Element {
  const leadsToApp = useLeadsToApp() !== undefined
  const answer = plainParagraphs(turn.answer)
  const isWorking = isAtWork(turn)
  const forMain = turn.state === 'done' ? plainParagraphs(turn.forMain ?? '') : ''
  const offers = turn.state === 'done' ? [...(turn.choices ?? []), ...(turn.next ?? [])].map(plainText).filter((s) => s !== '') : []
  return (
    <li className="talk-turn" data-turn={turn.id}>
      <div className="talk-question">
        <span className="sr-only">You asked: </span>
        {turn.about && <span className="talk-about">{plainText(turn.about)}</span>}
        {plainParagraphs(turn.question)}
      </div>
      {answer !== '' && (
        <div className="talk-answer">
          <PlanText text={answer} isAnswer />
        </div>
      )}
      {(isLast || forMain !== '' || turn.state === 'stopped' || turn.state === 'failed') && (
        <div className={`talk-slot${isLast ? ' is-last' : ''}`}>
          {isWorking && (
            <p className="talk-doing">
              <span className="talk-pulse" aria-hidden="true" />
              {plainText(turn.doing ?? '') || DOING[turn.state as keyof typeof DOING]}
            </p>
          )}
          {turn.state === 'stopped' && <p className="talk-ended">Stopped here.</p>}
          {turn.state === 'failed' && <p className="talk-ended why-error">{plainText(turn.why ?? '') || 'The answer failed.'}</p>}
          {forMain !== '' && (leadsToApp ? <InApp ticketId={ticketId} turn={turn} /> : <ForMain ticketId={ticketId} turn={turn} words={forMain} />)}
          {isLast && (turn.state === 'stopped' || turn.state === 'failed') && (
            <button type="button" className="talk-chip" onKeyDown={noRepeat} onClick={(e) => e.detail <= 1 && onSay(turn.question, turn.about)}>
              Ask it again
            </button>
          )}
          {isLast && offers.length > 0 && (
            <div className="talk-chips" role="group" aria-label={turn.choices?.length ? 'Your answer' : 'What you could ask next'}>
              {offers.map((words, i) => (
                <button key={i} type="button" className="talk-chip" onKeyDown={noRepeat} onClick={(e) => e.detail <= 1 && onSay(words)}>
                  {words}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </li>
  )
})

/** The words can still stand in the prompt: his next prompt there takes them along or he took them out, and they go with the session. */
const isInPrompt = (s: UiState, ticketId: string, handedAt: number): boolean =>
  selectRunning(s, ticketId) === true &&
  !(s.events[ticketId] ?? []).some((e) => e.at > handedAt && ((e.kind === 'prompt' && !e.fromHelper) || e.kind === 'session-end' || e.kind === 'session-launched'))

/** The user has not scrolled away from it, neither in the talk nor in the page around that. */
function isInSight(el: HTMLElement | null): boolean {
  if (!el) return false
  const { top, bottom } = el.getBoundingClientRect()
  return [el.closest('.talk-log'), pageOf(el)].every((around) => {
    const box = around?.getBoundingClientRect()
    return !box || (bottom > box.top && top < box.bottom)
  })
}
/** The keyboard stays where it is. */
const bringIn = (el: HTMLElement | null): void => el?.scrollIntoView?.({ behavior: reducesMotion() ? 'auto' : 'smooth', block: 'nearest' })

/** In a window of its own nothing goes into the main session's prompt: the app shows the words, and asks for the press there. */
function InApp({ ticketId, turn: { id, handedAt } }: { ticketId: string; turn: SideTurn }): JSX.Element {
  const isWaiting = useUi((s) => handedAt !== undefined && isInPrompt(s, ticketId, handedAt))
  return (
    <div className="for-main">
      {handedAt !== undefined && (
        <p role="status">{isWaiting ? `The words stand in the main session's prompt since ${clockOrDate(handedAt, Date.now())}. Press Enter in its terminal to send them.` : `Handed over ${atTime(handedAt, Date.now())}.`}</p>
      )}
      <div className="for-main-ways">
        <button type="button" className="why-link" title="The app shows the words, and you put them there" onKeyDown={noRepeat} onClick={(e) => e.detail <= 1 && getApi().popouts.openPage('why', id)}>
          {handedAt !== undefined ? 'Hand it over again in the app' : 'Hand this to the main session in the app'}
        </button>
      </div>
    </div>
  )
}

/**
 * What the main session could be told to do. Its words are shown before, and he sends them there himself. `led`: the chat's own window has
 * led here for that, so the words stand there at once, and `onOver` hears when he is done with them.
 */
export function ForMain({ ticketId, turn, words, led }: { ticketId: string; turn: SideTurn; words: string; led?: { isDone: boolean; onOver(): void } }): JSX.Element {
  const [isShown, setShown] = useState(led !== undefined && !led.isDone)
  const { hasStood, isMeant } = useMeant(led !== undefined)
  const isEarly = led !== undefined && !hasStood
  const [isGoing, setGoing] = useState(false)
  const problem = useSide((s) => s.handProblems[turn.id])
  const isOut = useUi((s) => s.out.includes(ticketId))
  const first = useRef<HTMLButtonElement>(null)
  const id = useId()
  const { handedAt } = turn
  const isHanded = handedAt !== undefined
  const isWaiting = useUi((s) => isHanded && isInPrompt(s, ticketId, handedAt))
  const toFirst = (): void => first.current?.focus({ preventScroll: true })
  const card = useRef<HTMLDivElement>(null)
  const putThere = useRef<HTMLButtonElement>(null)
  // It opens under the button, which can stand at the lower edge, and so does the reason why the words did not go.
  useLayoutEffect(() => {
    if (isShown && isInSight(first.current)) bringIn(card.current)
  }, [isShown])
  useLayoutEffect(() => {
    if (problem !== undefined && isInSight(putThere.current)) bringIn(card.current)
  }, [problem])

  const put = async (): Promise<void> => {
    if (isGoing) return
    setGoing(true)
    const isDone = await handOver(ticketId, turn.id)
    setGoing(false)
    if (!isDone) return
    setShown(false)
    toFirst()
    led?.onOver()
  }
  return (
    <div className="for-main">
      {isHanded && (
        <p role="status">
          {isWaiting
            ? `The words stand in the main session's prompt since ${clockOrDate(handedAt, Date.now())}. Press Enter ${isOut ? 'in its own window' : 'there'} to send them.`
            : `Handed over ${atTime(handedAt, Date.now())}.`}
        </p>
      )}
      <div className="for-main-ways">
        {isWaiting && (
          <LeavingButton to={toFirst} className="why-link" onKeyDown={noRepeat} onClick={() => openTerminalOf(ticketId)}>
            {isOut ? 'Show its window' : 'Go to the terminal'}
          </LeavingButton>
        )}
        <button ref={first} type="button" className="why-link" aria-expanded={isShown} aria-controls={id} onKeyDown={noRepeat} onClick={() => setShown(!isShown)}>
          {isHanded ? 'Hand it over again' : 'Hand this to the main session'}
        </button>
      </div>
      <div ref={card} id={id} className="for-main-card" hidden={!isShown}>
        <p>These words go into the main session&apos;s prompt. You can change them there, and you send them.</p>
        <blockquote>{words}</blockquote>
        <div className="for-main-ways">
          <button ref={putThere} type="button" className="btn btn-small btn-primary" aria-disabled={isGoing || isEarly} onKeyDown={noRepeat} onClick={(e) => (!led || isMeant(e)) && void put()}>
            Put them there
          </button>
          <button
            type="button"
            className="btn btn-small btn-ghost"
            onClick={() => {
              setShown(false)
              toFirst()
              led?.onOver()
            }}
          >
            Not now
          </button>
        </div>
        {problem !== undefined && (
          <p className="why-error" role="alert">
            {problem}
          </p>
        )}
      </div>
    </div>
  )
}
