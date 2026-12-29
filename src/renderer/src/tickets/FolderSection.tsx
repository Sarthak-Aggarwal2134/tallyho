// What the list "In folders" draws beside the rows: a folder with its heading, and the line that says how many need the user.
import { useLayoutEffect, useRef, type DragEvent, type KeyboardEvent } from 'react'
import { chatWords, type OwnFolder } from '@shared/folders'
import type { TicketStatus } from '@shared/status'
import type { Ticket } from '@shared/ticket'
import { UnreadDot } from '../notices/UnreadDot'
import { useHeadingGlow, type HeadingNews } from '../notices/useGlow'
import { Icon } from '../shell/Icon'
import { isPageKey, PAGE_KEYS, PAGE_SHORTCUT } from '../shell/shortcuts'
import { selectFolderPage, useUi } from '../store'
import { carriedTicket, droppedTicket, light, putOut, useIsLit } from './dragRow'
import { openFolderPage } from './folderPlace'
import { countWords, folderDoneId, folderId, standingOf, type Folder, type FolderRow, type HeadingId } from './folders'
import { dropTicket } from './moveTicket'
import { TicketRow } from './TicketRow'
import { headingStop } from './useRowStop'

interface HeadingProps {
  id: HeadingId
  news?: { needsYou: boolean }
  open: boolean
  stopId: string | undefined
  onFold(open: boolean): void
}

/** A key that is held down folds once, as it opens a row once. */
const noRepeat = (e: KeyboardEvent): void => {
  if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault()
}

/** What a folder of the user's own says when the pointer rests on it: which conversations come into it by themselves. */
function ownTooltip(folder: Folder, own: readonly OwnFolder[]): string {
  const chats = own.find((f) => f.id === folder.key)?.conversations ?? []
  return [folder.title, ...chats.map((c) => `${chatWords(c)} comes here by itself.`)].join('\n')
}

/**
 * The name of a folder on one line, and below it what it counts and its key, which a narrow list cuts off first. One of the user's own
 * looks the same and has no key. A row that is dropped on it goes into the folder. Beside it is the way to the folder's page, as a small
 * button and as ⌘Enter on the heading: neither folds anything.
 */
