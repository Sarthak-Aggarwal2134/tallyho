// The runs of Claude Code that read the change of a ticket for a press of the user: the service board (board/boardDesk.ts) and "What people get"
// (people/peopleDesk.ts). All that they have in common stands here: who may start one, when it ends, whose answer counts, and whether what is kept is old.
// Only a press starts a run (`press`), and none outlives its desk (`stopAll`). What Claude is told, and what is made of its answer, is the desk's own (`RunHooks`).
import { stat } from 'node:fs/promises'
import type { TdEvent } from '@shared/events'
import type { CodeLook } from '@shared/testing/look'
import type { Ticket } from '@shared/ticket'
import type { Capabilities } from '../claude/capabilities'
import { startHeadless, type HeadlessEnd, type HeadlessOptions, type HeadlessRun } from '../claude/headless'
import type { TicketChange } from '../board/ticketDiff'
import type { AnswerReader } from './answerReader'

export interface RunLimits {
  /** Runs at the same time, of all tickets. */
  atOnce: number
  runMs: number
  /** So long a window waits for what git and Claude Code say. What comes later is told. */
  lookMs: number
}

/** Each is one plain sentence that says what to do. */
export interface RunWords {
  /** In the app's log. */
  name: string
  cannot: Record<'noFolder' | 'noRepo' | 'gone' | 'noClaude' | 'noVersion' | 'old' | 'nothing' | 'takenBack' | 'noGit', string>
  busy: string
  away: string
  moved: string
  /** The ticket changed before anything was spent. */
  news: string
  /** After the user's own Stop. Absent: nothing is said. */
  stopped?: string
  notStarted: string
  notFinished: string
  notSaved: string
}

export interface RunDeskDeps {
  claude(): Promise<{ binary: string | null; caps: Capabilities | null }>
  ticket(id: string): Promise<Ticket | undefined>
  /** Which code is in the ticket's folder now (testing/codeWatch.ts). */
  look(ticketId: string): Promise<CodeLook>
  /** Says something about a ticket that belongs to no window of this desk. */
  tell(ticketId: string, message: string): void
  onError(err: unknown): void
  /** How a run ended, and what it cost. It is shown nowhere. */
  log(message: string): void
  now(): number
  start?: typeof startHeadless
}

/** One run, from the press to what is kept of it. `W`: what the press was for. */
export interface Run<W> {
  startedAt: number
  wants: W
  /** What Claude reads now. */
  doing?: string
  folder?: string
  wasDone?: boolean
  /** The code before the change was read: whatever is edited from there on makes the answer old, and never looks fresh. */
  tree?: string
  /** Settles once its process runs, or there is none. */
  started: Promise<void>
  process?: HeadlessRun
  isOver: boolean
}
/** `F`: the file of the ticket. `L`: what the desk itself finds with each look at the code. */
export interface Talk<F, W, L> {
  ticketId: string
  file: F
  run?: Run<W>
  failure?: string
  cannot?: string
  treeNow?: string
  seen?: L
  /** Counts the looks: an older one never comes after a newer one. */
  looks: number
}
export interface Ready {
  ticket: Ticket
  folder: string
  binary: string
  change: TicketChange
}
/** A run that is ready to start. */
export interface Prepared {
  start: Pick<HeadlessOptions, 'kind' | 'args' | 'env' | 'input'>
  reader: AnswerReader
  /** What was asked for, for the log. */
  asked: string
  /** What it made of the answer. `save`: it counts from there on, also when it cannot be written. */
  finish(answer: unknown): Promise<{ save(): Promise<void> } | { failure: string }>
  /** Once the process is gone, or never came. */
  end?(): void
}

export interface RunHooks<F, W, L, S> {
  open(ticketId: string): Promise<F>
  /** The code that what is kept was read from. Undefined: there is none, or nobody could tell. */
  treeOf(file: F): string | undefined
  hasKept(file: F): boolean
  stateOf(talk: Talk<F, W, L>, common: CommonState): S
  /** There is no file that could be written either. */
  unreadable(err: unknown): S
  onChanged(ticketId: string, state: S): void
  /** Asks git, and tells the files. */
  list(folder: string): Promise<TicketChange>
  /** Why this change is none for it. */
  whyNot?(change: TicketChange): string | undefined
  /** Why this press starts nothing, as the file is now. */
  refuses?(file: F, wants: W): string | undefined
  /** With each look at the code that is another one than `treeOf`. */
  looked?(talk: Talk<F, W, L>): Promise<L>
  prepare(talk: Talk<F, W, L>, run: Run<W>, ready: Ready): Promise<Prepared>
}

