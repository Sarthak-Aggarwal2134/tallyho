import { Fragment, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { WatcherStatus } from '@shared/ipc'
import { unreadableNote, type JiraStatus } from '@shared/jira'
import { WATCHER_TICKET_ID, type Ticket } from '@shared/ticket'
import { PresetSwitch, type PresetOption } from '../dashboard/PresetSwitch'
import { UnreadDot } from '../notices/UnreadDot'
import { useHeadingGlow, useHeadingNews, useUnbrokenGlows, type HeadingNews } from '../notices/useGlow'
import { TEAMS_IS_BETA } from '../shell/BetaTag'
import { Icon } from '../shell/Icon'
import { NEW_TICKET_KEYS, NEW_TICKET_SHORTCUT } from '../shell/shortcuts'
import { usePhone } from '../shell/usePhone'
import { selectRowStatus, useUi } from '../store'
import { repoName } from '../util/repoPath'
import { relativeTime } from '../util/time'
import { useKeptFocus } from '../util/useKeptFocus'
import { useListMotion } from '../util/useListMotion'
import { useNow } from '../watcher/useNow'
import { AddTodo, useTodoLine } from './AddTodo'
import { RepoTiles } from './RepoTiles'
import { blocksOf, folderId, headingsOf, inFolders, needsOf, sharedEpics } from './folders'
import { FolderMenu, RenameFolder } from './FolderMenu'
import { FolderNews } from './FolderNews'
import { FolderSection, NeedsLine, nextOf, NoFolders, useOpenFolder } from './FolderSection'
import { GroupLine, useGroupLine } from '../slackGroups/GroupLine'
import { FoldersOffer, useFoldersOffer } from './FoldersOffer'
import { drawnView, showRow } from './headingOf'
import { filterTickets, groupTickets, newestFirst, repoFilterOf, waitsElsewhere, type TicketGroups } from './searchTickets'
import { pillsOf, useSourcesShown, type SourceFilter } from './sourceFilter'
import { TicketCard } from './TicketCard'
import { JoinNews } from './JoinNews'
import { JoinWith } from './JoinWith'
import { MoveToFolder } from './MoveToFolder'
import { deleteFolder } from './moveTicket'
import { ListMenu } from './RowMenu'
import { rowOf, TicketRow } from './TicketRow'
import { useLead } from './useLead'
import { headingStop, stopOf, useRowStop } from './useRowStop'

type GroupKey = keyof TicketGroups

/** How the Jira list is read and how fresh it is: "Synced 4 min ago via API" or "via Claude Code". */
export function jiraSyncNote(jira: JiraStatus, watcher: WatcherStatus, now: number): string | undefined {
  if (jira.configured) {
    if (jira.error) return `Sync failed: ${jira.error}`
    const synced = jira.lastSyncAt === undefined ? 'Not synced yet, via API' : `Synced ${relativeTime(Math.min(jira.lastSyncAt, now), now)} via API`
    return [synced, unreadableNote(jira)].filter(Boolean).join('. ')
  }
  // Not the time of the last check, which is that of Slack: one can be read without the other.
  return watcher.lastJiraSyncAt === undefined ? undefined : `Synced ${relativeTime(Math.min(watcher.lastJiraSyncAt, now), now)} via Claude Code`
}

const SOURCES: Array<{ id: SourceFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'slack', label: 'Slack' },
  { id: 'teams', label: 'Teams' },
  { id: 'jira', label: 'Jira' },
  { id: 'manual', label: 'Manual' }
]

const VIEWS: PresetOption[] = [
  { id: 'status', label: 'By status', icon: 'list', word: 'Status' },
  { id: 'folders', label: 'In folders', icon: 'folder', word: 'Folders' }
]

/**
 * The groups, in order. Two of them fold, and start folded. "Needs you" is about Claude, "Waiting on your reply" about people.
 * Below 900 px only the headings that fold are drawn (styles/shell.css).
 */