function FolderHeading({ id, folder, words, news, open, stopId, onFold, onMenu }: HeadingProps & { folder: Folder; words: string; onMenu(): void }) {
  const glow = useHeadingGlow(id)
  const isOver = useIsLit(folder.key)
  /** The row that is dragged over it, when it would go anywhere. */
  const isWanted = (e: DragEvent): boolean => {
    const ticketId = carriedTicket(e)
    const { tickets, ownFolders } = useUi.getState()
    return ticketId !== null && ticketId in tickets && standingOf(tickets, ownFolders).places.get(ticketId)?.folder !== folder.key
  }
  const own = useUi((s) => s.ownFolders)
  const isPageOpen = useUi((s) => selectFolderPage(s) === folder.key)
  const hasTitle = !folder.isOwn && folder.title !== folder.key
  return (
    <h3
      className={`group-label folder-label${isOver ? ' is-drop' : ''}${isPageOpen ? ' is-open-page' : ''} ${glow.className}`}
      style={glow.style}
      data-group-id={id}
      onContextMenu={(e) => {
        e.preventDefault()
        onMenu()
      }}
      onDragOver={(e) => {
        if (!isWanted(e)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        light(folder.key)
      }}
      // From one part of the heading to another it is still over it.
      onDragLeave={(e) => !(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) && putOut()}
      onDrop={(e) => {
        const ticketId = isWanted(e) ? droppedTicket(e) : null
        if (ticketId === null) return
        e.preventDefault()
        void dropTicket(ticketId, folder.key)
      }}
    >
      <button
        type="button"
        className={`group-toggle${open ? ' is-open' : ''}`}
        aria-expanded={open}
        title={folder.isOwn ? ownTooltip(folder, own) : `${folder.title}\n${hasTitle ? `${folder.key}. ` : ''}The numbers count your own tickets.`}
        aria-keyshortcuts={PAGE_KEYS}
        onKeyDown={(e) => {
          if (!isPageKey(e)) return noRepeat(e)
          e.preventDefault()
          if (!e.repeat) openFolderPage(folder.key)
        }}
        onClick={() => onFold(!open)}
        {...headingStop(id, stopId)}
      >
        <span className="folder-text">
          <span className="folder-line">
            <span className="folder-title" dir="auto">
              {folder.title}
            </span>
            {news && <UnreadDot needsYou={news.needsYou} />}
          </span>
          <span className="sr-only">, </span>
          <span className="folder-counts">
            {words}
            {hasTitle && (
              <>
                <span className="sr-only">, </span>
                <span className="folder-key">{folder.key}</span>
              </>
            )}
          </span>
        </span>
      </button>
      <button
        type="button"
        className="folder-to-page"
        // Tab goes on to it from the heading, as it does to the buttons of a row.
        tabIndex={headingStop(id, stopId).tabIndex}
        aria-label={`Open the page of ${folder.title}`}
        aria-current={isPageOpen ? 'page' : undefined}
        title={`Open its page (${PAGE_SHORTCUT})`}
        onKeyDown={noRepeat}
        onClick={() => openFolderPage(folder.key)}
      >
        <Icon name="file" size={12} />
      </button>
    </h3>
  )
}

function DoneHeading({ id, count, news, open, stopId, onFold }: HeadingProps & { count: number }) {
  const glow = useHeadingGlow(id)
  return (
    <h4 className={`group-label ${glow.className}`} style={glow.style} data-group-id={id}>
      <button type="button" className={`group-toggle${open ? ' is-open' : ''}`} aria-expanded={open} onKeyDown={noRepeat} onClick={() => onFold(!open)} {...headingStop(id, stopId)}>
        Done <span className="group-count">{count}</span>
        {news && <UnreadDot needsYou={news.needsYou} />}
      </button>
    </h4>
  )
}

function FolderRows({ rows, now, stopId, onMenu }: { rows: FolderRow[]; now: number; stopId: string | undefined; onMenu(id: string): void }) {
  return (
    <ul className="ticket-list">
      {rows.map(({ ticket, under }) => (
        <TicketRow key={ticket.id} ticket={ticket} under={under} now={now} isStop={ticket.id === stopId} hasCard onMenu={onMenu} />
      ))}
    </ul>
  )
}

/**
 * One folder. Closed it still has the rows in which Claude asks or somebody waits (`staysInSight()` in folders.ts), and its heading
 * counts the others. The same list of rows is drawn both ways, so a row that stays keeps its element, its glow and the focus.
 */
export function FolderSection({
  folder,
  status,
  news,
  now,
  stopId,
  onFold,
  onMenu,
  onHeadingMenu
}: {
  folder: Folder
  status: Record<string, TicketStatus>
  news: HeadingNews['groups']
  now: number
  stopId: string | undefined
  onFold(heading: HeadingId, open: boolean): void
  onMenu(id: string): void
  onHeadingMenu(folder: string): void
}) {
  const [id, doneId] = [folderId(folder.key), folderDoneId(folder.key)]
  const isOpen = useUi((s) => id in s.openFolders)
  const isDoneOpen = useUi((s) => doneId in s.openFolders)
  const rows = isOpen ? folder.rows : folder.inSight
  return (
    <section className="ticket-section is-folder" aria-label={folder.title}>
      <FolderHeading id={id} folder={folder} words={countWords(folder, isOpen, status)} news={news[id]} open={isOpen} stopId={stopId} onFold={(open) => onFold(id, open)} onMenu={() => onHeadingMenu(folder.key)} />
      {rows.length > 0 && <FolderRows rows={rows} now={now} stopId={stopId} onMenu={onMenu} />}
      {isOpen && folder.done.length > 0 && (
        <section className="ticket-section is-folder-done" aria-label={`Done in ${folder.title}`}>
          <DoneHeading id={doneId} count={folder.done.length} news={news[doneId]} open={isDoneOpen} stopId={stopId} onFold={(open) => onFold(doneId, open)} />
          {isDoneOpen && <FolderRows rows={folder.done.map((ticket) => ({ ticket }))} now={now} stopId={stopId} onMenu={onMenu} />}
        </section>
      )}
    </section>
  )
}

/** The ticket after the chosen one, going round; the first when that is none of them. */
export const nextOf = (tickets: readonly Ticket[], chosenId: string | null): Ticket | undefined => tickets[(tickets.findIndex((t) => t.id === chosenId) + 1) % tickets.length]

/**
 * How many tickets of this list Claude asks in, and in how many somebody waits. In folders they stand far apart, so a click goes to
 * the next one. The keyboard stays here meanwhile; when its button goes, as nothing is left, it goes to what `after` gives.
 */
export function NeedsLine({ asks, waits, onChoose, after }: { asks: Ticket[]; waits: Ticket[]; onChoose(id: string): void; after(): HTMLElement | null }) {
  const ref = useRef<HTMLDivElement>(null)
  // Read while rendering, the last moment before React changes the page.
  const hadFocus = ref.current?.contains(document.activeElement) === true
  useLayoutEffect(() => {
    if (hadFocus && (!document.activeElement || document.activeElement === document.body)) (ref.current?.querySelector('button') ?? after())?.focus()
  })
  const goOn = (tickets: Ticket[]) => (): void => {
    const next = nextOf(tickets, useUi.getState().selectedId)
    if (next) onChoose(next.id)
  }
  const show = (tickets: Ticket[]): string => (tickets.length === 1 ? 'Show it.' : 'Show the next.')
  return (
    <div ref={ref} className="needs-line">
      {asks.length > 0 && (
        <button type="button" title={show(asks)} data-keeps-focus onClick={goOn(asks)}>
          <span className="row-dot dot-needs-you" aria-hidden="true" />
          {asks.length} {asks.length === 1 ? 'needs' : 'need'} you
        </button>
      )}
      {waits.length > 0 && (
        <button type="button" className="is-waiting" title={`Waiting on your reply. ${show(waits)}`} data-keeps-focus onClick={goOn(waits)}>
          <Icon name="message-circle" size={11} />
          {waits.length} waiting
        </button>
      )}
    </div>
  )
}

/**
 * What the user has opened is not hidden in a folder: neither the chosen ticket nor one beside it. Not when it is opened, wherever
 * that was, nor when it goes out of sight later, as after an answer. Then its folder opens, and for a done one the done tickets of the
 * folder too, but only when it is opened. A folder that the user closed over it stays closed until they open a ticket in it again.
 * Returns what folds a heading for the user.
 */
export function useOpenFolder(folders: readonly Folder[], chosenId: string | null): (heading: HeadingId, open: boolean) => void {
  const choices = useUi((s) => s.choices)
  const beside = useUi((s) => s.beside)
  const has = (rows: readonly FolderRow[], id: string): boolean => rows.some((r) => r.ticket.id === id)
  const held = [chosenId, ...beside].flatMap((id) => {
    const folder = folders.find((f) => id !== null && (has(f.rows, id) || f.done.some((t) => t.id === id)))
    if (id === null || !folder) return []
    const isDone = !has(folder.rows, id)
    return [{ id, key: folder.key, isDone, isHidden: !isDone && !has(folder.inSight, id) }]
  })
  /** What the effect goes by: the folders are new objects each time that the list is drawn. A ticket that a filter hides is still open. */
  const now = folders.length === 0 ? '' : JSON.stringify({ ids: [chosenId, ...beside], held })
  const last = useRef<{ choices: number; ids: Array<string | null>; closed: Set<string> }>({ choices: -1, ids: [], closed: new Set() })
  useLayoutEffect(() => {
    // In the other view, or under a filter without any folder, nothing is settled yet.
    if (now === '') return
    const { ids, closed } = last.current
    const isChosenAgain = choices !== last.current.choices
    const open = JSON.parse(now) as { ids: Array<string | null>; held: typeof held }
    last.current = { choices, ids: open.ids, closed }
    const { setFolderOpen } = useUi.getState()
    for (const { id, key, isDone, isHidden } of open.held) {
      const isNew = !ids.includes(id) || (isChosenAgain && id === chosenId)
      if (isNew) closed.delete(folderId(key))
      if (!(isDone ? isNew : isHidden && !closed.has(folderId(key)))) continue
      setFolderOpen(folderId(key), true)
      if (isDone) setFolderOpen(folderDoneId(key), true)
    }
  }, [choices, chosenId, now])
  return (heading, open) => {
    if (!open) last.current.closed.add(heading)
    useUi.getState().setFolderOpen(heading, open)
  }
}

/** In a list without any folder it says why there is none. */
export const NoFolders = () => <p className="filter-note">No folders here: the app knows of no epic for these tickets. A right click on one, and “Move to folder”, makes a folder of your own.</p>
