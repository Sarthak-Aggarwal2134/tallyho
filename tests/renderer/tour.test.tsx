/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import { defaultAppearance, type Appearance, type Settings } from '@shared/settings'
import { contrastRatio, deriveCssVars, mix } from '@shared/theme'
import { BUILTIN_THEMES } from '@shared/themes/builtins'
import { setApi } from '../../src/renderer/src/api'
import App from '../../src/renderer/src/App'
import type { TdEvent } from '@shared/events'
import { anchorRect, placeCard } from '../../src/renderer/src/onboarding/Tour'
import { FEATURES, type Feature } from '../../src/renderer/src/onboarding/features'
import { TOUR_VERSION } from '../../src/renderer/src/onboarding/tourSteps'
import { WAY } from '../../src/renderer/src/onboarding/way'
import { tourStore, useTour } from '../../src/renderer/src/onboarding/useTour'
import { guideStore } from '../../src/renderer/src/onboarding/useGuide'
import { createPreviewApi, previewOptionsFrom } from '../../src/renderer/src/preview/previewApi'
import { nextNeedsYou, useUi } from '../../src/renderer/src/store'
import { fakeSettings } from './settingsFake'

vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 80
    rows = 24
    options: Record<string, unknown> = {}
    attachCustomWheelEventHandler(): void {}
    buffer = { active: { type: 'normal' } }
    hasSelection(): boolean {
      return false
    }
    loadAddon(): void {}
    open(): void {}
    write(): void {}
    onData(): void {}
    onKey(): void {}
    getSelection(): string {
      return ''
    }
    focus(): void {}
    blur(): void {}
    dispose(): void {}
  }
}))
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit(): void {} } }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

// jsdom has no AnimationEvent, and without one React would listen for `webkitAnimationEnd`. It looks when it is loaded.
vi.hoisted(() => {
  Object.assign(globalThis, { AnimationEvent: class extends Event {} })
})

/** How often React rendered anything in the tour, wherever App renders it. */
const tourRenders = vi.hoisted(() => ({ count: 0 }))
vi.mock('../../src/renderer/src/onboarding/Tour', async (original) => {
  const { Profiler } = await import('react')
  const real = await original<typeof import('../../src/renderer/src/onboarding/Tour')>()
  return {
    ...real,
    Tour: () => (
      <Profiler id="tour" onRender={() => void tourRenders.count++}>
        <real.Tour />
      </Profiler>
    )
  }
})
vi.mock('../../src/renderer/src/onboarding/useTour', { spy: true })

const REPO = '/work/app'

interface Launch {
  api: TdApi
  /** settings:patch, as main answers it. */
  patch: ReturnType<typeof fakeSettings>['patch']
  stored(): Settings
}

/**
 * One launch of the app on the preview's demo data. `stored` carries the settings file over to the next launch, the way
 * main's settings.json would.
 */
async function launch(o: { onboarding?: Settings['onboarding']; appearance?: Partial<Appearance>; empty?: boolean; testRun?: boolean; stored?: Settings } = {}): Promise<Launch> {
  const base = createPreviewApi({ inboxDelayMs: 0, empty: o.empty ?? false })
  const first = await base.settings.read()
  const main = fakeSettings(
    o.stored ?? {
      ...first,
      ...(o.onboarding && { onboarding: o.onboarding }),
      appearance: { ...defaultAppearance, ...o.appearance }
    }
  )
  const api = {
    ...base,
    settings: { ...base.settings, read: main.read, patch: main.patch },
    system: { ...base.system, testRun: vi.fn(async () => o.testRun ?? false) }
  } as TdApi
  setApi(api)
  await act(async () => void render(<App />))
  // The settings and the ticket list have arrived.
  await waitFor(() => expect(useUi.getState().settings).not.toBeNull())
  if (!o.empty) await screen.findAllByText('SHOP-214')
  return { api, patch: main.patch, stored: main.saved }
}

/** The app closes and opens again (relaunch): the page and its stores start over; the settings file stays. */
async function relaunch(previous: Launch, o: { testRun?: boolean } = {}): Promise<Launch> {
  cleanup()
  useUi.setState(useUi.getInitialState(), true)
  tourStore.setState(tourStore.getInitialState(), true)
  guideStore.setState(guideStore.getInitialState(), true)
  return launch({ stored: previous.stored(), ...o })
}

const tour = (): HTMLElement | null => screen.queryByRole('dialog', { name: /./ })
const card = (): HTMLElement => {
  const el = document.querySelector<HTMLElement>('.tour-card')
  if (!el) throw new Error('no tour card')
  return el
}
const counter = (): string => card().querySelector('.tour-count')?.textContent ?? ''
const press = (name: string): void => void fireEvent.click(within(card()).getByRole('button', { name }))
const railGuide = (): HTMLElement => within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('button', { name: 'Guide' })
/** The "?" in the rail opens the guide, and "Take the tour" in there the tour. */
const takeTour = (): void => {
  fireEvent.click(railGuide())
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Guide' })).getByRole('button', { name: 'Take the tour' }))
}
const N = WAY.filter((f) => !f.isEnd).length
/** A walk over these features. How the card finds and lights a place is the same for them and for the steps of the tour. */
const walkOver = (...ids: string[]): void => act(() => tourStore.setState({ open: true, walk: 'tour', steps: ids.map((id) => FEATURES.find((f) => f.id === id) as Feature), step: 0 }))

/** An element's box from its inline transform and size; `size` stands in for the card's, which jsdom does not measure (320 × 200). */
function box(el: HTMLElement, size?: { width: number; height: number }): { top: number; left: number; bottom: number; right: number } {
  const [, x, y] = /^translate\((-?\d+)px, (-?\d+)px\)$/.exec(el.style.transform) ?? []
  const top = Number(y)
  const left = Number(x)
  const width = size?.width ?? parseFloat(el.style.width)
  const height = size?.height ?? parseFloat(el.style.height)
  return { top, left, bottom: top + height, right: left + width }
}

type Edges = ReturnType<typeof box>
/** In the middle of jsdom's window, 1024 × 768. */
const isCentred = (height = 200): boolean => {
  const { top, left } = box(card())
  return left === (1024 - 320) / 2 && top === (768 - height) / 2
}
const apart = (a: Edges, b: Edges): boolean => a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom

/** Two helpers on a ticket, for the Agents tab's Tree (as in tests/renderer/AgentsViews.test.tsx). */
function helperEvents(): TdEvent[] {
  const s = { sessionId: '00000000-0000-4000-8000-000000000001' }
  const at = Date.now() - 60_000
  const launch = (t: number, id: string, type: string, description: string): TdEvent[] => [
    { kind: 'tool-start', at: t, ...s, toolUseId: `u-${id}`, tool: 'Agent', input: { description, subagent_type: type } },
    { kind: 'tool-end', at: t + 1, ...s, toolUseId: `u-${id}`, tool: 'Agent', launchedAgentId: id }
  ]
  return [...launch(at, 'a', 'Explore', 'Find call sites'), ...launch(at + 1000, 'b', 'Plan', 'Write the plan')]
}

/** jsdom lays nothing out; this gives an element the box it would have on screen. */
function place(el: Element, box: { x: number; y: number; width: number; height: number }): void {
  el.getBoundingClientRect = () => new DOMRect(box.x, box.y, box.width, box.height)
}

