// What a key or a click was meant for. The window hears each one here before anybody else, since what has the keyboard, or lies under the
// pointer, can be another thing by the time a key repeats or a second click comes. In a terminal either could answer Claude.

const MODIFIERS = ['Alt', 'AltGraph', 'Control', 'Meta', 'Shift', 'CapsLock', 'Fn']
/** What a second click can land on by mistake: the terminals, the columns, the way back to them, and all of a window of its own. */
const GUARDED = '.drawer, .columns-back, .own-window, .page-window'

const at = (target: EventTarget | null, selector: string): HTMLElement | null => (target instanceof Element ? target.closest<HTMLElement>(selector) : null)
/** The ticket whose terminal holds the element. */
export const paneAt = (target: EventTarget | null): string | null => at(target, '.term-pane')?.dataset['ticket'] ?? null

const codeOf = (e: KeyboardEvent): string => e.code || e.key
/** The keys that are down, and the terminal in which each went down, or null. */
const down = new Map<string, string | null>()
/** Of these, those that have led somewhere. */
const spent = new Set<string>()
/** And those that went down with ⌘. When that is let go first, the letter goes on alone, and a terminal would type it. */
const chords = new Set<string>()

/**
 * A key that has led somewhere can still be down. Its repeats would be typed there, and an Enter would send the draft that waits in the
 * terminal, or answer Claude. So nothing is heard of it until it is pressed anew. That another key is let go, such as the ⌥ of ⌥Enter,
 * changes nothing.
 */
export function ignoreHeldKey(): void {
  for (const code of down.keys()) spent.add(code)
}

/** For a button whose place another one takes, or that gets the keyboard by itself: a held Enter presses it once, and not at all when it went down elsewhere. */
export const noRepeat = (e: { repeat: boolean; key: string; preventDefault(): void }): void => {
  if (e.repeat && e.key === 'Enter') e.preventDefault()
}

const swallow = (e: Event): void => {
  e.preventDefault()
  e.stopImmediatePropagation()
}

function onKeyDown(e: KeyboardEvent): void {
  if (MODIFIERS.includes(e.key)) return
  const [code, pane] = [codeOf(e), paneAt(e.target)]
  if (e.repeat) {
    // Whatever moved the keyboard here: a repeat is for the terminal in which the key went down, and for no other. An Enter
    // or Space that went down in another window of the app presses no button here either.
    if (spent.has(code) || (chords.has(code) && !e.metaKey) || ([' ', 'Enter'].includes(e.key) && !down.has(code)) || (pane !== null && down.get(code) !== pane)) swallow(e)
    return
  }
  spent.delete(code)
  if (e.metaKey) chords.add(code)
  else chords.delete(code)
  down.set(code, pane)
}
/** The second half of a key: xterm takes it alone for a whole one, when the keyboard has come here between the two. */
function onKeyPress(e: KeyboardEvent): void {
  const [code, pane] = [codeOf(e), paneAt(e.target)]
  if (pane !== null && down.has(code) && (spent.has(code) || down.get(code) !== pane)) swallow(e)
}
function onKeyUp(e: KeyboardEvent): void {
  down.delete(codeOf(e))
  spent.delete(codeOf(e))
  chords.delete(codeOf(e))
}

/** Where the first click of a double click was: a button, a ticket's column or terminal, or another part of the area. */
let first: Element | string | null = null
/** That click was in the sidebar, which can be gone from over the page by the second one. */
let isFirstInSidebar = false
const spotOf = (target: EventTarget | null): Element | string | null => at(target, 'button') ?? at(target, '[data-ticket]')?.dataset['ticket'] ?? at(target, GUARDED)

/** The later clicks of a double click do nothing where the first one was not: that one closed a column, or opened what stands here now. */
function onClick(e: MouseEvent): void {
  if (e.detail <= 1) {
    if (e.type === 'mousedown') [first, isFirstInSidebar] = [spotOf(e.target), at(e.target, '.side') !== null]
  } else if ((at(e.target, GUARDED) && spotOf(e.target) !== first) || (isFirstInSidebar && !at(e.target, '.side'))) swallow(e)
}

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', onKeyDown, true)
  window.addEventListener('keypress', onKeyPress, true)
  window.addEventListener('keyup', onKeyUp, true)
  // The window hears of no keyup while another one is in front, and the first click of a double click can have been in that one.
  window.addEventListener('blur', (e) => {
    if (e.target instanceof Element) return
    down.clear()
    first = null
    isFirstInSidebar = false
  })
  for (const kind of ['mousedown', 'click', 'dblclick'] as const) window.addEventListener(kind, onClick, true)
}
