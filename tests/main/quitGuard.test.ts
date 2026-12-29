import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { canRestartNow, createCloseGuard, createQuit, createQuitGate, isHeldClose, isMinimize, onAppWindow, quitMessage } from '../../src/main/quitGuard'

const event = () => ({ preventDefault: vi.fn() })

describe('never restart or update during sessions (spec §5.10)', () => {
  it('canRestartNow false with running sessions', () => {
    expect(canRestartNow([])).toBe(true)
    expect(canRestartNow(['t1'])).toBe(false)
    expect(canRestartNow(['t1', 't2'])).toBe(false)
  })

  it('nor while a change in Jira is under way', () => {
    expect(canRestartNow([], true)).toBe(false)
    expect(canRestartNow([], false)).toBe(true)
  })
})

describe('closing the window with sessions running (M9)', () => {
  it('says how many sessions run', () => {
    // Starting counts too (SessionManager.active()), so the words say so.
    expect(quitMessage(3)).toBe('3 Claude Code sessions are running or starting. Quit and stop them?')
    expect(quitMessage(1)).toBe('1 Claude Code session is running or starting. Quit and stop it?')
  })

  it('says that a change in Jira is under way, alone or beside the sessions', () => {
    expect(quitMessage(0, true)).toBe('A change in Jira is under way. Quit all the same?')
    expect(quitMessage(1, true)).toBe('A change in Jira is under way. 1 Claude Code session is running or starting. Quit and stop it?')
    expect(quitMessage(2, false)).toBe('2 Claude Code sessions are running or starting. Quit and stop them?')
  })

  it('asks while a change in Jira is under way, though no session runs, and closes at once when it is over', async () => {
    let isChanging = true
    const confirm = vi.fn(async () => false)
    const guard = createCloseGuard({ running: () => [], isChanging: () => isChanging, confirm })
    const e = event()
    guard(e, vi.fn())
    expect(e.preventDefault).toHaveBeenCalled()
    expect(confirm).toHaveBeenCalledWith('A change in Jira is under way. Quit all the same?')
    await new Promise((r) => setTimeout(r, 0))
    isChanging = false
    const again = event()
    guard(again, vi.fn())
    expect(again.preventDefault).not.toHaveBeenCalled()
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  it('asks while a review is on its way to GitHub', () => {
    expect(canRestartNow([], false, false, true)).toBe(false)
    expect(quitMessage(0, false, false, true)).toBe('Your review is on its way to GitHub. Quit all the same?')
  })

  it('asks while an answer is on its way to Slack', () => {
    const confirm = vi.fn(async () => false)
    const e = event()
    createCloseGuard({ running: () => [], isAnswering: () => true, confirm })(e, vi.fn())
    expect(e.preventDefault).toHaveBeenCalled()
    expect(confirm).toHaveBeenCalledWith('Your message is on its way to Slack. Quit all the same?')
    expect(quitMessage(1, true, true)).toBe('A change in Jira is under way. Your message is on its way to Slack. 1 Claude Code session is running or starting. Quit and stop it?')
    expect(canRestartNow([], false, true)).toBe(false)
  })

  it('closes at once when nothing runs', () => {
    const confirm = vi.fn()
    const guard = createCloseGuard({ running: () => [], confirm })
    const e = event()
    guard(e, vi.fn())
    expect(e.preventDefault).not.toHaveBeenCalled()
    expect(confirm).not.toHaveBeenCalled()
  })

  it('asks first; Quit closes for real, and only once asked', async () => {
    const confirm = vi.fn(async () => true)
    const close = vi.fn()
    const guard = createCloseGuard({ running: () => ['a', 'b'], confirm })
    const e = event()
    guard(e, close)
    expect(e.preventDefault).toHaveBeenCalled()
    // A second close while the question is up does not ask twice.
    const again = event()
    guard(again, close)
    expect(again.preventDefault).toHaveBeenCalled()
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(confirm).toHaveBeenCalledWith('2 Claude Code sessions are running or starting. Quit and stop them?')
    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce())
    const last = event()
    guard(last, close)
    expect(last.preventDefault).not.toHaveBeenCalled()
  })

  it('Cancel keeps the window and asks again next time', async () => {
    const confirm = vi.fn(async () => false)
    const close = vi.fn()
    const guard = createCloseGuard({ running: () => ['a'], confirm })
    guard(event(), close)
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 0))
    expect(close).not.toHaveBeenCalled()
    const e = event()
    guard(e, close)
    expect(e.preventDefault).toHaveBeenCalled()
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledTimes(2))
  })

  it('never asks in smoke, e2e or screenshot runs', () => {
    const confirm = vi.fn()
    const guard = createCloseGuard({ running: () => ['a', 'b', 'c'], confirm, skip: true })
    const e = event()
    guard(e, vi.fn())
    expect(e.preventDefault).not.toHaveBeenCalled()
  })
})

