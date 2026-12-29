// The page of a folder, of an epic and of one that the user has made alike: its name, one line of what goes on, and the user's tickets in it, those
// that need them first; for an epic also everybody's tasks (EpicTasks.tsx). It stands where the page of a ticket stands. Nothing on it runs git,
// starts Claude or asks Jira without a press.
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { epicUrl } from '@shared/epicTasks'
import { keyOf } from '@shared/folders'
import { isWaiting } from '@shared/slackThread'
import type { TicketStatus } from '@shared/status'
import type { Ticket } from '@shared/ticket'
import { useOpenLink } from '../dashboard/MessageText'
import { stateWords } from '../dashboard/TicketHeader'
import { useSummary } from '../dashboard/useSummary'
import { EmptyState } from '../onboarding/EmptyState'
import { tourStore } from '../onboarding/useTour'
import { Icon } from '../shell/Icon'
import { isTextEntry } from '../shell/nextNeedsYouKey'
import { usePhone } from '../shell/usePhone'
import { selectFolderPage, selectRowStatus, together, useUi } from '../store'
import { paneAt } from '../terminal/presses'
import { openTogether } from '../terminal/rest'
import { TestNode } from '../testing/TestNode'
import { useTestingAtRest } from '../testing/testingStore'
import { restLine, signOf } from '../testing/testingWords'
import { rowTime, shortAge, sourceTimeLabel } from '../util/time'
import { useNow } from '../watcher/useNow'
import { EpicTasks } from './EpicTasks'
import { besideFromPage, leaveFolderPage, openFromPage } from './folderPlace'
import { useOneStop } from './pageStops'
import { membersOf, pageOf, pageWords, saidLast, type FolderPage as Page } from './pageTickets'
import { groupOf } from './searchTickets'
import { rowOf } from './TicketRow'

const LIST = new Intl.ListFormat('en-GB')

/** The tickets that are marked for "Open beside each other", by id; null while none are to be marked. */
type Marked = ReadonlySet<string> | null

/**
 * Escape takes back the marks, and without any it leads back to the tickets, but where the key is for something else: a terminal, a field, a menu, a dialog, the tour. A sidebar that
 * lies over the page has it before this (shell/Sidebar.tsx).
 */
function useEscape(isMarking: boolean, onUnmark: () => void): void {
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.repeat || paneAt(e.target) !== null) return
      const isOnPage = e.target instanceof Element && e.target.closest('.folder-page') !== null
      if ((isTextEntry(e.target) && !isOnPage) || tourStore.getState().open || document.querySelector('[role="menu"], [aria-modal="true"], [role="dialog"], .ticket-card')) return
      e.preventDefault()
      if (isMarking) onUnmark()
      else leaveFolderPage()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isMarking, onUnmark])
}

/** One sentence of what Claude did last, from what it wrote about the change. How much of it is seen is a question of width. */
function SaidLast({ ticketId }: { ticketId: string }) {
  const { summary } = useSummary(ticketId)
  const text = saidLast(summary?.what.short ?? '')
  if (text === '') return null
  return (
    <span className="fpage-said" dir="auto" title={text}>
      {text}
    </span>
  )
}

/** Its tests as the small ring of the tab Testing; nothing while the app knows of none. */
function Tests({ ticketId }: { ticketId: string }) {
  const testing = useTestingAtRest(ticketId)
  if (testing.steps.length === 0) return null
  const line = restLine(testing)
  return (
    <span className="fpage-tests" role="img" aria-label={line} title={line}>
      <TestNode state={signOf(testing)} isSmall />
    </span>
  )
}

/** What goes on in it, in words. That nothing does is no word: the dot says it, and to a screen reader the words of the dot. */
function goesOn(t: Ticket, status: TicketStatus): { words: string; isAsk: boolean } | null {
  const group = groupOf(t, status)
  if (group === 'needsYou') return { words: stateWords(t, status), isAsk: true }
  const works = group === 'working' || group === 'yourTurn' ? stateWords(t, status) : null
  if (!t.done && isWaiting(t)) return { words: ['Waiting on your reply', works].filter(Boolean).join(', '), isAsk: true }
  return works !== null ? { words: works, isAsk: false } : group === 'todo' ? { words: 'To do', isAsk: false } : null
}