const ABOVE_LINE: ReadonlySet<GroupKey> = new Set(['needsYou', 'working', 'yourTurn', 'waiting', 'toGroups'])
const GROUPS: Array<{ key: GroupKey; label: string; folds?: true }> = [
  { key: 'needsYou', label: 'Needs you' },
  { key: 'working', label: 'Working' },
  { key: 'yourTurn', label: 'Your turn' },
  { key: 'waiting', label: 'Waiting on your reply' },
  { key: 'toGroups', label: 'To your Slack groups' },
  { key: 'todo', label: 'To do' },
  { key: 'other', label: 'Not running' },
  { key: 'mentions', label: 'Other mentions', folds: true },
  { key: 'done', label: 'Done', folds: true }
]

/** A group's number. One that changed is a new element, which styles/motion.css moves in; the first just stands there. */
function GroupCount({ count }: { count: number }) {
  const [shown, setShown] = useState({ count, changes: 0 })
  if (shown.count !== count) setShown({ count, changes: shown.changes + 1 })
  return (
    <span key={shown.changes} className={`group-count${shown.changes > 0 ? ' is-new' : ''}`}>
      {count}
    </span>
  )
}

/**
 * How many more wait on a reply in tickets with a session, whose rows are in other groups: at the sign that those rows have. A click
 * chooses the first, and each further click the next. The keyboard stays here meanwhile, and does not go into the session.
 */
function WaitingElsewhere({ tickets, onChoose }: { tickets: Ticket[]; onChoose(id: string): void }) {
  const one = tickets.length === 1
  const words = `${tickets.length} more in ${one ? 'a ticket' : 'tickets'} you have started. Show ${one ? 'it' : 'the next'}.`
  const next = (): void => {
    const t = nextOf(tickets, useUi.getState().selectedId)
    if (t) onChoose(t.id)
  }
  return (
    <button type="button" className="group-elsewhere" aria-label={words} title={words} data-keeps-focus onClick={next}>
      <Icon name="message-circle" size={10} />
      {tickets.length}
    </button>
  )
}

/**
 * A group's label and number, and a dot while there is news on a row of it that cannot be seen. One that folds is a button
 * (`onFold`), which says whether its group is open. `more` stands after the number. `stop`: what makes the button one of the stops
 * among the rows.
 */
function Heading({ id, label, count, more, news, open, onFold, stop }: { id: GroupKey; label: string; count: number; more?: ReactNode; news?: { needsYou: boolean }; open: boolean; onFold?: () => void; stop?: ReturnType<typeof headingStop> }) {
  const glow = useHeadingGlow(id)
  const text = (
    <>
      {label} <GroupCount count={count} />
      {more}
      {news && (
        <>
          {' '}
          <UnreadDot needsYou={news.needsYou} />
        </>
      )}
    </>
  )
  return (
    <h3 className={`group-label ${glow.className}`} style={glow.style} data-group-id={id}>
      {onFold ? (
        <button type="button" className={`group-toggle${open ? ' is-open' : ''}`} aria-expanded={open} onClick={onFold} {...stop}>
          {text}
        </button>
      ) : (
        text
      )}
    </h3>
  )
}

/** What the dot at the top stands for: "2 new, out of sight; 1 new, hidden by the filter Jira". */
function topTooltip({ away, hidden }: NonNullable<HeadingNews['top']>, filters: string[]): string {
  const by = `${filters.length > 1 ? 'filters' : 'filter'} ${filters.join(' and ')}`
  return [away > 0 && `${away} new, out of sight`, hidden > 0 && `${hidden} new, hidden by the ${by}`].filter(Boolean).join('; ')
}

/** "Tickets" stands fixed over the list, so it shows the news that no row and no group's heading can. */
function ListTitle({ news, filters }: { news: HeadingNews['top']; filters: string[] }) {
  const glow = useHeadingGlow('all')
  return (
    <h2 className={`side-title ${glow.className}`} style={glow.style}>
      Tickets
      {news && (
        <>
          {' '}
          <UnreadDot needsYou={news.needsYou} tooltip={topTooltip(news, filters)} />
        </>
      )}
    </h2>
  )
}

