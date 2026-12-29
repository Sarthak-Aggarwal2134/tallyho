// When the app looks for tickets that change one file, what it keeps of that, and whom it tells. git is played by a stand-in.
import { beforeEach, describe, expect, it } from 'vitest'
import type { TdEvent } from '@shared/events'
import { IPC } from '@shared/ipc'
import { isTold, MAX_SHOWN, type PutAway, type SameFile, type SharedFile } from '@shared/sameFile'
import type { Ticket } from '@shared/ticket'
import { createSameDesk, type SameDesk } from '../../src/main/same/sameDesk'
import type { PairLook } from '../../src/main/same/readPairs'
import { registerSame } from '../../src/main/same/sameIpc'

const ticket = (id: string, more: Partial<Ticket> = {}): Ticket => ({ id, source: 'manual', key: id, title: id, createdAt: 0, updatedAt: 0, done: false, repoPath: '/r', worktreePath: `/r/${id}`, startMode: 'new-branch', ...more })
const over = (kind: 'turn-stop' | 'session-launched' | 'tool-end' = 'turn-stop'): TdEvent => ({ kind, at: 1, sessionId: 's' }) as TdEvent
const settle = async (): Promise<void> => {
  for (let i = 0; i < 30; i++) await Promise.resolve()
}

let tickets: Map<string, Ticket>
let away: Map<string, PutAway[]>
/** Which of them the list has. */
let shown: (t: Ticket) => boolean
let told: SameFile[]
/** The looks that git was asked for: each is answered by the test. */
let looks: Array<{ id: string; others: string[]; isOver(): boolean; answer(look: PairLook | undefined): Promise<void> }>
let desk: SameDesk
/** The clock, and what waits for it. */
let clock: number
let timers: Array<{ at: number; run(): void }>
const later = async (ms: number): Promise<void> => {
  clock += ms
  const due = timers.filter((t) => t.at <= clock)
  timers = timers.filter((t) => t.at > clock)
  for (const t of due) t.run()
  await settle()
}
beforeEach(() => {
  ;[clock, timers] = [1000, []]
  tickets = new Map(['A', 'B', 'C'].map((id) => [id, ticket(id)]))
  ;[away, told, looks] = [new Map(), [], []]
  shown = (t) => t.mergedInto === undefined
  desk = createSameDesk({
    ticket: async (id) => tickets.get(id),
    tickets: async () => [...tickets.values()].filter((t) => shown(t)),
    readPairs: (self, all, isOver) =>
      new Promise((resolve) => {
        looks.push({ id: self.id, others: all.map((t) => t.id).filter((id) => id !== self.id), isOver, answer: async (look) => (resolve(look), settle()) })
      }),
    readAway: async (id) => away.get(id) ?? [],
    saveAway: async (id, add) => void away.set(id, add(away.get(id) ?? [])),
    onChanged: (view) => told.push(view),
    now: () => clock,
    setTimer: (run, ms) => {
      const timer = { at: clock + ms, run }
      timers.push(timer)
      return () => void (timers = timers.filter((t) => t !== timer))
    },
    onError: (e) => {
      throw e
    }
  })
})
const found = (ticketId: string, ...files: SharedFile[]): PairLook['found'][number] => ({ ticketId, files })
const is = (...all: PairLook['found']): PairLook => ({ found: all, failed: [] })
const change = async (id: string, more: Partial<Ticket>): Promise<void> => {
  tickets.set(id, { ...tickets.get(id)!, ...more })
  desk.onTicket(tickets.get(id)!)
  await settle()
}
/** What each ticket was told last, as "other: file lines". */
const now = (): Record<string, string[]> =>
  Object.fromEntries([...new Map(told.map((v) => [v.ticketId, v]))].map(([id, v]) => [id, v.others.flatMap((o) => o.files.map((f) => `${o.key}: ${f.path}${f.lines ? ` ${f.lines}` : ''}${f.isAway ? ' away' : ''}`))]))

