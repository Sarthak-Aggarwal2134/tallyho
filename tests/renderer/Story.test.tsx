/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import type { ChangedFile } from '@shared/changeImpact'
import type { TdEvent } from '@shared/events'
import type { ChangeResult, TdApi } from '@shared/ipc'
import { defaultSettings } from '@shared/settings'
import { ticketSummarySchema, type AffectedPlace, type ChangeStory, type StoryStep, type TicketSummary } from '@shared/summary'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { seenStories } from '../../src/renderer/src/dashboard/change/useStory'
import { ChangeView } from '../../src/renderer/src/dashboard/change/ChangeView'
import { useUi } from '../../src/renderer/src/store'
import { fakeSettings } from './settingsFake'

const NOW = 1_797_900_000_000
const s = { sessionId: 's' }
const ticket: Ticket = { id: 't', source: 'manual', key: 'TD-1', title: 'Fix it', sessionId: 's', repoPath: '/r', worktreePath: '/r/wt', createdAt: 1, updatedAt: 1, done: false }
const file = (path: string, over: Partial<ChangedFile> = {}): ChangedFile => ({ path, state: 'changed', added: 2, removed: 1, ...over })
const answer = (files: ChangedFile[]): ChangeResult => ({ kind: 'ok', files, repo: '/r', graph: { kind: 'none' } })
const step = (side: StoryStep['side'], text: string, over: Partial<StoryStep> = {}): StoryStep => ({ side, kind: 'other', text, ...over })
const story = (over: Partial<ChangeStory> = {}): ChangeStory => ({
  headline: 'Nothing is lost any more',
  scenes: [
    { when: 'It fails once', steps: [step('both', 'The job runs'), step('both', 'Storage fails', { outcome: 'bad' }), step('before', 'It stops'), step('after', 'It tries again', { say: 'Now it tries again.', file: './src/a.ts' })] },
    { when: 'It is slow', steps: [step('after', 'It waits')] }
  ],
  ...over
})
const place = (name: string, over: Partial<AffectedPlace> = {}): AffectedPlace => ({ place: name, effect: 'changes', what: `${name} differs`, evidence: 'a test', ...over })
const field = { short: '' }
const words = (over: Partial<TicketSummary> = {}): TicketSummary => ({ why: field, what: { short: 'It retries' }, sideEffects: field, architecture: field, impact: field, updatedAt: NOW, story: story(), affected: [place('Checkout')], ...over })

