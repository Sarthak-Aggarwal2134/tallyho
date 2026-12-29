// The ten seconds after "Mark done", the question, the way back, and what a quit or a changed mind does: without git, which doneFolder.test.ts has.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DONE_WAIT_MS, type DoneFolder, type DoneFolderChoice } from '@shared/doneFolder'
import type { RestoreResult } from '@shared/restore'
import type { Ticket } from '@shared/ticket'
import { createDoneDesk } from '../../src/main/git/doneDesk'
import type { DoneRemoval } from '../../src/main/git/removeFolder'

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 5))
let tickets: Map<string, Ticket>
let choice: DoneFolderChoice | Error
let may: DoneRemoval | undefined
let timers: Array<{ fn(): void; ms: number; isOff: boolean }>
let told: Array<[string, string | undefined]>
/** What a removal answers. Each waits until it is let go when `isHeld`. */
let removal: DoneRemoval | undefined
/** With what command each was allowed. */
let allowed: Array<string | undefined>
let isHeld: boolean
let isMerged: boolean
let going: Array<{ id: string; go(): void; isStill(): Promise<boolean> }>
let removed: string[]
let made: RestoreResult<Ticket> | Error
const makeAgain = vi.fn(async (): Promise<RestoreResult<Ticket>> => {
  if (made instanceof Error) throw made
  return made
})

function desk() {
  return createDoneDesk({
    choice: async () => {
      if (choice instanceof Error) throw choice
      return choice
    },
    remover: {
      mayGo: async () => may,
      removeOf: async (id, isStill, told) => {
        allowed.push(told)
        const its = { id, go: (): void => undefined, isStill }
        if (isHeld) await new Promise<void>((r) => going.push(Object.assign(its, { go: r })))
        if (!(await its.isStill())) return { ok: false, reason: 'is not to go any more' }
        if (removal?.ok) removed.push(id)
        return removal
      }
    },
    makeAgain,
    onTicket: (t) => void tickets.set(t.id, t),
    onChanged: (id, state) => told.push([id, state?.is]),
    setTimer: (fn, ms) => {
      const t = { fn, ms, isOff: false }
      timers.push(t)
      return () => void (t.isOff = true)
    },
    onError: () => undefined
  })
}
type Desk = ReturnType<typeof desk>
const undo = (d: Desk, id = 'a'): Promise<Ticket> =>
  d.undo(id, async () => {
    if (isMerged) throw new Error('A is part of B now.')
    const t = { ...tickets.get(id)!, done: false }
    d.onTicket(t)
    return t
  })
const ring = async (): Promise<void> => {
  for (const t of timers.splice(0)) if (!t.isOff) t.fn()
  await settle()
}
const is = (d: Desk, id = 'a'): DoneFolder | undefined => d.list().find((x) => x.ticketId === id)?.state
const ticket = (id: string, over: Partial<Ticket> = {}): Ticket => ({ id, source: 'manual', key: id.toUpperCase(), title: id, createdAt: 1, updatedAt: 1, done: true, ...over })

beforeEach(() => {
  tickets = new Map(['a', 'b', 'c'].map((id) => [id, ticket(id)]))
  choice = 'remove'
  may = { ok: true }
  removal = { ok: true }
  timers = []
  told = []
  isHeld = false
  isMerged = false
  going = []
  removed = []
  allowed = []
  made = { ok: true, ticket: ticket('a', { done: false }) }
  makeAgain.mockClear()
})