describe('when it looks', () => {
  it('after a turn, after a start, and when the ticket is opened; after nothing else, and never by itself', async () => {
    desk.onEvent('A', over('tool-end'))
    await settle()
    expect(looks).toEqual([])
    for (const [i, ask] of [() => desk.onEvent('A', over()), () => desk.onEvent('A', over('session-launched')), () => desk.look('A')].entries()) {
      ask()
      await settle()
      expect(looks.map((l) => l.id)).toEqual(Array(i + 1).fill('A'))
      await looks[i]!.answer(is())
    }
  })

  it('at one ticket at a time, the opened one first, and once for each that waits', async () => {
    for (const id of ['A', 'B', 'B', 'C']) desk.onEvent(id, over())
    desk.look('C')
    await settle()
    for (let i = 0; i < 3; i++) {
      expect(looks).toHaveLength(i + 1)
      await looks[i]!.answer(is())
    }
    expect(looks.map((l) => l.id)).toEqual(['A', 'C', 'B'])
  })

  it('only with tickets at work: not done, not gone into another one, with a folder, and not in the main one', async () => {
    tickets.set('D', ticket('D', { done: true }))
    tickets.set('E', ticket('E', { mergedInto: 'A' }))
    tickets.set('F', { ...ticket('F'), worktreePath: undefined as never })
    tickets.set('G', ticket('G', { startMode: 'no-copy' }))
    // Sessions that the user had begun himself: in his main folder, in none of git, and in a worktree of his own.
    for (const [id, place] of [['H', 'main'], ['I', 'none'], ['J', 'worktree']] as const) tickets.set(id, ticket(id, { startMode: 'taken-over', takenOver: { at: 1, folder: `/w/${id}`, place } }))
    desk.look('A')
    await settle()
    expect(looks[0]!.others).toEqual(['B', 'C', 'J'])
    await looks[0]!.answer(is())
    for (const id of ['D', 'G', 'H', 'I']) {
      desk.look(id)
      desk.onEvent(id, over())
      await settle()
    }
    expect(looks).toHaveLength(1)
    desk.look('J')
    await settle()
    expect(looks[1]).toMatchObject({ id: 'J', others: ['A', 'B', 'C'] })
  })

  it('a look that runs is finished and told also when a turn ends meanwhile, and one more follows, however many ended', async () => {
    desk.onEvent('A', over())
    await settle()
    for (let i = 0; i < 3; i++) desk.onEvent('A', over())
    desk.look('A')
    expect(looks[0]!.isOver()).toBe(false)
    await looks[0]!.answer(is(found('B', { path: 'old' })))
    expect(now()).toEqual({ A: ['B: old'], B: ['A: old'] })
    expect(looks.map((l) => l.id)).toEqual(['A', 'A'])
    await looks[1]!.answer(is(found('B', { path: 'new' })))
    expect(now()).toEqual({ A: ['B: new'], B: ['A: new'] })
    expect(looks).toHaveLength(2)
  })

  it('the next one after a turn waits five times as long as the last look at that ticket took; one that is opened waits for nothing, and others neither', async () => {
    const long = async (id: string, ms: number): Promise<void> => {
      await settle()
      expect(looks.at(-1)!.id).toBe(id)
      clock += ms
      await looks.at(-1)!.answer(is())
    }
    desk.onEvent('A', over())
    await long('A', 200)
    // Turns that are shorter than a look: with a pause between, each look comes to its end.
    for (let i = 0; i < 9; i++) {
      desk.onEvent('A', over())
      await later(100)
    }
    expect(looks).toHaveLength(1)
    desk.onEvent('B', over())
    await long('B', 0)
    expect(looks.map((l) => l.id)).toEqual(['A', 'B'])
    await later(100)
    expect(looks.map((l) => l.id)).toEqual(['A', 'B', 'A'])
    await long('A', 300)
    desk.onEvent('A', over())
    await settle()
    expect(looks).toHaveLength(3)
    desk.look('A')
    await long('A', 10)
    expect(looks).toHaveLength(4)
    // The one that was opened has seen all that the turn had done.
    await later(100_000)
    expect(looks).toHaveLength(4)
    expect(timers).toEqual([])
  })
})

