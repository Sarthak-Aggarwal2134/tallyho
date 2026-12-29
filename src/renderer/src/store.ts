import { create } from 'zustand'
import type { TdEvent } from '@shared/events'
import type { ClaudeInfo, StartProblem, WatcherRun, WatcherStatus } from '@shared/ipc'
import type { OwnFolder } from '@shared/folders'
import type { JiraStatus } from '@shared/jira'
import { asRow, fileOf, leadIdOf, othersIn, partsOf, rowStatus, whereRowsStand } from '@shared/joined'
import { TERMINAL_FONT_SIZE } from '@shared/fonts'
import { defaultAppearance, type Appearance, type Settings } from '@shared/settings'
import { same } from '@shared/settingsPatch'
import { deriveStatus, openQuestions, type TicketStatus } from '@shared/status'
import type { TeamsStatus } from '@shared/teamsStatus'
import type { Theme } from '@shared/theme'
import { BUILTIN_THEMES } from '@shared/themes/builtins'
import { isTakenOver, WATCHER_TICKET_ID, type Ticket } from '@shared/ticket'
import { rebaseForm, toForm, validate, type SettingsForm } from './settings/settingsForm'
import { errorAt, isSameAt, lay, openEdits, waits, type Place, type RemovedRepo, type Way } from './settings/whatWaits'
import { isOwnWindow } from './popout/ownWindow'
import { isPhone } from './shell/usePhone'
import { cameBack, closed, columnEdges, columnRoom, columnsFor, fitting, minColumn, moved, opened, openedBeside, openedTogether, readColumns, saveColumns, wentOut, type Columns } from './terminal/columns'
import type { SourceFilter } from './tickets/sourceFilter'

export type Tab = 'agents' | 'plan' | 'exploration' | 'graph' | 'changes' | 'testing' | 'why'
const TAB_IDS: readonly string[] = ['agents', 'plan', 'exploration', 'graph', 'changes', 'testing', 'why'] satisfies Tab[]
export interface SaveOutcome {
  ok: boolean
  text: string
}

/** `folder`: the page of a folder (`folderPage`), which only the list leads to. */
export type View = 'dashboard' | 'questions' | 'worktrees' | 'settings' | 'folder'

export const MIN_DRAWER = 120
export const MAX_DRAWER_FRACTION = 0.8
const DEFAULT_DRAWER_FRACTION = 0.4
/** Side by side: the terminal column is 320 px to 70 % of the panel that holds both columns. */
export const MIN_SIDE = 320
export const MAX_SIDE_FRACTION = 0.7
const DEFAULT_SIDE_FRACTION = 0.4
/**
 * The list: 220 to 520 px. The rail, the margin at the window's edge and at least 480 px for the page stand beside it (shell.css),
 * and 640 px while the terminal's column stands there too.
 */
export const MIN_LIST = 220
const MAX_LIST = 520
const DEFAULT_LIST = 232
const RAIL_AND_MARGIN = 46 + 8
const PAGE = 480
const PAGE_AND_COLUMN = 640
/** Until the terminal's font is measured: that of the default font and size. */
const INITIAL_COLUMN = minColumn(TERMINAL_FONT_SIZE.initial * 0.6)

/** Flip shows one face of the work area at a time. */
export type FlipView = 'terminal' | 'dashboard'

/** What was typed in the Jira form: its site and email, and never its token. */
export interface JiraDraft {
  site?: string
  email?: string
}

