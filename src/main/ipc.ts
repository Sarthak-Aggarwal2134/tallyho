import { realpath, rm, stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import * as z from 'zod'
import type { TdEvent } from '@shared/events'
import {
  CHOICE_REFUSED,
  REFRESH_REFUSED,
  IPC,
  OLDER_ANSWERS,
  MAX_DROPPED_FILES,
  MAX_PASTED_IMAGES,
  MAX_LAST_SCREEN,
  MAX_SCREEN_LINE,
  MAX_TERMINAL_WRITE,
  PASTE_REFUSED,
  START_CANCELLED,
  type ClaudeInfo,
  type ChangeResult,
  type ImpactResult,
  type LeftOutMessages,
  type NoWorktree,
  type ModelChoiceResult,
  type PasteResult,
  type PromptPackImportResult,
  type PromptPreview,
  type Refusal,
  type ThemeImportResult,
  type WatcherRun,
  type WatcherStatus,
  type WatcherSwitchResult,
  type WorktreeHealth,
  type WorktreeInfo
} from '@shared/ipc'
import { jiraCredentialsSchema, type JiraStatus } from '@shared/jira'
import { ISSUE_KEY_PATTERN, MOVE_ID_PATTERN } from '@shared/jiraMoves'
import { PROJECT_KEY_PATTERN, SITE_PATTERN } from '@shared/newTicket'
import { commandFor, EFFORTS, MODEL_PATTERN, withChoice, type ModelChange } from '@shared/modelChoice'
import { todoEdits } from '@shared/forAll'
import { OUTSIDE_SOURCES } from '@shared/outsideSearch'
import { pushTo } from '@shared/maps'
import { pastePaths } from '@shared/pastePaths'
import { HALF_DONE } from '@shared/restore'
import { JOINED_TO, partsOf, whereRowsStand } from '@shared/joined'
import { attachedFor, byId, homeOf, isUntouched, leadIdOf, slackRefs } from '@shared/sameWork'
import { isSessionId } from '@shared/sessionId'
import type { LeftOutChat, RepoSettings } from '@shared/settings'
import type { SessionPluginsView } from '@shared/sessionLoads'
import { applySettingsPatch, settingsPatchSchema } from '@shared/settingsPatch'
import { appOf, CHANNEL_ID_PATTERN, isDirectMessage, MESSAGE_TS_PATTERN, messageLink, parseSlackLink, PLACE_ID_PATTERN } from '@shared/slackLink'
import { isToGroup } from '@shared/slackGroups'
import { isWaiting, openAsks, openGroupAsks, threadOf } from '@shared/slackThread'
import { openQuestions } from '@shared/status'
import type { SummaryInput } from '@shared/summary'
import { ASK_PLAN_PROMPT, PLAN_REFUSED, TEXT_IN_PROMPT } from '@shared/planRequest'
import { REFRESH_PROMPT, REFRESH_WITHOUT_COPY } from '@shared/summaryRequest'
import type { TeamsStatus } from '@shared/teamsStatus'
import { builtinThemeInfos } from '@shared/themes/themeInfo'
import { isTakenOver, TICKET_ID_PATTERN, WATCHER_TICKET_ID, type SlackRef, type Ticket } from '@shared/ticket'
import { reopened, tagRefusal, todoFields } from '@shared/todo'
import type { ClaudeInfoSource } from './claude/info'
import { createOwnHelpers } from './claude/ownHelpers'
import { previewPrompt } from './claude/prompts'
import { registerDiff, type ReviewDeps } from './diff/diffIpc'
import { networkList } from './trust/networkList'
import type { DoneDesk } from './git/doneDesk'
import { createRemover, type Remover } from './git/removeFolder'
import { mayBeUsers, usersFolderAt } from './git/usersFolders'
import { leftBehind } from './git/restore'
import { halfDoneAt, isOwnFolder, listWorktrees, mustNotBeGoing, noGitIn, ownersOf, realPathOf, repoProblem, takenBy, worktreeHealth } from './git/worktrees'
import { createGraphService, type GraphService } from './graph/service'
import type { Caller, ToolHandlers } from './server/eventServer'
import { APPS_ALONE, LEFT_OUT, NO_MENTION, NO_PERMALINK, NOT_WANTED, THANKS_ALONE, type InboxItemInput, type JiraSyncInput, type TeamsReportInput } from './server/mcpTools'
import { createFileCheck, type FileCheck } from './sessions/droppedFiles'
import { savePastedImage } from './sessions/pastedImages'
import type { TakeOver } from './sessions/takeOver'
import type { CommandOutcome, PasteOutcome, SessionManager } from './sessions/sessionManager'
import { ASKS_NOBODY } from './sessions/whoIsIn'
import type { SideDesk } from './side/sideDesk'
import { separated } from './joined/joinDesk'
import { openLead } from './joined/openLead'
import { createPresses } from './joined/presses'
import { rowIn } from './joined/rowBook'
import { applyJiraToStore } from './jira/applySync'
import { fillJiraDescription } from './jira/fillDescription'
import type { JiraMoveService } from './jira/jiraMoves'
import type { JiraService } from './jira/jiraService'
import type { IssueForDesk } from './jira/issueFor'
import type { NewIssueService } from './jira/newIssues'
import { withOwnLink } from './watcher/checkPrompt'
import { applyInboxItem } from './watcher/inbox'
import { createLeftAside, latestOf, type LeftAside, type LeftReport } from './watcher/leftAside'
import { belongsTo, hiddenFor, splitOff, SplitRefusal } from './watcher/joining'
import { holds, isForNobody, withMentions, type MentionIds } from './watcher/mentions'
import { withOwnNotes } from './watcher/ownNotes'
import { withApps, type SlackApps } from './watcher/slackApps'
import { finishedAs, markDone, withAppMarks } from './watcher/slackTicket'
import type { TeamsCheck } from './watcher/teamsCheck'
import type { TeamsFound } from './watcher/teamsFound'
import { fromTeams } from './watcher/teamsInbox'
import type { Watcher } from './watcher/watcher'
import type { CodeWatch } from './testing/codeWatch'
import type { SawDesk } from './testing/saw'
import { saveSummary } from './testing/notes'
import { registerTesting } from './testing/testingIpc'
import type { PromptPackStore } from './prompts/promptPackStore'
import { findRepoSettings, reposToSave } from './repoSettings'
import type { OutsideSearch } from './search/outsideSearch'
import type { NoteService } from './slack/notes'
import type { ReplyService } from './slack/replies'
import { inTurn } from './store/inTurn'
import { mergeOne } from './store/mergeDuplicates'
import { createTicketMaker, type MakeTicket } from './store/newTicket'
import type { SettingsWriter } from './store/settingsWriter'
import { withShortInput } from './store/shortInput'
import { UnreadableFileError, type TicketStore } from './store/ticketStore'
import type { ThemeStore } from './themes/themeStore'

/** The slice of Electron's `ipcMain` used here, so tests can pass a fake. */
export interface IpcMainLike {
  handle(channel: string, fn: (event: unknown, ...args: unknown[]) => unknown): void
  on(channel: string, fn: (event: unknown, ...args: unknown[]) => void): void
}

export type Broadcast = (channel: string, ...args: unknown[]) => void

export interface IpcDeps {
  /** The plugins that are on in the user's Claude Code (claude/sessionPlugins.ts). Absent: nobody knows. */
  sessionPlugins?(): Promise<SessionPluginsView>
  /** The one of the app, which the folders of done tickets go by too. */
  remover?: Remover
  /** What becomes of a folder after "Mark done". Absent: it stays, as before. */
  doneDesk?: Pick<DoneDesk, 'marked' | 'list' | 'answer' | 'undo' | 'keep' | 'putAway' | 'removeNow'>
  /** The user has made a ticket of a thread that another one had ("Show as its own ticket"): the two are not the same work (src/main/matches/). */
  onApart?(ids: string[]): void
  roomOf?(path: string): Promise<number | undefined>
  ipcMain: IpcMainLike
  broadcast: Broadcast
  /** Must be the store from `withEventBroadcast`, so events appended by the session manager reach the renderer. */
  store: TicketStore
  /** The one writer of settings.json: every settings change here goes through it, in order with the watcher switch's. */
  settings: SettingsWriter
  sessions: Pick<
    SessionManager,
    'start' | 'resume' | 'lookAtFolder' | 'restore' | 'stop' | 'write' | 'resize' | 'prefill' | 'prefillPending' | 'askPlan' | 'hearsPlans' | 'whenUp' | 'pasteCommand' | 'pasteWhenReady' | 'asksTrust' | 'isRunning' | 'snapshot' | 'keepLastScreen' | 'running' | 'folders' | 'onRunningChanged' | 'onData' | 'onNotice' | 'onTicketChanged' | 'onStartFailed'
  >
  claude: ClaudeInfoSource
  pickRepo(): Promise<string | null>
  openFile(path: string, line?: number): Promise<void>
  /** Whether something listens on a port, and what a ticket's own shows. Absent in tests that do not need them. */
  isPortOpen?(port: number): Promise<boolean>
  openPort?(ticketId: string): Promise<void>
  /** Opens an allowed web link in the browser (M10); absent in tests that do not need it. */
  openLink?(url: string): Promise<void>
  now(): number
  /** Where images pasted into a terminal are saved. Absent in tests that do not need it: none can be. */
  pastedDir?: string
  /** Whether dropped files are there. Defaults to looking on disk. Tests pass fakes. */
  checkFiles?: FileCheck
  /** Absent in tests that do not need it: nothing can be said of the code then. */
  codeWatch?: Pick<CodeWatch, 'look'>
  /** What stands behind "done" (testing/saw.ts). Absent in tests that do not need it: nothing is known then. */
  saw?: Pick<SawDesk, 'saw'>
  /** Absent in tests that do not need it: the status is then 'off' and the log empty. */
  watcher?: Pick<Watcher, 'status' | 'checkNow' | 'olderDays' | 'onStatus'> & {
    setEnabled(enabled: boolean): Promise<WatcherSwitchResult>
    runs(): WatcherRun[]
    onRuns(cb: (runs: WatcherRun[]) => void): () => void
  }
  /** The checks of Microsoft Teams, as the window sees them (teamsView.ts). Absent in tests that do not need it: off. */
  teams?: Pick<TeamsCheck, 'status' | 'checkNow' | 'onStatus'> & { copyReport(): Promise<string> }
  /** The optional direct Jira connection. Absent in tests that do not need it: not configured. */
  jira?: Pick<JiraService, 'status' | 'save' | 'clear' | 'test' | 'syncNow' | 'describe' | 'onStatus'>
  /** Whether Codex is on this Mac, so that the app asks it for its limits. Absent in tests that do not need it: it is not. */
  hasCodex?(): Promise<boolean>
  /** Changes the status of a ticket's Jira issue. Absent in tests that do not need it: then none can be changed. */
  jiraMoves?: Pick<JiraMoveService, 'route' | 'moves' | 'move' | 'check'>
  /** An answer in Slack. Absent in tests that do not need it: then none goes out. */
  replies?: Pick<ReplyService, 'way' | 'sendReply' | 'forget' | 'going'>
  /** A ticket with a note to oneself in Slack. Absent in tests that do not need it: then there is none. */
  notes?: Pick<NoteService, 'way' | 'prepare' | 'createWithNote' | 'read' | 'isMaking'>
  /** New issues in Jira. Absent in tests that do not need it: then none can be made. */
  newIssues?: Pick<NewIssueService, 'way' | 'types' | 'form' | 'createIssue' | 'look' | 'take' | 'notThere' | 'isMaking'>
  /** The same for a ticket that is there. */
  issueFor?: IssueForDesk
  /** The sessions that the user had begun himself. Absent in tests that do not need it: none can be taken over. */
  takeOver?: TakeOver
  /** The one maker of the user's own tickets. Absent in tests that do not need it: then there is one for these calls alone. */
  makeTicket?: MakeTicket
  /** The search in all of Slack or Jira. Absent in tests that do not need it: then there is none. */
  search?: Pick<OutsideSearch, 'ways' | 'run' | 'epicLook' | 'askEpic' | 'stop' | 'makeTicket'>
  /** The side conversations and the drawings of a board: what reads in a folder ends before that goes or is made. Absent in tests that do not need it. */
  side?: Pick<SideDesk, 'leave' | 'away'>
  /** How long Start waits for a Jira description before going on without it. Default 5000. */
  describeTimeoutMs?: number
  /** The graph of the code plus git. Absent in tests that do not need it: then there is no code. */
  graph?: GraphService
  /** What the user writes in the Changes tab, and ticks. Absent in tests that do not need it: nothing can be written then. */
  review?: ReviewDeps
  /** The user's theme files (spec §5.6). Absent in tests that do not need it: the built-ins only, and no import. */
  themes?: ThemeStore
  /** Main's own file dialog for Import theme…: one file, or null when cancelled. The renderer never names the path. */
  pickThemeFile?(): Promise<string | null>
  /** Opens a folder in the file manager; rejects with a plain message when it cannot. */
  openFolder?(path: string): Promise<void>
  /** The user's prompt packs (spec §5.9). Absent in tests that do not need it: no packs, and no import. */
  promptPacks?: PromptPackStore
  /** Main's own file dialog for Import prompt pack…: one file, or null when cancelled. */
  pickPromptPackFile?(): Promise<string | null>
  /** A smoke, end-to-end or screenshot run, where the onboarding tour stays shut. Absent in tests: false. */
  testRun?: boolean
  /** Whether the Mac is held awake now (createKeepAwake). Absent in tests that do not need it: false. */
  keepingAwake?(): boolean
  /** Called with a message when a fire-and-forget payload is dropped as invalid. */
  debug?(message: string): void
}

const ticketId = z.string().regex(TICKET_ID_PATTERN)
const absPath = z.string().min(1).refine((p) => isAbsolute(p), 'Path must be absolute')

const newTicketInput = z.object({
  title: z.string().trim().min(1),
  key: z.string().trim().regex(TICKET_ID_PATTERN, 'Invalid ticket key').optional(),
  description: z.string().optional(),
  repoPath: absPath.optional(),
  todo: z.literal(true).optional()
})

const startOptions = z.object({
  mode: z.enum(['new-branch', 'existing-branch', 'no-copy']),
  // A leading dash would be read by git as an option.
  branch: z.string().min(1).refine((b) => !b.startsWith('-'), 'Invalid branch name').optional(),
  repoPath: absPath.optional(),
  model: z.string().regex(MODEL_PATTERN).optional(),
  effort: z.enum(EFFORTS).optional(),
  plan: z.literal(true).optional()
})
const modelChange: z.ZodType<ModelChange> = z.union([
  z.strictObject({ model: z.string().regex(MODEL_PATTERN).nullable() }),
  z.strictObject({ effort: z.enum(EFFORTS).nullable() })
])

const replyPlace = z.strictObject({ channelId: z.string().regex(CHANNEL_ID_PATTERN), threadTs: z.string().regex(MESSAGE_TS_PATTERN).optional() })
/** How long a text may be the service says itself. */
const replyRequest = z.strictObject({ place: replyPlace, text: z.string().max(200_000), how: z.enum(['send', 'draft']) })

const typed = z.string().max(200_000)
const noteRequest = z.strictObject({
  title: typed,
  key: newTicketInput.shape.key,
  description: typed.optional(),
  todo: z.boolean(),
  how: z.enum(['send', 'draft'])
})

const optionId = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/)
const jiraProject = z.strictObject({ site: z.string().regex(SITE_PATTERN), key: z.string().max(50).regex(PROJECT_KEY_PATTERN) })
const newIssueRequest = z.strictObject({
  project: jiraProject,
  typeId: optionId,
  readAt: z.number(),
  title: typed,
  description: typed,
  values: z.record(z.string().max(100), z.union([typed, z.array(optionId).max(500)])),
  todo: z.boolean()
})

