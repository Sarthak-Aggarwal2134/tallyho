// An in-memory TdApi for the browser preview: demo tickets, a scripted Claude Code session and canned data.
import { slackNotice, type Notice } from '@shared/alerts'
import type { DoneFolder } from '@shared/doneFolder'
import type { TdEvent } from '@shared/events'
import { jiraCredentialsSchema, type JiraStatus } from '@shared/jira'
import type { JiraRoute } from '@shared/jiraMoves'
import type { GroupsView } from '@shared/groupCandidates'
import type { MatchView } from '@shared/matches'
import type { PutAway, SameFile } from '@shared/sameFile'
import { defaultSettings, type Settings } from '@shared/settings'
import { applySettingsPatch } from '@shared/settingsPatch'
import { nextPort } from '@shared/port'
import { CHOICE_REFUSED, FOLDER_GONE, isClaudesPlace, KEEP_WORKTREE, REFRESH_REFUSED, STILL_OPEN, type Face, type IssueForResult, type NoWorktree, type OwnPage, type OwnPageOut, type TdApi, type TestingNotes, type WatcherRun, type WatcherStatus } from '@shared/ipc'
import { commandFor, withChoice } from '@shared/modelChoice'
import { issueTitle, noteProblem, noteText, type IssueFor, type NewIssueRequest, type NewIssueResult, type NoteMark } from '@shared/newTicket'
import { ticketOf, type OutsideHit, type OutsideResult, type OutsideWay } from '@shared/outsideSearch'
import type { TicketPlan } from '@shared/plans'
import type { HeldQuestion } from '@shared/questions'
import { slackRefs } from '@shared/sameWork'
import type { EpicLook, EpicResult } from '@shared/epicTasks'
import { parseSearch } from '@shared/searchWords'
import { evenText, isPlaceIn, withMark, withoutMark, type ReplyHow, type ReplyMark, type ReplyPlace } from '@shared/slackReply'
import type { ForChat, SideChat, SideWords } from '@shared/sideChat'
import { deriveStatus, openQuestions } from '@shared/status'
import type { TeamsStatus } from '@shared/teamsStatus'
import { builtinThemeInfos } from '@shared/themes/themeInfo'
import { branchNameFor, nextManualKey, type NewTicketInput, type SlackRef, type Ticket } from '@shared/ticket'
import { todoEdits } from '@shared/forAll'
import { whereRowsStand } from '@shared/joined'
import { reopened, splitMarks, tagRefusal, tickedOff, todoFields, withMarks } from '@shared/todo'
import type { MeetingsView } from '@shared/meetings'
import { CODEX_CONNECTION } from '@shared/usage'
import { changedCountOf, DEFAULT_RELATIONS, drawImpact } from '@shared/impactGraph'
import { createDemoDoneFolders } from './demoDoneFolder'
import {
  cannedTranscript,
  line,
  sub,
  DEMO_AT_WORK,
  DEMO_CLEANUP_FAILS,
  DEMO_DETAILS_MOVE,
  DEMO_FAILING_MOVE,
  DEMO_MOVES,
  DEMO_REPO,
  DEMO_REPOS,
  DEMO_SLOW_MOVE,
  DEMO_STORY,
  DEMO_TURN_MS,
  demoArrival,
  demoNextTurn,
  demoOutsideHits,
  demoPromptPacks,
  demoPromptPreview,
  demoSessions,
  demoSlackTicket,
  demoTeamsTickets,
  demoSummary,
  demoTickets,
  demoWatcherRun,
  demoWatcherRuns,
  demoWorktrees,
  replayScript
} from './demoData'
import { draftOf, type ReviewComment, type ReviewNotes } from '@shared/review'
import { ON_TICKET } from '@shared/diff'
import { GITHUB, parsePull, parsePullNumber, shortName, WHY_GITHUB } from '@shared/pulls'
import { demoAfter, demoBody, demoLineComments, demoPull, demoPullBody, withCounts, withNames } from './demoLines'
import { DEMO_CHANGED, demoChange, demoCodeGraph, isDemoChange } from './demoChange'
import { filesOfBoard } from './demoKindsOfChange'
import { DEMO_SETUP_FAILS, demoFolder, isDemoFolder, type DemoFolder } from './demoFolders'
import { createDemoPlans, DEMO_PLAN, demoPlanEvents, demoPlanTicket } from './demoPlans'
import { createDemoQuestions, demoQuestionEvents, demoQuestionTickets, type DemoQuestions } from './demoQuestions'
import { createDemoSide, DEMO_SIDES } from './demoSide'
import { DEMO_WHYS } from './demoWhy'
import { DEMO_SHARING, demoSame } from './demoSame'
import { demoSaw } from './demoSaw'
import { DEMO_SCENES, DEMO_TESTED, demoChecks, demoFindings, demoLook, demoPlan, demoTicksOf } from './demoTesting'
import { TOUR_VERSION } from '../onboarding/tourSteps'
import { demoEpics } from './demoEpics'
import { DEMO_EPIC, demoEpicTasks, demoPageNotes, demoPageSessions, demoPageSummary, demoPageTickets } from './demoFolderPage'
import { createDemoGroups, DEMO_GROUP_SETTINGS, demoGroupTickets, type DemoGroups } from './demoGroups'
import { createDemoMatches, demoMatchTickets } from './demoMatches'
import { createDemoJoined, DEMO_BOTH, DEMO_LEAD, demoJoinedEvents, demoJoinedTickets } from './demoJoined'
import { demoWayComments, demoWayEvents, demoWayPlan, demoWaySaw, demoWayTickets, isDemoWay, WAY_ASKS, WAY_BOARD, WAY_FILES, type DemoWay } from './demoWay'
import { createDemoFolders, demoFolderTickets, demoOwnFolders } from './demoOwnFolders'
import { demoOpenSessions, demoTakenOver, demoWhyNoGit } from './demoSessions'
import { DEMO_TYPES, demoForm } from './demoIssues'
import type { BoardApi } from '@shared/board'
import { createDemoPeople, isDemoPeople, type DemoPeople } from './demoPeople'
import { createDemoBoards, DEMO_BOARDS } from './demoBoard'
import { createDemoMemory, isDemoMemory, type DemoMemory } from './demoMemory'
import { demoChoice, demoMeetings, isDemoMeetings, type DemoMeetings } from './demoMeetings'
import { demoInfo, demoSetup, isDemoSetup, type DemoSetup } from './demoSetup'
import { DEMO_BRANCH_FORMS } from './demoBranches'
import { demoAppUsage, demoUsage, isDemoUsage, type DemoUsage } from './demoUsage'

const demoStillOpen = (t: Ticket): string => `${STILL_OPEN}. Close it there, then press Resume.${isClaudesPlace(t.worktreePath ?? '') ? ` ${KEEP_WORKTREE}` : ''}`

/** The user's own message in the thread that it was written for, as main puts it there once Slack has confirmed it. */
function withOwnMessage(t: Ticket, place: ReplyPlace, text: string, at: number): Ticket {
  const ts = `${Math.floor(at / 1000)}.000000`
  const add = (ref: SlackRef): SlackRef => (isPlaceIn(ref, place) ? { ...ref, messages: [...(ref.messages ?? []), { ts, author: '', text, mine: true, ...(place.threadTs !== undefined && { threadTs: place.threadTs }) }] } : ref)
  return { ...t, ...(t.slack && { slack: add(t.slack) }), ...(t.linked && { linked: t.linked.map(add) }) }
}