/** jsdom has no ResizeObserver. These watch, and `resized` reports a new size as the browser would. */
let observers: FakeResizeObserver[] = []
class FakeResizeObserver {
  watched = new Set<Element>()
  constructor(readonly report: ResizeObserverCallback) {
    observers.push(this)
  }
  observe(el: Element): void {
    this.watched.add(el)
  }
  unobserve(el: Element): void {
    this.watched.delete(el)
  }
  disconnect(): void {
    this.watched.clear()
  }
}
const watching = (el: Element): FakeResizeObserver[] => observers.filter((o) => o.watched.has(el))
const resized = (el: Element): void => watching(el).forEach((o) => o.report([], o))

/** The next frame has been drawn: what the page changed has been seen, and measured if it had to be. */
const frame = (): Promise<void> => act(async () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))

function mockMedia(o: { phone?: boolean; reduceMotion?: boolean }): void {
  window.matchMedia = ((query: string) => ({
    matches: (o.phone === true && query.includes('max-width: 899px')) || (o.reduceMotion === true && query.includes('prefers-reduced-motion: reduce')),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined
  })) as unknown as typeof window.matchMedia
}

beforeEach(() => {
  useUi.setState(useUi.getInitialState(), true)
  tourStore.setState(tourStore.getInitialState(), true)
  guideStore.setState(guideStore.getInitialState(), true)
  observers = []
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  setApi(null)
  vi.unstubAllGlobals()
  Reflect.deleteProperty(window, 'matchMedia')
})

describe('when the tour starts', () => {
  it('auto-starts once for a v1.1 first open; not again after Skip or Done', async () => {
    // A v1 user's settings file has no onboarding yet: tourSeen 0.
    const first = await launch({ onboarding: { tourSeen: 0 } })
    expect(await screen.findByRole('dialog', { name: WAY[0]?.title })).toBeTruthy()
    expect(counter()).toBe(`Step 1 of ${N}`)
    press('Skip')
    expect(tour()).toBeNull()
    expect(first.patch).toHaveBeenCalledTimes(1)
    expect(first.patch).toHaveBeenCalledWith({ onboarding: { tourSeen: TOUR_VERSION } })
    expect(first.stored().onboarding.tourSeen).toBe(TOUR_VERSION)
    // Not again in this launch, whatever changes next.
    await act(async () => useUi.getState().setSettings({ ...first.stored() }))
    expect(tour()).toBeNull()
    const second = await relaunch(first)
    expect(tour()).toBeNull()
    expect(second.patch).not.toHaveBeenCalled()

    // Done on the last step counts the same.
    const fresh = await relaunch({ ...second, stored: () => ({ ...second.stored(), onboarding: { tourSeen: 0 } }) })
    await screen.findByRole('dialog', { name: WAY[0]?.title })
    for (let i = 1; i < WAY.length; i++) press('Next')
    // The last card is no step, and there is nothing left to skip.
    expect(counter()).toBe('')
    expect(within(card()).queryByRole('button', { name: 'Skip' })).toBeNull()
    expect(within(card()).queryByRole('button', { name: 'Next' })).toBeNull()
    press('Done')
    expect(tour()).toBeNull()
    expect(fresh.stored().onboarding.tourSeen).toBe(TOUR_VERSION)
    await relaunch(fresh)
    expect(tour()).toBeNull()
  })

  it('new users see the welcome first; the tour starts once a repo or ticket exists', async () => {
    const api = await launch({ empty: true, onboarding: { tourSeen: 0 } })
    await screen.findByRole('heading', { name: 'Welcome to Tallyho' })
    expect(tour()).toBeNull()

    // A ticket made from the welcome: not while its dialog is open, but as soon as it closes.
    fireEvent.click(within(screen.getByRole('heading', { name: 'Welcome to Tallyho' }).closest('section') as HTMLElement).getByRole('button', { name: 'New ticket' }))
    const dialog = await screen.findByRole('dialog', { name: 'New ticket' })
    const t = await api.api.tickets.create({ title: 'First one' })
    await act(async () => useUi.getState().upsertTicket(t))
    expect(screen.queryByRole('heading', { name: 'Welcome to Tallyho' })).toBeNull()
    expect(screen.queryByRole('dialog', { name: WAY[0]?.title })).toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(await screen.findByRole('dialog', { name: WAY[0]?.title })).toBeTruthy()
  })

  it('a new user who adds a repo first gets the tour once the main view shows', async () => {
    const { api } = await launch({ empty: true, onboarding: { tourSeen: 0 } })
    vi.spyOn(api.settings, 'pickRepo').mockResolvedValue(REPO)
    const welcome = screen.getByRole('heading', { name: 'Welcome to Tallyho' }).closest('section') as HTMLElement
    fireEvent.click(within(welcome).getByRole('button', { name: 'Add a repo' }))
    expect(await screen.findByRole('dialog', { name: WAY[0]?.title })).toBeTruthy()
  })

  it('the last card says what comes next: the question about Slack, or the first ticket, and nothing when neither does', async () => {
    const last = async (): Promise<string> => {
      await act(async () => tourStore.setState({ open: true, walk: 'tour', steps: WAY, step: WAY.length - 1 }))
      return card().textContent ?? ''
    }
    await launch({ onboarding: { tourSeen: TOUR_VERSION }, empty: true })
    expect(await last()).toContain('Next comes your first ticket.')
    act(() => useUi.setState({ watcher: { ...useUi.getState().watcher, asks: true } }))
    act(() => tourStore.setState({ open: false }))
    expect(await last()).toContain('Next, the app asks whether it may look into your Slack.')
    cleanup()
    useUi.setState(useUi.getInitialState(), true)
    await launch({ onboarding: { tourSeen: TOUR_VERSION } })
    expect(await last()).not.toContain('Next')
  })

  it('Take the tour, in the guide and in Settings, replays it', async () => {
    const { patch } = await launch({ onboarding: { tourSeen: TOUR_VERSION } })
    expect(tour()).toBeNull()
    takeTour()
    expect(screen.getByRole('dialog', { name: WAY[0]?.title })).toBeTruthy()
    press('Next')
    expect(counter()).toBe(`Step 2 of ${N}`)
    press('Skip')
    expect(tour()).toBeNull()

    // Settings → About, last block: starts from the first step again, and Settings stays open behind it.
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('button', { name: 'Settings' }))
    const about = (await screen.findByRole('heading', { name: 'About' })).closest('section') as HTMLElement
    fireEvent.click(within(about).getByRole('button', { name: 'Take the tour' }))
    expect(counter()).toBe(`Step 1 of ${N}`)
    expect(useUi.getState().view).toBe('settings')
    press('Skip')
    // Already seen: a replay saves nothing.
    expect(patch).not.toHaveBeenCalled()
  })

  it('does not start in e2e or screenshot runs', async () => {
    const run = await launch({ onboarding: { tourSeen: 0 }, testRun: true })
    expect(run.api.system.testRun).toHaveBeenCalled()
    await act(async () => new Promise((r) => setTimeout(r, 20)))
    expect(tour()).toBeNull()
    // A dev flag can still ask for a step, through the ? button.
    takeTour()
    expect(tour()).not.toBeNull()
  })

  it('a failed answer from main counts as a test run: the tour does not start by itself', async () => {
    const base = createPreviewApi({ inboxDelayMs: 0, tour: true })
    setApi({ ...base, system: { ...base.system, testRun: vi.fn(async () => Promise.reject(new Error('no handler'))) } } as TdApi)
    await act(async () => void render(<App />))
    await screen.findAllByText('SHOP-214')
    expect(tour()).toBeNull()
  })
})