describe('the quit itself', () => {
  /** As Electron does it: each quit asks the handler, and goes through unless it is held up. */
  function app(ending: () => Promise<unknown> | undefined, limitMs = 5000) {
    const stop = vi.fn()
    let isGone = false
    let asked = 0
    const quit = (): boolean => {
      asked++
      const e = event()
      handler(e)
      if (e.preventDefault.mock.calls.length === 0) isGone = true
      return isGone
    }
    const handler = createQuit({ stop, ending, quit: () => void quit(), limitMs })
    return { stop, quit, isGone: () => isGone, asked: () => asked }
  }

  it('goes through at once when no command of the user runs', () => {
    const a = app(() => undefined)
    expect(a.quit()).toBe(true)
    expect(a.stop).toHaveBeenCalledTimes(1)
  })

  it('waits for a command that is being ended, and then goes on by itself, once', async () => {
    let end = (): void => undefined
    const a = app(() => new Promise<void>((resolve) => (end = resolve)))
    expect(a.quit()).toBe(false)
    // Everything else has stopped by then.
    expect(a.stop).toHaveBeenCalledTimes(1)
    // A second one meanwhile, as when the Mac shuts down, neither goes past the command nor stops all of it again.
    expect(a.quit()).toBe(false)
    end()
    await vi.waitFor(() => expect(a.isGone()).toBe(true))
    expect([a.stop.mock.calls.length, a.asked()]).toEqual([1, 3])
  })

  it.each([
    ['never ends', () => new Promise(() => undefined)],
    ['fails', () => Promise.reject(new Error('gone wrong'))]
  ])('never waits longer than the limit, also when the end %s', async (_name, ending) => {
    const a = app(ending, 50)
    expect(a.quit()).toBe(false)
    await vi.waitFor(() => expect(a.isGone()).toBe(true), { timeout: 5000 })
    expect(a.asked()).toBe(2)
  })
})

describe('the question', () => {
  /** The app's window, with what macOS does of it: a sheet on a window that goes is never answered. */
  function world() {
    const gone = new Set<() => void>()
    const state = { isDestroyed: false, isFocused: false }
    const win = { isDestroyed: () => state.isDestroyed, isFocused: () => state.isFocused, once: (_e: 'closed', cb: () => void) => void gone.add(cb), removeListener: (_e: 'closed', cb: () => void) => void gone.delete(cb) }
    const order: string[] = []
    let answer: (yes: boolean) => void = () => undefined
    const asked: Array<{ on: unknown; message: string }> = []
    const confirm = onAppWindow({
      window: () => win,
      bringForward: () => void order.push('forward'),
      ask: (on, message) => {
        order.push('ask')
        asked.push({ on, message })
        return new Promise((r) => (answer = r))
      }
    })
    const go = (): void => {
      state.isDestroyed = true
      gone.forEach((cb) => cb())
    }
    return { win, state, order, asked, confirm, go, listeners: gone, answer: (yes: boolean) => answer(yes) }
  }

  it('stands on the app\'s window, which comes forward first, unless somebody is there', async () => {
    const w = world()
    const said = w.confirm('Quit?')
    expect([w.order, w.asked]).toEqual([['forward', 'ask'], [{ on: w.win, message: 'Quit?' }]])
    w.answer(true)
    expect(await said).toBe(true)
    expect(w.listeners.size).toBe(0)
    w.state.isFocused = true
    void w.confirm('Quit?')
    expect(w.order).toEqual(['forward', 'ask', 'ask'])
  })

  it('counts as Cancel when that window goes, and the next quit asks again, on no window then', async () => {
    const w = world()
    const close = vi.fn()
    const guard = createCloseGuard({ running: () => ['a'], confirm: w.confirm })
    guard(event(), close)
    w.go()
    await new Promise((r) => setTimeout(r, 0))
    expect([close.mock.calls.length, w.asked.length]).toEqual([0, 1])
    guard(event(), close)
    expect(w.asked.map((a) => a.on === undefined)).toEqual([false, true])
    w.answer(true)
    await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1))
  })
})

