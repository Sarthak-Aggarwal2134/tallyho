// The windows of the app: its own one, the small ones that hold one ticket each, and those that show a page of a ticket and hold nothing. A
// ticket's live terminal is in one window only, and that one alone hears its output (here) and may send it keys, sizes and files (gate.ts). A
// ticket's page is in one window too: the app's, or the small one that shows all of the ticket (`pageOf()`).
import { IPC, type Face, type OwnPage } from '@shared/ipc'
import type { AlertKind, Notice } from '@shared/alerts'

/** What is needed of a window here; index.ts makes it from Electron's. */
export interface AppWindow {
  /** Of its page: what a message from it carries. */
  readonly id: number
  isDestroyed(): boolean
  isFocused(): boolean
  /** It is on a screen: not hidden and not minimised. Electron says so too of one that lies wholly behind others. */
  canBeSeen(): boolean
  send(channel: string, ...args: unknown[]): void
  /** To the front, with the keyboard. */
  show(): void
  /** It goes into the Dock, or is about to by a key: macOS brings another window to the front then. */
  onMinimize(cb: () => void): void
}

export interface Windows {
  /** The app's own window, while it is there. */
  app(): AppWindow | undefined
  setApp(win: AppWindow): void
  /** From now on this small window holds the ticket. One window holds one ticket, and one ticket is held once. */
  give(ticketId: string, win: AppWindow, face?: Face): void
  /** What the small window of the ticket shows from now on. It holds the ticket in either case. */
  setFace(ticketId: string, face: Face): void
  /** The app's window holds it again. A window that had all of it is heard once more, for its last letters (`leavingFrom()`). */
  takeBack(ticketId: string): void
  /** The tickets that small windows hold, the first one out first. */
  out(): string[]
  /** Of these the ones whose page is there too. */
  whole(): string[]
  /** The ticket whose page has this one: itself, or the one that it is joined to. */
  rowOf(ticketId: string): string
  /** The window that shows the ticket's page: a small one with all of it, else the app's. */
  pageOf(ticketId: string): AppWindow | undefined
  /** The ticket of a window with all of it that is about to close, until it is gone. */
  leavingFrom(pageId: number | undefined): string | undefined
  /** The same for one that shows all of it only now, while it closes. */
  leaves(pageId: number, ticketId: string): void
  /** Nothing more comes from this page, and nothing is kept of it. */
  gone(pageId: number): void
  /** The window that holds the ticket: a small one, else the app's. */
  holderOf(ticketId: string): AppWindow | undefined
  /** This window shows a page of the ticket. It holds nothing, whatever the ticket. */
  addPage(win: AppWindow, page: OwnPage, ticketId: string): void
  removePage(pageId: number): void
  /** The window of a page, or the app's own one without an id, while it is there. */
  page(pageId: number | undefined): AppWindow | undefined
  /** Whose page it is: the app's, a small window's with its ticket, one that only reads, or nobody's that is known. */
  whose(pageId: number | undefined): { is: 'app' } | { is: 'small'; ticketId: string; face: Face } | { is: 'page'; page: OwnPage; ticketId: string } | undefined
  /** Before a window comes to the front without a press for its terminal: what is typed there goes nowhere until its page has let go. */
  rest(win: AppWindow, isByItself?: boolean): void
  /** All but this one, which closes or goes away: any of them can come to the front by itself now, those with a page of a ticket too. */
  restOthers(win: AppWindow): void
  /** Another one than this has the keyboard. */
  isOtherFocused(win: AppWindow): boolean
  /** The page says that nobody is in its terminal any more. `n`: which time it was asked to. Its answer to an earlier one is no word about this one. Without it the page begins anew. */
  rested(pageId: number, n?: number): void
  /** Of one that rests: another one closed or went away, and macOS may have brought it to the front. Not when a press of his led there. */
  cameByItself(pageId: number): boolean
  isResting(pageId: number): boolean
  /** The page says whether nobody can see it, as behind other windows: only it hears of that. */
  setCovered(pageId: number, isCovered: boolean): void
  /**
   * Somebody can see the window that shows this news of the ticket, when the app is in front at all: what Claude does the one that has the
   * terminal, and a Slack message (`new`) the one that has the page.
   */
  isShown(ticketId: string, kind?: AlertKind): boolean
  sendAll(channel: string, ...args: unknown[]): void
  /** All but the one of this page. */
  sendOthers(pageId: number | undefined, channel: string, ...args: unknown[]): void
  /** What is said of one ticket's page: to the app, and to the small window that shows all of the ticket, or all of the one that it is joined to. */
  sendTicket(ticketId: string, channel: string, ...args: unknown[]): void
  /** Words about a ticket, once: in the window that has its page. */
  tellPage(ticketId: string, message: string): void
  /** What is said of one part of a ticket: to these, and to the window that shows that very part. */
  sendPart(page: OwnPage, ticketId: string, channel: string, ...args: unknown[]): void
  /** One piece of a session's output. The windows that do not hold the ticket hear only that a session has begun to write. */
  output(ticketId: string, chunk: string, seq: number): void
  /** The sessions that run. One that is new has not written yet. */
  running(ids: readonly string[]): void
  /** `inFront`: somebody has the app before them. To each window, as whether it can be seen is its own. */
  notices(batch: Notice[], inFront: boolean): void
}

