import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi, WatcherStatus } from '@shared/ipc'
import type { ProviderUsage, UsageWindow } from '@shared/usage'
import { setApi } from '../../src/renderer/src/api'
import App from '../../src/renderer/src/App'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { LEAVE_MS } from '../../src/renderer/src/shell/Sidebar'
import { setSidebarHidden } from '../../src/renderer/src/shell/sidebarPlace'
import { useUi } from '../../src/renderer/src/store'
import { UsageButton } from '../../src/renderer/src/usage/UsageButton'
import { listenForUsage, setUsage } from '../../src/renderer/src/usage/usageStore'
import { missingWords, paceWords, readWords, ringWords, whenWords } from '../../src/renderer/src/usage/usageWords'

// Local times, so that the tests say the same in every time zone.
const NOW = new Date(2026, 11, 28, 14, 0).getTime()
const MIN = 60_000
const HOUR = 60 * MIN
const limit = (name: string, left: number, over: { [K in keyof UsageWindow]?: UsageWindow[K] | undefined } = {}): UsageWindow => JSON.parse(JSON.stringify({ name, left, at: NOW - 4 * MIN, resetsAt: NOW + 3 * HOUR, ...over })) as UsageWindow
const claude = (...windows: UsageWindow[]): ProviderUsage => ({ provider: 'claude', isThere: true, windows })
const codex = (...windows: UsageWindow[]): ProviderUsage => ({ provider: 'codex', isThere: true, windows })
const gone = (provider: 'codex' | 'google'): ProviderUsage => ({ provider, isThere: false, windows: [] })