interface RowProps {
  ticket: Ticket
  status: TicketStatus
  now: number
  isStop: boolean
  /** Its key stands on top of the page: it is the issue of the folder. */
  isEpic: boolean
  /** Undefined while nobody marks any. */
  isMarked: boolean | undefined
  onMark(id: string, on: boolean): void
}

/** One ticket in two lines, without a frame. While tickets are marked the whole row is the box to tick. */
const PageRow = memo(function PageRow({ ticket, status, now, isStop, isEpic, isMarked, onMark }: RowProps) {
  const isOut = useUi((s) => s.out.includes(ticket.id))
  const { label, tooltip, text } = rowOf(ticket, false)
  const on = goesOn(ticket, status)
  const isStarted = ticket.sessionId !== undefined
  const tabIndex = isStop ? 0 : -1
  const what = (
    <>
      <span className={`row-dot dot-${ticket.done ? 'ended' : status}`} role="img" aria-label={`Status: ${stateWords(ticket, status)}`} />
      {/* One in which nothing goes on, and of which Claude has said nothing, takes one line. */}
      <span className={`fpage-text${on || isOut || isStarted ? '' : ' is-quiet'}`}>
        <span className="fpage-title" dir="auto" title={text}>
          {text}
        </span>{' '}
        <span className="fpage-line">
          {on && <span className={`fpage-state${on.isAsk ? ' is-ask' : ''}`}>{on.words}</span>}{' '}
          <span className={`fpage-key${ticket.source === 'slack' ? ' is-person' : ''}`} title={isEpic ? undefined : tooltip}>
            {isEpic ? 'the epic itself' : label}
          </span>{' '}
          {isOut && <span className="fpage-out">In its own window</span>} {isStarted && <SaidLast ticketId={ticket.id} />}
        </span>
      </span>{' '}
      {isStarted && <Tests ticketId={ticket.id} />}{' '}
      <span className="fpage-age" title={sourceTimeLabel(ticket, now)}>
        {shortAge(rowTime(ticket).at, now)}
      </span>
    </>
  )
  return (
    <li className="fpage-row" data-page-row={ticket.id}>
      {isMarked === undefined || ticket.done ? (
        <button
          type="button"
          className="fpage-main"
          tabIndex={tabIndex}
          // A key that is held down opens it once, and so does a double click.
          onKeyDown={(e) => e.repeat && (e.key === 'Enter' || e.key === ' ') && e.preventDefault()}
          onClick={(e) => e.detail <= 1 && (e.altKey ? besideFromPage(ticket.id) : openFromPage(ticket.id))}
        >
          {what}
        </button>
      ) : (
        <label className={`fpage-main${isOut ? ' is-off' : ''}`}>
          <input type="checkbox" className="fpage-check" tabIndex={tabIndex} checked={isMarked && !isOut} disabled={isOut} onChange={(e) => onMark(ticket.id, e.target.checked)} />
          {what}
        </label>
      )}
    </li>
  )
})

interface MarksSaid {
  /** How many of the marked ones could stand here, and how many fit. */
  marked: number
  room: number
  /** By key: the marked ones that are in their own window, and those that lose their place. */
  out: readonly string[]
  goes: readonly string[]
  isAtWork: boolean
}
/** What the bar says while tickets are marked: how many fit, which ones cannot be opened here, and which tickets lose their place. */
function marksWords({ marked, room, out, goes, isAtWork }: MarksSaid): string {
  const [isOne, isOneOut] = [goes.length === 1, out.length === 1]
  return [
    marked < 2 && 'Mark two or more.',
    marked > room ? `${room} fit in this window, so the first ${room} of your ${marked} open.` : `${room} fit in this window.`,
    out.length > 0 && `${LIST.format(out)} ${isOneOut ? 'is in its own window' : 'are in their own windows'}.`,
    goes.length > 0 && `${LIST.format(goes)} ${isOne ? 'loses its place' : 'lose their places'} here.`,
    isAtWork && `What runs in ${isOne ? 'it' : 'them'} goes on.`
  ]
    .filter(Boolean)
    .join(' ')
}

