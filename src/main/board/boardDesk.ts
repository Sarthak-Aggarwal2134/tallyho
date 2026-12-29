// The boards of the tickets. All that decides stands here: who may draw, which run draws and when it ends, what is kept, and whether that is
// old. Only a press starts a run (`draw`), and none outlives this desk (`stopAll`).
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import type { BoardState, StepAt, StepCode } from '@shared/board'
import type { CodeGraph } from '@shared/codeGraph'
import type { TdEvent } from '@shared/events'
import type { TicketSummary } from '@shared/summary'
import type { CodeLook } from '@shared/testing/look'
import type { Ticket } from '@shared/ticket'
import { buildBoardArgs, buildBoardEnv } from '../claude/args'
import type { Capabilities } from '../claude/capabilities'
import { startHeadless, type HeadlessEnd, type HeadlessRun } from '../claude/headless'
import { UnreadableFileError, writeText } from '../store/files'
import { openBoardFile, type BoardFile } from './boardFile'
import type { CodeLoan, LendCode } from '../codeTool/codeLoan'
import { BOARD_MODEL, type BoardModel } from './boardModel'
import { boardMessage, boardPrompt, BOARD_SCHEMA } from './boardPrompt'
import { createBoardReader, NO_FORM, TOO_LONG_MINUTES, type BoardReader } from './boardStream'
import { fitBoard } from './fitBoard'
import { packageFolders } from './packages'
import { createPlaceLook } from './places'
import { createStepLook, readStep, type StepWhere } from './steps'
import { changedLinesOf, listChange, tellChange, type TicketChange } from './ticketDiff'

export interface BoardLimits {
  /** Drawings at the same time, of all tickets. */
  atOnce: number
  runMs: number
  /** So long a window waits for what git and Claude Code say. What comes later is told. */
  lookMs: number
}
export const BOARD_RUN_LIMITS: BoardLimits = { atOnce: 2, runMs: TOO_LONG_MINUTES * 60_000, lookMs: 1000 }

const CANNOT = {
  noFolder: 'This ticket has no folder yet, so there is no change to draw.',
  noRepo: 'This ticket works without a repository, so there is no change to draw.',
  gone: "The ticket's folder is not there: resume the ticket to bring it back, then draw the board.",
  noClaude: 'Claude Code was not found on this Mac: install it, then draw the board.',
  noVersion: 'Claude Code could not be asked for its version: try again.',
  old: 'This Claude Code is too old to draw a board: update it, then try again.',
  nothing: 'Nothing has changed on this ticket yet, so there is nothing to draw.',
  takenBack: 'The change that Claude looked at is not there any more, and nothing else is changed on this ticket.',
  noGit: 'Git could not say what changed in the folder of this ticket: look at the Changes tab.'
}
const BUSY = 'Boards of other tickets are being drawn: wait for one of them, or stop it, then draw this one.'
const AWAY = "The ticket's folder is being removed or made again: draw the board when that is done."
const MOVED = 'The ticket got another folder in the middle, so the app ended the drawing: draw the board again.'
const NEWS = 'The ticket changed while the app looked at its code, so nothing was drawn: draw the board again.'
const NOT_STARTED = 'The drawing could not be started: try again.'
const NOT_FINISHED = 'The answer of Claude could not be read: draw the board again.'
const NOT_SAVED = 'The board could not be saved. It stays here until the app is closed.'

export interface BoardDeskDeps {
  root: string
  /** Rewritten before each run. */
  promptFile: string
  claude(): Promise<{ binary: string | null; caps: Capabilities | null }>
  ticket(id: string): Promise<Ticket | undefined>
  summary(id: string): Promise<TicketSummary | null>
  /** Which code is in the ticket's folder now (testing/codeWatch.ts). */
  look(ticketId: string): Promise<CodeLook>
  onChanged(ticketId: string, state: BoardState): void
  /** Says something about a ticket that belongs to no board. */
  tell(ticketId: string, message: string): void
  onError(err: unknown): void
  /** The tool that asks the code index, for one run. Absent: none has it. */
  lendCode?: LendCode
  /** How a run ended, and what it cost. It is shown nowhere. */
  log(message: string): void
  now(): number
  env?: NodeJS.ProcessEnv
  start?: typeof startHeadless
  /** The code graph of the ticket's folder as it is. Only of a ticket with a repo: a folder without one can be any, such as the home folder. */
  graph?(folder: string): Promise<CodeGraph | null>
  /** Defaults to git. Tests pass fakes. */
  change?: { list: typeof listChange; tell: typeof tellChange; lines?: typeof changedLinesOf }
  /** Never the ticket's, and never left to Claude Code. */
  model?: BoardModel
  /** The user's own folder, where Go keeps its modules. */
  home?: string
  limits?: Partial<BoardLimits>
}

