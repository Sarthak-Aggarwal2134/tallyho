// "Everybody's tasks" on the page of an epic: what stands right under it in Jira, whoever has it. Jira is asked by a press on the one button here and
// never by itself, and the button says what that takes. Every word of a task is other people's: it is shown as text.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { EpicLook } from '@shared/epicTasks'
import { keyOf } from '@shared/folders'
import { ticketOf, type OutsideHit } from '@shared/outsideSearch'
import type { Ticket } from '@shared/ticket'
import { errorMessage, getApi } from '../api'
import { useOpenLink } from '../dashboard/MessageText'
import { TurnClock } from '../dashboard/TurnClock'
import { isSearching, outsideStore } from '../search/outsideStore'
import { useUi } from '../store'
import { atTime } from '../util/time'
import { useNow } from '../watcher/useNow'
import { askForTasks, epicStore, isAnyAsked, lookAtEpic } from './epicStore'
import { openFromPage } from './folderPlace'
import { useOneStop } from './pageStops'

/** A key that is held down presses once: another button can have the place by then. */
const noRepeat = (e: KeyboardEvent): void => {
  if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault()
}

const isDone = (t: OutsideHit): boolean => t.noTicket === 'done'

/** "34 tasks, 12 of them done. Asked at 14:31." */
function askedWords({ tasks, unread, hasMore, cutBy, at }: EpicLook, now: number): string {
  const [n, done] = [tasks.length, tasks.filter(isDone).length]
  const ofThem = done === 0 ? '' : done < n ? `, ${done} of them done` : n === 1 ? ', which is done' : ', all of them done'
  return [
    n === 0 && unread === 0 ? 'Jira has no task right under this epic that you can see.' : `${n} ${n === 1 ? 'task' : 'tasks'}${ofThem}.`,
    `Asked ${atTime(at, now)}.`,
    hasMore && 'These changed last, and Jira can have more: “Open in Jira” shows all.',
    cutBy !== undefined && `More could not be read: ${cutBy}`,
    unread > 0 && `${unread} more could not be read.`
  ]
    .filter(Boolean)
    .join(' ')
}

function TaskRow({ task, ticket, isStop }: { task: OutsideHit; ticket: Ticket | undefined; isStop: boolean }) {
  const { error, setError, open } = useOpenLink()
  const [isBusy, setBusy] = useState(false)
  const main = useRef<HTMLButtonElement>(null)
  const make = useRef<HTMLButtonElement>(null)
  const canMake = !ticket && !isDone(task)
  // Its button goes once the ticket is there. Read while rendering, the last moment before that.
  const hadKeyboard = make.current !== null && document.activeElement === make.current
  useLayoutEffect(() => {
    if (hadKeyboard && !canMake) main.current?.focus()
  })
  async function makeIt(): Promise<void> {
    setBusy(true)
    setError(null)
    const made = await getApi()
      .search.makeTicket(task.id)
      .catch((e: unknown) => ({ ok: false as const, reason: errorMessage(e) }))
    setBusy(false)
    if (!made.ok) setError(made.reason)
  }
  const tabIndex = isStop ? 0 : -1
  return (
    <li className="fpage-row fpage-task" data-page-row={task.id}>
      <button
        ref={main}
        type="button"
        className="fpage-main"
        tabIndex={tabIndex}
        title={ticket ? undefined : 'Open in Jira'}
        onKeyDown={noRepeat}
        onClick={(e) => e.detail <= 1 && (ticket ? openFromPage(ticket.id) : open(task.url))}
      >
        <span className="fpage-text">
          <span className="fpage-title" dir="auto" title={task.text}>
            {task.text}
          </span>{' '}
          <span className="fpage-line">
            <span>{task.status}</span> <span className="fpage-key">{task.where}</span> {task.owner !== undefined && <bdi>{task.owner ?? 'Nobody has it'}</bdi>}
          </span>
        </span>
        {ticket && <span className="fpage-mine">Your ticket</span>}
      </button>
      {canMake && (
        <button ref={make} type="button" className="btn btn-small btn-ghost" tabIndex={tabIndex} aria-disabled={isBusy || undefined} onKeyDown={noRepeat} onClick={() => !isBusy && void makeIt()}>
          {isBusy ? 'Making a ticket…' : 'Make a ticket'}
        </button>
      )}
      {error && (
        <p className="inline-error small" role="alert">
          {error}
        </p>
      )}
    </li>
  )
}