describe('after "Mark done"', () => {
  it('the folder goes after ten seconds, and each step is told', async () => {
    const d = desk()
    await d.marked('a')
    expect(is(d)).toEqual({ is: 'waits' })
    expect(timers.map((t) => t.ms)).toEqual([DONE_WAIT_MS])
    expect(removed).toEqual([])
    await ring()
    expect(removed).toEqual(['a'])
    expect(told).toEqual([['a', 'waits'], ['a', 'going'], ['a', 'gone']])
  })
  it('what Undo does not bring back is told with each step, as it was at the end', async () => {
    may = { ok: true, without: ['node_modules'] }
    const d = desk()
    await d.marked('a')
    expect(is(d)).toEqual({ is: 'waits', without: ['node_modules'] })
    removal = { ok: true, without: ['.env', 'node_modules'] }
    await ring()
    expect(is(d)).toEqual({ is: 'gone', without: ['.env', 'node_modules'] })
    choice = 'ask'
    await d.marked('b')
    expect(is(d, 'b')).toEqual({ is: 'asks', without: ['node_modules'] })
  })
  it('one that stays is said at once, with the reason, and nothing waits', async () => {
    may = { ok: false, reason: '2 files are not committed' }
    const d = desk()
    await d.marked('a')
    expect(is(d)).toEqual({ is: 'stays', why: '2 files are not committed' })
    expect(timers).toEqual([])
  })
  it('one that something came in the way of after that stays too', async () => {
    const d = desk()
    await d.marked('a')
    removal = { ok: false, reason: 'node still runs in it' }
    await ring()
    expect(is(d)).toEqual({ is: 'stays', why: 'node still runs in it' })
  })
  it('without a folder nothing is said', async () => {
    may = undefined
    const d = desk()
    await d.marked('a')
    expect([told, timers]).toEqual([[], []])
  })
  it.each<[string, DoneFolderChoice | Error]>([
    ['"Leave its folder"', 'leave'],
    ['settings that cannot be read', new Error('EIO')]
  ])('with %s nothing happens', async (_n, word) => {
    choice = word
    const d = desk()
    await d.marked('a')
    expect([told, timers]).toEqual([[], []])
  })
  it('the setting is read again when the time is up', async () => {
    const d = desk()
    await d.marked('a')
    choice = 'leave'
    await ring()
    expect([removed, is(d)]).toEqual([[], undefined])
    choice = 'remove'
    await d.marked('a')
    choice = new Error('EIO')
    await ring()
    expect([removed, is(d)]).toEqual([[], { is: 'stays', why: 'the settings cannot be read now' }])
    choice = 'remove'
    await d.marked('a')
    choice = 'ask'
    await ring()
    expect([removed, is(d)]).toEqual([[], { is: 'asks' }])
  })
})

describe('"Ask me"', () => {
  beforeEach(() => void (choice = 'ask'))
  it('asks, and removes only after a yes, then at once', async () => {
    const d = desk()
    await d.marked('a')
    expect(is(d)).toEqual({ is: 'asks' })
    expect(timers).toEqual([])
    d.answer('a', true)
    await settle()
    expect(removed).toEqual(['a'])
    expect(is(d)).toEqual({ is: 'gone' })
  })
  it('a no, or putting the line away, keeps the folder', async () => {
    const d = desk()
    await d.marked('a')
    d.answer('a', false)
    await d.marked('b')
    d.putAway('b')
    await settle()
    expect([removed, d.list()]).toEqual([[], []])
    // An answer to what is not asked any more is none.
    d.answer('a', true)
    await settle()
    expect(removed).toEqual([])
  })
  it('one that is joined to another ticket meanwhile keeps its folder, but a question stays, and what git has begun comes to its end', async () => {
    choice = 'remove'
    const d = desk()
    await d.marked('a')
    const looks = d.marked('b')
    d.keep('b')
    await looks
    d.keep('a')
    choice = 'ask'
    await d.marked('c')
    d.keep('c')
    await ring()
    expect([removed, d.list().map((x) => [x.ticketId, x.state.is])]).toEqual([[], [['c', 'asks']]])
    isHeld = true
    d.answer('c', true)
    await settle()
    d.keep('c')
    going.at(-1)!.go()
    await settle()
    expect([removed, is(d, 'c')]).toEqual([['c'], { is: 'gone' }])
  })
  it('does not ask for one that stays anyway', async () => {
    may = { ok: false, reason: 'B works in it too' }
    const d = desk()
    await d.marked('a')
    expect(is(d)).toEqual({ is: 'stays', why: 'B works in it too' })
  })
})

