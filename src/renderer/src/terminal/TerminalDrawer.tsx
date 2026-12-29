import { FitAddon } from '@xterm/addon-fit'
import { Terminal, type ITheme } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type MouseEvent } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { TdEvent } from '@shared/events'
import { MAX_TERMINAL_WRITE } from '@shared/ipc'
import { PTY_INITIAL_SIZE } from '@shared/ptySize'
import { deriveCssVars } from '@shared/theme'
import { WATCHER_TICKET_ID } from '@shared/ticket'
import { getApi } from '../api'
import { OutLine } from '../popout/OutLine'
import { Divider } from '../shell/Divider'
import { isTextEntry } from '../shell/nextNeedsYouKey'
import { usePhone } from '../shell/usePhone'
import { clampDrawerHeight, MAX_DRAWER_FRACTION, MIN_DRAWER, selectColumns, selectDone, selectFlipFace, selectFolded, selectHasNone, selectIsOut, selectIsWhole, selectLayout, selectRunning, selectStatus, useUi } from '../store'
import { useTerminalFont, type TerminalFont } from '../theme/fonts'
import { statusWords } from '../util/statusWords'
import { REDUCED_MOTION_QUERY, useMediaQuery } from '../util/useMediaQuery'
import { CollapsedBar } from './CollapsedBar'
import { columnEdges } from './columns'
import { FLIP_SWITCH_ID } from './FlipSwitch'
import { inPieces } from './inPieces'
import { latestActivityLine } from './latestActivity'
import { useLetGo } from './letGo'
import { byUser, PHONE_TOGGLE } from './openTerminal'
import { ignoreHeldKey, paneAt } from './presses'
import { createReplay, type Replay } from './replay'
import { problemInBar } from './StartProblemView'
import { AttachButton } from './AttachButton'
import { TerminalCover } from './TerminalCover'
import { TerminalFrame, TerminalRing } from './TerminalFrame'
import { useTerminalTheme } from './terminalTheme'
import { TicketColumn } from './TicketColumn'
import { useCollapseShortcut } from './useCollapseShortcut'
import { useColumnKeys } from './useColumnKeys'
import { useDropAndPaste } from './useDropAndPaste'

export interface Entry {
  term: Terminal
  fit: FitAddon
  el: HTMLDivElement
  replay: Replay
  size: string
  /** False until the font that it is to have can be measured: a size told before that would be told again. */
  hasFont: boolean
  /** Its end: nothing that is still on its way to it is drawn, and nothing here keeps it. */
  dispose(): void
}

/** The folded terminal: a 40 px bar (spec §5.0). */
const COLLAPSED_HEIGHT = 40
const NO_EVENTS: TdEvent[] = []

export function createEntry(id: string, host: HTMLElement, theme: ITheme, font: TerminalFont): Entry {
  const el = document.createElement('div')
  el.className = 'term-pane'
  // Whose it is: a press, a paste, a drop and a key that come to it are for this ticket and for no other.
  el.dataset['ticket'] = id
  // Each has a text field of the same name, so the group says whose it is.
  el.setAttribute('role', 'group')
  host.appendChild(el)
  const term = new Terminal({
    // The pty's own size until the first fit, so a terminal created folded lays out Claude Code's output at the
    // width it was drawn for.
    ...PTY_INITIAL_SIZE,
    cursorBlink: true,
    fontSize: font.size,
    fontFamily: font.family,
    scrollback: 5000,
    theme: { ...theme }
  })
  const fit = new FitAddon()
  term.loadAddon(fit)
  term.open(el)
  // In a program that fills the screen xterm makes arrow keys of the wheel: they would move a choice of Claude that nobody is at.
  term.attachCustomWheelEventHandler(() => term.buffer.active.type !== 'alternate' || isAtHand(el))
  // The output so far has old questions in it, such as what terminal this is and where its cursor stands. xterm answers them while it
  // reads, each time a terminal is filled, and the session would get that as if it were typed.
  let isFilling = false
  let key: string | undefined
  let focusReport: string | undefined
  const fill = (text: string): void => {
    isFilling = true
    term.write(text, () => {
      isFilling = false
      // Whether somebody is in it is no old answer, and nothing would say it again.
      if (focusReport !== undefined && !isGone) send(focusReport)
    })
  }
  let isGone = false
  const dispose = (): void => {
    isGone = true
    term.dispose()
    el.remove()
  }
  const entry: Entry = { term, fit, el, replay: createReplay((d) => void (isGone || term.write(d)), (d) => void (isGone || fill(d))), size: '', hasFont: font.isReady, dispose }
  const api = getApi()
  // A dead session takes no input; the overlay offers Resume instead. xterm hands a paste over whole: its pieces leave in
  // one go, so no key typed meanwhile comes between them.
  const send = (d: string): void => {
    if (selectRunning(useUi.getState(), id) !== false) for (const piece of inPieces(d, MAX_TERMINAL_WRITE)) api.terminal.write(id, piece)
  }
  // It names each key just before its data. All that xterm says by itself begins with an escape, as a paste of the user does.
  term.onKey((e) => void (key = e.key))
  term.onData((d) => {
    const isTyped = d === key || !d.startsWith('\x1b') || d.startsWith('\x1b[200~')
    key = undefined
    if (!isFilling || isTyped) send(d)
    else if (d === '\x1b[I' || d === '\x1b[O') focusReport = d
  })
  api.terminal
    .scrollback(id)
    .then((snap) => entry.replay.snapshot(snap.text, snap.seq))
    .catch(() => entry.replay.fail())
  return entry
}

