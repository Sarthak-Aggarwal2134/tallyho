import { randomBytes, randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { CODE_TOOL } from '@shared/codeTool'
import type { TdEvent } from '@shared/events'
import { FOLDER_GONE, HALF_MADE, OPEN_IN, saysNoConversation, START_CANCELLED, type StartOptions, type StartProblem } from '@shared/ipc'
import type { ModelChoice } from '@shared/modelChoice'
import { namesOld } from '@shared/oldNames'
import { portOf, portVariableOf, type PortVariable } from '@shared/port'
import type { PromptExtras, PromptPack } from '@shared/promptPack'
import { leadIdOf, othersIn } from '@shared/joined'
import { PTY_INITIAL_SIZE } from '@shared/ptySize'
import { somethingElseAt, type FolderLook, type RestoreResult } from '@shared/restore'
import { plainLine, plainParagraphs, sanitizePaste, stripHidden } from '@shared/sanitize'
import { isSessionId } from '@shared/sessionId'
import type { RepoSettings, Settings } from '@shared/settings'
import { createFollower } from '@shared/status'
import { PLAN_NOTICE } from '@shared/planRequest'
import { REFRESH_NOTICE } from '@shared/summaryRequest'
import { shorten } from '@shared/text'
import { commitLine } from '@shared/branchForm'
import { branchNameFor, isInUsersWorktree, isTakenOver, sessionFolder, TICKET_ID_PATTERN, type Ticket } from '@shared/ticket'
import { withTime } from '@shared/todo'
import { buildClaudeArgs, buildSessionEnv, type LaunchSpec } from '../claude/args'
import type { Capabilities } from '../claude/capabilities'
import { startingMessage, UNREAD, type Handovers } from '../claude/firstMessage'
import type { Handover } from '../claude/handover'
import { READABLE_STYLE_ID } from '../claude/outputStyle'
import { writePlugin } from '../claude/plugin'
import type { CodeOf } from '../server/mcpTools'
import { APP_TOOL, ticketSystemPrompt } from '../claude/prompts'
import { SESSION_SKILLS } from '../claude/sessionSkills'
import { GitError } from '../git/git'
import { mayBeUsers, usersFolderAt } from '../git/usersFolders'
import { rowIn } from '../joined/rowBook'
import { isAncestor, isFree, lookAtFolder, madeAgainNote, makeFolder, PlaceTaken, type Look, type RestorePlan } from '../git/restore'
import { halfMadeAt, isOwnFolder, isWorktreeOf, lastSeenIn, listWorktrees, mustNotBeGoing, prepareWorkspace, realPathOf, runSetup, takenBy, workSeenIn, WorkspaceError, type Setup } from '../git/worktrees'
import type { BranchDesk } from '../git/branchNames'
import { findRepoSettings } from '../repoSettings'
import { writeText } from '../store/files'
import type { Busy } from '@shared/whoLeads'
import type { TicketStore } from '../store/ticketStore'
import { doneAgain } from '../watcher/slackTicket'
import type { ClaudeNow } from './promptWatch'
import { isByUser } from './promptWatch'
import { createPasteGate, isUserAnswer, onlyAsksTerminal, readsLikeQuestion, stripAnsi, type PasteGate } from './pasteGate'
import { openWords, unknownWords, type Elsewhere } from './openElsewhere'
import type { Ports } from './ports'
import type { PtyFactory, PtyLike } from './pty'
import { createRedraw, type Redraw } from './redraw'
import { createScrollback, type Scrollback } from './scrollback'

export type { PtyFactory, PtyLike } from './pty'
export { startingMessage }

export interface SessionManagerDeps {
  store: TicketStore
  pty: PtyFactory
  claudeBinary(): Promise<string | null>
  caps(): Promise<Capabilities>
  /**
   * Each spawned process gets its own token, bound to its ticket (I3): registered at spawn, registered again with the new
   * session id when the process moves to another conversation, and revoked at exit and stop.
   */
  server: { port: number; registerSession(token: string, sessionId: string, ticketId?: string, code?: CodeOf): void; revokeSession(token: string): void }
  pluginDir: string
  promptsDir: string
  /** The user's prompt packs (spec §5.9): the enabled one's lines go after the app's. Absent: no pack is ever used. */
  promptPacks?: { get(id: string): Promise<{ pack: PromptPack; hash: string } | null> }
  /**
   * Whether the conversation is open somewhere else (openElsewhere.ts), within two seconds. `isOwn`: a process that this app had started for the ticket
   * and that has ended. Absent: nobody knows.
   */
  openElsewhere?(its: { sessionId: string; folder: string }, isOwn: (pid: number) => boolean): Promise<Elsewhere>
  /** Whether a session in this repo gets the tool `code` (src/main/codeTool/). Never rejects. Absent: none does. */
  offersCode?(repo: string): Promise<boolean>
  /** How this repo's branches and commit messages are written, as far as it is known (git/branchNames.ts). Never waits for git. */
  branchesOf?(repo: string): ReturnType<BranchDesk['of']>
  /** What a ticket that is joined to the one of a new conversation hands over, when Claude has worked in it (src/main/joined/workDesk.ts). Absent: nothing. */
  handover?(t: Ticket): Promise<Handover | undefined>
  /** Gives each ticket its port, and looks at it before a launch. Absent: none has one. */
  ports?: Ports
  now(): number
  /** Wait after the first output (or after the user answers a trust dialog) before prefilling. Default 1500. */
  prefillDelayMs?: number
  /** Give up prefilling this long after spawn if the gate never opens. Default 30000. */
  prefillGiveUpMs?: number
  debug?(message: string): void
}

/** A folder that a live or starting session works in, and the key of its ticket. */
export interface SessionFolder {
  ticketId: string
  key: string
  path: string
}

export interface SessionManager {
  /** Both reject with START_CANCELLED when `stop` came first, whatever went wrong after it. */
  start(ticketId: string, opts: StartOptions): Promise<Ticket>
  /** `pressedAt`: when the user pressed, by `now()`. A second press counts from there, whatever has to be asked before main comes to it. */
  resume(ticketId: string, pressedAt?: number): Promise<Ticket>
  /** What can be made again of the folder of a ticket whose Resume says that it is gone. It changes nothing. */
  lookAtFolder(ticketId: string): Promise<FolderLook>
  /**
   * Makes the folder again, runs the setup command, and resumes. `seal`: that of what the user was shown. When main finds anything
   * else now, nothing is made, and the answer is what it finds.
   */
  restore(ticketId: string, seal: string): Promise<RestoreResult<Ticket>>
  /** Only makes the folder again, of a ticket whose folder the app itself has removed just now: the setup command and the conversation wait for the next Resume. */
  makeAgain(ticketId: string): Promise<RestoreResult<Ticket>>
  write(ticketId: string, data: string): void
  resize(ticketId: string, cols: number, rows: number): void
  /**
   * Queues a paste (FIFO), never followed by Enter. Each entry waits for the gate and gives up on its own timer. `not-ready`: there is no
   * terminal for it, also while a session is only on its way. `text-in-prompt`: the request for a plan may stand there and was not sent, and
   * this would become a part of it.
   */
  prefill(ticketId: string, text: string, kind?: PrefillKind): 'ok' | 'not-ready' | 'text-in-prompt'
  /**
   * Queues the request for a plan as `prefill` does. It is a command of Claude Code, which counts only at the beginning of the prompt: unless that
   * is empty for certain (`isEmpty()` of the gate), or with a draft of the app before it, it is refused, and given up when text has come by
   * the time it is typed. `no-hook`: `hearsPlans` is false.
   */
  askPlan(ticketId: string, text: string): 'ok' | 'not-ready' | 'text-in-prompt' | 'no-hook'
  /** The process has the plugin's hook for plans, which it reads at its start. Without it Claude Code keeps its plans to itself. */
  hearsPlans(ticketId: string): boolean
  /** True while any paste queued by `prefill` has not been written or given up on. */
  prefillPending(ticketId: string): boolean
  /** Pastes a draft of the app now, never followed by Enter, or says why it cannot. Not behind a request for a plan that may stand there. */
  paste(ticketId: string, text: string): CommandOutcome
  /**
   * Pastes a command of Claude Code's own (`commandFor`) now, never followed by Enter, or says why it cannot. It never waits: a
   * question could stand there by then. It needs an empty prompt, or it would be a part of the text that is there.
   */
  pasteCommand(ticketId: string, command: string): CommandOutcome
  /**
   * Pastes what the person gave the terminal (paths of files), wherever they are in their text. What is not ready waits for the gate, as long as a paste of `prefill` does. It does not wait for quiet,
   * and how it ends is the answer here, never a notice.
   */
  pasteWhenReady(ticketId: string, text: string): Promise<PasteOutcome>
  /**
   * What an end of its session would cut off now: it is on its way (`starting`), Claude or a helper works, Claude waits for an answer, or there may be
   * text that was not sent, of the user or of the app; and the commands that Claude has left running, which end with the process. Nothing: it is at rest,
   * has ended, or has none.
   */
  busy(ticketId: string): readonly Busy[]
  /**
   * What a further draft would come upon now: Claude waits for an answer (`question`), a paste of the app is still to be typed
   * (`paste`), or the prompt may hold text that was not sent (`text`), of the app or of the user. Undefined: nothing that is known.
   */
  inTheWay(ticketId: string): 'question' | 'paste' | 'text' | undefined
  /**
   * Resolves once Claude Code has its prompt and asks nothing of its own, such as whether to trust the folder, however long the user takes to
   * answer that. False when the session has ended before.
   */
  whenUp(ticketId: string): Promise<boolean>
  /** True while Claude Code's question whether to trust the folder waits for the person. */
  asksTrust(ticketId: string): boolean
  /**
   * The buffered output with the seq of the last chunk it contains; chunks with a higher seq are not in `text`. It is what a new
   * terminal is filled with, so once that has told its size the session is asked to draw all of its screen (`createRedraw`).
   */
  snapshot(ticketId: string): { text: string; seq: number }
  /**
   * What stood on the second screen of a session that has ended, as a terminal that goes away gives it: what is kept of the output may be
   * the marks of a spinner alone. From then on it is in the snapshot, as words. Of a session that runs or starts it is not taken.
   */
  keepLastScreen(ticketId: string, lines: readonly string[]): void
  /** Ids of tickets whose pty is alive. */
  running(): string[]
  /** Ids of tickets whose session is starting or running: what a quit or a restart would stop (canRestartNow). */
  active(): string[]
  /** The live processes of the app's sessions. */
  pids(): number[]
  /** The folders live and starting sessions work in, as they were launched: true also when a ticket's file cannot be read. */
  folders(): SessionFolder[]
  onRunningChanged(cb: (ids: string[]) => void): () => void
  /** Before something goes into a session that can answer a question there: a key of the user, a paste, a click (`isByUser()`). */
  onTyped(cb: (ticketId: string) => void): () => void
  stop(ticketId: string): void
  isRunning(ticketId: string): boolean
  /**
   * A hook event from this ticket's own process, also to know whether Claude waits for an answer. Only the user's own prompt (`prompt`, not from a helper) can name a new
   * conversation (/clear, /resume); then it is recorded (I3): the ticket's sessionId, so Resume follows it; a session-launched event with mode 'clear'; and the
   * token's session. The store writes are queued before this returns, so an event appended right after lands after them.
   */
  followSession(ticketId: string, e: TdEvent): Promise<void>
  /**
   * Notes with the ticket which branch and commit its folder is at (`lastSeen`), for the day when the folder is gone. For the end of
   * a turn. It never rejects: whatever fails keeps the old note, and nobody is told.
   */
  noteWork(ticketId: string): Promise<void>
  /** What Claude is to be told along with this prompt: once, that its folder was made again. Undefined: nothing. */
  contextFor(ticketId: string, e: TdEvent): string | undefined
  onData(cb: (ticketId: string, chunk: string, seq: number) => void): () => void
  /** Non-fatal messages for the UI, e.g. "Couldn't prefill the ticket". */
  onNotice(cb: (ticketId: string, message: string) => void): () => void
  /** A ticket the manager changed by itself, after its Start or Resume had returned. */
  onTicketChanged(cb: (ticket: Ticket) => void): () => void
  /** A Start or Resume that failed after it had returned: Claude Code ended at once. */
  onStartFailed(cb: (ticketId: string, problem: StartProblem) => void): () => void
  /** Kills every live pty and clears all timers, for app quit. */
  stopAll(): void
}

const OUTPUT_TAIL = 2000
/** A process that ends with an error this soon after its launch never really started. */
const EARLY_EXIT_MS = 10_000
/** A size that is changed for a redraw stays away from the start of a session and from a paste for this long. */
const REDRAW_APART_MS = 1000
const PASTE_END = '\x1b[201~'

const oneLine = (s: string): string => stripHidden(s).replace(/\s+/g, ' ').trim()
const tail = (s: string, n = OUTPUT_TAIL): string => (s.length > n ? s.slice(-n) : s)
/** Terminal output as the lines a person would read. */
const plainLines = (s: string): string => plainParagraphs(stripAnsi(s))

/** Whether a Slack ticket works in the folder that a start in this repo gives it, and it is there and still a worktree. */
async function isInOwnFolder(t: Ticket, repo: string): Promise<boolean> {
  if (t.source !== 'slack' || t.worktreePath === undefined) return false
  if (!(await isOwnFolder(t.worktreePath, repo, t.key)) || !(await folderThere(t.worktreePath))) return false
  for (const w of await listWorktrees(repo)) if (await isOwnFolder(w.path, repo, t.key)) return true
  return false
}

/** Only "not there" is false: a folder that cannot be opened right now is an error of its own. */
async function folderThere(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch (e) {
    const { code, message } = e as NodeJS.ErrnoException
    if (code === 'ENOENT' || code === 'ENOTDIR') return false
    throw new Error(`The working folder can't be opened: ${path} (${message})`)
  }
}

/** It works in a folder that the app did not make, on purpose: the main checkout, or one of the user's own. */
const isNotTheApps = (t: Pick<Ticket, 'startMode'>): boolean => t.startMode === 'no-copy' || isTakenOver(t)

/** Rejects unless the ticket's folder is its own worktree, or the one of the user's own in which it was begun. */
async function mustBeItsWorktree(t: Ticket, path: string): Promise<void> {
  if (isNotTheApps(t) && !isInUsersWorktree(t)) return
  const isIts = await isWorktreeOf(path, t.repoPath).catch((e: unknown) => {
    const said = plainLines((e instanceof GitError && e.stderr) || (e instanceof Error ? e.message : String(e))).trim()
    throw new Error(`Git could not be asked whether ${path} is this ticket's worktree, so nothing was started. It said: ${tail(said)}`)
  })
  // Of the user's own `lookAtFolder()` says what is left to do.
  if (!isIts) throw new Error(isTakenOver(t) ? `${FOLDER_GONE}: ${path}` : somethingElseAt(path))
}

/** `plan`: Claude Code's own, by its command. `test-plan`: the one of the tab Testing, which is a request in words. */
export type PrefillKind = 'ticket' | 'refresh' | 'tests' | 'test-plan' | 'plan'
/** One of each is enough, whichever window or button it came from. What is said of one that goes with its conversation. */
const ONE_AT_A_TIME: Partial<Record<PasteKind, string>> = {
  refresh: REFRESH_NOTICE.noConversation,
  tests: 'Claude Code had kept no conversation, so a new one has begun, and the request to run what is left was not typed. Send the ticket first, then ask again.',
  'test-plan': 'Claude Code had kept no conversation, so a new one has begun, and the request for a test plan was not typed. Send the ticket first, then ask again.',
  plan: PLAN_NOTICE.noConversation
}

export type PasteOutcome = 'ok' | 'not-running' | 'trust-question' | 'not-ready'
export type CommandOutcome = PasteOutcome | 'text-in-prompt'
/** What was pasted, for the words about one that went nowhere: `own` is the user's image or file. */
type PasteKind = PrefillKind | 'own' | 'command'

const GIVE_UP_NOTICE: Record<PrefillKind, string> = {
  ticket: "Couldn't prefill the ticket",
  refresh: REFRESH_NOTICE.notTyped,
  // Other words than for a summary: the window tells by them which of the two it was.
  tests: "Couldn't type the request to run what is left. Ask for it again once Claude Code is ready.",
  'test-plan': "Couldn't type the request for a test plan. Ask for it again once Claude Code is ready.",
  plan: PLAN_NOTICE.notTyped
}

/** For a paste that a trust question may have swallowed, or a prompt taken: where the text is, for whoever finds it missing. */
const MAY_BE_LOST: Record<PasteKind, string> = {
  ticket: "Claude Code may have missed the ticket's text. If its prompt stays empty, copy the text from the ticket.",
  refresh: REFRESH_NOTICE.maybeLost,
  tests: 'Claude Code may have missed the request to run what is left. Ask for it again once its question is answered.',
  'test-plan': 'Claude Code may have missed the request for a test plan. Ask for it again once its question is answered.',
  plan: PLAN_NOTICE.maybeLost,
  own: 'Claude Code may have missed the image or file you added. Add it again once its question is answered.',
  command: 'Claude Code may have missed the command for the model or the effort. Choose it again once its question is answered.'
}

const TITLE_CHARS = 100

/** A start or resume on its way: it holds the ticket's place, and knows its folder once the workspace is ready. */
interface Slot {
  folder?: { key: string; path: string }
  /** The conversation that it is about to take up. */
  sessionId?: string
  /** When the user pressed Resume. */
  pressedAt?: number
  /** What was heard last of whether that is open elsewhere, and when. */
  heard?: { found: Elsewhere; at: number }
  /** The repo's setup command, while it runs. */
  setup?: Setup
}

interface WaitingPaste {
  text: string
  /** Called however it ends, and once more for one that was taken back. */
  ended(outcome: PasteOutcome): void
  giveUp: ReturnType<typeof setTimeout>
  /** Absent for `own`. */
  kind?: PasteKind
}

interface Live {
  ticketId: string
  pty: PtyLike
  /** The conversation the process is in now: it changes on /clear and /resume (I3). */
  sessionId: string
  /** Its plugin has the hook for plans. */
  hearsPlans: boolean
  /** It was started in plan mode. */
  inPlanMode: boolean
  /** This process's own server token; revoked as soon as the process is stopped or gone. */
  token: string
  /** Bracketed paste on, and no question of Claude Code's own waiting for the user (R4, R9, I4). */
  gate: PasteGate
  /**
   * The log's own rules, fed with each event as it comes in and not with the log: that is written after this, so a question that is only
   * just here could be missing in it.
   */
  follower: ReturnType<typeof createFollower>
  /** The app's pastes waiting for the gate, for quiet and for an answer to Claude, oldest first; each has its own give-up timer. */
  queue: WaitingPaste[]
  /** The person's own, which wait for the gate only: Claude Code at work never stops printing. None outlasts a trust question. */
  own: WaitingPaste[]
  /**
   * The gate has stayed open for a while, with output since it opened: a trust question can come up just after bracketed
   * paste is on, and a key typed at one need not have been its answer.
   */
  steady: boolean
  /** Nothing was printed for a while, since which nothing of the queue was pasted and no trust question answered. */
  isQuiet: boolean
  /** How many pieces of output have been read, and when the last one was. */
  chunks: number
  readAt: number
  /** What was pasted since the last trust question, and when. */
  sent: Array<{ paste: Omit<WaitingPaste, 'giveUp'>; at: number }>
  /** Both call off a wait of `onceWatched`. */
  steadyTimer?: () => void
  timer?: () => void
  /** Ends the wait for the rest of the person's own paste. */
  pasteLimit?: ReturnType<typeof setTimeout>
  /** When a paste last went in, or a piece of one: the app's or the person's. */
  pastedAt: number
  /** Knows the size, and asks for a whole drawing after a replay. */
  redraw: Redraw
  exited: boolean
  folder: { key: string; path: string }
  launchedAt: number
  /** What Start was asked to do; absent for a Resume. */
  options?: StartOptions
  /** A resumed conversation in which nothing was ever sent, as far as the log knows: Claude Code may not have kept it. */
  unsent: boolean
  /** The app itself ended it. */
  stopped: boolean
  /** The person typed into it, so they have seen what it said. */
  answered: boolean
  /** The launch being written down: whatever follows from an early end must come after it. */
  recorded?: Promise<Ticket>
  /** What the launch wrote over, to put back when it comes to nothing. */
  wrote?: LaunchWrite
  /** For Claude, with the next prompt of the user. */
  tell?: string
  /** The tickets that are joined to this one, whose texts stand in its first message. */
  gave?: readonly Ticket[]
  /** The request for a plan as it was asked for last. */
  planText?: string
  /** The same of the two of the tab Testing: as long as one may stand in the prompt, a second one would go as a part of it. */
  testTexts: Partial<Record<'tests' | 'test-plan', string>>
}

/** The ticket as it was before a launch, and the `updatedAt` that the launch wrote. */
interface LaunchWrite {
  was: Ticket
  at: number
}

export function createSessionManager(deps: SessionManagerDeps): SessionManager {
  const live = new Map<string, Live>()
  const starting = new Map<string, Slot>()
  const cancelled = new Set<string>()
  const buffers = new Map<string, Scrollback>()
  const seqs = new Map<string, number>()
  const dataListeners = new Set<(ticketId: string, chunk: string, seq: number) => void>()
  const runningListeners = new Set<(ids: string[]) => void>()
  const typedListeners = new Set<(ticketId: string) => void>()
  const noticeListeners = new Set<(ticketId: string, message: string) => void>()
  const ticketListeners = new Set<(ticket: Ticket) => void>()
  const startFailedListeners = new Set<(ticketId: string, problem: StartProblem) => void>()
  const prefillDelay = deps.prefillDelayMs ?? 1500
  const giveUpMs = deps.prefillGiveUpMs ?? 30000
  /** The processes that this app had started for each ticket and that have ended: Claude Code's list can still have them for a moment. */
  const ended = new Map<string, Set<number>>()
  /** When the user was told that nobody knows whether a conversation is open elsewhere. His next press goes on. */
  const toldUnknown = new Map<string, number>()
  let quitting = false
  let pluginWrite: Promise<unknown> = Promise.resolve()

  const emit = <A extends unknown[]>(listeners: Set<(...a: A) => void>, ...args: A): void => {
    for (const cb of listeners) {
      try {
        cb(...args)
      } catch {
        // a broken listener must not break the terminal
      }
    }
  }

  /** Who waits for a session to be up. */
  const upWaiters = new Map<string, Array<(isUp: boolean) => void>>()
  function tellUp(ticketId: string, isUp: boolean): void {
    const waiting = upWaiters.get(ticketId) ?? []
    upWaiters.delete(ticketId)
    for (const resolve of waiting) resolve(isUp)
  }
  /** Not while a new conversation takes the place of one that Claude Code did not keep: that is the same Resume. */
  const tellGone = (ticketId: string): void => {
    if (!live.has(ticketId) && !starting.has(ticketId)) tellUp(ticketId, false)
  }

  function takeSlot(ticketId: string): Slot {
    const slot: Slot = {}
    starting.set(ticketId, slot)
    return slot
  }

  /** Only its own: a new conversation may have taken the place over by now. */
  function freeSlot(ticketId: string, slot: Slot): void {
    if (starting.get(ticketId) !== slot) return
    starting.delete(ticketId)
    cancelled.delete(ticketId)
    tellGone(ticketId)
  }

  function folders(): SessionFolder[] {
    const byTicket = new Map<string, SessionFolder>()
    for (const [ticketId, s] of [...starting, ...live]) if (s.folder) byTicket.set(ticketId, { ticketId, ...s.folder })
    return [...byTicket.values()]
  }

  /** The app did not run when a wait of `ms` was over: the Mac slept, or was too busy for it. */
  const isLate = (due: number, ms: number): boolean => deps.now() - due > ms / 2

  /**
   * Calls `fn` after `ms` in which the app could see what the terminal prints. Node runs what is due before it reads, so on a busy
   * Mac, or after it slept, the time can be up while a trust question stands there unread. It may even be on its way still: a
   * terminal holds only a little, and Claude Code cannot go on until that is read. So when output comes once the time is up, or the
   * app itself is late, nobody has watched, and the whole time starts again. Returns what calls it off.
   */
  function onceWatched(s: Live, ms: number, fn: () => void): () => void {
    let isOff = false
    let timer: ReturnType<typeof setTimeout>
    const wait = (): void => {
      const due = deps.now() + ms
      timer = setTimeout(() => {
        // Not so after a clock that was set back: then the last output seems to be still to come.
        const wasHeldUp = isLate(due, ms) || (s.readAt >= due && s.readAt <= deps.now())
        const before = s.chunks
        // After the reading that follows.
        setImmediate(() => {
          if (isOff) return
          if (wasHeldUp || s.chunks !== before) wait()
          else fn()
        })
      }, ms)
    }
    wait()
    return () => {
      isOff = true
      clearTimeout(timer)
    }
  }

  function clearTimers(s: Live): void {
    s.timer?.()
    clearTimeout(s.pasteLimit)
    s.steadyTimer?.()
    s.redraw.end()
    s.timer = undefined
    endAll(s.queue, 'not-running')
    endAll(s.own, 'not-running')
  }

  /** Ends all that wait in `list`, unwritten. */
  function endAll(list: WaitingPaste[], outcome: PasteOutcome): void {
    for (const e of list.splice(0)) {
      clearTimeout(e.giveUp)
      e.ended(outcome)
    }
  }

  /** Writes the paste. No \r, so nothing is submitted; control bytes are removed so none can act as keys. */
  function writePaste(s: Live, paste: Omit<WaitingPaste, 'giveUp'>): void {
    if (s.exited) return
    emit(typedListeners, s.ticketId)
    s.pty.write(`\x1b[200~${sanitizePaste(paste.text)}${PASTE_END}`)
    s.gate.filled(sanitizePaste(paste.text))
    s.pastedAt = deps.now()
    s.sent.push({ paste, at: s.pastedAt })
    paste.ended('ok')
  }

  /** All of the person's own that wait, once the gate has stayed open. */
  function writeOwn(s: Live): void {
    if (s.exited || !s.gate.open() || !s.steady) return
    for (const e of s.own.splice(0)) {
      clearTimeout(e.giveUp)
      writePaste(s, e)
    }
  }

  /** Starts the quiet time that the queue waits for: anew with each output, and for each entry. */
  function schedule(ticketId: string, s: Live): void {
    if (s.queue.length === 0) return
    s.timer?.()
    s.isQuiet = false
    s.timer = onceWatched(s, prefillDelay, () => {
      s.timer = undefined
      s.isQuiet = true
      pasteNext(ticketId, s)
    })
  }

  /** Claude waits for an answer of the person: to a permission, a question or a plan. Or has it from the app, and nobody knows yet whether it took it. */
  const hasQuestion = (s: Live): boolean => s.follower.questions().length > 0
  const doingNow = (s: Live): ClaudeNow => {
    const { status } = s.follower.now()
    return status === 'needs-you' ? 'asks' : status === 'not-started' || status === 'your-turn' ? 'rests' : 'works'
  }
  /** The app's request for a plan waits to be typed, or may stand in the prompt: whatever is typed behind it goes as its words. */
  const mayHavePlan = (s: Live): boolean => s.queue.some((e) => e.kind === 'plan') || (s.planText !== undefined && s.gate.mayHold(sanitizePaste(s.planText)))

  /**
   * Pastes the next of the queue, if nothing is in its way. Whatever was calls this when it is over, the quiet time and the time in
   * which the gate has to stay open alike, so it does not matter which of them ends last. A question of Claude's is looked for here, and
   * not only when something is asked for: at work Claude never stops printing, so its first quiet moment is often a question.
   */
  function pasteNext(ticketId: string, s: Live): void {
    if (s.exited || !s.isQuiet || !s.steady || !s.gate.open() || hasQuestion(s)) return
    const next = s.queue.shift()
    if (!next) return
    clearTimeout(next.giveUp)
    // Behind text it would be no command any more.
    if (next.kind === 'plan' && !s.gate.isEmpty()) emit(noticeListeners, ticketId, PLAN_NOTICE.textInPrompt)
    else writePaste(s, next)
    schedule(ticketId, s)
  }

  /**
   * A question came up only now, as Claude Code itself was slow, and it takes no paste. It stands before the first prompt, so
   * where the person has typed nothing since a new conversation began, the starting message went nowhere: it waits again, before the
   * others. In any doubt a prompt may have it, and nothing is pasted twice: the person is told instead, once of each kind.
   */
  function takeBack(ticketId: string, s: Live): void {
    const missed = new Set<string>()
    for (const { paste, at } of s.sent.splice(0).reverse()) {
      const isSoon = deps.now() - at < giveUpMs
      const isStart = paste.kind === 'ticket' && !s.answered
      if (isStart && isSoon && !readsLikeQuestion(sanitizePaste(paste.text))) s.queue.unshift(wait(paste.text, paste.ended, s.queue, 'ticket'))
      else if (isStart || isSoon) missed.add(MAY_BE_LOST[paste.kind ?? 'own'])
    }
    for (const notice of missed) emit(noticeListeners, ticketId, notice)
  }

  /** The person's own paste has begun or ended: the queue waits for its end, though no longer than a queued paste waits. */
  function pasteChanged(ticketId: string, s: Live): void {
    clearTimeout(s.pasteLimit)
    if (s.gate.pasting()) {
      s.pasteLimit = setTimeout(() => {
        s.gate.forgetPaste()
        pasteChanged(ticketId, s)
      }, giveUpMs)
    } else {
      writeOwn(s)
      // The next one was due while theirs was under way.
      if (s.isQuiet) schedule(ticketId, s)
    }
  }

  /** A paste to be put into `list`, where it waits for giveUpMs at most, not counting a sleep of the Mac. */
  function wait(text: string, ended: WaitingPaste['ended'], list: WaitingPaste[], kind?: PrefillKind): WaitingPaste {
    const giveUp = (): ReturnType<typeof setTimeout> => {
      const due = deps.now() + giveUpMs
      return setTimeout(() => {
        const i = list.indexOf(entry)
        if (i === -1) return
        if (isLate(due, giveUpMs)) {
          entry.giveUp = giveUp()
          return
        }
        list.splice(i, 1)
        ended('not-ready')
      }, giveUpMs)
    }
    const entry: WaitingPaste = { text, ended, giveUp: giveUp(), ...(kind && { kind }) }
    return entry
  }

  function queuePrefill(ticketId: string, s: Live, text: string, kind: PrefillKind): void {
    const ended = (outcome: PasteOutcome): void => {
      if (outcome !== 'not-ready') return
      if (s.queue.length === 0) {
        s.timer?.()
        s.timer = undefined
      }
      emit(noticeListeners, ticketId, GIVE_UP_NOTICE[kind])
    }
    s.queue.push(wait(text, ended, s.queue, kind))
    schedule(ticketId, s)
  }

  function unsteady(s: Live): void {
    s.steadyTimer?.()
    s.steadyTimer = undefined
    s.steady = false
  }

  /** With each chunk of output. A long paste of the person's own closes the gate only for itself. */
  function watchGate(ticketId: string, s: Live): void {
    if (s.gate.pasting()) return
    if (!s.gate.open()) unsteady(s)
    else if (!s.steady) {
      s.steadyTimer ??= onceWatched(s, prefillDelay, () => {
        s.steady = true
        tellUp(ticketId, true)
        writeOwn(s)
        pasteNext(ticketId, s)
      })
    }
  }

  function pasteNow(ticketId: string, text: string, kind?: PasteKind): PasteOutcome {
    const s = live.get(ticketId)
    if (!s || s.exited || s.stopped) return s === undefined && starting.has(ticketId) ? 'not-ready' : 'not-running'
    if (s.gate.asking()) return 'trust-question'
    if (!s.gate.open() || !s.steady || s.own.length > 0) return 'not-ready'
    writePaste(s, { text, ended: () => undefined, ...(kind && { kind }) })
    return 'ok'
  }

  function pasteCommand(ticketId: string, command: string): CommandOutcome {
    const s = live.get(ticketId)
    // A paste of the app that waits would go in right behind it.
    if (s && !s.exited && !s.stopped && !s.gate.asking()) {
      if (s.queue.length > 0) return 'not-ready'
      if (s.gate.mayHoldText() || mayHavePlan(s)) return 'text-in-prompt'
    }
    return pasteNow(ticketId, command, 'command')
  }

  function onChunk(ticketId: string, s: Live, chunk: string): void {
    buffers.get(ticketId)?.add(chunk)
    const seq = (seqs.get(ticketId) ?? 0) + 1
    seqs.set(ticketId, seq)
    emit(dataListeners, ticketId, chunk, seq)
    // It is as quiet as before, and there is nothing in it to read.
    if (onlyAsksTerminal(chunk)) return
    // Always watched, even with nothing queued, so a paste queued later (a summary refresh) still waits for the answer.
    s.chunks++
    s.readAt = deps.now()
    const [wasAsking, wasAskingToResume, hadPrompt] = [s.gate.asking(), s.gate.askingToResume(), s.gate.hasPrompt()]
    s.gate.output(chunk)
    // The question about resuming comes before the prompt. Where one was there, that has what was typed, and these are only words.
    if ((s.gate.asking() && !wasAsking) || (s.gate.askingToResume() && !wasAskingToResume && !hadPrompt)) takeBack(ticketId, s)
    watchGate(ticketId, s)
    // The app's own pastes wait for the answer. The person's end here: what to do is on the screen.
    if (s.gate.asking()) endAll(s.own, 'trust-question')
    if (s.queue.length > 0) schedule(ticketId, s)
  }

  function revoke(s: Live): void {
    deps.server.revokeSession(s.token)
  }

  /** A process that ended with an error at once was a failed Start or Resume, whose call has returned: a second try, or the reason. */
  function endedAtOnce(ticketId: string, s: Live, exitCode: number, lost: string[]): void {
    const said = plainLines(buffers.get(ticketId)?.text() ?? '')
    if (s.unsent && exitCode === 1 && saysNoConversation(said)) {
      void startOver(ticketId, s.folder, s, lost)
      return
    }
    // An answer in the terminal ("No, exit") is the person's own end to it.
    if (s.answered) return
    const message = tail(said) || `Claude Code ended at once, with code ${exitCode} and no message.`
    emit(startFailedListeners, ticketId, { message, ...(s.options && { options: s.options }) })
    // A launch that could not be written down has put it back itself.
    void s.recorded?.then(() => putBack(ticketId, s.wrote)).catch(() => undefined)
  }

  /**
   * A launch that came to nothing leaves the ticket as done and as old as it was; what was changed on it since stays. An ask that came
   * meanwhile keeps it open, and so does To do (`doneAgain`).
   */
  async function putBack(ticketId: string, wrote: LaunchWrite | undefined): Promise<void> {
    if (!wrote) return
    const { was, at } = wrote
    const saved = await deps.store.update(ticketId, (cur) => {
      const old = cur.updatedAt === at ? withTime(cur, was.updatedAt) : cur
      return was.done && !old.done ? doneAgain(old, was, deps.now()) : old
    })
    emit(ticketListeners, saved)
  }

  function attach(ticketId: string, launched: Pick<Live, 'pty' | 'sessionId' | 'token' | 'folder' | 'options' | 'unsent' | 'hearsPlans' | 'inPlanMode'>, prefillText?: string): Live {
    const { pty } = launched
    const isJustAfter = (at: number): boolean => deps.now() >= at && deps.now() - at < REDRAW_APART_MS
    const isPasting = (): boolean => s.gate.pasting() || isJustAfter(s.pastedAt)
    const redraw = createRedraw({
      size: PTY_INITIAL_SIZE,
      resize({ cols, rows }) {
        try {
          pty.resize(cols, rows)
        } catch {
          // The process has just ended: node-pty closes its file before it tells of the end. Nobody is left to hear of a size, and from a
          // timer this would be an error of the whole app.
        }
      },
      // Steady: no trust question waits or was answered just now.
      mayBegin: () => s.steady && s.gate.open() && s.queue.length === 0 && s.own.length === 0 && !isPasting() && !isJustAfter(s.launchedAt),
      isPasting
    })
    const s: Live = { ticketId, ...launched, redraw, follower: createFollower(), gate: createPasteGate({ canAskToResume: prefillText === undefined, now: deps.now }), queue: [], own: [], steady: false, isQuiet: false, sent: [], pastedAt: -Infinity, chunks: 0, readAt: 0, exited: false, launchedAt: deps.now(), stopped: false, answered: false, testTexts: {} }
    live.set(ticketId, s)
    buffers.set(ticketId, createScrollback())
    emit(runningListeners, [...live.keys()])
    pty.onData((chunk) => onChunk(ticketId, s, chunk))
    pty.onExit(({ exitCode }) => {
      s.exited = true
      ended.set(ticketId, (ended.get(ticketId) ?? new Set()).add(pty.pid))
      // The token goes with the process, so a late hook gets 401 and nothing maps it to the ticket any more.
      revoke(s)
      const lost = s.queue.flatMap((e) => (e.kind && ONE_AT_A_TIME[e.kind]) ?? [])
      clearTimers(s)
      // Before the ticket's place is given up below: a new conversation takes it over, and nothing finds it free in between.
      if (!quitting && !s.stopped && exitCode !== 0 && deps.now() - s.launchedAt <= EARLY_EXIT_MS) endedAtOnce(ticketId, s, exitCode, lost)
      if (live.get(ticketId) === s) live.delete(ticketId)
      tellGone(ticketId)
      emit(runningListeners, [...live.keys()])
      if (quitting) return
      // Nothing else records that the process is gone, so the ticket would look busy forever.
      void deps.store
        .appendEvent(ticketId, { kind: 'session-end', at: deps.now(), sessionId: s.sessionId, reason: 'process-exit' })
        .catch(() => undefined)
    })
    if (prefillText !== undefined) queuePrefill(ticketId, s, prefillText, 'ticket')
    return s
  }

  /**
   * The user's lines and the enabled pack's for this ticket's type.
   * Neither can stop a launch: a pack that is gone or fails its check is left out.
   * A pack whose text no longer has the hash saved with the choice (edited or replaced since, or chosen before hashes
   * were saved) is left out too, until it is read and chosen again (final review I1).
   */
  async function promptOptions(ticket: Ticket, settings: Settings): Promise<{ additions: string; pack: PromptExtras['pack']; portVariable: string; commits?: string }> {
    const id = settings.promptPackId
    const found = id === undefined ? null : await Promise.resolve().then(() => deps.promptPacks?.get(id) ?? null).catch(() => null)
    const pack = found !== null && found.hash === settings.promptPackHash ? found.pack : null
    const additions = settings.promptAdditions[ticket.source]
    const repo = ticket.repoPath
    // The pack's lines go in their own fenced block, never labelled as the user's (composePrompt).
    // Not of a Slack ticket: its key is no key of the team.
    const commits = ticket.source === 'slack' ? undefined : commitLine((await branchesOf((await repoOf(settings, ticket))?.path ?? repo))?.commits, ticket.key)
    return { additions, pack: pack ? { name: pack.name, text: pack.additions[ticket.source] } : undefined, portVariable: portVariableOf(await repoOf(settings, ticket)), ...(commits && { commits }) }
  }

  const branchesOf = async (repo: string | undefined): Promise<Awaited<ReturnType<BranchDesk['of']>> | undefined> =>
    repo === undefined ? undefined : deps.branchesOf?.(repo).catch(() => undefined)

  /** The new branch of a ticket when the user names none, as the Start window shows it. */
  async function newBranchFor(ticket: Ticket, repoPath: string, repo: RepoSettings | undefined): Promise<string> {
    // Under the path that Settings has, which is the one that was looked at.
    const form = (await branchesOf(repo?.path ?? repoPath))?.branches?.form
    return branchNameFor(ticket, { template: repo?.branchTemplate, own: repo?.ownTemplate, form, inOwnFolder: await isInOwnFolder(ticket, repoPath) })
  }

  /** `ticket` carries the start mode it runs in: no repo copy always runs in plan mode (I8). */
  async function launch(ticket: Ticket, mode: 'new' | 'resume', sessionId: string, cwd: string, how: { options?: StartOptions; unsent?: boolean; hasOldNames?: boolean } = {}): Promise<Live> {
    const binary = await deps.claudeBinary()
    if (!binary) throw new Error('Claude Code is not installed')
    const caps = await deps.caps()
    if (!caps.supported) throw new Error(`Update Claude Code to ${caps.floor} or newer (found ${caps.version})`)
    if (!TICKET_ID_PATTERN.test(ticket.id)) throw new Error(`Invalid ticket id: ${ticket.id}`)

    const systemPromptFile = join(deps.promptsDir, `${ticket.id}.md`)
    const settings = await deps.store.readSettings()
    const others = await othersOf(ticket.id)
    const handovers = mode === 'new' ? await handoversOf(others) : undefined
    const folder = isTakenOver(ticket) ? (ticket.worktreePath ?? cwd) : cwd
    // Not without a repo: a session that was taken over can be in any folder, as in the home folder with all that lies there.
    const code: CodeOf | undefined = ticket.repoPath !== undefined && (await deps.offersCode?.(ticket.repoPath)) ? { folder, repo: ticket.repoPath } : undefined
    await writeText(systemPromptFile, ticketSystemPrompt(ticket, { ...(await promptOptions(ticket, settings)), hasOldNames: how.hasOldNames, others, hasCode: code !== undefined }))

    // Rewritten on every launch so a resumed session posts to this launch's port.
    // One after another; a write that failed has failed its own launch, and not this one.
    pluginWrite = pluginWrite.catch(() => undefined).then(() => writePlugin(deps.pluginDir, { port: deps.server.port, extendedHooks: caps.extendedHookEvents, planHook: caps.planHook, questionHook: caps.planHook, memoryHooks: caps.memoryHooks }))
    await pluginWrite

    const spec: LaunchSpec = {
      sessionId,
      mode,
      pluginDir: deps.pluginDir,
      systemPromptFile,
      permissionMode: ticket.startMode === 'no-copy' || (ticket.plansFirst && (mode === 'new' || how.unsent)) ? 'plan' : ticket.permissionMode,
      model: ticket.model,
      effort: ticket.effort,
      // Each skill by its whole name: it is text of the app and gives no permission, so there is nothing to ask the user.
      allowedTools: [APP_TOOL('update_summary'), ...(code ? [CODE_TOOL] : []), ...SESSION_SKILLS.map((s) => `Skill(${s.id})`)],
      extraArgs: caps.appendSystemPromptFile ? undefined : ['--append-system-prompt', await readFile(systemPromptFile, 'utf8')],
      sessionSettings: {
        ...(settings.readableStyle && { outputStyle: READABLE_STYLE_ID }),
        ...(settings.attribution === 'off' && { attributionOff: true }),
        // Of a ticket session alone: no other run of the app is given these (args.ts).
        connectorsOff: settings.sessionConnectorsOff,
        pluginsOff: settings.sessionPluginsOff
      }
    }
    const args = buildClaudeArgs(spec, caps)
    const token = randomBytes(32).toString('hex')
    const env = buildSessionEnv(process.env, { token, port: portOf(ticket.port, await repoOf(settings, ticket)) })
    if (cancelled.has(ticket.id)) throw new Error(START_CANCELLED)
    deps.server.registerSession(token, sessionId, ticket.id, ...(code ? [code] : []))
    let pty: PtyLike
    try {
      pty = deps.pty(binary, args, { cwd, env, ...PTY_INITIAL_SIZE })
    } catch (e) {
      deps.server.revokeSession(token)
      throw e
    }
    const launched = { pty, sessionId, token, folder: { key: ticket.key, path: folder }, options: how.options, unsent: how.unsent ?? false, hearsPlans: caps.planHook, inPlanMode: args.includes('--permission-mode') }
    const s = attach(ticket.id, launched, mode === 'new' ? startingMessage(ticket, others, handovers) : undefined)
    // One whose page could not be read is not told for good: "Tell Claude" tries it again.
    if (mode === 'new') s.gave = others.filter((t) => handovers?.get(t.id)?.isPart !== true)
    return s
  }

  /** The tickets that are joined to this one (docs/architecture/joined.md). When they cannot be read, the page says that Claude does not know of them. */
  const handoversOf = async (others: readonly Ticket[]): Promise<Handovers> =>
    new Map((await Promise.all(others.map(async (t): Promise<Array<[string, Handover]>> => {
      const its = await deps.handover?.(t).catch((err: unknown) => {
        console.error(`The handover of ${t.id}`, err)
        return UNREAD
      })
      return its ? [[t.id, its]] : []
    }))).flat())
  const othersOf = async (ticketId: string): Promise<readonly Ticket[]> => {
    const row = await deps.store.listAll().then((all) => rowIn(all, ticketId), () => undefined)
    return row?.id === ticketId ? othersIn(row) : []
  }
  /** Their texts stand in the draft of this conversation. One that was separated since, or joined to another one, has no note of it. */
  async function noteGiven({ gave = [], sessionId }: Live): Promise<void> {
    for (const t of gave) {
      const saved = await deps.store.update(t.id, (cur) => (leadIdOf(cur) === leadIdOf(t) ? { ...cur, toldIn: { sessionId, at: deps.now() } } : cur)).catch(() => undefined)
      if (saved) emit(ticketListeners, saved)
    }
  }

  /**
   * Records the launch through store.update (serialised with syncs and Mark done); a failed write kills the process (M8).
   * `changes` go onto the stored copy at write time: a long setup may have let someone edit the ticket meanwhile.
   */
  async function finish(live_: Live, ticketId: string, changes: Partial<Ticket>, mode: 'new' | 'resume'): Promise<Ticket> {
    try {
      const saved = await deps.store.update(ticketId, (cur) => {
        const at = deps.now()
        const before = live_.wrote
        // After a Resume that a new conversation replaces, still what was there before that Resume. But news in between have a time
        // of their own, which stays as it does after any other launch.
        const isNewer = before !== undefined && before.at !== cur.updatedAt
        live_.wrote = { was: { ...(before?.was ?? cur), ...(isNewer && { updatedAt: cur.updatedAt }) }, at }
        // Marked done since the process was spawned: that is the later word.
        return { ...(before?.at === cur.updatedAt ? withTime(cur, at) : cur), ...changes, folderRemoved: undefined, done: cur.done && cancelled.has(ticketId), updatedAt: at }
      })
      await deps.store.appendEvent(ticketId, { kind: 'session-launched', at: deps.now(), sessionId: live_.sessionId, mode, ...(live_.inPlanMode && { inPlanMode: true }) })
      await noteGiven(live_)
      return saved
    } catch (e) {
      live_.exited = true
      live_.stopped = true
      clearTimers(live_)
      revoke(live_)
      if (live.get(ticketId) === live_) live.delete(ticketId)
      live_.pty.kill()
      emit(runningListeners, [...live.keys()])
      await putBack(ticketId, live_.wrote).catch(() => undefined)
      throw e
    }
  }

  /** The launch once it is written down. Marked done meanwhile, it was cancelled. */
  async function recorded(ticketId: string, launched: Promise<Ticket>): Promise<Ticket> {
    const saved = await launched
    if (!cancelled.has(ticketId)) return saved
    // Marked done before the launch was written: the window does not know where the ticket works now. Marked done after it, `saved`
    // is out of date, and Mark done's own write tells the window.
    if (saved.done) emit(ticketListeners, saved)
    throw new Error(START_CANCELLED)
  }

  /**
   * Claude Code kept no conversation for a draft that was never sent, so a new one starts in the same folder with the ticket's
   * text as its draft. Resume has returned by now: the window hears of it through the listeners. `lost`: what is said of
   * the requests that were still to be typed. They go with the old process: behind the ticket's text they would be a part of that message.
   */
  async function startOver(ticketId: string, folder: { key: string; path: string }, ended: Live, lost: string[]): Promise<void> {
    const slot = takeSlot(ticketId)
    slot.folder = folder
    let problem: StartProblem | undefined
    try {
      await ended.recorded
      const ticket = await deps.store.get(ticketId)
      if (!ticket) throw new Error(`Unknown ticket: ${ticketId}`)
      const sessionId = randomUUID()
      // Not `unsent`: this happens at most once for a Resume.
      const started = await launch(ticket, 'new', sessionId, folder.path)
      started.wrote = ended.wrote
      started.recorded = finish(started, ticketId, { sessionId, madeAgain: undefined }, 'new')
      emit(ticketListeners, await recorded(ticketId, started.recorded))
      for (const notice of lost) emit(noticeListeners, ticketId, notice)
    } catch (e) {
      // Marked done or quitting meanwhile: nobody waits for it.
      if (cancelled.has(ticketId)) return
      await putBack(ticketId, ended.wrote).catch(() => undefined)
      if (cancelled.has(ticketId)) return
      problem = { message: e instanceof Error ? e.message : String(e) }
    } finally {
      freeSlot(ticketId, slot)
    }
    // Last: who hears of it may press Resume at once.
    if (problem) emit(startFailedListeners, ticketId, problem)
  }

  /**
   * The key of another ticket that already works in `path`, if any (M13): by its live session, or by its file. Rejects for a folder of the user's own, and
   * for one that may be: what a start takes for its own the app may remove later.
   */
  async function ownerOf(ticketId: string, repo: string, path: string, branch: string | undefined): Promise<string | undefined> {
    const target = await realPathOf(path)
    const { tickets, unread } = await deps.store.listWithUnread()
    const users = await usersFolderAt(tickets, repo, path)
    if (users?.how === 'is') {
      const key = oneLine(users.key)
      throw new WorkspaceError('users-folder', `${branch ?? 'That branch'} is checked out in your own folder, ${path}, where you had begun ${key}. The app starts nothing new there. Pick another branch, or press Resume on ${key}.`)
    }
    const saved = tickets.flatMap((t) => [t.worktreePath, t.id === ticketId ? t.setupPendingFor : undefined].flatMap((p) => (p === undefined ? [] : [{ ticketId: t.id, key: t.key, path: p }])))
    let isIts = false
    for (const f of [...folders(), ...saved]) {
      if ((await realPathOf(f.path)) !== target) continue
      if (f.ticketId !== ticketId) return f.key
      isIts = true
    }
    const why = isIts ? undefined : mayBeUsers(unread)
    if (why !== undefined) throw new WorkspaceError('users-folder', `${path} ${why}.`)
    return undefined
  }

  /**
   * Rejects when a session of another ticket runs or starts in `path`: two tickets can have one key, and so one folder. Without a repo
   * copy they share the main checkout on purpose.
   */
  async function mustBeFree(ticket: Ticket, path: string): Promise<void> {
    if (ticket.startMode === 'no-copy') return
    const target = await realPathOf(path)
    for (const f of folders()) {
      if (f.ticketId === ticket.id || (await realPathOf(f.path)) !== target) continue
      const other = await deps.store.get(f.ticketId).catch(() => null)
      // In a folder of his own the user can have begun two sessions himself. In a worktree of the app there is one, whoever comes.
      if (isTakenOver(ticket) && other && isNotTheApps(other)) continue
      const title = other ? ` (${shorten(oneLine(other.title), TITLE_CHARS)})` : ''
      throw new Error(`Claude Code works in this folder for another ticket, ${oneLine(f.key)}${title}: ${path}. Stop that session first, then try again.`)
    }
  }

  /** The tickets that say a worktree still needs its setup command, and mean the one at `path`; `folder` is how each names it. */
  async function setupPendingIn(path: string): Promise<Array<{ id: string; folder: string }>> {
    const target = await realPathOf(path)
    const found: Array<{ id: string; folder: string }> = []
    for (const t of await deps.store.list()) {
      if (t.setupPendingFor !== undefined && (await realPathOf(t.setupPendingFor)) === target) found.push({ id: t.id, folder: t.setupPendingFor })
    }
    return found
  }

  const repoOf = async (settings: Settings, t: Pick<Ticket, 'repoPath'>): Promise<RepoSettings | undefined> => (t.repoPath === undefined ? undefined : findRepoSettings(settings, t.repoPath))

  /** Runs the repo's setup command where a ticket still waits for it in this folder. Nothing begins in a start that was cancelled. True: it ran. */
  async function runDueSetup(ticketId: string, slot: Slot, path: string, command: string | undefined, port: PortVariable): Promise<boolean> {
    const pending = command ? await setupPendingIn(path) : []
    if (!command || pending.length === 0) return false
    // Cancelled while git made the worktree: nothing more begins, least of all while the app quits.
    if (cancelled.has(ticketId)) throw new Error(START_CANCELLED)
    slot.setup = runSetup(path, command, undefined, port)
    const setup = await slot.setup.done
    if (!setup.ok) throw new Error(`Setup command failed:\n${tail(plainLines(setup.output))}`)
    for (const { id, folder } of pending) {
      await deps.store.update(id, (cur) => {
        // The command can take minutes: by now the ticket may wait for the setup of another folder.
        if (cur.setupPendingFor !== folder) return cur
        const next: Ticket = { ...cur }
        delete next.setupPendingFor
        return next
      })
    }
    return true
  }

  /** The second half of a double click is no answer to what has just been said, and a press of tomorrow neither. */
  const ANSWER_MS = { from: 1000, to: 600_000 }
  /** An answer counts for the steps that follow at once. */
  const HEARD_MS = 5000

  /**
   * Rejects while the conversation is open somewhere else: in another ticket of the app, in a terminal, or in the background of Claude Code. When nobody
   * can tell, a ticket of the app goes on, and one that was taken over at the user's second press.
   */
  async function mustBeOpenNowhere(slot: Slot, ticket: Resumable): Promise<void> {
    const { id: ticketId, sessionId } = ticket
    slot.sessionId = sessionId
    // Before the list: that tells of a process, and not that it is one of the app.
    const [other] = [...[...live.values()].filter((s) => !s.exited && s.sessionId === sessionId).map((s) => s.ticketId), ...[...starting].flatMap(([id, s]) => (s.sessionId === sessionId ? [id] : []))].filter((id) => id !== ticketId)
    if (other !== undefined) {
      const key = (await deps.store.get(other).catch(() => undefined))?.key
      throw new Error(`${OPEN_IN} ${key === undefined ? 'another ticket' : oneLine(key)} already. Stop that session first, then press Resume.`)
    }
    const { heard } = slot
    // Within one press a list that did not come is not waited for again. A ticket of the app goes on without it anyway.
    if (heard && (heard.found.is === 'unknown' || (deps.now() >= heard.at && deps.now() - heard.at < HEARD_MS))) return
    const found: Elsewhere = (await deps.openElsewhere?.({ sessionId, folder: ticket.worktreePath }, (pid) => ended.get(ticketId)?.has(pid) === true)) ?? { is: 'unknown', reason: 'This app cannot ask Claude Code.' }
    slot.heard = { found, at: deps.now() }
    const toldAt = toldUnknown.get(ticketId)
    toldUnknown.delete(ticketId)
    const worktree = isInUsersWorktree(ticket) ? ticket.worktreePath : undefined
    if (found.is === 'open') throw new Error(openWords(found, worktree))
    if (found.is === 'free' || !isTakenOver(ticket)) return
    // To the press, and not to the answer of this question: that can take two seconds, in which nobody reads what was said.
    const since = toldAt === undefined ? 0 : (slot.pressedAt ?? deps.now()) - toldAt
    if (since >= ANSWER_MS.from && since <= ANSWER_MS.to) return
    toldUnknown.set(ticketId, deps.now())
    throw new Error(unknownWords(found.reason, worktree))
  }

  type Placed = Ticket & { worktreePath: string }
  type Resumable = Placed & { sessionId: string }

  /** The ticket, with a conversation and a folder to go on in, whether that is there or not. */
  async function resumable(ticketId: string): Promise<Resumable> {
    const ticket = await deps.store.get(ticketId)
    if (!ticket) throw new Error(`Unknown ticket: ${ticketId}`)
    const { sessionId, worktreePath } = ticket
    if (!sessionId || !worktreePath) throw new Error('Nothing to resume: start the ticket first')
    if (!isSessionId(sessionId)) throw new Error("This ticket's saved session id is invalid. Start a fresh session.")
    return { ...ticket, sessionId, worktreePath }
  }

  const savedRepoOf = async (t: Ticket): Promise<RepoSettings | undefined> => repoOf(await deps.store.readSettings(), t)

  /** What Claude did in this conversation while the app had its old name, it may do again. */
  const hasOldCall = (e: TdEvent): boolean => e.kind === 'tool-start' && (namesOld(e.tool) || (e.tool === 'Skill' && Object.values(e.input).some((v) => typeof v === 'string' && namesOld(v))))

  /** Goes on in the ticket's folder, which is there and its own. */
  async function resumeIn(slot: Slot, ticket: Resumable): Promise<Ticket> {
    const { id: ticketId, sessionId, worktreePath: cwd } = ticket
    await mustBeFree(ticket, cwd)
    await mustBeOpenNowhere(slot, ticket)
    // Before the setup: what that writes would stand in the way of making the folder anew.
    if (!isNotTheApps(ticket) && (await halfMadeAt(cwd))) throw new Error(`${HALF_MADE}: ${cwd}`)
    const { expects, expectsCommit } = ticket.madeAgain ?? {}
    if (expects !== undefined || expectsCommit !== undefined) {
      const now = await lastSeenIn(cwd, ticket.repoPath ?? cwd)
      const branch = now?.branch
      // On no branch another commit would be another work. More on top of it is the user's.
      if (expects === undefined && expectsCommit !== undefined && !(now && branch === undefined && (await isAncestor(cwd, expectsCommit, now.commit)))) {
        const at = expectsCommit.slice(0, 12)
        throw new Error(
          `The folder that was made again is on ${plainLines(branch ?? 'no branch')}${now ? ` at ${now.commit.slice(0, 12)}` : ''}, and should be on no branch at ${at}: ${cwd}. A git hook in this repo may switch branches. Run “git switch --detach ${at}” in the folder, then try again.`
        )
      }
      if (expects !== undefined && branch !== expects) {
        throw new Error(`The folder that was made again is on ${plainLines(branch ?? 'no branch')}, not on ${plainLines(expects)}: ${cwd}. A git hook in this repo may switch branches. Switch the folder to that branch, then try again.`)
      }
    }
    const repo = await savedRepoOf(ticket)
    const port = await deps.ports?.forLaunch(ticketId, cwd)
    // Never in a folder of the user's own. It can take minutes, in which he can have opened the conversation himself.
    if (!isTakenOver(ticket) && (await runDueSetup(ticketId, slot, cwd, repo?.setupCommand, portOf(port, repo)))) await mustBeOpenNowhere(slot, ticket)
    // The log must know this conversation: one that cannot be read looks empty, and says nothing about what was sent.
    const log = (await deps.store.readEvents(ticketId)).filter((e) => e.sessionId === sessionId)
    // What was said before a session was taken over is not in the log, so that says nothing. A new conversation never begins in his folder by itself.
    const unsent = !isTakenOver(ticket) && log.some((e) => e.kind === 'session-launched') && !log.some((e) => e.kind === 'prompt')
    // Where the folder is now, and not where it was put: a hook of the repo or the user can have changed that.
    const tell = ticket.madeAgain ? madeAgainNote(ticket.repoPath === undefined ? undefined : await lastSeenIn(cwd, ticket.repoPath).catch(() => undefined)) : undefined
    const started = await launch({ ...ticket, port }, 'resume', sessionId, sessionFolder(ticket) ?? cwd, { unsent, hasOldNames: log.some(hasOldCall) })
    started.tell = tell
    started.recorded = finish(started, ticketId, {}, 'resume')
    return recorded(ticketId, started.recorded)
  }

  async function look(ticket: Placed): Promise<Look> {
    const events = (await deps.store.readEvents(ticket.id)).filter((e) => e.sessionId === ticket.sessionId)
    const setupCommand = (await savedRepoOf(ticket))?.setupCommand
    const usedAt = events.at(-1)?.at
    return lookAtFolder(ticket, { tickets: await deps.store.list(), now: deps.now(), ...(setupCommand && { setupCommand }), ...(usedAt !== undefined && { usedAt }) })
  }

  /** Makes the ticket's folder as `plan` says, or rejects. Returns what is there instead, when it came back by itself meanwhile. */
  async function make(ticket: Placed, plan: RestorePlan): Promise<FolderLook | undefined> {
    const { id: ticketId } = ticket
    const { path, setupCommand } = plan
    if (cancelled.has(ticketId)) throw new Error(START_CANCELLED)
    // Before the folder is made: the app can quit right after it, and the next Resume then runs the command and tells Claude.
    await deps.store.update(ticketId, (cur) => ({ ...cur, madeAgain: {}, folderRemoved: undefined, ...(setupCommand !== undefined && { setupPendingFor: path }) }))
    try {
      await makeFolder(plan)
    } catch (e) {
      const nothingMade = (): Promise<Ticket> => deps.store.update(ticketId, (cur) => ({ ...cur, madeAgain: ticket.madeAgain, setupPendingFor: ticket.setupPendingFor, folderRemoved: ticket.folderRemoved }))
      // Put back meanwhile, from the Trash: it is as it was, with all that was never saved in git.
      if (e instanceof PlaceTaken && (await isWorktreeOf(path, plan.repo).catch(() => false))) {
        await nothingMade()
        return (await look(ticket)).shown
      }
      // When a hook of the repo failed at the end, the folder is there, and all of this is still to do.
      const left = await lastSeenIn(path, plan.repo).catch(() => undefined)
      if (!left) await nothingMade()
      // Only while that is put right does anything start in it.
      else if (left.branch !== plan.branch || (plan.branch === undefined && left.commit !== plan.commit)) {
        await deps.store.update(ticketId, (cur) => ({ ...cur, madeAgain: plan.branch === undefined ? { expectsCommit: plan.commit } : { expects: plan.branch } }))
      }
      throw new Error(`Could not make the folder again: ${tail(plainLines(e instanceof Error ? e.message : String(e)))}`)
    }
    return undefined
  }

  /** The tickets whose folder is being made again without a session. Each says at its end whether the ticket was marked done meanwhile, and never rejects. */
  const making = new Map<string, Promise<boolean>>()
  /** The tickets whose folder is being looked at, and whether another turn has ended meanwhile. */
  const looking = new Map<string, { again: boolean }>()

  async function noteWork(ticketId: string): Promise<void> {
    const busy = looking.get(ticketId)
    if (busy) {
      busy.again = true
      return
    }
    const look = { again: true }
    looking.set(ticketId, look)
    while (look.again && !quitting) {
      look.again = false
      await noteOnce(ticketId).catch(() => undefined)
    }
    looking.delete(ticketId)
  }

  async function noteOnce(ticketId: string): Promise<void> {
    const t = await deps.store.get(ticketId)
    if (!t?.worktreePath || !t.repoPath || isNotTheApps(t)) return
    const lastSeen = await workSeenIn(t.worktreePath, t.repoPath)
    if (!lastSeen || (lastSeen.commit === t.lastSeen?.commit && lastSeen.branch === t.lastSeen.branch)) return
    // Not a change of the ticket: its time stays, and so does its place in the list.
    await deps.store.update(ticketId, (cur) => (cur.worktreePath === t.worktreePath && cur.startMode === t.startMode ? { ...cur, lastSeen } : cur))
  }

  function stopOne(ticketId: string): void {
    const slot = starting.get(ticketId)
    if (slot) cancelled.add(ticketId)
    // The start goes on once it is gone, and finds itself cancelled.
    slot?.setup?.cancel()
    const s = live.get(ticketId)
    if (!s || s.exited) return
    s.stopped = true
    clearTimers(s)
    revoke(s)
    s.pty.kill()
  }

  function inTheWay(ticketId: string): 'question' | 'paste' | 'text' | undefined {
    const s = live.get(ticketId)
    if (!s) return undefined
    if (hasQuestion(s)) return 'question'
    if (s.queue.length > 0 || s.own.length > 0) return 'paste'
    return s.gate.mayHoldText() || mayHavePlan(s) ? 'text' : undefined
  }

  return {
    async start(ticketId, opts) {
      if (live.has(ticketId) || starting.has(ticketId)) throw new Error('Session already running')
      const slot = takeSlot(ticketId)
      try {
        const ticket = await deps.store.get(ticketId)
        if (!ticket) throw new Error(`Unknown ticket: ${ticketId}`)
        const repoPath = opts.repoPath ?? ticket.repoPath
        if (!repoPath) throw new Error('Pick a repository first')
        if (!(await deps.claudeBinary())) throw new Error('Claude Code is not installed')

        const repo = await findRepoSettings(await deps.store.readSettings(), repoPath)
        let workspace
        try {
          workspace = await prepareWorkspace(repoPath, {
            mode: opts.mode,
            key: ticket.key,
            branch:
              opts.branch ??
              (opts.mode === 'new-branch' ? await newBranchFor(ticket, repoPath, repo) : undefined),
            async ownerOf(path) {
              await mustNotBeGoing(path)
              return ownerOf(ticketId, repoPath, path, opts.branch)
            },
            // First of all: whatever goes wrong from here on, a quit included, the next start in that worktree runs the command.
            beforeCreate: async (path) => {
              slot.folder = { key: ticket.key, path }
              if (repo?.setupCommand) await deps.store.update(ticketId, (cur) => ({ ...cur, setupPendingFor: path }))
            }
          })
        } catch (e) {
          if (e instanceof WorkspaceError) throw e
          throw new Error(`Could not prepare the workspace: ${tail(plainLines(e instanceof Error ? e.message : String(e)))}`)
        }
        const { path: worktreePath, branch } = workspace
        slot.folder = { key: ticket.key, path: worktreePath }
        await mustNotBeGoing(worktreePath)
        const port = await deps.ports?.forLaunch(ticketId, worktreePath)
        await runDueSetup(ticketId, slot, worktreePath, repo?.setupCommand, portOf(port, repo))

        const sessionId = randomUUID()
        // No repo copy runs in the user's main checkout, so always in plan mode, kept for Resume (I8).
        const plan = opts.mode === 'no-copy' ? { permissionMode: 'plan' as const } : {}
        // Of this start alone, or the next Resume would keep Claude from going on with a plan that was approved.
        const plansFirst = opts.plan
        // Always both: a start without a choice is Claude Code's own, whatever the ticket had before.
        const choice: ModelChoice = { model: opts.model, effort: opts.effort }
        const started = await launch({ ...ticket, port, repoPath, startMode: opts.mode, ...plan, ...choice, plansFirst }, 'new', sessionId, worktreePath, { options: { ...opts, repoPath } })
        started.recorded = finish(started, ticketId, { repoPath, worktreePath, branch, startMode: opts.mode, sessionId, lastSeen: undefined, madeAgain: undefined, ...plan, ...choice, plansFirst }, 'new')
        return await recorded(ticketId, started.recorded)
      } catch (e) {
        throw cancelled.has(ticketId) ? new Error(START_CANCELLED) : e
      } finally {
        freeSlot(ticketId, slot)
      }
    },

    async resume(ticketId, pressedAt = deps.now()) {
      // An Undo brings its folder back at this moment. Without one the place is taken at once, or a "Mark done" that comes now would find nothing to stop.
      const undo = making.get(ticketId)
      if (undo && (await undo)) throw new Error(START_CANCELLED)
      if (live.has(ticketId) || starting.has(ticketId)) throw new Error('Session already running')
      const slot = takeSlot(ticketId)
      slot.pressedAt = pressedAt
      try {
        const ticket = await resumable(ticketId)
        const { worktreePath: cwd } = ticket
        slot.folder = { key: ticket.key, path: cwd }
        await mustNotBeGoing(cwd)
        const begins = sessionFolder(ticket) ?? cwd
        // An empty folder is what a clean-up can leave of one: there is nothing in it to go on with, and nothing to lose.
        if (!(await folderThere(begins)) || (!isNotTheApps(ticket) && (await isFree(cwd)))) throw new Error(`${FOLDER_GONE}: ${begins}`)
        await mustBeItsWorktree(ticket, cwd)
        // Removed, and made again for another ticket since.
        if (!isNotTheApps(ticket) && (await takenBy(ticket, await deps.store.list()))) throw new Error(`${FOLDER_GONE}: ${cwd}`)
        return await resumeIn(slot, ticket)
      } catch (e) {
        throw cancelled.has(ticketId) ? new Error(START_CANCELLED) : e
      } finally {
        freeSlot(ticketId, slot)
      }
    },

    lookAtFolder: async (ticketId) => (await look(await resumable(ticketId))).shown,

    async restore(ticketId, seal) {
      if (live.has(ticketId) || starting.has(ticketId)) throw new Error('Session already running')
      const slot = takeSlot(ticketId)
      try {
        const ticket = await resumable(ticketId)
        slot.folder = { key: ticket.key, path: ticket.worktreePath }
        await mustNotBeGoing(ticket.worktreePath)
        if (!(await deps.claudeBinary())) throw new Error('Claude Code is not installed')
        const { shown, plan } = await look(ticket)
        if (!plan || shown.is !== 'gone' || shown.seal !== seal) return { ok: false, folder: shown }
        await mustBeFree(ticket, plan.path)
        await mustBeOpenNowhere(slot, ticket)
        const other = await make(ticket, plan)
        if (other) return { ok: false, folder: other }
        return { ok: true, ticket: await resumeIn(slot, await resumable(ticketId)) }
      } catch (e) {
        throw cancelled.has(ticketId) ? new Error(START_CANCELLED) : e
      } finally {
        freeSlot(ticketId, slot)
      }
    },

    async makeAgain(ticketId) {
      if (live.has(ticketId) || starting.has(ticketId)) throw new Error('Session already running')
      const slot = takeSlot(ticketId)
      let isOver: (isCancelled: boolean) => void = () => undefined
      making.set(ticketId, new Promise<boolean>((resolve) => (isOver = resolve)))
      try {
        const ticket = await deps.store.get(ticketId)
        if (ticket?.worktreePath === undefined) throw new Error('This ticket has no folder')
        const its: Placed = { ...ticket, worktreePath: ticket.worktreePath }
        slot.folder = { key: its.key, path: its.worktreePath }
        await mustNotBeGoing(its.worktreePath)
        const { shown, plan } = await look(its)
        if (plan) await mustBeFree(its, plan.path)
        const now = plan ? ((await make(its, plan)) ?? { is: 'there' as const }) : shown
        return now.is === 'there' ? { ok: true, ticket: (await deps.store.get(ticketId)) ?? ticket } : { ok: false, folder: now }
      } catch (e) {
        throw cancelled.has(ticketId) ? new Error(START_CANCELLED) : e
      } finally {
        // Asked before: with its place the ticket's mark goes too.
        const isCancelled = cancelled.has(ticketId)
        freeSlot(ticketId, slot)
        making.delete(ticketId)
        isOver(isCancelled)
      }
    },

    write(ticketId, data) {
      const s = live.get(ticketId)
      if (!s || s.exited) return
      // Ctrl+C, Ctrl+D and Esc count too; what the terminal sends by itself does not.
      if (isUserAnswer(data) || /[\x03\x04]/.test(data) || data === '\x1b') s.answered = true
      const pasting = s.gate.pasting()
      if (s.gate.input(data, doingNow(s))) {
        // The user answered a question: new output must arrive before the quiet period starts.
        s.timer?.()
        s.timer = undefined
        s.isQuiet = false
        unsteady(s)
      }
      if (pasting || data.includes(PASTE_END)) s.pastedAt = deps.now()
      if (pasting || isByUser(data)) emit(typedListeners, ticketId)
      s.pty.write(data)
      if (s.gate.pasting() !== pasting) pasteChanged(ticketId, s)
    },

    resize(ticketId, cols, rows) {
      const s = live.get(ticketId)
      if (s && !s.exited) s.redraw.told({ cols, rows })
    },

    prefill(ticketId, text, kind = 'ticket') {
      const s = live.get(ticketId)
      if (!s || s.exited) return 'not-ready'
      if (kind !== 'plan' && mayHavePlan(s)) return 'text-in-prompt'
      const isWaiting = s.queue.some((e) => e.kind === kind)
      if (kind === 'tests' || kind === 'test-plan') {
        const typed = s.testTexts[kind]
        if (!isWaiting && typed !== undefined && s.gate.mayHold(sanitizePaste(typed))) return 'text-in-prompt'
        s.testTexts[kind] = text
      }
      if (!(kind in ONE_AT_A_TIME) || !isWaiting) queuePrefill(ticketId, s, text, kind)
      return 'ok'
    },
    askPlan(ticketId, text) {
      const s = live.get(ticketId)
      if (!s || s.exited) return 'not-ready'
      if (!s.hearsPlans) return 'no-hook'
      if (s.queue.some((e) => e.kind === 'plan')) return 'ok'
      if (s.queue.length > 0 || s.own.length > 0 || !s.gate.isEmpty()) return 'text-in-prompt'
      s.planText = text
      queuePrefill(ticketId, s, text, 'plan')
      return 'ok'
    },
    hearsPlans: (ticketId) => live.get(ticketId)?.hearsPlans ?? false,
    prefillPending: (ticketId) => (live.get(ticketId)?.queue.length ?? 0) > 0,
    paste(ticketId, text) {
      const s = live.get(ticketId)
      return s && !s.exited && mayHavePlan(s) ? 'text-in-prompt' : pasteNow(ticketId, text)
    },
    pasteCommand,
    async pasteWhenReady(ticketId, text) {
      const now = pasteNow(ticketId, text)
      const s = live.get(ticketId)
      if (now !== 'not-ready' || !s) return now
      return new Promise((resolve) => void s.own.push(wait(text, resolve, s.own)))
    },
    busy(ticketId) {
      const s = live.get(ticketId)
      if (!s) return starting.has(ticketId) ? ['starting'] : []
      if (s.stopped) return []
      const now = doingNow(s)
      const { runs } = s.follower.now()
      const its: Busy | undefined = now === 'asks' || hasQuestion(s) ? 'asks' : now === 'works' ? 'works' : inTheWay(ticketId) === undefined ? undefined : 'text'
      return [...(its === undefined ? [] : [its]), ...(runs.length > 0 ? [{ runs }] : [])]
    },
    inTheWay,
    whenUp(ticketId) {
      const s = live.get(ticketId)
      if (s?.steady && s.gate.open()) return Promise.resolve(true)
      if (!s && !starting.has(ticketId)) return Promise.resolve(false)
      return new Promise((resolve) => void upWaiters.set(ticketId, [...(upWaiters.get(ticketId) ?? []), resolve]))
    },
    asksTrust: (ticketId) => live.get(ticketId)?.gate.asking() ?? false,
    snapshot(ticketId) {
      live.get(ticketId)?.redraw.replayed()
      return { text: buffers.get(ticketId)?.text() ?? '', seq: seqs.get(ticketId) ?? 0 }
    },
    keepLastScreen(ticketId, lines) {
      if (!live.has(ticketId) && !starting.has(ticketId)) buffers.get(ticketId)?.leave(lines.map(plainLine))
    },
    running: () => [...live.keys()],
    // 0 until node-pty has loaded.
    pids: () => [...live.values()].map((s) => s.pty.pid).filter((pid) => pid > 0),
    active: () => [...new Set([...live.keys(), ...starting.keys()])],
    folders,
    onTyped(cb) {
      typedListeners.add(cb)
      return () => void typedListeners.delete(cb)
    },
    onRunningChanged(cb) {
      runningListeners.add(cb)
      return () => void runningListeners.delete(cb)
    },

    stop: stopOne,

    stopAll() {
      // App quit: the processes go, and their exits are not written down.
      quitting = true
      for (const id of new Set([...starting.keys(), ...live.keys()])) stopOne(id)
    },

    // True from the start of start()/resume() (the workspace, the setup command, the launch) until the process exits.
    isRunning: (ticketId) => live.has(ticketId) || starting.has(ticketId),

    followSession(ticketId, e) {
      const sessionId = e.sessionId
      const s = live.get(ticketId)
      if (s) {
        const hadQuestion = hasQuestion(s)
        s.follower.take(e)
        // Nothing need be printed after the answer.
        if (hadQuestion && !hasQuestion(s)) schedule(ticketId, s)
      }
      if (s && e.kind === 'prompt') s.unsent = false
      if (s && e.kind === 'prompt' && !e.fromHelper) s.gate.sent(e.text)
      // Only the user's own prompt moves the ticket: a late hook from the old conversation (a helper, a tool) must not (I3).
      if (e.kind !== 'prompt' || e.fromHelper) return Promise.resolve()
      if (!isSessionId(sessionId)) {
        // A hook body is not trusted: only a UUID may become the ticket's session (I3).
        deps.debug?.(`Ignored a session id that is not a UUID for ${ticketId}`)
        return Promise.resolve()
      }
      if (!s || s.exited || s.sessionId === sessionId) return Promise.resolve()
      s.sessionId = sessionId
      deps.server.registerSession(s.token, sessionId, ticketId)
      const at = deps.now()
      // Both queued now, in this order, before the caller appends the event that carried the new id.
      const saved = deps.store.update(ticketId, (t) => ({ ...t, sessionId, updatedAt: at }))
      const logged = deps.store.appendEvent(ticketId, { kind: 'session-launched', at, sessionId, mode: 'clear' })
      return Promise.all([saved, logged]).then(() => undefined)
    },

    noteWork,

    contextFor(ticketId, e) {
      const s = live.get(ticketId)
      if (s?.tell === undefined || e.kind !== 'prompt' || e.fromHelper) return undefined
      const { tell } = s
      s.tell = undefined
      void deps.store
        .update(ticketId, (cur) => {
          const next: Ticket = { ...cur }
          delete next.madeAgain
          return next
        })
        .catch(() => undefined)
      return tell
    },

    onData(cb) {
      dataListeners.add(cb)
      return () => void dataListeners.delete(cb)
    },
    onNotice(cb) {
      noticeListeners.add(cb)
      return () => void noticeListeners.delete(cb)
    },
    onTicketChanged(cb) {
      ticketListeners.add(cb)
      return () => void ticketListeners.delete(cb)
    },
    onStartFailed(cb) {
      startFailedListeners.add(cb)
      return () => void startFailedListeners.delete(cb)
    }
  }
}