/** "Open beside each other": first the tickets are marked, then as many as fit are opened. */
function Marks({ marks, onStart, onCancel }: { marks: readonly string[] | null; onStart(): void; onCancel(): void }) {
  const room = useUi((s) => s.room)
  const all = useUi(useShallow((s) => ({ tickets: s.tickets, merged: s.merged, running: s.running, selectedId: s.selectedId, beside: s.beside, places: s.places, out: s.out })))
  const start = useRef<HTMLButtonElement>(null)
  const wasMarking = useRef(false)
  // The button is another one while tickets are marked: after "Cancel" the keyboard is on the first one again.
  useLayoutEffect(() => {
    if (wasMarking.current && marks === null && document.activeElement === document.body) start.current?.focus()
    wasMarking.current = marks !== null
  }, [marks])
  if (marks === null) {
    return (
      <button ref={start} type="button" className="btn btn-small btn-ghost" disabled={room < 2} title={room < 2 ? 'Needs a wider window' : undefined} onClick={onStart}>
        Open beside each other
      </button>
    )
  }
  const { ids, goes, isAtWork } = together(all, marks, room)
  const keys = (list: readonly string[]): string[] => list.map((id) => all.tickets[id]?.key ?? id)
  const isOut = (id: string): boolean => all.out.includes(id)
  const said = marksWords({ marked: marks.filter((id) => !isOut(id)).length, room, out: keys(marks.filter(isOut)), goes: keys(goes), isAtWork })
  return (
    <div className="fpage-marks">
      <button type="button" className="btn btn-small btn-primary" disabled={ids.length === 0} onClick={() => openTogether(ids)}>
        {ids.length === 0 ? 'Open' : `Open ${ids.length} beside each other`}
      </button>
      <button type="button" className="btn btn-small btn-ghost" onClick={onCancel}>
        Cancel
      </button>
      <p role="status">{said}</p>
    </div>
  )
}

