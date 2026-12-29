// Closing the window quits the app, and quitting stops every Claude Code session: ask first when any is running (M9), and while
// a change in Jira or an answer to Slack is under way, whose end nobody would see.
// A quit also ends the commands that the app runs for the user, and waits for that a moment.
// The app never restarts or updates itself while a session runs (spec §5.10): every such path asks canRestartNow first.

/**
 * False while any ticket session is starting or running, or a change of a Jira status or an answer to Slack is under way. `running` is
 * SessionManager.active(), which counts the starting window too. The quit guard asks it; a future updater or relaunch must
 * ask it before restarting, and wait for idle.
 */
export function canRestartNow(running: string[], isChangingJira = false, isAnswering = false, isReviewing = false): boolean {
  return running.length === 0 && !isChangingJira && !isAnswering && !isReviewing
}

export function quitMessage(n: number, isChangingJira = false, isAnswering = false, isReviewing = false): string {
  const sessions = n === 1 ? '1 Claude Code session is running or starting. Quit and stop it?' : `${n} Claude Code sessions are running or starting. Quit and stop them?`
  const underWay = [...(isChangingJira ? ['A change in Jira is under way.'] : []), ...(isAnswering ? ['Your message is on its way to Slack.'] : []), ...(isReviewing ? ['Your review is on its way to GitHub.'] : [])]
  return underWay.length === 0 ? sessions : `${underWay.join(' ')} ${n === 0 ? 'Quit all the same?' : sessions}`
}

/**
 * A window 'close' handler. With sessions running it cancels the close and asks; on Quit it closes for real through
 * `close`. `skip` is for smoke, e2e and screenshot runs, which quit by themselves and must never wait on a dialog.
 */
export function createCloseGuard(deps: {
  /** Ids of the sessions a quit would stop (starting or running). */
  running(): string[]
  /** Whether a change of a Jira status is under way. */
  isChanging?(): boolean
  /** Whether an answer to Slack is. */
  isAnswering?(): boolean
  /** Whether a review to GitHub is. */
  isReviewing?(): boolean
  confirm(message: string): Promise<boolean>
  skip?: boolean
}): (event: { preventDefault(): void }, close: () => void) => void {
  let confirmed = false
  let asking = false
  return (event, close) => {
    if (confirmed || deps.skip) return
    const running = deps.running()
    const isChanging = deps.isChanging?.() ?? false
    const isAnswering = deps.isAnswering?.() ?? false
    const isReviewing = deps.isReviewing?.() ?? false
    if (canRestartNow(running, isChanging, isAnswering, isReviewing)) return
    event.preventDefault()
    if (asking) return
    asking = true
    void deps.confirm(quitMessage(running.length, isChanging, isAnswering, isReviewing)).then(
      (yes) => {
        asking = false
        if (!yes) return
        confirmed = true
        close()
      },
      () => {
        asking = false
      }
    )
  }
}

/**
 * The key of a shortcut: by its letter, and where the layout has other letters, as a Cyrillic one, by its place on the keyboard. Not by
 * the place alone: on a French keyboard Z is where W is on others.
 */
const isLetter = (i: { key: string; code: string }, letter: string): boolean =>
  /^[a-z]$/i.test(i.key) ? i.key.toLowerCase() === letter : i.code === `Key${letter.toUpperCase()}`

/**
 * ⌘W that is held down: it has closed a small window, and the next one in front is the app's, which would take the app with it. Asked
 * before the menu hears of the key. On a Mac Ctrl+W is no close: it takes a word away in Claude Code's prompt, and may be held.
 */
export const isHeldClose = (i: { type: string; key: string; code: string; isAutoRepeat: boolean; meta: boolean; control: boolean }, platform: string = process.platform): boolean =>
  i.type === 'keyDown' && i.isAutoRepeat && (platform === 'darwin' ? i.meta && !i.control : i.control && !i.meta) && isLetter(i, 'w')

/** ⌘M, before the menu hears of it. Elsewhere the system has a key of its own for it. */
export const isMinimize = (i: { type: string; key: string; code: string; meta: boolean; control: boolean }, platform: string = process.platform): boolean =>
  platform === 'darwin' && i.type === 'keyDown' && i.meta && !i.control && isLetter(i, 'm')

interface QuestionWindow {
  isDestroyed(): boolean
  isFocused(): boolean
  once(event: 'closed', cb: () => void): unknown
  removeListener(event: 'closed', cb: () => void): unknown
}
/**
 * The question of a quit, on the app's window and on no small one, which may be behind others or in the Dock. If that window goes, nobody
 * answers any more: that is a Cancel, or no later quit would ever ask.
 */
export function onAppWindow<W extends QuestionWindow>(d: { window(): W | undefined; bringForward(win: W): void; ask(win: W | undefined, message: string): Promise<boolean> }): (message: string) => Promise<boolean> {
  return async (message) => {
    const win = d.window()
    if (!win || win.isDestroyed()) return d.ask(undefined, message)
    if (!win.isFocused()) d.bringForward(win)
    let gone = (): void => undefined
    const isGone = new Promise<boolean>((resolve) => win.once('closed', (gone = () => resolve(false))))
    return Promise.race([d.ask(win, message), isGone]).finally(() => win.isDestroyed() || win.removeListener('closed', gone))
  }
}

/**
 * One question for the whole quit, before any window closes: a quit that one window held back would still close the others. The app's
 * window takes the app with it; a small one that closes is no quit, and never comes here. `quit` begins the quit, after the event.
 */
export function createQuitGate(deps: Parameters<typeof createCloseGuard>[0] & { quit(): void }): {
  /** Electron's 'before-quit'. */
  onQuit(event: { preventDefault(): void }): void
  /** The 'close' of the app's window. */
  onAppClose(event: { preventDefault(): void }): void
  /** The windows that close now do so because the app ends. */
  isQuitting(): boolean
} {
  const guard = createCloseGuard(deps)
  let isQuitting = false
  return {
    onQuit(event) {
      // The quit itself comes by a second time, after it has waited for a command (`createQuit`).
      if (isQuitting) return
      let isHeld = false
      const hold = (): void => {
        isHeld = true
        event.preventDefault()
      }
      guard({ preventDefault: hold }, deps.quit)
      isQuitting = !isHeld
    },
    onAppClose(event) {
      if (isQuitting) return
      event.preventDefault()
      deps.quit()
    },
    isQuitting: () => isQuitting
  }
}

/** Longer than a command of the user's can take to end (command.ts). */
const QUIT_WAIT_MS = 3000

/**
 * The 'will-quit' handler. `stop` ends all that the app runs; `ending` settles when the user's commands are gone, and is undefined
 * when none runs. Only then the quit is held up, for `limitMs` at most, and goes on by itself. Another quit meanwhile, as when the
 * Mac shuts down, waits with it.
 */
export function createQuit(d: { stop(): void; ending(): Promise<unknown> | undefined; quit(): void; limitMs?: number }): (event: { preventDefault(): void }) => void {
  let state: 'running' | 'waiting' | 'over' = 'running'
  return (event) => {
    if (state === 'over') return
    if (state === 'waiting') return event.preventDefault()
    d.stop()
    const ending = d.ending()
    if (ending === undefined) {
      state = 'over'
      return
    }
    state = 'waiting'
    event.preventDefault()
    const goOn = (): void => {
      clearTimeout(timer)
      if (state === 'over') return
      state = 'over'
      d.quit()
    }
    const timer = setTimeout(goOn, d.limitMs ?? QUIT_WAIT_MS)
    ending.then(goOn, goOn)
  }
}
