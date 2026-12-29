// The small windows, with windows that a test opens, closes and breaks.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC, type Face } from '@shared/ipc'
import type { Ticket } from '@shared/ticket'
import { createOwnPages, FULL, PAGE_GONE } from '../../src/main/windows/ownPages'
import { BROKE, createPopouts, LOAD_MS, REFUSED, type TicketWindow } from '../../src/main/windows/popouts'
import type { KeptSizes, KeptWindow } from '../../src/main/windows/popoutFile'
import { createWindows, type AppWindow } from '../../src/main/windows/registry'
import { registerWindowIpc } from '../../src/main/windows/windowIpc'

const make = (id: string, more: Partial<Ticket> = {}): Ticket => ({ id, source: 'manual', key: `${id}-1`, title: `Ticket ${id}`, sessionId: `s-${id}`, createdAt: 1, updatedAt: 1, done: false, ...more })

/** The windows as macOS has them: the last one that was shown is in front, and when it goes the one before it comes there. */
function world() {
  let last = 0
  const order: number[] = []
  const got: Record<number, unknown[][]> = {}
  const gone = new Set<number>()
  const quitting = { now: false }
  /** The tickets whose session has ended. */
  const ended = new Set<string>()
  /** Another app is in front: none of these windows has the focus then. */
  const away = { now: false }
  const front = (): number | undefined => (away.now ? undefined : order.at(-1))
  const toFront = (id: number): void => {
    leave(id)
    order.push(id)
  }
  const leave = (id: number): void => void (order.includes(id) && order.splice(order.indexOf(id), 1))
  const minimizing = new Map<number, () => void>()
  const base = (): AppWindow => {
    const id = ++last
    got[id] = []
    toFront(id)
    return {
      id,
      isDestroyed: () => gone.has(id),
      isFocused: () => front() === id,
      canBeSeen: () => true,
      send: (...m) => {
        if (gone.has(id)) throw new Error('Object has been destroyed')
        got[id]!.push(m)
      },
      show: () => toFront(id),
      onMinimize: (cb) => void minimizing.set(id, cb)
    }
  }
  type Opened = TicketWindow & { place: number; title: string; isBehind: boolean; pins: boolean[]; now: { width: number; height: number }; shapes: Array<[Face, unknown]>; crash(): void }
  /** As Electron keeps it: the size that the last window of that place had. */
  const lastSize: Record<number, { width: number; height: number }> = {}
  const small: Opened[] = []
  const pages: Opened[] = []
  const openWindow = (o: { place: number; title: string; isBehind: boolean }, into = small): Opened => {
    const w = base()
    // It opens under all that is there.
    if (o.isBehind) order.unshift(order.pop()!)
    const [closing, lost] = [new Set<() => void>(), new Set<() => void>()]
    const go = (): void => {
      gone.add(w.id)
      leave(w.id)
      if (into === small) lastSize[o.place] = win.now
      lost.forEach((cb) => cb())
    }
    const win: Opened = {
      ...w,
      ...o,
      pins: [] as boolean[],
      now: lastSize[o.place] ?? { width: 560, height: 640 },
      shapes: [],
      size: () => win.now,
      reshape: (face, size) => {
        win.shapes.push([face, size])
        if (size === 'first') win.now = face === 'ticket' ? { width: 1100, height: 800 } : { width: 560, height: 640 }
        else if (size) win.now = size
      },
      setOnTop: (isOnTop: boolean) => void win.pins.push(isOnTop),
      close: () => {
        closing.forEach((cb) => cb())
        go()
      },
      destroy: go,
      onClose: (cb: () => void) => void closing.add(cb),
      onLost: (cb: () => void) => void lost.add(cb),
      crash: () => lost.forEach((cb) => cb())
    }
    into.push(win)
    return win
  }
  const windows = createWindows()
  const app = base()
  windows.setApp(app)
  // As macOS does it: it brings the next one to the front, and says so only then.
  const minimize = (win: { id: number }): void => {
    leave(win.id)
    order.unshift(win.id)
    minimizing.get(win.id)!()
  }
  const timers = new Set<() => void>()
  const tell = vi.fn()
  const save = vi.fn<(windows: KeptWindow[], sizes: KeptSizes) => void>()
  /** What is told of a window with the whole ticket, for the words in it. */
  const words: string[] = []
  const tickets: Record<string, Ticket> = Object.fromEntries([make('A'), make('B'), make('C'), make('D'), make('M', { mergedInto: 'B' }), make('N', { sessionId: undefined })].map((t) => [t.id, t]))
  const setTimer = (fn: () => void, ms: number): (() => void) => {
    expect(ms).toBe(LOAD_MS)
    timers.add(fn)
    return () => void timers.delete(fn)
  }
  const popouts = createPopouts({
    windows,
    openWindow: (o) => openWindow(o),
    ticket: async (id) => {
      if (id === 'unreadable') throw new Error('EACCES')
      return tickets[id]
    },
    save,
    isQuitting: () => quitting.now,
    isRunning: (id) => !ended.has(id),
    tell,
    setTimer,
    moves: { opened: (ticketId, id) => void words.push(`opened ${ticketId} ${id}`), began: (id) => void words.push(`began ${id}`), left: (id) => void words.push(`left ${id}`), gone: (id) => void words.push(`gone ${id}`) }
  })
  /** What is told of each window, for the words in it. */
  const moved: string[] = []
  const ownPages = createOwnPages({ windows, openWindow: ({ place, title }) => openWindow({ place, title, isBehind: false }, pages), ticket: async (id) => tickets[id], isQuitting: () => quitting.now, tell, wentAway: popouts.wentAway, setTimer, moves: { opened: (s, id) => void moved.push(`${s.page} of ${s.ticketId} opened ${id}`), left: (id) => void moved.push(`left ${id}`), gone: (id) => void moved.push(`gone ${id}`), began: (id) => void moved.push(`began ${id}`) } })
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  // index.ts does this for the app's own window.
  app.onMinimize(() => popouts.wentAway(app))
  registerWindowIpc({ ipcMain: { handle: (c, f) => void handlers.set(c, f), on: (c, f) => void handlers.set(c, f) }, windows, popouts, ownPages })
  return {
    windows,
    popouts,
    ownPages,
    moved,
    pages,
    app,
    small,
    front,
    tell,
    save,
    words,
    lastSize,
    quitting,
    ended,
    away,
    minimize,
    gone,
    got: (id: number, channel: string) => got[id]!.filter(([c]) => c === channel).map((m) => m.slice(1)),
    timeUp: () => [...timers].forEach((fn) => fn()),
    // A page that has let go names the time it was asked to, which is the last one here.
    call: (from: { id: number }, channel: string, ...args: unknown[]) => handlers.get(channel)!({ sender: from }, ...(channel === IPC.popoutsRested ? (got[from.id]!.findLast(([c]) => c === IPC.popoutsOnRest)?.slice(1) ?? args) : args))
  }
}
let w: ReturnType<typeof world>
beforeEach(() => void (w = world()))