describe('a repo with a clean-up command', () => {
  const DOWN = 'docker compose down -v'
  it('is asked about, by its name, also when folders go by themselves', async () => {
    may = { ok: true, runs: DOWN }
    const d = desk()
    await d.marked('a')
    expect(is(d)).toEqual({ is: 'asks', runs: DOWN })
    expect([timers, removed]).toEqual([[], []])
    d.answer('a', true)
    await settle()
    expect([allowed, removed, is(d)]).toEqual([[DOWN], ['a'], { is: 'gone' }])
  })
  it('that has got it, or another one, since then is asked about once more', async () => {
    const d = desk()
    await d.marked('a')
    removal = { ok: false, reason: 'your clean-up command would run there first', runs: DOWN }
    await ring()
    expect([allowed, is(d)]).toEqual([[undefined], { is: 'asks', runs: DOWN }])
    removal = { ok: false, reason: 'your clean-up command would run there first', runs: 'make clean' }
    d.answer('a', true)
    await settle()
    expect([allowed.at(-1), is(d)]).toEqual([DOWN, { is: 'asks', runs: 'make clean' }])
    removal = { ok: true }
    d.answer('a', true)
    await settle()
    expect([allowed.at(-1), is(d)]).toEqual(['make clean', { is: 'gone' }])
  })
})

describe('a changed mind', () => {
  it('Undo within the ten seconds opens the ticket and touches no folder', async () => {
    const d = desk()
    await d.marked('a')
    expect((await undo(d, 'a')).done).toBe(false)
    await ring()
    expect([removed, d.list(), makeAgain.mock.calls]).toEqual([[], [], []])
  })
  it('Undo after it makes the folder again', async () => {
    const d = desk()
    await d.marked('a')
    await ring()
    expect((await undo(d, 'a')).done).toBe(false)
    await settle()
    expect(makeAgain).toHaveBeenCalledWith('a')
    expect(is(d)).toBeUndefined()
    expect(told.slice(-2)).toEqual([['a', 'comes-back'], ['a', undefined]])
  })
  it('Undo in the middle of it stops what has not happened yet, and makes the folder again when it has', async () => {
    isHeld = true
    const d = desk()
    await d.marked('a')
    await ring()
    expect(is(d)).toEqual({ is: 'going' })
    await undo(d, 'a')
    expect(await going[0]!.isStill()).toBe(false)
    going[0]!.go()
    await settle()
    expect([removed, makeAgain.mock.calls, d.list()]).toEqual([[], [], []])
  })
  it.each<[string, RestoreResult<Ticket> | Error, string]>([
    ['git fails', new Error('Could not make the folder again: no space'), 'Could not make the folder again: no space'],
    ['something else stands there', { ok: false, folder: { is: 'blocked', why: 'occupied', path: '/x' } }, 'press Resume, which says what can be done']
  ])('a folder that does not come back is said, with the ticket open: %s', async (_n, how, why) => {
    made = how
    const d = desk()
    await d.marked('a')
    await ring()
    expect((await undo(d, 'a')).done).toBe(false)
    await settle()
    expect(is(d)).toEqual({ is: 'not-back', why })
    // Until the ticket has a folder again.
    d.onTicket(ticket('a', { done: false, folderRemoved: true }))
    expect(is(d)).toBeDefined()
    d.onTicket(ticket('a', { done: false }))
    expect(is(d)).toBeUndefined()
  })
  it('a ticket that is opened in any other way, also by news, takes the removal back', async () => {
    const d = desk()
    await d.marked('a')
    d.onTicket(ticket('a', { done: false }))
    await ring()
    expect([removed, d.list()]).toEqual([[], []])
    // Also between the press and the first look.
    const marked = d.marked('b')
    d.onTicket(ticket('b', { done: false }))
    await marked
    await ring()
    expect([removed, d.list()]).toEqual([[], []])
  })
  it('a ticket that is opened in any other way while git is at it gets its folder back too, once', async () => {
    isHeld = true
    const d = desk()
    await d.marked('a')
    await ring()
    d.onTicket(ticket('a', { done: false }))
    // Too late: git was past the last question.
    removed.push('a')
    going[0]!.isStill = async () => true
    going[0]!.go()
    await settle()
    expect(makeAgain.mock.calls).toEqual([['a']])
    expect(told.map(([, state]) => state)).toEqual(['waits', 'going', 'comes-back', undefined])
  })
  it('the same goes for a removal by the button in Worktrees, which has no line until then', async () => {
    isHeld = true
    const d = desk()
    const pressed = d.removeNow('a')
    await settle()
    expect(d.list()).toEqual([])
    const open = undo(d)
    going[0]!.isStill = async () => true
    going[0]!.go()
    await Promise.all([pressed, open])
    await settle()
    expect(makeAgain.mock.calls).toEqual([['a']])
    expect([told.map(([, state]) => state), d.list()]).toEqual([['comes-back', undefined], []])
    // One that nobody opens leaves nothing behind.
    const next = d.removeNow('b')
    await settle()
    going[1]!.go()
    expect(await next).toEqual({ ok: true })
    await undo(d, 'b')
    await settle()
    expect(makeAgain).toHaveBeenCalledTimes(1)
  })
  it('an Undo that is refused removes nothing all the same, and of a folder that is gone it can be pressed again', async () => {
    const d = desk()
    isMerged = true
    await d.marked('a')
    await expect(undo(d, 'a')).rejects.toThrow('part of B')
    await ring()
    expect([removed, d.list()]).toEqual([[], []])
    await d.marked('b')
    await ring()
    await expect(undo(d, 'b')).rejects.toThrow('part of B')
    expect(is(d, 'b')).toEqual({ is: 'gone' })
    isMerged = false
    await undo(d, 'b')
    await settle()
    expect(makeAgain).toHaveBeenCalledTimes(1)
  })
  it('marked done twice waits once, from the second time on', async () => {
    const d = desk()
    await d.marked('a')
    await d.marked('a')
    expect(timers.map((t) => t.isOff)).toEqual([true, false])
    await ring()
    expect(removed).toEqual(['a'])
  })
  it('a line that was read is put away, but not one of a removal that is still to come', async () => {
    const d = desk()
    await d.marked('a')
    d.putAway('a')
    expect(is(d)).toEqual({ is: 'waits' })
    await ring()
    d.putAway('a')
    expect(d.list()).toEqual([])
  })
})