export interface UiState {
  /**
   * One for each row that the user sees. One that went into another is in `merged`, so no list, count or search has to leave it out. So is one that
   * is joined to another: the row of that one has it beside it, whole (`othersIn()` in shared/joined.ts).
   */
  tickets: Record<string, Ticket>
  /** The list came from main: before that an empty one says nothing. */
  ticketsRead: boolean
  /** Tickets that have no row of their own, as they went into another one or are joined to it: kept to find that one by their id. */
  merged: Record<string, Ticket>
  events: Record<string, TdEvent[]>
  /** Derived from `events`, recomputed only for the ticket whose events changed. */
  status: Record<string, TicketStatus>
  /** Ids whose Claude Code process is alive; null until the first answer from main. */
  running: string[] | null
  /** The ticket at hand: the active column when there are several, and the only one that the page and the keyboard are about. */
  selectedId: string | null
  /** The tickets beside it, the one first that was active last (terminal/columns.ts). */
  beside: string[]
  /** All columns from left to right; empty without one beside. */
  places: string[]
  /** The tickets whose live terminal is in a window of its own. */
  out: string[]
  /** Of these the ones that are there with all of their page: here is only their place. */
  whole: string[]
  /** Where the lines between them stand, as shares of the width; empty for equal columns. */
  edges: number[]
  /** How many columns the window has room for. */
  room: number
  /** The narrowest column, in px: it goes with the font and the size of the terminal. */
  minColumn: number
  /** With columns: the whole page of the active one is open in their place. */
  pageOpen: boolean
  /** In Flip, the user has turned that page by hand. Until then it shows its dashboard face, whatever face they want otherwise. */
  pageTurned: boolean
  /**
   * The ticket at hand, when nobody has chosen its terminal: the one before closed or went into it, the app started, or a press made it
   * the active column and no more. The keyboard rests outside its terminal until a press is meant for it (`select()`).
   */
  resting: string | null
  tab: Tab
  /** Dashboard first only: the terminal inset's height. */
  drawerHeight: number
  /** Side by side only: the terminal column's width as the user left it (shown clamped to the panel). */
  sideWidth: number
  /** The list's width as the user left it (shown clamped to the window). */
  listWidth: number
  /** The user has hidden the rail and the list (shell/sidebarPlace.ts). Below 900 px that says nothing. */
  sidebarHidden: boolean
  /** Hidden, they lie over the page for as long as somebody looks at them. */
  sidebarPeek: boolean
  /**
   * Flip only: the face the work area shows. 'terminal' only while `view` is the tickets, so Settings and Worktrees are
   * never hidden behind it. ⌘/Ctrl+J switches faces (ruling P3), only in the tickets view: it never takes the person away
   * from what they are editing in Settings.
   */
  flipView: FlipView
  /**
   * The terminal is folded to its one-line bar (desktop only; the phone keeps its own toggle). ⌘/Ctrl+J flips it. As the user wants
   * it for tickets with a session: what is shown says `selectFolded`, and for Flip `selectFlipFace`.
   */
  terminalCollapsed: boolean
  /** Tickets without a session whose empty terminal was opened by hand. That of every other one is folded. */
  openedEmpty: Record<string, true>
  /** Below 900 px only: the terminal is open over the page, not closed to its bar. */
  phoneTerminalOpen: boolean
  /** The page folded the terminal itself (`foldsFor()`), so leaving it opens the terminal again. */
  foldedByTab: boolean
  /**
   * When Start or Resume was pressed, per ticket, until its Claude Code first writes (spec §5.0 "Session start"). Also
   * cleared when the start fails, the process goes away or the session ends.
   */
  startingSince: Record<string, number>
  /**
   * Why a ticket's last Start or Resume failed, for its terminal area. Gone with the next try, with a session that comes
   * up, and with Dismiss.
   */
  startProblem: Record<string, StartProblem>
  view: View
  /** With the view `folder`: whose page it is, by the key of an epic or the id of one of the user's own. Ask `selectFolderPage`. */
  folderPage: string | null
  /** Plain-language reason Claude Code cannot start sessions; null when it is usable. */
  claudeProblem: string | null
  /** Null until it is known, and when there is none. */
  claudeVersion: string | null
  watcher: WatcherStatus
  /** The checks of Microsoft Teams, which are apart from the watcher's. */
  teams: TeamsStatus
  /** Main keeps the Mac awake now. */
  keepingAwake: boolean
  /** The watcher's recent checks, newest first. */
  watcherRuns: WatcherRun[]
  /** The optional direct Jira connection (never carries the token). */
  jira: JiraStatus
  /** The saved settings; null until main answers. */
  settings: Settings | null
  /**
   * The Settings form with edits that are not saved yet, on top of `settings`; null while it has none. Only here, never on disk:
   * it outlives a look at a ticket, until what waits is saved or discarded. What saves by itself is in here only until it is saved.
   */
  settingsDraft: SettingsForm | null
  /** The saves of Settings that are on their way, the first one first. */
  settingsWays: readonly Way[]
  /** The repo that was removed last, and what the settings were then: with another change the way back ends (`isOver`). */
  settingsRemoved: (RemovedRepo & { settings: Settings | null; draft: SettingsForm | null; isOver: boolean }) | null
  /** What came of the last save of a field of Settings, by its place (`placeId()`): "Saved" for a moment, or why it could not be. */
  settingsSaid: Record<string, SaveOutcome>
  /** As `settingsDraft`, for the Jira form, which has a Save of its own: only the fields that are not as in `jira`. */
  jiraDraft: JiraDraft | null
  /** What main says about its files (`settings.notices`), as last asked. */
  notices: string[]
  /** The built-in themes plus the user's theme files that load. The page and the terminal both pick from these. */
  themes: Theme[]
  /** The repo tile the ticket list is filtered to (a repo path), or null for every repo. */
  repoFilter: string | null
  sourceFilter: SourceFilter
  /** The ticket whose messages are shown as the app saved them (dashboard/OriginalSwitch.tsx); null for none. */
  originalId: string | null
  /** The Done group in the sidebar is open. */
  doneOpen: boolean
  /** The same for Other mentions. */
  mentionsOpen: boolean
  /** How the list is sorted. It is kept across launches. */
  listView: ListView
  /** The user has chosen one of the two, some time: nobody offers them the other any more. */
  isViewChosen: boolean
  /** The folders that the user has made, as main keeps them. In which one a ticket stands says `whereTicketsStand()` in shared/folders.ts. */
  ownFolders: readonly OwnFolder[]
  /** Of the list "In folders", the folders that are open and the done tickets in one, by the ids of their headings (tickets/folders.ts). */
  openFolders: Record<string, true>
  /** Goes up each time that the user opens a ticket, also one that is open already: its row then comes in sight again. */
  choices: number
}

/** In groups by what a ticket needs, or in folders: the epics, and those that the user has made. */
export type ListView = 'status' | 'folders'

export type SizedArea = 'drawerHeight' | 'sideWidth' | 'listWidth'

export interface UiActions {
  /** Main's list. Nothing in the app deletes a ticket, so one that is not in it, such as one pushed meanwhile, stays. */
  setTickets(list: Ticket[]): void
  /** These are not of this window any more, as when a ticket is separated from the one of a window of its own. */
  dropTickets(ids: readonly string[]): void
  /** A change that main pushed. A ticket that went into another one leaves `tickets`, and the selection goes along. */
  upsertTicket(t: Ticket): void
  appendEvent(ticketId: string, e: TdEvent): void
  appendEvents(batch: ReadonlyArray<readonly [string, TdEvent]>): void
  setRunning(ids: string[]): void
  setEvents(ticketId: string, loaded: TdEvent[]): void
  /** Of a ticket that went into another one, that other one is selected. */
  select(id: string | null): void
  /** Opens the ticket beside the active one, at a place from the left or right after that one. In a narrow window it is just opened. */
  openBeside(id: string, at?: number): void
  /** "Open beside each other": these tickets, as many as fit, in the place of what stands there now. With less than two of them nothing changes. */
  openTogether(ids: readonly string[]): void
  closeColumn(id: string): void
  /** The column to the right (1) or to the left (-1) becomes the active one. */
  nextColumn(step: 1 | -1): void
  /** "Open the page" of the active column, and back, also from the watcher's page. */
  setPageOpen(open: boolean): void
  /** The keyboard was left without a place and rests on the column: nobody is in the terminal of the ticket at hand. */
  rest(): void
  /** `px`: from the left of the area that holds the columns, which is `width` wide. */
  setColumnEdge(index: number, px: number, width: number): void
  resetColumnEdges(): void
  setRoom(room: number, minColumn?: number): void
  /** Which terminals are elsewhere now, and which of these tickets as a whole, as main says. One that comes back is chosen by nobody. */
  setOut(out: string[], whole?: string[]): void
  setTab(tab: Tab): void
  setDrawerHeight(px: number): void
  /** `panelWidth`: the panel holding both columns, which the 70 % bound is of. */
  setSideWidth(px: number, panelWidth: number): void
  setListWidth(px: number, windowWidth: number): void
  /** As if the user had never set it. */
  resetSize(of: SizedArea): void
  setSidebarHidden(hidden: boolean): void
  setSidebarPeek(open: boolean): void
  setFlipView(face: FlipView): void
  /** ⌘/Ctrl+J in Flip: switches faces in the tickets view, and does nothing in Settings or Worktrees. */
  toggleFlipView(): void
  /**
   * "Open the terminal": unfolds it, shows its face in Flip, or opens its bar below 900 px. With a ticket it also selects it and leaves Settings or Worktrees.
   * One helper for an alert's click, Start and Resume (Ruling P20).
   */
  showTerminal(ticketId?: string): void
  setTerminalCollapsed(collapsed: boolean): void
  setPhoneTerminalOpen(open: boolean): void
  toggleTerminalCollapsed(): void
  markStarting(ticketId: string, since?: number): void
  clearStarting(ticketId: string): void
  /** A problem also ends the start-up view; null takes it away. */
  setStartProblem(ticketId: string, problem: StartProblem | null): void
  setView(view: Exclude<View, 'folder'>): void
  /** The page of a folder stands in the place of the ticket's page or the columns. Nothing of those changes, so they are there again after it. */
  openFolderPage(folder: string): void
  closeFolderPage(): void
  setClaudeProblem(problem: string | null): void
  /** Both of what main says of Claude Code. */
  setClaude(info: Pick<ClaudeInfo, 'problem' | 'version'>): void
  setWatcher(status: WatcherStatus): void
  setTeams(status: TeamsStatus): void
  setKeepingAwake(active: boolean): void
  setWatcherRuns(runs: WatcherRun[]): void
  setJira(status: JiraStatus): void
  /** Unsaved edits stay on top of the new settings. */
  setSettings(settings: Settings | null): void
  /** An edit in the Settings form. */
  editSettings(patch: Partial<SettingsForm>): void
  /** An edit in the Jira form. */
  editJira(patch: JiraDraft): void
  /** The edits of the Jira form are dealt with; with `sent`, only those that are still as they were sent. */
  clearJiraDraft(sent?: JiraDraft): void
  /** A save of Settings has its answer. When it is done, what still stands on the page as it was sent is as main saved it. */
  settingsWayOver(way: Way, isDone: boolean): void
  setNotices(notices: string[]): void
  setThemes(themes: Theme[]): void
  setRepoFilter(repo: string | null): void
  setSourceFilter(source: SourceFilter): void
  setOriginal(ticketId: string | null): void
  setDoneOpen(open: boolean): void
  setMentionsOpen(open: boolean): void
  setListView(view: ListView): void
  setOwnFolders(folders: readonly OwnFolder[]): void
  setFolderOpen(heading: string, open: boolean): void
}

