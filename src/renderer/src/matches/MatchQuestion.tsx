// "These look like the same work": over the window when the app has found tickets that belong together, or by a press on the line of one. It says who
// would lead before "Join" is pressed, and only that press joins (docs/architecture/matches.md).
import { useEffect, useMemo, useRef, useState, type JSX, type MouseEvent } from 'react'
import { othersIn, partsOf } from '@shared/joined'
import { MAX_ASKED, type AskedGroup } from '@shared/matches'
import { hiddenWords, leadWords } from '@shared/whoLeads'
import { errorMessage, getApi } from '../api'
import { say } from '../notices/noticeStore'
import { useUi } from '../store'
import { Dialog } from '../tickets/Dialog'
import { useGoesOn } from '../tickets/GoesOn'
import { SourceTile } from '../tickets/JoinedRows'
import { folderWords } from '../tickets/JoinWith'
import { joinTickets, keepBoth, keptWords, keysOf } from '../tickets/joinTickets'
import { rowOf } from '../tickets/TicketRow'
import { useMeantPress } from '../watcher/useMeantPress'
import { closeMatches, useMatches } from './matchStore'

export const KEPT_APART = 'Kept apart. “Join with …” still joins them.'
export const whyWords = ({ why, by }: Pick<AskedGroup, 'why' | 'by'>): string => `${by === 'claude' ? 'Claude' : 'Why'}: ${why}`
/** Gives why it was not kept, or undefined. */
export async function keepApart(pairs: Array<[string, string]>): Promise<string | undefined> {
  try {
    await getApi().matches.keepApart(pairs)
    return undefined
  } catch (err) {
    return `That could not be saved: ${errorMessage(err)}`
  }
}

/** App renders it once. */
export function MatchQuestion(): JSX.Element | null {
  const open = useMatches((s) => s.open)
  return open && <Question key={open.groups.map((g) => g.ids.join()).join()} groups={open.groups} byItself={open.byItself} />
}

/** `problem`: of an answer that did not go through whole. The question stays open for it. */
interface Said {
  words: string
  problem?: string
}

function Question({ groups, byItself }: { groups: AskedGroup[]; byItself: boolean }): JSX.Element {
  const content = useRef<HTMLDivElement>(null)
  const { isLocked, isLockedNow, isMeant } = useMeantPress(byItself, content)
  const [isTooSoon, setTooSoon] = useState(false)
  /** By its place: what became of a group. */
  const [said, setSaid] = useState<Record<number, Said>>({})
  const shown = groups.slice(0, MAX_ASKED)
  const more = groups.length - shown.length
  const close = (): void => {
    if (!isLockedNow()) closeMatches()
  }
  const counts = (click: MouseEvent): boolean => {
    const ok = isMeant(click)
    setTooSoon(!ok)
    return ok
  }
  // Two answers can be on their way at once, and the later one be there first.
  const onDone = (i: number, what: Said): void => setSaid((all) => ({ ...all, [i]: what }))
  const isOver = shown.every((_, at) => said[at] !== undefined && said[at].problem === undefined)
  useEffect(() => {
    if (isOver) closeMatches()
  }, [isOver])
  const isAny = Object.keys(said).length > 0
  return (
    <Dialog title="These look like the same work" onClose={close} describedBy="match-text" focusOn={byItself ? 'text' : 'first'}>
      <div ref={content} className="match">
        <p id="match-text" className="muted small">
          Joined, they are one row and one page, and Claude gets the texts of all. Each keeps its file, its status in Jira and its threads.
        </p>
        {shown.map((group, i) => (
          <Group key={group.ids.join()} group={group} said={said[i]} isLocked={isLocked} isFirst={!byItself && i === 0} counts={counts} onDone={(what) => onDone(i, what)} />
        ))}
        {more > 0 && <p className="muted small">{more === 1 ? 'One more looks like that: its page says so.' : `${more} more look like that: their pages say so.`}</p>}
        <div className="match-end">
          {/* One in the place of the other, so that nothing moves under the hand. */}
          <p className={isTooSoon ? 'small' : 'muted small'} role="status">
            {isTooSoon ? 'That came too soon, so it does not count. Wait a second and try again.' : 'After “Later” a line on the page of each ticket still says it.'}
          </p>
          <button type="button" className="btn btn-ghost" aria-disabled={isLocked} onClick={close}>
            {isAny ? 'Close' : 'Later'}
          </button>
        </div>
      </div>
    </Dialog>
  )
}

interface GroupProps {
  group: AskedGroup
  /** What became of it: then nothing can be pressed any more. */
  said: Said | undefined
  isLocked: boolean
  /** The user has asked for it: the keyboard is on its "Join". */
  isFirst: boolean
  counts(click: MouseEvent): boolean
  onDone(what: Said): void
}

/** In the place of a group that was answered or has gone. The keyboard, which was on one of its buttons, goes to these words. */
function Outcome({ words, problem }: { words: string; problem: string | null | undefined }): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!document.activeElement || document.activeElement === document.body) ref.current?.focus()
  }, [])
  return (
    <div ref={ref} tabIndex={-1}>
      <p className="match-said" role="status" dir="auto">
        {words}
      </p>
      {problem && (
        <p className="inline-error" role="alert">
          {problem}
        </p>
      )}
    </div>
  )
}