it('several go one after the other', async () => {
  isHeld = true
  const d = desk()
  for (const id of ['a', 'b', 'c']) await d.marked(id)
  await ring()
  expect(going.map((g) => g.id)).toEqual(['a'])
  expect([is(d, 'a'), is(d, 'b')]).toEqual([{ is: 'going' }, { is: 'waits' }])
  // One that waits behind another can still be taken back for nothing, and its line goes at once.
  await undo(d, 'b')
  expect(is(d, 'b')).toBeUndefined()
  going[0]!.go()
  await settle()
  expect(going.map((g) => g.id)).toEqual(['a', 'c'])
  going[1]!.go()
  await settle()
  expect(removed).toEqual(['a', 'c'])
})

describe('a quit', () => {
  it('in between keeps the folder', async () => {
    const d = desk()
    await d.marked('a')
    d.stop()
    await ring()
    expect(removed).toEqual([])
    expect(timers.every((t) => t.isOff)).toBe(true)
    await d.marked('b')
    await ring()
    expect(removed).toEqual([])
  })
  it('stops one that is at its checks, and waits for it', async () => {
    isHeld = true
    const d = desk()
    expect(d.ending()).toBeUndefined()
    await d.marked('a')
    await ring()
    d.stop()
    const end = d.ending()
    expect(end).toBeDefined()
    going[0]!.go()
    await end
    expect(removed).toEqual([])
    expect(d.ending()).toBeUndefined()
  })
})

describe('"Remove" for all done tickets, in Worktrees', () => {
  it('goes behind what is under way, one at a time, and says what stays', async () => {
    const d = desk()
    expect(await d.removeNow('a')).toEqual({ ok: true })
    removal = { ok: false, reason: 'it is locked in git' }
    expect(await d.removeNow('b')).toEqual({ ok: false, reason: 'it is locked in git' })
    removal = undefined
    expect(await d.removeNow('c')).toEqual({ ok: false, reason: 'is not the folder of a done ticket any more' })
    expect(d.list()).toEqual([])
  })
  it('runs only the clean-up command that stood at the button', async () => {
    const d = desk()
    await d.removeNow('a', 'make clean')
    expect(allowed).toEqual(['make clean'])
    removal = { ok: false, reason: 'your clean-up command would run there first', runs: 'make all clean' }
    expect(await d.removeNow('b', 'make clean')).toEqual({ ok: false, reason: 'your clean-up command would run there first, and you were not told of this one: make all clean. Press Refresh, then the button again' })
  })
  it('one that waits anyway goes now, and once', async () => {
    const d = desk()
    await d.marked('a')
    await d.removeNow('a')
    await ring()
    expect(removed).toEqual(['a'])
  })
})
