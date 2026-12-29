// What was typed and not sent, while a page goes into a window of its own and back: in the chat beside Why / Impact, which has a window of its
// own or goes along with the whole ticket, and on the ticket's page (pageWords.ts). Each window has its own fields, and one can break or close at
// any time, so main has a copy of what such a window has, and hands on what waits. It asks and sends nothing: a question goes only by a window's
// own way, which looks at what it costs (sideStore.ts in the window).
import { hasWords, LAST_SENT, withoutSent, type KeptReply, type PageWords, type SentReply } from '@shared/pageWords'
import type { ForChat, KeptUnsent, Unsent } from '@shared/sideChat'
import { textKey, type ReplyPlace } from '@shared/slackReply'

export interface SideMovesDeps {
  /** Something of this ticket waits: for this window, or for the app's (undefined). */
  tell(ticketId: string, pageId: number | undefined): void
  /** Whether the desk has this question. One that it still looks at is waited for. */
  wasAsked(ticketId: string, questionId: string): Promise<boolean>
  /** Whether this conversation or thread in Slack is one of the ticket's: a window's word for it is not enough (windows/ofTicket.ts). */
  isOwnPlace(ticketId: string, place: ReplyPlace): Promise<boolean>
  /** Answers for Slack that were in such a window, or on their way back, when the app ended (unsentFile.ts). The app itself keeps its own. */
  kept?: Record<string, KeptReply[]>
  /** All of these as they are now, by ticket, whenever that changes. */
  onReplies?(all: Record<string, KeptReply[]>): void
}

/** What a window says of its page. */
interface Said {
  taken: number
  page: PageWords
}
interface Own {
  ticketId: string
  /**
   * The conversations that its answers may name. Each is looked up once, at the first letter: the thread can go to another ticket while he
   * writes, and what he wrote stays his. What main itself has given to the window needs no look.
   */
  places: Set<string>
  /** Its last word, while that look is on its way. */
  said?: (Said & { look: Promise<void> }) | undefined
  /** The window of the chat alone, or of the whole ticket. Where both are there, the chat is in its own. */
  is: 'chat' | 'ticket'
  waiting: ForChat[]
  kept?: KeptUnsent | undefined
  /** It is about to close: nothing new goes there. */
  isLeaving: boolean
}