const TAB_KEY = 'td.tab'
const LIST_VIEW_KEY = 'td.listView'
const SIDEBAR_KEY = 'td.sidebarHidden'
const SIZE_KEYS: Record<SizedArea, string> = { drawerHeight: 'td.drawerHeight', sideWidth: 'td.sideWidth', listWidth: 'td.listWidth' }

function readPref(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/** Without a memory whatever goes by it would come at every start, so then it counts as chosen. */
function wasViewChosen(): boolean {
  try {
    return localStorage.getItem(LIST_VIEW_KEY) !== null
  } catch {
    return true
  }
}

/** Null forgets it. */
function writePref(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    // Private mode or blocked storage: the preference just won't persist.
  }
}

export function clampDrawerHeight(px: number, windowHeight: number): number {
  const max = Math.max(MIN_DRAWER, Math.floor(windowHeight * MAX_DRAWER_FRACTION))
  return Math.min(max, Math.max(MIN_DRAWER, Math.round(px)))
}

function windowHeight(): number {
  return typeof window === 'undefined' ? 800 : window.innerHeight
}

/** The minimum wins when the panel is too narrow for both bounds. */
export function clampSideWidth(px: number, panelWidth: number): number {
  const max = Math.max(MIN_SIDE, Math.floor(panelWidth * MAX_SIDE_FRACTION))
  return Math.min(max, Math.max(MIN_SIDE, Math.round(px)))
}

/** The minimum wins in a window that is too narrow for the page beside it. */
export const maxListWidth = (windowWidth: number, besideList = PAGE): number => Math.max(MIN_LIST, Math.min(MAX_LIST, windowWidth - RAIL_AND_MARGIN - besideList))
export const clampListWidth = (px: number, windowWidth: number, besideList = PAGE): number =>
  Math.min(maxListWidth(windowWidth, besideList), Math.max(MIN_LIST, Math.round(px)))

/** The saved layout, or the default (Dashboard first) until settings arrive. A window of one ticket has the page above and the terminal below. */
/** The list was read, and there is no ticket in it yet: nothing on the page needs a place for one. */
export const selectHasNone = (s: UiState): boolean => s.ticketsRead && !Object.keys(s.tickets).some((id) => id !== WATCHER_TICKET_ID)
export const selectLayout = (s: Pick<UiState, 'settings'>): Appearance['layout'] => (isOwnWindow() ? 'dashboard-first' : (s.settings?.appearance.layout ?? defaultAppearance.layout))

function initialTab(): Tab {
  const v = readPref(TAB_KEY)
  return v !== null && TAB_IDS.includes(v) ? (v as Tab) : 'agents'
}

function savedSize(of: SizedArea): number | undefined {
  const saved = Number(readPref(SIZE_KEYS[of]))
  return Number.isFinite(saved) && saved > 0 ? saved : undefined
}

/**
 * The size that was saved, or the first one, which goes by the window. The panel's width is not known here, so for the column only the
 * minimum applies; it and the list are clamped when they are shown.
 */
const INITIAL_SIZE: Record<SizedArea, () => number> = {
  drawerHeight: () => clampDrawerHeight(savedSize('drawerHeight') ?? windowHeight() * DEFAULT_DRAWER_FRACTION, windowHeight()),
  sideWidth: () => Math.max(MIN_SIDE, Math.round(savedSize('sideWidth') ?? (typeof window === 'undefined' ? 1280 : window.innerWidth) * DEFAULT_SIDE_FRACTION)),
  listWidth: () => Math.min(MAX_LIST, Math.max(MIN_LIST, Math.round(savedSize('listWidth') ?? DEFAULT_LIST)))
}

const eventKey = (e: TdEvent): string =>
  `${e.kind}|${e.at}|${'toolUseId' in e ? e.toolUseId : ''}|${'agentId' in e ? (e.agentId ?? '') : ''}`

let derive: (events: readonly TdEvent[]) => TicketStatus = deriveStatus

/** Lets tests count how often a status is recomputed; null restores the real function. */
export function setStatusDeriver(fn: ((events: readonly TdEvent[]) => TicketStatus) | null): void {
  derive = fn ?? deriveStatus
}

function insertSorted(list: TdEvent[], e: TdEvent): void {
  let i = list.length
  while (i > 0 && (list[i - 1]?.at ?? 0) > e.at) i--
  list.splice(i, 0, e)
}

/** The tabs that are read, not worked in, and need the height: Why / Impact, Changes, and Graph but for the drawing of every function (spec §5.0). */
const foldsFor = (tab: Tab, settings: Settings | null): boolean =>
  !isOwnWindow() &&
  selectLayout({ settings }) === 'dashboard-first' && (tab === 'why' || tab === 'changes' || (tab === 'graph' && (settings?.appearance ?? defaultAppearance).graphPage !== 'functions'))

/**
 * Coming to such a page folds an open terminal; leaving it, by a tab, the layout or what Graph shows, opens the terminal again, unless
 * the user has folded or opened it in the meantime. Also when the saved settings arrive after the app has started on one of them.
 */
