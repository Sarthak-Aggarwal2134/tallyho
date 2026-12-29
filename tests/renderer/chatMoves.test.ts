// Random days with the chat about a change in the app and in windows of its own, and with whole tickets in windows of theirs. The rules: whatever
// was typed is in one place, a field, a card, the talk or Slack, and never lost or there twice, also after a restart of the app; and nothing is
// asked or sent without a press for it, nor anything dear without a yes.
//
// Real are the preload, the gate, who has which window, the desk, what main keeps of the unsent words, and a store of its own for each
// window. Not real are the windows of macOS, the pages' drawing, Claude Code, Slack and the disk. Nothing arrives at once: what a page sends waits
// for main, and what main sends waits for the page, each in its order. The test keeps for itself what was typed and pressed.
import { rm } from 'node:fs/promises'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { IPC, type TdApi } from '@shared/ipc'
import type { KeptReply } from '@shared/pageWords'
import type { CommentInput } from '@shared/review'
import type { SideQuestion } from '@shared/sideChat'
import { evenText, type ReplyOnWay, type ReplyRequest } from '@shared/slackReply'
import type { Ticket } from '@shared/ticket'
import { detectCapabilities } from '../../src/main/claude/capabilities'
import { registerSideIpc } from '../../src/main/side/sideIpc'
import { createSideMoves } from '../../src/main/side/sideMoves'
import { createOfTicket } from '../../src/main/windows/ofTicket'
import { gated } from '../../src/main/windows/gate'
import { createOwnPages } from '../../src/main/windows/ownPages'
import type { KeptWindow } from '../../src/main/windows/popoutFile'
import { createPopouts, type TicketWindow } from '../../src/main/windows/popouts'
import { createWindows } from '../../src/main/windows/registry'
import { registerWindowIpc } from '../../src/main/windows/windowIpc'
import { INIT, sideWorld } from '../main/sideWorld'

const SEEDS = Number(process.env['SEEDS'] ?? 40)
const FIRST = Number(process.env['FIRST'] ?? 1)
const STEPS = 170
const IDS = ['A', 'B'] as const

