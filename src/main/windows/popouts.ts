// The small windows: which ticket each has, whether it shows the terminal alone or all of the ticket, and how one goes out and comes back. None of
// it touches a session: a window that opens, closes or breaks only changes who holds the ticket (registry.ts).
import { IPC, MAX_OUT, type AppPart, type Face, type FaceNow, type LeadsTo, type PopoutAnswer, type WindowSelf } from '@shared/ipc'
import type { Ticket } from '@shared/ticket'
import type { Size } from './bounds'
import { PAGE_GONE } from './ownPages'
import type { KeptSizes, KeptWindow } from './popoutFile'
import type { AppWindow, Windows } from './registry'

/** The names of the windows go by these: a chat opens where the last one in that place was. */
const PLACES = Array.from({ length: MAX_OUT }, (_, i) => i + 1)
/** A page that has not asked for its ticket by then will not come any more. */
export const LOAD_MS = 10_000

export interface SmallWindow extends AppWindow {
  close(): void
  /** Without asking its page, which may be gone. */
  destroy(): void
  /** Over the windows of other apps too, but not over one that fills the screen. */
  setOnTop(isOnTop: boolean): void
  /** It is about to close, by the user or by `close()`. */
  onClose(cb: () => void): void
  /** Its page broke or could not be loaded, or the window is gone. */
  onLost(cb: () => void): void
}

/** One that holds a ticket. It has another size for each face. */
export interface TicketWindow extends SmallWindow {
  /** Without its full screen. */
  size(): Size
  /** It is about to show this. `size`: the one that it had with that face, or the first one. Without it the window stays as it is, and is only never smaller than that face can be. */
  reshape(face: Face, size?: Size | 'first'): void
}

export interface PopoutDeps {
  windows: Windows
  /** `isBehind`: at the start of the app, behind its window and without the keyboard. It has the size of the last window in that place. */
  openWindow(o: { place: number; title: string; isBehind: boolean; face: Face }): TicketWindow
  ticket(id: string): Promise<Ticket | undefined>
  /** False for one that is joined to another ticket: its page is that of the lead (joined/rowBook.ts). Absent: each has its own. */
  hasRow?(ticketId: string): boolean
  /** Its session runs or starts. */
  isRunning(ticketId: string): boolean
  /** The windows that close now do so because the app ends: nothing comes back then. */
  isQuitting(): boolean
  /** Says something about a ticket in the app's window, where every press for one comes from. */
  tell(ticketId: string, message: string): void
  /** Keeps which windows there are for the next start. */
  save(windows: KeptWindow[], sizes: KeptSizes): void
  /** What was kept of the sizes. */
  sizes?: KeptSizes
  /**
   * For the words in a window with the whole ticket, which must not go with it (side/sideMoves.ts). `began`: its page asks what it is for, also
   * when it is loaded again. `left`: it is about to close, or to show the terminal alone. `gone`: nothing more comes from its page. Not at a quit.
   */
  moves?: { opened(ticketId: string, pageId: number): void; began(pageId: number): void; left(pageId: number): void; gone(pageId: number): void }
  setTimer?(fn: () => void, ms: number): () => void
}

interface Out {
  ticketId: string
  place: number
  win: TicketWindow
  face: Face
  /** How often that has changed. */
  changes: number
  /** Without one there is no terminal to show alone. */
  hasSession: boolean
  isOnTop: boolean
  /** The user pressed for its terminal, and the page has not heard of it yet. */
  isChosen: boolean
  /** The same for a part of its page. */
  to: LeadsTo | undefined
  isReady: boolean
  stopWaiting(): void
}

export const REFUSED = {
  noSession: 'It has no session yet. Start it first.',
  ended: 'Its session has ended. Resume it first.',
  full: 'Three are out already. Bring one back first.'
}
export const BROKE = 'Its own window closed by itself. The chat is back in the app.'
export const TICKET_BROKE = 'Its own window closed by itself. The ticket is back in the app, with what you had typed.'

