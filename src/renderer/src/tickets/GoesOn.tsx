// "Claude has worked in both. Who goes on?": in the dialog "Join with …" and in the question about matches, when two or more of the tickets have a
// session. It says what each has, whose session is paused, and what stays where it is. Only "Join" does any of it (docs/architecture/joined.md).
import { useEffect, useId, useMemo, useRef, useState, type JSX, type MouseEvent } from 'react'
import type { PauseSaid } from '@shared/ipc'
import type { Ticket } from '@shared/ticket'
import { busyWords, covers, markedOf, newerWords, onlyThereWords, pauseWords, whoLeads, workWords, type Busy, type Leads, type Worked } from '@shared/whoLeads'
import { errorMessage, getApi } from '../api'
import { say } from '../notices/noticeStore'
import { selectStatus, useUi } from '../store'
import { onDay } from '../util/time'
import { SourceTile } from './JoinedRows'
import { rowOf } from './TicketRow'

const LIST = new Intl.ListFormat('en-GB')
const LOOKING = 'Looking at what each of them has …'

export interface GoesOn {
  who: ReturnType<typeof whoLeads>
  /** Undefined until it is clear who leads. */
  leads: Leads | undefined
  /** What goes with "Join" when a session is paused by it. */
  said: PauseSaid | undefined
  /** False while a session that would end is at work, and the user has not said that it may. */
  isReady: boolean
  /** After a join that was refused: what stands in its way now is to be seen. */
  lookAgain(): void
  /** Of these the user can keep the sessions instead: each that has one. Fewer than two: there is nothing to keep. */
  worked: readonly Ticket[]
  /** The question, or null when at most one of them has a session. */
  ask: JSX.Element | null
}

