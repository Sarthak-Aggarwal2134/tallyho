// The question about Slack opens by itself, and somebody may be typing at that moment. No key and no click that was meant for something
// else may answer it; one who means it can, with the keyboard and with the mouse.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import type { TdApi } from '@shared/ipc'
import { setApi } from '../../src/renderer/src/api'
import App from '../../src/renderer/src/App'
import { tourStore } from '../../src/renderer/src/onboarding/useTour'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { useUi } from '../../src/renderer/src/store'
import { questionStore } from '../../src/renderer/src/watcher/slackQuestion'
import { keyDown, keysOf, keyUp, mouse, press } from './input'

// xterm needs a real canvas. Its text field is what matters here: the keys of the person who types go there.
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 80
    rows = 24
    options: Record<string, unknown> = {}
    field = document.createElement('textarea')
    attachCustomWheelEventHandler(): void {}
    buffer = { active: { type: 'normal' } }
    hasSelection(): boolean {
      return false
    }
    loadAddon(): void {}
    open(el: HTMLElement): void {
      el.classList.add('xterm')
      el.append(this.field)
      // As xterm does: Tab goes to the shell and not to the next button.
      this.field.addEventListener('keydown', (e) => e.preventDefault())
    }
    write(): void {}
    onData(): void {}
    onKey(): void {}
    focus(): void {
      this.field.focus()
    }
    blur(): void {
      this.field.blur()
    }
    dispose(): void {}
  }
}))
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit(): void {} } }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

const LABELS = ['All I can see, with private channels and direct messages', 'Only public channels', 'Do not check Slack']
let api: TdApi
let hasFocus = true
let patch: MockInstance<TdApi['settings']['patch']>
const question = (): HTMLElement | null => screen.queryByRole('dialog', { name: 'May the app look into your Slack?' })
const button = (name: string | RegExp): HTMLElement => screen.getByRole('button', { name })
const terminal = (): HTMLElement => document.querySelector<HTMLElement>('.xterm textarea')!
const later = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

/** The app with a session in its terminal, which has the keyboard. The question has not come: the window is behind others. */
async function open(): Promise<void> {
  hasFocus = false
  api = createPreviewApi({ inboxDelayMs: 0, asks: true })
  patch = vi.spyOn(api.settings, 'patch')
  setApi(api)
  await act(async () => void render(<App />))
  act(() => useUi.getState().select('SHOP-214'))
  await later(50)
  act(() => terminal().focus())
  expect(document.activeElement).toBe(terminal())
}
/** Gone, and not asked in this launch yet. */
function putBack(): void {
  hasFocus = false
  act(() => questionStore.setState({ open: false }))
  sessionStorage.clear()
  act(() => terminal().focus())
}
const appear = (): void => act(() => questionStore.setState({ open: true, byItself: true }))

/** Types at one speed; `at`: what happens so long after the first key. */
async function type(text: string, everyMs: number, at?: { ms: number; run(): void }): Promise<void> {
  let now = 0
  let isRun = at === undefined
  for (const key of keysOf(text)) {
    if (!isRun && at!.ms < now + everyMs) {
      await later(at!.ms - now)
      at!.run()
      isRun = true
      await later(now + everyMs - at!.ms)
    } else await later(everyMs)
    now += everyMs
    press(key)
  }
  if (!isRun) {
    await later(at!.ms - now)
    at!.run()
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  useUi.setState(useUi.getInitialState(), true)
  tourStore.setState({ open: false, step: 0, autoStarted: false })
  questionStore.setState({ open: false })
  sessionStorage.clear()
  vi.spyOn(document, 'hasFocus').mockImplementation(() => hasFocus)
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} })
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const WAYS = ['npm run te<Tab> && git status<Enter>', 'git ch<Tab><Enter>', 'cd sr<Tab><Tab><Tab><Enter>y<Enter>', 'ls<Enter><Tab> && git']
const SPEEDS = [40, 90, 180, 350, 700]