describe('out', () => {
  it('the window opens in front, holds the ticket at once, and its page hears that somebody chose it', async () => {
    expect(await w.call(w.app, IPC.popoutsOpen, 'A')).toEqual({ ok: true })
    const [win] = w.small
    expect([w.front(), win!.title, w.windows.holderOf('A')?.id]).toEqual([win!.id, 'A-1', win!.id])
    expect(w.got(w.app.id, IPC.popoutsOnChanged)).toEqual([[['A'], []]])
    expect(await w.call(win!, IPC.popoutsSelf)).toEqual({ is: 'small', ticketId: 'A', face: 'terminal', isChosen: true, isOnTop: false })
    // A page that is loaded again was chosen by nobody.
    expect(await w.call(win!, IPC.popoutsSelf)).toEqual({ is: 'small', ticketId: 'A', face: 'terminal', isChosen: false, isOnTop: false })
    expect(await w.call(w.app, IPC.popoutsSelf)).toEqual({ is: 'app' })
    expect(await w.call({ id: 99 }, IPC.popoutsSelf)).toEqual({ is: 'none' })
  })

  it('a second press brings the same window to the front, also when both come at once', async () => {
    await Promise.all([w.popouts.open('A'), w.popouts.open('A')])
    expect(w.small).toHaveLength(1)
    w.app.show()
    await w.popouts.open('A')
    expect(w.small).toHaveLength(1)
    expect(w.front()).toBe(w.small[0]!.id)
  })

  it('needs a session and a free place, and says so', async () => {
    expect(await w.popouts.open('N')).toEqual({ ok: false, reason: REFUSED.noSession })
    expect(await w.popouts.open('gone')).toEqual({ ok: false, reason: REFUSED.noSession })
    for (const id of ['A', 'B', 'C']) await w.popouts.open(id)
    expect(await w.popouts.open('D')).toEqual({ ok: false, reason: REFUSED.full })
    expect(w.tell.mock.calls).toEqual([['N', REFUSED.noSession], ['gone', REFUSED.noSession], ['D', REFUSED.full]])
    expect(w.small.map((s) => s.place)).toEqual([1, 2, 3])
    // The place that is free again is taken by the next one, so it opens where that window was.
    w.popouts.back('B')
    await w.popouts.open('D')
    expect(w.small.at(-1)).toMatchObject({ title: 'D-1', place: 2 })
  })

  it('needs a session that runs, as what an ended one left on its second screen would be lost; one that is out already is shown', async () => {
    w.ended.add('A')
    expect(await w.popouts.open('A')).toEqual({ ok: false, reason: REFUSED.ended })
    expect([w.small.length, w.tell.mock.calls]).toEqual([0, [['A', REFUSED.ended]]])
    await w.popouts.open('B')
    w.ended.add('B')
    w.app.show()
    expect(await w.popouts.open('B')).toEqual({ ok: true })
    expect(w.front()).toBe(w.small[0]!.id)
  })

  it('of a press some time ago, as before a Resume, it has the keyboard only when the user is still there with the app in front', async () => {
    const open = (id: string, isChosen: boolean): unknown => w.call(w.app, IPC.popoutsOpen, id, { isChosen })
    expect(await open('A', true)).toEqual({ ok: true })
    expect(w.front()).toBe(w.small[0]!.id)
    w.app.show()
    expect(await open('B', false)).toEqual({ ok: true })
    expect([w.front(), await w.call(w.small[1]!, IPC.popoutsSelf)]).toEqual([w.app.id, { is: 'small', ticketId: 'B', face: 'terminal', isChosen: false, isOnTop: false }])
    // One that is out by now stays where it is.
    for (const isChosen of [true, false]) await open('A', isChosen)
    expect([w.front(), w.small.length]).toEqual([w.app.id, 2])
    // They are at the ticket, but in another app.
    w.away.now = true
    await open('C', true)
    w.away.now = false
    expect(w.front()).toBe(w.app.id)
  })

  it('nor when the app came to the front by itself, and its page still believes that somebody is in the terminal', async () => {
    w.windows.rest(w.app)
    await w.call(w.app, IPC.popoutsOpen, 'A', { isChosen: true })
    expect(w.front()).toBe(w.app.id)
    w.call(w.app, IPC.popoutsRested)
    await w.call(w.app, IPC.popoutsOpen, 'B', { isChosen: true })
    expect(w.front()).toBe(w.small[1]!.id)
  })

  it('opens none while the app quits', async () => {
    w.quitting.now = true
    expect(await w.popouts.open('A')).toMatchObject({ ok: false })
    expect(w.small).toHaveLength(0)
  })

  it('a window whose user has gone to the page in the app takes no key until its page has let go', async () => {
    await w.popouts.open('A')
    const [win] = w.small
    await w.call(win!, IPC.popoutsSelf)
    w.call(win!, IPC.popoutsOpenPage)
    expect([w.front(), w.windows.isResting(win!.id), w.got(win!.id, IPC.popoutsOnRest).length]).toEqual([w.app.id, true, 1])
    w.call(win!, IPC.popoutsRested)
    // Chosen again by a press.
    w.call(w.app, IPC.popoutsShow, 'A')
    expect([w.front(), w.windows.isResting(win!.id), w.got(win!.id, IPC.popoutsOnChoose).length]).toEqual([win!.id, false, 1])
  })

  it('is asked for in the app alone', async () => {
    await w.popouts.open('A')
    w.call(w.small[0]!, IPC.popoutsShow, 'A')
    expect(await w.call(w.small[0]!, IPC.popoutsOpen, 'B')).toMatchObject({ ok: false })
    expect(w.windows.out()).toEqual(['A'])
  })
})