export interface PreviewOptions {
  /** What the button under a Slack conversation says (`?reply=send`). A draft at first, as with most connectors. */
  replyHow?: ReplyHow
  /** Replay speed multiplier; 2 plays the script twice as fast. Default 1. */
  speed?: number
  now?: () => number
  /** The page is that of the small window with this ticket (`?popout=SHOP-214`, preview/main.tsx). */
  popout?: string
  /** With `popout`: what that window shows (`?popout=SHOP-214&face=ticket`). */
  face?: Face
  /** With `popout`: not its terminal but this page of it (`?popout=SHOP-214&page=graph`). */
  page?: OwnPage
  /** When the demo Slack message arrives in the inbox, in ms. Default 15000; 0 turns it off. */
  inboxDelayMs?: number
  /** No repos and no tickets, so the app shows its first-run welcome. */
  empty?: boolean
  /**
   * The onboarding tour has not been seen, so it starts by itself as on a first v1.1 open (`?tour=1` on the preview
   * page). By default it counts as seen: the preview is a demo, opened often (on a phone too), and the "?" button
   * replays the tour there.
   */
  tour?: boolean
  /** An older guide was seen, so the card about what is new comes. */
  news?: boolean
  /** Days of a long absence that the watcher has not read. Default none. */
  olderDays?: number
  /** Nobody has said yet what the checks may read of Slack, so the app asks. By default that is answered. */
  asks?: boolean
  /** Microsoft Teams is turned on and has brought tickets. */
  teams?: boolean
  /** The user has made folders, and has tickets in them (demoOwnFolders.ts). */
  folders?: boolean
  /** The folder of each ticket that is resumed is gone, and this is what became of it. The story's own is there. */
  folder?: DemoFolder
  /** Claude has presented a plan, in a ticket of its own: it waits, or it is closed with a comment that was not sent. */
  plan?: 'open' | 'over'
  /** More tickets whose Claude asks something: one of each kind, or two long ones (demoQuestions.ts). */
  questions?: DemoQuestions
  /** An epic with this many open tasks, and some 300 more tickets around it. */
  epic?: number
  /** An epic with this many open tickets in every state, for the page of a folder (demoFolderPage.ts). */
  folderPage?: number
  /** Tickets that are joined to one of Jira's (demoJoined.ts), which Claude has worked in already or not. */
  joined?: 'open' | 'started' | 'both' | 'beside'
  /** With `both`: what goes on in the one more to join. */
  busy?: 'works' | 'runs'
  /** The way of one ticket, as the tour tells it: new, asking, or finished (demoWay.ts). */
  way?: DemoWay
  /** Tickets that look like the same work (demoMatches.ts), and the question about them. */
  matches?: true
  /** Slack groups (demoGroups.ts): "ask", where the user has named none yet, or one that is named. */
  groups?: DemoGroups
  /** Of that epic: how many tasks Jira had when it was asked before, or that a question fails. */
  epicTasks?: number | 'fails'
  /** What the Testing tab of the finished session shows (DEMO_SCENES). */
  testing?: string
  /** What the service board shows (demoBoard.ts). */
  board?: string
  /** What stands for "What people get" in the Changes tab of the story's ticket (demoPeople.ts). Without it nobody has pressed there yet. */
  people?: DemoPeople
  /** What the picture of the change shows (demoChange.ts). */
  change?: string
  /** What Claude told of the other ways and the ideas (demoWhy.ts). */
  why?: string
  /** How the chat beside Why / Impact fares (demoSide.ts). */
  side?: string
  /** What is left of the limits (demoUsage.ts). */
  usage?: DemoUsage
  branches?: true
  /** How full Claude's memory is in the story's session (demoMemory.ts). */
  memory?: DemoMemory
  /** The meetings above the page (demoMeetings.ts). Without it there is no strip; the preview page has a day of them. */
  meetings?: DemoMeetings
  /** "nogh": the app finds no `gh`. "read": the pull request of the story was read some minutes ago. */
  pull?: 'nogh' | 'read'
  /** "sonnet": the checks run on it, and Claude only makes the calls in them. "refused": Claude Code did not take Haiku. */
  model?: 'sonnet' | 'refused'
  /** What is there of git, Claude Code and the sign-in (demoSetup.ts). */
  setup?: DemoSetup
}

/** The preview page's URL options: `?speed=2` (replay speed), `?empty=1` (the first-run welcome), `?tour=1`, `?news=1` (what is new to somebody who has seen an older guide), `?older=11` (older days that are not read), `?ask=1` (the question about Slack), `?teams=1` (Microsoft Teams turned on, with tickets), `?branches=1` (the form that was found in each repo's branch names), `?folder=listed` (Resume finds no folder: DEMO_FOLDERS has the other names), `?usage=low` (the limits: DEMO_USAGE has the names), `?meetings=ask` (the meetings: DEMO_MEETINGS has the names), `?plan=1` (Claude has a plan), `?plan=over` (one that is closed), `?questions=1` (Claude asks in more sessions, one of each kind; `long` for long ones), `?epic=200` (an epic with 200 open tasks, and some 300 more tickets), `?folderpage=12` (the page of an epic with twelve tickets of one's own, opened; `&tasks=60` with everybody's tasks, `&tasks=fails` where Jira cannot be asked), `?folders=1` (folders of one's own, with threads in them), `?matches=1` (tickets that look like the same work, and the question about them), `?way=open` (the way of one ticket as the tour tells it; `asks` and `done` for later on it), `?joined=1` (a ticket with two others joined to it, `started` for one with a session, `both` for one more with a session too, with `&busy=works` or `runs` for what goes on in it, `beside` for two that are kept), `?testing=failing` (what the Testing tab of SHOP-198 shows), `?change=40x1000` (40 changed files and 1,000 that rely on them; the other names are in demoChange.ts), `?board=worst` (the service board: demoBoard.ts has the names), `?people=list` ("What people get": demoPeople.ts has the names), `?why=old` (a summary without the other ways: demoWhy.ts has the other names), `?side=dear` (a dear first question in the chat: demoSide.ts has the other names), `?setup=claude` (what is missing of git, Claude Code and the sign-in: demoSetup.ts has the other names), `?model=sonnet` (the checks do not run on Haiku: the Watcher panel offers it; `refused` where Claude Code did not take it). */
export function previewOptionsFrom(search: string): PreviewOptions {
  const params = new URLSearchParams(search)
  const speed = Number(params.get('speed'))
  const olderDays = Number(params.get('older'))
  const epic = Number(params.get('epic'))
  const folderPage = Number(params.get('folderpage'))
  const joined = params.get('joined')
  const busy = params.get('busy')
  const epicTasks = params.get('tasks')
  const folder = params.get('folder')
  const testing = params.get('testing')
  const change = params.get('change')
  const board = params.get('board')
  const people = params.get('people')
  const why = params.get('why')
  const side = params.get('side')
  const usage = params.get('usage')
  const memory = params.get('memory')
  const meetings = params.get('meetings')
  const setup = params.get('setup')
  const model = params.get('model')
  const way = params.get('way')
  const groups = params.get('groups')
  return { ...(groups !== null && { groups: groups === 'ask' ? ('ask' as const) : ('mine' as const) }), ...(isDemoWay(way) && { way, ...(way === 'open' && { matches: true as const }) }), ...(params.get('matches') === '1' && { matches: true as const }), ...(params.get('branches') === '1' && { branches: true as const }), ...(Number.isFinite(speed) && speed > 0 && { speed }), ...(Number.isInteger(olderDays) && olderDays > 0 && { olderDays }), ...(params.get('ask') === '1' && { asks: true }), ...(isDemoUsage(usage) && { usage }), ...(isDemoMeetings(meetings) && { meetings }), ...(isDemoMemory(memory) && { memory }), ...(params.get('teams') === '1' && { teams: true }), ...(params.get('folders') === '1' && { folders: true }), ...(joined !== null && { joined: joined === 'started' || joined === 'both' || joined === 'beside' ? joined : ('open' as const) }), ...((busy === 'works' || busy === 'runs') && { busy }), ...(params.get('pull') === 'read' && { pull: 'read' as const }), ...(params.get('news') === '1' && { news: true }), ...(params.get('reply') === 'send' && { replyHow: 'send' as const }), ...(isDemoFolder(folder) && { folder }), ...(Number.isInteger(epic) && epic > 0 && { epic }), ...(Number.isInteger(folderPage) && folderPage > 0 && { folderPage }), ...(epicTasks !== null && { epicTasks: epicTasks === 'fails' ? epicTasks : Number(epicTasks) || 0 }), ...(params.get('plan') === '1' && { plan: 'open' as const }), ...(params.get('plan') === 'over' && { plan: 'over' as const }), ...(params.get('questions') === '1' && { questions: 'kinds' as const }), ...(params.get('questions') === 'long' && { questions: 'long' as const }), ...(testing !== null && DEMO_SCENES.includes(testing) && { testing }), ...(isDemoChange(change) && { change }), ...(board !== null && DEMO_BOARDS.includes(board) && { board }), ...(isDemoPeople(people) && { people }), ...(why !== null && DEMO_WHYS.includes(why) && { why }), ...(side !== null && DEMO_SIDES.includes(side) && { side }), empty: params.get('empty') === '1', tour: params.get('tour') === '1', ...(params.get('pull') === 'nogh' && { pull: 'nogh' as const }), ...(isDemoSetup(setup) && { setup }), ...((model === 'sonnet' || model === 'refused') && { model }) }
}

function emitter<A extends unknown[]>() {
  const subs = new Set<(...a: A) => void>()
  return {
    on(cb: (...a: A) => void): () => void {
      subs.add(cb)
      return () => void subs.delete(cb)
    },
    emit(...a: A): void {
      for (const cb of [...subs]) cb(...a)
    }
  }
}

interface Pane {
  text: string
  seq: number
}