function pageChange(s: UiState, tab: Tab, settings: Settings | null): Partial<UiState> {
  const [was, is] = [foldsFor(s.tab, s.settings), foldsFor(tab, settings)]
  if (is && !was && !s.terminalCollapsed) return { terminalCollapsed: true, foldedByTab: true }
  if (was && !is && s.foldedByTab) return { terminalCollapsed: false, foldedByTab: false }
  return {}
}

/** Null once the form is what the saved settings say. */
const draftOver = (settings: Settings, form: SettingsForm): SettingsForm | null => (same(form, toForm(settings)) ? null : form)

/** The page on top of new settings: what was edited stays, and so does each place whose save is on its way, whatever is typed there by now. */
function rebaseDraft({ settings: old, settingsDraft: draft, settingsWays: ways }: Pick<UiState, 'settings' | 'settingsDraft' | 'settingsWays'>, settings: Settings | null): SettingsForm | null {
  if (!old || !settings || (!draft && ways.length === 0)) return draft
  const from = toForm(old)
  const form = draft ?? from
  const next = rebaseForm(from, form, toForm(settings))
  return draftOver(settings, ways.flatMap((w) => w.places).reduce((f, p) => lay(f, form, p), next))
}

/** The fields that are not as main has saved them; null when there is none. */
function jiraEdits(jira: JiraStatus, draft: JiraDraft | null): JiraDraft | null {
  const edits: JiraDraft = {}
  for (const key of ['site', 'email'] as const) if (draft?.[key] !== undefined && draft[key] !== (jira[key] ?? '')) edits[key] = draft[key]
  return Object.keys(edits).length > 0 ? edits : null
}

const startTab = initialTab()
const startHidden = readPref(SIDEBAR_KEY) === '1'

/** How many columns the window has room for now. */
export const roomNow = (sidebarHidden: boolean, least: number): number => columnRoom(window.innerWidth, least, !sidebarHidden || isPhone())

/** The user folds or opens the terminal of the ticket on screen. Without a session it is that ticket's alone. */
function foldChange(s: UiState, folded: boolean): Partial<UiState> {
  const id = s.selectedId
  if (selectIsOut(s)) return {}
  if (id === null || !selectIsUnstarted(s, id)) return { terminalCollapsed: folded, foldedByTab: false }
  return openedChange(s, id, !folded)
}

const openedChange = (s: UiState, id: string, isOpen: boolean): Pick<UiState, 'openedEmpty'> => ({
  openedEmpty: isOpen ? { ...s.openedEmpty, [id]: true } : without(s.openedEmpty, [id])
})

/** `map` without these ids: the same object when it has none of them, so no selector wakes. */
function without<T>(map: Record<string, T>, ids: readonly string[]): Record<string, T> {
  if (!ids.some((id) => id in map)) return map
  const next = { ...map }
  for (const id of ids) delete next[id]
  return next
}

/** All tickets, each as its file has it. */
const filesOf = (s: Pick<UiState, 'tickets' | 'merged'>): Record<string, Ticket> => ({ ...s.merged, ...Object.fromEntries(Object.entries(s.tickets).map(([id, t]) => [id, fileOf(t)])) })
const isSameRow = (a: Ticket, b: Ticket): boolean => fileOf(a) === fileOf(b) && othersIn(a).length === othersIn(b).length && othersIn(a).every((t, i) => t === othersIn(b)[i])

/** The rows, and the tickets that have none of their own, sorted out again: which is which depends on all of them. */
function withTickets(s: UiState, changed: Record<string, Ticket>): Pick<UiState, 'tickets' | 'merged'> & Partial<UiState> {
  const all = { ...filesOf(s), ...changed }
  const list = Object.values(all)
  if (list.every((t) => t.mergedInto === undefined && leadIdOf(t) === undefined)) return { tickets: all, merged: without(s.merged, Object.keys(s.merged)) }
  const { rowOf, othersOf } = whereRowsStand(list)
  const tickets: Record<string, Ticket> = {}
  for (const t of list) {
    if (rowOf.get(t.id) !== t.id) continue
    const [row, was] = [asRow(t, othersOf.get(t.id) ?? []), s.tickets[t.id]]
    // The very same while nothing of it has changed, so that no row is drawn for another one.
    tickets[t.id] = was && isSameRow(was, row) ? was : row
  }
  const merged = without(all, Object.keys(tickets))
  return { tickets, merged, ...byItself(s, moved(s, (id) => shownFor({ tickets, merged }, id) ?? id)) }
}

/** The columns change without the user having opened a ticket: whichever is at hand then did not ask for the keyboard. */
const byItself = (s: UiState, next: Columns): Partial<UiState> => ({ ...next, ...(next.selectedId !== s.selectedId && { resting: next.selectedId }) })
/** The user opens a ticket. */
const byChoice = (s: UiState, id: string | null): Partial<UiState> => ({ ...opened(s, shownFor(s, id)), resting: null, choices: s.choices + 1 })

/** The ticket to show for an id that a notice, a banner or an earlier selection has: of one that was merged, the one that took it in, and of one that is joined, its lead. */
export function shownFor(s: Pick<UiState, 'tickets' | 'merged'>, id: string | null): string | null {
  if (id === null || !(id in s.merged)) return id
  return whereRowsStand(Object.values(filesOf(s))).rowOf.get(id) ?? id
}

/** Under which id main is asked for something of a ticket: a window of one ticket may name that one alone, and main finds the one that is joined to it. */
export const askedAs = (ticketId: string): string => (isOwnWindow() ? (shownFor(useUi.getState(), ticketId) ?? ticketId) : ticketId)

/** The ticket with this id, also one that is joined to another: as its file has it, or as the row that it leads. */
export const ticketWith = (s: Pick<UiState, 'tickets' | 'merged'>, id: string | null | undefined): Ticket | undefined => (id == null ? undefined : (s.tickets[id] ?? s.merged[id]))

const homesOf = (s: Pick<UiState, 'tickets' | 'merged'>, ids: readonly string[]): string[] => ids.map((id) => shownFor(s, id) ?? id)