describe('whether a window has come to the front by itself', () => {
  const told = (id: number): unknown => w.got(id, IPC.popoutsOnRest).at(-1)?.[1]
  const chat = async (id: string): Promise<void> => void (await w.call(w.app, IPC.popoutsOpenOwnPage, id, 'side'))

  it.each([
    ['closes', (): void => w.small[0]!.close()],
    ['is brought back by its own button', (): void => void w.call(w.small[0]!, IPC.popoutsBringBack, 'A')],
    ['breaks', (): void => w.small[0]!.crash()],
    ['goes into the Dock', (): void => w.minimize(w.small[0]!)]
  ])('it has when another one %s in front of it, the app, a small one and a chat alike', async (_name, how) => {
    await w.popouts.openTicket('B')
    await chat('C')
    await w.popouts.openTicket('A')
    w.small.reverse()
    how()
    for (const id of [w.app.id, w.small[1]!.id, w.pages[0]!.id]) expect([told(id), w.windows.cameByItself(id)], String(id)).toEqual([true, true])
  })

  it('it has not by a press of his: a way to the app, "Show the window", a banner, or the ticket taken out', async () => {
    await w.popouts.openTicket('A')
    const [win] = w.small
    await w.call(win!, IPC.popoutsSelf)
    w.call(win!, IPC.popoutsOpenPage, 'settings')
    expect([w.front(), told(w.app.id), w.windows.isResting(w.app.id), w.windows.cameByItself(w.app.id)]).toEqual([w.app.id, false, true, false])
    w.call(w.app, IPC.popoutsShow, 'A', {})
    expect([w.front(), told(win!.id), w.windows.cameByItself(win!.id)]).toEqual([win!.id, false, false])
    // As index.ts leads a banner there.
    w.app.show()
    w.popouts.showPage('A', { part: 'messages' })
    expect([w.front(), told(win!.id), w.windows.cameByItself(win!.id)]).toEqual([win!.id, false, false])
    w.app.show()
    expect(w.got(w.app.id, IPC.popoutsOnRest)).toHaveLength(1)
  })

  it('nor by a banner that is about no ticket, as of a meeting: the app is in front, and nobody is in its terminal', async () => {
    await w.popouts.open('A')
    w.popouts.showApp()
    expect([w.front(), told(w.app.id), w.windows.isResting(w.app.id), w.windows.cameByItself(w.app.id)]).toEqual([w.app.id, false, true, false])
    expect(w.got(w.app.id, IPC.systemOnSelectTicket)).toEqual([])
  })

  it('nothing is kept of a window that is gone, though it was asked to let go or lay behind others', async () => {
    const ids: number[] = []
    for (let i = 0; i < 5; i++) {
      await chat('C')
      await w.popouts.openTicket('A')
      const [page, win] = [w.pages.at(-1)!, w.small.at(-1)!]
      ids.push(page.id, win.id)
      w.windows.rest(win, true)
      w.windows.rest(page, true)
      for (const x of [page, win]) w.call(x, IPC.popoutsCovered, true)
      win.close()
      page.close()
      // The last word of a page can come behind its close.
      expect([page, win].map((x) => w.windows.isResting(x.id))).toEqual([false, false])
    }
    // One with the same number would be seen.
    for (const id of ids) {
      w.windows.give('B', { ...w.app, id, isFocused: () => false })
      expect(w.windows.isShown('B'), String(id)).toBe(true)
    }
  })

  it('a page that begins anew has answered, one of a chat too', async () => {
    await chat('C')
    await w.popouts.openTicket('A')
    w.small[0]!.close()
    expect(w.windows.cameByItself(w.pages[0]!.id)).toBe(true)
    await w.call(w.pages[0]!, IPC.popoutsSelf)
    expect(w.windows.isResting(w.pages[0]!.id)).toBe(false)
  })
})

describe('a page of a ticket in a window of its own, such as its graph', () => {
  const open = (id: string): unknown => w.call(w.app, IPC.popoutsOpenOwnPage, id, 'graph')
  const appRests = (): number => w.got(w.app.id, IPC.popoutsOnRest).length

  it('opens in front and knows what it is for; it needs no session and takes no place of the terminals', async () => {
    for (const id of ['A', 'B', 'C']) await w.popouts.open(id)
    expect(await open('N')).toEqual({ ok: true })
    const [win] = w.pages
    expect([w.front(), win!.title, w.windows.out()]).toEqual([win!.id, 'N-1 graph', ['A', 'B', 'C']])
    expect(await w.call(win!, IPC.popoutsSelf)).toEqual({ is: 'page', page: 'graph', ticketId: 'N', isOnTop: false })
    // Its terminal can be out beside it, and which windows there are for the next start is of the terminals alone.
    expect(w.save.mock.lastCall![0].map((k) => k.ticketId)).toEqual(['A', 'B', 'C'])
  })

  it('there is one for each ticket, which a second press brings to the front, and three at most', async () => {
    for (const id of ['A', 'B', 'C', 'A']) await open(id)
    expect([w.pages.length, w.front()]).toEqual([3, w.pages[0]!.id])
    expect(await open('D')).toEqual({ ok: false, reason: FULL })
    w.pages[1]!.close()
    await open('D')
    expect(w.pages.at(-1)).toMatchObject({ title: 'D-1 graph', place: 2 })
  })

  it('of a board opens where somebody was on it, and one that is there goes there too', async () => {
    const at = (spot?: unknown): unknown => w.call(w.app, IPC.popoutsOpenOwnPage, 'A', 'board', spot)
    const spot = { view: 'changed', service: 0, box: 'now', step: 3 }
    await at(spot)
    const [win] = w.pages
    expect(await w.call(win!, IPC.popoutsSelf)).toEqual({ is: 'page', page: 'board', ticketId: 'A', isOnTop: false, spot })
    await at({ view: 'cases', service: 1 })
    await at()
    expect(w.got(win!.id, IPC.popoutsOnSpot)).toEqual([[{ view: 'cases', service: 1 }]])
    // After a reload it is where the last press led to.
    expect(await w.call(win!, IPC.popoutsSelf)).toMatchObject({ spot: { view: 'cases', service: 1 } })
    for (const bad of [{ view: 'other', service: 0 }, { view: 'changed', service: -1 }, { view: 'changed', service: 0, box: '"] body' }, { ...spot, more: 1 }]) await expect(async () => at(bad)).rejects.toThrow()
  })

  it('is asked for in the app alone, for a ticket that is there and a kind that is known', async () => {
    await open('A')
    expect(await w.call(w.pages[0]!, IPC.popoutsOpenOwnPage, 'B', 'graph')).toMatchObject({ ok: false })
    expect(await open('gone')).toEqual({ ok: false, reason: PAGE_GONE })
    expect(await open('M')).toEqual({ ok: false, reason: PAGE_GONE })
    expect(() => w.call(w.app, IPC.popoutsOpenOwnPage, 'A', 'terminal')).toThrow()
    expect(w.pages).toHaveLength(1)
  })

  it.each([
    ['closes', () => w.pages[0]!.close()],
    ['breaks', () => w.pages[0]!.crash()],
    ['goes into the Dock', () => w.minimize(w.pages[0]!)]
  ])('when it %s in front, nobody is in the terminal of the window that comes there', async (_name, how) => {
    await open('A')
    how()
    expect([w.front(), appRests(), w.windows.isResting(w.app.id)]).toEqual([w.app.id, 1, true])
  })

  it('that closes behind the app takes nobody out of a terminal', async () => {
    await open('A')
    w.app.show()
    w.pages[0]!.close()
    expect(appRests()).toBe(0)
    expect(w.windows.whose(w.pages[0]!.id)).toBeUndefined()
  })

  it('that broke, or never came, is said and can be opened again', async () => {
    await open('A')
    w.timeUp()
    expect([w.gone.has(w.pages[0]!.id), w.tell.mock.calls]).toEqual([true, [['A', 'The window of its graph closed by itself. You can open it again.']]])
    expect(await open('A')).toEqual({ ok: true })
    await w.call(w.pages[1]!, IPC.popoutsSelf)
    w.timeUp()
    expect(w.pages).toHaveLength(2)
  })

  it('leads to its ticket in the app, at the part that it names, with nobody in a terminal; it can bring no chat back', async () => {
    await w.popouts.open('B')
    await open('A')
    w.call(w.pages[0]!, IPC.popoutsOpenPage, 'why')
    expect(w.got(w.app.id, IPC.systemOnSelectTicket)).toEqual([['A', { part: 'why' }]])
    expect([w.front(), w.windows.isResting(w.app.id)]).toEqual([w.app.id, true])
    // Not at one that its buttons never name: of the folder the app would say that it is gone.
    for (const part of ['settings', 'folder', 'plan', { toString: () => 'why' }]) w.call(w.pages[0]!, IPC.popoutsOpenPage, part)
    expect(w.got(w.app.id, IPC.systemOnSelectTicket).slice(1)).toEqual(Array.from({ length: 4 }, () => ['A', undefined]))
    w.call(w.pages[0]!, IPC.popoutsBringBack, 'B')
    expect(w.windows.out()).toEqual(['B'])
  })

  it('has a pin of its own, and closes when its ticket went into another one', async () => {
    await open('A')
    w.call(w.pages[0]!, IPC.popoutsSetOnTop, true)
    expect(w.pages[0]!.pins).toEqual([true])
    w.ownPages.onTicket(make('A'))
    expect(w.gone.size).toBe(0)
    w.ownPages.onTicket(make('A', { mergedInto: 'B' }))
    expect(w.gone.has(w.pages[0]!.id)).toBe(true)
  })
})

