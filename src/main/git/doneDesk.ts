// What becomes of a ticket's folder after the user's own "Mark done" (docs/architecture/done-folder.md): the ten seconds, the question, one removal
// after the other, and the way back. All of it is kept here and nowhere on the disk: a window that closes changes nothing, and after a quit the folder is
// simply still there.
import { DONE_WAIT_MS, type DoneFolder, type DoneFolderChoice } from '@shared/doneFolder'
import type { RemoveResult } from '@shared/ipc'
import type { RestoreResult } from '@shared/restore'
import type { Ticket } from '@shared/ticket'
import type { Remover } from './removeFolder'

export interface DoneDeskDeps {
  /** Rejects when the settings cannot be read: then every folder stays. */
  choice(): Promise<DoneFolderChoice>
  remover: Pick<Remover, 'mayGo' | 'removeOf'>
  makeAgain(id: string): Promise<RestoreResult<Ticket>>
  onTicket(t: Ticket): void
  /** Null: there is nothing more to say. */
  onChanged(ticketId: string, state: DoneFolder | null): void
  /** Returns what calls it off. */
  setTimer(fn: () => void, ms: number): () => void
  onError(err: unknown): void
}

export interface DoneDesk {
  /** The user has marked it done. Nobody waits for this, and it never rejects. */
  marked(ticketId: string): Promise<void>
  list(): Array<{ ticketId: string; state: DoneFolder }>
  answer(ticketId: string, isYes: boolean): void
  /** Opens the ticket again, by `reopen`. A folder that is gone by then is made again after that. */
  undo(ticketId: string, reopen: () => Promise<Ticket>): Promise<Ticket>
  putAway(ticketId: string): void
  /** The folder stays, when its removal still waits: the ticket is in an open row from now on. A question about it, and what has begun, go on. */
  keep(ticketId: string): void
  onTicket(t: Ticket): void
  /** For the button in Worktrees. `told`: the clean-up command that stood there. */
  removeNow(ticketId: string, told?: string): Promise<RemoveResult>
  /** The app ends: nothing is removed any more. */
  stop(): void
  /** While git, or a clean-up command, is at it. */
  ending(): Promise<unknown> | undefined
}

/** One press on "Mark done", or on the button in Worktrees, which has no line at the ticket. A later one for the same ticket is another one. */
interface Mark {
  state?: DoneFolder
  /** The clean-up command of the repo, as the line has named it. No other one runs. */
  runs?: string | undefined
  /** What Undo would not bring back. */
  without?: string[] | undefined
  callOff?: () => void
  /** What was wanted is not wanted any more: whatever is still to come of the removal does not come. */
  isOff?: true
  /** The folder went, also when nobody wanted it any more by then. */
  isGone?: true
  run?: Promise<void>
}

const NOT_READ = 'the settings cannot be read now'

