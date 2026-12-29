import type { BackgroundTask, TdEvent } from './events'
import { createGoneHelpers } from './goneHelpers'
import { createHelpersAtWork, MAIN } from './helpersAtWork'
import { createOpenQuestions, SOMEONE, type OpenQuestion } from './openQuestions'
import { stripHidden } from './sanitize'
import { shorten } from './text'

export type TicketStatus = 'not-started' | 'working' | 'helpers-running' | 'needs-you' | 'your-turn' | 'ended'

/** SessionEnd reasons after which the same process goes on in another conversation (/clear, /resume). */
const CONVERSATION_SWITCH = new Set(['clear', 'resume'])

/** The reason of the Interrupt that a "No" sends (measured with Claude Code 2.1.358). */
const REFUSED = 'permission_denied'
/** Background tasks that do Claude's work: the turn is not over for the person while one runs. */
const HELPER_TASKS = new Set(['subagent', 'workflow', 'teammate', 'cloud session', 'MCP task'])
/** Background tasks that are commands, such as a dev server: they can run all day and never keep a ticket working. */
const COMMAND_TASKS = new Set(['shell', 'monitor'])

/**
 * True when Claude Code's process is gone, and its helpers and commands with it: it exited, or another one starts (quitting the
 * app writes no session-end). /clear and /resume go on in the same process.
 */
export function processGone(e: TdEvent): boolean {
  if (e.kind === 'session-launched') return e.mode !== 'clear'
  return e.kind === 'session-end' && !(e.reason !== undefined && CONVERSATION_SWITCH.has(e.reason))
}

const MAX_NAME = 60
const nameOf = ({ description = '' }: BackgroundTask): string => shorten(stripHidden(description).replace(/\s+/g, ' ').trim(), MAX_NAME)
const isRunningTask = (t: BackgroundTask): boolean => t.status === 'running'

/** Whether a command still runs behind the turn that is over. */
export const runsCommands = (e: Extract<TdEvent, { kind: 'turn-stop' }>): boolean => e.backgroundTasks.some((t) => isRunningTask(t) && COMMAND_TASKS.has(t.type))

/** The ids of the tasks a Stop lists as running, helpers among them. */
export const runningTaskIds = (e: Extract<TdEvent, { kind: 'turn-stop' }>): Set<string> => new Set(e.backgroundTasks.filter(isRunningTask).map((t) => t.id))

type ToolEvent = Extract<TdEvent, { kind: 'tool-start' | 'tool-end' }>

/** A helper of Claude Code's own, such as the one that suggests the next prompt: its work is not the ticket's. */
const isHidden = (e: ToolEvent): e is ToolEvent & { agentId: string } => e.agentId !== undefined && !e.agentType

type Turn = Exclude<TicketStatus, 'needs-you'>

const isRunning = (turn: Turn): boolean => turn === 'working' || turn === 'helpers-running'

/** What the events so far tell. */
export interface SessionState {
  status: TicketStatus
  /** Of the turn that is running (`turnStartedAt`). */
  startedAt: number | undefined
  /** The commands that run in the background (`backgroundCommands`): the name of each, on one line, or '' where Claude Code gave none. */
  runs: readonly string[]
}

/**
 * Follows a session event by event, and says at any time what the events so far tell. It is the one place with these rules: a whole
 * log goes through it too (`follow`), so who keeps a follower instead of the log comes to the same.
 *
 * Three things are followed side by side:
 * whose turn it is, the helpers that work while Main does not, and the questions still on screen, which win. The helpers at
 * work are partly a guess, which corrects itself when they go on; a question ends only with a helper that is gone for certain
 * (createOpenQuestions). Only a prompt or the start of a call sets work going, so the late end of a cancelled call changes no
 * turn.
 */