const issueFor = z.strictObject({ ticketId, leads: ticketId.optional() })

const refused = (reason: string): PasteResult => ({ ok: false, reason })
const PASTE_ANSWER: Record<PasteOutcome, PasteResult> = {
  ok: { ok: true },
  'not-running': refused(PASTE_REFUSED.notRunning),
  'trust-question': refused(PASTE_REFUSED.trustQuestion),
  'not-ready': refused(PASTE_REFUSED.notReady)
}

const COMMAND_REFUSED: Record<Exclude<CommandOutcome, 'ok' | 'not-running'>, string> = {
  'trust-question': CHOICE_REFUSED.trustQuestion,
  'not-ready': CHOICE_REFUSED.notReady,
  'text-in-prompt': CHOICE_REFUSED.textInPrompt
}

const imageBytes = z.instanceof(Uint8Array)

const impactOptions = z.object({ depth: z.number().int().min(1).max(3), cap: z.number().int().min(1).max(500) })

const realpathOr = (p: string): Promise<string> => realpath(p).catch(() => p)

const isDirectory = (path: string): Promise<boolean> => stat(path).then((s) => s.isDirectory(), () => false)

const EMPTY_HEALTH: WorktreeHealth = { dirty: false, unpushed: null, hasUpstream: false }

/**
 * Wraps a store so every appended event is also broadcast to the renderer.
 * This covers events the session manager appends itself (`session-launched`)
 * without the manager knowing about windows.
 */
export function withEventBroadcast(store: TicketStore, broadcast: Broadcast): TicketStore {
  return {
    ...store,
    async appendEvent(id, e) {
      await store.appendEvent(id, e)
      broadcast(IPC.eventsOnEvent, id, e)
    }
  }
}

/** A turn that failed or was interrupted can have made commits too. */
const TURN_ENDS: ReadonlySet<TdEvent['kind']> = new Set(['turn-stop', 'turn-failed', 'interrupt'])

/**
 * Hook events from a ticket's own process (the server checked its token): appended, and broadcast through the wrapped store.
 * A new session id on the user's own prompt first moves the ticket to that conversation (/clear, /resume: I3). SessionEnd names the conversation that
 * ended, never the next one, so it never moves the ticket. A promise is what Claude Code has to wait for: a look at the code before a check.
 */
export function createEventHandler(deps: {
  store: TicketStore
  sessions: Pick<SessionManager, 'followSession'> & Partial<Pick<SessionManager, 'noteWork'>>
  /** Looks at the code around each check. Absent in tests that do not need it: then none can pass. */
  codeWatch?: Pick<CodeWatch, 'starts' | 'ends'>
  onError?(err: unknown): void
}): (e: TdEvent, ticketId: string, body?: unknown) => void | Promise<void> {
  const own = createOwnHelpers()
  const fail = deps.onError ?? ((err: unknown) => console.error('Failed to record a hook event', err))
  // Cut before it is written down and before the window gets it, so that both have the same.
  const append = async (id: string, e: TdEvent): Promise<void> => deps.store.appendEvent(id, withShortInput(e))
  return (told, ticketId, body) => {
    // The last message of a helper of Claude Code's own is nobody's to read.
    const e = own.clean(ticketId, told, body)
    // followSession queues its writes before returning, so the event lands after its session-launched.
    if (e.kind !== 'session-end') deps.sessions.followSession(ticketId, e).catch(fail)
    // What is only for the look at the code is not written down.
    if (e.kind === 'tool-start') {
      const { cwd, ...event } = e
      append(ticketId, event).catch(fail)
      return deps.codeWatch?.starts(ticketId, event, cwd)
    }
    if (e.kind === 'tool-end') {
      const ended = deps.codeWatch?.ends(ticketId, e)
      const event = ended?.event ?? { ...e }
      delete event.command
      append(ticketId, event).catch(fail)
      void ended?.look()
      return
    }
    append(ticketId, e).catch(fail)
    // Not in the way of the event: whoever sent it has its answer long before git has.
    if (TURN_ENDS.has(e.kind)) void deps.sessions.noteWork?.(ticketId)
  }
}

const ALREADY_IN_INBOX = 'Already in the inbox.'

/** What a run left out beside its reports, for the watcher's log. */
export interface FinishedReports {
  added: number
  /** Threads in which nothing mentions the user. */
  leftOut: number
  fromApps?: LeftOutMessages
  byHand?: LeftOutMessages
  closed?: string[]
}
const MAX_NAMES = 5
const leftOutOf = (names: string[]): LeftOutMessages | undefined => (names.length === 0 ? undefined : { messages: names.length, names: [...new Set(names)].slice(0, MAX_NAMES) })
const noneIfUnreadable = (e: unknown): undefined => {
  if (!(e instanceof UnreadableFileError)) throw e
}