describe('the preview page', () => {
  it('preview does not auto-start the tour; ?tour=1 does', async () => {
    // A demo page, opened often (on a phone too): the tour waits for the ? button.
    setApi(createPreviewApi({ inboxDelayMs: 0, ...previewOptionsFrom('') }))
    await act(async () => void render(<App />))
    await screen.findAllByText('SHOP-214')
    await act(async () => new Promise((r) => setTimeout(r, 20)))
    expect(tour()).toBeNull()
    takeTour()
    expect(screen.getByRole('dialog', { name: WAY[0]?.title })).toBeTruthy()

    cleanup()
    useUi.setState(useUi.getInitialState(), true)
    tourStore.setState(tourStore.getInitialState(), true)
    setApi(createPreviewApi({ inboxDelayMs: 0, ...previewOptionsFrom('?tour=1') }))
    await act(async () => void render(<App />))
    expect(await screen.findByRole('dialog', { name: WAY[0]?.title })).toBeTruthy()
  })
})

describe('where the card goes', () => {
  it('a visible anchor gets the spotlight: a cut-out and an accent ring, with the card beside it and no picture', async () => {
    await launch({ onboarding: { tourSeen: TOUR_VERSION } })
    const sidebar = document.querySelector('[data-tour="tickets"]') as HTMLElement
    place(sidebar, { x: 56, y: 44, width: 232, height: 680 })
    expect(anchorRect('tickets')?.width).toBe(232)
    takeTour()
    const root = document.querySelector('.tour') as HTMLElement
    const ring = root.querySelector<HTMLElement>('.tour-ring')
    expect(ring).not.toBeNull()
    expect(ring?.style.width).toBe(`${232 + 12}px`)
    expect((root.querySelector('.tour-scrim') as HTMLElement).style.clipPath).toContain('evenodd')
    expect(isCentred()).toBe(false)
    expect(card().querySelector('img')).toBeNull()
    // Beside the sidebar, inside the window.
    expect(box(card()).left).toBeGreaterThanOrEqual(56 + 232)
  })

  it('a step with two targets lights both and keeps the card off them; a ring at the window edge stays inside it', async () => {
    await launch({ onboarding: { tourSeen: TOUR_VERSION } })
    await act(async () => useUi.getState().select('SHOP-214'))
    // The title bar's layout switch (top right) and the tab row's view switch just under it.
    const [titleSwitch, tabSwitch] = [...document.querySelectorAll('[data-tour="layouts"]')] as HTMLElement[]
    place(titleSwitch as HTMLElement, { x: 920, y: 6, width: 84, height: 24 })
    place(tabSwitch as HTMLElement, { x: 760, y: 98, width: 180, height: 26 })
    // The status bar along the window's bottom edge (jsdom's window is 1024 × 768).
    place(document.querySelector('[data-tour="status-bar"]') as HTMLElement, { x: 0, y: 744, width: 1024, height: 24 })
    walkOver('alerts', 'layouts')
    const [bar] = [...document.querySelectorAll<HTMLElement>('.tour-ring')].map((r) => box(r))
    expect(bar?.top).toBeGreaterThan(0)
    expect(bar?.left).toBeGreaterThan(0)
    expect(bar?.bottom).toBeLessThan(768)
    expect(bar?.right).toBeLessThan(1024)

    press('Next')
    expect(counter()).toBe('Step 2 of 2')
    const rings = [...document.querySelectorAll<HTMLElement>('.tour-ring')].map((r) => box(r))
    expect(rings).toHaveLength(2)
    // jsdom measures nothing, so the card is its unmeasured size, 320 × 200.
    const c = box(card(), { width: 320, height: 200 })
    for (const r of rings) expect(apart(c, r), JSON.stringify({ c, r })).toBe(true)
  })

  it('placeCard prefers beside, then inset, then centre', () => {
    const view = { width: 1024, height: 768 }
    const card = { width: 320, height: 200 }
    // Room below a small target.
    expect(placeCard({ top: 100, left: 100, width: 80, height: 30 }, card, view)).toEqual({ x: 100, y: 140, mode: 'beside' })
    // No room round a target that fills the window: inside it, docked to its top-right corner, 16 px in.
    expect(placeCard({ top: 3, left: 3, width: 1018, height: 762 }, card, view)).toEqual({ x: 3 + 1018 - 16 - 320, y: 3 + 16, mode: 'inset' })
    // No room round it and too small to hold the card: the middle of the window.
    expect(placeCard({ top: 100, left: 40, width: 320, height: 100 }, card, { width: 400, height: 300 })).toEqual({ x: 40, y: 50, mode: 'centre' })
  })

  it('a full-window target gets an inset card, not a centred one', async () => {
    // Flip on the Claude Code face: the terminal fills the work area, so no side of it has room for the card.
    await launch({ onboarding: { tourSeen: TOUR_VERSION }, appearance: { layout: 'flip' } })
    await act(async () => {
      useUi.getState().select('SHOP-214')
      useUi.getState().setFlipView('terminal')
    })
    place(document.querySelector('[data-tour="terminal"]') as HTMLElement, { x: 290, y: 50, width: 730, height: 710 })
    walkOver('terminal')
    expect(isCentred()).toBe(false)
    expect(card().querySelector('img')).toBeNull()
    // Top-right inside the terminal's ring (284..1021 × 44..765), 16 px in.
    const c = box(card(), { width: 320, height: 200 })
    expect(c).toEqual({ top: 44 + 16, left: 1021 - 16 - 320, bottom: 44 + 16 + 200, right: 1021 - 16 })
    // The lit part leaves the card's area dimmed: the card never hides what it points at.
    const rings = [...document.querySelectorAll<HTMLElement>('.tour-ring')].map((r) => box(r))
    expect(rings).toHaveLength(1)
    const [ring] = rings
    expect(ring && apart(c, ring)).toBe(true)
    expect(ring?.left).toBe(284)
    expect(ring?.bottom).toBe(765)
  })

  it('a missing or hidden anchor shows a centred card with its picture', async () => {
    await launch({ onboarding: { tourSeen: TOUR_VERSION }, appearance: { layout: 'flip' } })
    // No ticket selected: the tabs are not on the page.
    expect(useUi.getState().selectedId).toBeNull()
    expect(anchorRect('tab-agents')).toBeNull()
    walkOver('agents')
    expect(isCentred()).toBe(true)
    const img = card().querySelector('img')
    expect(img?.getAttribute('src')).toBe(FEATURES.find((f) => f.id === 'agents')?.image)
    expect(document.querySelector('.tour-ring')).toBeNull()
    expect((document.querySelector('.tour-scrim') as HTMLElement).style.clipPath).toBe('')
    press('Skip')

    // A ticket selected, but Flip shows the terminal face: the tabs are there with a box, yet hidden and inert.
    await act(async () => useUi.getState().select('SHOP-214'))
    const tab = document.querySelector('[data-tour="tab-agents"]') as HTMLElement
    place(tab, { x: 320, y: 120, width: 80, height: 28 })
    expect(anchorRect('tab-agents')).not.toBeNull()
    await act(async () => useUi.getState().setFlipView('terminal'))
    expect(anchorRect('tab-agents')).toBeNull()
    walkOver('agents')
    expect(isCentred()).toBe(true)
    expect(card().querySelector('img')?.getAttribute('src')).toBe(FEATURES.find((f) => f.id === 'agents')?.image)
  })

  it('a place counts only with something in it: an empty list is not lit, and the large picture shows a full one', async () => {
    await launch({ onboarding: { tourSeen: 0 }, empty: true })
    place(document.querySelector('[data-tour="tickets"]') as HTMLElement, { x: 56, y: 44, width: 232, height: 680 })
    act(() => tourStore.setState({ open: true, walk: 'tour', steps: WAY, step: 0 }))
    expect(document.querySelector('.tour-ring')).toBeNull()
    expect(card().querySelector('img')?.getAttribute('src')).toBe(WAY[0]?.pictures?.dark)
    expect(card().classList.contains('is-wide')).toBe(true)
  })

  it('a tab is only the way in: it is lit, and the card beside it has the large picture, of the theme that the page has', async () => {
    await launch({ onboarding: { tourSeen: TOUR_VERSION } })
    await act(async () => useUi.getState().select('SHOP-214'))
    place(document.querySelector('[data-tour="tab-changes"]') as HTMLElement, { x: 600, y: 100, width: 80, height: 28 })
    const lines = WAY.findIndex((s) => s.id === 'way-lines')
    document.documentElement.style.setProperty('color-scheme', 'light')
    act(() => tourStore.setState({ open: true, walk: 'tour', steps: WAY, step: lines }))
    expect(document.querySelectorAll('.tour-ring')).toHaveLength(1)
    expect(card().querySelector('img')?.getAttribute('src')).toBe(WAY[lines]?.pictures?.light)
    // The system goes dark meanwhile.
    await act(async () => void document.documentElement.style.setProperty('color-scheme', 'dark'))
    expect(card().querySelector('img')?.getAttribute('src')).toBe(WAY[lines]?.pictures?.dark)
    document.documentElement.style.removeProperty('color-scheme')
    // No room beside it: the card is in the middle, and nothing is lit under it.
    act(() => tourStore.setState({ open: false }))
    place(document.querySelector('[data-tour="tab-changes"]') as HTMLElement, { x: 40, y: 40, width: 940, height: 690 })
    act(() => tourStore.setState({ open: true, walk: 'tour', steps: WAY, step: lines }))
    expect(document.querySelector('.tour-ring')).toBeNull()
    expect(card().querySelector('img')).not.toBeNull()
  })

  it('the terminal is lit together with the bell, and the bell never alone', async () => {
    await launch({ onboarding: { tourSeen: TOUR_VERSION } })
    place(document.querySelector('[data-tour="questions"]') as HTMLElement, { x: 8, y: 90, width: 36, height: 36 })
    const claude = WAY.findIndex((s) => s.id === 'way-claude')
    act(() => tourStore.setState({ open: true, walk: 'tour', steps: WAY, step: claude }))
    expect(document.querySelector('.tour-ring')).toBeNull()
    act(() => tourStore.setState({ open: false }))
    const terminal = document.querySelector('[data-tour="terminal"]') as HTMLElement
    place(terminal, { x: 300, y: 420, width: 700, height: 300 })
    terminal.insertAdjacentHTML('beforeend', '<div class="xterm"></div>')
    act(() => tourStore.setState({ open: true, walk: 'tour', steps: WAY, step: claude }))
    expect(document.querySelectorAll('.tour-ring')).toHaveLength(2)
  })

  it('a folded terminal counts as hidden', async () => {
    await launch({ onboarding: { tourSeen: TOUR_VERSION } })
    await act(async () => useUi.getState().select('SHOP-214'))
    const terminal = document.querySelector('[data-tour="terminal"]') as HTMLElement
    place(terminal, { x: 300, y: 420, width: 900, height: 300 })
    expect(anchorRect('terminal')).not.toBeNull()
    await act(async () => useUi.getState().setTerminalCollapsed(true))
    expect(anchorRect('terminal')).toBeNull()
  })

  it('phone width shows centred cards with no spotlight', async () => {
    mockMedia({ phone: true })
    await launch({ onboarding: { tourSeen: 0 } })
    place(document.querySelector('[data-tour="tickets"]') as HTMLElement, { x: 0, y: 56, width: 390, height: 120 })
    await screen.findByRole('dialog', { name: WAY[0]?.title })
    for (let i = 0; i < WAY.length; i++) {
      expect(isCentred(), String(i)).toBe(true)
      expect(card().querySelector('img') !== null, String(i)).toBe(!WAY[i]?.isEnd)
      expect(document.querySelector('.tour-ring')).toBeNull()
      expect((document.querySelector('.tour-scrim') as HTMLElement).style.clipPath).toBe('')
      if (i < WAY.length - 1) press('Next')
    }
  })
})