/** What each window is told of a run, whatever it is for. */
export interface CommonState {
  isOld?: boolean
  run?: { startedAt: number; doing?: string }
  failure?: string
  cannot?: string
  isTakenBack?: true
}

/** None of these rejects, but for `talk` and the work of `away`. */
export interface RunDesk<F, W, L, S> {
  /** Starts nothing and spends nothing. */
  read(ticketId: string): Promise<S>
  /** Only for a press of the user. */
  press(ticketId: string, wants: W): Promise<S>
  stop(ticketId: string): Promise<void>
  /** Each event of a ticket's main session, as it comes: at the end of a turn the code may be another one. */
  onEvent(ticketId: string, e: TdEvent): void
  /** A ticket has changed: done, or with another folder. */
  onTicket(t: Ticket): void
  /** Whatever runs for the ticket ends, also a press that is about to start something. Settles when it is gone. */
  leave(ticketId: string): Promise<void>
  /** Folders go or are made: `work` begins when nothing reads in them any more, and nothing is started there until it has ended. */
  away<T>(ticketIds: readonly string[], work: () => Promise<T>): Promise<T>
  /** For a quit: ends every run at once, and starts none any more. Settles when they are gone and what they made is saved; undefined when that is so already. */
  stopAll(): Promise<unknown> | undefined

  // For the desk around it

  talk(ticketId: string): Promise<Talk<F, W, L>>
  state(talk: Talk<F, W, L>): S
  show(talk: Talk<F, W, L>): void
  /** A quit waits for it, and the user hears when it fails. Never rejects. */
  saving(talk: Talk<F, W, L>, saved: Promise<void>): Promise<void>
  /** `work` reads in the folder of the ticket: nobody takes that away before it has ended. */
  inFolder<T>(ticketId: string, work: Promise<T>): Promise<T>
}

const isFolder = (path: string): Promise<boolean> => stat(path).then((s) => s.isDirectory(), () => false)
const ENDS_TURN: ReadonlySet<TdEvent['kind']> = new Set(['turn-stop', 'interrupt', 'turn-failed', 'session-end'])