describe('a quit with several windows', () => {
  /** Electron: a quit asks first, and then closes each window. The app's window here, and two small ones. */
  function world(answers: boolean[], running: string[] = ['a']) {
    const closed: string[] = []
    const open = new Set(['app', 'one', 'two'])
    const confirm = vi.fn(async () => answers.shift() ?? false)
    const close = (name: string): void => {
      const e = event()
      if (name === 'app') gate.onAppClose(e)
      if (e.preventDefault.mock.calls.length > 0 || !open.delete(name)) return
      closed.push(name)
    }
    const quit = vi.fn(() => {
      const e = event()
      gate.onQuit(e)
      if (e.preventDefault.mock.calls.length === 0) for (const name of [...open]) close(name)
    })
    const gate = createQuitGate({ running: () => running, confirm, quit })
    return { closed, close, quit, confirm, gate }
  }
  const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

  it('asks once, before any window closes, and then all of them go', async () => {
    const w = world([true])
    w.quit()
    expect(w.closed).toEqual([])
    await settle()
    expect(w.closed.toSorted()).toEqual(['app', 'one', 'two'])
    expect(w.confirm).toHaveBeenCalledTimes(1)
  })

  it('that is cancelled leaves all of them, and asks again the next time', async () => {
    const w = world([false, true])
    w.quit()
    await settle()
    expect(w.closed).toEqual([])
    expect(w.gate.isQuitting()).toBe(false)
    w.quit()
    await settle()
    expect(w.closed).toHaveLength(3)
  })

  it('begins with the close of the app\'s window, which takes the small ones with it, also when no session runs', async () => {
    for (const running of [['a'], []]) {
      const w = world([true], running)
      w.close('app')
      await settle()
      expect(w.closed.toSorted()).toEqual(['app', 'one', 'two'])
      expect(w.confirm).toHaveBeenCalledTimes(running.length)
    }
  })

  it('is none when a small window closes', async () => {
    const w = world([true])
    w.close('one')
    await settle()
    expect(w.closed).toEqual(['one'])
    expect(w.confirm).not.toHaveBeenCalled()
    expect(w.quit).not.toHaveBeenCalled()
  })

  it('is not begun by a ⌘W that is still held down after it has closed a small window', () => {
    const key = { type: 'keyDown', key: 'w', code: 'KeyW', isAutoRepeat: true, meta: true, control: false }
    const ctrl = { ...key, meta: false, control: true }
    const on = (platform: string, ...keys: Array<typeof key>): boolean[] => keys.map((k) => isHeldClose(k, platform))
    expect(on('darwin', key, { ...key, key: 'W' })).toEqual([true, true])
    expect(on('darwin', { ...key, isAutoRepeat: false }, { ...key, type: 'keyUp' }, { ...key, key: 'q' }, { ...key, meta: false })).toEqual([false, false, false, false])
    // There it takes a word away in Claude Code's prompt, again and again.
    expect([on('darwin', ctrl), on('linux', ctrl, key)]).toEqual([[false], [true, false]])
    // On a Cyrillic layout the key has another letter, on a French one another place, where Z is on W's.
    expect(on('darwin', { ...key, key: 'ц' }, { ...key, code: 'KeyZ' }, { ...key, key: 'z' })).toEqual([true, true, false])
  })

  it('⌘M is known before the menu has it, in any layout', () => {
    const key = { type: 'keyDown', key: 'm', code: 'KeyM', meta: true, control: false }
    expect([key, { ...key, key: 'ь' }, { ...key, meta: false }, { ...key, type: 'keyUp' }, { ...key, key: 'n', code: 'KeyN' }].map((k) => isMinimize(k, 'darwin'))).toEqual([true, true, false, false, false])
    expect(isMinimize(key, 'linux')).toBe(false)
  })

  it('⌘+, ⌘- and ⌘0 are left to the page: the board is made larger with them. Main neither takes them, nor has a menu or a key of the system for them', () => {
    const key = { type: 'keyDown', isAutoRepeat: true, meta: true, control: false }
    const zoom = [{ ...key, key: '=', code: 'Equal' }, { ...key, key: '+', code: 'Equal' }, { ...key, key: '-', code: 'Minus' }, { ...key, key: '0', code: 'Digit0' }]
    expect(zoom.map((k) => isHeldClose(k, 'darwin') || isMinimize(k, 'darwin'))).toEqual([false, false, false, false])
    const main = join(import.meta.dirname, '../../src/main')
    const all = readdirSync(main, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts')).map((f) => readFileSync(join(main, f), 'utf8'))
    expect(all.filter((text) => /\b(setApplicationMenu|globalShortcut|setIgnoreMenuShortcuts|setZoomLevel|setZoomFactor)\b/.test(text))).toEqual([])
    // Whoever listens before the page does stands here: a new one is asked whether it leaves these keys alone.
    expect(all.flatMap((text) => text.match(/on\('before-input-event'.*/g) ?? []).map((x) => /is(HeldClose|Minimize)\(input\)/.test(x))).toEqual([true, true])
  })

  it('is not asked about again when it comes by a second time, after it has waited for a command', async () => {
    const running: string[] = []
    const w = world([], running)
    w.gate.onQuit(event())
    expect(w.gate.isQuitting()).toBe(true)
    running.push('late')
    const e = event()
    w.gate.onQuit(e)
    expect(e.preventDefault).not.toHaveBeenCalled()
    expect(w.confirm).not.toHaveBeenCalled()
  })
})