export function createPopouts(deps: PopoutDeps) {
  const { windows } = deps
  const setTimer = deps.setTimer ?? ((fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t) })
  const outs = new Map<string, Out>()
  /** Released, and their pages can still say something. */
  const closing = new Map<number, Out>()
  const ofPage = (page: number | undefined): Out | undefined => [...outs.values()].find((o) => o.win.id === page)
  const tellOut = (): void => windows.app()?.send(IPC.popoutsOnChanged, windows.out(), windows.whole())
  const sizes: KeptSizes = { ...deps.sizes }
  /** Asked before it changes or goes: Electron keeps one size for a place, whatever stood in it. */
  const noteSize = (place: number, face: Face, win: TicketWindow): void => void (win.isDestroyed() || (sizes[place] = { ...sizes[place], [face]: win.size() }))
  /** Of the last time, those whose ticket could not be read at this start, or whose place only a newer version has: they stay in the file. */
  let unopened: KeptWindow[] = []
  const save = (): void => {
    const now = [...outs.values()].map(({ place, ticketId, isOnTop, face }) => ({ place, ticketId, isOnTop, ...(face === 'ticket' && { face }) }))
    unopened = unopened.filter((k) => !now.some((x) => x.place === k.place || x.ticketId === k.ticketId))
    deps.save([...now, ...unopened], sizes)
  }
  const hasPlace = (place: number): boolean => PLACES.includes(place) && ![...outs.values()].some((o) => o.place === place)

  /** macOS may bring any other window to the front in the place of this one: nobody has chosen its terminal. */
  function wentAway(win: AppWindow): void {
    if (deps.isQuitting()) return
    windows.restOthers(win)
    // Nor in one whose page is still to come: the press that opened it was before this.
    for (const o of outs.values()) if (o.win.id !== win.id) o.isChosen = false
  }

  /** The ticket is the app's again, from now on. The session hears nothing of it. */
  function release(o: Out): boolean {
    if (outs.get(o.ticketId) !== o || deps.isQuitting()) return false
    outs.delete(o.ticketId)
    o.stopWaiting()
    // Behind another window of the app it goes unnoticed. With another app in front it does not: which window comes back with the app is
    // up to macOS. Nor when it is gone already, as the one that has the keyboard now may have it by that.
    const isUnnoticed = !o.win.isDestroyed() && windows.isOtherFocused(o.win)
    noteSize(o.place, o.face, o.win)
    if (!o.win.isDestroyed()) closing.set(o.win.id, o)
    windows.takeBack(o.ticketId)
    if (o.face === 'ticket') deps.moves?.left(o.win.id)
    if (!isUnnoticed) wentAway(o.win)
    tellOut()
    save()
    return true
  }
  function broke(o: Out): void {
    if (!release(o)) return
    deps.tell(o.ticketId, o.face === 'ticket' ? TICKET_BROKE : BROKE)
    if (!o.win.isDestroyed()) o.win.destroy()
  }

  /** `isChosen`: by a press for its terminal. `isBehind`: behind the app, at its start or for a press that is long over. */
  function put(t: Ticket, place: number, { face, isChosen, isBehind, isOnTop, isRestored = false }: { face: Face; isChosen: boolean; isBehind: boolean; isOnTop: boolean; isRestored?: boolean }): void {
    const win = deps.openWindow({ place, title: t.key, isBehind, face })
    const known = sizes[place]
    // It comes with the size of the last one in that place, which had the terminal alone while no other face was ever there.
    if (!known?.ticket && !known?.terminal && face === 'ticket' && !isRestored) noteSize(place, 'terminal', win)
    win.reshape(face, isRestored ? undefined : (known?.[face] ?? (face === 'ticket' || known?.ticket ? 'first' : undefined)))
    if (isOnTop) win.setOnTop(true)
    const o: Out = { ticketId: t.id, place, win, face, changes: 0, hasSession: t.sessionId !== undefined, isOnTop, isChosen, to: undefined, isReady: false, stopWaiting: setTimer(() => !o.isReady && broke(o), LOAD_MS) }
    outs.set(t.id, o)
    windows.give(t.id, win, face)
    if (face === 'ticket') deps.moves?.opened(t.id, win.id)
    win.onClose(() => void release(o))
    // A page that breaks is lost first, and its window after it.
    let isLost = false
    win.onLost(() => {
      broke(o)
      if (isLost || deps.isQuitting()) return
      isLost = true
      closing.delete(win.id)
      windows.gone(win.id)
      if (o.face === 'ticket') deps.moves?.gone(win.id)
    })
    win.onMinimize(() => wentAway(win))
    tellOut()
  }

  const faceOf = ({ face, changes }: Out): FaceNow => ({ face, n: changes })
  function setFace(o: Out, face: Face): void {
    if (o.face === face) return
    noteSize(o.place, o.face, o.win)
    o.face = face
    o.changes++
    windows.setFace(o.ticketId, face)
    o.win.reshape(face, sizes[o.place]?.[face] ?? 'first')
    if (face === 'ticket') deps.moves?.opened(o.ticketId, o.win.id)
    else {
      // Its page has said its last word about what was typed there, and goes on with the terminal alone.
      deps.moves?.left(o.win.id)
      deps.moves?.gone(o.win.id)
    }
    tellOut()
    save()
  }

  function show(ticketId: string): boolean {
    const o = outs.get(ticketId)
    if (!o || o.win.isDestroyed()) return false
    if (o.isReady) o.win.send(IPC.popoutsOnChoose)
    else o.isChosen = true
    o.win.show()
    return true
  }
  /** The window with the whole ticket comes to the front, for its page: nobody is in its terminal by that. False when the page is in the app. */
  function showPage(ticketId: string, to: LeadsTo = {}): boolean {
    const o = outs.get(ticketId)
    if (!o || o.face !== 'ticket' || o.win.isDestroyed()) return false
    windows.rest(o.win)
    // Also of a press before this one, of which its page has not heard yet.
    o.isChosen = false
    if (to.part !== undefined) {
      if (o.isReady) o.win.send(IPC.systemOnSelectTicket, ticketId, to)
      else o.to = to
    }
    o.win.show()
    return true
  }

  /** The app comes to the front with this ticket. `from`: the ticket of the window in which that was pressed, when it can have a terminal. */
  function leadToApp(from: string | undefined, ticketId: string, to?: LeadsTo): void {
    const app = windows.app()
    if (!app) return
    // That press was for no terminal there either, whatever is still on its way to that page, such as a "Show the window" just before it.
    const holder = from === undefined ? undefined : windows.holderOf(from)
    if (holder) windows.rest(holder)
    windows.rest(app)
    app.send(IPC.systemOnSelectTicket, ticketId, to)
    app.show()
  }

  /** Another ticket's row stands for it. */
  const isElsewhere = (t: Ticket): boolean => t.mergedInto !== undefined || deps.hasRow?.(t.id) === false

  return {
    /**
     * The user takes the ticket's terminal out. One that is out already comes to the front. `later`: of a press some time ago. Only when
     * they are still at that ticket, with the app in front, does the window get the keyboard: what they type now may be for something
     * else. One that is out by then stays where it is.
     */
    async open(ticketId: string, later?: { isChosen: boolean }): Promise<PopoutAnswer> {
      const refused = (reason: string): PopoutAnswer => {
        deps.tell(ticketId, reason)
        return { ok: false, reason }
      }
      const t = await deps.ticket(ticketId).catch(() => undefined)
      const app = windows.app()
      // Its page may not have heard yet that nobody is in its terminals any more.
      const isChosen = later === undefined || (later.isChosen && app?.isFocused() === true && !windows.isResting(app.id))
      // Taken out by hand meanwhile: that window is where the user wants it.
      if (later ? outs.has(ticketId) : show(ticketId)) return { ok: true }
      if (deps.isQuitting()) return { ok: false, reason: REFUSED.full }
      if (!t || t.sessionId === undefined || isElsewhere(t)) return refused(REFUSED.noSession)
      // What it left on its second screen is in the app's terminal and nowhere else.
      if (!deps.isRunning(ticketId)) return refused(REFUSED.ended)
      const place = PLACES.find(hasPlace)
      if (place === undefined) return refused(REFUSED.full)
      put(t, place, { face: 'terminal', isChosen, isBehind: !isChosen, isOnTop: false })
      save()
      return { ok: true }
    },
    /** The user takes all of the ticket out, whether it has a session or not. A window that has its terminal already grows. */
    async openTicket(ticketId: string): Promise<PopoutAnswer> {
      const refused = (reason: string): PopoutAnswer => {
        deps.tell(ticketId, reason)
        return { ok: false, reason }
      }
      const t = await deps.ticket(ticketId).catch(() => undefined)
      if (deps.isQuitting()) return { ok: false, reason: PAGE_GONE }
      if (!t || isElsewhere(t)) return refused(PAGE_GONE)
      const known = outs.get(ticketId)
      if (known && !known.win.isDestroyed()) {
        if (known.face !== 'ticket') {
          setFace(known, 'ticket')
          if (known.isReady) known.win.send(IPC.popoutsOnFace, faceOf(known))
        }
        showPage(ticketId)
        return { ok: true }
      }
      const place = PLACES.find(hasPlace)
      if (place === undefined) return refused(REFUSED.full)
      // The press was for the ticket and not for its terminal.
      put(t, place, { face: 'ticket', isChosen: false, isBehind: false, isOnTop: false })
      save()
      return { ok: true }
    },
    /** A small window shows this from now on, by a press in it. Gives what it shows by then. */
    setFace(page: number | undefined, face: Face): FaceNow | undefined {
      const o = ofPage(page)
      if (o && (face === 'ticket' || o.hasSession)) setFace(o, face)
      const late = page === undefined ? undefined : closing.get(page)
      if (!late) return o && faceOf(o)
      if (late.face !== face) {
        // The press came before the close. With the page its words go, and what is typed on one that comes until the window is gone goes back too.
        late.face = face
        late.changes++
        if (face === 'terminal') deps.moves?.gone(late.win.id)
        else {
          windows.leaves(late.win.id, late.ticketId)
          deps.moves?.opened(late.ticketId, late.win.id)
          deps.moves?.left(late.win.id)
        }
      }
      return faceOf(late)
    },
    showPage,
    /** At the start, before the app's own window: those of the last time, in their places. No session begins by that. */
    async restore(kept: readonly KeptWindow[]): Promise<void> {
      for (const k of kept) {
        if (!PLACES.includes(k.place)) {
          unopened.push(k)
          continue
        }
        const t = await deps.ticket(k.ticketId).catch(() => {
          unopened.push(k)
          return undefined
        })
        const face = k.face === 'ticket' ? 'ticket' : 'terminal'
        if (!t || isElsewhere(t) || (face === 'terminal' && t.sessionId === undefined)) continue
        if (!outs.has(t.id) && hasPlace(k.place)) put(t, k.place, { face, isChosen: false, isBehind: true, isOnTop: k.isOnTop === true, isRestored: true })
      }
      if (kept.length > 0) save()
    },
    /** The pin of a small window. It is that window's, and off in the next one. */
    setOnTop(page: number | undefined, isOnTop: boolean): void {
      const o = ofPage(page)
      if (!o) return
      o.isOnTop = isOnTop
      o.win.setOnTop(isOnTop)
      save()
    },
    /** To the front, into its terminal: for a press that is meant for that. False when the ticket is not out. */
    show,
    back(ticketId: string): void {
      const o = outs.get(ticketId)
      if (o && release(o) && !o.win.isDestroyed()) o.win.close()
    },
    /** What a page is for. It begins anew by that: nobody is in its terminal but who has just pressed for it. */
    self(page: number | undefined): WindowSelf {
      if (page !== undefined) windows.rested(page)
      if (page !== undefined && page === windows.app()?.id) return { is: 'app' }
      const o = ofPage(page)
      if (!o) return { is: 'none' }
      o.isReady = true
      o.stopWaiting()
      if (o.face === 'ticket') deps.moves?.began(o.win.id)
      const { isChosen, to } = o
      o.isChosen = false
      o.to = undefined
      return { is: 'small', ticketId: o.ticketId, face: o.face, isChosen, isOnTop: o.isOnTop, ...(to && { to }) }
    },
    /** The page of the ticket that this window is for comes to the front, where it is, and with nobody in a terminal. From the window that has the page itself it leads to what is only in the app. */
    openPage(page: number | undefined, part?: AppPart, turn?: string): void {
      const from = windows.whose(page)
      if (!from || from.is === 'app') return
      if (from.is === 'page' && showPage(from.ticketId, { ...(part !== undefined && { part }), ...(turn !== undefined && { turn }) })) return
      leadToApp(from.is === 'small' ? from.ticketId : undefined, from.ticketId, part === undefined ? undefined : { part, ...(turn !== undefined && { turn }) })
    },
    /** From the window with all of a ticket to the page of another one, in the app. Whether it may name that one, its caller has asked. */
    openOther: (from: string, ticketId: string): void => leadToApp(from, ticketId),
    /** A press elsewhere that is about no ticket, such as on the banner of a meeting: the app comes to the front, with nobody in a terminal. */
    showApp(): void {
      const app = windows.app()
      if (!app) return
      windows.rest(app)
      app.show()
    },
    wentAway,
    /** The user has looked at the small window's ticket there. */
    seen(page: number | undefined): void {
      const o = ofPage(page)
      if (o) windows.app()?.send(IPC.popoutsOnSeen, o.ticketId, o.face === 'ticket')
    },
    /**
     * One without a session has no terminal to show: it was given another folder by hand. All of the ticket is there without one too. One that
     * went into another ticket, or is joined to one, has no row any more. The first happens only while it has no session.
     */
    onTicket(t: Ticket): void {
      const o = outs.get(t.id)
      if (!o) return
      o.hasSession = t.sessionId !== undefined
      if ((!o.hasSession && o.face === 'terminal') || isElsewhere(t)) this.back(t.id)
    }
  }
}
export type Popouts = ReturnType<typeof createPopouts>