function Group({ group, said, isLocked, isFirst, counts, onDone }: GroupProps): JSX.Element {
  const tickets = useUi((s) => s.tickets)
  const ownFolders = useUi((s) => s.ownFolders)
  const [left, setLeft] = useState<readonly string[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  const isGoing = useRef(false)
  // One that was joined or finished meanwhile has no row, or is not open.
  const rows = group.ids.flatMap((id) => (tickets[id] && !tickets[id].done ? [tickets[id]] : []))
  const chosen = rows.filter((t) => !left.includes(t.id))
  const { who, leads, said: pauses, isReady, lookAgain, worked, ask } = useGoesOn(useMemo(() => chosen.flatMap(partsOf), [tickets, left]), counts)
  const lead = leads?.lead
  const notes = leads && chosen.length > 1 ? [leadWords(leads), hiddenWords(leads), folderWords(tickets, ownFolders, chosen, leads.lead)] : []

  if (said !== undefined || rows.length < 2)
    // The problem of a join that failed half way too: what it left joined has no row of its own.
    return <Outcome words={said?.words ?? 'These are not open side by side any more.'} problem={said?.problem ?? problem} />

  async function answer(click: MouseEvent, work: () => Promise<Said | { reason: string }>): Promise<void> {
    if (isGoing.current || !counts(click)) return
    isGoing.current = true
    setProblem(null)
    const r = await work()
    isGoing.current = false
    if ('reason' in r) setProblem(r.reason)
    else onDone(r)
  }
  const join = async (): Promise<Said | { reason: string }> => {
    const [first, second, ...also] = chosen
    if (first && second && ask !== null && (!lead || !isReady)) return { reason: 'Answer first who goes on, and what becomes of a session that is at work.' }
    if (!first || !second || !lead) return { reason: 'Leave two of them in, or press “Keep apart”.' }
    const goes = chosen.flatMap(partsOf).filter((t) => t.id !== lead.id && !othersIn(tickets[lead.id] ?? lead).includes(t))
    const out = rows.filter((t) => left.includes(t.id))
    const reason = await joinTickets(first.id, second.id, lead, goes, also.map((t) => t.id), pauses)
    if (reason !== undefined) {
      lookAgain()
      return { reason }
    }
    // The user has looked at them and left them out.
    const unsaved = out.length > 0 ? await keepApart(out.map((t) => [t.id, lead.id])) : undefined
    return {
      words: `${keysOf(goes)} ${goes.length === 1 ? 'is' : 'are'} joined to ${lead.key}.`,
      ...(unsaved !== undefined && { problem: `${keysOf(out)} ${out.length === 1 ? 'is' : 'are'} not kept apart for good. ${unsaved}` })
    }
  }
  const apart = async (): Promise<Said | { reason: string }> => {
    const reason = await keepApart(rows.flatMap((a, i) => rows.slice(i + 1).map((b): [string, string] => [a.id, b.id])))
    if (reason !== undefined) return { reason }
    say([KEPT_APART])
    return { words: KEPT_APART }
  }

  /** Those of the rows that have a session: the others have nothing that could go on. */
  const both = worked.length > 1 ? chosen.filter((row) => partsOf(row).some((t) => worked.includes(t))) : []
  const keep = async (): Promise<Said | { reason: string }> => {
    const reason = await keepBoth(both)
    return reason === undefined ? { words: keptWords(both) } : { reason }
  }

  return (
    <fieldset className="match-group">
      <legend className="sr-only">{keysOf(rows)}</legend>
      <ul className="match-list">
        {rows.map((t) => {
          const { label, text } = rowOf(t, false)
          const words = (
            <>
              <SourceTile ticket={t} />
              <span className="move-key">{t.key}</span>
              <span className="match-name" dir="auto">
                {t.source === 'slack' ? `${label}: ${text}` : text}
              </span>
              {lead?.id === t.id && chosen.length > 1 && <span className="match-leads">leads</span>}
            </>
          )
          return (
            <li key={t.id}>
              {/* Of two, leaving one out is to keep them apart. A group that was larger keeps its boxes, or what was left out could not come back. */}
              {group.ids.length === 2 ? (
                <span className="match-row">{words}</span>
              ) : (
                <label className="match-row">
                  <input
                    type="checkbox"
                    checked={!left.includes(t.id)}
                    aria-disabled={isLocked}
                    onClick={(e) => {
                      if (!counts(e)) e.preventDefault()
                    }}
                    onChange={(e) => setLeft((ids) => (e.target.checked ? ids.filter((id) => id !== t.id) : [...ids, t.id]))}
                  />
                  {words}
                </label>
              )}
            </li>
          )
        })}
      </ul>
      <p className="match-why" dir="auto">
        {whyWords(group)}
      </p>
      {chosen.length > 1 && ask}
      <p className="muted small" role="status">
        {'refused' in who ? who.refused : [...notes, left.length > 0 && 'What you leave out is kept apart.'].filter(Boolean).join(' ')}
      </p>
      {problem !== null && (
        <p className="inline-error" role="alert">
          {problem}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="btn" aria-label={`Keep apart: ${keysOf(rows)}`} aria-disabled={isLocked} onClick={(e) => void answer(e, apart)}>
          Keep apart
        </button>
        {both.length > 1 && (
          <button type="button" className="btn" aria-label={`Keep both: ${keysOf(both)}`} title="Nothing is joined and no session is paused. The page of each says what is new in the other." aria-disabled={isLocked} onClick={(e) => void answer(e, keep)}>
            Keep both
          </button>
        )}
        <button type="button" className="btn btn-primary" {...(isFirst && { 'data-first': true })} aria-label={`Join: ${keysOf(chosen)}`} aria-disabled={isLocked || !lead || !isReady || chosen.length < 2} onClick={(e) => void answer(e, join)}>
          Join
        </button>
      </div>
    </fieldset>
  )
}