/** xterm measures anew when one of the two changes, and only then: the font has to be there already. */
export function setFont(entry: Entry, font: TerminalFont): void {
  entry.term.options.fontFamily = font.family
  entry.term.options.fontSize = font.size
  entry.hasFont = font.isReady
}

/** Fits to the pane and tells the pty only when the size really changed. */
export function fitAndReport(id: string, entry: Entry): void {
  if (!entry.hasFont || entry.el.clientWidth === 0 || entry.el.clientHeight === 0) return
  entry.fit.fit()
  const size = `${entry.term.cols}x${entry.term.rows}`
  if (size === entry.size) return
  entry.size = size
  getApi().terminal.resize(id, entry.term.cols, entry.term.rows)
}

/**
 * A terminal that was opened by a press must not take the keys from what the person types in: a dialog, or a text field that is not the
 * terminal, or the terminal of another ticket. Nor from a button that is pressed again and again (`data-keeps-focus`): the next Enter
 * would answer Claude.
 */
export const keyboardIsFree = (id: string): boolean =>
  document.querySelector('[aria-modal="true"]') === null &&
  !isTextEntry(document.activeElement) &&
  document.activeElement?.closest('[data-keeps-focus]') == null &&
  [null, id].includes(paneAt(document.activeElement))

const CONTROL = 'button, a[href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])'
/**
 * The same for a session that comes up, which nobody presses anything for at that moment: it takes the keyboard from no control, and
 * from nothing that belongs to another ticket. The next Enter was meant for that. The ticket's own row is where a dialog that was opened
 * from its card gives the keyboard back.
 */
export const keyboardWaits = (id: string): boolean => {
  const el = document.activeElement
  // A menu or a panel has it as a whole, which is no control of its own, and hangs on the page beside all columns.
  if (el?.closest('[role="menu"], [role="dialog"]')) return false
  const owner = el?.closest<HTMLElement>('[data-ticket], [data-row-id]')
  if (!keyboardIsFree(id) || (owner && (owner.dataset['ticket'] ?? owner.dataset['rowId']) !== id)) return false
  return !el?.matches(CONTROL) || paneAt(el) === id || el.matches('.ticket-main')
}

/**
 * The last guard. The keyboard is in the terminal of the ticket at hand, when somebody has chosen it, or in none: should anything give
 * it to another one, such as a dialog that closes and gives it back to where it came from, it is taken away again, and until then no
 * key goes in there.
 */
export const isAtHand = (target: EventTarget | null): boolean => {
  const [id, s] = [paneAt(target), useUi.getState()]
  return id === null || (id === s.selectedId && id !== s.resting)
}

/** With columns a session hears of its new size once, when nothing has moved for this long and no line is held. */
export const SETTLED_MS = 120
const EDGE_SPACE = { left: 9, right: 8 }

/** The column of a ticket, which can have the keyboard itself. */
const columnOf = (id: string | null): HTMLElement | null => (id === null ? null : document.querySelector<HTMLElement>(`.column[data-ticket="${id}"]`))