export function createRunDesk<F, W, L, S>(deps: RunDeskDeps, limits: RunLimits, words: RunWords, hooks: RunHooks<F, W, L, S>): RunDesk<F, W, L, S> {
  type Its = Talk<F, W, L>
  const opened = new Map<string, Promise<Its>>()
  /** Those of `opened` that were read. */
  const talks = new Map<string, Its>()
  /** Every run with a process that is not gone, also one that was ended. */
  const going = new Set<Run<W>>()
  const saves = new Set<Promise<unknown>>()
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

  function open(ticketId: string): Promise<Its> {
    const known = opened.get(ticketId)
    if (known) return known
    const talk = hooks.open(ticketId).then((file): Its => {
      const t: Its = { ticketId, file, looks: 0 }
      talks.set(ticketId, t)
      return t
    })
    opened.set(ticketId, talk)
    // Read again the next time: it may have been put right.
    talk.catch(() => opened.delete(ticketId))
    return talk
  }

  // What a window is shown

  function stateOf(talk: Its): S {
    const { file, run, failure, cannot, treeNow } = talk
    const tree = hooks.treeOf(file)
    const isOld = tree !== undefined && treeNow !== undefined ? tree !== treeNow : undefined
    const isTakenBack = hooks.hasKept(file) && isOld !== false && cannot === words.cannot.nothing
    return hooks.stateOf(talk, {
      ...(isOld !== undefined && { isOld }),
      ...(run && { run: { startedAt: run.startedAt, ...(run.doing !== undefined && { doing: run.doing }) } }),
      ...(!run && failure !== undefined && { failure }),
      ...(!run && cannot !== undefined && { cannot: isTakenBack ? words.cannot.takenBack : cannot }),
      ...(!run && isTakenBack && { isTakenBack: true as const })
    })
  }
  const show = (talk: Its): void => void (isClosed || hooks.onChanged(talk.ticketId, stateOf(talk)))

  /** Whether there is something to read. It asks git and looks at files, and starts no Claude Code but for the version. */
  async function look(ticketId: string): Promise<Ready | { cannot: string }> {
    const { cannot } = words
    const ticket = await deps.ticket(ticketId)
    const folder = ticket?.worktreePath
    if (!ticket || ticket.mergedInto !== undefined || folder === undefined) return { cannot: cannot.noFolder }
    if (ticket.repoPath === undefined) return { cannot: cannot.noRepo }
    if (ticket.folderRemoved || !(await isFolder(folder))) return { cannot: cannot.gone }
    const { binary, caps } = await deps.claude()
    if (binary === null) return { cannot: cannot.noClaude }
    if (caps === null) return { cannot: cannot.noVersion }
    if (!caps.sideChat) return { cannot: cannot.old }
    const change = await hooks.list(folder).catch((err: unknown) => void deps.onError(err))
    if (!change) return { cannot: cannot.noGit }
    if (change.files.length === 0) return { cannot: cannot.nothing }
    const why = hooks.whyNot?.(change)
    return why === undefined ? { ticket, folder, binary, change } : { cannot: why }
  }

  /** Whether what is kept is old, and whether a run could start. The windows hear of it when that is not what they were told. */
  const lookAgain = (talk: Its): Promise<void> => inFolder(talk.ticketId, lookNow(talk))
  async function lookNow(talk: Its): Promise<void> {
    const mine = ++talk.looks
    const [ready, code] = await Promise.all([
      look(talk.ticketId).catch((err: unknown) => (deps.onError(err), undefined)),
      hooks.treeOf(talk.file) === undefined ? undefined : deps.look(talk.ticketId).catch((err: unknown) => (deps.onError(err), undefined))
    ])
    const isOther = code?.tree !== undefined && code.tree !== hooks.treeOf(talk.file)
    const seen = isOther ? await hooks.looked?.(talk).catch((err: unknown) => (deps.onError(err), undefined)) : undefined
    if (mine !== talk.looks || isClosed) return
    const before = JSON.stringify(stateOf(talk))
    talk.cannot = ready && 'cannot' in ready ? ready.cannot : undefined
    talk.treeNow = code?.tree
    talk.seen = seen
    if (JSON.stringify(stateOf(talk)) !== before) show(talk)
  }

  // A run

  /** The one end of a run, however it comes. Nothing of it is heard any more. */
  function over(talk: Its, run: Run<W>, failure?: string): void {
    if (run.isOver) return
    run.isOver = true
    if (talk.run === run) talk.run = undefined
    talk.failure = failure
    run.process?.cancel()
    show(talk)
  }

  async function begin(talk: Its, run: Run<W>): Promise<void> {
    const { ticketId } = talk
    let waiting: Prepared | undefined
    try {
      const { tree } = await deps.look(ticketId)
      const ready = await look(ticketId)
      if (run.isOver) return
      talk.cannot = 'cannot' in ready ? ready.cannot : undefined
      if ('cannot' in ready) return over(talk, run)
      const { ticket, folder, binary } = ready
      Object.assign(run, { folder, wasDone: ticket.done, ...(tree !== undefined && { tree }) })
      const its = (waiting = await hooks.prepare(talk, run, ready))
      // One that was ended is still there for a moment, and would be one too many.
      for (let ended; (ended = [...going].filter((r) => r.isOver)).length > 0; ) await Promise.all(ended.map((r) => r.process!.done))
      // From here to the process nothing waits, so nothing can end this run unseen.
      if (run.isOver || isClosed) return
      const process = (deps.start ?? startHeadless)({ ...its.start, binary, cwd: folder, timeoutMs: limits.runMs, isGuarded: true, onLine: (line) => onLine(talk, run, its.reader, line) })
      run.process = process
      waiting = undefined
      going.add(run)
      void process.done.then((how) => {
        going.delete(run)
        its.end?.()
        deps.log(`${words.name}: asked for ${its.asked}, ${Math.round((deps.now() - run.startedAt) / 1000)} s, ${its.reader.forLog()}`)
        return inFolder(ticketId, onEnd(talk, run, folder, its, how))
      })
      show(talk)
    } catch (err) {
      deps.onError(err)
      over(talk, run, words.notStarted)
    } finally {
      // It did not come to a run.
      waiting?.end?.()
    }
  }

  function onLine(talk: Its, run: Run<W>, reader: AnswerReader, line: string): void {
    if (run.isOver) return
    const news = reader.take(line)
    if (news?.is === 'stop') over(talk, run, news.why)
    else if (news && news.what !== run.doing) {
      run.doing = news.what
      show(talk)
    }
  }

  async function onEnd(talk: Its, run: Run<W>, folder: string, its: Prepared, how: HeadlessEnd): Promise<void> {
    if (run.isOver) return
    try {
      const found = its.reader.end(how)
      if ('failure' in found) return over(talk, run, found.failure)
      const made = await its.finish(found.answer)
      const ticket = await deps.ticket(talk.ticketId)
      // Until now it could be stopped, and another one may be running by now.
      if (run.isOver) return
      if (ticket?.worktreePath !== folder) return over(talk, run, words.moved)
      if ('failure' in made) return over(talk, run, made.failure)
      talk.treeNow = run.tree
      talk.seen = undefined
      const saved = made.save()
      over(talk, run)
      void saving(talk, saved)
      // The code may have changed while Claude read it.
      void lookAgain(talk)
    } catch (err) {
      deps.onError(err)
      over(talk, run, words.notFinished)
    }
  }

  function saving(talk: Its, saved: Promise<void>): Promise<void> {
    const settled = saved
      .catch((err: unknown) => {
        deps.onError(err)
        deps.tell(talk.ticketId, words.notSaved)
      })
      .finally(() => saves.delete(settled))
    saves.add(settled)
    return settled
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
    talk: open,
    state: stateOf,
    show,
    saving,
    inFolder,

    async read(ticketId) {
      let talk: Its
      try {
        talk = await open(ticketId)
      } catch (err) {
        deps.onError(err)
        return hooks.unreadable(err)
      }
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([lookAgain(talk), new Promise((r) => (timer = setTimeout(r, limits.lookMs)))])
      clearTimeout(timer)
      return stateOf(talk)
    },

    async press(ticketId, wants) {
      const pressed = ++moment
      let talk: Its
      try {
        talk = await open(ticketId)
      } catch (err) {
        deps.onError(err)
        return hooks.unreadable(err)
      }
      // From here to its place nothing waits, so a second press finds the first one.
      const end = left.get(ticketId)
      if (!talk.run && !isClosed) {
        const refused = hooks.refuses?.(talk.file, wants)
        if (end && end.at > pressed) talk.failure = end.why
        else if (folderless.includes(ticketId)) talk.failure = words.away
        else if (refused !== undefined) talk.failure = refused
        else if ([...talks.values()].filter((t) => t.run).length >= limits.atOnce) talk.failure = words.busy
        else {
          const run: Run<W> = { startedAt: deps.now(), wants, started: Promise.resolve(), isOver: false }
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
      void halt(ticketId, words.stopped)
    },

    onEvent(ticketId, e) {
      const talk = talks.get(ticketId)
      if (talk && !isClosed && ENDS_TURN.has(e.kind)) void lookAgain(talk)
    },

    onTicket(t) {
      const run = talks.get(t.id)?.run
      const isAway = t.folderRemoved === true || t.mergedInto !== undefined
      // A press that is still looked at has cost nothing: whatever is new may be what it was not meant for. One whose file is still opened too.
      if (!run?.process) void halt(t.id, words.news)
      else if (isAway || (t.done && run.wasDone !== true)) void halt(t.id)
      else if (t.worktreePath !== run.folder) void halt(t.id, words.moved)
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
      const waits = [...saves, ...[...going].map((r) => r.process!.done)]
      return waits.length === 0 ? undefined : Promise.all(waits)
    }
  }
}