let looks = 0
beforeEach(() => {
  looks = 0
  vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  localStorage.clear()
  useUi.setState(useUi.getInitialState(), true)
  setUsage([])
  useUi.setState({ watcher: { state: 'idle' } })
  const api = createPreviewApi({ inboxDelayMs: 0 })
  api.usage.look = () => void looks++
  setApi(api)
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} })
})
afterEach(() => {
  cleanup()
  setApi(null)
  setUsage([])
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const show = (...all: ProviderUsage[]): HTMLElement => {
  setUsage(all)
  render(<UsageButton className="rail-item" isPlace />)
  return screen.getByRole('button', { name: /^Usage/ })
}
const rings = (): string[] => [...document.querySelectorAll('.usage-ring')].map((r) => r.className.replace('usage-ring ', ''))

describe('the words', () => {
  it('a time in his own time: today, a weekday, and a date where a weekday could be the next one', () => {
    expect(whenWords(new Date(2026, 11, 28, 16, 50).getTime(), NOW)).toBe('today 16:50')
    expect(whenWords(new Date(2026, 11, 30, 14, 30).getTime(), NOW)).toBe('Wed 14:30')
    expect(whenWords(new Date(2027, 0, 4, 14, 30).getTime(), NOW)).toBe('4 Jan 2027, 14:30')
  })

  it('a time in the time zone that the Mac has now, also when that has changed since the app was opened', () => {
    const before = process.env['TZ']
    const at = Date.UTC(2026, 11, 28, 12, 51)
    const now = Date.UTC(2026, 11, 28, 11, 0)
    const all = (zone: string): string[] => {
      process.env['TZ'] = zone
      return [whenWords(at, now), whenWords(at + 48 * HOUR, now), whenWords(at + 144 * HOUR + 12 * HOUR, now), paceWords(limit('5 hours', 0.5, { at: now, usedUpAt: at, resetsAt: at + HOUR }), now)!]
    }
    try {
      expect(all('Asia/Kolkata')).toEqual(['today 18:21', 'Wed 18:21', '4 Jan 2027, 06:21', 'At this pace it is used up at 18:21, before it starts again.'])
      expect(all('America/Los_Angeles')).toEqual(['today 04:51', 'Wed 04:51', '3 Jan 2027, 16:51', 'At this pace it is used up at 04:51, before it starts again.'])
    } finally {
      if (before === undefined) delete process.env['TZ']
      else process.env['TZ'] = before
    }
  })

  it('the pace, only of fresh numbers and of an end that is ahead', () => {
    const at = (usedUpAt: number, over: Partial<UsageWindow> = {}): string | undefined => paceWords(limit('5 hours', 0.2, { usedUpAt, ...over }), NOW)
    expect(at(new Date(2026, 11, 28, 15, 40).getTime())).toBe('At this pace it is used up at 15:40, before it starts again.')
    expect(at(new Date(2026, 11, 30, 9, 5).getTime())).toBe('At this pace it is used up on Wed 09:05, before it starts again.')
    expect(at(NOW - MIN)).toBeUndefined()
    expect(at(NOW + HOUR, { at: NOW - 2 * HOUR })).toBeUndefined()
    expect(at(NOW + HOUR, { resetsAt: NOW })).toBeUndefined()
  })

  it('of a ring: the limit with the least left that has not started again, and its age when it is old', () => {
    expect(ringWords(claude(limit('5 hours', 0.89), limit('This week', 0.67)), NOW)).toBe('Claude: 67% left of this week')
    expect(ringWords(claude(limit('5 hours', 0.02, { resetsAt: NOW - 1 }), limit('This week', 0.67, { at: NOW - 3 * HOUR })), NOW)).toBe('Claude: 67% left of this week, read 3 h ago')
    expect(ringWords(codex(limit('5 hours', 0.02, { resetsAt: NOW - 1 })), NOW)).toBe('Codex: 5 hours has started again')
    expect(ringWords(claude(limit('5 hours', 0.02, { resetsAt: NOW - 1 }), limit('This week', 0.2, { resetsAt: NOW - 1 })), NOW)).toBe('Claude: 5 hours and this week have started again')
    expect(ringWords(codex(limit('5 hours', 0.001)), NOW)).toBe('Codex: 1% left of 5 hours')
  })

  it('of a limit that is used up: that, and when it starts again; of two such the one that lasts longer', () => {
    const usedUp = limit('5 hours', 0, { isUsedUp: true })
    const week = limit('This week', 0, { isUsedUp: true, resetsAt: NOW + 50 * HOUR })
    expect(ringWords(claude(usedUp, limit('This week', 0.5)), NOW)).toBe('Claude: 5 hours used up, starts again today 17:00')
    expect(ringWords(claude(usedUp, week), NOW)).toBe('Claude: this week used up, starts again Wed 16:00')
    expect(ringWords(claude(limit('5 hours', 0, { isUsedUp: true, resetsAt: undefined, at: NOW - 2 * HOUR }), limit('This week', 0.5)), NOW)).toBe('Claude: 5 hours used up, read 2 h ago')
  })

  it('of Codex that takes no more work: that, and no number', () => {
    const stopped = (over: object = {}): ProviderUsage => ({ ...codex(limit('5 hours', 0.9)), stopped: { at: NOW - 4 * MIN, ...over } })
    expect(ringWords(stopped(), NOW)).toBe('Codex takes no more work now')
    expect(ringWords(stopped({ hasCredits: true }), NOW)).toBe('Codex: what your plan includes is used up now')
    expect(ringWords(stopped({ at: NOW - 3 * HOUR }), NOW)).toBe('Codex took no more work, read 3 h ago')
    expect(ringWords(stopped({ at: NOW - 3 * HOUR, hasCredits: true }), NOW)).toBe('Codex: what your plan includes was used up, read 3 h ago')
  })

  it('one that was read after the clock of the card stood still was read just now', () => {
    expect(readWords(NOW + 30_000, NOW)).toBe('Read just now')
  })

  it('one that was read ahead of the clock, which was set back, has no age, and is an old one', () => {
    const at = NOW + 5 * HOUR
    expect(readWords(at, NOW)).toBe('Read before the clock was changed')
    expect(ringWords(claude(limit('5 hours', 0.5, { at, resetsAt: NOW + 6 * HOUR })), NOW)).toBe('Claude: 50% left of 5 hours, read before the clock was changed')
    expect(paceWords(limit('5 hours', 0.5, { at, usedUpAt: NOW + 2 * HOUR }), NOW)).toBeUndefined()
  })

  it('who is not here, in one line', () => {
    expect(missingWords([claude(), gone('codex'), codex()])).toBe('Codex shows up here once it is installed.')
    expect(missingWords([claude(), gone('codex'), gone('google')])).toBe('Codex shows up here once it is installed.')
    // It gives no numbers, so nothing is promised of it.
    expect(missingWords([claude(), gone('google')])).toBeUndefined()
    expect(missingWords([claude()])).toBeUndefined()
  })
})

describe('the rings', () => {
  it('are quiet while there is plenty, and have the number beside the colour from 20 % and from 5 %', () => {
    const button = show(claude(limit('5 hours', 0.21)), codex(limit('5 hours', 0.2), limit('This week', 0.9)))
    expect(rings()).toEqual(['is-plenty', 'is-low'])
    expect(button.textContent).toBe('20%')
    act(() => setUsage([claude(limit('5 hours', 0.054)), codex(limit('5 hours', 0))]))
    expect(rings()).toEqual(['is-nearly-out', 'is-nearly-out'])
    expect(button.textContent).toBe('5%0%')
    expect(button.getAttribute('aria-label')).toBe('Usage and limits: Claude: 5% left of 5 hours. Codex: 0% left of 5 hours')
    expect(button.title).toBe('Claude: 5% left of 5 hours\nCodex: 0% left of 5 hours')
  })

  it('of two providers have another sign each, not only another place', () => {
    show(claude(limit('5 hours', 0.5)), codex(limit('5 hours', 0.5)))
    const signs = [...document.querySelectorAll('.usage-ring .usage-sign')].map((s) => s.getAttribute('d'))
    expect(signs).toHaveLength(2)
    expect(new Set(signs).size).toBe(2)
  })

  it('of Codex that takes no more work is empty, with a mark that is no number, also when Codex names no limit', () => {
    for (const windows of [[limit('5 hours', 0.9)], []]) {
      const button = show({ ...codex(...windows), stopped: { at: NOW } })
      expect(rings()).toEqual(['is-stopped'])
      expect(document.querySelector('.usage-arc')).toBeNull()
      expect(button.textContent).toBe('!')
      expect(button.title).toBe('Codex takes no more work now')
      cleanup()
    }
  })

  it('without a number there is one, without a line that could be read as one, and it says when they come', () => {
    const button = show(claude(), gone('codex'), { provider: 'google', isThere: true, windows: [], problem: 'x' })
    expect(rings()).toEqual(['is-unknown'])
    expect(document.querySelector('.usage-arc')).toBeNull()
    expect(button.title).toBe('No numbers yet. They come with the next check of Slack and Jira. A sign-in with an API key has none.')
    expect(button.getAttribute('aria-label')).toBe('Usage and limits: no numbers yet')
  })

  it('without a known end a number is there for as long as its limit lasts, and then not at all', () => {
    show(claude(limit('5 hours', 0.1, { at: NOW, resetsAt: undefined, lasts: 5 * HOUR }), limit('This week', 0.5, { at: NOW, resetsAt: undefined, lasts: 168 * HOUR })))
    expect(rings()).toEqual(['is-low'])
    act(() => void vi.advanceTimersByTime(5 * HOUR))
    expect(rings()).toEqual(['is-low is-old'])
    act(() => void vi.advanceTimersByTime(MIN))
    expect(rings()).toEqual(['is-plenty is-old'])
    act(() => setUsage([claude(limit('5 hours', 0.1, { at: NOW - 3 * 24 * HOUR, resetsAt: undefined, lasts: 5 * HOUR }))]))
    expect(rings()).toEqual(['is-unknown'])
    expect(screen.getByRole('button').getAttribute('aria-label')).toContain('no numbers yet')
    // Nobody knows how long this one lasts.
    act(() => setUsage([claude(limit('Something', 0.1, { at: Date.now() - 2 * HOUR, resetsAt: undefined }))]))
    expect(rings()).toEqual(['is-unknown'])
  })

  it.each<[string, WatcherStatus]>([
    ['is off', { state: 'off' }],
    ['has stopped', { state: 'stopped' }],
    ['waits for the answer about Slack', { state: 'idle', asks: true }],
    ['has nothing to check', { state: 'idle', hasNothing: true }]
  ])('without a number it promises no check while the watcher %s', (_name, watcher) => {
    useUi.setState({ watcher })
    const words = 'No numbers yet. They come when Claude next works for the app, such as a search or a question beside Why / Impact. A sign-in with an API key has none.'
    const button = show(claude())
    expect(button.title).toBe(words)
    fireEvent.click(button)
    expect(screen.getByRole('dialog').textContent).toContain(words)
  })

  it('that has no known limit says that, and not that the numbers are still to come', () => {
    const button = show({ ...claude(), unnamed: 2 })
    expect(rings()).toEqual(['is-unknown'])
    expect(button.title).toBe('Claude names 2 limits, and this app has no names for them.')
    expect(button.getAttribute('aria-label')).toBe('Usage and limits: Claude names 2 limits, and this app has no names for them.')
    act(() => setUsage([{ ...claude(), unnamed: 1 }]))
    expect(button.title).toBe('Claude names one limit, and this app has no name for it.')
  })

  it('go pale after an hour, and lose the number when the limit has started again, while nothing else happens', () => {
    show(claude(limit('5 hours', 0.1, { resetsAt: NOW + 90 * MIN })))
    expect(rings()).toEqual(['is-low'])
    act(() => void vi.advanceTimersByTime(60 * MIN))
    expect(rings()).toEqual(['is-low is-old'])
    act(() => void vi.advanceTimersByTime(31 * MIN))
    expect(rings()).toEqual(['is-unknown'])
  })
})

describe('the card', () => {
  const open = (...all: ProviderUsage[]): HTMLElement => {
    fireEvent.click(show(...all))
    return screen.getByRole('dialog', { name: 'Usage and limits' })
  }

  it('has each limit with what is left and when it starts again, how old that is, and asks the others once it is opened', () => {
    const card = open(claude(limit('5 hours', 0.89), limit('This week', 0.67, { usedUpAt: NOW + HOUR })), gone('codex'))
    expect(looks).toBe(1)
    const part = within(card).getByRole('region', { name: 'Claude' })
    expect(within(part).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['5 hours89% leftStarts again today 17:00', 'This week67% leftStarts again today 17:00At this pace it is used up at 15:00, before it starts again.'])
    expect(part.textContent).toContain('Read 4 min ago')
    expect(card.textContent).toContain('Codex shows up here once it is installed.')
    expect(within(card).queryByRole('region', { name: 'Codex' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Usage/ }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(looks).toBe(1)
  })

  it('says above the numbers that Codex takes no more work, and takes no end that has passed for a new beginning', () => {
    const windows = [limit('5 hours', 0.9, { resetsAt: NOW - HOUR }), limit('This week', 0.8, { usedUpAt: NOW + HOUR })]
    const part = within(open(claude(limit('5 hours', 0.5)), { ...codex(...windows), stopped: { at: NOW - 4 * MIN } })).getByRole('region', { name: 'Codex' })
    expect(part.textContent).toBe('CodexRead 4 min agoCodex takes no more work now.5 hoursNot read again yetThis week80% leftStarts again today 17:00')
    act(() => setUsage([{ ...codex(...windows), stopped: { at: NOW - 4 * MIN, hasCredits: true } }]))
    expect(screen.getByRole('region', { name: 'Codex' }).textContent).toContain('What your plan includes is used up now. Codex may go on with your credits.')
    act(() => setUsage([{ ...codex(), stopped: { at: NOW - 3 * HOUR } }]))
    expect(screen.getByRole('region', { name: 'Codex' }).textContent).toBe('CodexCodex took no more work, read 3 h ago.')
  })

  it('says of an old number without a known end that there may also be more by now', () => {
    const card = open(claude(limit('5 hours', 0.17, { at: NOW - 3 * HOUR, resetsAt: undefined, lasts: 5 * HOUR })))
    expect(card.textContent).toContain('These numbers are old. Less may be left by now, or more if the limit has started again.')
    act(() => setUsage([claude(limit('5 hours', 0.17, { at: NOW - 72 * HOUR, resetsAt: undefined, lasts: 5 * HOUR }))]))
    expect(card.textContent).not.toMatch(/17%|These numbers|Read /)
  })

  it('says of the newest number how old it is, and not of one from before the clock was set back', () => {
    const card = open(claude(limit('5 hours', 0.5), limit('This week', 0.5, { at: NOW + 5 * HOUR })))
    expect(card.querySelector('.usage-age')?.textContent).toBe('Read 4 min ago')
    expect(within(card).getAllByRole('listitem')[1]!.textContent).toBe('This week50% leftStarts again today 17:00 · Read before the clock was changed')
    expect(card.textContent).not.toContain('These numbers are old')
  })

  it('says "Used up" of a limit that refuses, and not that less may be left', () => {
    const card = open(claude(limit('5 hours', 0, { isUsedUp: true, at: NOW - 2 * HOUR })))
    expect(within(card).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['5 hoursUsed upStarts again today 17:00'])
    expect(card.textContent).toContain('Read 2 h ago')
    expect(card.textContent).not.toContain('Less may be left')
    expect(document.querySelector('.usage-arc')).toBeNull()
  })

  it('says of old numbers that they are, of a limit that has started again no number, and why a provider cannot be read', () => {
    const card = open(claude(limit('5 hours', 0.1, { at: NOW - 3 * HOUR, resetsAt: NOW - HOUR }), limit('This week', 0.67, { at: NOW - 3 * HOUR })), { ...codex(), problem: 'Codex is not signed in.', unnamed: 2 })
    const items = within(card).getAllByRole('listitem')
    expect(items.map((li) => li.textContent)).toEqual(['5 hoursHas started again', 'This week67% leftStarts again today 17:00'])
    expect(items[1]!.className).toContain('is-old')
    // An empty bar would say that nothing is left.
    expect(items.map((li) => li.querySelector('.usage-bar') !== null)).toEqual([false, true])
    expect(card.textContent).toContain('Read 3 h ago')
    expect(card.textContent).toContain('These numbers are old. Less may be left by now.')
    expect(within(card).getByRole('region', { name: 'Codex' }).textContent).toBe('CodexCodex is not signed in.Codex names 2 limits, and this app has no names for them.')
  })

  it('takes the keyboard, and Escape closes it and gives the keyboard back; a press elsewhere closes it too', () => {
    const card = open(claude())
    expect(document.activeElement).toBe(card)
    expect(card.textContent).toContain('No numbers yet. They come with the next check of Slack and Jira.')
    fireEvent.keyDown(card, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    const button = screen.getByRole('button', { name: /^Usage/ })
    expect(document.activeElement).toBe(button)
    fireEvent.click(button)
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('in the window', () => {
  const inApp = async (): Promise<void> => {
    await act(async () => void render(<App />))
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)))
  }
  const phone = (matches: boolean): void => void vi.stubGlobal('matchMedia', (q: string) => ({ matches: matches && q.includes('max-width'), media: q, addEventListener: () => undefined, removeEventListener: () => undefined }))

  it('stands right above Settings in the rail', async () => {
    await inApp()
    const names = within(screen.getByRole('navigation', { name: 'Sections' })).getAllByRole('button').map((b) => b.getAttribute('aria-label'))
    expect(names.slice(-2)).toEqual(['Usage and limits: Claude: 67% left of this week', 'Settings'])
  })

  it('is before Settings in the header of a small window', async () => {
    phone(true)
    await inApp()
    const names = within(document.querySelector<HTMLElement>('.header-actions')!).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)
    expect(names[names.indexOf('Settings') - 1]).toMatch(/^Usage/)
  })

  it('is in the title bar while the sidebar is hidden; a card that goes with it leaves the keyboard at the sidebar\'s button', async () => {
    await inApp()
    const bar = document.querySelector<HTMLElement>('.titlebar')!
    expect(within(bar).queryByRole('button', { name: /^Usage/ })).toBeNull()
    act(() => setSidebarHidden(true))
    fireEvent.click(within(bar).getByRole('button', { name: /^Usage/ }))
    expect(document.activeElement).toBe(screen.getByRole('dialog', { name: 'Usage and limits' }))
    act(() => setSidebarHidden(false))
    expect(screen.queryByRole('dialog', { name: 'Usage and limits' })).toBeNull()
    expect(document.activeElement?.className).toBe('sidebar-toggle')
  })

  it('a sidebar that lies over the page stays while its card is open, and Escape closes the card alone', async () => {
    await inApp()
    act(() => setSidebarHidden(true))
    act(() => useUi.getState().setSidebarPeek(true))
    const rail = screen.getByRole('navigation', { name: 'Sections' })
    fireEvent.click(within(rail).getByRole('button', { name: /^Usage/ }))
    const card = screen.getByRole('dialog', { name: 'Usage and limits' })
    fireEvent.pointerMove(card, { clientX: 900, clientY: 300 })
    act(() => void vi.advanceTimersByTime(3 * LEAVE_MS))
    expect(useUi.getState().sidebarPeek).toBe(true)
    fireEvent.keyDown(card, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Usage and limits' })).toBeNull()
    expect(useUi.getState().sidebarPeek).toBe(true)
    expect(rail.contains(document.activeElement)).toBe(true)
  })

  it('what main told while the first answer was on its way is kept', async () => {
    let tell: (all: ProviderUsage[]) => void = () => undefined
    let answer: (all: ProviderUsage[]) => void = () => undefined
    const api = { usage: { read: () => new Promise<ProviderUsage[]>((r) => (answer = r)), look: () => undefined, onChanged: (cb) => ((tell = cb), () => undefined) } } as Pick<TdApi, 'usage'>
    listenForUsage(api)
    render(<UsageButton className="rail-item" />)
    act(() => tell([claude(limit('5 hours', 0.5))]))
    await act(async () => answer([claude(limit('5 hours', 0.9))]))
    expect(screen.getByRole('button').getAttribute('aria-label')).toBe('Usage and limits: Claude: 50% left of 5 hours')
  })
})