describe('the chat about a change in a window of its own', () => {
  const TURN = '11111111-1111-4111-8111-111111111111'
  const open = (id: string, page = 'side'): unknown => w.call(w.app, IPC.popoutsOpenOwnPage, id, page)
  const told = (): unknown => w.got(w.app.id, IPC.popoutsOnOwnPages).at(-1)?.[0]

  it('stands beside the graph of the same ticket, three of both together, and the app hears which there are', async () => {
    await open('A', 'graph')
    await open('A')
    await open('B')
    expect(w.pages.map(({ place, title }) => [place, title])).toEqual([[1, 'A-1 graph'], [2, 'A-1 chat about the change'], [3, 'B-1 chat about the change']])
    expect(await open('C', 'graph')).toEqual({ ok: false, reason: FULL })
    expect(await open('C')).toEqual({ ok: false, reason: FULL })
    const all = [{ ticketId: 'A', page: 'graph' }, { ticketId: 'A', page: 'side' }, { ticketId: 'B', page: 'side' }]
    expect([told(), await w.call(w.app, IPC.popoutsOwnPages)]).toEqual([all, all])
    w.pages[0]!.close()
    expect(told()).toEqual(all.slice(1))
  })

  it.each([
    ['its own button', () => w.call(w.pages[0]!, IPC.popoutsBringBack)],
    ['the one in the app', () => w.call(w.app, IPC.popoutsCloseOwnPage, 'A', 'side')],
    ['the red button or ⌘W', () => w.pages[0]!.close()],
    ['a break', () => w.pages[0]!.crash()],
    ['a page that never came', () => w.timeUp()],
    ['its ticket, which went into another one', () => w.ownPages.onTicket(make('A', { mergedInto: 'B' }))]
  ])('goes by %s, and what was in it is looked after once it has said its last word', async (_name, how) => {
    await open('A')
    const { id } = w.pages[0]!
    how()
    expect([...new Set(w.moved)]).toEqual([`side of A opened ${id}`, `left ${id}`, `gone ${id}`])
    expect([w.gone.has(id), told()]).toEqual([true, []])
  })

  it('a page that is loaded again is told of, as it has lost what was in it', async () => {
    await open('A')
    const [win] = w.pages
    for (let i = 0; i < 2; i++) await w.call(win!, IPC.popoutsSelf)
    expect(w.moved.slice(1)).toEqual([`began ${win!.id}`, `began ${win!.id}`])
  })

  it('that broke says that what was typed is back in the app', async () => {
    await open('A')
    w.pages[0]!.crash()
    expect(w.tell.mock.calls).toEqual([['A', 'The window of its chat about the change closed by itself. The chat is back on the page of the ticket, with what you had typed.']])
  })

  it('is closed by the app alone, and by itself; another window closes nothing', async () => {
    await open('A')
    await open('B')
    w.call(w.pages[1]!, IPC.popoutsCloseOwnPage, 'A', 'side')
    w.call(w.app, IPC.popoutsCloseOwnPage, 'A', 'graph')
    w.call(w.app, IPC.popoutsCloseOwnPage, '../A', 'side')
    expect(w.gone.size).toBe(0)
    w.call(w.pages[1]!, IPC.popoutsBringBack, 'A')
    expect([...w.gone]).toEqual([w.pages[1]!.id])
  })

  it('leads to the app with the turn whose words are to be handed over, and nobody is in a terminal there', async () => {
    await open('A')
    w.call(w.pages[0]!, IPC.popoutsOpenPage, 'why', TURN)
    expect(w.got(w.app.id, IPC.systemOnSelectTicket)).toEqual([['A', { part: 'why', turn: TURN }]])
    expect([w.front(), w.windows.isResting(w.app.id)]).toEqual([w.app.id, true])
    // Never words, and never from a window that has no chat.
    w.call(w.pages[0]!, IPC.popoutsOpenPage, 'why', 'rm -rf .')
    await open('B', 'graph')
    w.call(w.pages[1]!, IPC.popoutsOpenPage, 'why', TURN)
    expect(w.got(w.app.id, IPC.systemOnSelectTicket).slice(1)).toEqual([['A', { part: 'why' }], ['B', { part: 'why' }]])
  })

  it('is not in the file of the windows for the next start, and a quit moves nothing', async () => {
    await open('A')
    expect(w.save).not.toHaveBeenCalled()
    w.quitting.now = true
    w.pages[0]!.close()
    expect(w.moved).toHaveLength(1)
  })
})