let change: ReturnType<typeof vi.fn>
let read: ReturnType<typeof vi.fn>
let calm: boolean
let animate: ReturnType<typeof vi.fn>
let hasFocus: MockInstance<() => boolean>
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  calm = false
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: calm && query.includes('reduced-motion'), addEventListener: () => undefined, removeEventListener: () => undefined }))
  animate = vi.fn(() => ({ cancel: () => undefined, play: () => undefined, pause: () => undefined, currentTime: 0 }))
  Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: animate })
  change = vi.fn().mockResolvedValue(answer([file('src/a.ts')]))
  read = vi.fn().mockResolvedValue(words())
  setApi({ graph: { change }, summary: { read }, system: { openFile: vi.fn() }, settings: fakeSettings() } as unknown as TdApi)
  useUi.setState(useUi.getInitialState(), true)
  useUi.setState({ tickets: { t: ticket }, selectedId: 't' })
  seenStories.clear()
})
afterEach(() => {
  cleanup()
  setApi(null)
  Reflect.deleteProperty(Element.prototype, 'animate')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const pass = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const open = async (): Promise<ReturnType<typeof render>> => {
  const view = render(<ChangeView ticketId="t" />)
  await pass(0)
  await pass(2)
  return view
}
/** To the end of the film, with each moment drawn. */
const playOut = async (): Promise<void> => {
  for (let i = 0; i < 600 && isPlaying(); i++) await pass(100)
}
const caption = (): string | undefined => document.querySelector('.story-say')?.textContent ?? undefined
const isPlaying = (): boolean => document.querySelector('.scene.is-playing') !== null
const lit = (): string[] => [...document.querySelectorAll('.scene-step.is-lit')].map((li) => li.getAttribute('data-step')!)
const button = (name: string): HTMLElement => screen.getByRole('button', { name })
const push = (e: TdEvent): void => act(() => useUi.setState((st) => ({ events: { t: [...(st.events['t'] ?? []), e] } })))
const written = async (next: TicketSummary): Promise<void> => {
  read.mockResolvedValue(next)
  push({ kind: 'summary-updated', at: NOW, ...s })
  await pass(1)
}

describe('the scene', () => {
  it('has its headline, the numbers, the situations and the steps in order, with Before and Now in words', async () => {
    await open()
    expect(screen.getByRole('heading', { name: 'Nothing is lost any more' })).toBeTruthy()
    expect(screen.getByText('1 file changed · 1 place checked')).toBeTruthy()
    expect(within(screen.getByRole('group', { name: 'Situation' })).getAllByRole('button').map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([['It fails once', 'true'], ['It is slow', 'false']])
    const steps = screen.getByRole('list', { name: 'Step by step: It fails once' })
    expect(steps.tagName).toBe('OL')
    expect(within(steps).getAllByRole('listitem').map((li) => li.querySelector('.scene-text')?.textContent)).toEqual(['The job runs', 'Storage fails', 'Before: It stops', 'Now: It tries again'])
    expect(within(steps).getByText('New in a.ts')).toBeTruthy()
    expect(screen.getByText('Told by Claude')).toBeTruthy()
  })

  it.each(['shop-1.json', 'shop-2.json'])('draws what the real Claude Code wrote (%s)', async (name) => {
    const written = JSON.parse(readFileSync(resolve(process.cwd(), 'tests/fixtures/stories', name), 'utf8')) as Partial<TicketSummary>
    const summary = ticketSummarySchema.parse({ ...words(), ...written })
    read.mockResolvedValue(summary)
    change.mockResolvedValue(answer([file('src/lib/upload.js'), file('test/upload.test.js')]))
    await open()
    expect(document.querySelectorAll('.scene-step')).toHaveLength(6)
    expect(document.querySelectorAll('.scene-file')).toHaveLength(2)
    expect(document.querySelector('.place')?.className).toContain('is-unclear')
    expect(document.querySelectorAll('.place')).toHaveLength(summary.affected!.length)
    // The second situation ends badly now too, and says so.
    fireEvent.click(within(screen.getByRole('group', { name: 'Situation' })).getAllByRole('button')[1]!)
    await pass(120_000)
    expect(isPlaying()).toBe(false)
    expect(document.querySelector('.scene-step.in-after:last-child')?.className).toContain('is-bad')
    expect(caption()).toMatch(/^One place needs a look: Storage/)
  })
})

it('stays once all of it is merged', async () => {
  change.mockResolvedValue({ ...answer([]), sameAs: 'main' })
  read.mockResolvedValue(words({ affected: undefined }))
  await open()
  expect(screen.getByRole('heading', { name: 'Everything here is already in main.' })).toBeTruthy()
  expect(document.querySelectorAll('.scene-step')).toHaveLength(4)
  expect(screen.queryByRole('heading', { name: /The code behind it/ })).toBeNull()
})

describe('playing', () => {
  it('plays once by itself, and rests with everything lit and no clock left', async () => {
    const { unmount } = await open()
    expect(isPlaying()).toBe(true)
    expect(lit()).toEqual([])
    await pass(800)
    expect([lit(), caption()]).toEqual([['both-0'], 'The job runs.'])
    await pass(60_000)
    expect(isPlaying()).toBe(false)
    expect(lit()).toHaveLength(4)
    expect(vi.getTimerCount()).toBe(0)
    unmount()
    await open()
    expect(isPlaying()).toBe(false)
  })

  it('reads the captions out only after a click', async () => {
    await open()
    expect(document.querySelector('.story-say')?.getAttribute('aria-live')).toBe('off')
    fireEvent.click(button('Now'))
    expect(document.querySelector('.story-say')?.getAttribute('aria-live')).toBe('polite')
    expect(caption()).toBe('The same again, with this change.')
    // What came before is there already.
    expect(lit()).toEqual(['both-0', 'both-1', 'before-0'])
    expect(button('Now').getAttribute('aria-current')).toBe('step')
    // The line's own name is lit from its first moment.
    expect(document.querySelector('.scene')?.className).toContain('plays-now')
  })

  it('can be stopped, and played again', async () => {
    await open()
    fireEvent.click(button('Stop'))
    expect(isPlaying()).toBe(false)
    fireEvent.click(button('Play again'))
    expect(isPlaying()).toBe(true)
  })

  it('another situation is drawn and plays at once, also in the middle of the film', async () => {
    await open()
    await pass(3000)
    fireEvent.click(button('It is slow'))
    await pass(1)
    expect(isPlaying()).toBe(true)
    expect(screen.getByRole('list', { name: 'Step by step: It is slow' }).children).toHaveLength(1)
    expect(caption()).toBe('It waits.')
    // It has no before.
    expect(within(screen.getByRole('group', { name: 'Part of the story' })).getAllByRole('button').map((b) => b.textContent)).toEqual(['Now', 'What else feels it'])
  })

  it('lights the places one by one, and those after the sixth together', async () => {
    read.mockResolvedValue(words({ affected: Array.from({ length: 9 }, (_, i) => place(`P${i}`)) }))
    await open()
    fireEvent.click(button('What else feels it'))
    const count = (): number => document.querySelectorAll('.place.is-lit').length
    expect(count()).toBe(0)
    const seen = new Set<number>()
    for (let i = 0; i < 200 && isPlaying(); i++) {
      await pass(100)
      if (isPlaying()) seen.add(count())
    }
    expect([...seen]).toEqual([0, 1, 2, 3, 4, 5, 6, 9])
  })

  it('waits while the window is hidden or something else takes the place of the page, and goes on from there', async () => {
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const turn = (to: 'hidden' | 'visible'): void => {
      hidden.mockReturnValue(to)
      act(() => void document.dispatchEvent(new Event('visibilitychange')))
    }
    await open()
    await pass(5000)
    expect(isPlaying()).toBe(false)
    turn('visible')
    await pass(1)
    expect(isPlaying()).toBe(true)
    await pass(800)
    for (const [away, back] of [
      [() => turn('hidden'), () => turn('visible')],
      [() => act(() => useUi.setState({ beside: ['u'], places: ['t', 'u'], room: 2 })), () => act(() => useUi.setState({ beside: [], places: [] }))],
      [
        () => act(() => useUi.setState({ settings: { ...defaultSettings, appearance: { ...defaultSettings.appearance, layout: 'flip' } }, flipView: 'terminal' })),
        () => act(() => useUi.setState({ flipView: 'dashboard' }))
      ]
    ] as const) {
      const said = caption()
      away()
      await pass(0)
      expect(vi.getTimerCount()).toBe(0)
      await pass(60_000)
      expect([isPlaying(), caption()]).toEqual([true, said])
      back()
      await pass(0)
      expect(vi.getTimerCount()).toBe(1)
    }
    expect(seenStories.size).toBe(0)
  })

  it('does not begin while another window is in front', async () => {
    hasFocus.mockReturnValue(false)
    await open()
    await pass(5000)
    expect(isPlaying()).toBe(false)
    hasFocus.mockReturnValue(true)
    act(() => void window.dispatchEvent(new Event('focus')))
    expect(isPlaying()).toBe(true)
  })

  it('counts as seen only when it ran to its end, was stopped or was clicked in', async () => {
    const again = async (): Promise<boolean> => {
      cleanup()
      await open()
      return isPlaying()
    }
    await open()
    await pass(5000)
    expect(await again()).toBe(true)
    fireEvent.click(screen.getByRole('heading', { name: 'Checkout' }))
    expect(isPlaying()).toBe(true)
    expect(await again()).toBe(false)
    seenStories.clear()
    expect(await again()).toBe(true)
    fireEvent.click(button('Stop'))
    expect(await again()).toBe(false)
  })

  it('with reduced motion shows the finished picture, and steps through a part without movement when asked', async () => {
    calm = true
    await open()
    await pass(5000)
    expect(isPlaying()).toBe(false)
    fireEvent.click(button('Before'))
    expect(lit()).toEqual(['both-0'])
    await pass(1500)
    expect(lit()).toEqual(['both-0', 'both-1'])
    expect(animate).not.toHaveBeenCalled()
  })
})

/**
 * A page of 250 px that scrolls, with the steps from 100 px to `end` and the places at 400 px and 600 px. Its scrolling is quick, but each
 * is only told a moment later, as a browser does.
 */
function pageWith({ end = 240, height = 250 } = {}): { page: HTMLElement; scrollTo(top: number): void; scrolls: number[] } {
  const TOP = 50
  const at: Array<[string, number, number]> = [['.scene-steps', 100, end], ['[data-step="both-0"]', 100, 200], ['[data-step="both-1"]', 220, 320], ['[data-step^="before"]', 340, 440], ['[data-step^="after"]', 460, end], ['[data-place="0"]', 700, 800], ['[data-place="1"]', 1000, 1100]]
  const page = document.createElement('div')
  const scrolls: number[] = []
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this === page) return new DOMRect(0, TOP, 1000, height)
    const found = at.find(([selector]) => this.matches(selector))
    const above = page.scrollTop
    // The caption stays at the top.
    if (this.matches('.story-stays')) return new DOMRect(0, TOP + Math.max(40 - above, 0), 1000, 50)
    return found ? new DOMRect(0, TOP + found[1] - above, 1000, found[2] - found[1]) : new DOMRect()
  })
  page.style.overflowY = 'auto'
  Object.defineProperty(page, 'clientHeight', { value: height })
  document.body.append(page)
  const scrollTo = (top: number): void => {
    page.scrollTop = top
    act(() => void page.dispatchEvent(new Event('scroll')))
  }
  page.scrollBy = ((o: ScrollToOptions) => {
    scrolls.push(o.top!)
    const top = page.scrollTop + o.top!
    setTimeout(() => scrollTo(top), 300)
  }) as typeof page.scrollBy
  return { page, scrollTo, scrolls }
}
const openIn = async (page: HTMLElement): Promise<void> => {
  render(<ChangeView ticketId="t" />, { container: page })
  await pass(0)
  await pass(2)
}