/** None of these rejects, but for the work of `away`. */
export interface BoardDesk {
  /** Starts nothing and spends nothing. */
  read(ticketId: string): Promise<BoardState>
  /** Only for a press of the user. */
  draw(ticketId: string): Promise<BoardState>
  stop(ticketId: string): Promise<void>
  /** The code of one step of the board, as it is now. */
  step(ticketId: string, at: StepAt): Promise<StepCode>
  /** Each event of a ticket's main session, as it comes: at the end of a turn the code may be another one. */
  onEvent(ticketId: string, e: TdEvent): void
  /** A ticket has changed: done, or with another folder. */
  onTicket(t: Ticket): void
  /** Whatever runs for the ticket ends, also a press that is about to start something. Settles when it is gone. */
  leave(ticketId: string): Promise<void>
  /** Folders go or are made: `work` begins when nothing reads in them any more, and nothing is drawn there until it has ended. */
  away<T>(ticketIds: readonly string[], work: () => Promise<T>): Promise<T>
  /** For a quit: ends every run at once, and starts none any more. Settles when they are gone and what was drawn is saved; undefined when that is so already. */
  stopAll(): Promise<unknown> | undefined
}

/** One drawing, from the press to the board. */
interface Run {
  startedAt: number
  /** What Claude reads now. */
  doing?: string
  folder?: string
  wasDone?: boolean
  /** What it draws, for the look at its answer. */
  change?: TicketChange
  where?: StepWhere
  /** The code before the change was read: whatever is edited from there on makes the board old, and never looks fresh. */
  tree?: string
  /** Settles once its process runs, or there is none. */
  started: Promise<void>
  process?: HeadlessRun
  isOver: boolean
}
interface Talk {
  ticketId: string
  file: BoardFile
  run?: Run
  failure?: string
  cannot?: string
  treeNow?: string
  /** Counts the looks: an older one never comes after a newer one. */
  looks: number
}
interface Ready {
  ticket: Ticket
  folder: string
  binary: string
  change: TicketChange
}

const isFolder = (path: string): Promise<boolean> => stat(path).then((s) => s.isDirectory(), () => false)
const ENDS_TURN: ReadonlySet<TdEvent['kind']> = new Set(['turn-stop', 'interrupt', 'turn-failed', 'session-end'])

/** How long the code of a step waits for the graph. */
const GRAPH_WAIT_MS = 3000