/** Below 900 px there is no such title. This lies over the strip of tickets, and stays while it scrolls: a dot at its edge. */
function StripNews({ news }: { news: HeadingNews['top'] }) {
  const glow = useHeadingGlow('all')
  return (
    <div className={`strip-news ${glow.className}`} style={glow.style}>
      {news && <UnreadDot needsYou={news.needsYou} tooltip={topTooltip(news, [])} />}
    </div>
  )
}

function Rows({ tickets, inTodo, now, stopId, hasCard, onMenu }: { tickets: Ticket[]; inTodo: boolean; now: number; stopId: string | undefined; hasCard: boolean; onMenu(id: string): void }) {
  return (
    <ul className="ticket-list">
      {tickets.map((t) => {
        const row = { ticket: t, inTodo, now, isStop: t.id === stopId }
        return hasCard ? <TicketRow key={t.id} {...row} hasCard onMenu={onMenu} /> : <TicketRow key={t.id} {...row} />
      })}
    </ul>
  )
}

/** The key for a menu where the keyboard is in the list: a Mac has no key of its own for it. */
function menuKey(e: KeyboardEvent): { row?: string; folder?: string } | undefined {
  if ((e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) || !(e.target instanceof Element)) return undefined
  const [row, heading] = [e.target.closest<HTMLElement>('[data-row-id]')?.dataset['rowId'], e.target.closest<HTMLElement>('[data-group-id]')?.dataset['groupId']]
  if (row !== undefined) return { row }
  return heading?.startsWith('folder:') ? { folder: heading.slice('folder:'.length) } : undefined
}

/**
 * The sidebar: repo tiles, Tickets with New, source pills, then the tickets, grouped by what they need from you or in folders. `onNew`: with
 * a folder the new ticket begins in there.
 */
