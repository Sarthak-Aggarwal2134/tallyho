// What the app knows of tickets that change one file: when it looks, what it keeps, and whom it tells. It looks at the end of a turn, when a ticket
// is opened and when one is started, at one ticket at a time, and never by itself. Nothing of it reaches Claude.
import type { TdEvent } from '@shared/events'
import { inOrder, isPutAway, MAX_SHOWN, type PutAway, type SameFile, type SharedFile } from '@shared/sameFile'
import { hasOwnFolder, type Ticket } from '@shared/ticket'
import type { ReadPairs } from './readPairs'

export interface SameDeps {
  ticket(id: string): Promise<Ticket | undefined>
  /** Those that are shown. */
  tickets(): Promise<Ticket[]>
  readPairs: ReadPairs
  /** What the user has put away on the page of a ticket. */
  readAway(ticketId: string): Promise<PutAway[]>
  saveAway(ticketId: string, add: (before: PutAway[]) => PutAway[]): Promise<void>
  onChanged(view: SameFile): void
  now?(): number
  setTimer?(run: () => void, ms: number): () => void
  onError(err: unknown): void
}

export interface SameDesk {
  /** The ticket is on screen: what is known is told at once, and then it is looked at again. */
  look(ticketId: string): void
  /** Of each ticket of which something is known. */
  list(): Promise<SameFile[]>
  /** The user has read this, and wants no line about it any more. */
  putAway(ticketId: string, shown: readonly PutAway[]): Promise<void>
  /** Whether these two change one file, as far as is known. */
  isPair(ticketId: string, other: string): boolean
  onEvent(ticketId: string, e: TdEvent): void
  onTicket(t: Ticket): void
}

/** After these the code can be another. `session-launched`: a ticket is started, perhaps on a branch that has something already. */
const LOOKS_AFTER: ReadonlySet<TdEvent['kind']> = new Set(['turn-stop', 'turn-failed', 'interrupt', 'session-launched'])
/** A look can take seconds in a large repo, and the turns of a ticket can be shorter: so that it is not looked at all the time, the next one waits so many times as long. */
const PAUSE = 5

/** Not done, and in a folder that can be its own. Whether that is a worktree, its files say, and whether the ticket is shown at all, the list. */
const isAtWork = (t: Ticket): boolean => !t.done && hasOwnFolder(t)

interface Side {
  folder: string
  key: string
}
interface Pair {
  sides: Map<string, Side>
  files: SharedFile[]
}
const nameOf = (a: string, b: string): string => [a, b].sort().join('\n')

