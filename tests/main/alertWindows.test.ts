// A banner with several windows: it comes also while the app is in front, when nobody can see the window that shows the ticket.
import { describe, expect, it, vi } from 'vitest'
import { IPC } from '@shared/ipc'
import { defaultNotifications } from '@shared/settings'
import { createAlertService, createNotificationHolder, createNotifier, type OsNotification } from '../../src/main/alerts/alertService'

function world() {
  const sent: OsNotification[] = []
  const glows: boolean[] = []
  /** The tickets whose terminal can be seen, whether the app is in front at all, and whether its own window can be seen. */
  const eyes = { on: ['A'], inFront: true, page: true }
  let timers: Array<() => void> = []
  const now = { at: 0 }
  const svc = createAlertService({
    notify: (n) => sent.push(n),
    glow: (_batch, inFront) => glows.push(inFront),
    front: () => undefined,
    beep: () => undefined,
    setBadge: () => undefined,
    isInFront: (id, kind) => eyes.inFront && (id === undefined || (kind === 'new' ? eyes.page : eyes.on.includes(id))),
    settings: () => defaultNotifications,
    now: () => now.at,
    setTimer: (fn) => (timers.push(fn), () => void (timers = timers.filter((x) => x !== fn)))
  })
  const asks = (id: string): void => {
    svc.onStatus(id, 'working')
    svc.onStatus(id, 'needs-you', { key: id })
  }
  const later = (ms: number): void => {
    now.at += ms
    timers.splice(0).forEach((fn) => fn())
  }
  return { svc, sent, glows, eyes, asks, later, told: () => sent.flatMap((n) => n.ticketIds) }
}

describe('a question while the app is in front', () => {
  it('has a banner when its window cannot be seen, and none when it can', () => {
    const w = world()
    w.asks('A')
    expect(w.told()).toEqual([])
    w.asks('B')
    expect(w.told()).toEqual(['B'])
    // Each window still hears whether the app is in front: where it can be seen it glows.
    expect(w.glows).toEqual([true, true])
  })

  it('that is held for the next banner comes also after another window came to the front, but not once its own can be seen', () => {
    for (const [on, told] of [[['A'], ['B', 'C']], [['A', 'C'], ['B']]] as const) {
      const w = world()
      w.asks('B')
      w.asks('C')
      expect(w.told()).toEqual(['B'])
      w.eyes.on = [...on]
      w.svc.onFront()
      w.later(5000)
      expect(w.told()).toEqual(told)
    }
  })
})

describe('a Slack message of a ticket that is in its own window', () => {
  const asks = (w: ReturnType<typeof world>, id: string): void => w.svc.onSlackAsk({ id, key: id, message: `hello from ${id}`, title: 'Ann' })
  it('has a banner when nobody can see the app, though its small window is before them: the message stands on the page', () => {
    const w = world()
    asks(w, 'A')
    expect(w.told()).toEqual([])
    w.eyes.page = false
    asks(w, 'A')
    expect(w.told()).toEqual(['A'])
  })

  it('that is held for the next banner goes only once the app can be seen', () => {
    for (const isPageSeen of [false, true]) {
      const w = world()
      w.eyes.page = false
      asks(w, 'A')
      asks(w, 'B')
      expect(w.told()).toEqual(['A'])
      w.eyes.page = isPageSeen
      w.svc.onFront()
      w.eyes.page = false
      w.later(60_000)
      expect(w.told()).toEqual(isPageSeen ? ['A'] : ['A', 'B'])
    }
  })
})

describe('a click on a banner', () => {
  /** `own`: the ticket has a window of its own that shows what this news is about. */
  const click = (kind: OsNotification['kind'], own: boolean) => {
    let onClick = (): void => undefined
    const [showWindow, send, showOwn] = [vi.fn(), vi.fn(), vi.fn<(id: string, kind: string) => boolean>(() => own)]
    createNotifier({
      isSupported: () => true,
      holder: createNotificationHolder(),
      create: () => ({ on: (e, cb) => void (e === 'click' && (onClick = cb)), show: () => undefined }),
      showWindow,
      showOwn,
      send
    })({ kind, title: 't', body: 'b', ticketIds: ['A'], silent: true })
    onClick()
    expect(showOwn.mock.calls).toEqual([['A', kind]])
    return { app: showWindow.mock.calls.length, sent: send.mock.calls }
  }
  it('of Claude goes to the window that has the terminal, and the app stays where it is', () => {
    expect(click('needs-you', true)).toEqual({ app: 0, sent: [] })
    expect(click('finished', false)).toEqual({ app: 1, sent: [[IPC.systemOnSelectTicket, 'A', { terminal: true }]] })
  })
  it('of a Slack message goes to the page, in the app or in the window that has it', () => {
    expect(click('new', false)).toEqual({ app: 1, sent: [[IPC.systemOnSelectTicket, 'A', { terminal: false }]] })
    expect(click('new', true)).toEqual({ app: 0, sent: [] })
  })
})
