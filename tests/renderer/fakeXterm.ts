// A terminal for tests in jsdom, which cannot draw one. It types what its own text field hears, as xterm does, so a key goes to
// whichever session's field really has the keyboard, and the test need not say which.
const SEQUENCE: Record<string, string> = { Enter: '\r', Escape: '\x1b', ArrowLeft: '\x1b[D', ArrowRight: '\x1b[C' }

export class FakeTerminal {
  static instances: FakeTerminal[] = []
  cols: number
  rows: number
  options: Record<string, unknown>
  textarea: HTMLTextAreaElement | undefined
  el: HTMLElement | null = null
  disposed = false
  /** All that it was given to draw, also after its end. */
  written = ''
  /** What the user has marked with the mouse. */
  selection = ''
  buffer: { active: { type: string; length: number; getLine(i: number): { translateToString(trimRight?: boolean): string } | undefined } } = { active: { type: 'normal', length: 0, getLine: () => undefined } }
  /** What the app says to a turn of the wheel: false when the terminal is not to hear of it. */
  wheel: ((e: WheelEvent) => boolean) | undefined
  private send: (d: string) => void = () => undefined
  private tellKey: (e: { key: string }) => void = () => undefined
  private reportsFocus = false
  /** xterm reads what it is given a moment later. With a list here a test says when: each entry reads one piece. */
  static toRead: Array<() => void> | undefined
  constructor(options: Record<string, unknown> = {}) {
    this.options = { ...options }
    this.cols = Number(options['cols'])
    this.rows = Number(options['rows'])
    FakeTerminal.instances.push(this)
  }
  loadAddon(addon: { activate?(t: FakeTerminal): void }): void {
    addon.activate?.(this)
  }
  open(el: HTMLElement): void {
    this.el = el
    const root = el.appendChild(document.createElement('div'))
    root.className = 'xterm'
    const input = root.appendChild(document.createElement('textarea'))
    input.className = 'xterm-helper-textarea'
    this.textarea = input
    input.addEventListener('keydown', (e) => {
      const d = e.key.length === 1 && !e.metaKey && !e.ctrlKey ? e.key : SEQUENCE[e.key]
      if (d !== undefined) {
        this.tellKey({ key: d })
        this.send(d)
      }
      e.stopPropagation()
    })
    input.addEventListener('paste', (e) => {
      e.stopPropagation()
      this.paste((e as ClipboardEvent).clipboardData?.getData('text/plain') ?? '')
    })
    // A press on it gives it the keyboard, and to nothing around it.
    el.addEventListener('mousedown', (e) => {
      e.preventDefault()
      input.focus()
    })
    const isShown = (): boolean => el.style.display !== 'none' && el.closest('.drawer.is-collapsed') === null
    Object.defineProperty(el, 'clientWidth', { get: () => (isShown() ? FakeTerminal.width(el) : 0) })
    Object.defineProperty(el, 'clientHeight', { get: () => (isShown() ? 300 : 0) })
  }
  /** jsdom has no layout: a test says how wide a pane is. */
  static width: (el: HTMLElement) => number = () => 800
  paste(text: string): void {
    this.send(`\x1b[200~${text}\x1b[201~`)
  }
  write(d: string, done?: () => void): void {
    const read = (): void => {
      this.written += d
      // The program asks what terminal this is, and wants to hear whether somebody is in it.
      if (d.includes('\x1b[c')) this.send('\x1b[?1;2c')
      if (d.includes('\x1b[?1004h')) {
        this.reportsFocus = true
        this.tellFocus()
      }
      done?.()
    }
    if (FakeTerminal.toRead) FakeTerminal.toRead.push(read)
    else read()
  }
  private tellFocus(): void {
    if (this.reportsFocus) this.send(this.textarea === document.activeElement ? '\x1b[I' : '\x1b[O')
  }
  onKey(cb: (e: { key: string }) => void): void {
    this.tellKey = cb
  }
  hasSelection(): boolean {
    return this.selection !== ''
  }
  attachCustomWheelEventHandler(cb: (e: WheelEvent) => boolean): void {
    this.wheel = cb
  }
  onData(cb: (d: string) => void): void {
    this.send = cb
  }
  focus(): void {
    this.textarea?.focus()
  }
  blur(): void {
    this.textarea?.blur()
  }
  dispose(): void {
    this.disposed = true
  }
}
export class FakeFit {
  term: FakeTerminal | null = null
  activate(t: FakeTerminal): void {
    this.term = t
  }
  fit(): void {
    if (this.term?.el) this.term.cols = Math.floor(this.term.el.clientWidth / 8)
  }
}