export function createSameDesk(deps: SameDeps): SameDesk {
  const pairs = new Map<string, Pair>()
  /** What each ticket was told last. */
  const told = new Map<string, string>()
  const now = deps.now ?? Date.now
  const setTimer = deps.setTimer ?? ((run, ms) => { const t = setTimeout(run, ms); return () => clearTimeout(t) })
  /** Those that are to be looked at, and from when on. The ones that somebody has opened come first, the last one before the others. */
  let opened: string[] = []
  const afterTurn = new Set<string>()
  /** When the last look at each ticket was over, and how long it took. */
  const last = new Map<string, { at: number; took: number }>()
  let stopTimer: (() => void) | undefined
  /** `changed`: the folder that each has since the look began, undefined for one that is out. */
  let running: { id: string; changed: Map<string, string | undefined> } | undefined
  const pairsOf = (id: string): Array<[name: string, pair: Pair, other: string]> =>
    [...pairs].flatMap(([name, pair]): Array<[string, Pair, string]> => (pair.sides.has(id) ? [[name, pair, [...pair.sides.keys()].find((x) => x !== id)!]] : []))

  async function view(ticketId: string): Promise<SameFile> {
    const its = pairsOf(ticketId)
    if (its.length === 0) return { ticketId, others: [] }
    const away = await deps.readAway(ticketId).catch(() => [])
    const others = its.map(async ([, pair, other]) => ({
      ticketId: other,
      key: (await deps.ticket(other).catch(() => undefined))?.key ?? pair.sides.get(other)!.key,
      files: pair.files.map((f): SharedFile => ({ ...f, ...(isPutAway(away, { ticketId: other, path: f.path, lines: f.lines }) && { isAway: true }) }))
    }))
    return { ticketId, others: inOrder(await Promise.all(others)) }
  }

  /** One after the other, each as it is by then: what is older never comes after what is newer. */
  let telling: Promise<unknown> = Promise.resolve()
  function tell(ids: Iterable<string>, isAsked = false): Promise<unknown> {
    const all = [...new Set(ids)]
    telling = telling
      .then(async () => {
        for (const id of all) {
          const next = await view(id)
          const text = JSON.stringify(next.others)
          if (!isAsked && text === (told.get(id) ?? '[]')) continue
          if (next.others.length > 0) told.set(id, text)
          else told.delete(id)
          deps.onChanged(next)
        }
      })
      .catch(deps.onError)
    return telling
  }

  async function lookAt(mine: NonNullable<typeof running>): Promise<void> {
    const { id, changed } = mine
    const all = (await deps.tickets()).filter(isAtWork)
    const self = all.find((t) => t.id === id)
    if (!self) return drop(id)
    /** It is in the folder that it was read with. */
    const isStill = (t: Ticket): boolean => !changed.has(t.id) || changed.get(t.id) === t.worktreePath
    const look = await deps.readPairs(self, all, () => !isStill(self))
    if (!look || !isStill(self)) return
    const found = look.found.flatMap(({ ticketId, files }) => {
      const other = all.find((t) => t.id === ticketId)
      return other && isStill(other) ? [{ other, files }] : []
    })
    const toTell = new Set([id])
    for (const [name, , other] of pairsOf(id)) {
      if (look.failed.includes(other)) continue
      pairs.delete(name)
      toTell.add(other)
    }
    const sideOf = (t: Ticket): [string, Side] => [t.id, { folder: t.worktreePath!, key: t.key }]
    for (const { other, files } of found) {
      pairs.set(nameOf(id, other.id), { sides: new Map([sideOf(self), sideOf(other)]), files })
      toTell.add(other.id)
    }
    void tell(toTell)
  }
  function drop(id: string, isGone: (side: Side) => boolean = () => true): void {
    const its = pairsOf(id).filter(([, pair]) => isGone(pair.sides.get(id)!))
    for (const [name] of its) pairs.delete(name)
    if (its.length > 0) void tell([id, ...its.map(([, , other]) => other)])
  }

  const dueAt = (id: string): number => {
    const before = last.get(id)
    return before ? before.at + PAUSE * before.took : 0
  }
  /** The one to look at now. When all that wait have to wait longer, the first of them wakes the app. */
  function take(): string | undefined {
    const first = opened.shift() ?? [...afterTurn].find((id) => dueAt(id) <= now())
    if (first !== undefined) {
      // One look sees all that was before it.
      afterTurn.delete(first)
      opened = opened.filter((id) => id !== first)
    } else if (afterTurn.size > 0) stopTimer = setTimer(() => void next(), Math.max(1, Math.min(...[...afterTurn].map(dueAt)) - now()))
    return first
  }
  async function next(): Promise<void> {
    if (running) return
    stopTimer?.()
    stopTimer = undefined
    const id = take()
    if (id === undefined) return
    const began = now()
    running = { id, changed: new Map() }
    await lookAt(running).catch(deps.onError)
    last.set(id, { at: now(), took: now() - began })
    running = undefined
    void next()
  }
  /** What became of a ticket: nothing is left of one that is done or elsewhere, also in the look that runs. */
  function heard(t: Ticket): void {
    running?.changed.set(t.id, isAtWork(t) ? t.worktreePath : undefined)
    drop(t.id, ({ folder }) => !isAtWork(t) || folder !== t.worktreePath)
  }

  return {
    look(ticketId) {
      void tell([ticketId], true)
      // The one that runs is of now.
      if (running?.id === ticketId) return
      opened = [ticketId, ...opened.filter((id) => id !== ticketId)]
      void next()
    },
    list: async () => Promise.all([...new Set([...pairs.values()].flatMap((p) => [...p.sides.keys()]))].map(view)),
    async putAway(ticketId, shown) {
      const isShown = (a: PutAway): boolean => shown.some((s) => s.ticketId === a.ticketId && s.path === a.path)
      await deps.saveAway(ticketId, (before) => [...before.filter((a) => !isShown(a)), ...shown].slice(-MAX_SHOWN))
      await tell([ticketId])
    },
    isPair: (ticketId, other) => ticketId !== other && pairs.has(nameOf(ticketId, other)),
    onEvent(ticketId, e) {
      if (!LOOKS_AFTER.has(e.kind)) return
      afterTurn.add(ticketId)
      void next()
    },
    onTicket(t) {
      heard(t)
      // One that names another ticket is hidden while that one is there, which only the list knows (homeOf() in sameWork.ts).
      if (t.mergedInto !== undefined)
        void deps.tickets().then((all) => {
          if (all.some((x) => x.id === t.id)) return
          running?.changed.set(t.id, undefined)
          drop(t.id)
        }, deps.onError)
      if (pairsOf(t.id).length > 0) void tell(pairsOf(t.id).map(([, , other]) => other))
    }
  }
}