/** Keeps printable characters and turns Enter and Backspace into what a terminal would echo. */
function echoOf(input: string): string {
  const plain = input.replace(/\x1b\[[0-9;]*[A-Za-z~]/g, '').replace(/\x1b./g, '')
  let out = ''
  for (const ch of plain) {
    if (ch === '\r') out += '\r\n'
    else if (ch === '\x7f') out += '\b \b'
    else if (ch >= ' ') out += ch
  }
  return out
}

/** Where the addresses of the demo's Jira issues lead. */
const DEMO_JIRA = 'example.com'

export function createPreviewApi(opts: PreviewOptions = {}): TdApi & { board: BoardApi } {
  const speed = opts.speed && opts.speed > 0 ? opts.speed : 1
  const now = opts.now ?? Date.now

  const tickets = new Map((opts.empty ? [] : [...demoTickets(now()), ...(opts.way ? demoWayTickets(opts.way, now(), DEMO_REPO) : opts.matches ? demoMatchTickets(now(), DEMO_REPO) : []), ...(opts.groups ? demoGroupTickets(now()) : []), ...(opts.teams ? demoTeamsTickets(now()) : []), ...(opts.epic ? demoEpics(opts.epic, now()) : []), ...(opts.folderPage ? demoPageTickets(opts.folderPage, now(), DEMO_REPO) : []), ...(opts.folders ? demoFolderTickets(now()) : []), ...(opts.joined ? demoJoinedTickets(now(), DEMO_REPO, opts.joined !== 'open', opts.joined === 'both' || opts.joined === 'beside', opts.joined === 'beside') : []), ...(opts.plan ? [demoPlanTicket(now(), DEMO_REPO)] : []), ...(opts.questions ? demoQuestionTickets(opts.questions, now(), DEMO_REPO) : [])]).map((t) => [t.id, t]))
  // As a start gives it, in the order of the list.
  for (const t of tickets.values()) if (t.sessionId !== undefined) t.port = nextPort([...tickets.values()].flatMap((x) => x.port ?? []))
  const events = new Map<string, TdEvent[]>()
  const panes = new Map<string, Pane>()
  const running = new Set<string>()
  /** Bumped to cancel a ticket's pending replay steps. */
  const runs = new Map<string, number>()
  let settings: Settings = {
    ...defaultSettings,
    repos: opts.empty ? [] : DEMO_REPOS,
    onboarding: { tourSeen: opts.tour ? 0 : opts.news ? 1 : TOUR_VERSION },
    ...(!opts.asks && { slackScope: 'all' }),
    ...(opts.teams && { teamsEnabled: true }),
    ...(opts.groups === 'mine' && DEMO_GROUP_SETTINGS),
    watcherModel: opts.model === 'sonnet' ? 'sonnet' : 'haiku'
  }
  // The watcher has no terminal (R21): its tab is the status and this log.
  let watcherRuns: WatcherRun[] = demoWatcherRuns(now()).map((r) => ({ ...r, way: { slack: 'courier', jira: 'courier' }, ...(opts.model === 'refused' && { refusedModel: 'haiku' }) }))
  const waiting: WatcherStatus = { state: 'idle', asks: true, message: 'Waiting for your answer: may the checks read your Slack?' }
  let watcherStatus: WatcherStatus = opts.asks ? waiting : { state: 'idle', ...(!opts.empty && { lastCheckAt: now() - 4 * 60_000, lastJiraSyncAt: now() - 4 * 60_000 }), nextCheckAt: now() + 16 * 60_000, ...(opts.olderDays && { older: { days: opts.olderDays, isNew: true } }) }

  const changed = emitter<[Ticket]>()
  const data = emitter<[string, string, number]>()
  const runningChanged = emitter<[string[]]>()
  const event = emitter<[string, TdEvent]>()
  const notice = emitter<[string, string]>()
  const notices = emitter<[Notice[], boolean]>()
  const teamsOn: TeamsStatus = { state: 'idle', last: 'part', message: 'Teams answered: Request timed out', lastReadAt: now() - 70 * 60_000, nextCheckAt: now() + 50 * 60_000 }
  let teamsStatus: TeamsStatus = opts.teams ? teamsOn : { state: 'off' }
  const teams = emitter<[TeamsStatus]>()
  const setTeams = (next: TeamsStatus): void => {
    teamsStatus = next
    teams.emit(next)
  }
  const watcher = emitter<[WatcherStatus]>()
  const watcherLog = emitter<[WatcherRun[]]>()
  const selectTicket = emitter<[string, { terminal?: boolean }?]>()
  const jiraStatus = emitter<[JiraStatus]>()
  // Preview only: no token is kept or sent anywhere; "saving" just remembers the site and email.
  let jira: JiraStatus = { configured: false }
  const setJira = (next: JiraStatus): void => {
    jira = next
    jiraStatus.emit(next)
  }

  const need = (id: string): Ticket => {
    const t = tickets.get(id)
    if (!t) throw new Error(`No ticket ${id}`)
    return t
  }
  const save = (t: Ticket): Ticket => {
    const isOther = tickets.get(t.id)?.done !== t.done
    tickets.set(t.id, t)
    changed.emit(t)
    matches.heard()
    if (isOther && !t.done) doneFolders.opened(t.id)
    if (isOther && DEMO_SHARING.includes(t.id)) for (const id of DEMO_SHARING) sameChanged.emit(sameOf(id))
    return t
  }
  /** The ticket with all that stand in its row, the lead first. */
  const joinedWith = (id: string): Ticket[] => {
    const all = [...tickets.values()]
    const { rowOf, othersOf } = whereRowsStand(all)
    const lead = need(rowOf.get(id) ?? id)
    return [lead, ...(othersOf.get(lead.id) ?? [])]
  }
  const groupsChanged = emitter<[GroupsView]>()
  const settingsSaved = emitter<[Settings]>()
  const groups = createDemoGroups({
    isOn: opts.groups !== undefined,
    all: () => [...tickets.values()],
    save: (t) => void save(t),
    settings: () => settings,
    saveSettings: (s) => {
      settings = s
      settingsSaved.emit(s)
    },
    now,
    emit: groupsChanged.emit
  })
  const matchesChanged = emitter<[MatchView]>()
  const matches = createDemoMatches({ isOn: opts.matches === true, all: () => [...tickets.values()], isEnabled: () => settings.findMatches, now, emit: matchesChanged.emit })
  const joined = createDemoJoined({ all: () => [...tickets.values()], save, isRunning: (id) => running.has(id), end: (id) => setRunning(id, false), onSeparated: matches.separated, ...(opts.busy && { busy: opts.busy }) })
  /** The ticket as the issue that Jira has made for it. */
  const madeBy = ({ jiraNew, ...t }: Ticket): Ticket => save({ ...t, source: 'jira', key: `${jiraNew?.key}-300`, url: `https://${jiraNew?.site}/browse/${jiraNew?.key}-300`, sourceStatus: 'To Do', ...(jiraNew?.for !== undefined && { madeFor: jiraNew.for }) })
  const looked = new Set<string>()
  const demoIssue = async (r: NewIssueRequest, madeFor?: string): Promise<NewIssueResult> => {
    await wait(3000)
    if (r.title.includes('fails')) return { ok: false, reason: 'Jira did not take it: Components: "Checkout" is archived.' }
    const made = await create({ title: issueTitle(r.title), ...(r.description.trim() !== '' && { description: r.description.trim() }), ...(r.todo && { todo: true }) })
    const mark = { ...r.project, title: made.title, at: now(), isOpen: true as const, ...(madeFor !== undefined && { for: madeFor }) }
    if (r.title.includes('lost')) return { ok: false, reason: 'Jira may have made it. Claude Code did not answer in time.', ticket: save({ ...made, jiraNew: { ...mark, ...(r.title.includes('two') && { maybe: [`${r.project.key}-301`, `${r.project.key}-302`] }) } }) }
    return { ok: true, ticket: madeBy({ ...made, jiraNew: mark }) }
  }
  const { join: joinDemo } = joined
  const joinWith = async (end: NewIssueResult, { ticketId, leads }: IssueFor): Promise<IssueForResult> => (end.ok ? { ...end, joined: await joinDemo(ticketId, end.ticket.id, leads ?? end.ticket.id) } : end)
  const folders = createDemoFolders({ first: opts.folders ? demoOwnFolders(now()) : [], ticket: need, save, now })
  if (opts.groups === 'mine') groups.settingsSaved()
  const paneFor = (t: Ticket): Pane => {
    let p = panes.get(t.id)
    if (!p) {
      p = { text: cannedTranscript(t), seq: 0 }
      panes.set(t.id, p)
    }
    return p
  }
  const output = (id: string, chunk: string): void => {
    const p = panes.get(id)
    if (!p) return
    p.text += chunk
    p.seq += 1
    data.emit(id, chunk, p.seq)
  }
  const setRunning = (id: string, alive: boolean): void => {
    if (running.has(id) === alive) return
    if (alive) running.add(id)
    else running.delete(id)
    runningChanged.emit([...running])
  }
  let meetingScene: DemoMeetings = opts.meetings ?? 'off'
  /** So that its meetings stay where they are while the page is open. */
  const meetingsSince = now()
  const meetingsChanged = emitter<[MeetingsView]>()
  const meetingsNow = (): MeetingsView => demoMeetings(meetingScene, meetingsSince, settings.meetingCalendarsOff)
  const setMeetings = (scene: DemoMeetings): void => {
    meetingScene = scene
    meetingsChanged.emit(meetingsNow())
  }
  const scene = opts.testing ?? DEMO_SCENES[0]!
  /** The one ticket of the tour, once Claude has finished with it. */
  const isWay = (id: string): boolean => opts.way === 'done' && id === DEMO_LEAD
  let demoTicks = demoTicksOf(scene, now())
  const demoNotes = (): TestingNotes => ({ plan: demoPlan(scene, now()), ticks: demoTicks, findings: scene === 'none' ? null : demoFindings(now()) })
  // The question about matches waits for whatever Claude asks.
  for (const s of opts.empty ? [] : demoSessions(now()).filter((x) => !opts.matches || openQuestions(x.events).length === 0)) {
    events.set(s.ticketId, s.ticketId === DEMO_TESTED ? [...s.events, ...demoChecks(scene, now(), s.events[0]!.sessionId)] : s.events)
    paneFor(need(s.ticketId)).text += `\r\n${s.out}`
    running.add(s.ticketId)
  }
  if (opts.way && opts.way !== 'open') {
    const its = opts.way === 'asks' ? line(`Bash(${WAY_ASKS})`) + sub('Do you want to proceed?') : line('Update(src/refunds/findCard.ts)') + line('Bash(npx vitest run tests/refunds)') + sub('17 passed') + line('Refunds of printed cards work now.')
    events.set(DEMO_LEAD, demoWayEvents(opts.way, now()))
    paneFor(need(DEMO_LEAD)).text += `\r\n${its}`
    running.add(DEMO_LEAD)
  }
  const hasBoth = opts.joined === 'both' || opts.joined === 'beside'
  if (hasBoth) {
    events.set(DEMO_BOTH, demoJoinedEvents(now(), true))
    paneFor(need(DEMO_BOTH))
    running.add(DEMO_BOTH)
  }
  if (opts.joined === 'started' || hasBoth) {
    events.set(DEMO_LEAD, demoJoinedEvents(now()))
    paneFor(need(DEMO_LEAD))
    running.add(DEMO_LEAD)
  }
  for (const s of opts.folderPage ? demoPageSessions(opts.folderPage, now()) : []) {
    events.set(s.ticketId, s.events)
    paneFor(need(s.ticketId))
    if (s.isRunning) running.add(s.ticketId)
  }
  if (opts.plan && !opts.empty) {
    events.set(DEMO_PLAN, demoPlanEvents(now(), opts.plan === 'over'))
    paneFor(need(DEMO_PLAN)).text += "\r\nHere is Claude's plan. Would you like to proceed?\r\n"
    running.add(DEMO_PLAN)
  }
  if (opts.questions && !opts.empty) {
    for (const [id, list] of Object.entries(demoQuestionEvents(opts.questions, now()))) {
      events.set(id, list)
      paneFor(need(id)).text += '\r\nDo you want to proceed? This demo goes no further here.\r\n'
      running.add(id)
    }
  }
  let out: string[] = []
  let whole: string[] = []
  let faces = 0
  const outChanged = emitter<[string[], string[]]>()
  const setOut = (next: string[], nextWhole = whole): void => outChanged.emit((out = next), (whole = nextWhole.filter((x) => next.includes(x))))
  let pagesOut: OwnPageOut[] = []
  const pagesChanged = emitter<[OwnPageOut[]]>()
  const isChatOut = (id: string): boolean => pagesOut.some((p) => p.ticketId === id && p.page === 'side')
  /** What was typed in a chat before it went out. */
  const forChat: Array<{ id: string; what: ForChat }> = []
  let given = 0
  const doneChanged = emitter<[string, DoneFolder | null]>()
  const doneFolders = createDemoDoneFolders({
    need,
    save,
    reopen: (id) => save(reopened(need(id), now())),
    choice: () => settings.doneFolder,
    cleanup: (t) => settings.repos.find((r) => r.path === t.repoPath)?.cleanupCommand?.trim() || undefined,
    health: async (t) => demoWorktrees(t.repoPath ?? DEMO_REPO, now()).find((w) => w.ticketId === t.id)?.health,
    emit: doneChanged.emit
  })
  const sameChanged = emitter<[SameFile]>()
  const putAway = new Map<string, PutAway[]>()
  const sameOf = (id: string): SameFile => demoSame(id, putAway, (x) => tickets.get(x)?.done === false)
  /** The files that were ticked in the Changes tab. */
  const viewed = new Set<string>()
  let pullReadAt = opts.pull === 'read' ? now() - 12 * 60_000 : undefined
  const lineComments = new Map<string, ReviewComment[]>(opts.empty ? [] : [[DEMO_STORY, demoLineComments(now())], ...(opts.way === 'done' ? [[DEMO_LEAD, demoWayComments(now())] as const] : [])])
  const notesChanged = emitter<[ReviewNotes]>()
  const reviewTexts: Record<string, string> = {}
  let demoReviews: ReviewNotes['reviews'] = []
  const notesOf = (ticketId: string): ReviewNotes => ({ ticketId, comments: lineComments.get(ticketId) ?? [], texts: { ...reviewTexts }, reviews: demoReviews })
  const setLineComments = (ticketId: string, comments: ReviewComment[]): void => {
    lineComments.set(ticketId, comments)
    notesChanged.emit(notesOf(ticketId))
  }
  const planChanged = emitter<[TicketPlan]>()
  const demoPlans = createDemoPlans({ plan: opts.empty ? undefined : opts.plan, now, type: (text) => output(DEMO_PLAN, text.replaceAll('\n', '\r\n')), emit: planChanged.emit, happen: (e) => happen(DEMO_PLAN, e) })
  const questionsChanged = emitter<[string, HeldQuestion[]]>()
  const demoQuestions = createDemoQuestions({ running: () => [...running].map((id) => [id, events.get(id) ?? []]), now, happen: (id, e) => happen(id, e), later: (run, ms) => void setTimeout(run, ms / speed) })
  const sideChanged = emitter<[SideChat]>()
  const sideWords = emitter<[SideWords]>()
  const demoSide = createDemoSide({
    scene: opts.side,
    now,
    speed,
    hasTalk: (id) => (events.get(id) ?? []).length > 0 || tickets.get(id)?.sessionId !== undefined,
    emit: sideChanged.emit,
    emitWords: sideWords.emit,
    type: (id, text) => output(id, `\r\n> ${text.replaceAll('\n', '\r\n')}`)
  })
  /** One more than the highest in use, as main counts them. */
  const nextSlackNumber = (): number => 1 + Math.max(0, ...[...tickets.keys()].map((id) => Number(/^SLACK-(\d+)$/.exec(id)?.[1] ?? 0)))

  /** Main decides what is told, and the preview has no main: a page that can be seen is in front here. */
  const tell = (n: Notice): void => notices.emit([n], document.visibilityState !== 'hidden')
  /** What main would tell of the scripted session: its one question, and the end of its work. */
  const tellOf = (ticketId: string, e: TdEvent): void => {
    if (e.kind === 'permission-request') tell({ ticketId, kind: 'needs-you' })
    else if (e.kind === 'turn-stop' && e.backgroundTasks.length === 0) tell({ ticketId, kind: 'finished' })
  }

  const happen = (id: string, e: TdEvent): void => {
    const list = events.get(id) ?? []
    list.push(e)
    events.set(id, list)
    event.emit(id, e)
    if (['permission-request', 'question-answered', 'tool-start', 'tool-end', 'turn-stop', 'interrupt'].includes(e.kind)) questionsChanged.emit(id, demoQuestions.heldOf(id))
  }

  /** setTimeout chain: each step waits its gap to the previous one, divided by `speed`. */
  function play(t: Ticket): void {
    const token = (runs.get(t.id) ?? 0) + 1
    runs.set(t.id, token)
    const steps = replayScript(t)
    let prev = 0
    const next = (i: number): void => {
      const step = steps[i]
      if (!step) return
      setTimeout(() => {
        if (runs.get(t.id) !== token) return
        prev = step.at
        if (step.event) {
          const e: TdEvent = { ...step.event, at: now() }
          happen(t.id, e)
          tellOf(t.id, e)
        }
        if (step.out) output(t.id, step.out)
        next(i + 1)
      }, Math.max(0, (step.at - prev) / speed))
    }
    next(0)
  }

  function begin(id: string): Ticket {
    const t = need(id)
    const live = { ...(t.sessionId === undefined ? { ...t, sessionId: `preview-session-${id}`, updatedAt: now() } : t), port: t.port ?? nextPort([...tickets.values()].flatMap((x) => x.port ?? [])), done: false }
    save(live)
    paneFor(live)
    if (running.has(id)) return live
    // A new run starts from a clean history, as a fresh session would.
    events.set(id, [])
    setRunning(id, true)
    play(live)
    return live
  }

  /** Through Claude Code until a token is saved, for all Jira tickets alike. */
  const jiraRoute = (id: string): JiraRoute =>
    need(id).source === 'jira' ? { ok: true, via: jira.configured ? 'api' : 'claude' } : { ok: false, reason: 'Only a Jira ticket has a status in Jira' }
  const { replyHow = 'draft' } = opts
  const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms / speed))

  const setWatcher = (next: WatcherStatus): void => {
    // In the demo each check reads both, and the older days stay until somebody answers.
    const { older } = watcherStatus
    watcherStatus = { ...(older && { older }), ...next, ...(next.lastCheckAt !== undefined && { lastJiraSyncAt: next.lastCheckAt }) }
    watcher.emit(watcherStatus)
  }
  /** Changes the older days alone. */
  const setOlder = (older: WatcherStatus['older']): void => {
    const others = { ...watcherStatus }
    delete others.older
    watcherStatus = { ...others, ...(older && { older }) }
    watcher.emit(watcherStatus)
  }
  /** One day of them after the other, until somebody leaves them. */
  function readOlder(day: number, of: number): void {
    if (day > of) return setOlder(undefined)
    setOlder({ days: of - day + 1, reading: { day, of } })
    setTimeout(() => watcherStatus.older?.reading && readOlder(day + 1, of), 2000 / speed)
  }
  /** Adds a run, or replaces the one with the same id; newest first, like the app's log. */
  const recordRun = (run: WatcherRun): void => {
    watcherRuns = watcherRuns.some((r) => r.id === run.id) ? watcherRuns.map((r) => (r.id === run.id ? run : r)) : [run, ...watcherRuns].slice(0, 20)
    watcherLog.emit([...watcherRuns])
  }
  let demoRunNo = 0

  const takeTurns = (): void =>
    void setTimeout(() => {
      if (running.has(DEMO_AT_WORK)) for (const e of demoNextTurn(now())) happen(DEMO_AT_WORK, e)
      takeTurns()
    }, DEMO_TURN_MS / speed)
  if (!opts.empty) takeTurns()

  // A demo Slack message turns up a little after load, so the phone preview shows the inbox working.
  const inboxDelay = opts.inboxDelayMs ?? 15_000
  if (inboxDelay > 0) {
    setTimeout(() => {
      const at = now()
      const t = save(demoArrival(nextSlackNumber(), at))
      tell({ ticketId: t.id, kind: 'new', ...slackNotice(t) })
      recordRun(demoWatcherRun(`preview-run-${++demoRunNo}`, at, true))
      setWatcher({ state: 'idle', lastCheckAt: at, nextCheckAt: at + 20 * 60_000 })
    }, inboxDelay / speed)
  }

  /** Ends the search that runs. */
  let stopSearch: (() => void) | undefined
  let outsideHits: OutsideHit[] = []
  let epicFound: EpicLook | null = null
  let epicAsked: { key: string; over: Promise<unknown> } | undefined
  const findEpic = (count: number): EpicLook => ({ at: now(), site: DEMO_JIRA, tasks: demoEpicTasks(count, Math.min(count, opts.folderPage ?? 0, 6), now()), unread: 0, hasMore: false })
  if (typeof opts.epicTasks === 'number') epicFound = findEpic(opts.epicTasks)
  const searchWay = (via: 'api' | 'claude', site?: string): OutsideWay => (stopSearch ? { ok: false, reason: 'Another search is running.' } : { ok: true, via, ...(site !== undefined && { site }) })

  /** With `folder`: the tickets whose setup command failed, and whether anything has changed since the look. */
  const setupsFailed = new Set<string>()
  let hasChanged = false

  /** What was read of the invented Jira, which takes a while only the first time. */
  let issuesRead = false
  const formsRead = new Map<string, number>()

  /** Sessions that were taken over and are open in their own terminal still. */
  const openElsewhere = new Set<string>()
  const noWorktree = (t: Ticket): NoWorktree => {
    const why = demoWhyNoGit(t)
    return { kind: 'empty', reason: 'no-worktree', ...(why !== undefined && { why }) }
  }

  const create = async (i: NewTicketInput): Promise<Ticket> => {
    const key = i.key ?? nextManualKey([...tickets.values()])
    const at = now()
    const t: Ticket = { id: key, source: 'manual', key, title: i.title, createdAt: at, updatedAt: at, done: false }
    if (i.description !== undefined) t.description = i.description
    if (i.repoPath !== undefined) t.repoPath = i.repoPath
    if (i.todo) t.todo = { at }
    return save(t)
  }

  return {
    tickets: {
      list: async () => [...tickets.values()].map((t) => ({ ...t })),
      create,
      addTodo: async (text) => create({ ...todoFields(text), todo: true }),
      notForMe: async (id) => {
        const t = need(id)
        save({ ...t, ...(t.slack && { slack: { ...t.slack, notForMe: true } }) })
        return need(id)
      },
      setTodo: async (id, on, messageTs) => {
        for (const { id: its, edit } of todoEdits(joinedWith(id), on, now(), messageTs)) {
          const refusal = tagRefusal(need(its), on, messageTs)
          if (refusal !== undefined) throw new Error(refusal)
          save(edit(need(its)))
        }
        return need(id)
      },
      start: async (id, o) => {
        const t = need(id)
        const repo = o.repoPath ?? t.repoPath ?? DEMO_REPO
        const branch = o.branch ?? branchNameFor(t, { inOwnFolder: t.worktreePath === `${repo}/.claude/worktrees/${t.key}` })
        save({
          ...t,
          repoPath: repo,
          startMode: o.mode,
          branch: o.mode === 'no-copy' ? undefined : branch,
          worktreePath: o.mode === 'no-copy' ? repo : `${repo}/.claude/worktrees/${t.key}`,
          port: t.port ?? nextPort([...tickets.values()].flatMap((x) => x.port ?? [])),
          model: o.model,
          effort: o.effort,
          plansFirst: o.plan,
          updatedAt: now()
        })
        return begin(id)
      },
      resume: async (id) => {
        if (openElsewhere.delete(id)) throw new Error(demoStillOpen(need(id)))
        if (opts.folder === undefined || id === DEMO_STORY) return begin(id)
        await wait(400)
        if (setupsFailed.has(id)) throw new Error(DEMO_SETUP_FAILS)
        throw new Error(`${FOLDER_GONE}: ${need(id).worktreePath}`)
      },
      portOpen: async (id) => id === DEMO_STORY,
      openPort: async (id) => notice.emit(id, `Preview mode: localhost:${need(id).port} would open in your browser.`),
      lookAtFolder: async (id) => {
        if (opts.folder === undefined) throw new Error('Preview mode: every folder is there.')
        return demoFolder(opts.folder, need(id), now(), hasChanged)
      },
      restore: async (id) => {
        await wait(400)
        if (opts.folder === 'changed' && !hasChanged) {
          hasChanged = true
          return { ok: false, folder: demoFolder('changed', need(id), now(), true) }
        }
        if (opts.folder === 'setup') {
          setupsFailed.add(id)
          throw new Error(DEMO_SETUP_FAILS)
        }
        return { ok: true, ticket: await begin(id) }
      },
      choose: async (id, change) => {
        const draft = running.has(id) ? commandFor(change) : undefined
        if (draft !== undefined && deriveStatus(events.get(id) ?? []) === 'needs-you') return { ok: false, reason: CHOICE_REFUSED.question }
        if (draft !== undefined) output(id, draft)
        return { ok: true, ticket: save(withChoice(need(id), change)), ...(draft !== undefined && { draft }) }
      },
      markDone: async (id, leavesFolder) => {
        runs.set(id, (runs.get(id) ?? 0) + 1)
        setRunning(id, false)
        for (const other of joinedWith(id).filter((x) => x.id !== id)) save({ ...tickedOff(other), done: true, updatedAt: now() })
        const t = save({ ...tickedOff(need(id)), done: true, updatedAt: now() })
        notice.emit(id, 'Preview mode: marked done here only, nothing was saved.')
        if (!leavesFolder) doneFolders.marked(id)
        return t
      },
      reopen: (id) => {
        for (const other of joinedWith(id).filter((x) => x.id !== id)) save(reopened(other, now()))
        return doneFolders.api.undo(id)
      },
      // Only the attached ones: no direct message of the demo has a thread in it.
      splitThread: async (id, channelId, threadTs) => {
        const host = need(id)
        const thread = host.linked?.find((x) => x.channelId === channelId && x.threadTs === threadTs)
        if (!thread) return { refused: 'That thread is not in this ticket any more.' }
        const at = now()
        const { gone, stays } = splitMarks(host, (ts) => thread.messages!.some((m) => m.ts === ts), at)
        const own = save(demoSlackTicket(nextSlackNumber(), thread, at, { ownTicket: true, ...gone }))
        const rest: Ticket = { ...withMarks(host, stays), linked: host.linked?.filter((x) => x !== thread), updatedAt: at }
        if (rest.linked?.length === 0) delete rest.linked
        save(rest)
        return own
      },
      onChanged: changed.on,
      // Nothing fails to start in the preview.
      starting: async () => ({}),
      onStarting: () => () => undefined,
      onStartFailed: () => () => undefined
    },
    terminal: {
      write: (id, d) => {
        const echo = echoOf(d)
        if (echo) output(id, echo)
      },
      resize: () => undefined,
      lastScreen: () => undefined,
      scrollback: async (id) => {
        const p = panes.get(id)
        return p ? { text: p.text, seq: p.seq } : { text: '', seq: 0 }
      },
      onData: data.on,
      // The page of the preview has every terminal itself.
      onBegun: () => () => undefined,
      running: async () => [...running],
      prefillPending: async () => false,
      whenUp: async () => (await wait(1200), true),
      // A web page has no files on this Mac to give a path of.
      pasteImage: async () => ({ ok: false, reason: 'Preview mode: nothing was added.' }),
      onDisk: () => false,
      dropFiles: async () => ({ ok: false, reason: 'Preview mode: nothing was added.' }),
      onRunningChanged: runningChanged.on
    },
    events: {
      read: async (id) => [...(events.get(id) ?? [])],
      onEvent: event.on
    },
    summary: {
      read: async (id) => (id === DEMO_STORY ? demoSummary(now(), opts.change, opts.why) : demoPageSummary(id, now())),
      requestRefresh: async (id) => {
        if (deriveStatus(events.get(id) ?? []) === 'needs-you') throw new Error(REFRESH_REFUSED.question)
      }
    },
    plans: { ...demoPlans, onChanged: planChanged.on },
    questions: { list: demoQuestions.list, allowOnce: demoQuestions.allowOnce, sayNo: demoQuestions.sayNo, onChanged: questionsChanged.on },
    side: {
      ...demoSide,
      onChanged: sideChanged.on,
      onWords: sideWords.on,
      take: async (id) => (isChatOut(id) ? [] : forChat.splice(0).flatMap((w) => (w.id === id ? [w.what] : (forChat.push(w), [])))),
      onWaiting: () => () => undefined,
      waiting: async () => [],
      // There is no window that could ask: a question that was pressed is gone, and words come back with the chat.
      give: async (id, what) => void (what.question === undefined && forChat.push({ id, what: { ...what, n: ++given } })),
      keep: () => undefined
    },
    testing: {
      saw: async (id) => isWay(id) ? demoWaySaw(now()) : demoSaw(id, scene, now(), () => pullReadAt),
      look: async (id) => (id === DEMO_TESTED || isWay(id) ? demoLook(scene, now()) : { at: now(), problem: 'failed' }),
      read: async (id) => isWay(id) ? { plan: demoWayPlan(now()), ticks: [], findings: null } : (id === DEMO_TESTED ? demoNotes() : demoPageNotes(id, now())),
      tick: async (_id, key, on) => {
        demoTicks = [...demoTicks.filter((t) => t.key !== key), ...(on ? [{ key, at: now(), tree: demoLook(scene, now()).tree! }] : [])]
        return demoNotes()
      },
      askRuns: async () => undefined,
      askTestPlan: async () => undefined,
      copyCommand: async () => ({ refused: 'Preview mode: nothing was copied.' })
    },
    jira: {
      route: async (id) => jiraRoute(id),
      moves: async (id) => {
        const way = jiraRoute(id)
        if (!way.ok) return way
        await wait(way.via === 'claude' ? 2500 : 300)
        return { ok: true, via: way.via, current: need(id).sourceStatus ?? 'Unknown', moves: DEMO_MOVES }
      },
      move: async (id, moveId) => {
        const move = DEMO_MOVES.find((m) => m.id === moveId)
        if (!move) return { ok: false, reason: 'This change is not in the list any more. Open the list again.' }
        await wait(moveId === DEMO_SLOW_MOVE ? 8000 : 2000)
        if (moveId === DEMO_FAILING_MOVE) return { ok: false, reason: 'Jira refused the change: Only the reviewer can reopen this issue.' }
        if (moveId === DEMO_DETAILS_MOVE) return { ok: false, reason: 'Jira needs more details for this change: Design owner is required.', opensJira: true }
        return { ok: true, ticket: save({ ...need(id), sourceStatus: move.to, updatedAt: now() }) }
      },
      check: async (id) => {
        await wait(3000)
        return { ok: true, ticket: need(id) }
      }
    },
    // It makes drafts, as with a connector that may not send. "lost" gets no answer, and "fails" fails.
    slackReply: {
      way: async () => ({ ok: true, how: replyHow }),
      sendReply: async (id, { place, text: typed, how }) => {
        const text = evenText(typed)
        await wait(2500)
        if (text.includes('fails')) return { ok: false, reason: 'A draft already waits in this conversation. Send or delete it in Slack first.' }
        const at = now()
        const after = slackRefs(need(id)).flatMap((ref) => ref.messages ?? []).map((m) => m.ts).sort().at(-1) ?? ''
        const mark: ReplyMark = { ...place, at, after, how, text }
        if (text.includes('lost')) return { ok: false, isUnsure: true, reason: 'It may have gone through. Look in Slack.', ticket: save(withMark(need(id), { ...mark, isOpen: true })) }
        return { ok: true, how, ticket: save(how === 'draft' ? withMark(need(id), mark) : withOwnMessage(need(id), place, text, at)) }
      },
      forget: async (place) => {
        for (const t of [...tickets.values()]) if (t.replies) save(withoutMark(t, place))
      },
      going: async () => ({ all: [], n: 0 }),
      onGoing: () => () => undefined,
      onOver: () => () => undefined
    },
    // The note with "fails" is refused, and one with "lost" gets no answer.
    newTicket: {
      sessions: async () => {
        await wait(700)
        return { ok: true, sessions: demoOpenSessions(now(), tickets.values()), isWhole: true }
      },
      takeOver: async (sessionId) => {
        const its = demoTakenOver(sessionId, now())
        if (!its) return { ok: false, reason: 'That session is not in the list any more. Look again.' }
        const { title, ...marks } = its
        const made = await create({ title })
        // The first Resume finds it still open, and the next one closed.
        openElsewhere.add(made.id)
        const ticket = save({ ...made, ...marks })
        return { ok: true, ticket, says: demoStillOpen(ticket) }
      },
      noteWay: async () => ({ ok: true, how: replyHow }),
      prepareNote: async () => {
        await wait(1500)
        return { ok: true, how: replyHow }
      },
      createWithNote: async ({ title, key, description, todo, how }) => {
        const problem = noteProblem(title, description)
        if (problem !== undefined) return { ok: false, reason: problem }
        const text = noteText(title, description)
        const made = await create({ title, ...(key !== undefined && { key }), ...(description !== undefined && { description }), ...(todo && { todo: true }) })
        const mark: NoteMark = { at: now(), how, text }
        await wait(2500)
        save({ ...need(made.id), note: { ...mark, isOpen: true } })
        if (text.includes('lost')) return { ok: true, ticket: need(made.id) }
        const end = text.includes('fails') ? { failed: 'A draft to yourself already waits in Slack, and Slack keeps only one. Send or delete it there first.' } : { channelId: 'D0EXAMPLE5', url: 'https://example.slack.com/archives/D0EXAMPLE5' }
        return { ok: true, ticket: save({ ...need(made.id), note: { ...mark, ...end } }) }
      },
      noteRead: async (id) => {
        const t = need(id)
        return t.note ? save({ ...t, note: { ...t.note, isRead: true } }) : t
      },
      issueWay: async () => ({ ok: true, via: jira.configured ? 'api' : 'claude', projects: [{ site: DEMO_JIRA, key: 'SHOP' }, { site: DEMO_JIRA, key: 'PAY' }] }),
      issueTypes: async (_project, again) => {
        await wait(again || !issuesRead ? 2500 : 50)
        issuesRead = true
        return { ok: true, types: DEMO_TYPES, readAt: 1 }
      },
      issueForm: async (project, typeId, again) => {
        const id = `${project.key} ${typeId}`
        await wait(again || !formsRead.has(id) ? 3500 : 50)
        if (again || !formsRead.has(id)) formsRead.set(id, now())
        const form = demoForm(typeId, formsRead.get(id)!)
        return form ? { ok: true, form } : { ok: false, reason: 'Jira does not have this type in the project any more. Press "Read again".' }
      },
      createIssue: (r) => demoIssue(r),
      // As main does it: the issue, and then the join of both.
      createIssueFor: async (r, it) => joinWith(await demoIssue(r, it.ticketId), it),
      // The first look finds nothing, the next one has it.
      lookForIssueFor: async (it) => {
        await wait(2500)
        const all = [...tickets.values()]
        const waits = all.find((t) => t.jiraNew?.for === it.ticketId)
        if (!waits) {
          const made = all.find((t) => t.madeFor === it.ticketId)
          return made ? joinWith({ ok: true, ticket: made }, it) : { ok: false, reason: 'No ticket waits for an issue any more.' }
        }
        if (looked.has(waits.id)) return joinWith({ ok: true, ticket: madeBy(waits) }, it)
        looked.add(waits.id)
        return { ok: false, reason: 'The app has looked in Jira and does not find it. Its search can lag behind.', ticket: waits }
      },
      lookForIssue: async (id) => {
        await wait(3000)
        return { ok: false, reason: 'The app has looked in Jira and does not find it. Its search can lag behind.', ticket: need(id) }
      },
      takeIssue: async (id, key) => {
        const { jiraNew, ...t } = need(id)
        return { ok: true, ticket: save({ ...t, source: 'jira', key, url: `https://${jiraNew?.site ?? DEMO_JIRA}/browse/${key}` }) }
      },
      issueNotThere: async (id) => {
        const t = need(id)
        return { ok: true, ticket: save({ ...t, jiraNew: undefined }) }
      }
    },
    // What it finds is made up, whatever the words are, but that "nothing" finds nothing and "fails" fails.
    search: {
      ways: async () => ({ slack: searchWay('claude'), jira: searchWay(jira.configured ? 'api' : 'claude', DEMO_JIRA) }),
      run: async (source, typed): Promise<OutsideResult> => {
        if (stopSearch) return { ok: false, reason: 'Another search is running.' }
        const { words } = parseSearch(typed)
        const isStopped = await new Promise<boolean>((resolve) => {
          stopSearch = () => resolve(true)
          setTimeout(() => resolve(false), (source === 'jira' && jira.configured ? 1200 : 6000) / speed)
        })
        stopSearch = undefined
        if (isStopped) return { ok: false, reason: 'Stopped', isStopped: true }
        if (words.includes('fails')) return { ok: false, reason: `The ${source === 'slack' ? 'Slack' : 'Jira'} connector is signed out in Claude Code. Sign in again with /mcp there.` }
        outsideHits = words.includes('nothing') ? [] : demoOutsideHits(source, words[0] ?? '', now(), tickets.get('SLACK-1'))
        return { ok: true, hits: outsideHits, unread: 0, ...(source === 'jira' && { site: DEMO_JIRA }) }
      },
      // As main: a look waits for the end of a question about this very epic.
      epicLook: async (key) => {
        if (epicAsked?.key === key) await epicAsked.over
        return { way: searchWay(jira.configured ? 'api' : 'claude', DEMO_JIRA), look: key === DEMO_EPIC ? epicFound : null }
      },
      askEpic: async (key): Promise<EpicResult> => {
        const way = searchWay(jira.configured ? 'api' : 'claude', DEMO_JIRA)
        if (!way.ok) return { ...way, way }
        const over = new Promise<boolean>((resolve) => {
          stopSearch = () => resolve(true)
          setTimeout(() => resolve(false), (jira.configured ? 1200 : 6000) / speed)
        }).finally(() => (stopSearch = epicAsked = undefined))
        epicAsked = { key, over }
        const isStopped = await over
        if (isStopped) return { ok: false, reason: 'Stopped', isStopped: true }
        if (opts.epicTasks === 'fails') return { ok: false, reason: 'The Jira connector is signed out in Claude Code. Sign in again with /mcp there.' }
        const look = findEpic(key === DEMO_EPIC ? 34 : 0)
        if (key === DEMO_EPIC) epicFound = look
        return { ok: true, look }
      },
      stop: () => stopSearch?.(),
      makeTicket: async (hitId) => {
        const ofEpic = epicFound?.tasks.find((h) => h.id === hitId)
        const hit = ofEpic ?? outsideHits.find((h) => h.id === hitId)
        if (!hit) return { ok: false, reason: 'The app does not have this any more. Search again.' }
        await wait(300)
        const known = ticketOf(hit, [...tickets.values()])
        if (known) return { ok: true, ticketId: known.id }
        const at = now()
        const made = hit.slack
          ? demoSlackTicket(nextSlackNumber(), { channel: hit.where, channelId: hit.slack.channelId, author: hit.who ?? '', permalink: hit.url, threadTs: hit.slack.threadTs ?? hit.slack.ts, messages: [{ ts: hit.slack.ts, author: hit.who ?? '', text: hit.text }], readAt: at }, at)
          : { id: hit.where, source: 'jira' as const, key: hit.where, title: hit.text, url: hit.url, sourceStatus: hit.status, ...(ofEpic && { parent: { key: DEMO_EPIC } }), createdAt: at, updatedAt: at, done: false }
        return { ok: true, ticketId: save(made).id }
      }
    },
    worktrees: {
      list: async (repo) =>
        demoWorktrees(repo, now()).flatMap((w) => {
          const t = w.ticketId === undefined ? undefined : tickets.get(w.ticketId)
          return t && doneFolders.isGone(t) ? [] : [{ ...w, ...(t?.done && { ofDone: true as const }) }]
        }),
      removeOfDone: doneFolders.removeNow,
      roomOf: doneFolders.roomOf,
      leftBehind: async (repo) => (repo === DEMO_REPO ? ['.claude/worktrees/.restoring-k3Xq9b'] : []),
      remove: async (_repo, path, _said, withoutCleanup) => {
        if (path.endsWith('/faster-search') && !withoutCleanup) {
          await wait(900)
          return { ok: false, reason: 'your clean-up command failed', cleanup: DEMO_CLEANUP_FAILS }
        }
        return { ok: false, reason: 'Preview mode: nothing is removed' }
      },
      adopt: async (ticketId, repo, path) => save({ ...need(ticketId), repoPath: repo, worktreePath: path, updatedAt: now() })
    },
    graph: {
      change: async (id) => {
        const t = need(id)
        if (!t.worktreePath || demoWhyNoGit(t) !== undefined) return noWorktree(t)
        const repo = t.repoPath ?? DEMO_REPO
        if (t.id !== DEMO_STORY) return { kind: 'ok', files: isWay(t.id) ? WAY_FILES.map(withCounts) : [], ...(!isWay(t.id) && { sameAs: 'main' as const }), repo, graph: { kind: 'ok', impact: { unknown: [], unsure: [], direct: [], partly: [], among: [], further: [] } } }
        return demoChange(opts.change, repo)
      },
      impact: async (id, o) => {
        const t = need(id)
        if (!t.worktreePath || demoWhyNoGit(t) !== undefined) return noWorktree(t)
        if (opts.change === 'nograph') return { kind: 'empty', reason: 'no-code' }
        // Only the story has a demo graph; of the other started tickets nothing is drawn.
        if (t.id !== DEMO_STORY) return { kind: 'empty', reason: 'no-changes' }
        const code = demoCodeGraph()
        const { graph, total } = drawImpact(code, DEMO_CHANGED, { depth: o.depth, cap: o.cap, relations: DEFAULT_RELATIONS })
        return {
          kind: 'ok',
          graph,
          changedCount: changedCountOf(graph),
          total,
          truncated: graph.nodes.some((n) => n.kind === 'more')
        }
      }
    },
    people: createDemoPeople({ people: opts.people, now, speed, isStory: (id) => opts.people !== undefined && (id === DEMO_STORY || isWay(id)) }),
    board: createDemoBoards({ board: opts.board, now, speed, isStory: (id) => id === DEMO_STORY || isWay(id), ...(isWay(DEMO_LEAD) && { own: WAY_BOARD }) }),
    diff: {
      list: async (id) => {
        const t = need(id)
        if (!t.worktreePath || demoWhyNoGit(t) !== undefined) return noWorktree(t)
        const its = t.id === DEMO_STORY ? filesOfBoard(opts.board) : undefined
        if (its) return { kind: 'ok', files: its.map(withCounts) }
        if (isWay(t.id)) return { kind: 'ok', files: WAY_FILES.map(withCounts) }
        const change = t.id === DEMO_STORY ? demoChange(opts.change, t.repoPath ?? DEMO_REPO) : undefined
        if (change?.kind !== 'ok' || change.files.length === 0) return { kind: 'ok', files: [], sameAs: 'main' }
        return { kind: 'ok', files: change.files.map((f) => ({ ...withNames(f), ...(viewed.has(f.path) && { viewed: 'yes' as const }) })) }
      },
      file: async (_id, on, path, whole) => (on === ON_TICKET ? demoBody(path, whole) : demoPullBody(path, whole)),
      view: async (_id, _on, path, isViewed) => {
        if (isViewed) viewed.add(path)
        else viewed.delete(path)
        return { ok: true }
      },
      pull: async (_id, typed) => {
        await wait(700)
        if (typed !== null && !parsePull(typed) && parsePullNumber(typed) === undefined) return { ok: false, why: 'other', reason: 'That is no pull request on GitHub. Paste its link, such as https://github.com/owner/repo/pull/12, or its number.' }
        if (opts.pull === 'nogh') return { ok: false, why: 'no-gh', reason: 'The app reads pull requests with gh, the program of GitHub, and it is not on this Mac. Install it with "brew install gh", sign in with "gh auth login", and try again.' }
        const at = typed === null ? undefined : parsePull(typed)
        // One server of a company, that of the fixtures, and gh is signed in to no other.
        if (at && at.host !== GITHUB && at.host !== 'github.example.com') return { ok: false, why: 'signed-out', reason: `gh is not signed in to ${at.host}. Run gh auth login --hostname ${at.host} in a terminal, then try again.` }
        if (typed === null) pullReadAt = now()
        const pull = demoPull((path) => viewed.has(path))
        return { ok: true, pull: at ? { ...pull, on: at.url, name: shortName(at) } : pull }
      },
      after: async (_id, _on, path) => demoAfter(path),
      notes: async (id) => notesOf(id),
      text: async (_id, on, text) => {
        reviewTexts[on] = text
        return { ok: true }
      },
      // "lost" in the text gets no answer, and "fails" is refused.
      sendReview: async (id, r) => {
        const text = reviewTexts[r.on] ?? ''
        const mark = { id: `demo-${now()}`, on: r.on, at: now(), event: r.event, comments: r.comments }
        const tell = (reviews: ReviewNotes['reviews']): void => {
          demoReviews = reviews
          notesChanged.emit(notesOf(id))
        }
        tell([{ ...mark, isOpen: true, isSending: true }])
        await wait(900)
        if (text.includes('fails')) {
          tell([])
          return { ok: false, reason: 'GitHub lets nobody approve or refuse a pull request of their own. Send it as a comment. Your comments stay here.' }
        }
        if (text.includes('lost')) {
          tell([{ ...mark, isOpen: true }])
          return { ok: false, reason: 'Nobody knows whether your review arrived.', isUnsure: true }
        }
        const state = r.event === 'APPROVE' ? 'APPROVED' : r.event === 'COMMENT' ? 'COMMENTED' : 'CHANGES_REQUESTED'
        delete reviewTexts[r.on]
        demoReviews = [{ ...mark, state }]
        setLineComments(id, (lineComments.get(id) ?? []).map((c) => (r.comments.includes(c.id) ? { ...c, sentIn: mark.id } : c)))
        return { ok: true, state }
      },
      settle: async (id, _on, isThere) => {
        demoReviews = isThere ? demoReviews.map(({ id, on, at, event, comments }) => ({ id, on, at, event, comments })) : []
        notesChanged.emit(notesOf(id))
        return { ok: true }
      },
      onNotes: notesChanged.on,
      comment: async (id, c) => {
        const all = lineComments.get(id) ?? []
        const known = all.find((x) => x.id === c.id)
        const text = c.text.trim()
        setLineComments(id, text === '' ? all.filter((x) => x !== known) : known ? all.map((x) => (x === known ? { ...c, text, at: x.at } : x)) : [...all, { ...c, text, at: now() }])
        return { ok: true }
      },
      again: async (id, commentId) => {
        setLineComments(id, (lineComments.get(id) ?? []).map(({ toClaudeAt, ...c }) => (c.id === commentId || toClaudeAt === undefined ? c : { ...c, toClaudeAt })))
        return { ok: true }
      },
      copy: async () => ({ ok: true }),
      toClaude: async (id, on) => {
        const open = (lineComments.get(id) ?? []).filter((c) => c.on === on && c.toClaudeAt === undefined)
        const draft = draftOf(open.map((comment) => ({ comment, place: comment })))
        if (typeof draft !== 'string') return { ok: false, reason: draft.tooLong }
        output(id, draft.replaceAll('\n', '\r\n'))
        setLineComments(id, (lineComments.get(id) ?? []).map((c) => (open.includes(c) ? { ...c, toClaudeAt: now() } : c)))
        return { ok: true }
      }
    },
    folders,
    joined,
    matches: { ...matches.api, onChanged: matchesChanged.on },
    slackGroups: { view: groups.view, answer: groups.answer, lookAgain: groups.lookAgain, addLink: groups.addLink, onChanged: groupsChanged.on },
    doneFolder: { ...doneFolders.api, onChanged: doneChanged.on },
    sameFile: {
      look: (id) => void setTimeout(() => sameChanged.emit(sameOf(id))),
      list: async () => DEMO_SHARING.map(sameOf),
      onChanged: sameChanged.on,
      putAway: async (id, shown) => {
        putAway.set(id, [...(putAway.get(id) ?? []), ...shown])
        sameChanged.emit(sameOf(id))
      },
      openOther: async () => undefined
    },
    watcher: {
      status: async () => watcherStatus,
      checkNow: () => {
        if (watcherStatus.state === 'checking' || watcherStatus.state === 'off' || watcherStatus.asks) return
        const at = now()
        const id = `preview-run-${++demoRunNo}`
        const last = watcherStatus.lastCheckAt
        setWatcher({ state: 'checking', ...(last !== undefined && { lastCheckAt: last }) })
        recordRun({ id, startedAt: at, outcome: 'running', tools: [], slackItems: 0, jiraTickets: 0 })
        setTimeout(() => {
          recordRun({ ...demoWatcherRun(id, at, false), durationMs: now() - at })
          setWatcher({ state: 'idle', lastCheckAt: at, nextCheckAt: at + 20 * 60_000 })
        }, 2000)
      },
      onStatus: watcher.on,
      runs: async () => [...watcherRuns],
      onRuns: watcherLog.on,
      setEnabled: async (enabled) => {
        const at = now()
        settings = { ...settings, watcherEnabled: enabled }
        setWatcher(!enabled ? { state: 'off' } : settings.slackScope === undefined ? waiting : { state: 'idle', lastCheckAt: at, nextCheckAt: at + 20 * 60_000 })
        return { ok: true }
      },
      olderDays: (answer) => {
        const { older } = watcherStatus
        if (answer === 'leave') setOlder(undefined)
        else if (older && !older.reading) {
          if (answer === 'read') readOlder(1, older.days)
          else setOlder({ days: older.days })
        }
      }
    },
    teams: {
      status: async () => teamsStatus,
      checkNow: () => {
        if (teamsStatus.state !== 'idle') return
        const at = now()
        setTeams({ ...(teamsStatus.lastReadAt !== undefined && { lastReadAt: teamsStatus.lastReadAt }), state: 'checking' })
        setTimeout(() => teamsStatus.state === 'checking' && setTeams({ state: 'idle', last: 'read', lastReadAt: at, nextCheckAt: at + 60 * 60_000 }), 2000)
      },
      onStatus: teams.on,
      copyReport: async () => 'Test report of Tallyho for Microsoft Teams\nIt holds no text, name, address, id or time of a message from Teams.\n\nCheck 1, the latest\n1. teams_list_chats: worked, 0.8 s\n2. chat_message_search: failed: it ran out of time, 30.0 s'
    },
    branches: {
      forms: async () => (opts.branches ? DEMO_BRANCH_FORMS : {}),
      onChanged: () => () => undefined
    },
    usage: {
      read: async () => demoUsage(opts.usage ?? 'claude', now()),
      look: () => undefined,
      onChanged: () => () => undefined,
      ofApp: async () => demoAppUsage(opts.usage ?? 'claude', now())
    },
    memory: createDemoMemory(opts.memory, now),
    meetings: {
      read: async () => meetingsNow(),
      use: async (from) => {
        const [first, then] = demoChoice(from)
        setMeetings(first!)
        if (then) setTimeout(() => meetingScene === first && setMeetings(then), 1500)
        return { ok: true }
      },
      again: async () => {
        meetingsChanged.emit({ ...meetingsNow(), doing: 'reading' })
        setTimeout(() => setMeetings('day'), 1000)
      },
      open: async () => ({ ok: false, reason: 'Preview mode: nothing was opened.' }),
      goTo: async () => undefined,
      onChanged: meetingsChanged.on
    },
    settings: {
      read: async () => settings,
      // Beside this page only the answer about the Slack groups changes them here.
      onSaved: settingsSaved.on,
      // Merged as main merges it (no real paths to look up in the preview), and a pack choice checked as main checks it.
      patch: async (p) => {
        if (p.promptPack) {
          const found = demoPromptPacks().find((i) => i.pack?.id === p.promptPack?.id)
          if (!found) throw new Error('That prompt pack is not in the prompt packs folder, or no longer passes its check.')
          if (found.hash !== p.promptPack.hash) throw new Error('The prompt pack changed since it was shown. Read it again, then choose it.')
        }
        settings = applySettingsPatch(settings, p)
        if (p.teamHandles) groups.settingsSaved()
        if (p.teamsEnabled !== undefined) setTeams(p.teamsEnabled ? { state: 'idle', nextCheckAt: now() + 60_000 } : { state: 'off' })
        if (p.meetingCalendarsOff) meetingsChanged.emit(meetingsNow())
        if (watcherStatus.asks && settings.slackScope !== undefined) setWatcher({ state: 'idle', nextCheckAt: now() + 20 * 60_000 })
        return settings
      },
      pickRepo: async () => DEMO_REPO,
      repoProblems: async () => ({}),
      sessionPlugins: async () => ({ plugins: [{ id: 'code-review@tools' }, { id: 'release-notes@tools' }, { id: 'style-guide@team' }, { id: 'security-check@team', ofOrganisation: true as const }] }),
      notices: async () => [],
      jira: {
        status: async () => jira,
        save: async (c) => {
          const v = jiraCredentialsSchema.parse(c)
          setJira({ configured: true, site: v.site, email: v.email, lastSyncAt: now() })
        },
        clear: async () => setJira({ configured: false }),
        test: async () => (jira.configured ? { ok: true, message: 'Preview mode: nothing was sent to Jira.' } : { ok: false, message: 'Save a token first' }),
        syncNow: async () => {
          if (!jira.configured) return { ok: false, message: 'No Jira token saved' }
          setJira({ ...jira, lastSyncAt: now() })
          return { ok: true, message: 'Preview mode: nothing was read from Jira.' }
        },
        onStatus: jiraStatus.on
      }
    },
    // The built-in themes only: the preview has no themes folder and no file import (spec §5.6 "Preview build").
    themes: {
      list: async () => builtinThemeInfos(),
      import: async () => ({ ok: false, reason: 'Importing themes is not available in the preview.' }),
      openFolder: async () => undefined
    },
    // A sample of the text main writes, one demo pack, and no file import (the preview has no folders).
    prompts: {
      preview: async (type) => demoPromptPreview(type),
      listPacks: async () => demoPromptPacks(),
      importPack: async () => ({ ok: false, reason: 'Importing prompt packs is not available in the preview.' })
    },
    popouts: {
      // One page is all the windows there are here: in the app a ticket only counts as out, and `?popout=` shows the small one's page.
      self: async () =>
        opts.popout === undefined ? { is: 'app' } : opts.page !== undefined ? { is: 'page', page: opts.page, ticketId: opts.popout, isOnTop: false } : { is: 'small', ticketId: opts.popout, face: opts.face ?? 'terminal', isChosen: opts.face !== 'ticket', isOnTop: false },
      openOwnPage: async (ticketId, page) => {
        if (page === 'side' && !isChatOut(ticketId)) pagesChanged.emit((pagesOut = [...pagesOut, { ticketId, page }]))
        return { ok: true }
      },
      ownPages: async () => [...pagesOut],
      onOwnPages: pagesChanged.on,
      closeOwnPage: (ticketId, page) => pagesChanged.emit((pagesOut = pagesOut.filter((p) => p.ticketId !== ticketId || p.page !== page))),
      list: async () => ({ out: [...out], whole: [...whole] }),
      openTicket: async (id) => {
        need(id)
        setOut([...new Set([...out, id])], [...new Set([...whole, id])])
        return { ok: true }
      },
      setFace: async (face) => ({ face, n: ++faces }),
      onFace: () => () => undefined,
      onSpot: () => () => undefined,
      onChanged: outChanged.on,
      open: async (id) => {
        if (need(id).sessionId === undefined) return { ok: false, reason: 'Preview mode: not now.' }
        setOut([...out, id])
        return { ok: true }
      },
      show: () => undefined,
      bringBack: (id) => setOut(out.filter((x) => x !== id)),
      openPage: () => undefined,
      setOnTop: () => undefined,
      seen: () => undefined,
      onSeen: () => () => undefined,
      onChoose: () => () => undefined,
      onRest: () => () => undefined,
      rested: () => undefined,
      covered: () => undefined
    },
    system: {
      claudeInfo: async () => demoInfo(opts.setup),
      openFile: async () => undefined,
      openLink: async () => undefined,
      // As main works it out (the demo repo has no setup command).
      networkList: async () => [
        ...(jira.configured && jira.site ? [{ host: new URL(jira.site).hostname, why: 'Direct Jira sync with your API token: reads your tickets and their descriptions. To ask when each was assigned to you, it sends their keys to this site, your own Jira. It changes the status of an issue there only when you pick one, and creates an issue only when you press "Create in Jira". When you search all of Jira, it sends the words of that search. When you ask for all tasks under an epic, it sends the key of that epic.' }] : []),
        { host: 'github.com', why: WHY_GITHUB },
        ...(demoUsage(opts.usage ?? 'claude', now()).some((u) => u.provider === 'codex' && u.isThere) ? [CODEX_CONNECTION] : [])
      ],
      onNotice: notice.on,
      onNotices: notices.on,
      onSelectTicket: selectTicket.on,
      // The preview page is a demo, not a test run: with ?tour=1 the tour starts by itself, as on a first open.
      testRun: async () => false,
      // A browser page holds no Mac awake.
      keepingAwake: async () => false,
      onKeepingAwake: () => () => undefined
    },
    setup: {
      look: async () => demoSetup(opts.setup),
      copy: async () => undefined
    }
  }
}