describe('somebody who types in the terminal answers nothing', () => {
  it.each(WAYS)('%s: wherever in it the question appears, and wherever the window comes to the front', async (text) => {
    await open()
    for (const everyMs of SPEEDS) {
      const length = keysOf(text).length * everyMs
      for (let ms = 0; ms < length; ms += Math.max(everyMs / 2, length / 25)) {
        for (const run of [appear, () => void (hasFocus = true)]) {
          await type(text, everyMs, { ms, run })
          await later(1500)
          expect(patch.mock.calls, `${everyMs} ms a key, ${run === appear ? 'the question' : 'the window'} after ${ms} ms`).toEqual([])
          putBack()
        }
      }
    }
  })

  it.each(WAYS)('%s: nor after a pause that let the question stand there for a while, whatever the next key is', async (text) => {
    await open()
    const keys = keysOf(text)
    for (const everyMs of SPEEDS) {
      for (let i = 0; i < keys.length; i++) {
        for (const pause of [900, 1100, 2500, 10_000]) {
          appear()
          await later(pause)
          for (const key of keys.slice(i)) {
            press(key)
            await later(everyMs)
          }
          expect(patch.mock.calls, `${everyMs} ms a key, from key ${i} on after ${pause} ms`).toEqual([])
          putBack()
        }
      }
    }
  })

  it('nor whoever types at random: words, completions, lines, held keys and pauses, for a long time', async () => {
    await open()
    let seed = 25
    const random = (): number => ((seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648)
    const one = <T,>(from: readonly T[]): T => from[Math.floor(random() * from.length)]!
    let shown = 0
    for (let round = 0; round < 60; round++) {
      hasFocus = random() < 0.7
      const slow = one([1, 2, 5, 10])
      const at = Math.floor(random() * 60)
      for (let i = 0; i < 60; i++) {
        if (i === at && !question()) appear()
        // A completion comes after a letter, within a second: later than that, Tab is what somebody presses who wants to go to an answer.
        const isPause = random() < 0.1
        if (isPause) await later(random() * 6000)
        const key = isPause ? one(['a', 'g', ' ', 'Enter', 'Backspace', 'ArrowUp']) : one(['a', 'g', 'x', '-', ' ', 'Enter', 'Backspace'])
        keyDown(key)
        for (let n = random() < 0.05 ? 20 : 0; n > 0; n--) {
          await later(33)
          keyDown(key, { repeat: true })
        }
        keyUp(key)
        await later(30 + random() * 90 * slow)
        if (/^[a-z-]$/.test(key) && random() < 0.4) {
          for (let n = one([1, 1, 2, 4]); n > 0; n--) {
            press('Tab')
            await later(30 + random() * 90 * slow)
          }
        }
        if (question()) shown++
        expect(patch.mock.calls, `round ${round}, key ${i}`).toEqual([])
      }
      putBack()
    }
    expect(shown).toBeGreaterThan(1000)
  }, 60_000)

  it('it does not come at all while the terminal, or a field, is typed in: it waits for a pause of three seconds', async () => {
    await open()
    hasFocus = true
    await type('npm run test -- --watch', 250)
    expect(question()).toBeNull()
    await later(2000)
    expect(question()).toBeNull()
    press('q')
    await later(2500)
    expect(question()).toBeNull()
    await later(1600)
    expect(question()).toBeTruthy()
    expect(document.activeElement).toBe(question())
  })

  it('a key that is held down answers nothing, however long, before the question came or on an answer', async () => {
    await open()
    for (const key of ['Enter', ' ']) {
      keyDown(key)
      appear()
      for (let i = 0; i < 60; i++) {
        await later(33)
        keyDown(key, { repeat: true })
      }
      keyDown('Tab', { repeat: true })
      keyDown(key, { repeat: true })
      keyUp(key)
      putBack()
      appear()
      await later(1100)
      press('Tab')
      await later(300)
      for (let i = 0; i < 60; i++) {
        keyDown(key, { repeat: i > 0 })
        await later(33)
      }
      keyUp(key)
      putBack()
    }
    expect(patch).not.toHaveBeenCalled()
  })
})

describe('a click that was meant for what was there before', () => {
  it('answers nothing, and closes nothing: not right after it came, nor within a second of another one', async () => {
    await open()
    for (const label of [...LABELS, 'Not now']) {
      appear()
      await later(16)
      press('Escape')
      mouse(document.querySelector('.overlay')!)
      mouse(button(label))
      for (let i = 0; i < 5; i++) {
        await later(900)
        mouse(button(label), 1 + (i % 2))
      }
      expect(question()).toBeTruthy()
      putBack()
    }
    expect(patch).not.toHaveBeenCalled()
  })

  it('and leaves the keyboard where it was: the next key is no answer either', async () => {
    await open()
    for (const key of ['Enter', ' ']) {
      appear()
      await later(16)
      mouse(button(LABELS[0]!))
      expect(document.activeElement).toBe(question())
      await later(1500)
      press(key)
      await later(10)
      putBack()
    }
    expect(patch).not.toHaveBeenCalled()
  })
})

describe('somebody who means it', () => {
  it('waits for a second, or was not pressing anything anyway: one click', async () => {
    await open()
    appear()
    expect(button(LABELS[1]!).getAttribute('aria-disabled')).toBe('true')
    await later(1000)
    expect(button(LABELS[1]!).getAttribute('aria-disabled')).toBe('false')
    mouse(button(LABELS[1]!))
    await later(10)
    expect(patch.mock.calls).toEqual([[{ slackScope: 'public' }]])
    expect(question()).toBeNull()
  })

  it.each([['Enter', 1], [' ', 2]])('goes to an answer with Tab and presses "%s" on it, a second later', async (key, tabs) => {
    await open()
    appear()
    await later(1200)
    for (let i = 0; i < tabs; i++) {
      press('Tab')
      await later(200)
    }
    expect(document.activeElement).toBe(button(LABELS[tabs - 1]!))
    await later(1000)
    press(key)
    await later(10)
    expect(patch.mock.calls).toEqual([[{ slackScope: ['all', 'public'][tabs - 1] }]])
  })

  it('may hold the key a little long: its repeats keep what its first press was', async () => {
    await open()
    appear()
    await later(1200)
    press('Tab')
    await later(1100)
    for (let i = 0; i < 20; i++) {
      keyDown(' ', { repeat: i > 0 })
      await later(33)
    }
    expect(patch).not.toHaveBeenCalled()
    keyUp(' ')
    await later(10)
    expect(patch.mock.calls).toEqual([[{ slackScope: 'all' }]])
  })

  it('and one press answers once, also when that cannot be saved and Enter is held down', async () => {
    await open()
    patch.mockImplementation(async () => Promise.reject(new Error('disk full')))
    appear()
    await later(1200)
    press('Tab')
    await later(1100)
    for (let i = 0; i < 20; i++) {
      keyDown('Enter', { repeat: i > 0 })
      await later(33)
    }
    keyUp('Enter')
    expect(patch).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('alert').textContent).toMatch(/could not be saved/)
    // That was no key that came too soon.
    expect(screen.queryByText(/too soon/)).toBeNull()
  })

  it('and is told why, when that was too soon; the same press counts a second later', async () => {
    await open()
    appear()
    await later(1200)
    press('Tab')
    await later(300)
    expect(screen.queryByText(/too soon/)).toBeNull()
    press('Enter')
    expect(screen.getByText(/^That came too soon, so it does not count/).getAttribute('role')).toBe('status')
    // In the place of the other line, so that no answer moves under the pointer.
    expect(screen.queryByText(/^You can change your answer in Settings/)).toBeNull()
    // The answer that it was on still has the keyboard.
    expect(document.activeElement).toBe(button(LABELS[0]!))
    await later(1000)
    press('Enter')
    await later(10)
    expect(patch.mock.calls).toEqual([[{ slackScope: 'all' }]])
  })

  it('a screen reader presses without a key and without the mouse', async () => {
    await open()
    appear()
    act(() => button(LABELS[2]!).click())
    await later(500)
    act(() => button(LABELS[2]!).click())
    expect(patch).not.toHaveBeenCalled()
    await later(1000)
    // VoiceOver's own keys: they are held down, and what is pressed with them never gets here.
    keyDown('Control')
    keyDown('Alt')
    expect(button(LABELS[2]!).getAttribute('aria-disabled')).toBe('false')
    act(() => button(LABELS[2]!).click())
    await later(10)
    expect(patch.mock.calls).toEqual([[{ slackScope: 'off' }]])
  })

  it('or its press looks like one of the mouse, but is no first or second click: that counts after a second, and not before', async () => {
    const accessiblePress = (on: HTMLElement): void => {
      fireEvent.mouseDown(on, { detail: 0 })
      fireEvent.mouseUp(on, { detail: 0 })
      fireEvent.click(on, { detail: 0 })
    }
    await open()
    appear()
    accessiblePress(button(LABELS[1]!))
    await later(500)
    accessiblePress(button(LABELS[1]!))
    expect(patch).not.toHaveBeenCalled()
    await later(1000)
    accessiblePress(button(LABELS[1]!))
    await later(10)
    expect(patch.mock.calls).toEqual([[{ slackScope: 'public' }]])
  })

  it('after typing on by mistake, the question is as it was when it came', async () => {
    await open()
    appear()
    await later(1200)
    press('Tab')
    await later(100)
    for (const key of keysOf(' && g')) press(key)
    expect(document.activeElement).toBe(question())
    expect(button(LABELS[0]!).getAttribute('aria-disabled')).toBe('true')
    press('Tab')
    press('Escape')
    expect(document.activeElement).toBe(question())
    await later(1000)
    press('Tab')
    expect(document.activeElement).toBe(button(LABELS[0]!))
    press('Escape')
    expect(question()).toBeNull()
    expect(document.activeElement).toBe(terminal())
    expect(patch).not.toHaveBeenCalled()
  })
})