describe('back', () => {
  beforeEach(async () => {
    await w.popouts.open('A')
    await w.call(w.small[0]!, IPC.popoutsSelf)
  })
  const rests = (): number => w.got(w.app.id, IPC.popoutsOnRest).length

  it.each([
    ['its own button', () => w.call(w.small[0]!, IPC.popoutsBringBack, 'A')],
    ['the red button or ⌘W', () => w.small[0]!.close()]
  ])('by %s: the app has the ticket, comes to the front by that, and takes no key until its page has let go', (_name, how) => {
    how()
    expect([w.gone.has(w.small[0]!.id), w.front(), w.windows.holderOf('A')?.id]).toEqual([true, w.app.id, w.app.id])
    expect(w.got(w.app.id, IPC.popoutsOnChanged)).toEqual([[['A'], []], [[], []]])
    expect([rests(), w.windows.isResting(w.app.id)]).toEqual([1, true])
    w.call(w.app, IPC.popoutsRested)
    expect(w.windows.isResting(w.app.id)).toBe(false)
    expect(w.tell).not.toHaveBeenCalled()
  })

  it('from the app, which is in front already: whoever types there goes on', () => {
    w.app.show()
    w.call(w.app, IPC.popoutsBringBack, 'A')
    expect([w.gone.has(w.small[0]!.id), w.windows.out()]).toEqual([true, []])
    expect([rests(), w.windows.isResting(w.app.id)]).toEqual([0, false])
  })

  it('a small window brings back its own ticket alone, whatever it names', () => {
    w.call({ id: 99 }, IPC.popoutsBringBack, 'A')
    expect(w.windows.out()).toEqual(['A'])
    w.call(w.small[0]!, IPC.popoutsBringBack, 'B')
    expect(w.windows.out()).toEqual([])
  })

  it('by itself when its page breaks, and the app says so', () => {
    w.small[0]!.crash()
    expect([w.gone.has(w.small[0]!.id), w.windows.out(), rests()]).toEqual([true, [], 1])
    expect(w.tell.mock.calls).toEqual([['A', BROKE]])
  })

  it('and out again: another window, which nothing of the first one touches', async () => {
    const [old] = w.small
    old!.close()
    await w.popouts.open('A')
    old!.crash()
    expect(w.windows.holderOf('A')?.id).toBe(w.small[1]!.id)
    expect(w.tell).not.toHaveBeenCalled()
  })

  it('not when the app quits: the windows go, and nothing comes back', () => {
    w.quitting.now = true
    w.small[0]!.close()
    expect(w.windows.out()).toEqual(['A'])
    expect(w.got(w.app.id, IPC.popoutsOnChanged)).toHaveLength(1)
  })
})

describe('a window whose page does not come', () => {
  it('gives the ticket back when its time is up', async () => {
    await w.popouts.open('A')
    w.timeUp()
    expect([w.windows.out(), w.gone.has(w.small[0]!.id)]).toEqual([[], true])
    expect(w.tell.mock.calls).toEqual([['A', BROKE]])
  })
  it('stays when it did come', async () => {
    await w.popouts.open('A')
    await w.call(w.small[0]!, IPC.popoutsSelf)
    w.timeUp()
    expect(w.windows.out()).toEqual(['A'])
  })
})

describe('between the windows', () => {
  beforeEach(async () => {
    await w.popouts.open('A')
  })

  it('"Show the window" brings it to the front, into its terminal, also when its page has not come yet', async () => {
    const [win] = w.small
    await w.call(win!, IPC.popoutsSelf)
    w.app.show()
    w.call(w.app, IPC.popoutsShow, 'A')
    expect([w.front(), w.got(win!.id, IPC.popoutsOnChoose)]).toEqual([win!.id, [[]]])
    expect([w.popouts.show('B'), w.popouts.show('A')]).toEqual([false, true])
  })

  it('"Open the page" brings the app to the front with that ticket, and with nobody in a terminal', () => {
    w.call(w.small[0]!, IPC.popoutsOpenPage, 'plan')
    expect(w.front()).toBe(w.app.id)
    expect(w.windows.isResting(w.app.id)).toBe(true)
    expect(w.got(w.app.id, IPC.systemOnSelectTicket)).toEqual([['A', { part: 'plan' }]])
    w.call(w.small[0]!, IPC.popoutsOpenPage, 'anything')
    expect(w.got(w.app.id, IPC.systemOnSelectTicket)[1]).toEqual(['A', undefined])
  })

  it('what was looked at there is no news here', () => {
    w.call(w.small[0]!, IPC.popoutsSeen)
    w.call(w.app, IPC.popoutsSeen)
    expect(w.got(w.app.id, IPC.popoutsOnSeen)).toEqual([['A', false]])
  })

  it('a ticket that went into another one has no window any more', () => {
    w.popouts.onTicket(make('A', { title: 'New words' }))
    expect(w.windows.out()).toEqual(['A'])
    w.popouts.onTicket(make('A', { mergedInto: 'B' }))
    expect(w.windows.out()).toEqual([])
  })

  it('one that has no session any more, as it was given another folder by hand, is back in the app, where it can be started', () => {
    w.popouts.onTicket(make('A', { sessionId: undefined }))
    expect([w.windows.out(), w.gone.has(w.small[0]!.id)]).toEqual([[], true])
  })
})