export function TicketList({ onNew }: { onNew(folder?: { id: string; name: string }): void }) {
  const tickets = useUi((s) => s.tickets)
  const status = useUi((s) => s.status)
  const running = useUi((s) => s.running)
  const repos = useUi((s) => s.settings?.repos)
  const repoFilter = useUi((s) => s.repoFilter)
  const sourceFilter = useUi((s) => s.sourceFilter)
  const setSourceFilter = useUi((s) => s.setSourceFilter)
  const selectedId = useUi((s) => s.selectedId)
  const doneOpen = useUi((s) => s.doneOpen)
  const mentionsOpen = useUi((s) => s.mentionsOpen)
  const { setDoneOpen, setMentionsOpen, setListView } = useUi.getState()
  const jira = useUi((s) => s.jira)
  const watcher = useUi((s) => s.watcher)
  const now = useNow()
  // The phone strip hides the tiles and pills, so a filter chosen in a wide window must not hide tickets there.
  const phone = usePhone()

  const repo = phone ? undefined : repoFilterOf(repoFilter, repos)

  const all = useMemo(() => newestFirst(Object.values(tickets).filter((t) => t.id !== WATCHER_TICKET_ID)), [tickets])
  // Only what this user has. The filter goes with its pill.
  const sources = useSourcesShown()
  const pills = pillsOf(sources)
  const chosen = pills.includes(sourceFilter) ? sourceFilter : 'all'
  const source = phone ? 'all' : chosen
  const listView = useUi((s) => s.listView)
  const inView = drawnView(listView, phone) === 'folders'
  const ownFolders = useUi((s) => s.ownFolders)
  const mayOffer = !useUi((s) => s.isViewChosen) && !phone
  const { shown, statuses, folders, groups, elsewhere, shared } = useMemo(() => {
    const list = filterTickets(all, { repo, source })
    // selectRowStatus, not the raw status: a started ticket whose process is gone is "ended", not "your turn".
    const statuses = Object.fromEntries(list.map((t) => [t.id, selectRowStatus({ tickets, status, running }, t.id)]))
    // In folders, those without one stand below in the same groups.
    const { folders, rest } = inView ? inFolders(list, tickets, statuses, ownFolders) : { folders: [], rest: list }
    // There a line on top leads to all that wait, and not the heading "Waiting on your reply".
    const elsewhere = inView ? [] : list.filter((t) => waitsElsewhere(t, statuses[t.id]))
    const shared = mayOffer ? sharedEpics(inFolders(list, tickets, statuses, ownFolders).folders) : null
    return { shown: list.length, statuses, folders, groups: groupTickets(rest, statuses, now), elsewhere, shared }
  }, [all, tickets, status, running, repo, source, inView, mayOffer, ownFolders, now])
  const offer = useFoldersOffer(shared)
  const openFolders = useUi((s) => s.openFolders)
  const blocks = useMemo(() => blocksOf(folders, openFolders), [folders, openFolders])
  const headingOf = useMemo(() => headingsOf(folders, groups, openFolders), [folders, groups, openFolders])
  const needs = useMemo(() => (inView ? needsOf(folders, groups, statuses) : { asks: [], waits: [] }), [inView, folders, groups, statuses])
  const hasNeeds = needs.asks.length + needs.waits.length > 0
  const fold = useOpenFolder(folders, selectedId)

  // The chosen ticket is never folded away: not when it is chosen, nor when it comes in here, as after a reply in Slack. Only
  // then, so that the group can be folded again over it.
  const chosenIsMention = groups.mentions.some((t) => t.id === selectedId)
  useLayoutEffect(() => {
    if (chosenIsMention) setMentionsOpen(true)
  }, [chosenIsMention, selectedId, setMentionsOpen])

  const isOpen = (key: GroupKey): boolean => (key === 'done' ? doneOpen : key !== 'mentions' || mentionsOpen)
  const setOpen = (key: GroupKey, open: boolean): void => (key === 'done' ? setDoneOpen(open) : setMentionsOpen(open))
  // The heading "Waiting on your reply" leads to those with a session too, and stands there for them alone where it is drawn.
  const leadsOn = (key: GroupKey): boolean => key === 'waiting' && !phone && elsewhere.length > 0
  // It adds a ticket of the user's own, which would not be seen under a filter for the others.
  const addsTodo = source === 'all' || source === 'manual'
  const line = useTodoLine()
  // Nor does the line go with the last to-do while someone types there, or has something in it.
  const shownGroups = GROUPS.filter((g) => groups[g.key].length > 0 || leadsOn(g.key) || (g.key === 'todo' && addsTodo && line.isInUse))

  const listRef = useRef<HTMLDivElement>(null)
  const groupWords = useGroupLine(listRef)
  /** The ticket whose menu is open. */
  const [menuId, setMenuId] = useState<string | null>(null)
  const menuTicket = menuId === null ? undefined : tickets[menuId]
  /** The ticket that "Move to folder" was chosen for. */
  const [movingId, setMovingId] = useState<string | null>(null)
  const movingTicket = movingId === null ? undefined : tickets[movingId]
  /** The ticket that "Join with …" was chosen for. */
  const [joiningId, setJoiningId] = useState<string | null>(null)
  const joiningTicket = joiningId === null ? undefined : tickets[joiningId]
  /** The folder whose menu is open, and the one that gets another name. */
  const [headingMenu, setHeadingMenu] = useState<string | null>(null)
  const menuFolder = folders.find((f) => f.key === headingMenu)
  const [renaming, setRenaming] = useState<string | null>(null)
  const renamed = ownFolders.find((f) => f.id === renaming)
  const pillsRef = useRef<HTMLDivElement>(null)
  // Somebody with Jira alone has no pill to choose it by, and has to hear of a sync that fails all the same.
  const note = chosen === 'jira' || (sources.length === 1 && sources[0] === 'jira') ? jiraSyncNote(jira, watcher, now) : undefined
  // Without a pill, as there is nothing to choose, the button above the list.
  const chosenPill = (): HTMLElement | null => pillsRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? listRef.current?.closest('.tickets')?.querySelector<HTMLElement>('.side-new') ?? null
  // Folded groups with their tickets too, as a filter can take one out of them, and the note and the lines, which move rows down.
  // Below what waits, and what a group was asked. Not where only another source or one repo is shown.
  const groupLine = groupWords !== null && (source === 'all' || source === 'slack') && repo === undefined && <GroupLine words={groupWords} />
  const belowLine = shownGroups.find((g) => !ABOVE_LINE.has(g.key))?.key
  const layout = JSON.stringify([phone, groupLine !== false, note, inView, hasNeeds, offer.words !== null, blocks, addsTodo, shownGroups.map((g) => [g.key, isOpen(g.key), groups[g.key].map((t) => t.id)])])
  const news = useHeadingNews(listRef, { headingOf, tickets, layout, isDrawn: (key) => !phone || GROUPS.some((g) => g.key === key && g.folds) })
  useUnbrokenGlows(listRef, layout)
  const lead = useLead(listRef)
  useKeptFocus(
    listRef,
    (id) => headingOf.get(id),
    selectedId,
    chosenPill
  )
  useListMotion(listRef, [
    ...blocks.flatMap((b) => [b.heading, ...b.rows]),
    ...shownGroups.filter((g) => isOpen(g.key)).flatMap((g) => [g.key, ...groups[g.key].map((t) => t.id)])
  ])

  const { stopId, ...keys } = useRowStop(
    [
      ...blocks.flatMap((b) => [stopOf(b.heading), ...b.rows]),
      ...shownGroups.flatMap((g) => [...(inView && g.folds ? [stopOf(g.key)] : []), ...(isOpen(g.key) ? groups[g.key].map((t) => t.id) : [])])
    ],
    selectedId,
    phone
  )

  const choose = (id: string): void => {
    const ui = useUi.getState()
    ui.setView('dashboard')
    ui.select(id)
    // One that is chosen already may have been scrolled away since.
    listRef.current?.querySelector(`[data-row-id="${id}"]`)?.scrollIntoView?.({ block: 'nearest' })
  }

  const filters = [source !== 'all' && SOURCES.find((s) => s.id === source)?.label, repo !== undefined && repoName(repo)].filter((f): f is string => Boolean(f))

  return (
    <div className="tickets">
      {phone && <StripNews news={news.top} />}
      <RepoTiles />
      <div className="side-head">
        {phone ? <h2 className="side-title">Tickets</h2> : <ListTitle news={news.top} filters={filters} />}
        {!phone && <PresetSwitch label="The list" tour="list-view" iconsOnly value={listView} options={VIEWS} onChange={(id) => setListView(id === 'folders' ? 'folders' : 'status')} />}
        <button type="button" className="side-new" aria-label="New ticket" title={`New ticket (${NEW_TICKET_SHORTCUT})`} aria-keyshortcuts={NEW_TICKET_KEYS} data-tour="new" onClick={() => onNew()}>
          <Icon name="plus" size={12} strokeWidth={2.4} />
          New
        </button>
      </div>
      {pills.length > 0 && (
        <div ref={pillsRef} className="filters" role="group" aria-label="Source">
          {SOURCES.filter((s) => pills.includes(s.id)).map((s) => (
            <button
              key={s.id}
              type="button"
              className={`filter-pill${chosen === s.id ? ' is-active' : ''}`}
              aria-pressed={chosen === s.id}
              onClick={() => setSourceFilter(s.id)}
              {...(s.id === 'teams' && { title: TEAMS_IS_BETA })}
            >
              {s.id !== 'all' && <span className={`pill-from is-${s.id}`} aria-hidden="true" />}
              {s.label}
              {/* There is no room for the word. */}
              {s.id === 'teams' && (
                <span className="beta-mark" aria-hidden="true">
                  β
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      {note && <p className="filter-note">{note}</p>}
      {inView && folders.length === 0 && shown > 0 && <NoFolders />}
      {inView && <NeedsLine {...needs} onChoose={choose} after={chosenPill} />}
      {!phone && <FolderNews onBack={(id) => lead(`[data-group-id="${folderId(id)}"] .group-toggle`)} after={() => listRef.current?.querySelector<HTMLElement>(':is([data-stop-id], .ticket-main)[tabindex="0"]') ?? chosenPill()} />}
      <JoinNews after={() => listRef.current?.querySelector<HTMLElement>(':is([data-stop-id], .ticket-main)[tabindex="0"]') ?? chosenPill()} />
      <FoldersOffer words={offer.words} overLine={offer.overLine} onAnswer={setListView} />
      <div
        ref={listRef}
        className="ticket-groups"
        {...keys}
        {...offer.overRows}
        onKeyDown={(e) => {
          const on = phone ? undefined : menuKey(e)
          if (!on) return keys.onKeyDown(e)
          e.preventDefault()
          if (on.row !== undefined) setMenuId(on.row)
          else setHeadingMenu(on.folder ?? null)
        }}
      >
        {folders.map((f) => (
          <FolderSection key={f.key} folder={f} status={statuses} news={news.groups} now={now} stopId={stopId} onFold={fold} onMenu={setMenuId} onHeadingMenu={setHeadingMenu} />
        ))}
        {shownGroups.map(({ key, label, folds }) => {
          const open = isOpen(key)
          return (
            <Fragment key={key}>
              {key === belowLine && groupLine}
              <section className={`ticket-section${folds ? ` is-${key}` : ''}`} aria-label={label}>
                <Heading
                  id={key}
                  label={label}
                  count={groups[key].length}
                  more={leadsOn(key) && <WaitingElsewhere tickets={elsewhere} onChoose={choose} />}
                  news={news.groups[key]}
                  open={open}
                  {...(folds && { onFold: () => setOpen(key, !open) })}
                  {...(folds && inView && { stop: headingStop(key, stopId) })}
                />
                {key === 'todo' && addsTodo && <AddTodo line={line} />}
                {open && groups[key].length > 0 && <Rows tickets={groups[key]} inTodo={key === 'todo'} now={now} stopId={stopId} hasCard={!phone} onMenu={setMenuId} />}
              </section>
            </Fragment>
          )
        })}
        {belowLine === undefined && groupLine}
        {all.length === 0 ? <p className="groups-empty">No tickets yet.</p> : shown === 0 && <p className="groups-empty">No tickets match.</p>}
      </div>
      {!phone && <TicketCard listRef={listRef} />}
      {menuId !== null && (
        <ListMenu
          key={menuId}
          listRef={listRef}
          ticketId={menuId}
          name={menuTicket ? rowOf(menuTicket, groups.todo.includes(menuTicket)).label : ''}
          onOpen={() => choose(menuId)}
          onMove={() => setMovingId(menuId)}
          onJoin={() => setJoiningId(menuId)}
          onClose={(isRowGone) => {
            setMenuId(null)
            if (isRowGone) chosenPill()?.focus()
          }}
        />
      )}
      {menuFolder && (
        <FolderMenu
          key={menuFolder.key}
          listRef={listRef}
          folder={menuFolder}
          onNew={() => onNew({ id: menuFolder.key, name: menuFolder.title })}
          onRename={() => setRenaming(menuFolder.key)}
          onDelete={() => void deleteFolder({ id: menuFolder.key, name: menuFolder.title })}
          onClose={(isGone) => {
            setHeadingMenu(null)
            if (isGone) chosenPill()?.focus()
          }}
        />
      )}
      {renamed && <RenameFolder key={renamed.id} id={renamed.id} name={renamed.name} onClose={() => setRenaming(null)} />}
      {joiningTicket && (
        <JoinWith
          key={joiningTicket.id}
          ticket={joiningTicket}
          onClose={() => setJoiningId(null)}
          onJoined={(leadId) => {
            setJoiningId(null)
            showRow(leadId)
            lead(`[data-row-id="${leadId}"] .ticket-main`)
          }}
        />
      )}
      {movingTicket && (
        <MoveToFolder
          key={movingTicket.id}
          ticket={movingTicket}
          onClose={() => setMovingId(null)}
          onMoved={() => {
            setMovingId(null)
            showRow(movingTicket.id)
            lead(`[data-row-id="${movingTicket.id}"] .ticket-main`)
          }}
        />
      )}
    </div>
  )
}