describe('when it was asked for with a click', () => {
  const statusBar = (): HTMLElement => screen.getByRole('button', { name: /^Watcher · waiting/ })

  it('it can be answered at once, with the mouse and with the keyboard', async () => {
    await open()
    mouse(statusBar())
    expect(button(LABELS[1]!).getAttribute('aria-disabled')).toBe('false')
    mouse(button(LABELS[1]!))
    await later(10)
    expect(patch.mock.calls).toEqual([[{ slackScope: 'public' }]])
  })

  it('and by the keyboard, but not with the key that opened it, held down', async () => {
    await open()
    act(() => statusBar().focus())
    keyDown('Enter')
    expect(question()).toBeTruthy()
    for (let i = 0; i < 5; i++) keyDown('Enter', { repeat: true })
    press('Tab')
    keyDown('Enter', { repeat: true })
    keyUp('Enter')
    expect(patch).not.toHaveBeenCalled()
    press('Enter')
    await later(10)
    expect(patch.mock.calls).toEqual([[{ slackScope: 'all' }]])
  })

  it('nor with the second half of a double click on what opened it', async () => {
    await open()
    act(() => useUi.getState().select('watcher'))
    mouse(button('Answer'), 1)
    mouse(button(LABELS[0]!), 2)
    await later(10)
    expect(patch).not.toHaveBeenCalled()
    expect(question()).toBeTruthy()
    mouse(button(LABELS[0]!), 1)
    await later(10)
    expect(patch).toHaveBeenCalledTimes(1)
  })
})