export function createFollower(): {
  take(e: TdEvent): void
  now(): SessionState
  /**
   * What is asked and not over yet, the oldest first. Those that were answered in the app are among them until Claude goes on: nobody knows
   * before that whether Claude Code took the answer, so nothing is typed into a terminal while there is any.
   */
  questions(): OpenQuestion[]
} {
  let turn = 'not-started' as Turn
  let startedAt: number | undefined // of the turn that is running, or of the work that goes on without one
  let helpers = createHelpersAtWork()
  let questions = createOpenQuestions()
  const known = new Set<string>() // every helper seen, also by a process that is gone: Main can continue it after a Resume
  let goneHelpers = createGoneHelpers(known)
  const hidden = new Set<string>() // the hidden helpers seen, as a permission request has no agent type
  const typeOf = new Map<string, string>() // of each helper seen
  let runs: readonly string[] = []
  /** A message was typed while Main worked, and Main has not read it: that takes the end of all calls of its step. At a "No" Claude goes on with it, and no event says so. */
  let hasMessageWaiting = false
  const callsOfMain = new Set<string>()
  /** So it is only taken for granted that Main works. A hook of the user can have stopped the message. */
  let isAssumed = false

  const works = (agentId: string | undefined): void => {
    if (agentId === undefined) {
      helpers.mainWorks()
      turn = 'working'
      isAssumed = false
    } else if (turn !== 'working') {
      helpers.works(agentId)
      turn = 'helpers-running'
    }
  }
  /** Main has nothing to do, and what it asked is gone. */
  const mainRests = (): void => {
    questions.over(MAIN)
    questions.drop(SOMEONE)
    hasMessageWaiting = false
    callsOfMain.clear()
    isAssumed = false
    turn = 'your-turn'
  }
  /** Main's turn is over, and with it the helpers that ran inside it. */
  const turnOver = (e?: Extract<TdEvent, { kind: 'turn-stop' }>): void => {
    helpers.turnOver(e && runningTaskIds(e))
    goneHelpers.turnOver(e && new Set(e.backgroundTasks.filter((t) => isRunningTask(t) && !COMMAND_TASKS.has(t.type)).map((t) => t.id)))
    mainRests()
  }
  /** Only the last helper finishing ends "helpers running". */
  const helperOver = (): void => {
    if (turn === 'helpers-running' && !helpers.any()) turn = 'your-turn'
  }

  function take(e: TdEvent): void {
    const atRest = !isRunning(turn)
    if (processGone(e)) {
      helpers = createHelpersAtWork()
      questions = createOpenQuestions()
      goneHelpers = createGoneHelpers(known)
      runs = []
    }
    if ((e.kind === 'tool-start' || e.kind === 'tool-end') && isHidden(e)) {
      hidden.add(e.agentId)
      questions.drop(e.agentId)
      return
    }
    switch (e.kind) {
      case 'permission-request':
        if (e.agentId === undefined || !hidden.has(e.agentId)) works(e.agentId)
        if (e.agentId !== undefined) goneHelpers.works(e.agentId)
        questions.ask(e.agentId ?? MAIN, e.at, e.tool, e.input)
        break
      case 'elicitation':
        questions.ask(SOMEONE, e.at)
        break
      case 'question-answered':
        questions.answer(e.question, e.said, e.at)
        break
      case 'notification':
        // Usually a reminder of a question that is already open; alone, it is the only sign of one.
        if (e.notificationType === 'permission_prompt' && !questions.any() && !questions.justAnswered(e.at)) questions.ask(SOMEONE, e.at)
        if (e.notificationType === 'idle_prompt' && isAssumed) mainRests()
        break
      case 'prompt':
        // Ends no question: it can be typed while one is on screen, which then still waits for its answer.
        if (!e.fromHelper && turn === 'working') hasMessageWaiting = true
        works(undefined)
        runs = []
        break
      case 'tool-start':
        if (e.agentId !== undefined && e.agentType) {
          typeOf.set(e.agentId, e.agentType)
          helpers.seen(e.agentId, e.agentType)
          goneHelpers.works(e.agentId, e.agentType)
          if (e.tool === 'Agent') helpers.callStarts(e.agentId, e)
        }
        if (e.tool === 'Agent') goneHelpers.callStarts(e.agentId ?? MAIN, e)
        questions.callStarts(e.agentId ?? MAIN, e.toolUseId, e.tool, e.input)
        if (e.agentId === undefined) callsOfMain.add(e.toolUseId)
        works(e.agentId)
        break
      case 'tool-end':
        questions.callEnds(e.agentId ?? MAIN, e.toolUseId)
        if (e.agentId === undefined && callsOfMain.delete(e.toolUseId) && callsOfMain.size === 0) hasMessageWaiting = false
        if (e.tool !== 'Agent') break
        helpers.callEnds(e)
        goneHelpers.callEnds(e)
        helperOver()
        break
      case 'helper-stop':
        questions.over(e.agentId)
        helpers.stops(e.agentId)
        goneHelpers.stops(e.agentId)
        helperOver()
        break
      case 'turn-stop':
        turnOver(e)
        runs = e.backgroundTasks.filter((t) => isRunningTask(t) && COMMAND_TASKS.has(t.type)).map(nameOf)
        for (const t of e.backgroundTasks) if (isRunningTask(t) && HELPER_TASKS.has(t.type)) works(t.id)
        break
      // Stop does not fire after Esc (Interrupt does) or after an API error (StopFailure does): the turn is over. Helpers in the
      // background go on after both, and what they asked is still on screen.
      case 'interrupt':
      case 'turn-failed': {
        const isTakenUp = hasMessageWaiting && e.kind === 'interrupt' && e.reason === REFUSED
        turnOver()
        if (isTakenUp) {
          works(undefined)
          isAssumed = true
        }
        break
      }
      // After /clear or /resume the helpers go on; when the process is gone they were forgotten above.
      case 'session-launched':
        mainRests()
        break
      case 'session-end':
        mainRests()
        if (processGone(e)) turn = 'ended'
        break
      case 'summary-updated':
      case 'code-seen':
      case 'model-switched':
      // A shorter memory is no turn.
      case 'memory-shortening':
      case 'memory-shortened':
        break
      default:
        e satisfies never
    }
    for (const helper of goneHelpers.take()) questions.drop(helper)
    // Looked at once the event is dealt with: a Stop that lists helpers is no rest between the turn and their work.
    if (!isRunning(turn)) startedAt = undefined
    else if (atRest || (e.kind === 'prompt' && !e.fromHelper)) startedAt = e.at
  }
  return {
    take,
    now: () => ({ status: questions.any() ? 'needs-you' : turn, startedAt, runs }),
    questions: () =>
      questions
        .all()
        .map((q) => ({ ...q, ...(typeOf.has(q.asker) && { agentType: typeOf.get(q.asker)! }) }))
        .sort((a, b) => a.since - b.since)
  }
}