describe('using it', () => {
  it('keyboard: arrows, Enter, Esc; focus trapped and restored', async () => {
    await launch({ onboarding: { tourSeen: TOUR_VERSION } })
    const opener = railGuide()
    opener.focus()
    takeTour()
    const dialog = screen.getByRole('dialog', { name: WAY[0]?.title })
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.getAttribute('aria-describedby')).toBeTruthy()
    // The counter is read out as the steps change.
    expect(card().querySelector('[aria-live="polite"]')?.textContent).toContain(`Step 1 of ${N}`)
    expect(document.activeElement).toBe(within(card()).getByRole('button', { name: 'Next' }))

    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowRight' })
    expect(counter()).toBe(`Step 2 of ${N}`)
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowLeft' })
    expect(counter()).toBe(`Step 1 of ${N}`)
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowLeft' })
    expect(counter()).toBe(`Step 1 of ${N}`)
    fireEvent.keyDown(card(), { key: 'Enter' })
    expect(counter()).toBe(`Step 2 of ${N}`)
    // Enter on a focused button is that button's own click (the browser's), never a second step.
    const back = within(card()).getByRole('button', { name: 'Back' })
    back.focus()
    fireEvent.keyDown(back, { key: 'Enter' })
    expect(counter()).toBe(`Step 2 of ${N}`)

    // Tab and Shift+Tab go round inside the card.
    const buttons = within(card()).getAllByRole('button')
    const first = buttons[0] as HTMLElement
    const last = buttons[buttons.length - 1] as HTMLElement
    last.focus()
    fireEvent.keyDown(last, { key: 'Tab' })
    expect(document.activeElement).toBe(first)
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last)
    // Focus that got out (a click on the page behind) is brought back in.
    opener.focus()
    fireEvent.keyDown(opener, { key: 'Tab' })
    expect(card().contains(document.activeElement)).toBe(true)

    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
    expect(tour()).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('Esc skips the tour and leaves an open helper card open', async () => {
    await launch({ onboarding: { tourSeen: TOUR_VERSION }, appearance: { agentsView: 'tree' } })
    await act(async () => {
      useUi.getState().setEvents('SHOP-214', helperEvents())
      useUi.getState().select('SHOP-214')
    })
    fireEvent.click(screen.getAllByRole('treeitem')[2] as HTMLElement)
    expect(screen.getByRole('complementary', { name: 'Details for Plan' })).toBeTruthy()
    takeTour()
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
    expect(tour()).toBeNull()
    expect(screen.getByRole('complementary', { name: 'Details for Plan' })).toBeTruthy()
  })

  it('no shortcut acts while the tour is open: ⌘J, ⌘⇧N, ⌘K and Esc', async () => {
    await launch({ onboarding: { tourSeen: TOUR_VERSION } })
    // TD-1 needs you, so ⌘⇧N (Ctrl+Shift+N here) has somewhere to go.
    const s = { sessionId: '00000000-0000-4000-8000-000000000002' }
    const at = Date.now() - 60_000
    await act(async () => {
      const ui = useUi.getState()
      ui.select('SHOP-214')
      ui.setRunning(['TD-1'])
      ui.setEvents('TD-1', [
        { kind: 'prompt', at, ...s, text: 'Start', fromHelper: false },
        { kind: 'permission-request', at: at + 1000, ...s }
      ])
    })
    expect(nextNeedsYou(useUi.getState(), 'SHOP-214')).toBe('TD-1')
    const snap = (): unknown => {
      const u = useUi.getState()
      return { selectedId: u.selectedId, folded: u.terminalCollapsed, flipView: u.flipView, view: u.view, tab: u.tab }
    }
    const search = screen.getByRole('combobox', { name: 'Search tickets' })
    takeTour()
    const before = snap()
    // The tour's own keys stop with the tour: nothing behind it hears them.
    const heard: string[] = []
    const listen = (e: KeyboardEvent): void => void heard.push(e.key)
    document.addEventListener('keydown', listen)
    window.addEventListener('keydown', listen)
    for (const key of ['ArrowRight', 'ArrowLeft', 'Enter', 'Tab']) fireEvent.keyDown(document.activeElement as Element, { key })
    expect(heard).toEqual([])
    for (const keys of [{ key: 'j', code: 'KeyJ', metaKey: true }, { key: 'N', code: 'KeyN', ctrlKey: true, shiftKey: true }, { key: 'k', code: 'KeyK', metaKey: true }]) {
      fireEvent.keyDown(document.activeElement as Element, keys)
      expect(snap(), keys.key).toEqual(before)
      expect(card().contains(document.activeElement), keys.key).toBe(true)
    }
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
    expect(heard).not.toContain('Escape')
    document.removeEventListener('keydown', listen)
    window.removeEventListener('keydown', listen)
    expect(tour()).toBeNull()
    expect(snap()).toEqual(before)

    // Closed, the same keys work again, so the checks above are not empty.
    fireEvent.keyDown(document.body, { key: 'j', code: 'KeyJ', metaKey: true })
    expect(useUi.getState().terminalCollapsed).toBe(!(before as { folded: boolean }).folded)
    fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', metaKey: true })
    expect(document.activeElement).toBe(search)
    fireEvent.keyDown(document.body, { key: 'N', code: 'KeyN', ctrlKey: true, shiftKey: true })
    expect(useUi.getState().selectedId).toBe('TD-1')
  })

  it('focus taken from the card by the app (the terminal focuses itself on a new selection) comes straight back', async () => {
    await launch({ onboarding: { tourSeen: 0 } })
    await screen.findByRole('dialog', { name: WAY[0]?.title })
    // As xterm's textarea does when a notification click selects a ticket while the tour shows: Enter or Esc there would
    // reach Claude Code, not the tour.
    const search = screen.getByRole('combobox', { name: 'Search tickets' })
    act(() => search.focus())
    expect(card().contains(document.activeElement)).toBe(true)
    press('Skip')
    // Closed, it lets go: the page has its focus back.
    act(() => search.focus())
    expect(document.activeElement).toBe(search)
  })

  it('the tour never changes layout, selection, tab, fold or settings, except tourSeen', async () => {
    for (const layout of ['dashboard-first', 'side-by-side', 'flip'] as const) {
      cleanup()
      useUi.setState(useUi.getInitialState(), true)
      tourStore.setState(tourStore.getInitialState(), true)
      const run = await launch({ onboarding: { tourSeen: 0 }, appearance: { layout } })
      await screen.findByRole('dialog', { name: WAY[0]?.title })
      await act(async () => {
        const ui = useUi.getState()
        ui.select('SHOP-214')
        ui.setTab('graph')
        ui.setTerminalCollapsed(true)
      })
      const snap = (): unknown => {
        const s = useUi.getState()
        return { selectedId: s.selectedId, tab: s.tab, folded: s.terminalCollapsed, flipView: s.flipView, view: s.view, filter: [s.repoFilter, s.sourceFilter] }
      }
      const before = snap()
      const settingsBefore = useUi.getState().settings
      for (let i = 1; i < WAY.length; i++) {
        fireEvent.keyDown(card(), { key: 'ArrowRight' })
        expect(snap(), `${layout} step ${i + 1}`).toEqual(before)
      }
      press('Done')
      expect(snap(), layout).toEqual(before)
      // tourSeen alone is sent; what main saved, and the window shows, is everything else as it was.
      expect(run.patch.mock.calls.map((c) => c[0]), layout).toEqual([{ onboarding: { tourSeen: TOUR_VERSION } }])
      await waitFor(() => expect(useUi.getState().settings, layout).toEqual(run.stored()))
      expect(run.stored(), layout).toEqual({ ...settingsBefore, onboarding: { tourSeen: TOUR_VERSION } })
    }
  })

  it('while it shows, clicks on the page behind and the app shortcuts do nothing', async () => {
    await launch({ onboarding: { tourSeen: 0 } })
    await screen.findByRole('dialog', { name: WAY[0]?.title })
    const root = document.querySelector('.tour') as HTMLElement
    // One layer over the whole window takes the clicks the scrim's cut-out would let through.
    expect(root.classList.contains('tour')).toBe(true)
    fireEvent.mouseDown(root)
    fireEvent.click(root)
    expect(tour()).not.toBeNull()
    // ⌘J, ⌘K and ⌘⇧N stand down while a modal dialog shows.
    const folded = useUi.getState().terminalCollapsed
    fireEvent.keyDown(document.body, { key: 'j', code: 'KeyJ', metaKey: true })
    expect(useUi.getState().terminalCollapsed).toBe(folded)
  })
})