export function createDoneDesk(d: DoneDeskDeps): DoneDesk {
  const marks = new Map<string, Mark>()
  let isStopped = false
  let queue: Promise<unknown> = Promise.resolve()
  let underWay = 0

  /** The remover may be past its last question: what comes of it is known only when it is over. */
  const isAtIt = (m: Mark): boolean => m.state?.is === 'going' || (m.state === undefined && m.run !== undefined)
  const isWanted = (id: string, m: Mark): boolean => !isStopped && !m.isOff && marks.get(id) === m
  function say(id: string, m: Mark, state: DoneFolder): void {
    if (marks.get(id) !== m) return
    m.state = state
    d.onChanged(id, state)
  }
  const withoutOf = ({ without }: Mark): { without?: string[] } => (without === undefined ? {} : { without })
  function ask(id: string, m: Mark, runs?: string): void {
    m.runs = runs
    say(id, m, { is: 'asks', ...(runs !== undefined && { runs }), ...withoutOf(m) })
  }
  /** Takes back what is still to come of it, and the line. */
  function drop(id: string, m: Mark): void {
    m.isOff = true
    m.callOff?.()
    if (marks.get(id) !== m) return
    marks.delete(id)
    if (m.state) d.onChanged(id, null)
  }

  /** One after the other. */
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    underWay++
    const run = queue.then(work).finally(() => underWay--)
    queue = run.catch(() => undefined)
    return run
  }

  async function run(id: string, m: Mark, isAnswered: boolean): Promise<void> {
    if (!isWanted(id, m)) return
    if (!isAnswered) {
      const choice = await d.choice().catch(() => undefined)
      if (choice === undefined) return say(id, m, { is: 'stays', why: NOT_READ })
      if (choice === 'leave') return drop(id, m)
      if (choice === 'ask') return ask(id, m)
      if (!isWanted(id, m)) return
    }
    say(id, m, { is: 'going', ...withoutOf(m) })
    const result = await d.remover.removeOf(id, async () => isWanted(id, m), m.runs)
    if (result?.ok) {
      m.isGone = true
      m.without = result.without
    }
    if (!isWanted(id, m)) return
    if (result === undefined) drop(id, m)
    else if (!result.ok && result.runs !== undefined) ask(id, m, result.runs)
    else say(id, m, result.ok ? { is: 'gone', ...withoutOf(m) } : { is: 'stays', why: result.reason })
  }
  function begin(id: string, m: Mark, isAnswered: boolean): void {
    m.run = inTurn(() => run(id, m, isAnswered)).catch((err: unknown) => {
      d.onError(err)
      drop(id, m)
    })
  }

  /** The ticket is open again. What git is at now comes to its end first. */
  async function bringBack(id: string, m: Mark): Promise<void> {
    say(id, m, { is: 'comes-back' })
    await m.run
    if (!m.isGone) return drop(id, m)
    try {
      const made = await d.makeAgain(id)
      if (!made.ok) return say(id, m, { is: 'not-back', why: 'press Resume, which says what can be done' })
      d.onTicket(made.ticket)
      drop(id, m)
    } catch (e) {
      say(id, m, { is: 'not-back', why: e instanceof Error ? e.message : String(e) })
    }
  }

  return {
    async marked(id) {
      const before = marks.get(id)
      if (before) drop(id, before)
      if (isStopped) return
      const m: Mark = {}
      marks.set(id, m)
      try {
        const choice = await d.choice()
        const may = choice === 'leave' || !isWanted(id, m) ? undefined : await d.remover.mayGo(id)
        if (!isWanted(id, m)) return
        if (may === undefined) return drop(id, m)
        if (!may.ok) return say(id, m, { is: 'stays', why: may.reason })
        m.without = may.without
        // A clean-up command can lose something outside of the folder, so it never runs by itself.
        if (choice === 'ask' || may.runs !== undefined) return ask(id, m, may.runs)
        m.callOff = d.setTimer(() => begin(id, m, false), DONE_WAIT_MS)
        say(id, m, { is: 'waits', ...withoutOf(m) })
      } catch (err) {
        d.onError(err)
        drop(id, m)
      }
    },

    list: () => [...marks].flatMap(([ticketId, { state }]) => (state ? [{ ticketId, state }] : [])),

    answer(id, isYes) {
      const m = marks.get(id)
      if (m?.state?.is !== 'asks') return
      if (!isYes) return drop(id, m)
      say(id, m, { is: 'going', ...withoutOf(m) })
      begin(id, m, true)
    },

    async undo(id, reopen) {
      const m = marks.get(id)
      if (m) {
        // First of all, as the next step of a removal asks for it.
        m.isOff = true
        m.callOff?.()
      }
      const [wasAt, wasGoing] = [m?.state?.is, m !== undefined && isAtIt(m)]
      try {
        const ticket = await reopen()
        if (m && (wasGoing || wasAt === 'gone')) void bringBack(id, m)
        else if (m) drop(id, m)
        return ticket
      } catch (e) {
        // It is still done. A folder that is gone can be asked back once more, and any other one stays.
        if (m && wasAt === 'gone') delete m.isOff
        else if (m) drop(id, m)
        throw e
      }
    },

    putAway(id) {
      const m = marks.get(id)
      if (m?.state && ['asks', 'gone', 'stays', 'not-back'].includes(m.state.is)) drop(id, m)
    },

    keep(id) {
      const m = marks.get(id)
      if (m && !isAtIt(m) && (m.state === undefined || m.state.is === 'waits')) drop(id, m)
    },

    onTicket(t) {
      const m = marks.get(t.id)
      if (!m || t.done) return
      // "Undo" is at it, or says why the folder is not back.
      if (m.isOff && (m.state?.is !== 'not-back' || t.folderRemoved)) return
      if (!isAtIt(m)) return drop(t.id, m)
      // As with "Undo": an open ticket keeps its folder, or gets it back.
      m.isOff = true
      void bringBack(t.id, m)
    },

    async removeNow(id, told) {
      const before = marks.get(id)
      if (before) drop(id, before)
      const m: Mark = {}
      marks.set(id, m)
      const work = inTurn(async (): Promise<RemoveResult> => {
        const result = (await d.remover.removeOf(id, async () => isWanted(id, m), told)) ?? { ok: false, reason: 'is not the folder of a done ticket any more' }
        if (result.ok) m.isGone = true
        if (result.ok || result.runs === undefined) return result
        return { ok: false, reason: `${result.reason}, and you were not told of this one: ${result.runs}. Press Refresh, then the button again` }
      })
      const isOver = (): void => {
        // Otherwise the ticket was opened meanwhile, and `bringBack()` has it.
        if (!m.isOff) drop(id, m)
      }
      m.run = work.then(isOver, isOver)
      return work
    },

    stop() {
      isStopped = true
      for (const m of marks.values()) m.callOff?.()
    },
    ending: () => (underWay > 0 ? queue : undefined)
  }
}
