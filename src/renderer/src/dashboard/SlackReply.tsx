// The field under a Slack conversation: an answer that goes to Slack on this click, or ⌘Enter in it, and never otherwise. The line
// above says where it goes, and the button what will happen: it is sent, or put into Slack as a draft.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, type FocusEvent, type KeyboardEvent, type MouseEvent } from 'react'
import { partsOf } from '@shared/joined'
import { slackRefs } from '@shared/sameWork'
import type { ShownThread } from '@shared/slackConversation'
import { askedElsewhere, callsOut, evenText, isMarkOf, isPlaceIn, isSamePlace, isSeen, latestIn, markAt, MAX_REPLY_CHARS, newSince, placeNames, placesIn, textKey, textProblem, whereWords, type ReplyHow, type ReplyMark, type ReplyPlace } from '@shared/slackReply'
import { isDirectMessage } from '@shared/slackLink'
import { slackAbout } from '@shared/slackThread'
import { cameByItself, hasJustCome } from '../popout/front'
import { isSendKey, SEND_ARIA, SEND_KEYS } from '../shell/shortcuts'
import { useUi } from '../store'
import { useAllTickets } from './allTickets'
import { useOpenLink } from './MessageText'
import { askWay, forget, holdPlace, keepReply, onWayAt, send, setLooked, useReplies, type ReplyAt } from './replyStore'

const LABEL: Record<ReplyHow, string> = { send: 'Send', draft: 'Put it into Slack as a draft' }
const GOING: Record<ReplyHow, string> = { send: 'Sending…', draft: 'Putting it into Slack…' }

/** A press this soon after the button, the place or a warning changed was meant for what was there before. */
export const SETTLES_MS = 500