describe('after a restart', () => {
  const kept: KeptWindow[] = [{ place: 2, ticketId: 'A', isOnTop: true }, { place: 1, ticketId: 'B' }]

  it('they are there again in their places, behind the app, with nobody in a terminal, though no session runs', async () => {
    for (const id of ['A', 'B']) w.ended.add(id)
    await w.popouts.restore(kept)
    expect(w.small.map(({ title, place, pins, isBehind }) => [title, place, pins, isBehind])).toEqual([['A-1', 2, [true], true], ['B-1', 1, [], true]])
    expect([w.front(), w.windows.out()]).toEqual([w.app.id, ['A', 'B']])
    expect(await w.call(w.small[0]!, IPC.popoutsSelf)).toEqual({ is: 'small', ticketId: 'A', face: 'terminal', isChosen: false, isOnTop: true })
    // Unless somebody pressed for one before its page was there.
    w.popouts.show('B')
    expect(await w.call(w.small[1]!, IPC.popoutsSelf)).toMatchObject({ ticketId: 'B', isChosen: true })
  })

  it('not those of a ticket that is gone, went into another one or has no session, nor two in one place; a place of a newer version stays kept', async () => {
    await w.popouts.restore([
      { place: 1, ticketId: 'nowhere' },
      { place: 1, ticketId: 'M' },
      { place: 1, ticketId: 'N' },
      { place: 9, ticketId: 'C' },
      { place: 1, ticketId: 'A' },
      { place: 1, ticketId: 'B' },
      { place: 2, ticketId: 'A' }
    ])
    expect(w.windows.out()).toEqual(['A'])
    expect(w.save.mock.lastCall![0]).toEqual([{ place: 1, ticketId: 'A', isOnTop: false }, { place: 9, ticketId: 'C' }])
    // Until its ticket has a window here.
    await w.popouts.open('B')
    expect(w.save.mock.lastCall![0]).toContainEqual({ place: 9, ticketId: 'C' })
    await w.popouts.open('C')
    expect(w.save.mock.lastCall![0].filter((k) => k.ticketId === 'C')).toEqual([{ place: 3, ticketId: 'C', isOnTop: false }])
  })

  it('one whose ticket cannot be read now is kept for the next start, until its place is taken', async () => {
    await w.popouts.restore([{ place: 1, ticketId: 'unreadable', isOnTop: true }])
    expect(w.small).toHaveLength(0)
    expect(w.save.mock.lastCall![0]).toEqual([{ place: 1, ticketId: 'unreadable', isOnTop: true }])
    await w.popouts.open('A')
    expect(w.save.mock.lastCall![0]).toEqual([{ place: 1, ticketId: 'A', isOnTop: false }])
  })

  it('what is kept follows each change, and stays as it was when the app quits', async () => {
    await w.popouts.open('A')
    await w.popouts.open('B')
    w.call(w.small[1]!, IPC.popoutsSetOnTop, true)
    expect(w.small.map((s) => s.pins)).toEqual([[], [true]])
    expect(w.save.mock.lastCall![0]).toEqual([{ place: 1, ticketId: 'A', isOnTop: false }, { place: 2, ticketId: 'B', isOnTop: true }])
    w.popouts.back('A')
    expect(w.save.mock.lastCall![0]).toEqual([{ place: 2, ticketId: 'B', isOnTop: true }])
    const times = w.save.mock.calls.length
    w.quitting.now = true
    w.small[1]!.close()
    expect(w.save).toHaveBeenCalledTimes(times)
  })

  it('the pin is that of its window: the app has none, and the next chat in that place begins without', async () => {
    await w.popouts.open('A')
    w.call(w.app, IPC.popoutsSetOnTop, true)
    expect(w.small[0]!.pins).toEqual([])
    w.call(w.small[0]!, IPC.popoutsSetOnTop, true)
    w.popouts.back('A')
    await w.popouts.open('A')
    expect(w.small[1]!.pins).toEqual([])
  })
})

describe('a window that goes while another one of the app may come to the front', () => {
  const out = async (...ids: string[]): Promise<void> => {
    for (const id of ids) {
      await w.popouts.open(id)
      await w.call(w.small.at(-1)!, IPC.popoutsSelf)
    }
  }
  const resting = (): boolean[] => [w.app, ...w.small].map((x) => w.windows.isResting(x.id))

  it.each([
    ['closes', () => w.small[0]!.close()],
    ['breaks', () => w.small[0]!.crash()]
  ])('and %s while the user is in another app: back in this one, nobody is in a terminal', async (_how, go) => {
    await out('A', 'B')
    w.app.show()
    w.away.now = true
    go()
    expect(resting()).toEqual([true, false, true])
  })

  it('is no news to somebody who types in a small window while the app brings back another one', async () => {
    await out('A', 'B')
    w.popouts.back('A')
    expect(resting()).toEqual([false, false, false])
  })

  it('minimised: nobody is in a terminal of the others, whether it is a small one or the app', async () => {
    await out('A', 'B')
    w.minimize(w.small[1]!)
    expect([w.front(), resting()]).toEqual([w.small[0]!.id, [true, true, false]])
    for (const x of [w.app, ...w.small]) w.call(x, IPC.popoutsRested)
    w.app.show()
    w.minimize(w.app)
    expect(resting()).toEqual([false, true, true])
  })

  it('minimised in front of one whose page has not come yet: nobody has chosen that one any more', async () => {
    await w.popouts.open('A')
    w.app.show()
    w.minimize(w.app)
    expect(await w.call(w.small[0]!, IPC.popoutsSelf)).toMatchObject({ ticketId: 'A', isChosen: false })
  })

  it('minimised while the app quits: nothing more is said to any of them', async () => {
    await out('A')
    w.quitting.now = true
    w.minimize(w.small[0]!)
    expect(resting()).toEqual([false, false])
  })
})

describe('with three of them', () => {
  it('one that closes in front of another whose page has not come yet: nobody has chosen that one any more', async () => {
    await w.popouts.open('A')
    await w.popouts.open('B')
    w.small[1]!.close()
    expect(w.front()).toBe(w.small[0]!.id)
    expect(await w.call(w.small[0]!, IPC.popoutsSelf)).toMatchObject({ ticketId: 'A', isChosen: false })
  })

  it('one that closes in front leaves nobody in a terminal of any other window', async () => {
    for (const id of ['A', 'B', 'C']) {
      await w.popouts.open(id)
      await w.call(w.small.at(-1)!, IPC.popoutsSelf)
    }
    w.small[2]!.close()
    expect([w.app, w.small[0]!, w.small[1]!].map((x) => w.windows.isResting(x.id))).toEqual([true, true, true])
  })
})