/** mulberry32: the same day for the same seed. */
function dice(seed: number): () => number {
  let a = seed * 0x9e3779b9
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Store = typeof import('../../src/renderer/src/dashboard/why/sideStore')
type Replies = typeof import('../../src/renderer/src/dashboard/replyStore')
type Reviews = typeof import('../../src/renderer/src/dashboard/changes/reviewStore')
type Faces = typeof import('../../src/renderer/src/popout/face')
type Own = typeof import('../../src/renderer/src/popout/ownWindow')
type Ui = typeof import('../../src/renderer/src/store')

/** Each ticket has one thread, and one comment on a line. */
const TS = { A: '1766700010.000100', B: '1766700020.000100' }
const placeOf = (id: string): { channelId: string; threadTs: string } => ({ channelId: 'C0EXAMPLE1', threadTs: TS[id as 'A'] })
const keyOf = (id: string): string => `C0EXAMPLE1/${TS[id as 'A']}`
const slackOf = (id: string): Ticket['slack'] => ({ channel: 'support', author: 'Robin', channelId: 'C0EXAMPLE1', permalink: `https://example.slack.com/archives/C0EXAMPLE1/p${TS[id as 'A'].replace('.', '')}?thread_ts=${TS[id as 'A']}&cid=C0EXAMPLE1`, threadTs: TS[id as 'A'], readAt: 1, messages: [{ ts: TS[id as 'A'], author: 'Robin', text: 'Hello' }] })
const lineOf = (id: string, text: string): CommentInput => ({ id: `${id === 'A' ? 'a' : 'b'}0000000-0000-4000-8000-000000000000`, on: 'ticket', path: 'src/a.ts', side: 'new', start: 1, end: 1, lines: ['x'], text })

interface Page {
  id: number
  slot: Slot
  /** Undefined for the app's. */
  ticketId: string | undefined
  /** With a ticket: the window of its chat, or that which holds it. */
  is: 'app' | 'chat' | 'ticket'
  isLoaded: boolean
  /** Its page stands there, and can be typed in. */
  isShown: boolean
  isGone: boolean
  listeners: Map<string, Set<(...a: unknown[]) => void>>
  toMain: Array<() => unknown>
  toPage: Array<() => void>
  ends: Array<() => void>
}
/** The modules of one window, which no other one shares. */
interface Slot {
  store: Store
  reply: Replies
  review: Reviews
  face: Faces
  own: Own
  ui: Ui
  api: TdApi
  page: Page | undefined
  isFree: boolean
}
const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
/** Calls that main has not answered yet. */
let open = 0

async function createSlot(): Promise<Slot> {
  const slot = { page: undefined, isFree: true } as unknown as Slot
  vi.resetModules()
  vi.doMock('electron', () => ({
    contextBridge: { exposeInMainWorld: (_name: string, api: TdApi) => void (slot.api = api) },
    ipcRenderer: {
      invoke: (channel: string, ...given: unknown[]) => {
        const page = slot.page!
        const args = structuredClone(given)
        // A page that is loaded again hears no answer to the one before.
        const { toPage } = page
        return new Promise((resolve, reject) =>
          page.toMain.push(() => {
            // One to Slack is answered when the day says so.
            const waits = channel === IPC.slackReplySend ? 0 : 1
            open += waits
            // At once, or a call would come after what was sent behind it.
            void new Promise((done) => done(handlers.get(channel)!({ sender: { id: page.id } }, ...args)))
              .then((v) => () => resolve(structuredClone(v)), (e: Error) => () => reject(e))
              .then((answer) => (open -= waits, toPage.push(answer)))
          })
        )
      },
      send: (channel: string, ...args: unknown[]) => {
        const page = slot.page!
        const sent = structuredClone(args)
        page.toMain.push(() => handlers.get(channel)?.({ sender: { id: page.id } }, ...sent))
      },
      on: (channel: string, cb: () => void) => void slot.page!.listeners.set(channel, (slot.page!.listeners.get(channel) ?? new Set()).add(cb)),
      removeListener: (channel: string, cb: () => void) => void slot.page?.listeners.get(channel)?.delete(cb)
    },
    webUtils: { getPathForFile: () => '' }
  }))
  await import('../../src/preload/index')
  const { setApi } = await import('../../src/renderer/src/api')
  setApi(slot.api)
  slot.store = await import('../../src/renderer/src/dashboard/why/sideStore')
  slot.reply = await import('../../src/renderer/src/dashboard/replyStore')
  slot.review = await import('../../src/renderer/src/dashboard/changes/reviewStore')
  slot.face = await import('../../src/renderer/src/popout/face')
  slot.own = await import('../../src/renderer/src/popout/ownWindow')
  slot.ui = await import('../../src/renderer/src/store')
  return slot
}
const slots: Slot[] = []
beforeAll(async () => {
  for (let i = 0; i < 14; i++) slots.push(await createSlot())
}, 60_000)

const seen = { typed: 0, out: 0, back: 0, closed: 0, crashed: 0, asked: 0, held: 0, yes: 0, refused: 0, inWindow: 0, ledThere: 0, noted: 0, movedWords: 0, typedWhileClosing: 0, busyMove: 0, reloaded: 0, whole: 0, grown: 0, faces: 0, wholeBack: 0, replies: 0, lines: 0, unsaved: 0, sent: 0, sentAndMoved: 0, movedReplies: 0, bothOut: 0, restarted: 0, afterRestart: 0 }
const tick = (): Promise<void> => new Promise((r) => setImmediate(r))

async function play(seed: number): Promise<void> {
  const next = dice(seed)
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!
  const log: string[] = []
  const say = (): string => `seed ${seed}: ${log.slice(-16).join(', ')}`
  let isRefusing = false
  handlers.clear()
  open = 0

  // --- main, which can end and begin again
  const pages: Page[] = []
  let windows = createWindows()
  let isQuitting = false
  let last = 0
  const newPage = (is: Page['is'], ticketId?: string): Page => {
    const slot = slots.find((s) => s.isFree)!
    const page: Page = { id: ++last, slot, ticketId, is, isLoaded: false, isShown: false, isGone: false, listeners: new Map(), toMain: [], toPage: [], ends: [] }
    slot.page = page
    slot.isFree = false
    fresh(slot)
    pages.push(page)
    return page
  }
  /** As a page that is loaded: what the app keeps over a restart it is given then. */
  const fresh = (slot: Slot): void => {
    localStorage.clear()
    slot.own.ownWindow.setState({ face: 'app' })
    slot.store.resetSide()
    slot.reply.resetReplies()
    slot.review.resetReviews()
    slot.ui.useUi.setState(slot.ui.useUi.getInitialState(), true)
  }
  const closing = new Map<Page, () => void>()
  const lost = new Map<Page, () => void>()
  /** Told to close, and its page has still something to say. */
  const leaving = new Set<Page>()
  const send = (page: Page, channel: string, args: unknown[]): void => {
    if (page.isGone) throw new Error('Object has been destroyed')
    const what = structuredClone(args)
    if (page.isLoaded) page.toPage.push(() => page.listeners.get(channel)?.forEach((cb) => cb({}, ...what)))
  }
  const asWindow = (page: Page): TicketWindow => ({
    id: page.id,
    isDestroyed: () => page.isGone,
    isFocused: () => false,
    canBeSeen: () => true,
    send: (channel, ...args) => send(page, channel, args),
    show: () => undefined,
    onMinimize: () => undefined,
    close: () => {
      closing.get(page)!()
      leaving.add(page)
    },
    destroy: () => goes(page),
    setOnTop: () => undefined,
    onClose: (cb) => void closing.set(page, cb),
    onLost: (cb) => void lost.set(page, cb),
    size: () => ({ width: 1, height: 1 }),
    reshape: () => undefined
  })
  /** What its page had sent by then has arrived. */
  const goes = (page: Page): void => {
    if (page.isGone) return
    while (page.toMain.length > 0) page.toMain.shift()!()
    page.isGone = true
    page.toPage = []
    // What was about to go on in it does so first, in modules that nobody uses by then.
    setImmediate(() => void (page.slot.isFree = true))
    leaving.delete(page)
    for (const end of page.ends) end()
    lost.get(page)?.()
  }
  const w = await sideWorld({ claude: async () => ({ binary: '/bin/claude', caps: isRefusing ? null : detectCapabilities('2.1.358') }), onChanged: (c) => windows.sendPart('side', c.ticketId, IPC.sideOnChanged, c), onWords: (x) => windows.sendPart('side', x.ticketId, IPC.sideOnWords, x) }, { ids: [...IDS] })
  for (const [id, t] of w.tickets) w.tickets.set(id, { ...t, source: 'slack', slack: slackOf(id) } as Ticket)
  /** What the two files have. */
  const disk: { replies: Record<string, KeptReply[]>; windows: KeptWindow[] } = { replies: {}, windows: [] }
  const ofTicket = createOfTicket({ ticket: async (id) => w.tickets.get(id), isOwnFile: async () => false, shownBy: new Map() })
  let moves!: ReturnType<typeof createSideMoves>
  let popouts!: ReturnType<typeof createPopouts>
  let ownPages!: ReturnType<typeof createOwnPages>
  const ipcMain = { handle: (c: string, f: never) => void handlers.set(c, f), on: (c: string, f: never) => void handlers.set(c, f) }
  const wire = { opened: (id: string, page: number) => moves.opened(page, id, 'ticket'), left: (id: number) => moves.left(id), began: (id: number) => void moves.began(id), gone: (id: number) => void moves.gone(id) }
  function boot(): void {
    isQuitting = false
    windows = createWindows()
    moves = createSideMoves({ tell: (id, page) => windows.page(page)?.send(IPC.sideOnWaiting, id), wasAsked: w.desk.wasAsked, isOwnPlace: ofTicket.isOwnPlace, kept: structuredClone(disk.replies), onReplies: (all) => void (disk.replies = structuredClone(all)) })
    const deps = { windows, ticket: async (id: string) => w.tickets.get(id), isQuitting: () => isQuitting, tell: () => undefined, setTimer: () => () => undefined }
    popouts = createPopouts({ ...deps, openWindow: ({ title }) => asWindow(newPage('ticket', title)), isRunning: () => true, save: (all) => void (disk.windows = structuredClone(all)), moves: wire })
    ownPages = createOwnPages({ ...deps, openWindow: ({ title }) => asWindow(newPage('chat', title.slice(0, 1))), wentAway: popouts.wentAway, moves: { ...wire, opened: (s, id) => moves.opened(id, s.ticketId) } })
    registerWindowIpc({ ipcMain, windows, popouts, ownPages })
    const ipc = gated(ipcMain, windows)
    registerSideIpc({ ipcMain: ipc, direct: ipcMain, desk, moves, show: () => undefined })
    // As ipc.ts, replies.ts and diffIpc.ts do it.
    ipc.handle(IPC.slackReplySend, (_e, ...args) => slack.send(...(args as [string, ReplyRequest])))
    ipc.handle(IPC.slackReplyGoing, () => ({ all: slack.going(), n: slack.n }))
    ipc.handle(IPC.slackReplyWay, () => ({ ok: true, how: 'send' }))
    ipc.handle(IPC.diffComment, (_e, ...args) => {
      const [id, c] = args as [string, CommentInput]
      if (isDiskFull) return { ok: false, reason: 'The disk is full.' }
      saved.set(id, c.text)
      return { ok: true }
    })
  }

  // --- what the person did
  /** Each word that was typed. */
  const typed: string[] = []
  /** What stood in a field when "Ask" was pressed there, and the questions of buttons, with how often each was pressed. */
  const pressed = new Map<string, number>()
  const saidYes = new Set<string>()
  const press = (text: string): void => void pressed.set(text, (pressed.get(text) ?? 0) + 1)
  let words = 0
  /** Main answers a call that throws with a reason, so these are kept. */
  const faults: string[] = []
  const desk = {
    ...w.desk,
    // Called at once, as main does it.
    ask: async (id: string, q: SideQuestion) => {
      if (!pressed.has(q.text)) faults.push(`"${q.text}" was not pressed`)
      const r = await w.desk.ask(id, q)
      if (r.ok) seen.asked++
      else seen.refused++
      return r
    }
  }
  /** The comments that main has saved. */
  const saved = new Map<string, string>()
  let isDiskFull = false
  /** What was typed as an answer in Slack, and as a comment on a line. */
  const typedReplies: string[] = []
  const typedLines: string[] = []
  const slack = {
    n: 0,
    arrived: [] as string[],
    waiting: [] as Array<ReplyOnWay & { end(isSent: boolean): void }>,
    going: (): ReplyOnWay[] => slack.waiting.map(({ place, how }) => ({ place, how })),
    send(ticketId: string, { place, text: typedText, how }: ReplyRequest): Promise<unknown> {
      const text = evenText(typedText)
      if (!pressed.has(text)) faults.push(`"${text}" went to Slack without a press`)
      if (slack.waiting.some((x) => x.place.threadTs === place.threadTs)) return Promise.resolve({ ok: false, reason: 'Another answer is still on its way.' })
      if (slack.arrived.includes(text)) faults.push(`"${text}" went to Slack twice`)
      return new Promise((resolve) => {
        slack.waiting.push({
          place,
          how,
          end(isSent) {
            slack.waiting = slack.waiting.filter((x) => x.place.threadTs !== place.threadTs)
            const over = { n: ++slack.n, place, text, isSent, ...(!isSent && { reason: 'Slack said no.' }) }
            if (isSent) {
              slack.arrived.push(text)
              seen.sent++
              moves.sent(over)
            }
            windows.sendAll(IPC.slackReplyOnOver, over)
            windows.sendAll(IPC.slackReplyOnGoing, slack.going())
            resolve(isSent ? { ok: true, how, ticket: w.tickets.get(ticketId) } : { ok: false, reason: 'Slack said no.' })
          }
        })
        windows.sendAll(IPC.slackReplyOnGoing, slack.going())
      })
    }
  }
  boot()
  let app = newPage('app')
  windows.setApp(asWindow(app))

  const load = (page: Page): void => {
    if (page.isGone || page.isLoaded) return
    page.isLoaded = true
    const { store, api, reply, own, face, ui } = page.slot
    /** The page of one ticket in its own window (TicketPage.tsx). */
    const mount = (id: string): Array<() => void> => [reply.listenForReplies(api), store.listenForChats(api, id), store.keepInMain(id)]
    // As pageFor.tsx: what it is for is asked first, and a window that is about to go shows nothing.
    const { toPage } = page
    const beginWith = face.listenForFace(api.popouts)
    void api.popouts.self().then((self) => {
      // It went, or was loaded again, while its answer came.
      if (page.isGone || page.toPage !== toPage) return
      if (self.is === 'app') {
        // Main reads them from the disk, and can say before that which are out.
        const read = (): void => ui.useUi.getState().setTickets([...w.tickets.values()])
        const isLate = next() < 0.4
        if (!isLate) read()
        const setOut = (out: string[], whole: string[]): void => ui.useUi.getState().setOut(out, whole)
        page.ends.push(api.popouts.onChanged(setOut), store.listenForChats(api), reply.listenForReplies(api), ...IDS.map((id) => store.watchSide(id)))
        void api.popouts.list().then(({ out, whole }) => {
          if (page.toPage !== toPage) return
          setOut(out, whole)
          if (isLate) read()
        })
      } else if (self.is === 'page') page.ends.push(store.watchSide(self.ticketId), store.keepInMain(self.ticketId))
      else if (self.is === 'small') {
        const { ticketId } = self
        beginWith(self.face)
        reply.startWithoutReplies()
        ui.useUi.getState().setTickets([w.tickets.get(ticketId)!])
        let its = own.ownWindow.getState().face === 'ticket' ? mount(ticketId) : []
        page.ends.push(
          own.ownWindow.subscribe((s, prev) => {
            if (s.face === prev.face) return
            for (const end of its) end()
            its = s.face === 'ticket' ? mount(ticketId) : []
          }),
          () => its.forEach((end) => end())
        )
      }
      page.isShown = self.is !== 'none'
    })
  }
  const alive = (): Page[] => pages.filter((p) => !p.isGone)
  const settle = async (): Promise<void> => {
    let quiet = 0
    for (let i = 0; quiet < 12; i++) {
      if (i > 5000) throw new Error(`${say()}: it never comes to rest`)
      let isMoving = open > 0
      for (const p of alive()) {
        load(p)
        while (p.toMain.length > 0) isMoving = (p.toMain.shift()!(), true)
        while (p.toPage.length > 0) isMoving = (p.toPage.shift()!(), true)
      }
      for (const p of [...leaving]) {
        window.dispatchEvent(new Event('beforeunload'))
        goes(p)
        isMoving = true
      }
      quiet = isMoving ? 0 : quiet + 1
      await tick()
    }
  }
  const now = (p: Page): ReturnType<Store['useSide']['getState']> => p.slot.store.useSide.getState()
  const kept = (p: Page): Record<string, KeptReply> => p.slot.reply.useReplies.getState().kept
  const openLine = (p: Page, id: string): string | undefined => Object.values(p.slot.review.reviews.getState().drafts[id] ?? {})[0]?.input.text
  const hasPage = (p: Page): boolean => p.is === 'ticket' && p.slot.own.ownWindow.getState().face === 'ticket'
  /** Where the page of a ticket can be seen: in the app when that does not know that it is out, and in its own window. Both for a moment. */
  const pagePlaces = (): Array<{ page: Page; id: string }> => alive().flatMap((page) => (!page.isShown ? [] : page.is === 'app' ? IDS.filter((id) => !page.slot.ui.useUi.getState().whole.includes(id)).map((id) => ({ page, id })) : hasPage(page) ? [{ page, id: page.ticketId! }] : []))
  /** The same for its chat, which stands on the page or in a window of its own. */
  const places = (): Array<{ page: Page; id: string }> => [...alive().flatMap((page) => (page.isShown && page.is === 'chat' ? [{ page, id: page.ticketId! }] : [])), ...pagePlaces().filter(({ page, id }) => !now(page).out.includes(id))]
  const own = (id: string, is?: Page['is']): Page | undefined => pick([undefined, ...alive().filter((p) => p.ticketId === id && !leaving.has(p) && (is === undefined || p.is === is))].slice(is === undefined ? 0 : 1))
  const there = (id: string, is: Page['is']): Page | undefined => alive().find((p) => p.ticketId === id && p.is === is && !leaving.has(p))

  const steps: Record<string, () => void | Promise<void>> = {
    type: () => {
      const at = pick(places())
      if (!at) return
      const word = `w${++words}.`
      const draft = now(at.page).drafts[at.id]
      typed.push(word)
      seen.typed++
      if (leaving.has(at.page)) seen.typedWhileClosing++
      at.page.slot.store.setDraft(at.id, { ...draft, text: draft?.text ? `${draft.text} ${word}` : word })
    },
    ask: () => {
      const at = pick(places())
      const text = at && now(at.page).drafts[at.id]?.text.trim()
      if (!text) return
      press(text)
      if (at.page !== app) seen.inWindow++
      void at.page.slot.store.askTyped(at.id)
    },
    button: () => {
      const at = pick(places())
      if (!at) return
      const text = `b${++words}.`
      press(text)
      void at.page.slot.store.ask(at.id, text)
    },
    // "Ask about this" on the page: here, or in the window that has the chat.
    about: () => {
      const at = pick(pagePlaces())
      if (!at || !now(at.page).chats[at.id]) return
      const text = `p${++words}.`
      press(text)
      if (now(at.page).out.includes(at.id)) {
        seen.ledThere++
        void at.page.slot.store.askInItsWindow(at.id, 'The part', text)
      } else if (at.page.slot.store.askAbout(at.id, 'The part', text) === 'noted') seen.noted++
    },
    // Whoever looks at Why / Impact in the window with the whole ticket has the chat read.
    why: () => {
      const at = pick(pagePlaces().filter((x) => x.page.is === 'ticket'))
      if (at) at.page.ends.push(at.page.slot.store.watchSide(at.id))
    },
    typeReply: () => {
      const at = pick(pagePlaces())
      if (!at || at.page.slot.reply.onWayAt(at.page.slot.reply.useReplies.getState(), placeOf(at.id))) return
      const word = `r${++words}.`
      typedReplies.push(word)
      seen.replies++
      if (disk.replies[at.id]) seen.movedReplies++
      const before = kept(at.page)[keyOf(at.id)]?.text
      at.page.slot.reply.keepReply(keyOf(at.id), { text: before ? `${before} ${word}` : word, place: placeOf(at.id), since: '' })
    },
    sendReply: () => {
      const at = pick(pagePlaces())
      const its = at && kept(at.page)[keyOf(at.id)]
      if (!its) return
      press(evenText(its.text))
      void at.page.slot.reply.send(at.id, keyOf(at.id), its, 'send')
    },
    replyOver: () => {
      const one = slack.waiting[0]
      if (!one) return
      const id = one.place.threadTs === TS.A ? 'A' : 'B'
      if (there(id, 'ticket')) seen.sentAndMoved++
      one.end(next() < 0.7)
    },
    // Main saves each letter, and what it cannot save is in the open field alone.
    typeLine: () => {
      const at = pick(pagePlaces())
      if (!at) return
      const word = `c${++words}.`
      typedLines.push(word)
      seen.lines++
      if (isDiskFull) seen.unsaved++
      const before = openLine(at.page, at.id) ?? saved.get(at.id)
      void at.page.slot.review.writeDraft(at.id, lineOf(at.id, before ? `${before} ${word}` : word))
    },
    doneLine: async () => {
      // Nobody writes in a second window and is done there while the words of the first one are on their way.
      await settle()
      const at = pick(pagePlaces())
      const text = at && openLine(at.page, at.id)
      if (text === undefined) return
      const input = lineOf(at!.id, text)
      void at!.page.slot.review.writeDraft(at!.id, input).then((ok) => ok && openLine(at!.page, at!.id) === text && at!.page.slot.review.endDraft(at!.id, input.id))
    },
    disk: () => void (isDiskFull = next() < 0.4),
    outTicket: () => {
      const id = pick(IDS)
      if (!app.isShown || app.slot.ui.useUi.getState().whole.includes(id)) return
      seen.whole++
      if (there(id, 'ticket')) seen.grown++
      if (kept(app)[keyOf(id)] || openLine(app, id) !== undefined) seen.movedWords++
      if (there(id, 'chat')) seen.bothOut++
      void app.slot.api.popouts.openTicket(id)
    },
    outTerminal: () => {
      const id = pick(IDS)
      if (app.isShown && !there(id, 'ticket')) void app.slot.api.popouts.open(id)
    },
    face: () => {
      const page = pick(alive().filter((p) => p.is === 'ticket' && p.isShown && !leaving.has(p)))
      if (!page) return
      seen.faces++
      page.slot.face.changeTo(hasPage(page) ? 'terminal' : 'ticket')
    },
    backTicket: () => {
      const id = pick(IDS)
      if (!there(id, 'ticket')) return
      seen.wholeBack++
      app.slot.api.popouts.bringBack(id)
    },
    // The quit question was answered with a yes, and somebody starts the app again.
    restart: async () => {
      if (next() < 0.7) return
      await settle()
      for (const one of [...slack.waiting]) one.end(false)
      await settle()
      await check()
      seen.restarted++
      isQuitting = true
      for (const p of alive()) {
        window.dispatchEvent(new Event('beforeunload'))
        closing.get(p)?.()
        goes(p)
      }
      const appKept = kept(app)
      // As before there were such windows: an unsent question, and a comment that could not be saved, end with the app.
      const talk = (await Promise.all(IDS.map((id) => w.desk.read(id)))).flatMap((c) => c.turns.map((t) => t.question)).join(' ').split(/\s+/)
      typed.splice(0, typed.length, ...typed.filter((word) => talk.includes(word)))
      typedLines.splice(0, typedLines.length, ...typedLines.filter((word) => [...saved.values()].join(' ').split(/\s+/).includes(word)))
      if (Object.keys(disk.replies).length > 0) seen.afterRestart++
      await tick()
      await tick()
      boot()
      await popouts.restore(structuredClone(disk.windows))
      app = newPage('app')
      app.slot.reply.useReplies.setState({ kept: appKept })
      windows.setApp(asWindow(app))
      await settle()
    },
    card: () => {
      const at = pick(places().filter((x) => now(x.page).held[x.id]))
      if (!at) return
      const q = now(at.page).held[at.id]!
      seen.held++
      if (next() < 0.7) {
        saidYes.add(q.text)
        seen.yes++
        void at.page.slot.store.sendHeld(at.id, q.id)
      } else at.page.slot.store.letHeldGo(at.id)
    },
    // From the page, wherever that is.
    out: () => {
      const at = pick(pagePlaces())
      if (!at || now(at.page).out.includes(at.id)) return
      seen.out++
      if (now(at.page).drafts[at.id] || now(at.page).held[at.id]) seen.movedWords++
      if (now(at.page).sending[at.id]) seen.busyMove++
      void at.page.slot.api.popouts.openOwnPage(at.id, 'side')
    },
    back: () => {
      const at = pick(pagePlaces().filter((x) => now(x.page).out.includes(x.id)))
      if (!at) return
      seen.back++
      at.page.slot.api.popouts.closeOwnPage(at.id, 'side')
    },
    close: () => {
      const page = own(pick(IDS))
      if (!page) return
      seen.closed++
      if (now(page).sending[page.ticketId!]) seen.busyMove++
      closing.get(page)!()
      leaving.add(page)
    },
    crash: () => {
      const page = own(pick(IDS))
      if (!page) return
      seen.crashed++
      while (page.toMain.length > 0) page.toMain.shift()!()
      page.isLoaded = page.isShown = false
      lost.get(page)!()
    },
    // ⌘R: the menu of the window has it.
    reload: async () => {
      // In a page that is loaded again nothing of the old one goes on.
      await tick()
      const page = own(pick(IDS))
      if (!page?.isShown) return
      seen.reloaded++
      while (page.toMain.length > 0) page.toMain.shift()!()
      for (const end of page.ends.splice(0)) end()
      page.toPage = []
      page.listeners.clear()
      page.isLoaded = page.isShown = false
      fresh(page.slot)
    },
    gone: () => {
      const page = [...leaving][0]
      if (!page) return
      window.dispatchEvent(new Event('beforeunload'))
      goes(page)
    },
    answer: () => {
      for (const run of w.alive()) {
        if (run.question === '') continue
        run.print(INIT)
        run.say('So.')
        run.finish()
        run.question = ''
      }
    },
    // The process that has read it ends, so that the next question is dear again.
    idle: async () => {
      await settle()
      for (const id of IDS) await w.desk.leave(id)
      await settle()
    },
    refuse: () => void (isRefusing = !isRefusing)
  }
  const often = ['type', 'type', 'type', 'type', 'ask', 'ask', 'ask', 'card', 'card', 'card', 'out', 'out', 'back', 'close', 'answer', 'answer', 'answer', 'about', 'outTicket', 'outTicket', 'outTicket', 'face', 'face', 'backTicket', 'outTerminal', 'typeReply', 'typeReply', 'typeReply', 'typeReply', 'typeLine', 'typeLine', 'typeLine', 'sendReply', 'sendReply', 'replyOver', 'replyOver', 'why']

  /** Each word once: in the talk, in a field, or on a card. */
  const check = async (): Promise<void> => {
    expect(faults, say()).toEqual([])
    // With no process there the main session has to be read, and here nobody knows how much that is.
    for (const { asked } of w.runs) if (asked[0] !== undefined) expect([...saidYes].some((text) => asked[0]!.endsWith(`\n${text}`)), `${say()}: dear, and nobody said yes: ${asked[0]}`).toBe(true)
    const chats = await Promise.all(IDS.map((id) => w.desk.read(id)))
    const turns = chats.flatMap((c) => c.turns.map((t) => t.question))
    const unsent = alive().flatMap((p) => [...Object.values(now(p).drafts).map((d) => d.text), ...Object.values(now(p).held).filter((q) => q.isTyped).map((q) => q.text)])
    const all = [...turns, ...unsent].join('\n').split(/\s+/)
    for (const word of typed) expect(all.filter((x) => x === word).length, `${say()}: "${word}"\n${JSON.stringify({ turns, unsent }, null, 1)}`).toBe(1)
    for (const text of turns) expect(turns.filter((t) => t === text).length, `${say()}: "${text}" in the talk`).toBeLessThanOrEqual(pressed.get(text) ?? 0)
    for (const text of turns.filter((t) => /^[bp]/.test(t))) expect(turns.filter((t) => t === text)).toHaveLength(1)
    // An answer is in one field or in Slack, and offered in no field once it is there.
    const fields = alive().flatMap((p) => Object.values(kept(p)).map((k) => k.text))
    const inSlack = slack.arrived.join(' ').split(/\s+/)
    for (const word of typedReplies) expect([...fields.join(' ').split(/\s+/), ...inSlack].filter((x) => x === word).length, `${say()}: "${word}"\n${JSON.stringify({ fields, slack: slack.arrived, disk: disk.replies }, null, 1)}`).toBe(1)
    for (const id of IDS) {
      const [chat, holder] = [there(id, 'chat'), there(id, 'ticket')]
      const whole = holder !== undefined && hasPage(holder)
      expect([now(app).out.includes(id), app.slot.ui.useUi.getState().whole.includes(id)], say()).toEqual([chat !== undefined || whole, whole])
      // Where nobody sees it, nothing is left.
      if (chat || whole) expect([now(app).drafts[id], now(app).held[id]], `${say()}: of ${id} in the app`).toEqual([undefined, undefined])
      if (whole) expect([kept(app)[keyOf(id)], openLine(app, id)], `${say()}: of the page of ${id} in the app`).toEqual([undefined, undefined])
      if (holder && (chat || !whole)) expect([now(holder).drafts[id], now(holder).held[id]], `${say()}: of ${id} in its own window`).toEqual([undefined, undefined])
      if (holder && !whole) expect([kept(holder), openLine(holder, id)], `${say()}: ${id}, the terminal alone`).toEqual([{}, undefined])
      // A comment is open in one window at most, and every word of it is there or saved.
      const lines = alive().flatMap((p) => openLine(p, id) ?? [])
      expect(lines.length, `${say()}: the comment on ${id}`).toBeLessThanOrEqual(1)
    }
    const all2 = [...saved.values(), ...alive().flatMap((p) => IDS.flatMap((id) => openLine(p, id) ?? []))].join(' ').split(/\s+/)
    for (const word of typedLines) expect(all2.includes(word), `${say()}: "${word}" of a comment\n${JSON.stringify({ saved: [...saved], all2 })}`).toBe(true)
  }

  load(app)
  await settle()
  for (let step = 0; step < STEPS; step++) {
    const name = pick([...Object.keys(steps), ...often])
    log.push(name)
    await steps[name]!()
    await tick()
    for (let i = 0, n = Math.floor(next() * 8); i < n; i++) {
      const page = pick(alive())
      if (next() < 0.2) load(page)
      else if (next() < 0.5) page.toMain.shift()?.()
      else page.toPage.shift()?.()
      if (next() < 0.5) await tick()
    }
    if (next() < 0.25) {
      await settle()
      await check()
    }
  }
  await settle()
  await check()
  for (const p of pages) for (const end of p.ends) end()
  await tick()
  for (const s of slots) {
    if (s.page) s.page.isGone = true
    s.isFree = true
  }
  await w.desk.stopAll()
  await rm(w.root, { recursive: true, force: true, maxRetries: 5 })
}

describe('the chat about a change, here and in windows of its own', () => {
  it(
    `whatever was typed is in one place, and nothing is asked without its press (${SEEDS} random days)`,
    async () => {
      for (let seed = FIRST; seed < FIRST + SEEDS; seed++) await play(seed)
      if (process.env['SHOW']) process.stderr.write(`${JSON.stringify(seen)}\n`)
      // Or it would prove nothing. Files are read meanwhile, so the same day can differ a little from run to run.
      for (const [kind, least] of Object.entries({ typed: 5, out: 2, back: 1, closed: 0.6, crashed: 0.3, asked: 0.5, held: 0.7, yes: 0.5, refused: 0.1, inWindow: 0.9, ledThere: 0.6, noted: 1, movedWords: 1.5, typedWhileClosing: 0.1, busyMove: 0.1, reloaded: 0.2, whole: 1, grown: 0.1, faces: 1, wholeBack: 0.3, replies: 3, lines: 2, unsaved: 0.3, sent: 0.5, sentAndMoved: 0.3, movedReplies: 0.5, bothOut: 0.1, restarted: 0.15, afterRestart: 0.05 })) expect(seen[kind as keyof typeof seen], kind).toBeGreaterThan(SEEDS * least)
    },
    600_000
  )
})