/** `tickets`: all that would stand in one row. `counts`: whether a press is meant, in a question that has opened by itself. */
export function useGoesOn(tickets: readonly Ticket[], counts: (click: MouseEvent) => boolean = () => true): GoesOn {
  const running = useUi((s) => s.running)
  const startingSince = useUi((s) => s.startingSince)
  const isRunning = (id: string): boolean => running?.includes(id) === true || id in startingSince
  const open = useMemo(() => whoLeads(tickets, isRunning), [tickets, running, startingSince])
  const choose = 'choose' in open ? open.choose : undefined
  const ids = choose?.map((t) => t.id).join(' ') ?? ''
  const states = useUi((s) => (ids === '' ? '' : ids.split(' ').map((id) => selectStatus(s, id)).join(' ')))
  /** Of which tickets it is, so that what was seen of others is never shown for these. */
  const [seen, setSeen] = useState<{ ids: string; worked?: readonly Worked[]; problem?: string }>()
  /** Whom the first whole look at these has marked. It stays, or "Join" would end another session than the one that the user has read of. */
  const [first, setFirst] = useState<{ ids: string; id: string }>()
  const [picked, setPicked] = useState<string>()
  /** By ticket: what stood in the way when the user said that its session may end. It counts for that alone, and no longer than that stands there. */
  const [ticks, setTicks] = useState<Readonly<Record<string, readonly Busy[]>>>({})
  const [asked, setAsked] = useState<{ words: string; isProblem?: true }>()
  const [looks, setLooks] = useState(0)
  const name = useId()
  /** React tells of a change also when the click was called off. */
  const isMeant = useRef(true)
  const look = (e: MouseEvent): void => {
    isMeant.current = counts(e)
    if (!isMeant.current) e.preventDefault()
  }

  useEffect(() => {
    if (ids === '') return
    let isOver = false
    getApi()
      .joined.look(ids.split(' '))
      .then(
        (worked) => {
          if (isOver) return
          setSeen({ ids, worked })
          const busyOf = (x: string): readonly Busy[] | undefined => worked.find((w) => w.ticketId === x)?.busy
          setTicks((all) => Object.fromEntries(Object.entries(all).filter(([x, tick]) => busyOf(x) !== undefined && covers(tick, busyOf(x)!))))
          const id = ids.split(' ').every((x) => worked.some((w) => w.ticketId === x)) ? markedOf(worked) : undefined
          if (id !== undefined) setFirst((was) => (was?.ids === ids ? was : { ids, id }))
        },
        (err: unknown) => !isOver && setSeen({ ids, problem: errorMessage(err) })
      )
    return () => void (isOver = true)
  }, [ids, states, running, looks])

  const its = seen?.ids === ids ? seen : undefined
  const byId = new Map(its?.worked?.map((w) => [w.ticketId, w]))
  const isPicked = choose?.some((t) => t.id === picked) === true
  const goesOn = isPicked ? picked : first?.ids === ids ? first.id : undefined
  const who = choose && goesOn !== undefined ? whoLeads(tickets, isRunning, goesOn) : open
  const leads = 'lead' in who ? who : undefined
  const lookAgain = (): void => setLooks((n) => n + 1)
  if (!choose) return { who, leads, said: undefined, isReady: true, lookAgain, worked: [], ask: null }

  const keyOf = (id: string): string => choose.find((t) => t.id === id)!.key
  const pauses = leads?.pauses ?? []
  const unread = its?.worked ? choose.filter((t) => !byId.has(t.id)).map((t) => t.key) : []
  const busy = pauses.flatMap((t) => (byId.get(t.id)?.busy ? [{ t, busy: byId.get(t.id)!.busy! }] : []))
  const isReady = its?.worked !== undefined && unread.length === 0 && busy.every((b) => covers(ticks[b.t.id] ?? [], b.busy))
  const said = leads && { pauses: pauses.map((t) => t.id), endsNow: pauses.flatMap((t) => (ticks[t.id] ? [{ id: t.id, busy: ticks[t.id]! }] : [])) }
  const atRest = pauses.filter((t) => isRunning(t.id) && its?.worked && !byId.get(t.id)?.busy)
  const askFirst = async (t: Ticket): Promise<void> => {
    try {
      await getApi().summary.requestRefresh(t.id)
      setAsked({ words: `The request stands in the prompt of ${t.key}, not sent. Send it there, and join them once its page is up to date.` })
      say([`The request stands in the prompt of ${t.key}, not sent`])
    } catch (err) {
      setAsked({ words: errorMessage(err), isProblem: true })
    }
    lookAgain()
  }
  const now = Date.now()
  return {
    who,
    leads,
    said,
    isReady,
    lookAgain,
    worked: choose,
    ask: (
      <fieldset className="goes-on">
        <legend>Claude has worked in {choose.length === 2 ? 'both' : 'each of these'}. Who goes on?</legend>
        {choose.map((t) => {
          const { label, text } = rowOf(t, false)
          const w = byId.get(t.id)
          return (
            <label key={t.id} className="goes-on-row">
              <input
                type="radio"
                name={name}
                checked={goesOn === t.id}
                onClick={look}
                onChange={() => isMeant.current && setPicked(t.id)}
              />
              <SourceTile ticket={t} />
              <span className="move-key">{t.key}</span>
              <span className="match-name" dir="auto">
                {t.source === 'slack' ? `${label}: ${text}` : text}
              </span>
              <span className="goes-on-has">{w ? [workWords(w), ...(w.lastAt === undefined ? [] : [`last used ${onDay(w.lastAt, now)}`])].join(' · ') : its ? 'not known' : '…'}</span>
            </label>
          )
        })}
        <p className="muted small" role="status">
          {its === undefined
            ? LOOKING
            : its.problem !== undefined
              ? `What they have could not be read, so nothing can be joined now: ${its.problem}`
              : unread.length > 0
                ? `What ${LIST.format(unread)} ${unread.length === 1 ? 'has' : 'have'} could not be read, so nothing can be joined now.`
                : leads && [!isPicked && newerWords(its.worked!, leads.lead.id, keyOf), pauseWords(leads, its.worked), onlyThereWords(pauses.flatMap((t) => byId.get(t.id) ?? []), keyOf)].filter(Boolean).join(' ')}
        </p>
        {busy.map(({ t, busy: is }) => (
          <div key={t.id} className="goes-on-busy">
            {is.map((b, i) => (
              <p key={i}>{busyWords(t.key, b)}</p>
            ))}
            {!is.includes('starting') && (
              <label>
                <input
                  type="checkbox"
                  checked={covers(ticks[t.id] ?? [], is)}
                  onClick={look}
                  onChange={(e) => isMeant.current && setTicks((all) => (e.target.checked ? { ...all, [t.id]: is } : Object.fromEntries(Object.entries(all).filter(([id]) => id !== t.id))))}
                />
                End the session of {t.key} now
              </label>
            )}
          </div>
        ))}
        {atRest.map((t) => (
          <button key={t.id} type="button" className="btn btn-small btn-ghost" title={`Types a request into the prompt of ${t.key} to bring its page up to date. You send it.`} onClick={(e) => counts(e) && void askFirst(t)}>
            Ask {pauses.length === 1 ? 'it' : t.key} for a handover first
          </button>
        ))}
        {asked && (
          <p className={asked.isProblem ? 'inline-error' : 'small'} role={asked.isProblem ? 'alert' : 'status'}>
            {asked.words}
          </p>
        )}
      </fieldset>
    )
  }
}