function TaskList({ tasks }: { tasks: readonly OutsideHit[] }) {
  const tickets = useUi((s) => s.tickets)
  const merged = useUi((s) => s.merged)
  const [isDoneOpen, setDoneOpen] = useState(false)
  const mine = useMemo(() => {
    const all = [...Object.values(tickets), ...Object.values(merged)]
    const known = new Set(all.map(keyOf))
    return new Map(tasks.map((t) => [t.id, known.has(t.where) ? ticketOf(t, all) : undefined]))
  }, [tasks, tickets, merged])
  const [open, done] = [tasks.filter((t) => !isDone(t)), tasks.filter(isDone)]
  const { stopId, keys } = useOneStop([...open, ...(isDoneOpen ? done : [])].map((t) => t.id))
  const rows = (list: readonly OutsideHit[]) => (
    <ul className="fpage-rows">
      {list.map((t) => (
        <TaskRow key={t.id} task={t} ticket={mine.get(t.id)} isStop={t.id === stopId} />
      ))}
    </ul>
  )
  return (
    <div {...keys}>
      {open.length > 0 && rows(open)}
      {done.length > 0 && (
        <button type="button" className={`group-toggle fpage-fold${isDoneOpen ? ' is-open' : ''}`} aria-expanded={isDoneOpen} onClick={() => setDoneOpen(!isDoneOpen)}>
          {done.length} done
        </button>
      )}
      {isDoneOpen && rows(done)}
    </div>
  )
}

/** `epic`: its key. */
export function EpicTasks({ epic }: { epic: string }) {
  const { way, look, askedAt, problem } = epicStore((s) => s[epic]) ?? { look: null }
  const isAsking = askedAt !== undefined
  const now = useNow()
  // Main is asked again when something may have changed: a check began, a token or another setting was saved, a question or a search ended.
  const watcher = useUi((s) => s.watcher.state)
  const hasToken = useUi((s) => s.jira.configured)
  const settings = useUi((s) => s.settings)
  const isRunning = outsideStore(isSearching)
  const isAnyEpic = epicStore(isAnyAsked)
  useEffect(() => void lookAtEpic(epic), [epic, watcher, hasToken, settings, isRunning, isAnyEpic])
  // One button has the place of the other, and the keyboard with it.
  const place = useRef<HTMLDivElement>(null)
  const hadKeyboard = place.current?.contains(document.activeElement) === true
  useLayoutEffect(() => {
    if (hadKeyboard && place.current?.contains(document.activeElement) !== true) place.current?.querySelector('button')?.focus()
  })
  // Said to a screen reader, which would not hear of what is new here otherwise. The clock is not in it: it would speak each second.
  const wasAsked = useRef(false)
  wasAsked.current ||= isAsking
  const said = isAsking ? 'Asking Jira' : wasAsked.current && look && problem === undefined ? askedWords(look, now) : ''
  const verb = look ? 'Ask again' : 'Ask Jira'
  const takes = way?.ok && (way.via === 'api' ? 'Takes a second or two, and none of your usage limit.' : 'Claude Code asks once, through your Jira connector. That takes about half a minute.')
  return (
    <section className="fpage-part" aria-label="Everybody's tasks">
      <div className="fpage-part-head">
        <h2>Everybody's tasks</h2>
        <div ref={place} className="fpage-ask">
          {isAsking ? (
            <button key="stop" type="button" className="btn btn-small" onKeyDown={noRepeat} onClick={(e) => e.detail <= 1 && getApi().search.stop()}>
              Stop
            </button>
          ) : way?.ok ? (
            <button key="ask" type="button" className={`btn btn-small${look ? ' btn-ghost' : ''}`} title={takes || undefined} onKeyDown={noRepeat} onClick={() => void askForTasks(epic, way.via)}>
              {way.via === 'api' ? verb : `${verb}, with some of your usage limit`}
            </button>
          ) : (
            way && (
              <button key="look" type="button" className="btn btn-small btn-ghost" onKeyDown={noRepeat} onClick={() => void lookAtEpic(epic, true)}>
                Look again
              </button>
            )
          )}
        </div>
      </div>
      <p className="sr-only" role="status">
        {said}
      </p>
      {isAsking && (
        <p className="fpage-none">
          Asking Jira, <TurnClock since={askedAt} />. You can go on working: what comes stands here.
        </p>
      )}
      {!isAsking && problem !== undefined && (
        <p className="inline-error small" role="alert">
          {problem}
        </p>
      )}
      {!isAsking && way && !way.ok && <p className="fpage-none">{way.reason}</p>}
      {!isAsking && takes && !look && <p className="fpage-none">Tasks right under this epic in Jira, also those that others have, without their subtasks. {takes}</p>}
      {look && (
        <>
          <p className="fpage-asked">{askedWords(look, now)}</p>
          <TaskList tasks={look.tasks} />
        </>
      )}
    </section>
  )
}
