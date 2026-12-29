// The one terminal of a small window. The terminals of the app's window are in TerminalDrawer.tsx, which knows about folding, faces and
// columns; what makes a terminal, gives it its size and keeps keys out of it is the same code.
import { useEffect, useRef, type ReactNode } from 'react'
import type { Terminal } from '@xterm/xterm'
import { MAX_LAST_SCREEN, MAX_SCREEN_LINE } from '@shared/ipc'
import type { Ticket } from '@shared/ticket'
import { getApi } from '../api'
import { useUi } from '../store'
import { ownTerminal } from '../terminal/openTerminal'
import { ignoreHeldKey, paneAt } from '../terminal/presses'
import { createEntry, fitAndReport, isAtHand, keyboardIsFree, keyboardWaits, setFont, SETTLED_MS, type Entry } from '../terminal/TerminalDrawer'
import { useTerminalTheme } from '../terminal/terminalTheme'
import { useDropAndPaste } from '../terminal/useDropAndPaste'
import { useTerminalFont } from '../theme/fonts'

const field = (): HTMLElement | null => document.querySelector<HTMLElement>('.own-host .xterm-helper-textarea')

/** The keyboard goes into the terminal, or to the button of what lies over it, as nothing can be typed there then. A key that is still down does nothing. */
function giveKeyboard(): void {
  ignoreHeldKey()
  ;(document.querySelector<HTMLElement>('.own-body .drawer-overlay button, .own-rest button') ?? field())?.focus()
}

/** A press that is meant for the terminal, here or in the app's window. */
export function goIn(ticketId: string): void {
  useUi.getState().select(ticketId)
  giveKeyboard()
}
ownTerminal.goIn = goIn

/**
 * A session that has ended in the second screen left no lines but those on it, and what main has kept can be the marks of a spinner alone.
 * This terminal goes with its window, so main gets them now: a window that breaks, or a quick close, asks nobody first.
 */
function giveLastScreen(ticketId: string, term: Terminal): void {
  // Once all that it has been given is drawn.
  term.write('', () => {
    const { active } = term.buffer
    if (active.type !== 'alternate') return
    const lines = Array.from({ length: active.length }, (_, i) => (active.getLine(i)?.translateToString(true) ?? '').slice(0, MAX_SCREEN_LINE))
    const isWord = (line: string): boolean => line.trim() !== ''
    const said = lines.slice(lines.findIndex(isWord), lines.findLastIndex(isWord) + 1)
    if (said.length > 0) getApi().terminal.lastScreen(ticketId, said.slice(-MAX_LAST_SCREEN))
  })
}

/** `children`: what lies over it when no session runs in it. */
export function OwnTerminal({ ticket, children }: { ticket: Ticket; children: ReactNode }) {
  const { id } = ticket
  const bodyRef = useRef<HTMLDivElement>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const entry = useRef<Entry | null>(null)
  const { xterm: theme } = useTerminalTheme()
  const font = useTerminalFont()
  const first = useRef({ theme, font })
  const isChosen = useUi((s) => s.resting !== s.selectedId)
  const isRunning = useUi((s) => s.running?.includes(id) === true)

  /** Its session has ended before the eyes of this page. */
  const hasEnded = useRef(false)

  // It listens first, and then the terminal asks for the output so far: nothing is missing, and nothing comes twice (replay.ts).
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const off = getApi().terminal.onData((from, data, seq) => {
      if (from !== id) return
      useUi.getState().clearStarting(id)
      entry.current?.replay.push(data, seq)
      // What it wrote last can come after the news of its end.
      if (hasEnded.current && entry.current) giveLastScreen(id, entry.current.term)
    })
    const made = createEntry(id, host, first.current.theme, first.current.font)
    entry.current = made
    let settling: ReturnType<typeof setTimeout> | undefined
    fitAndReport(id, made)
    // Claude Code draws its whole screen again for each size, so it hears of one once the window's edge has come to rest.
    const size = new ResizeObserver(() => {
      clearTimeout(settling)
      settling = setTimeout(() => fitAndReport(id, made), SETTLED_MS)
    })
    size.observe(host)
    return () => {
      off()
      clearTimeout(settling)
      size.disconnect()
      made.dispose()
      entry.current = null
    }
  }, [id])

  useEffect(() => entry.current?.el.setAttribute('aria-label', ticket.key), [id, ticket.key])
  useEffect(() => {
    if (entry.current) entry.current.term.options.theme = { ...theme }
  }, [theme])
  useEffect(() => {
    if (!entry.current) return
    setFont(entry.current, font)
    fitAndReport(id, entry.current)
  }, [id, font])

  // As in the app: only a press leads into it, and until then Tab does not either.
  useEffect(() => {
    const term = entry.current?.term
    if (!term) return
    if (term.textarea) term.textarea.tabIndex = isChosen ? 0 : -1
    if (!isChosen) return term.blur()
    if (keyboardIsFree(id)) giveKeyboard()
  }, [id, isChosen])

  // A new process has the first size again, and the press on Resume was meant for it.
  const wasRunning = useRef(isRunning)
  useEffect(() => {
    const cameUp = isRunning && !wasRunning.current
    hasEnded.current = !isRunning && (wasRunning.current || hasEnded.current)
    wasRunning.current = isRunning
    if (hasEnded.current && entry.current) giveLastScreen(id, entry.current.term)
    if (!cameUp || !entry.current) return
    entry.current.size = ''
    fitAndReport(id, entry.current)
    if (isChosen && keyboardWaits(id)) giveKeyboard()
  }, [id, isRunning])

  // The last guard, before xterm hears of a key.
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const onKey = (e: Event): void => {
      if (isAtHand(e.target)) return
      e.preventDefault()
      e.stopPropagation()
    }
    const kinds = ['keydown', 'keypress', 'beforeinput', 'compositionstart'] as const
    for (const kind of kinds) host.addEventListener(kind, onKey, true)
    return () => kinds.forEach((kind) => host.removeEventListener(kind, onKey, true))
  }, [])

  const { over, notes } = useDropAndPaste({
    hostRef,
    bodyRef,
    ticketId: id,
    columns: [],
    open: true,
    pasteText: (_id, text) => entry.current?.term.paste(text),
    focus: () => goIn(id)
  })
  const note = notes[id]

  return (
    <div
      ref={bodyRef}
      className="own-body"
      // The way in by keyboard, while nobody is in the terminal.
      role="group"
      aria-label={isChosen ? undefined : `Terminal of ${ticket.key}. Press Enter to type in it.`}
      tabIndex={isChosen ? -1 : 0}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || e.repeat || e.target !== e.currentTarget) return
        e.preventDefault()
        goIn(id)
      }}
    >
      <div
        ref={hostRef}
        className="own-host"
        onMouseDownCapture={(e) => {
          if (paneAt(e.target) !== null) useUi.getState().select(id)
        }}
        onFocus={(e) => {
          if (!isAtHand(e.target) && e.target instanceof HTMLElement) e.target.blur()
        }}
      />
      {children}
      {over !== null && (
        <div className="term-drop" aria-hidden="true">
          Drop to add to Claude Code
        </div>
      )}
      <div className="term-note" aria-live="polite">
        {note && <span key={note.key}>{note.text}</span>}
      </div>
    </div>
  )
}