export function createBoardDesk(deps: BoardDeskDeps): BoardDesk {
  const limits = { ...BOARD_RUN_LIMITS, ...deps.limits }
  const model = deps.model ?? BOARD_MODEL
  const change = { lines: changedLinesOf, ...(deps.change ?? { list: listChange, tell: tellChange }) }
  const whereOf = (folder: string, repo: string | undefined, files: readonly string[]): StepWhere => ({ folder, repo: repo ?? folder, files, env: deps.env ?? process.env, home: deps.home ?? homedir() })
  const opened = new Map<string, Promise<Talk>>()
  /** Those of `opened` that were read. */
  const talks = new Map<string, Talk>()
  /** Every run with a process that is not gone, also one that was ended. */
  const going = new Set<Run>()
  const saving = new Set<Promise<unknown>>()
  let isClosed = false
  /** Tickets whose folder goes or is made, once for each such work. */
  const folderless: string[] = []
  /** Counts presses and what ends them, so that a press knows whether its ticket was left after it, and why. */
  let moment = 0
  const left = new Map<string, { at: number; why: string | undefined }>()

  /** What reads in the folder of a ticket, or has a git there: a press, the look at an answer, a window. */
  const reading = new Map<string, Set<Promise<unknown>>>()
  function inFolder<T>(ticketId: string, work: Promise<T>): Promise<T> {
    const its = reading.get(ticketId) ?? new Set()
    reading.set(ticketId, its.add(work))
    const isOver = (): void => void its.delete(work)
    work.then(isOver, isOver)
    return work
  }

  function open(ticketId: string): Promise<Talk> {
    const known = opened.get(ticketId)
    if (known) return known
    const talk = openBoardFile(deps.root, ticketId).then((file): Talk => {
      const t: Talk = { ticketId, file, looks: 0 }
      talks.set(ticketId, t)
      return t
    })
    opened.set(ticketId, talk)
    // Read again the next time: it may have been put right.
    talk.catch(() => opened.delete(ticketId))
    return talk
  }

  // What a window is shown

  function stateOf({ file, run, failure, cannot, treeNow }: Talk): BoardState {
    const { kept, isUnreadable } = file
    const isOld = kept?.tree !== undefined && treeNow !== undefined ? kept.tree !== treeNow : undefined
    const isTakenBack = kept !== undefined && isOld !== false && cannot === CANNOT.nothing
    return {
      kept: kept ? { drawnAt: kept.drawnAt, drawn: kept.drawn } : null,
      ...(isUnreadable && { isUnreadable: true as const }),
      ...(isOld !== undefined && { isOld }),
      ...(run && { run: { startedAt: run.startedAt, ...(run.doing !== undefined && { doing: run.doing }) } }),
      ...(!run && failure !== undefined && { failure }),
      ...(!run && cannot !== undefined && { cannot: isTakenBack ? CANNOT.takenBack : cannot }),
      ...(!run && isTakenBack && { isTakenBack: true as const })
    }
  }
  const show = (talk: Talk): void => void (isClosed || deps.onChanged(talk.ticketId, stateOf(talk)))

  /** Whether there is something to draw. It asks git and looks at files, and starts no Claude Code but for the version. */
  async function look(ticketId: string): Promise<Ready | { cannot: string }> {
    const ticket = await deps.ticket(ticketId)
    const folder = ticket?.worktreePath
    if (!ticket || ticket.mergedInto !== undefined || folder === undefined) return { cannot: CANNOT.noFolder }
    if (ticket.repoPath === undefined) return { cannot: CANNOT.noRepo }
    if (ticket.folderRemoved || !(await isFolder(folder))) return { cannot: CANNOT.gone }
    const { binary, caps } = await deps.claude()
    if (binary === null) return { cannot: CANNOT.noClaude }
    if (caps === null) return { cannot: CANNOT.noVersion }
    if (!caps.sideChat) return { cannot: CANNOT.old }
    const its = await change.list(folder).catch((err: unknown) => void deps.onError(err))
    if (!its) return { cannot: CANNOT.noGit }
    return its.files.length === 0 ? { cannot: CANNOT.nothing } : { ticket, folder, binary, change: its }
  }

  /** Whether the board is old, and whether one can be drawn. The windows hear of it when that is not what they were told. */
  const lookAgain = (talk: Talk): Promise<void> => inFolder(talk.ticketId, lookNow(talk))
  async function lookNow(talk: Talk): Promise<void> {
    const mine = ++talk.looks
    const [ready, code] = await Promise.all([
      look(talk.ticketId).catch((err: unknown) => (deps.onError(err), undefined)),
      talk.file.kept?.tree === undefined ? undefined : deps.look(talk.ticketId).catch((err: unknown) => (deps.onError(err), undefined))
    ])
    if (mine !== talk.looks || isClosed) return
    const before = JSON.stringify(stateOf(talk))
    talk.cannot = ready && 'cannot' in ready ? ready.cannot : undefined
    talk.treeNow = code?.tree
    if (JSON.stringify(stateOf(talk)) !== before) show(talk)
  }

  // A drawing

  /** The one end of a run, however it comes. Nothing of it is heard any more. */
  function over(talk: Talk, run: Run, failure?: string): void {
    if (run.isOver) return
    run.isOver = true
    if (talk.run === run) talk.run = undefined
    talk.failure = failure
    run.process?.cancel()
    show(talk)
  }

  async function begin(talk: Talk, run: Run): Promise<void> {
    const { ticketId } = talk
    let loan: CodeLoan | undefined
    try {
      const { tree } = await deps.look(ticketId)
      const ready = await look(ticketId)
      if (run.isOver) return
      talk.cannot = 'cannot' in ready ? ready.cannot : undefined
      if ('cannot' in ready) return over(talk, run)
      const { ticket, folder, binary } = ready
      const where = whereOf(folder, ticket.repoPath, ready.change.files.map((f) => f.path))
      Object.assign(run, { folder, where, change: ready.change, wasDone: ticket.done, ...(tree !== undefined && { tree }) })
      const [told, summary, packages] = await Promise.all([change.tell(folder, ready.change), deps.summary(ticketId).catch((err: unknown) => void deps.onError(err)), packageFolders(where).catch(() => [])])
      loan = ticket.repoPath === undefined ? undefined : await deps.lendCode?.({ folder, repo: ticket.repoPath })
      const hasCode = loan !== undefined
      // A file for each of the two, as another run may be about to read the other.
      const systemPromptFile = hasCode ? deps.promptFile.replace(/(\.md)?$/, '-code$1') : deps.promptFile
      await writeText(systemPromptFile, boardPrompt(hasCode))
      // One that was ended is still there for a moment, and would be one too many.
      for (let ended; (ended = [...going].filter((r) => r.isOver)).length > 0; ) await Promise.all(ended.map((r) => r.process!.done))
      // From here to the process nothing waits, so nothing can end this run unseen.
      if (run.isOver || isClosed) return
      const reader = createBoardReader({ hasCode })
      const its = (deps.start ?? startHeadless)({
        kind: 'board',
        binary,
        args: buildBoardArgs({ systemPromptFile, codeConfig: loan?.configFile, schema: BOARD_SCHEMA, ...model }),
        cwd: folder,
        env: buildBoardEnv(deps.env ?? process.env, model.effort),
        input: boardMessage(told, summary ?? undefined, packages.map((p) => p.root)),
        timeoutMs: limits.runMs,
        isGuarded: true,
        onLine: (line) => onLine(talk, run, reader, line)
      })
      run.process = its
      const lent = loan
      loan = undefined
      going.add(run)
      void its.done.then((how) => {
        going.delete(run)
        void lent?.end()
        deps.log(`Board: asked for ${model.model} and ${model.effort} effort, ${Math.round((deps.now() - run.startedAt) / 1000)} s, ${reader.forLog()}`)
        return inFolder(ticketId, onEnd(talk, run, folder, reader, how))
      })
      show(talk)
    } catch (err) {
      deps.onError(err)
      over(talk, run, NOT_STARTED)
    } finally {
      // Lent for nothing: it did not come to a run.
      void loan?.end()
    }
  }

  function onLine(talk: Talk, run: Run, reader: BoardReader, line: string): void {
    if (run.isOver) return
    const news = reader.take(line)
    if (news?.is === 'stop') over(talk, run, news.why)
    else if (news && news.what !== run.doing) {
      run.doing = news.what
      show(talk)
    }
  }

  async function onEnd(talk: Talk, run: Run, folder: string, reader: BoardReader, how: HeadlessEnd): Promise<void> {
    if (run.isOver) return
    try {
      const found = reader.end(how)
      if ('failure' in found) return over(talk, run, found.failure)
      const steps = run.where && run.change && createStepLook(run.where, change.lines(folder, run.change))
      const drawn = await fitBoard(found.answer, createPlaceLook(folder), steps)
      const ticket = await deps.ticket(talk.ticketId)
      // Until now it could be stopped, and another one may be running by now.
      if (run.isOver) return
      if (ticket?.worktreePath !== folder) return over(talk, run, MOVED)
      if (!drawn) return over(talk, run, NO_FORM)
      talk.treeNow = run.tree
      const saved = talk.file.save({ drawnAt: deps.now(), ...(run.tree !== undefined && { tree: run.tree }), drawn })
      over(talk, run)
      const settled = saved
        .catch((err: unknown) => {
          deps.onError(err)
          deps.tell(talk.ticketId, NOT_SAVED)
        })
        .finally(() => saving.delete(settled))
      saving.add(settled)
      // The code may have changed while Claude read it.
      void lookAgain(talk)
    } catch (err) {
      deps.onError(err)
      over(talk, run, NOT_FINISHED)
    }
  }

  /** Whatever runs for the ticket ends, and a press that is looked at starts nothing. */
  function halt(ticketId: string, why?: string): Promise<unknown> {
    left.set(ticketId, { at: ++moment, why })
    const talk = talks.get(ticketId)
    const run = talk?.run
    if (!talk || !run) return Promise.resolve()
    over(talk, run, why)
    return run.process?.done ?? Promise.resolve()
  }

  return {
    async read(ticketId) {
      let talk: Talk
      try {
        talk = await open(ticketId)
      } catch (err) {
        deps.onError(err)
        return unreadable(err)
      }
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([lookAgain(talk), new Promise((r) => (timer = setTimeout(r, limits.lookMs)))])
      clearTimeout(timer)
      return stateOf(talk)
    },

    async draw(ticketId) {
      const pressed = ++moment
      let talk: Talk
      try {
        talk = await open(ticketId)
      } catch (err) {
        deps.onError(err)
        return unreadable(err)
      }
      // From here to its place nothing waits, so a second press finds the first one.
      const end = left.get(ticketId)
      if (!talk.run && !isClosed) {
        if (end && end.at > pressed) talk.failure = end.why
        else if (folderless.includes(ticketId)) talk.failure = AWAY
        else if ([...talks.values()].filter((t) => t.run).length >= limits.atOnce) talk.failure = BUSY
        else {
          const run: Run = { startedAt: deps.now(), started: Promise.resolve(), isOver: false }
          talk.run = run
          talk.failure = undefined
          run.started = inFolder(ticketId, begin(talk, run))
        }
        show(talk)
      }
      await talk.run?.started
      return stateOf(talk)
    },

    async stop(ticketId) {
      void halt(ticketId)
    },

    async step(ticketId, { drawnAt, service, step }) {
      const [talk, ticket] = await Promise.all([open(ticketId), deps.ticket(ticketId)])
      const { kept } = talk.file
      const story = kept?.drawnAt === drawnAt && kept.drawn.kind === 'board' ? kept.drawn.board.services[service]?.story : undefined
      const its = story?.path?.steps[step]
      const folder = ticket?.worktreePath
      if (!story || !its || folder === undefined) return { is: 'unread' }
      // The same folders of packages as when it was drawn: those around all that changed.
      const now = its.library ? await change.list(folder).then((c) => c.files.map((f) => f.path), () => []) : []
      const where = whereOf(folder, ticket?.repoPath, [...now, ...[story.now, ...story.path!.steps].flatMap((s) => (s.file === undefined || ('library' in s && s.library) ? [] : [s.file]))])
      // A first reading of a large repo takes long: then the step stands without who uses it, and has it at the next press.
      const graph = its.library || ticket?.repoPath === undefined ? undefined : await within(GRAPH_WAIT_MS, deps.graph?.(folder).catch(() => undefined))
      return inFolder(ticketId, readStep(its, where, graph ?? undefined))
    },

    onEvent(ticketId, e) {
      const talk = talks.get(ticketId)
      if (talk && !isClosed && ENDS_TURN.has(e.kind)) void lookAgain(talk)
    },

    onTicket(t) {
      const run = talks.get(t.id)?.run
      const isAway = t.folderRemoved === true || t.mergedInto !== undefined
      // A press that is still looked at has cost nothing: whatever is new may be what it was not meant for. One whose file is still opened too.
      if (!run?.process) void halt(t.id, NEWS)
      else if (isAway || (t.done && run.wasDone !== true)) void halt(t.id)
      else if (t.worktreePath !== run.folder) void halt(t.id, MOVED)
    },

    async leave(ticketId) {
      await halt(ticketId)
    },

    async away(ticketIds, work) {
      folderless.push(...ticketIds)
      try {
        await Promise.all(ticketIds.map((id) => halt(id)))
        await Promise.allSettled(ticketIds.flatMap((id) => [...(reading.get(id) ?? [])]))
        return await work()
      } finally {
        for (const id of ticketIds) folderless.splice(folderless.indexOf(id), 1)
      }
    },

    stopAll() {
      isClosed = true
      for (const talk of talks.values()) if (talk.run) over(talk, talk.run)
      const left = [...saving, ...[...going].map((r) => r.process!.done)]
      return left.length === 0 ? undefined : Promise.all(left)
    }
  }
}

/** What `of` gives, when it is soon enough. */
async function within<T>(ms: number, of: Promise<T> | undefined): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), ms)))
  try {
    return await Promise.race([of, late])
  } finally {
    clearTimeout(timer)
  }
}

/** There is no file that could be written either. */
const unreadable = (err: unknown): BoardState => ({ kept: null, isUnreadable: true, cannot: err instanceof UnreadableFileError ? err.message : 'The board of this ticket cannot be read: try again.' })