/** `rowOf`: the ticket whose page has this one, when it is joined to another (docs/architecture/joined.md). */
export function createWindows(rowOf: (ticketId: string) => string = (id) => id): Windows {
  let app: AppWindow | undefined
  const small = new Map<string, { win: AppWindow; face: Face }>()
  const leaving = new Map<number, string>()
  const pages = new Map<number, { win: AppWindow; page: OwnPage; ticketId: string }>()
  /** By page, which time it was asked last to let go, and whether one of the times since its answer was for another window that went. */
  const resting = new Map<number, { n: number; isByItself: boolean }>()
  let asked = 0
  const covered = new Set<number>()
  let alive = new Set<string>()
  const hasBegun = new Set<string>()

  /** Those that can have a terminal. */
  const all = (): AppWindow[] => [...(app ? [app] : []), ...[...small.values()].map((x) => x.win)].filter((w) => !w.isDestroyed())
  const withPages = (): AppWindow[] => [...all(), ...[...pages.values()].map((p) => p.win).filter((w) => !w.isDestroyed())]
  const rest = (win: AppWindow, isByItself = false): void => {
    if (win.isDestroyed()) return
    resting.set(win.id, { n: ++asked, isByItself: isByItself || resting.get(win.id)?.isByItself === true })
    win.send(IPC.popoutsOnRest, asked, isByItself)
  }
  // One with the keyboard is in front, whatever its page has said last.
  const isSeen = (win: AppWindow): boolean => win.isFocused() || (win.canBeSeen() && !covered.has(win.id))

  const windows: Windows = {
    app: () => (app?.isDestroyed() ? undefined : app),
    setApp: (win) => void (app = win),
    give: (ticketId, win, face = 'terminal') => void small.set(ticketId, { win, face }),
    setFace(ticketId, face) {
      const its = small.get(ticketId)
      if (its) its.face = face
    },
    takeBack(ticketId) {
      const its = small.get(ticketId)
      if (its?.face === 'ticket') leaving.set(its.win.id, ticketId)
      small.delete(ticketId)
    },
    rowOf,
    out: () => [...small.keys()],
    whole: () => [...small].flatMap(([ticketId, { face }]) => (face === 'ticket' ? [ticketId] : [])),
    pageOf(ticketId) {
      const its = small.get(ticketId)
      return its?.face === 'ticket' ? its.win : windows.app()
    },
    leavingFrom: (pageId) => (pageId === undefined ? undefined : leaving.get(pageId)),
    leaves: (pageId, ticketId) => void leaving.set(pageId, ticketId),
    gone: (pageId) => [leaving, resting, covered].forEach((all) => all.delete(pageId)),
    addPage: (win, page, ticketId) => void pages.set(win.id, { win, page, ticketId }),
    removePage: (pageId) => void pages.delete(pageId),
    page(pageId) {
      const win = pageId === undefined ? windows.app() : (pages.get(pageId)?.win ?? [...small.values()].find((x) => x.win.id === pageId)?.win)
      return win?.isDestroyed() ? undefined : win
    },
    // One that is gone and was not taken back holds it still: until then nothing is typed there.
    holderOf: (ticketId) => small.get(ticketId)?.win ?? windows.app(),
    whose(pageId) {
      if (pageId === undefined) return undefined
      if (pageId === windows.app()?.id) return { is: 'app' }
      for (const [ticketId, { win, face }] of small) if (win.id === pageId && !win.isDestroyed()) return { is: 'small', ticketId, face }
      const own = pages.get(pageId)
      return own && !own.win.isDestroyed() ? { is: 'page', page: own.page, ticketId: own.ticketId } : undefined
    },
    rest,
    restOthers: (win) => withPages().forEach((w) => w.id !== win.id && rest(w, true)),
    isOtherFocused: (win) => withPages().some((w) => w.id !== win.id && w.isFocused()),
    rested(pageId, n) {
      if (n === undefined || resting.get(pageId)?.n === n) resting.delete(pageId)
    },
    isResting: (pageId) => resting.has(pageId),
    cameByItself: (pageId) => resting.get(pageId)?.isByItself === true,
    setCovered(pageId, isCovered) {
      if (isCovered) covered.add(pageId)
      else covered.delete(pageId)
    },
    isShown(ticketId, kind) {
      const win = kind === 'new' ? windows.pageOf(ticketId) : windows.holderOf(ticketId)
      return win !== undefined && !win.isDestroyed() && isSeen(win)
    },
    sendAll: (channel, ...args) => withPages().forEach((w) => w.send(channel, ...args)),
    sendOthers: (pageId, channel, ...args) => withPages().forEach((w) => w.id !== pageId && w.send(channel, ...args)),
    sendTicket(ticketId, channel, ...args) {
      windows.app()?.send(channel, ...args)
      const its = small.get(rowOf(ticketId))
      if (its?.face === 'ticket' && !its.win.isDestroyed()) its.win.send(channel, ...args)
    },
    tellPage: (ticketId, message) => windows.pageOf(ticketId)?.send(IPC.systemOnNotice, ticketId, message),
    sendPart(page, ticketId, channel, ...args) {
      windows.sendTicket(ticketId, channel, ...args)
      for (const p of pages.values()) if (p.page === page && p.ticketId === ticketId && !p.win.isDestroyed()) p.win.send(channel, ...args)
    },
    output(ticketId, chunk, seq) {
      const holder = windows.holderOf(ticketId)
      if (holder && !holder.isDestroyed()) holder.send(IPC.terminalOnData, ticketId, chunk, seq)
      if (hasBegun.has(ticketId)) return
      hasBegun.add(ticketId)
      for (const w of all()) if (w.id !== holder?.id) w.send(IPC.terminalOnBegun, ticketId)
    },
    running(ids) {
      for (const id of ids) if (!alive.has(id)) hasBegun.delete(id)
      alive = new Set(ids)
    },
    notices: (batch, inFront) => all().forEach((w) => w.send(IPC.systemOnNotices, batch, inFront && isSeen(w)))
  }
  return windows
}
