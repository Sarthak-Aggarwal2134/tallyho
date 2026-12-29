// The guide behind "?", "Show me", and the card that says once what is new.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import { defaultAppearance, type Settings } from '@shared/settings'
import { setApi } from '../../src/renderer/src/api'
import App from '../../src/renderer/src/App'
import { FEATURES, GROUPS } from '../../src/renderer/src/onboarding/features'
import { newsStore, moreWords, MOST_USEFUL, topOf } from '../../src/renderer/src/onboarding/NewsCard'
import { newSince, TOUR_VERSION } from '../../src/renderer/src/onboarding/tourSteps'
import { guideStore } from '../../src/renderer/src/onboarding/useGuide'
import { tourStore } from '../../src/renderer/src/onboarding/useTour'
import { createPreviewApi, type PreviewOptions } from '../../src/renderer/src/preview/previewApi'
import { useUi } from '../../src/renderer/src/store'
import { questionStore } from '../../src/renderer/src/watcher/slackQuestion'
import { fakeSettings } from './settingsFake'

vi.mock('@xterm/xterm', async () => ({ Terminal: (await import('./fakeXterm')).FakeTerminal }))
vi.mock('@xterm/addon-fit', async () => ({ FitAddon: (await import('./fakeXterm')).FakeFit }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

interface Launch {
  patch: ReturnType<typeof fakeSettings>['patch']
  stored(): Settings
}

async function launch(o: { seen?: number; stored?: Settings; testRun?: boolean | 'unknown' } & PreviewOptions = {}): Promise<Launch> {
  const { seen = TOUR_VERSION, stored, testRun = false, ...preview } = o
  const base = createPreviewApi({ inboxDelayMs: 0, ...preview })
  const main = fakeSettings(stored ?? { ...(await base.settings.read()), onboarding: { tourSeen: seen }, appearance: defaultAppearance })
  setApi({
    ...base,
    settings: { ...base.settings, read: main.read, patch: main.patch },
    system: { ...base.system, testRun: async () => (testRun === 'unknown' ? Promise.reject(new Error('no handler')) : testRun) }
  } as TdApi)
  await act(async () => void render(<App />))
  await waitFor(() => expect(useUi.getState().settings).not.toBeNull())
  await act(async () => new Promise((r) => setTimeout(r, 20)))
  return { patch: main.patch, stored: main.saved }
}

/** As after a quit: what is on the page is gone, and what the window and the settings keep is there. */
function quit(): void {
  cleanup()
  useUi.setState(useUi.getInitialState(), true)
  tourStore.setState(tourStore.getInitialState(), true)
  guideStore.setState(guideStore.getInitialState(), true)
  newsStore.setState(newsStore.getInitialState(), true)
  questionStore.setState(questionStore.getInitialState(), true)
}

const ask = (): HTMLElement => screen.getByRole('button', { name: 'Guide' })
const guide = (): HTMLElement => screen.getByRole('dialog', { name: 'Guide' })
const noGuide = (): void => expect(screen.queryByRole('dialog', { name: 'Guide' })).toBeNull()
const openGuide = (): void => {
  ask().focus()
  fireEvent.click(ask())
}
const lines = (): string[] => [...guide().querySelectorAll<HTMLElement>('[data-feature]')].map((el) => el.dataset['feature']!)
const type = (text: string): void => void fireEvent.change(within(guide()).getByRole('textbox', { name: 'Filter the features' }), { target: { value: text } })
const titleOf = (id: string): string => FEATURES.find((f) => f.id === id)!.title
const showMe = (id: string): HTMLElement => within(guide()).getByRole('button', { name: `Show me: ${titleOf(id)}` })
const card = (): HTMLElement | null => document.querySelector('.tour-card')
const cardButton = (name: string): HTMLElement => within(card()!).getByRole('button', { name })
const news = (): HTMLElement | null => screen.queryByRole('region', { name: 'What is new' })
const newsButton = (name: string): HTMLElement => within(news()!).getByRole('button', { name })
const hasDot = (): boolean => ask().querySelector('.unsaved-dot') !== null
/** Longer than the window waits before it looks again. */
const aWhile = (): Promise<void> => act(async () => new Promise((r) => setTimeout(r, 1100)))

const NEW = newSince(1)
let hasFocus = true
let isPhone = false

beforeEach(() => {
  quit()
  localStorage.clear()
  sessionStorage.clear()
  hasFocus = true
  isPhone = false
  vi.spyOn(document, 'hasFocus').mockImplementation(() => hasFocus)
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} })
  window.matchMedia = ((query: string) => ({ matches: isPhone && query.includes('max-width: 899px'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(window, 'matchMedia')
})

describe('the guide', () => {
  it('"?" opens it as a dialog, with every feature in its group and the keyboard in the filter; Escape gives the keyboard back', async () => {
    await launch()
    openGuide()
    expect(guide().getAttribute('aria-modal')).toBe('true')
    expect(within(guide()).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(GROUPS.map((g) => g.label))
    expect(lines().toSorted()).toEqual(FEATURES.map((f) => f.id).toSorted())
    expect(document.activeElement).toBe(within(guide()).getByRole('textbox', { name: 'Filter the features' }))
    // Each "Show me" has a name of its own.
    const names = within(guide()).getAllByRole('button', { name: /^Show me/ }).map((b) => b.getAttribute('aria-label'))
    expect(new Set(names).size).toBe(FEATURES.length)
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    noGuide()
    expect(document.activeElement).toBe(ask())
  })

  it('the filter leaves what has every word, says how many, and says so when there is nothing', async () => {
    await launch()
    openGuide()
    type('jira STATUS')
    expect(lines()).toContain('jira-status')
    expect(lines()).not.toContain('fonts')
    expect(within(guide()).getByRole('status').textContent).toBe(`${lines().length} ${lines().length === 1 ? 'feature' : 'features'} found`)
    type('make it yours')
    expect(lines().toSorted()).toEqual(FEATURES.filter((f) => f.group === 'yours').map((f) => f.id).toSorted())
    type('zebra')
    expect(lines()).toEqual([])
    expect(within(guide()).getByText(/^Nothing found/)).toBeTruthy()
    // The next time it is all there again.
    fireEvent.click(within(guide()).getByRole('button', { name: 'Close' }))
    openGuide()
    expect(lines()).toHaveLength(FEATURES.length)
  })

  it('"Show me" closes it and lights the place, with the card of that one feature', async () => {
    await launch()
    const place = document.querySelector('[data-tour="search"]') as HTMLElement
    place.getBoundingClientRect = () => new DOMRect(300, 6, 400, 28)
    openGuide()
    fireEvent.click(showMe('search'))
    noGuide()
    expect(card()?.querySelector('h2')?.textContent).toBe(titleOf('search'))
    const ring = document.querySelector<HTMLElement>('.tour-ring')
    expect(ring?.style.width).toBe('412px')
    // There is one step, so nothing is counted and nothing leads on.
    expect(card()?.querySelector('.tour-count')).toBeNull()
    expect(within(card()!).getAllByRole('button').map((b) => b.textContent)).toEqual(['Back to the guide', 'Done'])
    // Its keys are there too, as the words may speak of them.
    expect([...card()!.querySelectorAll('kbd')].map((k) => k.textContent)).toEqual(FEATURES.find((f) => f.id === 'search')?.keys)
    // The place is lit: how to get there would be too much.
    expect(card()?.querySelector('.tour-away')).toBeNull()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(card()).toBeNull()
    expect(document.activeElement).toBe(ask())
  })

  it('a place that is not on screen: the card says in the middle how to get there, and nothing is opened for it', async () => {
    const { patch } = await launch()
    const before = useUi.getState()
    openGuide()
    fireEvent.click(showMe('fonts'))
    expect(document.querySelector('.tour-ring')).toBeNull()
    expect(card()?.querySelector('.tour-away')?.textContent).toBe('Open Settings and go to Appearance.')
    expect(card()?.getAttribute('aria-describedby')).toBe('tour-body tour-away')
    const after = useUi.getState()
    for (const key of ['view', 'selectedId', 'tab', 'terminalCollapsed', 'flipView'] as const) expect(after[key], key).toBe(before[key])
    fireEvent.click(cardButton('Done'))
    expect(patch).not.toHaveBeenCalled()
  })

  it('in Settings the page is scrolled to the place', async () => {
    await launch()
    await act(async () => useUi.getState().setView('settings'))
    const place = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-tour="fonts"]')
      if (!el) throw new Error('not yet')
      return el
    })
    const scrolled = (place.scrollIntoView = vi.fn())
    openGuide()
    fireEvent.click(showMe('fonts'))
    expect(scrolled).toHaveBeenCalledTimes(1)
  })

  it('"Back to the guide" comes back to that line, with what was typed', async () => {
    await launch()
    openGuide()
    type('terminal')
    const were = lines()
    fireEvent.click(showMe('images'))
    fireEvent.click(cardButton('Back to the guide'))
    expect(card()).toBeNull()
    expect(lines()).toEqual(were)
    expect(document.activeElement).toBe(showMe('images'))
    // And from here the keyboard still finds the way out.
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(document.activeElement).toBe(ask())
  })

  it('"Take the tour" in it goes through the short tour, and the keyboard comes back to "?"', async () => {
    await launch()
    openGuide()
    fireEvent.click(within(guide()).getByRole('button', { name: 'Take the tour' }))
    noGuide()
    expect(card()?.querySelector('.tour-count')?.textContent).toBe('Step 1 of 8')
    fireEvent.click(cardButton('Skip'))
    expect(document.activeElement).toBe(ask())
  })

  it('in a narrow window Settings leads to it, and a feature that is not there says that it needs a wider one', async () => {
    isPhone = true
    await launch()
    await act(async () => useUi.getState().setView('settings'))
    const open = await screen.findByRole('button', { name: 'Open the guide' })
    open.focus()
    fireEvent.click(open)
    fireEvent.click(showMe('columns'))
    expect(card()?.querySelector('.tour-away')?.textContent).toBe('This needs a wider window.')
    fireEvent.click(cardButton('Done'))
    expect(document.activeElement).toBe(open)
  })

  it('a new user who only looks into the guide still gets the tour', async () => {
    const { patch } = await launch({ seen: 0, empty: true })
    openGuide()
    fireEvent.click(showMe('themes'))
    fireEvent.click(cardButton('Done'))
    expect(patch).not.toHaveBeenCalled()
  })
})

describe('what is new', () => {
  it('somebody who has seen an older guide gets the card, not the tour; it is no dialog and takes no keyboard', async () => {
    await launch({ seen: 1 })
    expect(card()).toBeNull()
    expect(news()?.textContent).toContain('New since you last looked')
    expect([...news()!.querySelectorAll('li')].map((li) => li.textContent)).toEqual(topOf(NEW).map((f) => f.title))
    expect(news()?.textContent).toContain(`and ${NEW.length - 3} more in the guide`)
    expect(news()?.closest('.sidebar')).not.toBeNull()
    expect(document.querySelector('[aria-modal="true"]')).toBeNull()
    expect(document.activeElement).toBe(document.body)
    expect(hasDot()).toBe(true)
    expect(ask().title).toBe(`Guide (${NEW.length} new things)`)
  })

  it('names the most useful ones first, three at most, and says nothing of more where there are none', () => {
    const [board, fonts, joined, sidebar] = ['board', 'fonts', 'joined', 'sidebar'].map((id) => FEATURES.find((f) => f.id === id)!)
    expect(topOf([fonts!, sidebar!, joined!, board!]).map((f) => f.id)).toEqual(['board', 'joined', 'fonts'])
    expect(topOf([fonts!])).toEqual([fonts])
    expect(moreWords(3)).toBeUndefined()
    expect(moreWords(4)).toBe('and 1 more in the guide')
    // Each that is ranked is a feature.
    expect(MOST_USEFUL.filter((id) => !FEATURES.some((f) => f.id === id))).toEqual([])
  })

  it('tells somebody who saw guide 9 of three different things that save them work', () => {
    expect(topOf(newSince(9)).map((f) => f.id)).toEqual(['create-jira', 'slack-groups', 'session-loads'])
  })

  it('"Open the guide" shows the new ones alone, marked, and all of it with one press; closed, the dot is gone for good', async () => {
    const run = await launch({ seen: 1 })
    newsButton('Open the guide').focus()
    fireEvent.click(newsButton('Open the guide'))
    expect(news()).toBeNull()
    const lines = (): number => guide().querySelectorAll('.guide-line').length
    expect(lines()).toBe(NEW.length)
    expect(guide().querySelectorAll('.guide-new')).toHaveLength(NEW.length)
    const only = within(guide()).getByRole('button', { name: 'Only what is new' })
    expect(only.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(only)
    expect(lines()).toBe(FEATURES.length)
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(document.activeElement).toBe(ask())
    expect(run.patch.mock.calls.map(([p]) => p)).toEqual([{ onboarding: { tourSeen: TOUR_VERSION } }])
    expect(hasDot()).toBe(false)
    quit()
    await launch({ stored: run.stored() })
    expect(news()).toBeNull()
    expect(hasDot()).toBe(false)
    // To somebody who has seen all of it there is nothing to choose.
    openGuide()
    expect(within(guide()).queryByRole('button', { name: 'Only what is new' })).toBeNull()
  })

  it('"Not now" takes the card away for good and leaves the dot, also after a restart, until the guide was opened', async () => {
    const run = await launch({ seen: 1 })
    newsButton('Not now').focus()
    fireEvent.click(newsButton('Not now'))
    expect(news()).toBeNull()
    expect(document.activeElement).toBe(ask())
    expect(run.patch).not.toHaveBeenCalled()
    quit()
    const next = await launch({ stored: run.stored() })
    await aWhile()
    expect(news()).toBeNull()
    expect(hasDot()).toBe(true)

    openGuide()
    const marked = (): number => guide().querySelectorAll('.guide-new').length
    expect(marked()).toBe(NEW.length)
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(next.stored().onboarding.tourSeen).toBe(TOUR_VERSION)
    expect(hasDot()).toBe(false)
    // In this launch it still says which ones they are.
    openGuide()
    expect(marked()).toBe(NEW.length)
  })

  it('a card that nobody answered does not come again after a restart', async () => {
    const run = await launch({ seen: 1 })
    expect(news()).not.toBeNull()
    quit()
    await launch({ stored: run.stored() })
    expect(news()).toBeNull()
    expect(hasDot()).toBe(true)
  })

  it('the number of a newer guide is never made lower, by the tour or by the guide', async () => {
    const { patch } = await launch({ seen: TOUR_VERSION + 1 })
    openGuide()
    fireEvent.click(within(guide()).getByRole('button', { name: 'Take the tour' }))
    fireEvent.click(cardButton('Skip'))
    openGuide()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    noGuide()
    expect(patch).not.toHaveBeenCalled()
  })

  it('the short tour alone does not count as having looked at what is new', async () => {
    const { patch } = await launch({ seen: 1 })
    act(() => tourStore.setState({ open: true }))
    fireEvent.click(cardButton('Skip'))
    expect(patch).not.toHaveBeenCalled()
    expect(hasDot()).toBe(true)
  })

  it.each([
    ['a new user, who gets the tour', { seen: 0 }],
    ['somebody who has seen this guide', { seen: TOUR_VERSION }],
    ['somebody who has seen a newer one', { seen: TOUR_VERSION + 1 }],
    ['a test run', { seen: 1, testRun: true }],
    ['a run of which main says nothing', { seen: 1, testRun: 'unknown' as const }]
  ])('no card for %s', async (_, o) => {
    const run = await launch(o)
    await aWhile()
    expect(news()).toBeNull()
    expect(card() !== null).toBe(o.seen === 0)
    // A newer number is never put back.
    expect(run.patch).not.toHaveBeenCalled()
  })

  it('a new user gets no card after the tour either', async () => {
    const run = await launch({ seen: 0 })
    fireEvent.click(cardButton('Skip'))
    expect(run.stored().onboarding.tourSeen).toBe(TOUR_VERSION)
    await aWhile()
    expect(news()).toBeNull()
    expect(hasDot()).toBe(false)
  })

  it('it waits for the question about Slack, and comes once that is closed', async () => {
    await launch({ seen: 1, asks: true })
    const question = screen.getByRole('dialog', { name: 'May the app look into your Slack?' })
    await aWhile()
    expect(news()).toBeNull()
    fireEvent.keyDown(question, { key: 'Escape' })
    act(() => questionStore.setState({ open: false }))
    await aWhile()
    expect(news()).not.toBeNull()
  })

  it('it does not come before that question either, while that waits for the end of somebody\'s typing', async () => {
    hasFocus = false
    await launch({ seen: 1, asks: true })
    fireEvent.keyDown(document.body, { key: 'a' })
    hasFocus = true
    await aWhile()
    expect(questionStore.getState().open).toBe(false)
    expect(news()).toBeNull()
  })

  it('it waits while the window is behind others, and while a dialog is open', async () => {
    hasFocus = false
    await launch({ seen: 1 })
    await aWhile()
    expect(news()).toBeNull()
    openGuide()
    hasFocus = true
    await aWhile()
    expect(news()).toBeNull()
    act(() => guideStore.setState({ open: false }))
    await aWhile()
    expect(news()).not.toBeNull()
  })

  it('a press on it leaves the keyboard where it was', async () => {
    await launch({ seen: 1 })
    const search = screen.getByRole('combobox', { name: 'Search tickets' })
    act(() => search.focus())
    expect(fireEvent.mouseDown(newsButton('Not now'))).toBe(false)
    fireEvent.click(newsButton('Not now'))
    expect(document.activeElement).toBe(search)
  })
})