export const useUi = create<UiState & UiActions>()((set) => ({
  tickets: {},
  ticketsRead: false,
  merged: {},
  events: {},
  status: {},
  running: null,
  selectedId: null,
  beside: [],
  places: [],
  out: [],
  whole: [],
  edges: [],
  room: typeof window === 'undefined' ? 1 : roomNow(startHidden, INITIAL_COLUMN),
  minColumn: INITIAL_COLUMN,
  pageOpen: false,
  pageTurned: false,
  resting: null,
  tab: startTab,
  drawerHeight: INITIAL_SIZE.drawerHeight(),
  sideWidth: INITIAL_SIZE.sideWidth(),
  listWidth: INITIAL_SIZE.listWidth(),
  sidebarHidden: startHidden,
  sidebarPeek: false,
  flipView: 'dashboard',
  // The saved settings are not known yet, so these are the default ones.
  terminalCollapsed: foldsFor(startTab, null),
  openedEmpty: {},
  phoneTerminalOpen: false,
  foldedByTab: foldsFor(startTab, null),
  startingSince: {},
  startProblem: {},
  view: 'dashboard',
  folderPage: null,
  claudeProblem: null,
  claudeVersion: null,
  watcher: { state: 'off' },
  teams: { state: 'off' },
  keepingAwake: false,
  watcherRuns: [],
  jira: { configured: false },
  settings: null,
  settingsDraft: null,
  settingsWays: [],
  settingsRemoved: null,
  settingsSaid: {},
  jiraDraft: null,
  notices: [],
  themes: BUILTIN_THEMES,
  repoFilter: null,
  sourceFilter: 'all',
  originalId: null,
  doneOpen: false,
  mentionsOpen: false,
  listView: readPref(LIST_VIEW_KEY) === 'folders' ? 'folders' : 'status',
  isViewChosen: wasViewChosen(),
  ownFolders: [],
  openFolders: {},
  choices: 0,

  setTickets: (list) =>
    set((s) => {
      const next: Record<string, Ticket> = {}
      for (const t of list) {
        // A change pushed while the list was loading may be newer than the list entry. With the same time it is too: a merge, for
        // one, gives a ticket no new one, and main pushes every change.
        const live = s.tickets[t.id] ? fileOf(s.tickets[t.id]!) : s.merged[t.id]
        next[t.id] = live && live.updatedAt >= t.updatedAt ? live : t
      }
      const read = { ...s, ...withTickets(s, next), ticketsRead: true }
      // The columns of the last time are there again, unless somebody was faster. No session starts by that.
      const saved = s.ticketsRead || read.selectedId !== null ? null : readColumns((id) => id in read.tickets && !s.out.includes(id))
      return saved ? { ...read, ...saved, resting: saved.selectedId } : read
    }),
  upsertTicket: (t) => set((s) => withTickets(s, { [t.id]: t })),
  dropTickets: (ids) => set((s) => withTickets({ ...s, tickets: without(filesOf(s), ids), merged: {} }, {})),
  appendEvent: (ticketId, e) => useUi.getState().appendEvents([[ticketId, e]]),
  appendEvents: (batch) =>
    set((s) => {
      const events = { ...s.events }
      const status = { ...s.status }
      const touched = new Set<string>()
      for (const [id, e] of batch) {
        // Copy each ticket's list once per batch, not once per event.
        if (!touched.has(id)) events[id] = [...(events[id] ?? [])]
        touched.add(id)
        insertSorted(events[id] as TdEvent[], e)
      }
      for (const id of touched) status[id] = derive(events[id] ?? [])
      const ended = batch.filter(([id, e]) => e.kind === 'session-end' && id in s.startingSince).map(([id]) => id)
      return ended.length > 0 ? { events, status, startingSince: without(s.startingSince, ended) } : { events, status }
    }),
  setRunning: (ids) =>
    set((s) => {
      // A process that went away before writing anything is no longer starting.
      const gone = (s.running ?? []).filter((id) => !ids.includes(id))
      const up = ids.filter((id) => !s.running?.includes(id))
      return { running: ids, startingSince: without(s.startingSince, gone), startProblem: without(s.startProblem, up) }
    }),
  setEvents: (ticketId, loaded) =>
    set((s) => {
      const seen = new Set(loaded.map(eventKey))
      const live = (s.events[ticketId] ?? []).filter((e) => !seen.has(eventKey(e)))
      const merged = [...loaded, ...live].sort((a, b) => a.at - b.at)
      return { events: { ...s.events, [ticketId]: merged }, status: { ...s.status, [ticketId]: derive(merged) } }
    }),
  select: (id) => set((s) => byChoice(s, id)),
  openBeside: (id, at) =>
    set((s) => {
      const home = shownFor(s, id) ?? id
      const next = openedBeside(s, home, s.room, at)
      // Beside, not into: when it is the one at hand by that, its terminal still waits for somebody to go in.
      return { ...next, view: 'dashboard', pageOpen: false, ...(next.places.join() !== s.places.join() && { edges: [] }), ...(next.selectedId === home && (home !== s.selectedId || s.places.includes(home)) && { resting: home }) }
    }),
  openTogether: (ids) =>
    set((s) => {
      const next = openedTogether(s, homesOf(s, ids), s.room)
      // Nobody has chosen a terminal by that.
      return next.places === s.places ? s : { ...next, edges: [], view: 'dashboard', pageOpen: false, pageTurned: false, resting: next.selectedId }
    }),
  closeColumn: (id) => set((s) => ({ ...byItself(s, closed(s, id)), edges: [] })),
  nextColumn: (step) =>
    set((s) => {
      if (s.selectedId === null || !s.places.includes(s.selectedId)) return s
      // At the last one it stays there, and goes in where the keyboard only rests.
      return byChoice(s, s.places[s.places.indexOf(s.selectedId) + step] ?? s.selectedId)
    }),
  setPageOpen: (pageOpen) =>
    set((s) => {
      // Back from the watcher, the one that was active last is it again. Neither way is meant for a terminal.
      const next = !pageOpen && s.selectedId !== null && !s.places.includes(s.selectedId) && s.beside[0] !== undefined ? opened(s, s.beside[0]) : null
      return { pageOpen, pageTurned: false, ...next, resting: next ? next.selectedId : s.selectedId }
    }),
  rest: () => set((s) => ({ resting: s.selectedId })),
  setColumnEdge: (index, px, width) =>
    set((s) => {
      const count = selectColumns(s).length
      if (width <= 0 || count < 2) return s
      const at = columnEdges(count, s.edges, width, s.minColumn)
      at[index] = px
      return { edges: columnEdges(count, at.map((x) => x / width), width, s.minColumn).map((x) => x / width) }
    }),
  resetColumnEdges: () => set({ edges: [] }),
  setRoom: (room, least) => set((s) => (s.room === room && (least ?? s.minColumn) === s.minColumn ? s : { room, minColumn: least ?? s.minColumn })),
  setOut: (out, whole = []) =>
    set((s) => {
      if (same(out, s.out)) return same(whole, s.whole) ? s : { whole }
      const id = s.selectedId
      const gone = out.filter((x) => !s.out.includes(x) && s.places.includes(x))
      const next = gone.reduce<Partial<UiState>>((all, x) => ({ ...all, ...byItself(s, wentOut({ ...s, ...all }, x)), edges: [] }), {})
      if (id === null || !s.out.includes(id) || out.includes(id)) return { ...next, out, whole }
      // Its page stays as it is, with the terminal in it, and the columns wait behind it as before.
      const columns = cameBack({ ...s, ...next }, id)
      return { ...next, ...columns, out, whole, resting: id, ...(columns.beside.length > 0 && { pageOpen: true, edges: [] }) }
    }),
  setTab: (tab) => {
    writePref(TAB_KEY, tab)
    set((s) => ({ tab, ...pageChange(s, tab, s.settings) }))
  },
  setDrawerHeight: (px) => {
    const height = clampDrawerHeight(px, windowHeight())
    writePref(SIZE_KEYS.drawerHeight, String(height))
    set({ drawerHeight: height })
  },
  setSideWidth: (px, panelWidth) => {
    const width = clampSideWidth(px, panelWidth)
    writePref(SIZE_KEYS.sideWidth, String(width))
    set({ sideWidth: width })
  },
  setListWidth: (px, windowWidth) => {
    const width = clampListWidth(px, windowWidth, selectBesideList(useUi.getState()))
    writePref(SIZE_KEYS.listWidth, String(width))
    set({ listWidth: width })
  },
  resetSize: (of) => {
    writePref(SIZE_KEYS[of], null)
    set({ [of]: INITIAL_SIZE[of]() })
  },
  // The room for columns changes in the same moment, or a session would hear of two sizes.
  setSidebarHidden: (sidebarHidden) => {
    writePref(SIDEBAR_KEY, sidebarHidden ? '1' : null)
    set((s) => ({ sidebarHidden, sidebarPeek: false, room: roomNow(sidebarHidden, s.minColumn) }))
  },
  setSidebarPeek: (sidebarPeek) => set({ sidebarPeek }),
  // The terminal face is a face of the tickets view: showing it leaves Settings or Worktrees.
  setFlipView: (flipView) =>
    set((s) => {
      // There is no other face to turn to.
      if (selectIsOut(s)) return s
      return {
        pageTurned: true,
        ...(s.selectedId !== null && selectIsUnstarted(s, s.selectedId) ? openedChange(s, s.selectedId, flipView === 'terminal') : { flipView }),
        ...(flipView === 'terminal' && { view: 'dashboard' as const })
      }
    }),
  toggleFlipView: () => {
    const s = useUi.getState()
    if (s.view === 'dashboard') s.setFlipView(selectFlipFace(s) === 'terminal' ? 'dashboard' : 'terminal')
  },
  showTerminal: (ticketId) => {
    const s = useUi.getState()
    if (ticketId !== undefined) set({ ...byChoice(s, ticketId), view: 'dashboard' })
    // In a column it is in sight already, and how the user has folded it for the page stays as it is.
    if (selectIsSplit(useUi.getState())) return
    // Nor is there anything to open here for one that is in its own window.
    if (selectIsOut(useUi.getState())) return
    if (isPhone()) set({ phoneTerminalOpen: true })
    if (selectLayout(s) === 'flip') s.setFlipView('terminal')
    else s.setTerminalCollapsed(false)
  },
  markStarting: (ticketId, since = Date.now()) =>
    set((s) => ({ startingSince: { ...s.startingSince, [ticketId]: since }, startProblem: without(s.startProblem, [ticketId]) })),
  // Called on every chunk of output, so it changes nothing (and wakes no selector) unless the ticket is starting.
  clearStarting: (ticketId) => set((s) => (ticketId in s.startingSince ? { startingSince: without(s.startingSince, [ticketId]) } : s)),
  setStartProblem: (ticketId, problem) =>
    set((s) =>
      problem === null
        ? { startProblem: without(s.startProblem, [ticketId]) }
        : { startProblem: { ...s.startProblem, [ticketId]: problem }, startingSince: without(s.startingSince, [ticketId]) }
    ),
  setTerminalCollapsed: (folded) => set((s) => foldChange(s, folded)),
  setPhoneTerminalOpen: (phoneTerminalOpen) => set({ phoneTerminalOpen }),
  toggleTerminalCollapsed: () => set((s) => foldChange(s, !selectFolded(s))),
  // Settings and Worktrees are shown in the dashboard's place, so in Flip they bring that face forward, and below 900 px they
  // close the terminal, which opens by itself.
  setView: (view) => set(view === 'dashboard' ? { view } : { view, flipView: 'dashboard', phoneTerminalOpen: false }),
  openFolderPage: (folderPage) => set({ view: 'folder', folderPage }),
  closeFolderPage: () => set((s) => (s.view === 'folder' ? { view: 'dashboard' } : s)),
  setClaudeProblem: (claudeProblem) => set({ claudeProblem }),
  setClaude: ({ problem, version }) => set({ claudeProblem: problem ?? null, claudeVersion: version }),
  setJira: (jira) => set((s) => ({ jira, jiraDraft: jiraEdits(jira, s.jiraDraft) })),
  editJira: (patch) => set((s) => ({ jiraDraft: jiraEdits(s.jira, { ...s.jiraDraft, ...patch }) })),
  clearJiraDraft: (sent) =>
    set((s) => {
      const left = { ...s.jiraDraft }
      for (const key of ['site', 'email'] as const) if (!sent || left[key] === sent[key]) delete left[key]
      return { jiraDraft: jiraEdits(s.jira, left) }
    }),
  setWatcher: (watcher) => set({ watcher }),
  setTeams: (teams) => set({ teams }),
  setKeepingAwake: (keepingAwake) => set({ keepingAwake }),
  setWatcherRuns: (watcherRuns) => set({ watcherRuns }),
  setSettings: (settings) =>
    set((s) => ({ settings, settingsDraft: rebaseDraft(s, settings), ...pageChange(s, s.tab, settings) })),
  editSettings: (patch) =>
    set((s) => (s.settings ? { settingsDraft: draftOver(s.settings, { ...(s.settingsDraft ?? toForm(s.settings)), ...patch }) } : s)),
  settingsWayOver: (way, isDone) =>
    set((s) => {
      const settingsWays = s.settingsWays.filter((w) => w !== way)
      if (!isDone || !s.settings || !s.settingsDraft) return { settingsWays }
      const saved = toForm(s.settings)
      const form = way.places.reduce((f, p) => (isSameAt(f, way.typed, p) ? lay(f, saved, p) : f), s.settingsDraft)
      return { settingsWays, settingsDraft: draftOver(s.settings, form) }
    }),
  setNotices: (notices) => set((s) => (same(notices, s.notices) ? s : { notices })),
  setThemes: (themes) => set({ themes }),
  setRepoFilter: (repoFilter) => set({ repoFilter }),
  setSourceFilter: (sourceFilter) => set({ sourceFilter }),
  setOriginal: (originalId) => set({ originalId }),
  setDoneOpen: (doneOpen) => set({ doneOpen }),
  setMentionsOpen: (mentionsOpen) => set({ mentionsOpen }),
  setListView: (listView) => {
    writePref(LIST_VIEW_KEY, listView)
    set({ listView, isViewChosen: true })
  },
  // The very same list while nothing has changed: what stands where is worked out for each new one.
  setOwnFolders: (ownFolders) => set((s) => (same(ownFolders, s.ownFolders) ? s : { ownFolders })),
  setFolderOpen: (heading, open) =>
    set((s) => (heading in s.openFolders === open ? s : { openFolders: open ? { ...s.openFolders, [heading]: true } : without(s.openFolders, [heading]) }))
}))