describe('what it tells', () => {
  const look = async (id: string, answer: PairLook | undefined): Promise<void> => {
    desk.onEvent(id, over())
    await settle()
    await looks.at(-1)!.answer(answer)
  }

  it('is told to both of a pair, once, and again only when something is another', async () => {
    await look('A', is(found('B', { path: 'x', lines: 'other' }), found('C', { path: 'y', lines: 'same' })))
    expect(now()).toEqual({ A: ['C: y same', 'B: x other'], B: ['A: x other'], C: ['A: y same'] })
    expect(told).toHaveLength(3)
    await look('A', is(found('B', { path: 'x', lines: 'other' }), found('C', { path: 'y', lines: 'same' })))
    expect(told).toHaveLength(3)
    await look('B', is())
    expect(now()).toEqual({ A: ['C: y same'], B: [], C: ['A: y same'] })
  })

  it('a ticket that is opened is told what is known at once, also when that is nothing', async () => {
    desk.look('A')
    await settle()
    expect(told).toEqual([{ ticketId: 'A', others: [] }])
  })

  it('what could not be read stays as it was seen last', async () => {
    await look('A', is(found('B', { path: 'x' }), found('C', { path: 'y' })))
    await look('A', { found: [found('C', { path: 'z' })], failed: ['B'] })
    expect(now()).toEqual({ A: ['B: x', 'C: z'], B: ['A: x'], C: ['A: z'] })
    await look('A', undefined)
    expect(now()['A']).toEqual(['B: x', 'C: z'])
  })

  it('nothing is left of a ticket that is done, that went into another one, or that has another folder now, and git is not asked for that', async () => {
    for (const more of [{ done: true }, { mergedInto: 'C' }, { worktreePath: '/r/elsewhere' }]) {
      tickets.set('B', ticket('B'))
      await look('A', is(found('B', { path: 'x' })))
      const asked = looks.length
      await change('B', more)
      expect(now()).toMatchObject({ A: [], B: [] })
      expect(looks).toHaveLength(asked)
    }
  })

  it('one that is done while it is looked at is not among what comes of that look', async () => {
    desk.onEvent('A', over())
    await settle()
    await change('B', { done: true })
    await looks[0]!.answer(is(found('B', { path: 'x' }), found('C', { path: 'x' })))
    expect(now()).toEqual({ A: ['C: x'], C: ['A: x'] })
    desk.onEvent('A', over())
    await settle()
    await change('A', { done: true })
    await looks[1]!.answer(is(found('C', { path: 'x' })))
    expect(now()).toMatchObject({ A: [], C: [] })
  })

  it('one that is done and opened again within a look is in what comes of it', async () => {
    desk.onEvent('A', over())
    await settle()
    await change('B', { done: true })
    await change('B', { done: false })
    await looks[0]!.answer(is(found('B', { path: 'x' })))
    expect(now()).toEqual({ A: ['B: x'], B: ['A: x'] })
  })

  it('one that names another ticket in its file and is shown all the same takes part, as an older version left it', async () => {
    tickets.set('B', ticket('B', { mergedInto: 'gone' }))
    shown = (t) => t.mergedInto !== 'C'
    desk.look('B')
    await settle()
    expect(looks.map((l) => [l.id, l.others])).toEqual([['B', ['A', 'C']]])
    await looks[0]!.answer(is(found('A', { path: 'x' })))
    await change('B', { title: 'new' })
    expect(now()).toEqual({ A: ['B: x'], B: ['A: x'] })
    await change('B', { mergedInto: 'C' })
    expect(now()).toMatchObject({ A: [], B: [] })
  })

  it('has the key that the other one has now', async () => {
    await look('A', is(found('B', { path: 'x' })))
    await change('B', { key: 'SHOP-9' })
    expect(now()['A']).toEqual(['SHOP-9: x'])
  })

  it('all of it at once is for a page that begins anew', async () => {
    await look('A', is(found('B', { path: 'x' })))
    expect((await desk.list()).map((v) => [v.ticketId, v.others.map((o) => o.ticketId)])).toEqual([['A', ['B']], ['B', ['A']]])
    expect(desk.isPair('A', 'B') && desk.isPair('B', 'A')).toBe(true)
    expect(desk.isPair('A', 'C')).toBe(false)
  })
})

describe('putting it away', () => {
  it('is of one ticket alone, is kept, and holds until something is worse', async () => {
    const look = async (lines?: SharedFile['lines'], path = 'x'): Promise<void> => {
      desk.onEvent('A', over())
      await settle()
      await looks.at(-1)!.answer(is(found('B', { path, ...(lines && { lines }) })))
    }
    await look('other')
    await desk.putAway('A', [{ ticketId: 'B', path: 'x', lines: 'other' }])
    await settle()
    expect(now()).toEqual({ A: ['B: x other away'], B: ['A: x other'] })
    await look()
    expect(now()['A']).toEqual(['B: x away'])
    await look('same')
    expect(now()['A']).toEqual(['B: x same'])
    await desk.putAway('A', [{ ticketId: 'B', path: 'x', lines: 'same' }])
    await look('other')
    expect(now()['A']).toEqual(['B: x other away'])
    await look('other', 'y')
    expect(now()['A']).toEqual(['B: y other'])
    // One line for each file, however often it was put away.
    expect(away.get('A')).toEqual([{ ticketId: 'B', path: 'x', lines: 'same' }])
  })

  it('takes all that a real change can have, in one press, and does not grow for ever', async () => {
    const files = (n: number, of: string): PutAway[] => Array.from({ length: n }, (_, i) => ({ ticketId: 'B', path: `${of} ${i}` }))
    // Generated code that both make anew.
    const many = files(3000, 'gen')
    desk.onEvent('A', over())
    await settle()
    await looks[0]!.answer(is(found('B', ...many.map(({ path }) => ({ path })))))
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
    const take = (channel: string, fn: (event: unknown, ...args: unknown[]) => unknown): void => void handlers.set(channel, fn)
    registerSame({ ipcMain: { handle: take, on: take }, desk, openInApp: () => undefined })
    await handlers.get(IPC.sameFilePutAway)!({}, 'A', many)
    await settle()
    expect(isTold(told.findLast((v) => v.ticketId === 'A')!)).toBe(false)
    for (let i = 0; i < 8; i++) await desk.putAway('A', files(3000, `${i}`))
    expect(away.get('A')).toHaveLength(MAX_SHOWN)
    expect(away.get('A')!.at(-1)).toEqual({ ticketId: 'B', path: '7 2999' })
  })
})