describe('how it moves', () => {
  /** Nine places, each with an element of its own, whatever the short tour goes through. */
  const WALK = ['tickets', 'new-start', 'terminal', 'agents', 'graph', 'why', 'layouts', 'alerts', 'settings'].map((id) => FEATURES.find((f) => f.id === id) as Feature)

  /** The app with a ticket selected, and every step's element with a box of its own, 60 px further down each. */
  async function open(): Promise<void> {
    await launch({ onboarding: { tourSeen: TOUR_VERSION } })
    await act(async () => useUi.getState().select('SHOP-214'))
    WALK.forEach((step, i) => document.querySelectorAll(`[data-tour="${step.anchor}"]`).forEach((el) => place(el, { x: 400, y: 40 + 60 * i, width: 100, height: 30 })))
    act(() => tourStore.setState({ open: true, steps: WALK, step: 0 }))
    await frame()
  }
  const target = (anchor: string): HTMLElement => document.querySelector(`[data-tour="${anchor}"]`) as HTMLElement
  const ring = (): Edges | null => {
    const el = document.querySelector<HTMLElement>('.tour-ring')
    return el && box(el)
  }
  const scrims = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.tour-scrim')]
  const gliding = (): boolean => document.querySelector('.tour.is-gliding') !== null
  /** Real time: jsdom's own frames stop for good when timers are faked under them. A timer due earlier always runs first. */
  const passes = (ms: number): Promise<void> => act(async () => new Promise<void>((r) => setTimeout(r, ms)))
  /** Gives the card the size the browser would lay out, which jsdom does not work out. `off`: what is wrong with its rect now. */
  const layOut = (height: () => number, off = () => 0): void => {
    Object.defineProperties(card(), { offsetWidth: { configurable: true, get: () => 320 }, offsetHeight: { configurable: true, get: height } })
    card().getBoundingClientRect = () => new DOMRect(0, 0, 320 + off(), height() + off())
  }
  /** Counts how often the tour looks where an element is. */
  const looksAt = (el: HTMLElement): (() => number) => {
    const read = vi.spyOn(el, 'getBoundingClientRect')
    return () => read.mock.calls.length
  }

  it('40 ticket updates and 100 events render nothing in the tour', async () => {
    await open()
    const ticket = useUi.getState().tickets['SHOP-214']
    if (!ticket) throw new Error('no demo ticket')
    const before = tourRenders.count
    for (let i = 1; i <= 40; i++) await act(async () => useUi.getState().upsertTicket({ ...ticket, title: `Title ${i}`, updatedAt: ticket.updatedAt + i }))
    const s = { sessionId: '00000000-0000-4000-8000-000000000001' }
    for (let i = 1; i <= 100; i++) await act(async () => useUi.getState().appendEvent('SHOP-214', { kind: 'tool-start', at: Date.now() + i, ...s, toolUseId: `u${i}`, tool: 'Read', input: {} }))
    await frame()
    // The page behind did change.
    expect(screen.getAllByText('Title 40').length).toBeGreaterThan(0)
    expect(tourRenders.count - before).toBe(0)
    // And the count is not empty: a step renders.
    press('Next')
    expect(tourRenders.count - before).toBeGreaterThan(0)
  })

  it('what is around the tour renders without it', async () => {
    const { Tour: RealTour } = await vi.importActual<typeof import('../../src/renderer/src/onboarding/Tour')>('../../src/renderer/src/onboarding/Tour')
    const Around = (): React.JSX.Element => (
      <>
        {useUi((u) => Object.keys(u.tickets).length)}
        <RealTour />
      </>
    )
    tourStore.setState({ open: true, step: 0 })
    render(<Around />)
    const before = vi.mocked(useTour).mock.calls.length
    act(() => useUi.setState({ tickets: { a: { id: 'a' } as never } }))
    expect(document.body.textContent).toContain('1')
    expect(vi.mocked(useTour).mock.calls.length).toBe(before)
  })

  it('it follows its target: moved by a class or a style, by a text that wraps, by a scroll and with the window', async () => {
    await open()
    const el = target('tickets')
    const layout = document.querySelector('.layout') as HTMLElement
    const title = document.querySelector('.t-title')?.firstChild
    if (!(title instanceof Text)) throw new Error('no title text')
    const moves: Array<[string, () => void]> = [
      ['class', () => layout.classList.add('moved')],
      ['style', () => layout.style.setProperty('width', '900px')],
      ['text', () => void (title.data = 'A longer title that needs a second line')],
      ['child', () => void layout.prepend(document.createElement('div'))],
      ['scroll', () => void fireEvent.scroll(document.querySelector('.ticket-list') as Element)],
      ['window', () => void fireEvent(window, new Event('resize'))]
    ]
    for (const [i, [name, move]] of moves.entries()) {
      const y = 200 + 20 * i
      place(el, { x: 400, y, width: 100, height: 30 })
      move()
      await frame()
      expect(ring(), name).toEqual({ top: y - 6, left: 394, bottom: y + 36, right: 506 })
      // The cut-out and the card go with it.
      expect(scrims().map((x) => x.style.clipPath.includes(`M 404 ${y - 6} H`)), name).toEqual([true])
      expect(box(card()).top, name).toBe(y + 36 + 10)
    }
  })

  it('it follows its target when that resizes, goes and comes back', async () => {
    await open()
    press('Next')
    press('Next')
    expect(counter()).toBe('Step 3 of 9')
    const terminal = target('terminal')
    place(terminal, { x: 400, y: 160, width: 300, height: 90 })
    resized(terminal)
    await frame()
    expect(ring()).toEqual({ top: 154, left: 394, bottom: 256, right: 706 })

    // Folded, the drawer loses its mark.
    terminal.removeAttribute('data-tour')
    await frame()
    expect(ring()).toBeNull()
    expect(isCentred()).toBe(true)
    expect(card().querySelector('img')?.getAttribute('src')).toBe(WALK[2]?.image)
    expect(watching(terminal)).toHaveLength(0)

    terminal.setAttribute('data-tour', 'terminal')
    await frame()
    expect(ring()).toEqual({ top: 154, left: 394, bottom: 256, right: 706 })
    expect(card().querySelector('img')).toBeNull()
    // It is watched again.
    place(terminal, { x: 400, y: 160, width: 300, height: 120 })
    resized(terminal)
    await frame()
    expect(ring()?.bottom).toBe(286)

    // Flip turns it away.
    ;(terminal.closest('.term-slot') as HTMLElement).setAttribute('inert', '')
    await frame()
    expect(ring()).toBeNull()
  })

  it('many changes in one frame are one look, and its own changes and what Claude Code prints are none', async () => {
    await open()
    const el = target('tickets')
    const looks = looksAt(el)
    const layout = document.querySelector('.layout') as HTMLElement
    for (let i = 0; i < 5; i++) layout.classList.toggle('moved')
    resized(el)
    fireEvent.scroll(layout)
    fireEvent(window, new Event('resize'))
    await frame()
    expect(looks()).toBe(1)

    // The terminal keeps its box whatever is printed in it.
    const xterm = document.createElement('div')
    xterm.className = 'xterm'
    ;(document.querySelector('.term-slot') as HTMLElement).append(xterm)
    await frame()
    expect(looks()).toBe(2)
    xterm.append(document.createElement('div'))
    ;(card().querySelector('.tour-title') as HTMLElement).classList.add('own')
    await frame()
    expect(looks()).toBe(2)
  })

  it('a step glides, and whatever moves the target within a step is followed at once', async () => {
    await open()
    // It opens in its place.
    expect(gliding()).toBe(false)
    press('Next')
    expect(gliding()).toBe(true)
    await frame()
    // Nothing moved, so the glide goes on.
    expect(gliding()).toBe(true)
    place(target('start'), { x: 420, y: 100, width: 100, height: 30 })
    resized(target('start'))
    await frame()
    // The cut-out jumps there; a ring still on its way would come off it.
    expect(ring()?.left).toBe(414)
    expect(gliding()).toBe(false)
    press('Next')
    expect(gliding()).toBe(true)
  })

  it('its own glide is not taken for a change of the card, and a real one is followed', async () => {
    await open()
    let height = 179
    let off = 0
    layOut(() => height, () => off)
    for (const anchor of ['start', 'terminal']) {
      off = 0
      press('Next')
      // On its way, Chrome reads the card's rect through the transform, whose own rounding is in it.
      off = 0.00003
      const before = tourRenders.count
      const looks = looksAt(target(anchor))
      // The first report, which every new ResizeObserver makes.
      resized(target(anchor))
      await frame()
      expect(tourRenders.count - before, anchor).toBe(0)
      expect(gliding(), anchor).toBe(true)
      expect(looks()).toBe(1)
    }
    off = 0
    // Step 9's card stands above its element: 10 px between them, whatever its height.
    for (let i = 3; i < WALK.length; i++) press('Next')
    place(target('settings'), { x: 400, y: 700, width: 30, height: 30 })
    resized(target('settings'))
    await frame()
    expect(box(card()).top).toBe(694 - 10 - 179)
    height = 198
    resized(target('settings'))
    await frame()
    expect(box(card()).top).toBe(694 - 10 - 198)
  })

  it('a step from a centred card glides too, though its picture goes and the card is measured twice', async () => {
    await open()
    const tab = target('tab-why')
    tab.removeAttribute('data-tour')
    for (let i = 0; i < 5; i++) press('Next')
    expect(counter()).toBe('Step 6 of 9')
    expect(isCentred()).toBe(true)
    // As the browser would: taller with the picture.
    layOut(() => (card().querySelector('img') ? 380 : 179))
    press('Back')
    press('Next')
    expect(isCentred(380)).toBe(true)
    press('Next')
    expect(isCentred(179)).toBe(false)
    expect(gliding()).toBe(true)
    // Beside its element, by the size it has without the picture.
    expect(box(card())).toMatchObject({ top: 40 + 60 * 6 + 36 + 10, left: 394 })
  })

  it('a window that becomes narrow in the middle of the tour puts the card in the middle at once', async () => {
    let narrow = false
    const listeners = new Set<() => void>()
    window.matchMedia = ((query: string) => ({
      get matches() {
        return narrow && query.includes('max-width: 899px')
      },
      media: query,
      addEventListener: (_: string, f: () => void) => void listeners.add(f),
      removeEventListener: (_: string, f: () => void) => void listeners.delete(f)
    })) as unknown as typeof window.matchMedia
    const turn = (to: boolean): void =>
      act(() => {
        narrow = to
        listeners.forEach((f) => f())
      })
    await open()
    press('Next')
    expect(gliding()).toBe(true)
    // The ring and the cut-out go at once, so the card does too.
    turn(true)
    expect(ring()).toBeNull()
    expect(isCentred()).toBe(true)
    expect(gliding()).toBe(false)
    press('Next')
    expect(gliding()).toBe(true)
    turn(false)
    expect(ring()).not.toBeNull()
    expect(gliding()).toBe(false)
  })

  it('the ring has whole edges, the same as the cut-out', async () => {
    await open()
    const el = target('tickets')
    place(el, { x: 400.4, y: 100.3, width: 100.3, height: 30.4 })
    resized(el)
    await frame()
    expect(ring()).toEqual({ top: 94, left: 394, bottom: 137, right: 507 })
    expect(scrims()[0]?.style.clipPath).toContain('M 404 94 H 497 A 10 10 0 0 1 507 104 V 127')
  })

  /** The browser says that the old scrim's fade is over; jsdom runs no animations. */
  const faded = (): void => void fireEvent.animationEnd(document.querySelector('.tour-scrim.is-leaving') as Element)

  it('a step change shows two scrims, the old one leaving and the new one entering, and one is left when the fade is over', async () => {
    await open()
    const [first] = scrims()
    const oldCut = first?.style.clipPath
    expect(scrims()).toHaveLength(1)
    expect(first?.className).toBe('tour-scrim')
    press('Next')
    const [leaving, entering] = scrims()
    expect(scrims()).toHaveLength(2)
    // The same element, so it is not painted again, with the cut-out it had.
    expect(leaving).toBe(first)
    expect(leaving?.className).toBe('tour-scrim is-leaving')
    expect(leaving?.style.clipPath).toBe(oldCut)
    expect(entering?.className).toBe('tour-scrim is-entering')
    expect(entering?.style.clipPath).toContain('M 404 94 H')
    expect(oldCut).toContain('M 404 34 H')
    // Neither is read out.
    expect(scrims().map((x) => x.getAttribute('aria-hidden'))).toEqual(['true', 'true'])
    // Not by the clock: a stall delays the fade, which starts with the first frame.
    await passes(220)
    expect(scrims()).toEqual([leaving, entering])
    // The new one's own end says nothing about the old one.
    fireEvent.animationEnd(entering as Element)
    expect(scrims()).toHaveLength(2)
    faded()
    expect(scrims()).toEqual([entering])
    expect(entering?.className).toBe('tour-scrim')
  })

  it('without word from the browser the old scrim goes after a second', async () => {
    await open()
    press('Next')
    const [, entering] = scrims()
    await passes(1020)
    expect(scrims()).toEqual([entering])
  })

  it('a second step in the middle of a change goes on from what is seen: the new scrim takes the place of the one that is dropped', async () => {
    await open()
    const delays = (): string[] => scrims().map((x) => x.style.animationDelay)
    press('Next')
    expect(delays()).toEqual(['0ms', '0ms'])
    // Early in the fade the first scrim is still nearly whole, and the second hardly there.
    ;(scrims()[0] as HTMLElement).style.opacity = '0.9'
    press('Next')
    // Both fades start 90 % in, where one scrim is as strong as the first was and the other as weak as the second.
    expect(delays()).toEqual(['-162ms', '-162ms'])
    faded()
    // At rest nothing is left of it, and the next step starts from the beginning.
    expect(delays()).toEqual([''])
    press('Next')
    expect(delays()).toEqual(['0ms', '0ms'])
  })

  it('three quick steps never leave more than two scrims, and Back at once brings a new one', async () => {
    await open()
    const seen: string[][] = []
    for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowLeft']) {
      const entered = scrims().at(-1)
      fireEvent.keyDown(document.activeElement as Element, { key })
      seen.push(scrims().map((x) => /M 404 (\d+) H/.exec(x.style.clipPath)?.[1] ?? ''))
      // What was coming is what goes.
      expect(scrims()[0]).toBe(entered)
      await passes(30)
    }
    expect(seen).toEqual([['34', '94'], ['94', '154'], ['154', '214'], ['214', '154']])
    faded()
    expect(scrims().map((x) => x.className)).toEqual(['tour-scrim'])
  })

  it('from one centred card to the next the scrim stays as it is: it has nothing to fade to', async () => {
    mockMedia({ phone: true })
    await launch({ onboarding: { tourSeen: 0 } })
    await screen.findByRole('dialog', { name: WAY[0]?.title })
    const [only] = scrims()
    for (let i = 1; i < WAY.length; i++) {
      press('Next')
      expect(scrims()).toEqual([only])
      expect(only?.className).toBe('tour-scrim')
    }
  })

  it('with reduce motion there is one scrim at all times', async () => {
    mockMedia({ reduceMotion: true })
    await open()
    for (let i = 1; i < WALK.length; i++) {
      press('Next')
      expect(scrims().map((x) => x.className)).toEqual(['tour-scrim'])
      expect(scrims()[0]?.style.clipPath).toContain(` ${34 + 60 * i} H`)
    }
  })

  it('closed in the middle of a change, it leaves no timer, no frame and no observer behind', async () => {
    await open()
    const el = target('start')
    const looks = looksAt(el)
    const timers = vi.spyOn(window, 'setTimeout')
    const cleared = vi.spyOn(window, 'clearTimeout')
    const frames = vi.spyOn(window, 'requestAnimationFrame')
    const cancelled = vi.spyOn(window, 'cancelAnimationFrame')
    const unwatched = vi.spyOn(MutationObserver.prototype, 'disconnect')
    press('Next')
    fireEvent(window, new Event('resize'))
    expect(watching(el)).toHaveLength(1)
    // The old scrim's timer, and the frame of the next look.
    const timer = timers.mock.results[timers.mock.calls.findIndex(([, ms]) => ms === 1000)]?.value as unknown
    const next = frames.mock.results.at(-1)?.value as unknown
    expect([timer, next]).not.toContain(undefined)
    unwatched.mockClear()
    const seen = looks()
    press('Skip')
    expect(tour()).toBeNull()
    expect(cleared).toHaveBeenCalledWith(timer)
    expect(cancelled).toHaveBeenCalledWith(next)
    expect(unwatched).toHaveBeenCalled()
    expect(watching(el)).toHaveLength(0)
    ;(document.querySelector('.layout') as HTMLElement).classList.add('moved')
    fireEvent(window, new Event('resize'))
    fireEvent.scroll(document.body)
    await frame()
    expect(looks()).toBe(seen)
  })
})