describe('the whole ticket', () => {
  const openTicket = (id: string): unknown => w.call(w.app, IPC.popoutsOpenTicket, id)
  const self = (win: { id: number }): unknown => w.call(win, IPC.popoutsSelf)

  it('goes out in front, with nobody in its terminal, and the app hears that its page is there too', async () => {
    expect(await openTicket('A')).toEqual({ ok: true })
    const [win] = w.small
    expect([w.front(), win!.isBehind, win!.shapes]).toEqual([win!.id, false, [['ticket', 'first']]])
    expect(await self(win!)).toEqual({ is: 'small', ticketId: 'A', face: 'ticket', isChosen: false, isOnTop: false })
    expect(w.got(w.app.id, IPC.popoutsOnChanged)).toEqual([[['A'], ['A']]])
    expect(await w.call(w.app, IPC.popoutsList)).toEqual({ out: ['A'], whole: ['A'] })
    expect(w.save.mock.lastCall![0]).toEqual([{ place: 1, ticketId: 'A', isOnTop: false, face: 'ticket' }])
  })

  it('goes out before it was started and after its session has ended, and one that went into another ticket does not', async () => {
    w.ended.add('B')
    expect([await openTicket('N'), await openTicket('B')]).toEqual([{ ok: true }, { ok: true }])
    expect(await openTicket('M')).toEqual({ ok: false, reason: PAGE_GONE })
    expect(await openTicket('unreadable')).toEqual({ ok: false, reason: PAGE_GONE })
    expect(w.windows.out()).toEqual(['N', 'B'])
  })

  it('takes one of the three places, whichever face the others show', async () => {
    await w.call(w.app, IPC.popoutsOpen, 'A')
    await openTicket('B')
    await openTicket('C')
    expect(await openTicket('D')).toEqual({ ok: false, reason: REFUSED.full })
    expect(w.small.map((x) => x.place)).toEqual([1, 2, 3])
  })

  it('only a press in the app takes it out', async () => {
    await openTicket('A')
    expect(await w.call(w.small[0]!, IPC.popoutsOpenTicket, 'B')).toEqual({ ok: false, reason: 'This is done in the main window.' })
    expect(() => w.call(w.app, IPC.popoutsOpenTicket, '../x')).toThrow()
    expect(w.small).toHaveLength(1)
  })

  it('where its terminal is out already that very window grows, and its page is told', async () => {
    await w.call(w.app, IPC.popoutsOpen, 'A')
    const [win] = w.small
    await self(win!)
    w.app.show()
    await openTicket('A')
    expect([w.small.length, w.front(), win!.now]).toEqual([1, win!.id, { width: 1100, height: 800 }])
    expect(w.got(win!.id, IPC.popoutsOnFace)).toEqual([[{ face: 'ticket', n: 1 }]])
    expect(w.got(w.app.id, IPC.popoutsOnChanged).at(-1)).toEqual([['A'], ['A']])
    // One that shows all of it already only comes to the front.
    w.app.show()
    await openTicket('A')
    expect([w.front(), w.got(win!.id, IPC.popoutsOnFace).length]).toEqual([win!.id, 1])
  })

  it('leads to the page of another ticket in the app, with nobody in a terminal of either window', async () => {
    await openTicket('A')
    const [win] = w.small
    await self(win!)
    w.popouts.openOther('A', 'B')
    expect([w.front(), w.windows.isResting(w.app.id), w.windows.isResting(win!.id)]).toEqual([w.app.id, true, true])
    expect(w.got(w.app.id, IPC.systemOnSelectTicket)).toEqual([['B', undefined]])
    expect(w.windows.whole()).toEqual(['A'])
  })

  it('that window lets go of its terminal when a press for its page brings it to the front', async () => {
    await openTicket('A')
    const [win] = w.small
    await self(win!)
    w.app.show()
    w.call(w.app, IPC.popoutsShow, 'A', { part: 'plan' })
    expect([w.front(), w.windows.isResting(win!.id)]).toEqual([win!.id, true])
    expect(w.got(win!.id, IPC.systemOnSelectTicket)).toEqual([['A', { part: 'plan' }]])
    // "Open the terminal" is meant for that.
    w.call(w.app, IPC.popoutsShow, 'A')
    expect(w.got(win!.id, IPC.popoutsOnChoose)).toEqual([[]])
    // And nothing that is no part of a page is handed on.
    w.call(w.app, IPC.popoutsShow, 'A', { part: '../x' })
    expect(w.got(win!.id, IPC.systemOnSelectTicket)).toHaveLength(1)
  })

  it('a press that comes before its page is there is not lost', async () => {
    await openTicket('A')
    w.call(w.app, IPC.popoutsShow, 'A', { part: 'plan' })
    expect(await self(w.small[0]!)).toMatchObject({ to: { part: 'plan' } })
    expect(await self(w.small[0]!)).not.toHaveProperty('to')
  })

  it('the last press counts: one that opened its terminal is over when another one wants the page, though that is still loading', async () => {
    await w.call(w.app, IPC.popoutsOpen, 'A')
    await openTicket('A')
    expect(await self(w.small[0]!)).toMatchObject({ face: 'ticket', isChosen: false })
    await openTicket('B')
    w.call(w.app, IPC.popoutsShow, 'B', { part: 'plan' })
    w.call(w.app, IPC.popoutsShow, 'B')
    expect(await self(w.small[1]!)).toMatchObject({ isChosen: true })
  })

  it('changes to the terminal alone and back in the same window, and each has its own size, also in the next window of that place', async () => {
    await openTicket('A')
    const [win] = w.small
    win!.now = { width: 1300, height: 900 }
    expect(await w.call(win!, IPC.popoutsSetFace, 'terminal')).toEqual({ face: 'terminal', n: 1 })
    expect([win!.now, w.windows.whole(), w.windows.out()]).toEqual([{ width: 560, height: 640 }, [], ['A']])
    win!.now = { width: 700, height: 500 }
    expect(await w.call(win!, IPC.popoutsSetFace, 'ticket')).toEqual({ face: 'ticket', n: 2 })
    expect(win!.now).toEqual({ width: 1300, height: 900 })
    expect(w.got(w.app.id, IPC.popoutsOnChanged).map(([, whole]) => whole)).toEqual([['A'], [], ['A']])
    // It has asked for it itself, so it is not told.
    expect(w.got(win!.id, IPC.popoutsOnFace)).toEqual([])
    win!.close()
    await w.call(w.app, IPC.popoutsOpen, 'B')
    expect(w.small[1]!.now).toEqual({ width: 700, height: 500 })
    w.small[1]!.close()
    await openTicket('C')
    expect(w.small[2]!.now).toEqual({ width: 1300, height: 900 })
    expect(w.save.mock.lastCall![1]).toEqual({ 1: { terminal: { width: 700, height: 500 }, ticket: { width: 1300, height: 900 } } })
  })

  it('the size that the terminal had before there was a second face is not lost by it', async () => {
    w.lastSize[1] = { width: 620, height: 400 }
    await openTicket('A')
    await w.call(w.small[0]!, IPC.popoutsSetFace, 'terminal')
    expect(w.small[0]!.now).toEqual({ width: 620, height: 400 })
  })

  it('a ticket without a session has no terminal to show alone, and no other window than its own changes it', async () => {
    await openTicket('N')
    expect(await w.call(w.small[0]!, IPC.popoutsSetFace, 'terminal')).toEqual({ face: 'ticket', n: 0 })
    expect(await w.call(w.app, IPC.popoutsSetFace, 'terminal')).toBeUndefined()
    expect(() => w.call(w.small[0]!, IPC.popoutsSetFace, 'graph')).toThrow()
    expect(w.windows.whole()).toEqual(['N'])
    // Started, it has one.
    w.popouts.onTicket(make('N'))
    expect(await w.call(w.small[0]!, IPC.popoutsSetFace, 'terminal')).toEqual({ face: 'terminal', n: 1 })
  })

  it('stays when its ticket loses its session, and goes when the ticket goes into another one', async () => {
    await openTicket('A')
    await w.call(w.app, IPC.popoutsOpen, 'B')
    w.popouts.onTicket(make('A', { sessionId: undefined }))
    w.popouts.onTicket(make('B', { sessionId: undefined }))
    expect(w.windows.out()).toEqual(['A'])
    w.popouts.onTicket(make('A', { mergedInto: 'C' }))
    expect(w.windows.out()).toEqual([])
  })

  it('what is said of the words in it: they go to the app when it closes, breaks or shows the terminal alone, and at a quit they stay with it', async () => {
    await openTicket('A')
    const [a] = w.small
    await self(a!)
    await w.call(a!, IPC.popoutsSetFace, 'terminal')
    expect(w.words.splice(0)).toEqual([`opened A ${a!.id}`, `began ${a!.id}`, `left ${a!.id}`, `gone ${a!.id}`])
    // The terminal alone has none.
    a!.close()
    expect(w.words.splice(0)).toEqual([])
    await openTicket('A')
    const b = w.small[1]!
    b.close()
    expect(w.words.splice(0)).toEqual([`opened A ${b.id}`, `left ${b.id}`, `gone ${b.id}`])
    await openTicket('A')
    const c = w.small[2]!
    c.crash()
    expect(w.words.splice(0)).toEqual([`opened A ${c.id}`, `left ${c.id}`, `gone ${c.id}`])
    await openTicket('A')
    w.quitting.now = true
    w.small[3]!.close()
    expect(w.words).toEqual([`opened A ${w.small[3]!.id}`])
  })

  it('a change that is still on its way when the window closes counts for the words that are typed there until it is gone', async () => {
    await w.call(w.app, IPC.popoutsOpen, 'A')
    const [win] = w.small
    let atClose: unknown
    // Between the close and the end of its page.
    let isHeard: string | undefined
    win!.onClose(() => {
      atClose = w.call(win!, IPC.popoutsSetFace, 'ticket')
      isHeard = w.windows.leavingFrom(win!.id)
    })
    win!.close()
    expect([atClose, w.words, w.windows.out()]).toEqual([{ face: 'ticket', n: 1 }, [`opened A ${win!.id}`, `left ${win!.id}`, `gone ${win!.id}`], []])
    // What it saves until then is taken (gate.ts).
    expect([isHeard, w.windows.leavingFrom(win!.id)]).toEqual(['A', undefined])
    expect(await w.call(win!, IPC.popoutsSetFace, 'ticket')).toBeUndefined()
    // The other way round its page has told its last words and has none any more: they go back, and it is not made to show itself once more.
    await openTicket('B')
    const other = w.small[1]!
    w.words.length = 0
    other.onClose(() => void (atClose = w.call(other, IPC.popoutsSetFace, 'terminal')))
    other.close()
    expect([atClose, w.words]).toEqual([{ face: 'terminal', n: 1 }, [`left ${other.id}`, `gone ${other.id}`]])
  })

  it('what is only in the app brings that to the front, and what belongs to the page brings the window that has it', async () => {
    await openTicket('A')
    const [win] = w.small
    await self(win!)
    w.call(win!, IPC.popoutsOpenPage, 'settings')
    expect([w.front(), w.got(w.app.id, IPC.systemOnSelectTicket)]).toEqual([w.app.id, [['A', { part: 'settings' }]]])
    // A part that this face leads to no more.
    w.call(win!, IPC.popoutsOpenPage, 'plan')
    expect(w.got(w.app.id, IPC.systemOnSelectTicket).at(-1)).toEqual(['A', undefined])
    // The window of its chat: the words are handed over where its page is.
    await w.call(win!, IPC.popoutsOpenOwnPage, 'A', 'side')
    const [chat] = w.pages
    const turn = '00000000-0000-4000-8000-000000000001'
    w.call(chat!, IPC.popoutsOpenPage, 'why', turn)
    expect([w.front(), w.got(win!.id, IPC.systemOnSelectTicket)]).toEqual([win!.id, [['A', { part: 'why', turn }]]])
    expect(w.windows.isResting(win!.id)).toBe(true)
  })

  it('opens and closes the windows of its own chat and graph, and of no other ticket', async () => {
    await openTicket('A')
    const [win] = w.small
    expect(await w.call(win!, IPC.popoutsOpenOwnPage, 'B', 'side')).toEqual({ ok: false, reason: 'This is done in the main window.' })
    expect(await w.call(win!, IPC.popoutsOpenOwnPage, 'A', 'side')).toEqual({ ok: true })
    // Both hear of it: the tab says where the chat is.
    expect([w.app, win!].map((x) => w.got(x.id, IPC.popoutsOnOwnPages))).toEqual([[[[{ ticketId: 'A', page: 'side' }]]], [[[{ ticketId: 'A', page: 'side' }]]]])
    await w.call(w.app, IPC.popoutsOpenOwnPage, 'B', 'side')
    w.call(win!, IPC.popoutsCloseOwnPage, 'B', 'side')
    expect(w.ownPages.list()).toHaveLength(2)
    w.call(win!, IPC.popoutsCloseOwnPage, 'A', 'side')
    expect(w.ownPages.list()).toEqual([{ ticketId: 'B', page: 'side' }])
    // Its page can show all of the ticket a moment before main hears of that, so one with the terminal alone is told too.
    await w.call(w.app, IPC.popoutsOpen, 'C')
    w.call(w.app, IPC.popoutsCloseOwnPage, 'B', 'side')
    expect(w.got(w.small[1]!.id, IPC.popoutsOnOwnPages)).toEqual([[[]]])
    // With the terminal alone it does neither.
    await w.call(win!, IPC.popoutsSetFace, 'terminal')
    expect(await w.call(win!, IPC.popoutsOpenOwnPage, 'A', 'side')).toMatchObject({ ok: false })
  })

  it('what was looked at there takes the dot off in the app, with the messages, which stand there too', async () => {
    await openTicket('A')
    await w.call(w.app, IPC.popoutsOpen, 'B')
    for (const win of w.small) w.call(win, IPC.popoutsSeen)
    expect(w.got(w.app.id, IPC.popoutsOnSeen)).toEqual([['A', true], ['B', false]])
  })

  it('is there again after a restart, also without a session, in the size that Electron has kept', async () => {
    await w.popouts.restore([{ place: 2, ticketId: 'N', face: 'ticket' }, { place: 1, ticketId: 'A', face: 'ticket', isOnTop: true }, { place: 3, ticketId: 'M', face: 'ticket' }])
    expect(w.small.map((x) => [x.title, x.place, x.isBehind, x.shapes])).toEqual([['N-1', 2, true, [['ticket', undefined]]], ['A-1', 1, true, [['ticket', undefined]]]])
    expect(await self(w.small[0]!)).toMatchObject({ face: 'ticket', isChosen: false })
    expect(w.windows.whole()).toEqual(['N', 'A'])
  })

  it('a face that only a newer version has is the terminal alone here, and none without a session', async () => {
    await w.popouts.restore([{ place: 1, ticketId: 'A', face: 'poster' }, { place: 2, ticketId: 'N', face: 'poster' }])
    expect(w.small.map((x) => x.title)).toEqual(['A-1'])
    expect(await self(w.small[0]!)).toMatchObject({ face: 'terminal' })
  })
})