function followed(events: readonly TdEvent[]): ReturnType<typeof createFollower> {
  const follower = createFollower()
  for (const e of events) follower.take(e)
  return follower
}
const follow = (events: readonly TdEvent[]): SessionState => followed(events).now()

export const deriveStatus = (events: readonly TdEvent[]): TicketStatus => follow(events).status
/** What somebody has to answer, and what was answered in the app and is not over yet. */
export const openQuestions = (events: readonly TdEvent[]): OpenQuestion[] => followed(events).questions()

/**
 * When the turn that is running now began: the time of the person's prompt, or of the first event of work that started
 * without one while neither Main nor a helper was running. The turn goes on while Main waits for an answer, and while only
 * helpers run after it. Undefined when nothing runs.
 */
export const turnStartedAt = (events: readonly TdEvent[]): number | undefined => follow(events).startedAt

/**
 * The shell and monitor tasks still running at the last turn-stop. None once the process that ran them is gone, nor once a new
 * turn began: Claude may stop a command in it, and a turn that ends by Esc or an API error does not tell.
 */
export const backgroundCommands = (events: readonly TdEvent[]): number => follow(events).runs.length

/** When anything last happened in the ticket's session. */
export const lastEventAt = (events: readonly TdEvent[]): number | undefined => events[events.length - 1]?.at

/** What the user and Claude do in a session. How it began or ended is not among them, nor what the app writes, nor what a kill of the process can write. */
const USES: ReadonlySet<TdEvent['kind']> = new Set(['prompt', 'question-answered', 'permission-request', 'tool-start', 'tool-end', 'helper-stop', 'turn-stop'])
/** When its user or Claude last did something in it. */
export const lastUsedAt = (events: readonly TdEvent[]): number | undefined => events.findLast((e) => USES.has(e.kind) && !(e.kind === 'prompt' && e.fromHelper))?.at