describe('the look', () => {
  const css = (): string => readFileSync(resolve(process.cwd(), 'src/renderer/src/styles/tour.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

  /** The stylesheet with its `@media (prefers-reduced-motion: no-preference)` blocks taken out. */
  function withoutMotionBlocks(text: string): string {
    let out = text
    for (;;) {
      const at = out.indexOf('@media (prefers-reduced-motion: no-preference)')
      if (at < 0) return out
      let i = out.indexOf('{', at) + 1
      for (let depth = 1; depth > 0 && i < out.length; i++) depth += out[i] === '{' ? 1 : out[i] === '}' ? -1 : 0
      out = out.slice(0, at) + out.slice(i)
    }
  }

  it('reduced motion: the spotlight and the card move only when motion is allowed', () => {
    const text = css()
    expect(text).toContain('@media (prefers-reduced-motion: no-preference)')
    expect(withoutMotionBlocks(text)).not.toMatch(/\b(transition|animation)\s*:/)
  })

  it('the scrim darkens on light and dark themes alike', () => {
    const scrims = new Set(BUILTIN_THEMES.map((t) => deriveCssVars(t)['--scrim']))
    // One neutral dark scrim, whatever the theme.
    expect(scrims.size).toBe(1)
    const scrim = [...scrims][0] ?? ''
    expect(scrim).toMatch(/^#[0-9a-f]{8}$/)
    const a = parseInt(scrim.slice(7, 9), 16) / 255
    // Lower luminance means a higher contrast against white.
    const darkness = (c: string): number => contrastRatio(c, '#ffffff')
    for (const theme of BUILTIN_THEMES) {
      const bg = deriveCssVars(theme)['--bg'] ?? ''
      // The overlay's colour as painted over the page.
      const dimmed = mix(bg, scrim.slice(0, 7), a)
      expect(darkness(dimmed), theme.id).toBeGreaterThanOrEqual(darkness(bg))
      // On a light page it is a clear dim, never a pale wash.
      if (theme.type === 'light') expect(contrastRatio(dimmed, bg), theme.id).toBeGreaterThanOrEqual(2)
    }
  })

  it('the ring and the card are placed by transform and glide on the soft spring; the cut-out never moves', () => {
    const text = css()
    for (const part of ['ring', 'card']) expect(text).toMatch(new RegExp(`\\.tour-${part}\\s*\\{[^}]*top: 0;[^}]*left: 0;`))
    expect(text).toMatch(/\.tour\.is-gliding \.tour-ring,\s*\.tour\.is-gliding \.tour-card\s*\{\s*transition: transform var\(--spring-soft-ms\) var\(--spring-soft\);\s*\}/)
    expect(text.match(/\btransition\b/g)).toHaveLength(1)
    // The old scrim lets every click through, as the one that stays does, and rests at nothing until it is taken away.
    expect(text).toMatch(/\.tour-scrim\s*\{[^}]*pointer-events: none/)
    expect(text).toMatch(/\.tour-scrim\.is-leaving\s*\{\s*opacity: 0;\s*\}/)
  })

  it('while one scrim takes over from the other, the page stays as dark as it was', () => {
    const scrim = deriveCssVars(BUILTIN_THEMES[0] as (typeof BUILTIN_THEMES)[number])['--scrim'] ?? ''
    const a = parseInt(scrim.slice(7, 9), 16) / 255
    const frames = /@keyframes scrim-out\s*\{((?:[^{}]*\{[^}]*\})*)\s*\}/.exec(css())?.[1] ?? ''
    const stops = [...frames.matchAll(/(from|to|\d+%)\s*\{\s*opacity: ([\d.]+);\s*\}/g)].map((m) => [m[1] === 'from' ? 0 : m[1] === 'to' ? 1 : parseFloat(m[1] ?? '') / 100, Number(m[2])] as const)
    expect(stops.length).toBeGreaterThan(3)
    expect([stops[0]?.[0], stops.at(-1)?.[0]]).toEqual([0, 1])
    // The new one fades in evenly, and both take the same time.
    expect(css()).toMatch(/\.is-entering\s*\{\s*animation: tour-in 180ms linear;/)
    expect(css()).toMatch(/\.is-leaving\s*\{\s*animation: scrim-out 180ms linear;/)
    for (let t = 0; t <= 1; t += 0.05) {
      const at = stops.findIndex(([time]) => time >= t)
      const [t1, o1] = stops[at] ?? [1, 0]
      const [t0, o0] = stops[at - 1] ?? [0, 1]
      const old = t1 === t0 ? o1 : o0 + ((o1 - o0) * (t - t0)) / (t1 - t0)
      expect((1 - a * t) * (1 - a * old), `at ${t}`).toBeCloseTo(1 - a, 2)
    }
  })

  it('takes every colour from theme variables; the scrim and the ring come from variables', () => {
    const text = css()
    expect(text).not.toMatch(/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(|\boklch\(|(?<![\w-])(?:white|black)(?![\w-])/i)
    expect(text).toMatch(/\.tour-scrim\s*\{[^}]*background:\s*var\(--scrim\)/)
    expect(text).toMatch(/\.tour-ring\s*\{[^}]*var\(--accent\)/)
    // The app's stylesheet loads it.
    expect(readFileSync(resolve(process.cwd(), 'src/renderer/src/theme.css'), 'utf8')).toContain("@import './styles/tour.css';")
  })
})