export function createSideMoves({ tell, wasAsked, isOwnPlace, kept: fromFile = {}, onReplies }: SideMovesDeps) {
  /** The windows that have words, by page. */
  const own = new Map<number, Own>()
  const forApp = new Map<string, ForChat[]>()
  let n = 0
  for (const [id, replies] of Object.entries(fromFile)) forApp.set(id, [{ text: '', n: ++n, page: { replies, lines: [] } }])
  let sent: SentReply[] = []

  function changed(): void {
    if (!onReplies) return
    const all: Record<string, KeptReply[]> = {}
    const add = (id: string, ...pages: Array<PageWords | undefined>): void => {
      const replies = pages.flatMap((p) => p?.replies ?? [])
      if (replies.length > 0) all[id] = [...(all[id] ?? []), ...replies]
    }
    for (const [id, waiting] of forApp) add(id, ...waiting.map((w) => w.page))
    for (const o of own.values()) add(o.ticketId, ...o.waiting.map((w) => w.page), o.kept?.page)
    onReplies(all)
  }
  const unsentOf = (page: PageWords | undefined): PageWords | undefined => page && withoutSent(page, sent)
  /** The looks that are on their way, for a quit. */
  const looks = new Set<Promise<void>>()
  async function lookAt(o: Own, page: PageWords): Promise<void> {
    for (const { place } of page.replies) if (!o.places.has(textKey(place)) && (await isOwnPlace(o.ticketId, place).catch(() => false))) o.places.add(textKey(place))
  }
  /** Only the answers that are for its own ticket. */
  const ownOf = (o: Own, page: PageWords): PageWords => ({ ...page, replies: page.replies.filter((r) => o.places.has(textKey(r.place))) })
  const withoutTaken = (o: Own, taken: number): ForChat[] => o.waiting.filter((w) => w.page === undefined || w.n > taken)
  function toOwn(o: Own, item: ForChat): void {
    for (const { place } of item.page?.replies ?? []) o.places.add(textKey(place))
    o.waiting.push(item)
  }

  function during(what: Promise<void>): Promise<void> {
    const look = what.finally(() => looks.delete(look))
    looks.add(look)
    return look
  }

  /** The window that has these words of the ticket now; undefined for the app. */
  const homeOf = (ticketId: string, isPage: boolean): [number, Own] | undefined => {
    const its = [...own].filter(([, o]) => o.ticketId === ticketId && !o.isLeaving)
    return (isPage ? undefined : its.find(([, o]) => o.is === 'chat')) ?? its.find(([, o]) => o.is === 'ticket')
  }
  function put(ticketId: string, isPage: boolean, what: Omit<ForChat, 'n'>): void {
    const item = { ...what, n: ++n }
    const to = homeOf(ticketId, isPage)
    if (to) toOwn(to[1], item)
    else forApp.set(ticketId, [...(forApp.get(ticketId) ?? []), item])
    changed()
    tell(ticketId, to?.[0])
  }
  /** To whoever has the chat now, and the words of the page to whoever has that. `from`: the page that gives them. */
  function give(ticketId: string, { page: given, ...chat }: Omit<ForChat, 'n'>, from?: number): void {
    // It hands on all that it has of the chat, and can be gone before it has said that it has nothing more. What it has of its page main has by then.
    const giver = from === undefined ? undefined : own.get(from)
    const page = giver ? undefined : given
    if (giver?.kept && page === undefined && chat.question === undefined) giver.kept = { taken: giver.kept.taken, questions: [], ...(giver.kept.page && { page: giver.kept.page }) }
    const words = unsentOf(page)
    if (hasWords(words)) put(ticketId, true, { text: '', page: words })
    if (chat.text !== '' || chat.about !== undefined || chat.question !== undefined) put(ticketId, false, chat)
  }

  /** What a page had, without what the desk has by now. The words of the page at once: until they are given they would be in no file. */
  async function giveBack(ticketId: string, kept: KeptUnsent | undefined): Promise<void> {
    if (kept?.page) give(ticketId, { text: '', page: kept.page })
    const words: Unsent[] = []
    for (const { id, text, about } of kept?.questions ?? []) if (!(await wasAsked(ticketId, id))) words.push({ text, ...(about !== undefined && { about }) })
    if (kept?.draft) words.push(kept.draft)
    for (const w of words) give(ticketId, w)
  }

  /** All that a page had last, also what main has not looked at yet. It has nothing any more. */
  function handBack(o: Own): Promise<void> {
    const { said, kept } = o
    o.said = o.kept = undefined
    if (!said) return giveBack(o.ticketId, kept)
    o.waiting = withoutTaken(o, said.taken)
    let back: Promise<void> | undefined
    const given = said.look.then(() => void (back = giveBack(o.ticketId, { taken: said.taken, questions: [], ...kept, page: ownOf(o, said.page) })))
    return during(given).then(() => back)
  }

  return {
    give,
    opened(pageId: number, ticketId: string, is: Own['is'] = 'chat'): void {
      const o: Own = { ticketId, places: new Set(), is, waiting: [], isLeaving: false }
      own.set(pageId, o)
      const waiting = is === 'ticket' ? forApp.get(ticketId) : undefined
      if (!waiting) return
      // The app has not taken it yet, and shows this page no more.
      forApp.delete(ticketId)
      for (const item of waiting) toOwn(o, item)
      tell(ticketId, pageId)
    },
    left(pageId: number): void {
      const o = own.get(pageId)
      if (o) o.isLeaving = true
    },
    /** Its page begins, perhaps not for the first time: loaded again it has nothing any more, and finds it here. */
    async began(pageId: number): Promise<void> {
      const o = own.get(pageId)
      if (o) await handBack(o)
    },
    /** Its last word was said. What it had goes to whoever has it now. */
    async gone(pageId: number): Promise<void> {
      const o = own.get(pageId)
      if (!o) return
      own.delete(pageId)
      const back = handBack(o)
      for (const { page } of o.waiting) if (page) give(o.ticketId, { text: '', page })
      await back
      // A press that was not asked there is asked nowhere: that was for a window which is gone.
      for (const { text, about, page } of o.waiting) if (!page) give(o.ticketId, { text, ...(about !== undefined && { about }) })
    },
    /** A window of its own says later that it has them (`keep()`), and until then they wait here too. The app has them by this. */
    take(pageId: number | undefined, ticketId: string): ForChat[] {
      const o = pageId === undefined ? undefined : own.get(pageId)
      if (o) return o.ticketId === ticketId ? o.waiting : []
      const waiting = forApp.get(ticketId) ?? []
      if (forApp.delete(ticketId)) changed()
      return waiting
    },
    /** The tickets of which something waits for the app. */
    waiting: (): string[] => [...forApp.keys()],
    /** What a window has unsent of the chat. Only of one that has words, also while that closes. */
    keep(pageId: number | undefined, chat: Omit<KeptUnsent, 'page'>): void {
      const o = pageId === undefined ? undefined : own.get(pageId)
      if (!o) return
      const { page } = o.kept ?? {}
      o.kept = { taken: chat.taken, ...(chat.draft && { draft: chat.draft }), questions: chat.questions, ...(page && { page }) }
      o.waiting = o.waiting.filter((w) => w.page !== undefined || w.n > chat.taken)
    },
    /** The same of the ticket's page. */
    keepPage(pageId: number | undefined, said: Said): void {
      const o = pageId === undefined ? undefined : own.get(pageId)
      if (o?.is !== 'ticket') return
      const has = (): void => {
        o.said = undefined
        o.kept = { taken: said.taken, questions: [], ...o.kept, page: unsentOf(ownOf(o, said.page))! }
        o.waiting = withoutTaken(o, said.taken)
        changed()
      }
      if (said.page.replies.every((r) => o.places.has(textKey(r.place)))) return has()
      const last = (o.said = { ...said, look: lookAt(o, said.page) })
      // It may have said more since, or be gone.
      void during(last.look.then(() => void (o.said === last && has())))
    },
    /** For a quit: settles when each answer that was typed has been looked at. Undefined when they are. */
    looking: (): Promise<void> | undefined => (looks.size === 0 ? undefined : Promise.all(looks).then(() => undefined)),
    /** This answer is in Slack: it is no unsent word any more, in whichever window or on whichever way it is. */
    sent(over: SentReply): void {
      sent = [...sent, over].slice(-LAST_SENT)
      const without = (all: ForChat[]): ForChat[] => all.map((w) => (w.page ? { ...w, page: unsentOf(w.page)! } : w))
      for (const [id, waiting] of forApp) forApp.set(id, without(waiting))
      for (const o of own.values()) {
        o.waiting = without(o.waiting)
        if (o.kept?.page) o.kept = { ...o.kept, page: unsentOf(o.kept.page)! }
      }
      changed()
    }
  }
}
export type SideMoves = ReturnType<typeof createSideMoves>