/** MCP tool handlers. The inbox and Jira handlers never write `repoPath`: the allow-list trusts it. */
export function createToolHandlers(deps: {
  store: TicketStore
  /** True for a live watcher run (each `claude -p` check has its own session id and token). */
  isWatcherSession(sessionId: string): boolean
  now(): number
  /** True while a ticket's session is starting or running: a sync never marks such a ticket done (I5). */
  isRunning?(ticketId: string): boolean
  /** False for a folder that is gone, one of the user's own or an epic: of two tickets that become one, the other's counts then. */
  isFolderThere?(folder: string): boolean | Promise<boolean>
  /**
   * Called when a Slack thread asks for the user, in a new ticket or again in a known one, and still waits. The ticket is always
   * one that has a row. `thread` is the one that asks when it is attached to that ticket, and not its own; or that of `of`, the ticket that is
   * joined to it and has the thread.
   */
  onSlackAsk?(ticket: Ticket, change: 'new' | 'asked', thread?: SlackRef, of?: Ticket): void
  /** A Slack group of the user's was tagged in a thread whose row is there for that alone. Nothing but its dot tells of it. */
  onGroupAsk?(ticket: Ticket): void
  /** Which code Claude speaks of when it says how its work stands (testing/saw.ts). Absent in tests that do not need it: nobody can say. */
  codeNow?: SawDesk['codeNow']
  /** Called with each ticket a sync created or changed, so the window updates. */
  onTicketChanged?(ticket: Ticket): void
  /** Called after that with a ticket that is open again since its Jira issue is, or that of one that is joined to it. */
  onReopened?(ticket: Ticket, issue: Ticket): void
  /** Whom a watcher run looks for. Absent in tests that do not need it: then nothing is marked, and no thread is left out. */
  mentionIds?(run: string): MentionIds
  /** Which messages an app wrote, by the searches of a watcher run. Absent in tests that do not need it: then nobody is one. */
  apps?(run: string): SlackApps | undefined
  /** What was left out as written by an app, until it is known whose it was. Absent in tests that do not need it: then until the app ends. */
  aside?: LeftAside
  /** What a check of Microsoft Teams has brought by its own calls. Undefined for every other run, and without it there is no such check. */
  teamsFound?(run: string): Pick<TeamsFound, 'isFound'> | undefined
}): ToolHandlers & Required<Pick<ToolHandlers, 'isTeamsCheck' | 'addTeamsMessage' | 'wantsNotes'>> & {
  /** `isPutIn`: by the app itself, for a run that may be over. */
  addToInbox(input: InboxItemInput, caller: Caller, isPutIn?: boolean): Promise<string>
  syncJira(input: JiraSyncInput, caller: Caller, isPutIn?: boolean): Promise<string>
  /**
   * For a watcher run that has ended. `take`: the report that was sent back for its link and never came again is put in as it
   * is, so that nothing is lost; otherwise it is forgotten. Gives how many were added, and what was left out.
   */
  finishReports(run: string, take: boolean): Promise<FinishedReports>
  /**
   * For the user's own click on a message that a search found: it goes the way of every report, but needs no mention, and nothing
   * tells of it. `ids`: who the user is. Gives the ticket that has it now, and undefined when no ticket comes of it, as of the user's own.
   */
  addFound(item: InboxItemInput, ids: MentionIds): Promise<Ticket | undefined>
} {
  const teamsFoundBy = (caller: Caller): Pick<TeamsFound, 'isFound'> | undefined => (caller.ticketId === undefined ? deps.teamsFound?.(caller.sessionId) : undefined)
  /** The app's reporting tools belong to the watcher alone: a ticket's session could be steered by untrusted text. So could a check of Teams. */
  const requireWatcher = (caller: Caller): void => {
    if (caller.ticketId !== undefined || !deps.isWatcherSession(caller.sessionId) || teamsFoundBy(caller)) {
      throw new Error('Only the watcher session can report to the inbox or Jira sync')
    }
  }
  /** When its thread turned out to be about another ticket, it goes there; the one that is left. If that fails it stays, and is told. */
  async function goneInto(tickets: Ticket[], id: string): Promise<Ticket | undefined> {
    const t = tickets.find((x) => x.id === id)
    const into = t && belongsTo(tickets, t, deps.now(), deps.isRunning)
    if (into === undefined) return undefined
    return mergeOne(deps.store, { from: id, into }, deps.now(), deps).catch((err: unknown) => {
      console.error(`${id} was not merged into ${into}`, err)
      return undefined
    })
  }
  /**
   * The thread that a report is about, when it is attached to `host`, is in a hidden ticket as well (`hiddenFor`). That is only for
   * a day when the host's file cannot say it: whatever fails here, the report is saved, and the next one tries again.
   */
  async function keepHidden(tickets: Ticket[], host: Ticket, item: InboxItemInput): Promise<void> {
    const thread = attachedFor(host, item)
    const hidden = thread && hiddenFor(tickets, host, thread, deps.now(), item)
    if (!hidden) return
    try {
      if (tickets.some((t) => t.id === hidden.id)) {
        let isWritten = false
        const saved = await deps.store.update(hidden.id, (cur) => {
          // Begun meanwhile, it is a ticket that is shown.
          isWritten = cur.mergedInto !== undefined && isUntouched(cur) && !deps.isRunning?.(cur.id)
          return isWritten ? hidden : cur
        })
        if (isWritten) deps.onTicketChanged?.(saved)
        return
      }
      // The list may have missed a ticket whose file reads by now: it can have a session. One that still cannot be read stays as it
      // is, and this one gets another id.
      if (await deps.store.get(hidden.id).catch(noneIfUnreadable)) return
      const saved = await deps.store.add(hidden)
      deps.onTicketChanged?.(saved)
    } catch (err) {
      console.error(`The hidden ticket of a thread in ${host.id} was not saved`, err)
    }
  }
  /**
   * The report that each run had sent back, once per run, so that a model which has no link is still heard. Undefined once it
   * came again: a later report has one of its messages.
   */
  const sentBack = new Map<string, InboxItemInput | undefined>()
  const tsOf = (item: InboxItemInput): string[] => [parseSlackLink(item.permalink)?.messageTs ?? '', ...(item.messages ?? []).map((m) => m.ts)].filter((ts) => ts !== '')
  /** Sends the first report of a run without a usable link back, and notes when one that was sent back comes again. */
  const checkLink = (item: InboxItemInput, run: string): void => {
    if (!parseSlackLink(item.permalink) && !sentBack.has(run)) {
      sentBack.set(run, item)
      throw new Error(NO_PERMALINK)
    }
    const held = sentBack.get(run)
    if (held && tsOf(held).some((ts) => tsOf(item).includes(ts))) sentBack.set(run, undefined)
  }
  /** The channel threads that each run reported although nothing in them mentions the user. */
  const forNobody = new Map<string, Set<string>>()
  /** What such a report is answered with: the first time an error, for the model may have forgotten a mark. */
  const refuse = (item: InboxItemInput, run: string): string => {
    const thread = JSON.stringify(threadOf(item))
    const known = forNobody.get(run) ?? new Set()
    if (known.has(thread)) return LEFT_OUT
    forNobody.set(run, known.add(thread))
    throw new Error(NO_MENTION)
  }
  /** The threads of Teams that each run has had sent back, as their first message was missing. */
  const withoutFirst = new Map<string, Set<string>>()
  /** Whether it is the first time: only then. */
  const isToGoBack = (run: string, thread: string): boolean => {
    const known = withoutFirst.get(run) ?? new Set()
    if (known.has(thread)) return false
    withoutFirst.set(run, known.add(thread))
    return true
  }
  /** `t` asks, by its own thread or an attached one (`thread`). */
  async function tellAsk(tickets: Ticket[], t: Ticket, change: 'new' | 'asked', thread?: SlackRef): Promise<void> {
    const lead = await openLead(deps.store, tickets, t, deps.now(), deps.onTicketChanged)
    if (lead.id === t.id) deps.onSlackAsk?.(t, change, thread)
    else deps.onSlackAsk?.(lead, change, thread ?? t.slack, t)
  }
  /** Whether the row of a ticket stands in "To your Slack groups", and a tag is open in it that was not there before. */
  const isNewToGroup = (before: Ticket | undefined, t: Ticket, at: number): boolean =>
    isToGroup(t, at) && leadIdOf(t) === undefined && openGroupAsks(t.slack!).some((m) => !before?.slack?.messages?.some((x) => x.ts === m.ts))
  /** The keys of the tickets that each run brought to Done, as only apps had written in them. */
  const closedBy = new Map<string, string[]>()
  /**
   * The tickets with all that is known by now of who is an app, and who is none after all: first of all, so that a report meets them as
   * they should be. What a run finds after its last report comes at its end. Only in turn.
   */
  async function marksOfApps(tickets: Ticket[], run: string, at: number): Promise<Ticket[]> {
    const apps = deps.apps?.(run)
    if (!apps) return tickets
    const next = (t: Ticket): Ticket | undefined => withAppMarks(t, apps, t.sessionId !== undefined || deps.isRunning?.(t.id) === true, at)
    const after: Ticket[] = []
    for (const t of tickets) {
      if (next(t) === undefined) {
        after.push(t)
        continue
      }
      let was = t
      const saved = await deps.store.update(t.id, (cur) => next((was = cur)) ?? cur).catch((err: unknown) => {
        // No report is to be lost for it. The next check tries again.
        console.error(`What an app wrote in ${t.id} was not marked`, err)
        return undefined
      })
      if (!saved) {
        after.push(t)
        continue
      }
      if (saved.done !== was.done) closedBy.set(run, [...(closedBy.get(run) ?? []).filter((key) => key !== saved.key), ...(saved.done ? [saved.key] : [])])
      deps.onTicketChanged?.(saved)
      // An ask that the mark had hidden is as new as any.
      const asked = saved.done || saved.mergedInto !== undefined ? undefined : slackRefs(saved).find((ref, i) => openAsks(ref).some((m) => was.done || !openAsks(slackRefs(was)[i] ?? ref).some((x) => x.ts === m.ts)))
      if (asked && isWaiting(saved)) await tellAsk(tickets, saved, 'asked', asked === saved.slack ? undefined : asked)
      after.push(saved)
    }
    return after
  }
  /** Whatever is wrong with the settings, no message is left out for it. */
  async function leftOutChats(): Promise<LeftOutChat[]> {
    try {
      return (await deps.store.readSettings()).leftOutChats
    } catch {
      return []
    }
  }
  /** What the searches of a run have found for the user that made no ticket: by apps, and in what he leaves out. */
  async function leftOutBy(run: string, tickets: Ticket[]): Promise<Pick<FinishedReports, 'fromApps' | 'byHand' | 'closed'>> {
    const found = deps.apps?.(run)?.found() ?? []
    const ids = deps.mentionIds?.(run) ?? { users: [], groups: [] }
    const chats = found.length === 0 ? [] : await leftOutChats()
    const chatOf = (channelId: string): LeftOutChat | undefined => chats.find((c) => c.channelId === channelId)
    /** It stands in a ticket beside what a person wrote. */
    const isKept = ({ channelId, ts }: { channelId: string; ts: string }): boolean =>
      tickets.some((t) => slackRefs(t).some((ref) => ref.messages?.some((m) => m.ts === ts) && ref.messages.some((m) => !m.mine && !m.byApp) && (threadOf(ref)?.channelId ?? ref.channelId) === channelId))
    const forUser = found.filter((m) => !ids.users.includes(m.id) && (isDirectMessage(m.channelId) || holds(m.text, ids)))
    const fromApps = leftOutOf(forUser.filter((m) => m.isApp && !chatOf(m.channelId) && !isKept(m)).map((m) => m.name || 'an app'))
    const byHand = leftOutOf(forUser.flatMap((m) => chatOf(m.channelId)?.name ?? []))
    const closed = closedBy.get(run)
    return { ...(fromApps && { fromApps }), ...(byHand && { byHand }), ...(closed?.length && { closed }) }
  }
  /** The reports of each run in which an app has written, before they were marked. */
  const besideApps = new Map<string, InboxItemInput[]>()
  const aside = deps.aside ?? createLeftAside({ onError: () => undefined })
  /**
   * At the end of a run: what apps wrote for the user and no ticket has is set aside, and what was written by somebody who is a person
   * after all is put in. With what the user himself has written there since, as nothing else would bring that. Gives how many came
   * back. Only in turn.
   */
  async function bringBack(run: string, at: number): Promise<number> {
    const apps = deps.apps?.(run)
    if (!apps) return 0
    const ids = deps.mentionIds?.(run) ?? { users: [], groups: [] }
    const tickets = await deps.store.listAll()
    const chats = await leftOutChats()
    const found = apps.found()
    const tsIn = (item: InboxItemInput): string[] => [parseSlackLink(item.permalink)?.messageTs ?? '', ...(item.messages ?? []).map((m) => m.ts)]
    const isHeld = (channelId: string, ts: string): boolean =>
      tickets.some((t) => slackRefs(t).some((ref) => (threadOf(ref)?.channelId ?? ref.channelId) === channelId && (ref.messages?.some((m) => m.ts === ts) || ref.leftOut?.includes(ts))))
    const left = [...(await aside.read())]
    for (const m of found) {
      const isForUser = m.isMarked && !apps.isUser(m.id) && (isDirectMessage(m.channelId) || holds(m.text, ids))
      if (!isForUser || isHeld(m.channelId, m.ts) || chats.some((c) => c.channelId === m.channelId) || left.some((x) => x.channelId === m.channelId && tsIn(x.item).includes(m.ts))) continue
      const reported = besideApps.get(run)?.find((item) => parseSlackLink(item.permalink)?.channelId === m.channelId && tsIn(item).includes(m.ts))
      const item = reported ?? { channel: isDirectMessage(m.channelId) ? m.name : m.where, author: m.name, permalink: m.url, threadTs: m.threadTs ?? m.ts, text: m.text }
      const its = tsIn(item)
      left.push({ at, channelId: m.channelId, authors: [...new Set(found.filter((x) => x.isMarked && x.channelId === m.channelId && its.includes(x.ts)).map((x) => x.id))], item })
    }
    const withOwn = (x: LeftReport): LeftReport => {
      const thread = threadOf(x.item)?.threadTs
      const own = found.filter((m) => apps.isUser(m.id) && m.channelId === x.channelId && !tsIn(x.item).includes(m.ts) && (isDirectMessage(m.channelId) || (m.threadTs ?? m.ts) === thread))
      if (own.length === 0) return x
      const { permalink, author, text } = x.item
      const link = parseSlackLink(permalink)
      const first = link ? [{ ts: link.messageTs, author, text, ...(link.threadTs !== undefined && { threadTs: link.threadTs }) }] : []
      const messages = [...(x.item.messages?.length ? x.item.messages : first), ...own.map((m) => ({ ts: m.ts, author: m.name, text: m.text, mine: true, ...(m.threadTs !== undefined && { threadTs: m.threadTs }) }))]
      return { ...x, item: { ...x.item, messages: messages.sort((a, b) => (a.ts < b.ts ? -1 : 1)) } }
    }
    const all = left.map(withOwn).filter((x) => !chats.some((c) => c.channelId === x.channelId))
    let back = 0
    const stay: LeftReport[] = []
    for (const x of all) {
      if (!x.authors.some((id) => apps.isPerson(id))) stay.push(x)
      else {
        try {
          const { said } = await take(x.item, { caller: { sessionId: run }, isPutIn: true })
          if (said !== THANKS_ALONE) back++
        } catch {
          // Nothing in it mentions the user, or it could not be saved: then it may be another time.
          stay.push(x)
        }
      }
    }
    await aside.write(latestOf(stay))
    return back
  }
  /** The user's own messages of a report, as one about the last of them. Undefined without any. */
  function ownPart(item: InboxItemInput): InboxItemInput | undefined {
    const messages = (item.messages ?? []).filter((m) => m.mine)
    const last = messages.toSorted((a, b) => (a.ts < b.ts ? -1 : 1)).at(-1)
    if (!last || !parseSlackLink(item.permalink)) return undefined
    return { channel: item.channel, author: last.author, permalink: messageLink(item.permalink, last.ts, last.threadTs), threadTs: '', text: last.text, messages }
  }
  /** What a report does to the tickets, saved. `ids`: whom the run looks for, if anybody knows. `isClick`: the user asked for it, and has read it. Only in turn. */
  async function save(all: Ticket[], item: InboxItemInput, run: string, ids: MentionIds | undefined, at: number, isClick = false): Promise<{ said: string; shown?: Ticket }> {
    let tickets = all
    let result = applyInboxItem(tickets, item, at, deps.isRunning, isClick)
    // The list leaves out a ticket whose file it could not read, so the item looks new. If the file reads now, the
    // ticket is there after all; if not, the thread gets a ticket of its own beside it: an ask must not be lost for a file.
    const missed = result.change === 'new' ? await deps.store.get(result.ticket.id).catch(noneIfUnreadable) : undefined
    if (missed) {
      tickets = [...tickets, missed]
      result = applyInboxItem(tickets, item, at, deps.isRunning, isClick)
    }
    const place = parseSlackLink(item.permalink)?.channelId ?? result.ticket.slack?.channelId
    if (!isClick && place !== undefined && isDirectMessage(place) && (await leftOutChats()).some((c) => c.channelId === place)) {
      // But a ticket of it that is still open, as one that was started, is to hear that the user has answered there.
      const own = ownPart(item)
      if (own && tickets.some((t) => !t.done && slackRefs(t).some((ref) => (threadOf(ref)?.channelId ?? ref.channelId) === place))) await save(tickets, own, run, ids, at, true)
      return { said: NOT_WANTED }
    }
    // Nobody but an app asks: nothing is made of it. A person beside it may have, and lack the mark.
    if (!isClick && result.change === 'none' && !result.isThanks && !tickets.some((t) => t.id === result.ticket.id) && (item.byApp || item.messages?.some((m) => m.byApp))) {
      const hasPeople = item.messages?.some((m) => !m.mine && !m.byApp) === true
      return { said: hasPeople && ids && isForNobody(item, ids) ? refuse(item, run) : APPS_ALONE }
    }
    // A thread that a ticket has is never refused: an answer in it mentions nobody. One that this report would attach to another
    // ticket, for the key it names, is as new as one that would get its own.
    const has = (t?: Ticket): boolean => t !== undefined && attachedFor(t, item) !== undefined
    const isNew = result.change === 'new' || (has(result.ticket) && !has(tickets.find((t) => t.id === result.ticket.id)))
    if (!isClick && ids && isNew && isForNobody(item, ids)) return { said: refuse(item, run) }
    forNobody.get(run)?.delete(JSON.stringify(threadOf(item)))
    // Worked out again on the fresh copy: started or marked done meanwhile, it may not be this item's ticket any more, and
    // the next one is tried. Each turn brings one ticket up to date, so this ends.
    for (let written = false; !written && (result.change === 'asked' || result.change === 'updated'); ) {
      const { id } = result.ticket
      await deps.store.update(id, (cur) => {
        tickets = tickets.map((t) => (t.id === id ? cur : t))
        result = applyInboxItem(tickets, item, at, deps.isRunning, isClick)
        written = result.ticket.id === id
        return written ? result.ticket : cur
      })
    }
    const { change, also = [] } = result
    const ticket = change === 'new' ? await deps.store.add(result.ticket) : result.ticket
    if (change !== 'none') deps.onTicketChanged?.(ticket)
    let updated = change !== 'none'
    tickets = change === 'new' ? [...tickets, ticket] : tickets.map((t) => (t.id === ticket.id ? ticket : t))
    const home = await goneInto(tickets, ticket.id)
    if (home) tickets = tickets.map((t) => (t.id === home.id ? home : t.id === ticket.id ? { ...t, mergedInto: home.id } : t))
    const shown = home ?? ticket
    if (!isClick && (change === 'new' || change === 'asked') && isWaiting(shown)) await tellAsk(tickets, shown, change, attachedFor(shown, item))
    if (!isClick && change !== 'none' && isNewToGroup(all.find((t) => t.id === shown.id), shown, at)) deps.onGroupAsk?.(shown)
    await keepHidden(tickets, shown, item)
    for (const { id } of also) {
      const saved: Array<{ ticket: Ticket; asks: boolean }> = []
      await deps.store.update(id, (cur) => {
        tickets = tickets.map((t) => (t.id === id ? cur : t))
        const again = applyInboxItem(tickets, item, at, deps.isRunning, isClick)
        const next = [...(again.change === 'none' ? [] : [again.ticket]), ...(again.also ?? [])].find((t) => t.id === id)
        // `also` does not say which of them ask. But one that does comes first, once those before it are saved.
        if (next) saved.push({ ticket: next, asks: again.change === 'asked' && next === again.ticket })
        return next ?? cur
      })
      for (const s of saved) {
        tickets = tickets.map((t) => (t.id === id ? s.ticket : t))
        deps.onTicketChanged?.(s.ticket)
        if (!isClick && s.asks && isWaiting(s.ticket)) await tellAsk(tickets, s.ticket, 'asked')
        await keepHidden(tickets, s.ticket, item)
      }
      updated ||= saved.length > 0
    }
    // One that is not among them was made for nothing, and is not saved.
    const isSaved = tickets.some((t) => t.id === shown.id)
    return { said: change === 'new' ? 'Added to the inbox.' : updated ? 'Updated in the inbox.' : result.isThanks ? THANKS_ALONE : ALREADY_IN_INBOX, ...(isSaved && { shown }) }
  }
  /** Of a check, or by a click of the user. Only in turn. */
  type TakenBy = { caller: Caller; isPutIn: boolean } | { clickedBy: MentionIds }
  async function take(reported: InboxItemInput, by: TakenBy): Promise<{ said: string; shown?: Ticket }> {
    const isClick = 'clickedBy' in by
    if (!isClick && !by.isPutIn) requireWatcher(by.caller)
    const at = deps.now()
    const run = isClick ? '' : by.caller.sessionId
    const tickets = await marksOfApps(await deps.store.listAll(), run, at)
    const ids = isClick ? by.clickedBy : deps.mentionIds?.(run)
    // What a check of Slack says of Teams is not taken for it: a message could steer the model into writing in a chat there.
    const linked = withOwnNotes(tickets, withOwnLink(tickets, appOf(reported) === 'teams' ? { ...reported, permalink: '' } : reported))
    const marked = ids ? withMentions(linked, ids) : linked
    const apps = deps.apps?.(run)
    const item = apps ? withApps(marked, apps) : marked
    if (!isClick && item !== marked) besideApps.set(run, [...(besideApps.get(run) ?? []), linked])
    if (!isClick && !by.isPutIn) checkLink(item, run)
    return save(tickets, item, run, ids, at, isClick)
  }
  const handlers = {
    async updateSummary(caller: Caller, input: SummaryInput) {
      const id = caller.ticketId
      if (id === undefined) throw new Error('unknown session')
      const at = deps.now()
      const said = await saveSummary(deps.store, id, input, at, await handlers.wantsNotes(), async () => deps.codeNow?.(id))
      await deps.store.appendEvent(id, { kind: 'summary-updated', at, sessionId: caller.sessionId })
      return said
    },
    /** Settings that cannot be read say nothing: then Claude is not asked for more than before. */
    wantsNotes: () => deps.store.readSettings().then((s) => s.claudeNotes, () => false),
    /** `isPutIn`: by the app itself, when the run of its caller is over. */
    addToInbox: async (reported: InboxItemInput, caller: Caller, isPutIn = false) => (await handlers.takeReport(reported, { caller, isPutIn })).said,
    addFound: async (found: InboxItemInput, clickedBy: MentionIds) => (await handlers.takeReport(found, { clickedBy })).shown,
    /** In turn, so two quick reports cannot both miss each other's new ticket. */
    takeReport: (reported: InboxItemInput, by: TakenBy) => inTurn(() => take(reported, by)),
    isTeamsCheck: (caller: Caller) => teamsFoundBy(caller) !== undefined,
    /** Its place and its link are the app's own work, and from there on it is a report like any other. */
    addTeamsMessage: (report: TeamsReportInput, caller: Caller) =>
      inTurn(async () => {
        const found = teamsFoundBy(caller)
        if (!found) throw new Error('Only a check of Microsoft Teams can report its messages')
        const at = deps.now()
        const tickets = await deps.store.listAll()
        const { item, left } = fromTeams(report, found, tickets, (thread) => isToGoBack(caller.sessionId, thread))
        // No text of Teams has an id of the user in it: only the marks say who is mentioned.
        const ids: MentionIds = { users: [], groups: [] }
        try {
          return `${(await save(tickets, withMentions(item, ids), caller.sessionId, ids, at)).said}${left}`
        } catch (e) {
          // It may be for a message that was left out that the rest is for nobody: then the model has to hear of that one.
          throw left !== '' && e instanceof Error && e.message === NO_MENTION ? new Error(`${NO_MENTION}${left}`) : e
        }
      }),
    async finishReports(run: string, take: boolean) {
      // In turn, after the reports that are still being saved.
      const item = await inTurn(async () => sentBack.get(run))
      const leftOut = forNobody.get(run)?.size ?? 0
      sentBack.delete(run)
      forNobody.delete(run)
      withoutFirst.delete(run)
      const said = take && item ? await handlers.addToInbox(item, { sessionId: run }, true) : ALREADY_IN_INBOX
      const { back, ...others } = await inTurn(async () => {
        await marksOfApps(await deps.store.listAll(), run, deps.now())
        // What it says has nothing to do with the reports of the run: these are in, whatever becomes of this.
        const back = await bringBack(run, deps.now()).catch((err: unknown) => (console.error('What was left out was not looked at', err), 0))
        return { back, ...(await leftOutBy(run, await deps.store.listAll())) }
      })
      closedBy.delete(run)
      besideApps.delete(run)
      return { added: back + ([ALREADY_IN_INBOX, APPS_ALONE, THANKS_ALONE, NOT_WANTED].includes(said) ? 0 : 1), leftOut, ...others }
    },
    // `applyJiraToStore` takes its own turn.
    syncJira: async (input: JiraSyncInput, caller: Caller, isPutIn = false) => {
      if (!isPutIn) requireWatcher(caller)
      return applyJiraToStore(deps.store, input, {
        now: deps.now,
        ...(deps.isRunning && { isRunning: deps.isRunning }),
        ...(deps.isFolderThere && { isFolderThere: deps.isFolderThere }),
        ...(deps.onTicketChanged && { onTicketChanged: deps.onTicketChanged }),
        ...(deps.onReopened && { onReopened: deps.onReopened })
      })
    }
  }
  return handlers
}