export function TerminalDrawer() {
  const selectedId = useUi((s) => s.selectedId)
  const ticket = useUi((s) => (s.selectedId ? s.tickets[s.selectedId] : undefined))
  const sessionId = ticket?.sessionId
  const key = ticket?.key
  const drawerHeight = useUi((s) => s.drawerHeight)
  const setDrawerHeight = useUi((s) => s.setDrawerHeight)
  const collapsedSetting = useUi(selectFolded)
  const setCollapsed = useUi((s) => s.setTerminalCollapsed)
  const layout = useUi(selectLayout)
  const flipView = useUi(selectFlipFace)
  const status = useUi((s) => (s.selectedId ? selectStatus(s, s.selectedId) : null))
  const events = useUi((s) => (s.selectedId ? s.events[s.selectedId] : undefined)) ?? NO_EVENTS
  // The tickets beside each other, from left to right; none while one has the page.
  const columns = useUi(useShallow(selectColumns))
  const split = columns.length > 0
  const columnTickets = useUi(useShallow((s) => selectColumns(s).flatMap((id) => s.tickets[id] ?? [])))
  const edges = useUi((s) => s.edges)
  const [bodyWidth, setBodyWidth] = useState(0)
  const [winHeight, setWinHeight] = useState(window.innerHeight)
  const hostRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const entries = useRef(new Map<string, Entry>())
  const look = useTerminalTheme()
  const theme = look.xterm
  const themeVars = useMemo(() => deriveCssVars(look.theme), [look.theme])
  const themeRef = useRef(theme)
  const font = useTerminalFont()
  const fontRef = useRef(font)
  const refitRef = useRef((): void => undefined)
  const least = useUi((s) => s.minColumn)
  const reduceMotion = useMediaQuery(REDUCED_MOTION_QUERY)

  const running = useUi((s) => (s.selectedId ? selectRunning(s, s.selectedId) : null))
  const startedAt = useUi((s) => (s.selectedId ? s.startingSince[s.selectedId] : undefined))
  const problem = useUi((s) => (s.selectedId ? s.startProblem[s.selectedId] : undefined))
  const compact = usePhone()
  const expanded = useUi((s) => s.phoneTerminalOpen)
  const setExpanded = useUi((s) => s.setPhoneTerminalOpen)

  // The pinned Watcher item has no terminal: each check runs headless (R21).
  const watcher = selectedId === WATCHER_TICKET_ID
  // One that is in its own window is no terminal here: a line says where it is.
  const isOut = useUi(selectIsOut)
  // Of one that is out as a whole nothing stands here, but for why a start of it failed.
  const isWhole = useUi(selectIsWhole)
  const hasNone = useUi(selectHasNone)
  const out = useUi((s) => s.out)
  const isOnFolderPage = useUi((s) => s.view === 'folder')
  const hasTerminal = selectedId !== null && sessionId !== undefined && !watcher && !isOut
  // The phone keeps its own stacked bar and toggle whatever the layout (spec §5.2).
  const flip = layout === 'flip' && !compact
  // Folding to the one-line bar is the desktop frame's; in Flip, ⌘J and "hide" switch faces instead (ruling P3).
  const collapsed = collapsedSetting && !split && (isOut || (!compact && !flip))
  // Flip's dashboard face: still mounted and fed, out of sight.
  const flippedAway = flip && flipView === 'dashboard'
  // Only Dashboard first (and the folded bar) has a height of its own; Side by side and Flip fill their grid area.
  const ownHeight = !split && (collapsed || compact || layout === 'dashboard-first')
  // Nothing to show for the watcher but one line, so its run log gets the room; the saved height is kept for tickets.
  const height = collapsed ? COLLAPSED_HEIGHT : watcher ? MIN_DRAWER : clampDrawerHeight(drawerHeight, winHeight)
  // From Start or Resume until Claude Code first writes (spec §5.0 "Session start"), over whatever is below.
  const starting = startedAt !== undefined && !watcher
  const failed = problem !== undefined && ticket !== undefined
  const liveStatus = watcher ? null : status
  const sweep = !reduceMotion && (liveStatus === 'working' || liveStatus === 'helpers-running')
  const isDone = useUi((s) => s.selectedId !== null && selectDone(s, s.selectedId))
  const activity = useMemo(() => (liveStatus ? latestActivityLine(events, liveStatus, isDone) : null), [events, liveStatus, isDone])
  const words = useMemo(() => (liveStatus ? statusWords(liveStatus, events, isDone) : ''), [events, liveStatus, isDone])
  // Folding or opening by hand (the buttons, the bar, ⌘J) moves focus with it: into the terminal when it opens, to
  // "Show terminal" (in Flip, the switch's Dashboard) when it folds. The Why tab, a layout switch or the Flip switch's
  // own click leave focus where it is.
  const showRef = useRef<HTMLButtonElement>(null)
  const hideRef = useRef<HTMLButtonElement>(null)
  /** The reason of a failed Start or Resume, which covers the terminal: the keyboard goes there instead of behind it. */
  const reasonRef = useRef<HTMLDivElement>(null)
  const toggleByUser = useRef((): void => {
    byUser.current = { ticketId: useUi.getState().selectedId }
    useUi.getState().toggleTerminalCollapsed()
  }).current
  const flipByUser = useRef((): void => {
    byUser.current = { ticketId: useUi.getState().selectedId }
    useUi.getState().toggleFlipView()
  }).current
  const setCollapsedByUser = (next: boolean): void => {
    byUser.current = { ticketId: selectedId }
    setCollapsed(next)
  }
  const hideByUser = (): void => {
    byUser.current = { ticketId: selectedId }
    if (flip) useUi.getState().setFlipView('dashboard')
    else setCollapsed(true)
  }
  // With columns there is nothing to fold.
  useCollapseShortcut(!compact && !split, toggleByUser, flipByUser)
  useColumnKeys()

  // Live output goes to whichever terminals exist; the rest is covered by scrollback on creation. The first chunk
  // from a starting session ends its start-up view.
  useEffect(() => {
    const off = getApi().terminal.onData((id, data, seq) => {
      useUi.getState().clearStarting(id)
      entries.current.get(id)?.replay.push(data, seq)
    })
    const map = entries.current
    return () => {
      off()
      for (const e of map.values()) e.dispose()
      map.clear()
    }
  }, [])

  // A new palette (theme, OS mode, "Keep the terminal dark") repaints every open terminal in place. xterm compares
  // the option by reference, so each gets a new object.
  useEffect(() => {
    themeRef.current = theme
    for (const e of entries.current.values()) e.term.options.theme = { ...theme }
  }, [theme])

  // Another font or size reaches every open terminal at once, and then those on screen are fitted. The others are when they are shown.
  useEffect(() => {
    fontRef.current = font
    for (const e of entries.current.values()) setFont(e, font)
    refitRef.current()
  }, [font])

  // The terminal of a ticket that has gone out goes at once, and with it the size that it told last. Back, it is a new one, which asks
  // for the output so far and tells its size anew. Before anything below looks at who has the keyboard. That of a session that has ended stays:
  // what is on its screen may be nowhere else, and that window shows none of it.
  const alive = useUi((s) => s.running)
  useEffect(() => {
    for (const id of out) {
      if (alive !== null && !alive.includes(id)) continue
      entries.current.get(id)?.dispose()
      entries.current.delete(id)
    }
  }, [out, alive])

  // Where the columns stand, as shares of the width.
  const px = split && bodyWidth > 0 ? columnEdges(columns.length, edges, bodyWidth, least) : []
  const lines = [0, ...(px.length > 0 ? px.map((x) => x / bodyWidth) : columns.slice(1).map((_, i) => (i + 1) / columns.length)), 1]
  const linesKey = lines.join(' ')
  /** The tickets whose terminal is on screen, or would be if it were not folded or flipped away. */
  const live = split ? columnTickets.filter((t) => t.sessionId !== undefined).map((t) => t.id) : hasTerminal ? [selectedId] : []
  const liveKey = live.join(' ')
  useLayoutEffect(() => {
    const width = bodyRef.current?.getBoundingClientRect().width ?? 0
    if (split) setBodyWidth(width)
  }, [split, columns.length])

  // Create the terminal of each ticket on screen once, then show only these. Folded or flipped away, it stays mounted but
  // loses focus, so nothing typed goes into a session nobody can see. With columns each has its place in the one host, given by its
  // style alone, and only the active one can have the keyboard.
  const shown = !collapsed && !flippedAway
  const wasShown = useRef(shown)
  const wasSelected = useRef<string | null | undefined>(undefined)
  const isChosen = useUi((s) => s.selectedId === null || s.resting !== s.selectedId)
  const wasChosen = useRef(isChosen)
  const hadTerminal = useRef(hasTerminal)
  // For the size observer below, which outlives renders.
  const shownRef = useRef(shown)
  shownRef.current = shown
  const liveRef = useRef(live)
  liveRef.current = live
  useLetGo(entries, liveRef)
  const splitRef = useRef(split)
  splitRef.current = split
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    // Of the same ticket: another one brings its own, folded or open, and is no fold.
    const isOther = selectedId !== wasSelected.current
    const toggled = shown !== wasShown.current && !isOther
    const user = byUser.current !== false && byUser.current.ticketId === selectedId
    // Opened by a press, or gone into at last while it was at hand already.
    const isOpened = isChosen && (isOther || !wasChosen.current)
    wasChosen.current = isChosen
    wasShown.current = shown
    wasSelected.current = selectedId
    // A session that comes up gets the keyboard, also when the terminal opens for it at that same moment.
    const cameUp = hasTerminal && !hadTerminal.current
    hadTerminal.current = hasTerminal
    byUser.current = false
    for (const id of live) if (!entries.current.has(id)) entries.current.set(id, createEntry(id, host, themeRef.current, fontRef.current))
    for (const [id, entry] of entries.current) {
      const visible = live.includes(id)
      const place = split ? columns.indexOf(id) : -1
      const [from = 0, to = 1] = place < 0 ? [] : [lines[place], lines[place + 1]]
      entry.el.style.display = visible ? 'block' : 'none'
      entry.el.style.left = place < 0 ? '' : `calc(${from * 100}% + ${EDGE_SPACE.left}px)`
      entry.el.style.width = place < 0 ? '' : `calc(${(to - from) * 100}% - ${EDGE_SPACE.left + EDGE_SPACE.right}px)`
      // Tab reaches the active one alone, once somebody has chosen it.
      if (entry.term.textarea) entry.term.textarea.tabIndex = id === selectedId && isChosen ? 0 : -1
      const isAway = id !== selectedId || !isChosen || !shown
      if (isAway) entry.term.blur()
      if (visible && shown && !split) fitAndReport(id, entry)
    }
    if (split) refitRef.current()
    // One that is at hand without having been chosen does not take the keyboard, or a key meant for something else would come here.
    if (shown && (user || (hasTerminal && isChosen && (isOpened ? keyboardIsFree(selectedId) : cameUp && keyboardWaits(selectedId))))) {
      const reason = split ? columnOf(selectedId)?.querySelector<HTMLElement>('.term-problem-reason') : reasonRef.current
      if (reason) reason.focus()
      else if (hasTerminal) {
        ignoreHeldKey()
        useUi.getState().select(selectedId)
        entries.current.get(selectedId)?.term.focus()
      }
      // Nothing to type in: the button that was pressed is gone, and this one stands for it.
      else hideRef.current?.focus()
    } else if (split && isOther && isChosen && (document.activeElement === null || document.activeElement === document.body)) columnOf(selectedId)?.focus()
    if (!shown && toggled && user) (flip ? document.querySelector<HTMLElement>(`#${FLIP_SWITCH_ID} [aria-checked="true"]`) : showRef.current)?.focus()
  }, [selectedId, isChosen, hasTerminal, shown, split, liveKey, linesKey, columns])

  const names = useUi((s) => live.map((id) => s.tickets[id]?.key ?? id).join('\n'))
  useEffect(() => names.split('\n').forEach((name, i) => entries.current.get(live[i] ?? '')?.el.setAttribute('aria-label', name)), [names, liveKey])

  // Behind a problem the terminal would keep the keyboard, and Tab with it: its buttons could not be reached.
  useEffect(() => {
    if (!failed || !document.activeElement?.closest('.xterm')) return
    ;(split ? columnOf(selectedId)?.querySelector<HTMLElement>('.term-problem-reason') : reasonRef.current)?.focus()
  }, [failed])

  // A ticket whose process comes back (Resume, after /exit or a crash) has a new pty at PTY_INITIAL_SIZE, while its
  // terminal kept the size it last reported, so fitting would see no change and send nothing (final review I3). Forget
  // that size: a terminal on screen reports its real size now; a folded or flipped-away one when it is shown.
  useEffect(
    () =>
      useUi.subscribe((s, prev) => {
        if (s.running === prev.running || s.running === null || prev.running === null) return
        for (const id of s.running) {
          const entry = prev.running.includes(id) ? undefined : entries.current.get(id)
          if (!entry) continue
          entry.size = ''
          if (liveRef.current.includes(id) && shownRef.current) fitAndReport(id, entry)
        }
      }),
    []
  )
  // The one at hand takes the keyboard too, as a first start's does. Only once the page is drawn anew: until then the button that was
  // pressed, which goes now, still has it.
  const wasRunning = useRef({ id: selectedId, running })
  useEffect(() => {
    const before = wasRunning.current
    wasRunning.current = { id: selectedId, running }
    if (selectedId === null || before.id !== selectedId || before.running !== false || running !== true) return
    if (!hasTerminal || !shown || !isChosen || !keyboardWaits(selectedId)) return
    ignoreHeldKey()
    entries.current.get(selectedId)?.term.focus()
  }, [selectedId, running])

  // Refit when the drawer or the window changes size: a layout switch, the divider, the drawer's handle. Only a terminal
  // on screen: Flip's hidden face keeps its box (visibility only), and fitting it would resize the pty for a terminal
  // nobody sees. It is fitted when it is shown, like a folded one (whose box is gone).
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let frame = 0
    let settling: ReturnType<typeof setTimeout> | undefined
    let isHeld = false
    const fitAll = (): void => {
      if (!shownRef.current) return
      for (const id of liveRef.current) {
        const entry = entries.current.get(id)
        if (entry) fitAndReport(id, entry)
      }
    }
    // Claude Code draws its whole screen again for each size, and with columns up to four of them would for every step of a drag.
    const refit = (): void => {
      cancelAnimationFrame(frame)
      clearTimeout(settling)
      if (!splitRef.current) frame = requestAnimationFrame(fitAll)
      else if (!isHeld) settling = setTimeout(fitAll, SETTLED_MS)
    }
    refitRef.current = refit
    const onDown = (e: Event): void => {
      isHeld = e.target instanceof Element && e.target.closest('.divider') !== null
    }
    const onUp = (): void => {
      if (!isHeld) return
      isHeld = false
      refit()
    }
    const measure = (): void => {
      if (splitRef.current) setBodyWidth(bodyRef.current?.getBoundingClientRect().width ?? 0)
    }
    const ro = new ResizeObserver(() => {
      measure()
      refit()
    })
    ro.observe(host)
    const onWindow = (): void => {
      setWinHeight(window.innerHeight)
      refit()
    }
    window.addEventListener('resize', onWindow)
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onUp, true)
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(settling)
      ro.disconnect()
      window.removeEventListener('resize', onWindow)
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointercancel', onUp, true)
    }
  }, [])

  // The last guard (`isAtHand`), before xterm hears of a key.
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
  const onHostFocus = (e: FocusEvent): void => {
    if (!isAtHand(e.target) && e.target instanceof HTMLElement) e.target.blur()
  }
  /** A press into a column makes it the active one, before the press gives its terminal the keyboard. */
  const onHostPress = (e: MouseEvent): void => {
    const id = paneAt(e.target)
    if (id !== null) useUi.getState().select(id)
  }

  const { over, notes } = useDropAndPaste({
    hostRef,
    bodyRef,
    ticketId: ticket && !watcher ? ticket.id : null,
    columns,
    open: shown && (!compact || expanded),
    pasteText: (id, text) => entries.current.get(id)?.term.paste(text),
    focus: () => {
      if (selectedId === null) return
      useUi.getState().select(selectedId)
      entries.current.get(selectedId)?.term.focus()
    }
  })

  // The whole drawer is styled by the theme its terminal is painted in, which is not the page's under "Keep the
  // terminal dark": the frame, the sweep's accent, the dots and the Resume button all match the terminal.
  const style = { ...(ownHeight && { height }), colorScheme: look.theme.type, ...themeVars } as CSSProperties
  const note = ticket && notes[ticket.id]
  const className = `drawer${split ? ' is-split' : ''}${(isOut ? !collapsed : expanded) ? ' is-expanded' : ''}${collapsed ? ' is-collapsed' : ''}`

  return (
    // The tour points at the terminal only while it is open: folded to its bar, the terminal counts as out of sight.
    <section className={className} style={style} aria-label={split ? 'Tickets beside each other' : 'Terminal'} tabIndex={-1} hidden={(isWhole && collapsed && !split) || hasNone} data-tour={collapsed ? undefined : 'terminal'}>
      {!compact && !collapsed && !split && layout === 'dashboard-first' && (
        <Divider
          className="drawer-handle"
          label="Resize terminal"
          isRow
          size={height}
          min={MIN_DRAWER}
          max={Math.max(MIN_DRAWER, Math.floor(winHeight * MAX_DRAWER_FRACTION))}
          onSize={setDrawerHeight}
          onReset={() => useUi.getState().resetSize('drawerHeight')}
        />
      )}
      {split || (isWhole && collapsed) ? null : isOut && ticket ? (
        <OutLine ticket={ticket} />
      ) : compact ? (
        <header className="drawer-header">
          <button type="button" className={PHONE_TOGGLE} aria-expanded={expanded} aria-controls="drawer-body" onClick={() => setExpanded(!expanded)}>
            <span>Claude Code</span>
            {key && hasTerminal && <span className="muted">{key}</span>}
            {failed && !expanded ? (
              <span className="drawer-problem">{problemInBar(problem)}</span>
            ) : (
              hasTerminal && running !== null && <span className="muted">{words}</span>
            )}
            <span className="drawer-chevron" aria-hidden="true">
              {expanded ? '▾' : '▴'}
            </span>
          </button>
          {/* Only over an open terminal: folded, nothing would show what became of the files. */}
          {expanded && ticket && !watcher && <AttachButton ticketId={ticket.id} className="term-toggle term-attach" />}
          {/* Beside the button: what is inside one is only its name, and is not announced. */}
          {failed && !expanded && (
            <span className="sr-only" role="alert">
              {problemInBar(problem)}
            </span>
          )}
        </header>
      ) : collapsed ? (
        <CollapsedBar
          ticketKey={isOnFolderPage && hasTerminal ? key : undefined}
          status={liveStatus}
          words={words}
          line={activity}
          problem={failed ? problemInBar(problem) : undefined}
          sweep={sweep}
          showRef={showRef}
          onOpen={() => setCollapsedByUser(false)}
        />
      ) : (
        <TerminalFrame ticket={hasTerminal ? ticket : undefined} attachTo={watcher ? undefined : ticket?.id} status={liveStatus} words={words} sweep={sweep} hideRef={hideRef} onHide={hideByUser} />
      )}
      {/* Always this one element in this place, whatever the header shows, so the terminals in it are never remounted. */}
      <div ref={bodyRef} className="drawer-body" id="drawer-body">
        <div ref={hostRef} className="term-host" onMouseDownCapture={onHostPress} onFocus={onHostFocus} />
        {columnTickets.map((t, i) => (
          <TicketColumn key={t.id} ticket={t} from={lines[i] ?? 0} to={lines[i + 1] ?? 1} sweeps={!reduceMotion} isOver={over === t.id} note={notes[t.id]} />
        ))}
        {px.map((x, i) => (
          <Divider
            key={i}
            className="column-divider"
            label={`Resize between ${columnTickets[i]?.key} and ${columnTickets[i + 1]?.key}`}
            at={x}
            size={x - (px[i - 1] ?? 0)}
            min={least}
            max={(px[i + 1] ?? bodyWidth) - (px[i - 1] ?? 0) - least}
            onSize={(size) => useUi.getState().setColumnEdge(i, (px[i - 1] ?? 0) + size, bodyWidth)}
            onReset={() => useUi.getState().resetColumnEdges()}
          />
        ))}
        {!split && (
          <>
            {ticket && !watcher && <TerminalCover ticket={ticket} reasonRef={reasonRef} />}
            {/* While the process is up but the ticket has not come back with its session yet, there is nothing to say. */}
            {!hasTerminal && !isOut && !starting && !failed && !(running === true && !watcher) && (
              <p className="drawer-empty">
                {watcher
                  ? 'The watcher has no terminal. Its checks are listed above.'
                  : selectedId
                    ? 'Start this ticket to open Claude Code here.'
                    : 'Select a ticket to see its Claude Code session.'}
              </p>
            )}
            {over !== null && (
              <div className="term-drop" aria-hidden="true">
                Drop to add to Claude Code
              </div>
            )}
            {/* Always there, or a screen reader would not hear what comes into it. */}
            <div className="term-note" aria-live="polite">
              {note && <span key={note.key}>{note.text}</span>}
            </div>
          </>
        )}
      </div>
      {!split && ticket && !watcher && <TerminalRing ticketId={ticket.id} />}
    </section>
  )
}