/** Whether something that he wrote there has not gone yet. */
export function useHasReply(at: ReplyAt | undefined): boolean {
  const places = useMemo(() => (at ? placesIn(at.ref, at.ownThread) : []), [at])
  return useReplies((s) => places.some((p) => s.kept[textKey(p)] !== undefined))
}

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`

/** `isOpened`: the user has just asked for it, so the keyboard goes there. `isApart`: it stands below several threads, not under its own. */
export function SlackReply({ thread, at: { ref, ownThread, place: here }, isOpened = false, isApart = false }: { thread: ShownThread; at: ReplyAt; isOpened?: boolean; isApart?: boolean }) {
  const { ticket } = thread
  const { channelId } = here
  const isDirect = isDirectMessage(channelId)
  const allKept = useReplies((s) => s.kept)
  const held = useReplies((s) => s.held[channelId])
  const way = useReplies((s) => s.way)
  const going = useReplies((s) => onWayAt(s, here))
  const tickets = useUi((s) => s.tickets)
  // A check may have found the connector, or that it is signed out.
  const lastCheck = useUi((s) => s.watcherRuns[0]?.id)
  const { error, open } = useOpenLink()
  const field = useRef<HTMLTextAreaElement>(null)
  const settledAt = useRef(0)
  const [whereId, notesId] = [useId(), useId()]

  const all = useAllTickets()
  const places = useMemo(() => placesIn(ref, ownThread), [ref, ownThread])
  const names = useMemo(() => placeNames(ref, places, isApart), [ref, places, isApart])
  const nameOf = (p: ReplyPlace): string => names[places.findIndex((x) => isSamePlace(x, p))] ?? 'the thread'
  // He goes on where he is or was writing, though the latest ask is elsewhere by now. Each place has a text of its own.
  const place = places.find((p) => held && isSamePlace(p, held.place)) ?? places.findLast((p) => allKept[textKey(p)] !== undefined) ?? here
  const key = textKey(place)
  const isHeld = held !== undefined && isSamePlace(held.place, place)
  const said = useReplies((s) => s.said[key])
  /** What he wrote for a thread that no ticket has any more. */
  const lost = useMemo(() => {
    if (!isDirect || ownThread !== undefined) return undefined
    const isSomewhere = (p: ReplyPlace): boolean => Object.values(tickets).flatMap(partsOf).some((t) => slackRefs(t).some((r) => isPlaceIn(r, p, r === t.slack ? t.ownThread : undefined)))
    return Object.values(allKept).find((k) => k.place.channelId === channelId && !isSomewhere(k.place))
  }, [allKept, channelId, isDirect, ownThread, tickets])
  const kept = allKept[key] ?? lost
  const isStill = kept === undefined || isSamePlace(kept.place, place)
  const text = kept?.text ?? ''
  /** What would go out, and what a mark has of it. */
  const evened = evenText(text)
  const where = useMemo(() => slackAbout(ticket)?.where ?? 'Slack', [ticket])
  const mark = useMemo(() => markAt(all, place), [all, place])
  const isUnsure = mark?.isOpen === true && going === undefined
  const hasLooked = useReplies((s) => mark !== undefined && s.looked[textKey(mark)] === true)
  const since = kept?.since ?? held?.since
  const asked = since === undefined ? undefined : askedElsewhere(ref, place, since, ownThread)
  const news = kept ? newSince(ref, kept.since) : 0
  const calls = callsOut(text)
  const problem = textProblem(evened)
  const how = way?.ok ? way.how : 'draft'
  const canSend = way?.ok === true && going === undefined && !isUnsure && problem === undefined

  useEffect(() => void askWay(), [lastCheck])
  useEffect(() => {
    const again = (): void => void askWay()
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [])
  useEffect(() => {
    if (isOpened) field.current?.focus()
  }, [isOpened])
  // What the press would do, or what he should read before it.
  const [before, name, after] = whereWords(place, where, nameOf(place))
  const line = `${before}${name}${after}`
  const shown = [how, line, key, asked && textKey(asked), news, calls.join(), isUnsure].join('|')
  useLayoutEffect(() => {
    settledAt.current = Date.now()
  }, [shown])

  // A check has seen in the thread what nobody saw the end of: it is there, and so its text is done with.
  const seen = useMemo(() => {
    const marks = all.flatMap((t) => t.replies ?? []).filter((m) => isMarkOf(m, place))
    return marks.find((m) => all.some((t) => slackRefs(t).some((r) => isSeen(m, r))))
  }, [all, place])
  /** Whether what stands in the field of that place is what the mark is of. */
  const isTextOf = (m: ReplyMark): boolean => m.text === evenText(allKept[textKey(m)]?.text ?? '')
  /** By a press: he has looked in Slack. Nothing brings the doubt back. */
  const settle = (m: ReplyMark, isThere: boolean): void => void (cameByItself() || forget(m, isThere))
  const isSeenAlone = seen !== undefined && mark === undefined && going === undefined
  useEffect(() => {
    if (isSeenAlone) void forget(seen, seen.isOpen === true && isTextOf(seen))
    // Once for each: one that cannot be written now goes the next time.
  }, [isSeenAlone, seen?.at])

  const holdHere = (isChosen = false): void => holdPlace(channelId, { place, since: latestIn(ref), isChosen })
  // As long as he has the keyboard in it, the field stays where it is: also when it is empty, and after the last one has gone.
  useEffect(() => {
    if (!isHeld && document.activeElement === field.current) holdHere()
  }, [isHeld])
  const letGo = useRef<() => void>(() => undefined)
  useEffect(() => {
    letGo.current = () => {
      const { held: its, kept: texts } = useReplies.getState()
      if (its[channelId] && !its[channelId].isChosen && texts[textKey(its[channelId].place)] === undefined) holdPlace(channelId, undefined)
    }
  })
  useEffect(() => () => letGo.current(), [])
  function onBlur(e: FocusEvent): void {
    // Not when he goes to another app, or to the choice beside it.
    if (document.activeElement !== field.current && !e.currentTarget.contains(e.relatedTarget)) letGo.current()
  }

  function write(next: string): void {
    keepReply(key, { text: next, place, since: kept?.since ?? latestIn(ref) }, kept && textKey(kept.place))
    if (!isHeld) holdHere()
  }

  function press(e: KeyboardEvent | MouseEvent): void {
    if (!canSend || !kept || hasJustCome() || Date.now() - settledAt.current < SETTLES_MS) return
    e.preventDefault()
    if (!isStill) write(text)
    void send(ticket.id, key, { ...kept, place }, how)
  }
  function onKey(e: KeyboardEvent): void {
    if (!isSendKey(e)) return
    e.preventDefault()
    // One that is held down was pressed for something else, or for the last one.
    if (!e.repeat) press(e)
  }
  const openSlack = (): void => {
    if (mark && isUnsure) setLooked(textKey(mark))
    open(ref.permalink)
  }

  const isDraftOpen = mark?.how === 'draft'
  return (
    <div className="slack-reply" data-tour="slack-reply" onBlur={onBlur}>
      {mark && going === undefined && (
        <div className={`reply-mark${isUnsure ? ' is-unsure' : ''}`} role="status">
          <span>
            {!isUnsure
              ? 'The draft waits in Slack. Press Enter there to send it.'
              : hasLooked
                ? `Is your ${isDraftOpen ? 'draft' : 'answer'} there?`
                : `${isDraftOpen ? 'Your draft may be in Slack already.' : 'Your answer may have gone through.'} Look in Slack before you send it again.`}
          </span>
          <span className="reply-choices">
            {(!isUnsure || !hasLooked) && (
              <button type="button" className="btn btn-small" onClick={openSlack}>
                Open in Slack
              </button>
            )}
            {isUnsure && hasLooked && (
              <>
                <button type="button" className="btn btn-small" onClick={() => settle(mark, isTextOf(mark))}>
                  It is there
                </button>
                <button type="button" className="btn btn-small" onClick={() => settle(mark, false)}>
                  It is not there
                </button>
              </>
            )}
            {!isUnsure && (
              <button type="button" className="btn btn-small btn-ghost" onClick={() => settle(mark, false)}>
                Dismiss
              </button>
            )}
          </span>
        </div>
      )}
      {places.length > 1 ? (
        <div className="reply-where">
          {before}
          <select
            aria-label="Where your answer goes"
            value={key}
            disabled={going !== undefined}
            onChange={(e) => {
              const chosen = places.find((p) => textKey(p) === e.target.value)
              if (chosen) holdPlace(channelId, { place: chosen, since: latestIn(ref), isChosen: true })
            }}
          >
            {places.map((p, i) => (
              <option key={textKey(p)} value={textKey(p)}>
                {names[i]}
                {p !== place && allKept[textKey(p)] !== undefined ? ' (not sent yet)' : ''}
              </option>
            ))}
          </select>
          {after}
        </div>
      ) : (
        <label className="reply-where" htmlFor={`${whereId}-field`} dir="auto">
          {line}
        </label>
      )}
      <textarea
        ref={field}
        id={`${whereId}-field`}
        rows={2}
        dir="auto"
        {...(places.length > 1 && { 'aria-label': line })}
        value={text}
        readOnly={going !== undefined}
        aria-describedby={notesId}
        aria-keyshortcuts={SEND_ARIA}
        onChange={(e) => write(e.target.value)}
        onFocus={() => !isHeld && holdHere()}
        onKeyDown={onKey}
      />
      <div className="reply-foot">
        <div className="reply-notes" id={notesId} role="status">
          {!isStill && <p className="is-warning">What you wrote was for a thread that is not here any more. Look where it goes now.</p>}
          {news > 0 && <p className="is-warning">{plural(news, 'new message')} since you began to write.</p>}
          {asked && <p className="is-warning">{`New in ${nameOf(asked)}: this answer does not go there.`}</p>}
          {calls.length > 0 && <p className="is-warning">{`${calls.join(' and ')} calls everybody in ${where}.`}</p>}
          {evened.length > MAX_REPLY_CHARS && <p className="is-warning">{problem}</p>}
          {way?.ok === false && <p>{way.reason}</p>}
          {going === 'draft' && <p>Through your Claude Code. This takes a moment.</p>}
        </div>
        <button
          type="button"
          className={`btn btn-small${how === 'send' ? ' btn-primary' : ''}`}
          aria-disabled={!canSend || undefined}
          aria-busy={going !== undefined || undefined}
          title={way?.ok === false ? way.reason : `${LABEL[how]} (${SEND_KEYS})`}
          // A key that is held down presses a button again and again.
          onKeyDown={(e) => e.repeat && (e.key === 'Enter' || e.key === ' ') && e.preventDefault()}
          onClick={press}
        >
          {going ? GOING[going] : LABEL[how]} {!going && <kbd aria-hidden="true">{SEND_KEYS}</kbd>}
        </button>
      </div>
      {(said ?? error) && (
        <p className="inline-error small" role="alert">
          {said ?? error}
        </p>
      )}
    </div>
  )
}