// Tickets beside each other are there again after a restart. Before the tickets were read nothing is known of them.
useUi.subscribe((s, prev) => {
  if (!s.ticketsRead || (s.selectedId === prev.selectedId && s.beside === prev.beside && s.places === prev.places && s.edges === prev.edges)) return
  saveColumns(s)
})

type ColumnState = Columns & Pick<UiState, 'room' | 'pageOpen' | 'view'> & { whole?: string[] }
/** Columns wait behind a page. */
export const selectColumnsWait = (s: ColumnState): boolean => !selectIsSplit(s) && s.view === 'dashboard' && s.beside.length > 0 && s.room > 1
/** The tickets that stand beside each other on screen, from left to right; none while one has the page. A new list each time. */
export const selectColumns = (s: ColumnState): string[] => (s.view === 'dashboard' && !s.pageOpen ? columnsFor(s, s.room) : [])
/** Columns are on screen, in the place of the page and whatever the layout is. */
export const selectIsSplit = (s: ColumnState): boolean => selectColumns(s).length > 0
/** The ticket can be seen now: as a column, or as the one that has the page. */
export const selectOnScreen = (s: ColumnState, id: string): boolean => selectOpenTicket(s) === id || selectColumns(s).includes(id)

/** The folder whose page is open. */
export const selectFolderPage = (s: Pick<UiState, 'view' | 'folderPage'>): string | null => (s.view === 'folder' ? s.folderPage : null)