/** The user's tickets in the folder. */
function Tickets({ page, status, marked, setMarked }: { page: Page; status: Record<string, TicketStatus>; marked: Marked; setMarked: Dispatch<SetStateAction<Marked>> }) {
  const { folder, needs, others } = page
  const now = useNow()
  const phone = usePhone()
  const [isDoneOpen, setDoneOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const open = [...needs, ...others]
  const { stopId, keys } = useOneStop([...open, ...(isDoneOpen ? folder.done : [])].map((t) => t.id))
  const isMarking = marked !== null && !phone
  // One that is done by now, or in another folder, is marked no more.
  const marks = isMarking ? open.map((t) => t.id).filter((id) => marked.has(id)) : null
  const onMark = useRef((id: string, on: boolean): void =>
    setMarked((was) => {
      const next = new Set(was)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  ).current
  useLayoutEffect(() => {
    if (isMarking) ref.current?.querySelector<HTMLElement>('.fpage-check:not(:disabled)')?.focus()
  }, [isMarking])
  const rows = (list: readonly Ticket[]): ReactNode =>
    list.map((t) => (
      <PageRow key={t.id} ticket={t} status={status[t.id] ?? 'not-started'} now={now} isStop={t.id === stopId} isEpic={!folder.isOwn && t.source !== 'slack' && keyOf(t) === folder.key} isMarked={isMarking ? marked.has(t.id) : undefined} onMark={onMark} />
    ))
  return (
    <section className="fpage-part" aria-label="Your tickets">
      <div className="fpage-part-head">
        <h2>Your tickets</h2>
        {!phone && open.length > 1 && <Marks marks={marks} onStart={() => setMarked(new Set())} onCancel={() => setMarked(null)} />}
      </div>
      <div ref={ref} {...keys}>
        {needs.length > 0 && <ul className="fpage-rows is-needs">{rows(needs)}</ul>}
        {others.length > 0 && <ul className="fpage-rows">{rows(others)}</ul>}
        {folder.done.length > 0 && (
          <>
            <button type="button" className={`group-toggle fpage-fold${isDoneOpen ? ' is-open' : ''}`} aria-expanded={isDoneOpen} onClick={() => setDoneOpen(!isDoneOpen)}>
              {folder.done.length} done
            </button>
            {isDoneOpen && <ul className="fpage-rows">{rows(folder.done)}</ul>}
          </>
        )}
      </div>
      {open.length === 0 && folder.done.length === 0 && <p className="fpage-none">Nothing is in it yet. Right click a ticket in the list and choose “Move to folder”, drag one onto the folder, or make a new one here.</p>}
    </section>
  )
}

function Head({ page, status, onNew }: { page: Page; status: Record<string, TicketStatus>; onNew(folder: { id: string; name: string }): void }) {
  const { folder } = page
  const tickets = useUi((s) => s.tickets)
  const url = useMemo(() => (folder.isOwn ? undefined : epicUrl(folder.key, Object.values(tickets))), [folder.isOwn, folder.key, tickets])
  const { error, open } = useOpenLink()
  return (
    <header className="fpage-head">
      <div className="fpage-head-row">
        <h1 className="fpage-name" dir="auto" title={folder.title}>
          {folder.title}
        </h1>
        <button type="button" className="btn btn-small" onClick={() => onNew({ id: folder.key, name: folder.title })}>
          New ticket
        </button>
        <button type="button" className="fpage-back" aria-label="Back to the tickets" title="Back to the tickets (Esc)" onClick={leaveFolderPage}>
          <Icon name="x" size={15} />
        </button>
      </div>
      <p className="fpage-now-line">
        <span className="fpage-now">{pageWords(page, status)}</span>
        {!folder.isOwn && folder.title !== folder.key && <span className="fpage-key">{folder.key}</span>}
        {url !== undefined && (
          <button type="button" className="fpage-link" title={url} onClick={() => open(url)}>
            Open in Jira
          </button>
        )}
      </p>
      {error && (
        <p className="inline-error small" role="alert">
          {error}
        </p>
      )}
    </header>
  )
}

function OpenPage({ folder: key, onNew }: { folder: string; onNew(folder: { id: string; name: string }): void }) {
  const tickets = useUi((s) => s.tickets)
  const own = useUi((s) => s.ownFolders)
  const members = useMemo(() => membersOf(tickets, own, key), [tickets, own, key])
  // As the list asks it: a started ticket whose process is gone has ended, whatever its last event says.
  const states = useUi(useShallow((s) => members.map((t) => selectRowStatus(s, t.id))))
  const { page, status } = useMemo(() => {
    const status = Object.fromEntries(members.map((t, i) => [t.id, states[i]!]))
    return { status, page: pageOf(members, tickets, status, own, key) }
  }, [members, states, tickets, own, key])
  const ref = useRef<HTMLElement>(null)
  const nameId = useId()
  const phone = usePhone()
  const [marked, setMarked] = useState<Marked>(null)
  useEscape(marked !== null && !phone, useCallback(() => setMarked(null), []))
  // What had the keyboard can go, such as a row that is in another folder now. Read while rendering, the last moment before the page changes.
  const hadKeyboard = ref.current?.contains(document.activeElement) === true
  useLayoutEffect(() => {
    if (hadKeyboard && (!document.activeElement || document.activeElement === document.body)) ref.current?.focus({ preventScroll: true })
  })
  return (
    // No session that comes up below the page takes the keyboard from it.
    <section ref={ref} className="folder-page" aria-label={page ? `Folder ${page.folder.title}` : undefined} aria-labelledby={page ? undefined : nameId} tabIndex={-1} data-keeps-focus>
      {page ? (
        <div className="fpage-column">
          <Head page={page} status={status} onNew={onNew} />
          <Tickets page={page} status={status} marked={marked} setMarked={setMarked} />
          {!page.folder.isOwn && <EpicTasks epic={page.folder.key} />}
        </div>
      ) : (
        <div id={nameId}>
          <EmptyState title="This folder is not there any more" body="Its tickets are: each one stands where it belongs by itself." action={{ label: 'Back to the tickets', onClick: leaveFolderPage }} />
        </div>
      )}
    </section>
  )
}

/** `onNew`: "New ticket", which begins in this folder. */
export function FolderPage({ onNew }: { onNew(folder: { id: string; name: string }): void }) {
  const folder = useUi(selectFolderPage)
  return folder === null ? null : <OpenPage key={folder} folder={folder} onNew={onNew} />
}