/** A bad payload becomes a plain sentence (never zod's JSON issue list), since the window may show it as is. */
function parseArgs<S extends z.ZodType>(schema: S, args: unknown[]): z.output<S> {
  const parsed = schema.safeParse(args)
  if (parsed.success) return parsed.data
  const issue = parsed.error.issues[0]
  // The path starts with the argument's position; only the field names help the reader.
  const where = (issue?.path ?? []).filter((p): p is string => typeof p === 'string').join('.')
  throw new Error(`Invalid input: ${where ? `${where} ` : ''}${issue?.message ?? 'wrong shape'}`)
}

export function registerIpc(deps: IpcDeps): void {
  const { ipcMain, store, sessions, claude, broadcast } = deps

  const handle = <S extends z.ZodType, R>(
    channel: string,
    schema: S,
    fn: (args: z.output<S>) => Promise<R> | R
  ): void => {
    ipcMain.handle(channel, async (_e, ...args) => fn(parseArgs(schema, args)))
  }
  const listen = <S extends z.ZodType>(channel: string, schema: S, fn: (args: z.output<S>) => void): void => {
    ipcMain.on(channel, (_e, ...args) => {
      const parsed = schema.safeParse(args)
      if (parsed.success) fn(parsed.data)
      else deps.debug?.(`Dropped invalid ${channel} payload: ${parsed.error.message}`)
    })
  }

  /** Repos the renderer may act on: settings repos, tickets' repos and folders picked this run. */
  const picked = new Set<string>()
  async function requireRepo(repo: string): Promise<string> {
    const target = await realpath(repo).catch(() => null)
    if (target !== null) {
      if (picked.has(target)) return target
      const known = [
        ...(await store.readSettings()).repos.map((r) => r.path),
        ...(await store.list()).flatMap((t) => (t.repoPath ? [t.repoPath] : []))
      ]
      for (const k of known) {
        if (isAbsolute(k) && (await realpathOr(k)) === target) return target
      }
    }
    throw new Error('Repository not allowed')
  }

  /**
   * Main decides which prompt pack is on (final review I1): a choice names the pack and the hash of the text the window
   * showed, and is saved only while the file still has that text. A stale window, or a file edited since, cannot turn on
   * text nobody has read.
   */
  async function requirePackShown(choice: { id: string; hash: string }): Promise<void> {
    const found = await deps.promptPacks?.get(choice.id)
    if (!found) throw new Error('That prompt pack is not in the prompt packs folder, or no longer passes its check.')
    if (found.hash !== choice.hash) throw new Error('The prompt pack changed since it was shown. Read it again, then choose it.')
  }

  const changed = (t: Ticket): Ticket => {
    broadcast(IPC.ticketsOnChanged, t)
    return t
  }

  /** Start and Resume refuse with the plain-language problem when Claude Code is unusable. */
  async function requireClaude(): Promise<void> {
    const info: ClaudeInfo = await claude.info()
    if (info.problem) throw new Error(info.problem)
  }

  /** The pinned Watcher item's id is never a ticket. */
  function notWatcher(id: string): void {
    if (id === WATCHER_TICKET_ID) throw new Error('The watcher is managed by the app')
  }

  async function requireTicket(id: string): Promise<Ticket> {
    const t = await store.get(id)
    if (!t) throw new Error(`Unknown ticket: ${id}`)
    return t
  }

  /** A click can come after the ticket went into another one: a session or a done mark there would be on a ticket nobody sees. */
  async function notMerged(id: string): Promise<void> {
    const t = await store.get(id)
    if (t?.mergedInto === undefined) return
    const home = homeOf(byId(await store.listAll()), id)
    if (home && home.id !== id) throw new Error(`${t.key} is part of ${home.key} now.`)
  }

  /** Nor may anything begin in one that is joined to another ticket: the work goes on in that one, whose row stands for it. */
  async function hasOwnRow(id: string): Promise<void> {
    await notMerged(id)
    const t = await store.get(id)
    if (!t || leadIdOf(t) === undefined) return
    const all = await store.listAll()
    const lead = all.find((x) => x.id === whereRowsStand(all).rowOf.get(id))
    if (lead && lead.id !== id) throw new Error(JOINED_TO(t, lead))
  }
  /** In turn with a join, which asks whether a session runs. `begin` takes the ticket's place at once; what it goes on to do is not waited for in that turn. */
  async function beginIn<T>(id: string, begin: () => Promise<T>): Promise<T> {
    let begun: Promise<T> | undefined
    await inTurn(async () => {
      await hasOwnRow(id)
      // Its lead is not there, or cannot be read now. By itself from here on: with that one back, this session would be behind another row.
      const t = await store.get(id)
      if (t && leadIdOf(t) !== undefined) {
        changed(await store.update(id, separated))
        broadcast(IPC.systemOnNotice, id, `${t.key} was joined to a ticket that is not there, or cannot be read now. It was started by itself, so it is joined to nobody from here on.`)
      }
      begun = begin()
      begun.catch(() => undefined)
    })
    return begun!
  }

  /** Whatever begins in it would be of a ticket that may go into that of the issue. */
  async function notInDoubt(id: string): Promise<void> {
    const t = await store.get(id)
    if (t?.jiraNew?.isOpen) throw new Error(`Jira may have made an issue for ${t.key}. Say on its page first whether it is there.`)
  }

  // tickets
  // Merged ones too: the window shows none of them, but finds by their ids where they went.
  // One whose issue or note is on its way is there once that is over: it may go again.
  handle(IPC.ticketsList, z.tuple([]), async () => (await store.listAll()).filter((t) => !deps.newIssues?.isMaking(t.id) && !deps.notes?.isMaking(t.id)))

  const makeTicket = deps.makeTicket ?? createTicketMaker({ store, now: deps.now })
  handle(IPC.ticketsCreate, z.tuple([newTicketInput]), async ([input]) => changed(await makeTicket({ ...input, ...(input.repoPath !== undefined && { repoPath: await requireRepo(input.repoPath) }) })))
  handle(IPC.ticketsAddTodo, z.tuple([z.string().trim().min(1)]), async ([text]) => changed(await makeTicket({ ...todoFields(text), todo: true })))

  /** Of the ticket, and of those that are joined to it: the first message has the texts of all. */
  async function fillDescriptions(id: string): Promise<void> {
    const row = rowIn(await store.listAll(), id)
    const ids = new Set([id, ...(row?.id === id ? partsOf(row) : []).map((t) => t.id)])
    await Promise.all([...ids].map((x) => fillJiraDescription({ store, jira: deps.jira, timeoutMs: deps.describeTimeoutMs }, x)))
  }

  /** The ticket, or all that stand in its row when it is joined with others: the lead first. */
  async function partsWith(id: string): Promise<Ticket[]> {
    notWatcher(id)
    const t = await requireTicket(id)
    await notMerged(id)
    const row = rowIn(await store.listAll(), id)
    return row ? partsOf(row) : [t]
  }
  const presses = createPresses()

  /** How often each ticket was marked done in this run. */
  const markedDone = new Map<string, number>()
  /** What comes before the session manager knows of a Start or Resume, and can take seconds: Mark done cancels it here too. */
  async function preparing<T>(id: string, work: () => Promise<T>): Promise<T> {
    const before = markedDone.get(id)
    const result = work()
    await result.catch(() => undefined)
    if (markedDone.get(id) !== before) throw new Error(START_CANCELLED)
    return result
  }

  handle(IPC.ticketsStart, z.tuple([ticketId, startOptions]), async ([id, opts]) => {
    notWatcher(id)
    const repoPath = await preparing(id, async () => {
      await requireClaude()
      const allowed = opts.repoPath === undefined ? undefined : await requireRepo(opts.repoPath)
      await notInDoubt(id)
      await fillDescriptions(id)
      await notMerged(id)
      return allowed
    })
    return changed(await beginIn(id, () => sessions.start(id, repoPath === undefined ? opts : { ...opts, repoPath })))
  })

  handle(IPC.ticketsResume, z.tuple([ticketId]), async ([id]) => {
    const pressedAt = deps.now()
    notWatcher(id)
    await preparing(id, async () => {
      await requireClaude()
      await notMerged(id)
    })
    return changed(await beginIn(id, () => sessions.resume(id, pressedAt)))
  })

  handle(IPC.ticketsPortOpen, z.tuple([ticketId]), async ([id]) => {
    const port = (await requireTicket(id)).port
    return port !== undefined && (await deps.isPortOpen?.(port)) === true
  })
  handle(IPC.ticketsOpenPort, z.tuple([ticketId]), ([id]) => {
    if (!deps.openPort) throw new Error('Nothing can be opened here')
    return deps.openPort(id)
  })

  handle(IPC.ticketsLookAtFolder, z.tuple([ticketId]), async ([id]) => {
    notWatcher(id)
    await hasOwnRow(id)
    return sessions.lookAtFolder(id)
  })
  /** While a folder goes or is made, no side conversation and no drawing of a board reads in it. */
  const withoutSide = <T>(ids: string[], work: () => Promise<T>): Promise<T> => (deps.side ? deps.side.away(ids, work) : work())
  handle(IPC.ticketsRestore, z.tuple([ticketId, z.string().regex(/^[0-9a-f]{64}$/)]), async ([id, seal]) => {
    notWatcher(id)
    await preparing(id, async () => {
      await requireClaude()
      await notMerged(id)
    })
    return withoutSide([id], async () => {
      const result = await beginIn(id, () => sessions.restore(id, seal))
      if (result.ok) changed(result.ticket)
      return result
    })
  })

  /** While the session runs: the command that stands in its terminal now, or why it does not. */
  async function draftFor(id: string, change: ModelChange): Promise<{ draft?: string; reason?: string }> {
    const command = commandFor(change)
    if (command === undefined || !sessions.isRunning(id)) return {}
    if (openQuestions(await store.readEvents(id)).length > 0) return { reason: CHOICE_REFUSED.question }
    const outcome = sessions.pasteCommand(id, command)
    if (outcome === 'not-running') return {}
    return outcome === 'ok' ? { draft: command } : { reason: COMMAND_REFUSED[outcome] }
  }
  handle(IPC.ticketsChoose, z.tuple([ticketId, modelChange]), async ([id, change]): Promise<ModelChoiceResult> => {
    notWatcher(id)
    await requireTicket(id)
    await notMerged(id)
    const { draft, reason } = await draftFor(id, change)
    if (reason !== undefined) return { ok: false, reason }
    const ticket = await store.update(id, (t) => withChoice(t, change))
    return { ok: true, ticket: changed(ticket), ...(draft !== undefined && { draft }) }
  })

  handle(IPC.ticketsMarkDone, z.tuple([ticketId, z.literal(true).optional()]), async ([id, leavesFolder]) => {
    const isCalledOff = (its: string): void => void markedDone.set(its, (markedDone.get(its) ?? 0) + 1)
    // A start of it that is on its way does not wait for the turn.
    isCalledOff(id)
    // In turn, so that a second press sees what this one has written, and no join comes between.
    const { done, its } = await inTurn(async () => {
      const parts = await partsWith(id)
      for (const t of parts) {
        isCalledOff(t.id)
        sessions.stop(t.id)
        void deps.side?.leave(t.id)
      }
      // What was done before stays as it was finished then.
      const marks = parts.filter((t) => parts.length === 1 || !t.done)
      const press = presses.begin(parts, marks)
      let done = parts[0]!
      // The lead last: when one cannot be written the row is still there, as it is done only once all of them are.
      for (const t of marks.toReversed()) {
        const saved = changed(await store.update(t.id, (cur) => (cur.done && parts.length > 1 ? cur : markDone(cur, deps.now()))))
        if (t === parts[0]) done = saved
      }
      press.over()
      return { done, its: press.its }
    })
    // Nobody waits for it, and whatever comes of it is said at the ticket. Each folder is asked for by itself.
    if (!leavesFolder) for (const t of its) void deps.doneDesk?.marked(t)
    return done
  })
  /** One that a press had marked is as it was before it: what a report had left finished in it does not wait again. For joined ones alone. */
  const asBefore = (t: Ticket, isJoined: boolean): Ticket => {
    const before = isJoined ? presses.before(t.id) : undefined
    return before ? finishedAs(t, before) : t
  }
  /**
   * By "Reopen", and by "Undo" at the line of the ticket `isUndo` names: the removal of its folder is taken back, also while git is at it. For all
   * of a row that the press had marked. One that cannot be opened stops none of the others, and is named.
   */
  const openAgain = (id: string, isUndo = false): Promise<Ticket> => {
    // The ten seconds do not wait for the turn: a removal that has not begun is called off at the press.
    for (const its of presses.sameAs(id)) deps.doneDesk?.keep(its)
    return inTurn(async () => {
      const parts = await partsWith(id)
      const its = parts.length === 1 ? parts : presses.toOpen(parts, isUndo ? id : undefined)
      const reopen = async (t: Ticket): Promise<Ticket> => {
        const saved = changed(await store.update(t.id, (cur) => (cur.done ? asBefore(reopened(cur, deps.now()), parts.length > 1) : cur)))
        presses.opened(t.id)
        return saved
      }
      // Each removal is called off right here, before the first ticket is written.
      const results = await Promise.allSettled(its.map((t) => deps.doneDesk?.undo(t.id, () => reopen(t)) ?? reopen(t)))
      const failed = results.flatMap((r, i) => (r.status === 'rejected' ? [{ t: its[i]!, why: r.reason as unknown }] : []))
      for (const { t } of failed) presses.notOpened(t.id)
      if (failed.length > 0 && parts.length === 1) throw failed[0]!.why
      if (failed.length > 0) {
        const still = failed.map(({ t, why }) => `${t.key} is still done, as this went wrong: ${why instanceof Error ? why.message : String(why)}.`)
        throw new Error([...still, ...(failed.length < parts.length ? ['“Mark done” and then “Reopen” tries it again.'] : [])].join(' '))
      }
      const [lead] = parts
      const opened = results[its.indexOf(lead!)]
      return opened?.status === 'fulfilled' ? opened.value : lead!
    })
  }
  handle(IPC.ticketsReopen, z.tuple([ticketId]), ([id]) => openAgain(id))
  handle(IPC.doneFolderList, z.tuple([]), () => deps.doneDesk?.list() ?? [])
  handle(IPC.doneFolderRead, z.tuple([ticketId]), async ([id]) => {
    const row = rowIn(await store.listAll(), id)
    const its = new Set([id, ...(row?.id === id ? partsOf(row) : []).map((t) => t.id)])
    return deps.doneDesk?.list().filter((x) => its.has(x.ticketId)) ?? []
  })
  handle(IPC.doneFolderAnswer, z.tuple([ticketId, z.boolean()]), ([id, isYes]) => deps.doneDesk?.answer(id, isYes))
  handle(IPC.doneFolderUndo, z.tuple([ticketId]), ([id]) => openAgain(id, true))
  handle(IPC.doneFolderPutAway, z.tuple([ticketId]), ([id]) => deps.doneDesk?.putAway(id))
  handle(IPC.ticketsNotForMe, z.tuple([ticketId]), ([id]) =>
    inTurn(() => deps.store.update(id, (cur) => (cur.slack ? { ...cur, slack: { ...cur.slack, notForMe: true } } : cur)))
  )
  handle(IPC.ticketsSetTodo, z.tuple([ticketId, z.boolean(), z.string().regex(MESSAGE_TS_PATTERN).optional()]), ([id, on, messageTs]) =>
    inTurn(async () => {
      const parts = await partsWith(id)
      const opens = new Set(presses.toOpen(parts).map((t) => t.id))
      const edits = todoEdits(parts, on, deps.now(), messageTs, (t) => opens.has(t.id))
      const change = (t: Ticket, edit: (cur: Ticket) => Ticket): Ticket => {
        const refusal = tagRefusal(t, on, messageTs)
        if (refusal !== undefined) throw new Error(refusal)
        const next = edit(t)
        return t.done && !next.done && opens.has(t.id) && messageTs === undefined ? asBefore(next, parts.length > 1) : next
      }
      // What cannot be done to one of them is done to none.
      for (const { id: its, edit } of edits) change(parts.find((t) => t.id === its)!, edit)
      let tagged = parts[0]!
      for (const { id: its, edit } of edits) {
        const saved = changed(await store.update(its, (t) => change(t, edit)))
        if (!saved.done) presses.opened(its)
        // One that was done is open by it, and so is the lead, whose row stands for it.
        if (on && !saved.done && saved.id !== parts[0]!.id) await openLead(store, parts, saved, deps.now(), changed)
        if (saved.id === id) tagged = saved
      }
      return tagged.id === id ? tagged : ((await store.get(id)) ?? tagged)
    })
  )
  // In turn with the reports: one that is being saved may be about this very thread.
  handle(IPC.ticketsSplitThread, z.tuple([ticketId, z.string().regex(PLACE_ID_PATTERN), z.string().regex(MESSAGE_TS_PATTERN)]), ([id, channelId, threadTs]) =>
    inTurn(async () => {
      let tickets = await store.listAll()
      const at = deps.now()
      const split = (cur?: Ticket) => splitOff(cur ? tickets.map((t) => (t.id === cur.id ? cur : t)) : tickets, id, { channelId, threadTs }, at, (t) => sessions.isRunning(t))
      let found = split()
      // The list may have missed the ticket that the thread had. If its file reads by now, it is that one, unless the user has begun
      // work in it; if not, the thread gets one beside it.
      const ownId = found?.own.id
      const missed = ownId !== undefined && !tickets.some((t) => t.id === ownId) ? await store.get(ownId).catch(noneIfUnreadable) : undefined
      if (missed) {
        tickets = [...tickets, missed]
        found = split()
      }
      if (!found) throw new SplitRefusal('That thread is not in this ticket any more.')
      const { own, rest, also } = found
      // The thread's own ticket first: if the next write fails, both have it. Each on its fresh copy, as a session may have begun.
      const saved = tickets.some((t) => t.id === own.id) ? await store.update(own.id, (cur) => split(cur)?.own ?? cur) : await store.add(own)
      changed(saved)
      tickets = tickets.some((t) => t.id === saved.id) ? tickets.map((t) => (t.id === saved.id ? saved : t)) : [...tickets, saved]
      // The other one gives up the thread only when nothing of it would be new to the saved one.
      const without = (cur: Ticket): Ticket | undefined => {
        const again = split(cur)
        return again?.own === saved ? again.rest : undefined
      }
      if (rest) changed(await store.update(rest.id, (cur) => without(cur) ?? cur))
      for (const t of also) changed(await store.update(t.id, (cur) => ({ ...cur, mergedInto: t.mergedInto, updatedAt: at })))
      if (rest) deps.onApart?.([saved.id, rest.id])
      return saved
    }).catch((err: unknown): Refusal => {
      if (err instanceof SplitRefusal) return { refused: err.message }
      throw err
    })
  )
  sessions.onTicketChanged(changed)
  sessions.onStartFailed((id, problem) => broadcast(IPC.ticketsOnStartFailed, id, problem))

  // terminal
  listen(IPC.terminalWrite, z.tuple([ticketId, z.string().max(MAX_TERMINAL_WRITE)]), ([id, data]) => sessions.write(id, data))
  listen(IPC.terminalResize, z.tuple([ticketId, z.number().int().min(1).max(1000), z.number().int().min(1).max(1000)]), ([id, c, r]) =>
    sessions.resize(id, c, r)
  )
  handle(IPC.terminalScrollback, z.tuple([ticketId]), ([id]) => sessions.snapshot(id))
  listen(IPC.terminalLastScreen, z.tuple([ticketId, z.array(z.string().max(MAX_SCREEN_LINE)).max(MAX_LAST_SCREEN)]), ([id, lines]) => sessions.keepLastScreen(id, lines))
  handle(IPC.terminalPrefillPending, z.tuple([ticketId]), ([id]) => sessions.prefillPending(id))
  handle(IPC.terminalWhenUp, z.tuple([ticketId]), ([id]) => sessions.whenUp(id))
  handle(IPC.terminalRunning, z.tuple([]), () => sessions.running())
  sessions.onRunningChanged((ids) => broadcast(IPC.terminalOnRunningChanged, ids))

  // Images and files for Claude Code: only paths go into the terminal, all of one paste or drop together, or none.
  const checkFiles = deps.checkFiles ?? createFileCheck()
  async function pasteAsPaths(id: string, paths: string[]): Promise<PasteResult> {
    const text = pastePaths(paths)
    // The space keeps it apart from what follows: the next drop, or a word.
    return text === undefined ? refused(PASTE_REFUSED.oddName) : PASTE_ANSWER[await sessions.pasteWhenReady(id, `${text} `)]
  }
  /** What the person has to do before anything can go in. It is said first, whatever else is wrong, and nothing is saved or looked at. */
  function notNow(id: string): PasteResult | undefined {
    if (!sessions.isRunning(id)) return PASTE_ANSWER['not-running']
    return sessions.asksTrust(id) ? PASTE_ANSWER['trust-question'] : undefined
  }
  // The window sends bytes: what they are, the folder and the name are main's to say.
  handle(IPC.terminalPasteImage, z.tuple([ticketId, imageBytes], imageBytes), async ([id, ...images]) => {
    const first = notNow(id)
    if (first) return first
    if (images.length > MAX_PASTED_IMAGES) return refused(PASTE_REFUSED.tooManyImages)
    if (deps.pastedDir === undefined) return refused(PASTE_REFUSED.notSaved)
    const saved: string[] = []
    let result: PasteResult | undefined
    try {
      for (const bytes of images) saved.push(await savePastedImage(deps.pastedDir, bytes))
    } catch (e) {
      // Its own sentence, never Node's.
      result = refused((e as Error).message)
    }
    result ??= await pasteAsPaths(id, saved)
    // Claude Code was never told of these.
    if (!result.ok) await Promise.all(saved.map((file) => rm(file, { force: true }).catch(() => undefined)))
    return result
  })
  // The preload made the paths from dropped files. Whether each is there is all that is looked at: none is read or opened.
  handle(IPC.terminalDropFiles, z.tuple([ticketId, z.array(z.string())]), async ([id, paths]) => {
    const first = notNow(id)
    if (first) return first
    if (paths.length > MAX_DROPPED_FILES) return refused(PASTE_REFUSED.tooManyFiles)
    if (paths.length === 0 || !paths.every((path) => isAbsolute(path))) return refused(PASTE_REFUSED.noPath)
    const found = await checkFiles(paths)
    if (found !== 'there') return refused(found === 'missing' ? PASTE_REFUSED.noPath : PASTE_REFUSED.unreachable)
    return pasteAsPaths(id, paths)
  })
  sessions.onData((id, chunk, seq) => broadcast(IPC.terminalOnData, id, chunk, seq))
  sessions.onNotice((id, message) => broadcast(IPC.systemOnNotice, id, message))

  // events and summary
  handle(IPC.eventsRead, z.tuple([ticketId]), ([id]) => store.readEvents(id))
  handle(IPC.summaryRead, z.tuple([ticketId]), ([id]) => store.readSummary(id))
  /** What has to be so before a request of the app is typed, for the user to send. It rejects with what helps. */
  async function mustTakeRequest(id: string): Promise<void> {
    if (!sessions.isRunning(id)) throw new Error('Session not running')
    // Last, right before it is typed: nobody knows what a question does with the text, and the Enter that sends it could answer it.
    if (openQuestions(await store.readEvents(id)).length > 0) throw new Error(REFRESH_REFUSED.question)
  }
  // Gated prefill (never a raw write): it waits for bracketed-paste mode and any trust dialog.
  handle(IPC.summaryRequestRefresh, z.tuple([ticketId]), async ([id]) => {
    notWatcher(id)
    // One that cannot be read now has a session all the same.
    const ticket = await store.get(id).catch(() => null)
    await mustTakeRequest(id)
    const outcome = sessions.prefill(id, ticket?.startMode === 'no-copy' ? REFRESH_WITHOUT_COPY : REFRESH_PROMPT, 'refresh')
    if (outcome !== 'ok') throw new Error(outcome === 'text-in-prompt' ? TEXT_IN_PROMPT : REFRESH_REFUSED.notReady)
  })
  handle(IPC.plansAsk, z.tuple([ticketId]), async ([id]) => {
    notWatcher(id)
    await mustTakeRequest(id)
    const outcome = sessions.askPlan(id, ASK_PLAN_PROMPT)
    if (outcome !== 'ok') throw new Error({ 'not-ready': REFRESH_REFUSED.notReady, 'text-in-prompt': PLAN_REFUSED.textInPrompt, 'no-hook': PLAN_REFUSED.oldSession }[outcome])
  })
  handle(IPC.plansWhyNotAsk, z.tuple([ticketId]), async ([id]): Promise<string | null> => {
    // While one is only starting nobody knows yet, and it will be of the version that is installed.
    if (sessions.running().includes(id)) return sessions.hearsPlans(id) ? null : PLAN_REFUSED.oldSession
    const { caps } = await claude.info()
    return caps && !caps.planHook ? PLAN_REFUSED.oldClaude : null
  })

  registerTesting({ handle, store, sessions, codeWatch: deps.codeWatch, saw: deps.saw, copy: deps.review?.copy, wantsNotes: () => store.readSettings().then((s) => s.claudeNotes, () => false), now: deps.now })

  // The status in Jira: the window's click on one change is the only thing that ever calls `move`.
  const noMoves = { ok: false as const, reason: 'Changing a Jira status is not available here' }
  handle(IPC.jiraRoute, z.tuple([ticketId]), ([id]) => deps.jiraMoves?.route(id) ?? noMoves)
  handle(IPC.jiraMoves, z.tuple([ticketId]), ([id]) => deps.jiraMoves?.moves(id) ?? noMoves)
  handle(IPC.jiraCheck, z.tuple([ticketId]), ([id]) => deps.jiraMoves?.check(id) ?? noMoves)
  handle(IPC.jiraMove, z.tuple([ticketId, z.string().max(20).regex(MOVE_ID_PATTERN)]), ([id, moveId]) => deps.jiraMoves?.move(id, moveId) ?? noMoves)

  // An answer in Slack: the window's click on its button is the only thing that ever calls `sendReply`.
  const noReply = { ok: false as const, reason: 'Answering in Slack is not available here' }
  handle(IPC.slackReplyWay, z.tuple([]), () => deps.replies?.way() ?? noReply)
  handle(IPC.slackReplySend, z.tuple([ticketId, replyRequest]), ([id, r]) => deps.replies?.sendReply(id, r) ?? noReply)
  handle(IPC.slackReplyForget, z.tuple([replyPlace]), ([place]) => deps.replies?.forget(place))
  handle(IPC.slackReplyGoing, z.tuple([]), () => deps.replies?.going() ?? { all: [], n: 0 })

  // A new ticket with a note to oneself: the window's click on its button is the only thing that ever calls `createWithNote`.
  const noNote = { ok: false as const, reason: 'A note in Slack is not available here' }
  handle(IPC.newTicketNoteWay, z.tuple([]), () => deps.notes?.way() ?? noNote)
  handle(IPC.newTicketPrepareNote, z.tuple([]), () => deps.notes?.prepare() ?? noNote)
  handle(IPC.newTicketWithNote, z.tuple([noteRequest]), ([r]) => deps.notes?.createWithNote(r) ?? noNote)
  handle(IPC.newTicketNoteRead, z.tuple([ticketId]), ([id]) => {
    if (!deps.notes) throw new Error(noNote.reason)
    return deps.notes.read(id)
  })

  // A session that the user had begun himself. Asked for only when he opens that way or presses "Look again".
  const noSessions = { ok: false as const, reason: 'Claude Code cannot be asked here.' }
  handle(IPC.newTicketSessions, z.tuple([]), () => deps.takeOver?.sessions() ?? noSessions)
  handle(IPC.newTicketTakeOver, z.tuple([z.string().refine(isSessionId, 'Not a session')]), async ([sessionId]) => {
    const r = (await deps.takeOver?.takeOver(sessionId)) ?? noSessions
    if (r.ok) changed(r.ticket)
    return r
  })

  // A new issue in Jira: the window's click on its button is the only thing that ever calls `createIssue`, by itself or for a ticket.
  const noIssue = { ok: false as const, reason: 'Making a Jira issue is not available here' }
  handle(IPC.newTicketIssueWay, z.tuple([]), () => deps.newIssues?.way() ?? noIssue)
  handle(IPC.newTicketIssueTypes, z.tuple([jiraProject, z.boolean()]), ([project, again]) => deps.newIssues?.types(project, again) ?? noIssue)
  handle(IPC.newTicketIssueForm, z.tuple([jiraProject, optionId, z.boolean()]), ([project, typeId, again]) => deps.newIssues?.form(project, typeId, again) ?? noIssue)
  handle(IPC.newTicketCreateIssue, z.tuple([newIssueRequest]), ([r]) => deps.newIssues?.createIssue(r) ?? noIssue)
  handle(IPC.newTicketCreateIssueFor, z.tuple([newIssueRequest, issueFor]), ([r, it]) => deps.issueFor?.create(r, it) ?? noIssue)
  handle(IPC.newTicketLookForIssueFor, z.tuple([issueFor]), ([it]) => deps.issueFor?.look(it) ?? noIssue)
  handle(IPC.newTicketLookForIssue, z.tuple([ticketId]), ([id]) => deps.newIssues?.look(id) ?? noIssue)
  handle(IPC.newTicketTakeIssue, z.tuple([ticketId, z.string().max(100).regex(ISSUE_KEY_PATTERN)]), ([id, key]) => deps.newIssues?.take(id, key) ?? noIssue)
  handle(IPC.newTicketIssueNotThere, z.tuple([ticketId]), ([id]) => deps.newIssues?.notThere(id) ?? noIssue)

  // search: what was typed is taken apart in the service, which says itself when it is too long
  const noSearch = { ok: false as const, reason: 'There is no search here.' }
  handle(IPC.searchWays, z.tuple([]), () => deps.search?.ways() ?? { slack: noSearch, jira: noSearch })
  handle(IPC.searchRun, z.tuple([z.enum(OUTSIDE_SOURCES), z.string().max(1000)]), ([source, typed]) => deps.search?.run(source, typed) ?? noSearch)
  const epicKey = z.string().max(60).regex(ISSUE_KEY_PATTERN)
  handle(IPC.searchEpicLook, z.tuple([epicKey, z.boolean()]), ([key, again]) => deps.search?.epicLook(key, again) ?? { way: noSearch, look: null })
  handle(IPC.searchAskEpic, z.tuple([epicKey, z.enum(['api', 'claude'])]), ([key, via]) => deps.search?.askEpic(key, via) ?? noSearch)
  handle(IPC.searchMakeTicket, z.tuple([z.string().max(40)]), ([hitId]) => deps.search?.makeTicket(hitId) ?? noSearch)
  listen(IPC.searchStop, z.tuple([]), () => deps.search?.stop())

  // worktrees
  handle(IPC.worktreesList, z.tuple([absPath]), async ([repo]) => {
    const allowed = await requireRepo(repo)
    const [worktrees, tickets] = await Promise.all([listWorktrees(allowed), store.list()])
    // A ticket keeps the name of a folder that was removed, so two can name one.
    const claims = new Map<string, Ticket[]>()
    for (const t of tickets) if (t.worktreePath) pushTo(claims, await realPathOf(t.worktreePath), t)
    return Promise.all(
      worktrees.map(async (w: WorktreeInfo) => {
        const [its, halfDone] = await Promise.all([worktreeHealth(w.path).catch(() => EMPTY_HEALTH), w.isMain ? undefined : halfDoneAt(allowed, w.path)])
        const health: WorktreeHealth = { ...its, ...(halfDone && { halfDone }) }
        const row = { ...w, health, ...((await usersFolderAt(tickets, allowed, w.path))?.how === 'is' && { isUsers: true as const }) }
        const owner = ownersOf(claims.get(await realPathOf(w.path)) ?? [], w.branch).at(-1)
        if (!owner) return row
        const isOfDone = owner.done && !health.missing && (await remover.folderOfDone(owner.id, tickets)) !== undefined
        return { ...row, ticketId: owner.id, ...((await isOwnFolder(w.path, allowed, owner.key)) && { ownFolder: true }), ...(isOfDone && { ofDone: true as const }) }
      })
    )
  })

  handle(IPC.worktreesLeftBehind, z.tuple([absPath]), async ([repo]) => leftBehind(await requireRepo(repo)))

  const remover = deps.remover ?? createRemover({ store, sessions, withoutSide, whoIsIn: ASKS_NOBODY, changed, now: deps.now })
  handle(IPC.worktreesRemove, z.tuple([absPath, absPath, z.enum(HALF_DONE).optional(), z.literal(true).optional()]), async ([repo, path, said, withoutCleanup]) =>
    remover.remove(await requireRepo(repo), path, { said, withoutCleanup })
  )

  handle(IPC.worktreesRemoveOfDone, z.tuple([ticketId, z.string().optional()]), ([id, told]) => deps.doneDesk?.removeNow(id, told) ?? { ok: false, reason: 'cannot be removed here' })
  handle(IPC.worktreesRoomOf, z.tuple([ticketId]), async ([id]) => {
    const path = await remover.folderOfDone(id, await store.list())
    return (path !== undefined && (await deps.roomOf?.(path))) || null
  })

  handle(IPC.worktreesAdopt, z.tuple([ticketId, absPath, absPath]), async ([id, repoArg, path]) => {
    notWatcher(id)
    const ticket = await requireTicket(id)
    await hasOwnRow(id)
    await notInDoubt(id)
    const repo = await requireRepo(repoArg)
    if (ticket.repoPath && (await realpathOr(ticket.repoPath)) !== repo) {
      throw new Error('This ticket belongs to another repository')
    }
    await mustNotBeGoing(path)
    const target = await realPathOf(path)
    const { tickets: all, unread } = await store.listWithUnread()
    const users = await usersFolderAt(all, repo, path)
    if (users?.how === 'is') throw new Error(`That is your own folder, in which you had begun ${users.key}. The app gives it to no ticket.`)
    // Its conversation was begun there, and would be lost with another folder.
    if (isTakenOver(ticket)) throw new Error(`${ticket.key} works in your own folder: ${ticket.worktreePath}`)
    for (const other of all) {
      if (other.id !== id && other.worktreePath && (await realPathOf(other.worktreePath)) === target) {
        throw new Error(`That worktree already belongs to ${other.key}`)
      }
    }
    const isSame = ticket.worktreePath !== undefined && (await realPathOf(ticket.worktreePath)) === target
    const why = isSame ? undefined : mayBeUsers(unread)
    if (why !== undefined) throw new Error(`That folder ${why}.`)
    // The window's list may be old: the ticket may have been started, or its folder put back.
    if (sessions.isRunning(id)) throw new Error(`Claude Code is running for ${ticket.key}. Stop that session first.`)
    if (!isSame && ticket.worktreePath && (await isDirectory(ticket.worktreePath)) && !(await takenBy(ticket, all))) {
      throw new Error(`${ticket.key} has a folder already: ${ticket.worktreePath}`)
    }
    let found: WorktreeInfo | undefined
    for (const w of await listWorktrees(repo)) {
      if ((await realPathOf(w.path)) === target) found = w
    }
    if (!found) throw new Error("That folder isn't a worktree of this repository")
    if (!found.branch) throw new Error('That worktree has no branch checked out')
    const worktreePath = found.path
    const branch = found.branch
    return changed(
      await store.update(id, (t) => {
        const next: Ticket = { ...t, repoPath: repo, worktreePath, branch, startMode: 'existing-branch', updatedAt: deps.now() }
        delete next.lastSeen
        delete next.madeAgain
        delete next.folderRemoved
        // Its conversation was about the folder it had before.
        if (!isSame) delete next.sessionId
        return next
      })
    )
  })

  /** Of a session that was taken over in a folder without a repo. */
  const whyNoGit = async (t: Ticket): Promise<string | undefined> =>
    t.takenOver === undefined || t.repoPath !== undefined || t.worktreePath === undefined ? undefined : ((await noGitIn(t.worktreePath)) ?? `Git can say nothing of ${t.worktreePath}.`)
  const noWorktree = async (t: Ticket): Promise<NoWorktree> => {
    const why = await whyNoGit(t)
    return { kind: 'empty', reason: 'no-worktree', ...(why !== undefined && { why }) }
  }

  // graph
  const graph = deps.graph ?? createGraphService({ provider: { load: async () => null }, now: deps.now })
  handle(IPC.graphImpact, z.tuple([ticketId, impactOptions]), async ([id, o]): Promise<ImpactResult> => {
    notWatcher(id)
    const t = await requireTicket(id)
    if (!t.worktreePath || !t.repoPath || !(await isDirectory(t.worktreePath))) {
      return noWorktree(t)
    }
    const repo = await requireRepo(t.repoPath)
    return graph.impact({ id, worktree: t.worktreePath, repo }, o)
  })
  handle(IPC.graphChange, z.tuple([ticketId]), async ([id]): Promise<ChangeResult> => {
    notWatcher(id)
    const t = await requireTicket(id)
    if (!t.worktreePath || !t.repoPath || !(await isDirectory(t.worktreePath))) return noWorktree(t)
    return graph.change({ id, worktree: t.worktreePath, repo: await requireRepo(t.repoPath) })
  })
  registerDiff({
    handle,
    broadcast,
    graph,
    review: deps.review,
    now: deps.now,
    placeOf: async (id) => {
      const t = await requireTicket(id)
      if (!t.worktreePath || !t.repoPath || !(await isDirectory(t.worktreePath))) return undefined
      return { id, worktree: t.worktreePath, repo: await requireRepo(t.repoPath) }
    },
    whyNoGit: async (id) => whyNoGit(await requireTicket(id))
  })

  // watcher
  handle(IPC.watcherStatus, z.tuple([]), (): WatcherStatus => deps.watcher?.status() ?? { state: 'off' })
  listen(IPC.watcherCheckNow, z.tuple([]), () => deps.watcher?.checkNow())
  handle(
    IPC.watcherSetEnabled,
    z.tuple([z.boolean()]),
    ([enabled]): Promise<WatcherSwitchResult> | WatcherSwitchResult => deps.watcher?.setEnabled(enabled) ?? { ok: false, reason: 'The watcher is not available here' }
  )
  listen(IPC.watcherOlderDays, z.tuple([z.enum(OLDER_ANSWERS)]), ([answer]) => deps.watcher?.olderDays(answer))
  handle(IPC.watcherRuns, z.tuple([]), (): WatcherRun[] => deps.watcher?.runs() ?? [])
  deps.watcher?.onStatus((s) => broadcast(IPC.watcherOnStatus, s))
  deps.watcher?.onRuns((runs) => broadcast(IPC.watcherOnRuns, runs))

  // Microsoft Teams
  handle(IPC.teamsStatus, z.tuple([]), (): TeamsStatus => deps.teams?.status() ?? { state: 'off' })
  listen(IPC.teamsCheckNow, z.tuple([]), () => deps.teams?.checkNow())
  handle(IPC.teamsCopyReport, z.tuple([]), () => {
    if (!deps.teams) throw new Error('There is no test report here')
    return deps.teams.copyReport()
  })
  deps.teams?.onStatus((s) => broadcast(IPC.teamsOnStatus, s))

  // settings: only the fields a writer owns, merged in order onto what is saved. The patch cannot name the watcher
  // switch, which belongs to watcher:setEnabled (Pause, Resume), so no save can undo it (M7, final review I2).
  handle(IPC.settingsRead, z.tuple([]), () => store.readSettings())
  /** The repos that were removed since the start, as they were saved then: an Undo gets back what the window does not know. */
  let removedRepos: RepoSettings[] = []
  handle(IPC.settingsPatch, z.tuple([settingsPatchSchema]), async ([patch]) => {
    let before: RepoSettings[] = []
    // Queued on arrival; the real paths are worked out inside the queue, so a slow lookup cannot reorder saves.
    const saved = await deps.settings.update(async (current) => {
      before = current.repos
      const repos = patch.repos && (await reposToSave(patch.repos, current.repos, removedRepos))
      if (patch.promptPack) await requirePackShown(patch.promptPack)
      return applySettingsPatch(current, repos ? { ...patch, repos } : patch)
    })
    removedRepos = [...before, ...removedRepos].filter((r, i, all) => !saved.repos.some((x) => x.path === r.path) && all.findIndex((x) => x.path === r.path) === i)
    claude.invalidate()
    return saved
  })
  handle(IPC.settingsNotices, z.tuple([]), () => store.settingsNotices())
  handle(IPC.settingsPickRepo, z.tuple([]), async () => {
    const chosen = await deps.pickRepo()
    if (chosen === null) return null
    const repo = await realpathOr(chosen)
    const problem = await repoProblem(repo)
    if (problem !== undefined) throw new Error(problem)
    picked.add(repo)
    // As settings hold it, so the window finds a repo it already has, also one whose folder was moved.
    return (await findRepoSettings(await store.readSettings(), repo))?.path ?? repo
  })
  handle(IPC.settingsSessionPlugins, z.tuple([]), async (): Promise<SessionPluginsView> => {
    const { caps } = await claude.info()
    if (!caps?.loadSettings) return { plugins: [], tooOld: true }
    return (await deps.sessionPlugins?.()) ?? { plugins: [], unreadable: true }
  })
  handle(IPC.settingsRepoProblems, z.tuple([]), async () => {
    const { repos } = await store.readSettings()
    const found = await Promise.all(repos.map(async ({ path }) => [path, await repoProblem(path)] as const))
    return Object.fromEntries(found.filter(([, problem]) => problem !== undefined))
  })

  // Jira API token: the token only ever goes in. status() carries no token.
  const noJira: JiraStatus = { configured: false }
  handle(IPC.settingsJiraStatus, z.tuple([]), () => deps.jira?.status() ?? noJira)
  handle(IPC.settingsJiraSave, z.tuple([jiraCredentialsSchema]), ([c]) => {
    if (!deps.jira) throw new Error('Jira is not available')
    return deps.jira.save(c)
  })
  handle(IPC.settingsJiraClear, z.tuple([]), () => deps.jira?.clear())
  handle(IPC.settingsJiraTest, z.tuple([]), () => deps.jira?.test() ?? { ok: false, message: 'Jira is not available' })
  handle(IPC.settingsJiraSyncNow, z.tuple([]), () => deps.jira?.syncNow() ?? { ok: false, message: 'Jira is not available' })
  deps.jira?.onStatus((s) => broadcast(IPC.settingsJiraOnStatus, s))

  // themes: no payloads, so the renderer can name neither the file to import nor the folder to open.
  handle(IPC.themesList, z.tuple([]), () => deps.themes?.list() ?? builtinThemeInfos())
  handle(IPC.themesImport, z.tuple([]), async (): Promise<ThemeImportResult> => {
    if (!deps.themes || !deps.pickThemeFile) return { ok: false, reason: 'Importing themes is not available here.' }
    const path = await deps.pickThemeFile()
    if (path === null) return { ok: false, reason: 'No file chosen.', cancelled: true }
    return deps.themes.importFrom(path)
  })
  handle(IPC.themesOpenFolder, z.tuple([]), async () => {
    if (!deps.themes || !deps.openFolder) throw new Error('The themes folder cannot be opened here')
    await deps.openFolder(await deps.themes.folder())
  })

  // prompts: the exact text a session gets; pack import has no payload, so the renderer never names a file.
  handle(IPC.promptsPreview, z.tuple([z.enum(['manual', 'jira', 'slack'])]), async ([type]): Promise<PromptPreview> => {
    const { caps } = await claude.info()
    return previewPrompt(type, { perSession: caps?.outputStyleSetting ?? false, hasCode: await store.readSettings().then((s) => s.codeTool, () => false) })
  })
  handle(IPC.promptsListPacks, z.tuple([]), () => deps.promptPacks?.list() ?? [])
  handle(IPC.promptsImportPack, z.tuple([]), async (): Promise<PromptPackImportResult> => {
    if (!deps.promptPacks || !deps.pickPromptPackFile) return { ok: false, reason: 'Importing prompt packs is not available here.' }
    const path = await deps.pickPromptPackFile()
    if (path === null) return { ok: false, reason: 'No file chosen.', cancelled: true }
    // New text under the id in use would reach the next session unread: that pack is turned off, before the new file
    // is in place (Task 15 M2), and stays off until it is read and chosen again. If that cannot be saved, nothing is copied.
    let turnedOff = false
    const r = await deps.promptPacks.importFrom(path, async (id) => {
      await deps.settings.update((current) => {
        if (current.promptPackId !== id) return current
        turnedOff = true
        return applySettingsPatch(current, { promptPack: null })
      })
    })
    // Said even when the copy then failed: the window must not go on showing that pack as chosen (residual #2).
    return turnedOff ? { ...r, turnedOff: true } : r
  })

  // system
  handle(IPC.systemClaudeInfo, z.tuple([z.boolean().optional()]), ([recheck]) => {
    if (recheck) claude.invalidate()
    return claude.info()
  })
  handle(IPC.systemOpenFile, z.tuple([absPath, z.number().int().min(1).optional()]), ([path, line]) =>
    deps.openFile(path, line)
  )
  handle(IPC.systemOpenLink, z.tuple([z.string().max(2048)]), ([url]) => {
    if (!deps.openLink) throw new Error('Links cannot be opened here')
    return deps.openLink(url)
  })
  // Settings → About: worked out from the saved settings, the Jira status (never the token) and whether Codex is there, each time it is asked.
  handle(IPC.systemNetworkList, z.tuple([]), async () => networkList(await store.readSettings(), (await deps.jira?.status()) ?? noJira, await deps.hasCodex?.()))
  handle(IPC.systemTestRun, z.tuple([]), () => deps.testRun ?? false)
  handle(IPC.systemKeepingAwake, z.tuple([]), () => deps.keepingAwake?.() ?? false)
}