/**
 * What "Open beside each other" would do with these tickets: which ones open (`ids`, none when less than two can), and which tickets lose the place
 * that they have (`goes`), the one at hand first. That is every place that is kept, also of those that wait for a wider window, or behind the watcher
 * or a ticket in its own window. `isAtWork`: a session runs in one of them, or may.
 */
export function together(s: Pick<UiState, 'tickets' | 'merged' | 'running'> & Columns, wanted: readonly string[], room: number): { ids: string[]; goes: string[]; isAtWork: boolean } {
  const ids = fitting(s, homesOf(s, wanted), room)
  const placed = [s.selectedId, ...s.beside].filter((id): id is string => id !== null && id !== WATCHER_TICKET_ID)
  const goes = ids.length === 0 ? [] : placed.filter((id) => !ids.includes(id))
  return { ids, goes, isAtWork: goes.some((id) => s.tickets[id]?.sessionId !== undefined && selectRunning(s, id) !== false) }
}

/**
 * The ticket that is on screen: a chosen one is not behind Settings or Worktrees. Of several columns it is the active one. Of one that is out as
 * a whole there is only its place here, and nobody sees by that what is new on its page.
 */
export const selectOpenTicket = (s: Pick<UiState, 'view' | 'selectedId'> & { whole?: string[] }): string | null => (s.view === 'dashboard' && !selectIsWhole(s) ? s.selectedId : null)

/** What is not saved yet on the page of Settings. A new list each time, so ask it for one thing in a selector. */
export function selectOpenEdits({ settings, settingsDraft: draft, settingsWays: ways }: Pick<UiState, 'settings' | 'settingsDraft' | 'settingsWays'>): Place[] {
  if (!settings || (!draft && ways.length === 0)) return []
  const saved = toForm(settings)
  return openEdits(saved, draft ?? saved, ways)
}

/** Something in Settings needs the user, or it is not saved: it waits for "Save", it is not valid, or it was refused. What is only on its way does not count. */
export function selectUnsaved(s: Pick<UiState, 'settings' | 'settingsDraft' | 'settingsWays' | 'settingsSaid' | 'jiraDraft'>): boolean {
  // A refusal, also of a switch that is back or of a repo that is still there: there is no edit that would tell of it.
  if (s.jiraDraft !== null || Object.values(s.settingsSaid).some((x) => !x.ok)) return true
  const edits = selectOpenEdits(s)
  if (edits.length === 0 || !s.settings) return false
  const form = s.settingsDraft ?? toForm(s.settings)
  const errors = validate(form)
  return edits.some((p) => waits(p) || errorAt(errors, form, p) !== undefined)
}

/** Alive as far as main has told us; null while that is still unknown. */
export function selectRunning(s: Pick<UiState, 'running'>, id: string): boolean | null {
  return s.running === null ? null : s.running.includes(id)
}

/** The terminal of the ticket at hand is in a window of its own: a line says so in its place here. */
export const selectIsOut = (s: Pick<UiState, 'selectedId'> & { out?: string[] }): boolean => s.selectedId !== null && s.out?.includes(s.selectedId) === true

/** All of the ticket at hand is in a window of its own: here is its place, and nothing of its page or terminal. */
export const selectIsWhole = (s: Pick<UiState, 'selectedId'> & { whole?: string[] }): boolean => s.selectedId !== null && s.whole?.includes(s.selectedId) === true

type Unstarted = Pick<UiState, 'tickets' | 'running' | 'startingSince' | 'startProblem'>
/**
 * No Claude Code is there for the ticket, none is on its way, and none has failed to come: what the ticket says has the page, and its
 * empty terminal is folded until it is opened by hand.
 */
export function selectIsUnstarted(s: Unstarted, id: string): boolean {
  const t = s.tickets[id]
  return t !== undefined && id !== WATCHER_TICKET_ID && t.sessionId === undefined && selectRunning(s, id) !== true && !(id in s.startingSince) && !(id in s.startProblem)
}

/** The terminal is folded to its bar now, for the ticket on screen. */
export function selectFolded(s: Unstarted & ColumnState & Pick<UiState, 'terminalCollapsed' | 'openedEmpty'>): boolean {
  // In a window of its own the terminal has no bar to be folded to.
  if (selectIsSplit(s) || isOwnWindow()) return false
  // Only why a start failed is said here for a terminal that is elsewhere.
  if (selectIsOut(s)) return !(s.selectedId! in s.startProblem)
  return s.selectedId === null || !selectIsUnstarted(s, s.selectedId) ? s.terminalCollapsed : !(s.selectedId in s.openedEmpty)
}

