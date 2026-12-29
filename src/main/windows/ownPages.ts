// The windows that show one part of a ticket: its graph, only to read, or the chat about its change. None of them holds a ticket's terminal
// (popouts.ts), so they take none of its places, and a ticket can have all of them. What each kind may ask for stands in gate.ts.
import { IPC, MAX_OWN_PAGES, type BoardSpot, type OwnPage, type OwnPageOut, type PopoutAnswer, type WindowSelf } from '@shared/ipc'
import type { Ticket } from '@shared/ticket'
import { LOAD_MS, type SmallWindow } from './popouts'
import type { AppWindow, Windows } from './registry'

const PLACES = Array.from({ length: MAX_OWN_PAGES }, (_, i) => i + 1)

export interface OwnPageDeps {
  windows: Windows
  /** Electron keeps size and place under the name, which goes by the kind and the place. The title also names the kind: the ticket's chat can be out beside it. */
  openWindow(o: { page: OwnPage; place: number; title: string }): SmallWindow
  ticket(id: string): Promise<Ticket | undefined>
  /** False for one that is joined to another ticket: its page is that of the lead (joined/rowBook.ts). Absent: each has its own. */
  hasRow?(ticketId: string): boolean
  isQuitting(): boolean
  /** Says something about a ticket on its page, in whichever window that is: every press for one of these comes from there. */
  tell(ticketId: string, message: string): void
  /** It closed or went into the Dock in front: macOS brings another window there, and nobody has chosen the terminal in that one. */
  wentAway(win: AppWindow): void
  /**
   * For what a kind has in its window that must not go with it (side/sideMoves.ts). `began`: its page asks what it is for, also when it is loaded
   * again. `left`: it is about to close. `gone`: nothing more comes from its page.
   */
  moves?: { opened(s: OwnPageOut, pageId: number): void; began(pageId: number): void; left(pageId: number): void; gone(pageId: number): void }
  setTimer?(fn: () => void, ms: number): () => void
}

interface Shown {
  ticketId: string
  page: OwnPage
  place: number
  win: SmallWindow
  isOnTop: boolean
  /** Of a board: where the last press led to. */
  spot?: BoardSpot
  stopWaiting(): void
}

/** What a kind is called in a sentence. */
const NAMES: Record<OwnPage, { one: string; broke: string }> = {
  graph: { one: 'graph', broke: 'You can open it again.' },
  board: { one: 'board', broke: 'You can open it again.' },
  side: { one: 'chat about the change', broke: 'The chat is back on the page of the ticket, with what you had typed.' }
}
export const FULL = 'Three windows with a board, a graph or a chat about a change are open already. Close one first.'
export const PAGE_GONE = 'This ticket cannot be shown now.'

export function createOwnPages(deps: OwnPageDeps) {
  const { windows } = deps
  const setTimer = deps.setTimer ?? ((fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t) })
  const shown = new Set<Shown>()
  const find = (ticketId: string, page: OwnPage): Shown | undefined => [...shown].find((s) => s.ticketId === ticketId && s.page === page)
  const list = (): OwnPageOut[] => [...shown].map(({ ticketId, page }) => ({ ticketId, page }))
  /** Also to the small windows: with the whole ticket a tab there says where its chat is. One with the terminal alone can be about to show it. */
  const tellShown = (): void => {
    windows.app()?.send(IPC.popoutsOnOwnPages, list())
    for (const id of windows.out()) {
      const win = windows.holderOf(id)
      if (win && !win.isDestroyed()) win.send(IPC.popoutsOnOwnPages, list())
    }
  }
  const ofPage = (id: number | undefined): Shown | undefined => [...shown].find((s) => s.win.id === id)

  function release(s: Shown): boolean {
    if (!shown.has(s) || deps.isQuitting()) return false
    shown.delete(s)
    s.stopWaiting()
    // As with a small window (popouts.ts): only behind another window of the app does its close go unnoticed.
    const isUnnoticed = !s.win.isDestroyed() && windows.isOtherFocused(s.win)
    windows.removePage(s.win.id)
    deps.moves?.left(s.win.id)
    if (!isUnnoticed) deps.wentAway(s.win)
    tellShown()
    return true
  }
  function close(s: Shown): void {
    if (release(s) && !s.win.isDestroyed()) s.win.close()
  }
  function broke(s: Shown): void {
    if (!release(s)) return
    deps.tell(s.ticketId, `The window of its ${NAMES[s.page].one} closed by itself. ${NAMES[s.page].broke}`)
    if (!s.win.isDestroyed()) s.win.destroy()
  }

  /** Another ticket's row stands for it. */
  const isElsewhere = (t: Ticket): boolean => t.mergedInto !== undefined || deps.hasRow?.(t.id) === false

  return {
    /** A press of the user where the ticket's page is. One for each ticket and kind: a second press brings it to the front. */
    async open(ticketId: string, page: OwnPage, spot?: BoardSpot): Promise<PopoutAnswer> {
      const refused = (reason: string): PopoutAnswer => {
        deps.tell(ticketId, reason)
        return { ok: false, reason }
      }
      const t = await deps.ticket(ticketId).catch(() => undefined)
      const known = find(ticketId, page)
      if (known && !known.win.isDestroyed()) {
        if (spot) {
          known.spot = spot
          known.win.send(IPC.popoutsOnSpot, spot)
        }
        known.win.show()
        return { ok: true }
      }
      if (deps.isQuitting()) return { ok: false, reason: PAGE_GONE }
      if (!t || isElsewhere(t)) return refused(PAGE_GONE)
      const place = PLACES.find((n) => ![...shown].some((s) => s.place === n))
      if (place === undefined) return refused(FULL)
      const win = deps.openWindow({ page, place, title: `${t.key} ${NAMES[page].one}` })
      const s: Shown = { ticketId, page, place, win, isOnTop: false, ...(spot && { spot }), stopWaiting: setTimer(() => broke(s), LOAD_MS) }
      shown.add(s)
      windows.addPage(win, page, ticketId)
      deps.moves?.opened({ ticketId, page }, win.id)
      win.onClose(() => void release(s))
      win.onLost(() => {
        broke(s)
        windows.gone(win.id)
        if (!deps.isQuitting()) deps.moves?.gone(win.id)
      })
      win.onMinimize(() => deps.wentAway(win))
      tellShown()
      return { ok: true }
    },
    list,
    show: (ticketId: string, page: OwnPage): void => find(ticketId, page)?.win.show(),
    /** A press of the user: "Bring it back". */
    close(ticketId: string, page: OwnPage): void {
      const s = find(ticketId, page)
      if (s) close(s)
    },
    /** What a page is for, when it is one of these. */
    self(id: number | undefined): WindowSelf | undefined {
      const s = ofPage(id)
      if (!s) return undefined
      s.stopWaiting()
      windows.rested(s.win.id)
      deps.moves?.began(s.win.id)
      return { is: 'page', page: s.page, ticketId: s.ticketId, isOnTop: s.isOnTop, ...(s.spot && { spot: s.spot }) }
    },
    setOnTop(id: number | undefined, isOnTop: boolean): void {
      const s = ofPage(id)
      if (!s) return
      s.isOnTop = isOnTop
      s.win.setOnTop(isOnTop)
    },
    /** One that went into another ticket, or is joined to one, has no row any more, so there is nothing left to show. */
    onTicket(t: Ticket): void {
      if (!isElsewhere(t)) return
      for (const s of [...shown]) if (s.ticketId === t.id) close(s)
    }
  }
}
export type OwnPages = ReturnType<typeof createOwnPages>