describe('in a page that scrolls', () => {
  afterEach(() => void (document.body.innerHTML = ''))

  it('begins only once the scene is in view, not when its edge is', async () => {
    const { page, scrollTo } = pageWith({ height: 160 })
    await openIn(page)
    await pass(5000)
    expect([isPlaying(), seenStories.size]).toEqual([false, 0])
    scrollTo(30)
    expect(isPlaying()).toBe(false)
    scrollTo(75)
    expect(isPlaying()).toBe(true)
  })

  it('begins with as much of a high scene as the page can show', async () => {
    const { page, scrollTo } = pageWith({ end: 640 })
    await openIn(page)
    expect(isPlaying()).toBe(false)
    scrollTo(45)
    expect(isPlaying()).toBe(true)
  })

  it('waits while it is scrolled away in the middle, and goes on when it is back', async () => {
    const { page, scrollTo } = pageWith()
    await openIn(page)
    await pass(800)
    const said = caption()
    fireEvent.wheel(page, { deltaY: 500 })
    scrollTo(500)
    expect(vi.getTimerCount()).toBe(0)
    await pass(60_000)
    expect([isPlaying(), caption(), seenStories.size]).toEqual([true, said, 0])
    scrollTo(0)
    await pass(1500)
    expect(caption()).not.toBe(said)
  })

  it('a click on a part or on Play again brings the scene into view first', async () => {
    const { page, scrollTo, scrolls } = pageWith()
    await openIn(page)
    fireEvent.click(button('Stop'))
    scrollTo(500)
    fireEvent.click(button('Play again'))
    // To the scene, below the caption, and no further.
    expect(scrolls).toEqual([-462])
    expect(vi.getTimerCount()).toBe(1) // the scrolling alone
    await pass(299)
    expect(lit()).toEqual([])
    await pass(1)
    expect(vi.getTimerCount()).toBe(1)
    await pass(800)
    expect(lit()).toEqual(['both-0'])
    // The same moment once more, from somewhere else.
    scrollTo(500)
    fireEvent.click(button('Before'))
    expect(scrolls).toHaveLength(2)
  })

  it('follows the places, until the user scrolls: then it lets go for good', async () => {
    read.mockResolvedValue(words({ affected: [place('Checkout'), place('Export')] }))
    const { page, scrolls, scrollTo } = pageWith()
    await openIn(page)
    fireEvent.click(button('What else feels it'))
    // So far that the end of the place is in view.
    expect(scrolls).toEqual([562])
    await pass(300)
    await pass(5500)
    expect(caption()).toMatch(/^Export/)
    expect(scrolls).toHaveLength(2)
    fireEvent.click(button('What else feels it'))
    fireEvent.wheel(page, { deltaY: -5 })
    await pass(300)
    const before = scrolls.length
    scrollTo(0)
    // Somebody who stays with the scene hears of the places there.
    await playOut()
    expect(scrolls).toHaveLength(before)
    expect(isPlaying()).toBe(false)
    // Asked for anew, it is followed anew.
    fireEvent.click(button('What else feels it'))
    expect(scrolls).toHaveLength(before + 1)
  })

  it.each([
    ['a finger', (page: HTMLElement) => fireEvent.touchMove(page)],
    ['a key', (page: HTMLElement) => fireEvent.keyDown(page, { key: 'PageDown' })],
    ['the scrollbar', (page: HTMLElement) => fireEvent.pointerDown(page)],
    ['turning to a place', () => act(() => within(document.querySelector('.place') as HTMLElement).getByRole('button').focus())]
  ])('lets go for %s too', async (_, move) => {
    const { page, scrolls } = pageWith()
    await openIn(page)
    await pass(1000)
    move(page)
    await playOut()
    expect([isPlaying(), scrolls]).toEqual([false, []])
  })

  it('does not let go for what only presses the buttons of the film', async () => {
    const { page, scrolls } = pageWith({ end: 560 })
    await openIn(page)
    fireEvent.click(button('Before'))
    act(() => button('Now').focus())
    fireEvent.keyDown(button('Now'), { key: ' ' })
    fireEvent.pointerDown(button('Now'))
    await playOut()
    // This scene stands, so the page follows it step by step, and then to the place.
    expect([isPlaying(), scrolls]).toEqual([false, [82, 120, 120, 240]])
  })

  it('takes its low form in a low page, with one line for what is old', async () => {
    const { page } = pageWith()
    await openIn(page)
    push({ kind: 'tool-end', at: NOW + 5, ...s, toolUseId: 'u', tool: 'Edit', ok: true })
    expect(document.querySelector('.change')?.className).toContain('is-low')
    expect(document.querySelector('.change-stale')?.textContent).toBe('Code changed since (1 edit)Refresh')
    expect(button('Refresh it in Why / Impact')).toBeTruthy()
    // All of what stands above the scene goes along with the film there.
    expect(document.querySelector('.story-stays .story-pick')).not.toBeNull()
    document.body.innerHTML = ''
    cleanup()
    const high = pageWith({ height: 700 })
    await openIn(high.page)
    expect(document.querySelector('.change')?.className).not.toContain('is-low')
    expect(document.querySelector('.story-stays .story-pick')).toBeNull()
    expect(document.querySelector('.story-stays .story-say')).not.toBeNull()
  })
})