/** Side by side with the terminal open: its column stands between the list and the page (but not below 900 px). */
export const selectHasColumn = (s: Parameters<typeof selectFolded>[0] & Pick<UiState, 'settings'>): boolean => selectLayout(s) === 'side-by-side' && !selectFolded(s) && !selectIsSplit(s)

/** The least width that what stands beside the list has to keep. A list that lies over the page takes nothing from it. */
export const selectBesideList = (s: Parameters<typeof selectHasColumn>[0] & Pick<UiState, 'minColumn' | 'sidebarHidden'>): number =>
  s.sidebarHidden ? PAGE : selectIsSplit(s) ? selectColumns(s).length * s.minColumn : selectHasColumn(s) ? PAGE_AND_COLUMN : PAGE

export type FlipState = Unstarted & ColumnState & Pick<UiState, 'openedEmpty' | 'flipView' | 'pageTurned'>
/** The face that Flip shows now, for the ticket on screen. */
export function selectFlipFace(s: FlipState): FlipView {
  if (s.view === 'folder') return 'dashboard'
  if (selectIsSplit(s)) return 'terminal'
  if (selectIsOut(s)) return s.selectedId! in s.startProblem ? 'terminal' : 'dashboard'
  if (s.pageOpen && !s.pageTurned && selectColumnsWait(s)) return 'dashboard'
  if (s.view !== 'dashboard' || s.selectedId === null || !selectIsUnstarted(s, s.selectedId)) return s.flipView
  return s.selectedId in s.openedEmpty ? 'terminal' : 'dashboard'
}

/** The ticket's terminal area is on screen, if only as its bar. Flip hides it behind the dashboard; the phone's stacked layout has no faces. */
export function selectTerminalInSight(s: FlipState & Pick<UiState, 'settings'>, id: string, phone: boolean): boolean {
  if (selectColumns(s).includes(id)) return true
  return s.selectedId === id && (phone || selectLayout(s) !== 'flip' || selectFlipFace(s) === 'terminal')
}

/**
 * The state of a ticket's own session. A started ticket whose process is gone is "ended", whatever its last event says. One that was taken over
 * and never ran here has not ended: it goes on elsewhere. What a row, a count or a heading says is that of all its sessions (`selectRowStatus`).
 */
export const selectStatus = (s: Pick<UiState, 'tickets' | 'running' | 'status'> & Partial<Pick<UiState, 'merged'>>, id: string): TicketStatus => statusOf(s, id, s.tickets[id] ?? s.merged?.[id])
function statusOf(s: Pick<UiState, 'running' | 'status'>, id: string, t: Ticket | undefined): TicketStatus {
  const known = s.status[id] ?? 'not-started'
  if (t?.sessionId === undefined || selectRunning(s, id) !== false) return known
  return isTakenOver(t) && known === 'not-started' ? known : 'ended'
}

/** The state of a row, of the sessions of all that are joined in it. What is done among them says nothing, as long as another one is not. */
export function selectRowStatus(s: Pick<UiState, 'tickets' | 'running' | 'status'>, id: string): TicketStatus {
  const row = s.tickets[id]
  if (!row || othersIn(row).length === 0) return selectStatus(s, id)
  return rowStatus(partsOf(row).filter((t) => row.done || !t.done).map((t) => statusOf(s, t.id, t)))
}

/** The ticket is done and no session of it runs. While one runs, what that does is what there is to say. */
export function selectDone(s: Pick<UiState, 'tickets' | 'running'> & Partial<Pick<UiState, 'merged'>>, id: string): boolean {
  return (s.tickets[id] ?? s.merged?.[id])?.done === true && selectRunning(s, id) !== true
}

/** Claude asks the user something in it, or in a ticket that is joined to it: what the status bar, the Dock badge and the button of a hidden sidebar count. */
export const selectNeedsYou = (s: Pick<UiState, 'tickets' | 'running' | 'status'>, id: string): boolean =>
  id !== WATCHER_TICKET_ID && id in s.tickets && !s.tickets[id]!.done && selectRowStatus(s, id) === 'needs-you'
export const selectNeedYou = (s: Pick<UiState, 'tickets' | 'running' | 'status'>): number => Object.keys(s.tickets).filter((id) => selectNeedsYou(s, id)).length

/** When the oldest question that is still open was asked; undefined when none is. */
export const waitingSince = (events: readonly TdEvent[]): number | undefined => openQuestions(events).find((q) => !q.answered)?.since

/**
 * The next ticket that needs you after `currentId`, going round (⌘⇧N): the one whose question has waited longest comes first.
 * Counted as the status bar and the Dock badge count: not done, not the watcher. Null when none needs you.
 */
export function nextNeedsYou(s: Pick<UiState, 'tickets' | 'running' | 'status' | 'events'>, currentId: string | null): string | null {
  const ids = Object.values(s.tickets)
    .filter((t) => selectNeedsYou(s, t.id))
    .map((t) => ({ id: t.id, updatedAt: t.updatedAt, since: Math.min(...partsOf(t).flatMap((x) => waitingSince(s.events[x.id] ?? []) ?? [])) }))
    .map((t) => ({ ...t, since: Number.isFinite(t.since) ? t.since : t.updatedAt }))
    .sort((a, b) => a.since - b.since || a.updatedAt - b.updatedAt || a.id.localeCompare(b.id))
    .map((t) => t.id)
  if (ids.length === 0) return null
  const i = currentId === null ? -1 : ids.indexOf(currentId)
  return ids[(i + 1) % ids.length] ?? null
}

/** True when a started ticket has no live process, so Resume applies. */
export function selectResumable(s: UiState, id: string): boolean {
  const t = s.tickets[id]
  if (t?.sessionId === undefined) return false
  const running = selectRunning(s, id)
  if (running !== null) return !running
  const status = s.status[id] ?? 'not-started'
  return status === 'ended' || status === 'not-started'
}

// Events arrive in bursts; one store update per frame keeps selectors and renders cheap.
let queue: Array<readonly [string, TdEvent]> = []
let scheduled = false
const schedule = (fn: () => void): void =>
  typeof requestAnimationFrame === 'function' ? void requestAnimationFrame(fn) : queueMicrotask(fn)

export function queueEvent(ticketId: string, e: TdEvent): void {
  queue.push([ticketId, e])
  if (scheduled) return
  scheduled = true
  schedule(() => {
    scheduled = false
    flushEvents()
  })
}

/** Takes in the events that wait for the next frame now: for what is about one of them, or in a window that draws no frames. */
export function flushEvents(): void {
  if (queue.length === 0) return
  const batch = queue
  queue = []
  useUi.getState().appendEvents(batch)
}