describe('the dot and the lines', () => {
  /** Circles 200 px apart, `shift` further to the right in a wider page. jsdom draws nothing, so all of it is made up. */
  let shift: number
  let observers: Array<{ look: () => void; seen: Element[]; isOver: boolean }>
  const resize = (): void => act(() => observers.filter((o) => !o.isOver).forEach((o) => o.look()))
  const dots = (): Animation[] => animate.mock.results.flatMap((r, i) => ((animate.mock.contexts[i] as HTMLElement).className === 'scene-dot' ? [r.value as Animation] : []))
  const LAID_OUT = { offsetLeft: (el: Element) => (el.matches('.scene-step') ? [...el.parentElement!.children].indexOf(el) * 200 + shift : 0), offsetWidth: () => 60, offsetHeight: () => 60, clientWidth: () => 1000 }

  beforeEach(() => {
    shift = 0
    observers = []
    for (const [name, of] of Object.entries(LAID_OUT)) {
      Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get(this: Element) { return of(this) } })
    }
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', { configurable: true, get(this: Element) { return this.closest('.scene-step') !== this ? this.closest('.scene-step') : this.closest('.scene') } })
    Object.assign(SVGElement.prototype, { getTotalLength: () => 100, getPointAtLength: (at: number) => ({ x: at, y: 0 }) })
    vi.stubGlobal(
      'ResizeObserver',
      class {
        me: (typeof observers)[number]
        constructor(look: () => void) {
          observers.push((this.me = { look, seen: [], isOver: false }))
        }
        observe(el: Element): void {
          this.me.seen.push(el)
        }
        disconnect(): void {
          this.me.isOver = true
        }
      }
    )
    animate.mockImplementation(() => ({ currentTime: 0, cancel: vi.fn(), pause: vi.fn(), play: vi.fn() }))
  })
  afterEach(() => {
    for (const name of [...Object.keys(LAID_OUT), 'offsetParent']) Reflect.deleteProperty(HTMLElement.prototype, name)
    for (const name of ['getTotalLength', 'getPointAtLength']) Reflect.deleteProperty(SVGElement.prototype, name)
  })
  /** On the way to the second step. */
  const openOnTheWay = async (): Promise<ReturnType<typeof render>> => {
    const view = await open()
    await pass(750)
    await pass(1500)
    expect(dots()).toHaveLength(1)
    return view
  }

  it('the dot goes along the line to the step while the film is on its way there, and is gone when it is stopped', async () => {
    await openOnTheWay()
    const [frames, how] = animate.mock.calls.find((_, i) => (animate.mock.contexts[i] as HTMLElement).className === 'scene-dot') as [Keyframe[], KeyframeAnimationOptions]
    expect([frames[0]?.transform, frames.at(-1)?.transform, how.duration]).toEqual(['translate(0px, 0px)', 'translate(100px, 0px)', 750])
    expect(document.querySelectorAll('.scene-lines .is-colour')[0]?.getAttribute('d')).toBe('M66 30L194 30')
    expect(dots()[0]!.cancel).not.toHaveBeenCalled()
    fireEvent.click(button('Stop'))
    expect(dots()[0]!.cancel).toHaveBeenCalled()
  })

  it('stands still with the film, and goes on with it', async () => {
    await openOnTheWay()
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(dots()[0]!.pause).toHaveBeenCalledTimes(1)
    hidden.mockReturnValue('visible')
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(vi.mocked(dots()[0]!.play).mock.invocationCallOrder.at(-1)).toBeGreaterThan(vi.mocked(dots()[0]!.pause).mock.invocationCallOrder[0]!)
    expect(dots()).toHaveLength(1)
  })

  it('goes on from where it is when the lines are measured anew in a wider page', async () => {
    await openOnTheWay()
    dots()[0]!.currentTime = 400
    shift = 30
    resize()
    expect(document.querySelectorAll('.scene-lines .is-colour')[0]?.getAttribute('d')).toBe('M96 30L224 30')
    expect(dots()).toHaveLength(2)
    expect(dots()[1]!.currentTime).toBe(400)
    // The next way begins at its beginning.
    await pass(750)
    await pass(1500)
    expect(dots()[2]!.currentTime).toBe(0)
    // So does the same one once more.
    dots()[2]!.currentTime = 750
    fireEvent.click(button('Before'))
    await pass(750)
    await pass(1500)
    dots()[3]!.currentTime = 750
    fireEvent.click(button('Before'))
    await pass(750)
    await pass(1500)
    expect(dots()).toHaveLength(5)
    expect(dots()[4]!.currentTime).toBe(0)
  })

  it('looks at nothing any more once the tab is left', async () => {
    const { unmount } = await openOnTheWay()
    expect(observers.some((o) => !o.isOver && o.seen.some((el) => el.matches('.scene-steps')))).toBe(true)
    unmount()
    expect(observers.every((o) => o.isOver)).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('without a story', () => {
  it.each([
    [undefined, /Claude has not told the story of this change yet/],
    [story({ scenes: [] }), /Nobody would notice a difference/],
    [story({ scenes: [{ when: 'x', steps: [] }] }), /Nobody would notice a difference/]
  ])('says why, and has all the rest', async (told, why) => {
    read.mockResolvedValue(words({ story: told }))
    await open()
    expect(screen.getByText(why)).toBeTruthy()
    expect(document.querySelector('.scene')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Checkout' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'a.ts' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: told ? 'Nothing is lost any more' : 'It retries' })).toBeTruthy()
  })
})

describe('while Claude works', () => {
  const edit = (path: string, id: string, at = NOW + 1): void => {
    push({ kind: 'tool-start', at, ...s, toolUseId: id, tool: 'Edit', input: { file_path: path } })
  }
  const done = (id: string): void => push({ kind: 'tool-end', at: NOW + 2, ...s, toolUseId: id, tool: 'Edit', ok: true })

  it('says which file is being changed, and lets its row glow once it is', async () => {
    await open()
    const row = document.querySelector('[data-card="src/a.ts"]') as HTMLElement
    edit('/r/wt/src/a.ts', 'u1')
    expect(row.textContent).toContain('Claude is at it now')
    expect(row.querySelector('.file-glow')).toBeNull()
    done('u1')
    expect(row.textContent).not.toContain('Claude is at it now')
    expect(row.querySelector('.file-glow')).not.toBeNull()
  })

  it.each<[string, TdEvent]>([
    ['the turn', { kind: 'turn-stop', at: NOW + 2, ...s, backgroundTasks: [] }],
    ['the turn, while a helper goes on', { kind: 'turn-stop', at: NOW + 2, ...s, backgroundTasks: [{ id: 'h', type: 'subagent', status: 'running' }] }],
    ['the turn, of which only the next prompt tells', { kind: 'prompt', at: NOW + 2, ...s, text: 'go', fromHelper: false }],
    ['an interrupt', { kind: 'interrupt', at: NOW + 2, ...s }],
    ['the session', { kind: 'session-end', at: NOW + 2, ...s }]
  ])('Claude is no longer at it at the end of %s', async (_, end) => {
    await open()
    const row = document.querySelector('[data-card="src/a.ts"]') as HTMLElement
    edit('/r/wt/src/a.ts', 'u1')
    expect(row.textContent).toContain('Claude is at it now')
    push(end)
    expect(row.textContent).not.toContain('Claude is at it now')
    expect(row.querySelector('.file-glow')).toBeNull()
  })

  it("a helper's edit goes on after Main's turn, and ends with the helper", async () => {
    await open()
    const row = document.querySelector('[data-card="src/a.ts"]') as HTMLElement
    push({ kind: 'tool-start', at: NOW, ...s, agentId: 'h', toolUseId: 'u1', tool: 'Write', input: { file_path: '/r/wt/src/a.ts' } })
    push({ kind: 'turn-stop', at: NOW + 2, ...s, backgroundTasks: [{ id: 'h', type: 'subagent', status: 'running' }] })
    push({ kind: 'helper-stop', at: NOW + 3, ...s, agentId: 'other', agentType: 'x' })
    expect(row.textContent).toContain('Claude is at it now')
    push({ kind: 'helper-stop', at: NOW + 4, ...s, agentId: 'h', agentType: 'x' })
    expect(row.textContent).not.toContain('Claude is at it now')
  })

  it('nor after a minute of silence', async () => {
    await open()
    fireEvent.click(button('Stop'))
    const row = document.querySelector('[data-card="src/a.ts"]') as HTMLElement
    edit('/r/wt/src/a.ts', 'u1')
    await pass(59_000)
    expect(row.textContent).toContain('Claude is at it now')
    await pass(1500)
    expect(row.textContent).not.toContain('Claude is at it now')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('an edit that failed changed nothing, and an old one that is told of late is no news', async () => {
    await open()
    edit('/r/wt/src/a.ts', 'u1')
    push({ kind: 'tool-end', at: NOW + 2, ...s, toolUseId: 'u1', tool: 'Edit', ok: false })
    edit('/r/wt/src/a.ts', 'u2', NOW - 5000)
    push({ kind: 'tool-end', at: NOW - 4000, ...s, toolUseId: 'u2', tool: 'Edit', ok: true })
    expect(document.querySelector('.file-glow')).toBeNull()
    // The words are not older for the first, and the numbers are not asked for.
    expect(document.querySelector('.change-stale')).toBeNull()
  })

  it('the row of a file that is new comes in with a spring', async () => {
    await open()
    fireEvent.click(button('Stop'))
    animate.mockClear()
    change.mockResolvedValue(answer([file('src/a.ts'), file('src/b.ts', { state: 'new' })]))
    edit('/r/wt/src/b.ts', 'u1')
    done('u1')
    await pass(700)
    expect(animate.mock.contexts.map((el) => (el as HTMLElement).dataset['card'])).toEqual(['src/b.ts', 'src/b.ts'])
    expect(document.querySelector('[data-card="src/b.ts"] .file-glow')).not.toBeNull()
  })

  it('moves only the place that says something else now', async () => {
    read.mockResolvedValue(words({ affected: [place('Checkout', { effect: 'unclear' }), place('Export')] }))
    await open()
    await pass(60_000)
    animate.mockClear()
    await written(words({ affected: [place('Checkout', { what: 'It is raised' }), place('Export')] }))
    expect(new Set(animate.mock.contexts.map((el) => (el as HTMLElement).querySelector('h3')?.textContent))).toEqual(new Set(['Checkout']))
  })

  it.each([
    ['with less motion', () => void (calm = true)],
    ['while the window is hidden', () => void vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')]
  ])('and nothing %s', async (_, set) => {
    await open()
    fireEvent.click(button('Stop'))
    set()
    animate.mockClear()
    await written(words({ affected: [place('Checkout', { what: 'It is raised' })] }))
    expect(screen.getByText('It is raised')).toBeTruthy()
    expect(animate).not.toHaveBeenCalled()
  })

  it('does not begin a film while the user reads: it offers the new version', async () => {
    await open()
    await pass(60_000)
    await written(words({ story: story({ headline: 'Two tries' }) }))
    await pass(5000)
    expect(screen.getByRole('heading', { name: 'Two tries' })).toBeTruthy()
    expect(isPlaying()).toBe(false)
    const offer = button('New version of the story, play it')
    offer.focus()
    fireEvent.click(offer)
    expect(isPlaying()).toBe(true)
    // The button is gone, and the keyboard is at the next one.
    expect(document.activeElement).toBe(button('Stop'))
    expect(screen.queryByRole('button', { name: 'New version of the story, play it' })).toBeNull()
  })

  it('offers the first story that comes while the tab is open as what it is', async () => {
    read.mockResolvedValue(words({ story: undefined }))
    await open()
    await written(words())
    await pass(100)
    expect(isPlaying()).toBe(false)
    fireEvent.click(button('Claude has told the story, play it'))
    expect(isPlaying()).toBe(true)
  })

  it.each([
    [{ affectedAt: NOW - 100 }, 'Code changed since Claude checked the places (1 edit)'],
    [{ storyAt: NOW - 100 }, 'Code changed since Claude told the story (1 edit)'],
    [{ storyAt: NOW - 100, affectedAt: NOW - 100 }, 'Code changed since Claude wrote this (1 edit)'],
    [{}, null]
  ])('a summary that was written anew does not make older places or an older story look fresh', async (times, says) => {
    read.mockResolvedValue(words(times))
    await open()
    push({ kind: 'tool-end', at: NOW - 50, ...s, toolUseId: 'u', tool: 'Edit', ok: true })
    expect(document.querySelector('.change-stale .why-stale')?.textContent ?? null).toBe(says)
  })

  it('nor does one begin by itself after the user has chosen a situation', async () => {
    await open()
    fireEvent.click(button('It is slow'))
    await pass(60_000)
    await written(words({ story: story({ headline: 'Two tries' }) }))
    await pass(100)
    expect(isPlaying()).toBe(false)
    expect(button('New version of the story, play it')).toBeTruthy()
  })

  it('the same story that is only sent once more is no new version', async () => {
    await open()
    await pass(60_000)
    await written(words({ updatedAt: NOW + 5, storyAt: NOW + 5 }))
    expect(screen.queryByRole('button', { name: 'New version of the story, play it' })).toBeNull()
  })

  it('a turn that ends does not stop the film when it brings nothing new', async () => {
    await open()
    await pass(1000)
    push({ kind: 'turn-stop', at: NOW, ...s, backgroundTasks: [] })
    await pass(1)
    expect(isPlaying()).toBe(true)
  })
})
