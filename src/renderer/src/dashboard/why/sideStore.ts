// What the window knows of the sub-session beside Why / Impact, by ticket: what was said, the question that is being written, and one that
// waits for a yes. It lives as long as the window, so that nothing written is lost when another tab is opened. Main decides everything else.
import { create } from 'zustand'
import type { TdApi } from '@shared/ipc'
import { DEAR_TOKENS, MAX_QUESTION_CHARS, type KeptUnsent, type SideChat, type SideResult, type SideTurn, type Unsent } from '@shared/sideChat'
import { errorMessage, getApi } from '../../api'
import { ownWindow } from '../../popout/ownWindow'
import { useUi } from '../../store'
import { forgetPage, onWordsHere, putOnPage, takeFromPage, wordsHere } from '../pageWords'

const CLOSED = 'td.whyChat'

interface Draft extends Omit<Unsent, 'about'> {
  /** The part of the page that it is about, as it is headed there. */
  about?: string | undefined
}
/** A question on its way. */
export interface Question extends Draft {
  /** Main never answers the same one twice. */
  id: string
  /** It comes from the field, and goes back there when it is not asked. That of a button does not. */
  isTyped: boolean
}
export interface Held extends Question {
  /** What has to be read of the main session before the answer. Undefined: nobody knows, so it can be a lot. */
  tokens: number | undefined
}
interface SideStore {
  chats: Record<string, SideChat>
  /** Why a chat could not be read. */
  unread: Record<string, string>
  drafts: Record<string, Draft>
  held: Record<string, Held>
  /** Pressed, and main has not said yet that it takes it. It stands nowhere else meanwhile. */
  sending: Record<string, Question>
  /** Why the last press came to nothing. */
  problems: Record<string, string>
  /** The same for "Hand this to the main session", by turn. */
  handProblems: Record<string, string>
  /** For all tickets, until it is opened again. */
  isClosed: boolean
  /** The tickets whose chat is in another window: one of its own, or the one with the whole ticket. */
  out: string[]
  /** In the app's window: the tickets whose page is in a window of its own. */
  whole: string[]
  /** In the app's window: the turn whose words somebody wants to hand over from there. `n`: which press there it was. `isSeen`: he has been taken to it. `isDone`: that is over. */
  led: { ticketId: string; turnId: string; n: number; isSeen?: boolean; isDone?: boolean } | undefined
  /** How many questions that were pressed in the app have come into this window. */
  arrived: number
  /** Up to which `n` this window has what waited for it, by ticket. */
  taken: Record<string, number>
}

function wasClosed(): boolean {
  try {
    return localStorage.getItem(CLOSED) === 'closed'
  } catch {
    return false
  }
}
const fresh = (): SideStore => ({ chats: {}, unread: {}, drafts: {}, held: {}, sending: {}, problems: {}, handProblems: {}, isClosed: wasClosed(), out: [], whole: [], led: undefined, arrived: 0, taken: {} })
export const useSide = create<SideStore>()(fresh)
/** One after the other: what is taken twice at once would be there twice. */
let taking: Promise<void> = Promise.resolve()
/** Goes up when all of it is forgotten: what was asked of main before that is for nobody any more. */
let age = 0
export const resetSide = (): void => {
  age++
  taking = Promise.resolve()
  useSide.setState(fresh(), true)
}

type ByKey = 'chats' | 'unread' | 'drafts' | 'held' | 'sending' | 'problems' | 'handProblems'
/** Undefined takes the entry away. */
function put<K extends ByKey>(what: K, id: string, value: SideStore[K][string] | undefined): void {
  useSide.setState((s) => {
    const next: Record<string, unknown> = { ...s[what] }
    if (value === undefined) delete next[id]
    else next[id] = value
    return { [what]: next } as Partial<SideStore>
  })
}

export const setDraft = (ticketId: string, draft: Draft | undefined): void => put('drafts', ticketId, draft && (draft.text !== '' || draft.about !== undefined) ? draft : undefined)

export function setClosed(isClosed: boolean): void {
  useSide.setState({ isClosed })
  try {
    if (isClosed) localStorage.setItem(CLOSED, 'closed')
    else localStorage.removeItem(CLOSED)
  } catch {
    // It holds for this window then.
  }
}

export const isAtWork = (t: SideTurn | undefined): boolean => t?.state === 'waiting' || t?.state === 'answering'
/** One question at a time: an answer is on its way, or main has not said yet whether it takes the question. */
export const selectBusy = (s: SideStore, id: string): boolean => id in s.sending || (s.chats[id]?.turns.some(isAtWork) ?? false)

/** What the chat of a ticket was last taken from, by when that began. What began before it is older, whenever it arrives. */
const newest = new Map<string, number>()
let clock = 0

/** Reads the chat of a ticket: how it is by then, or undefined when it could not be read. Asks nothing and spends nothing. */
export async function readSide(ticketId: string): Promise<SideChat | undefined> {
  const began = ++clock
  const isNews = (): boolean => {
    if ((newest.get(ticketId) ?? 0) > began) return false
    newest.set(ticketId, began)
    return true
  }
  try {
    const chat = await getApi().side.read(ticketId)
    if (!isNews()) return useSide.getState().chats[ticketId]
    put('unread', ticketId, undefined)
    put('chats', ticketId, chat)
    return chat
  } catch (err) {
    if (isNews()) put('unread', ticketId, errorMessage(err))
    return undefined
  }
}

/** Reads the chat of a ticket and hears of it from then on. Gives the end of listening. */
export function watchSide(ticketId: string): () => void {
  const { side } = getApi()
  const ends = [
    side.onChanged((chat) => {
      newest.set(chat.ticketId, ++clock)
      put('unread', chat.ticketId, undefined)
      put('chats', chat.ticketId, chat)
    }),
    side.onWords(({ ticketId: id, turnId, answer }) => {
      const chat = useSide.getState().chats[id]
      const turn = chat?.turns.find((t) => t.id === turnId)
      // Words that were on their way when the answer ended, or that others have passed, say nothing new.
      if (!chat || !turn || !isAtWork(turn) || answer.length < turn.answer.length) return
      put('chats', id, { ...chat, turns: chat.turns.map((t) => (t === turn ? { ...t, answer, state: 'answering' } : t)) })
    })
  ]
  void readSide(ticketId)
  void takeWaiting(ticketId)
  return () => {
    for (const end of ends) end()
  }
}

/** None of main's calls rejects; the way there can. */
const outcome = (call: Promise<SideResult>): Promise<SideResult> => call.catch((err: unknown) => ({ ok: false, reason: errorMessage(err) }))

/** Not asked: his own words are back in the field, before what he has written since. */
function giveBack(ticketId: string, q: Question): void {
  if (q.isTyped) toField(ticketId, q)
}
function toField(ticketId: string, q: Draft): void {
  const draft = useSide.getState().drafts[ticketId]
  setDraft(ticketId, { text: !draft?.text.trim() ? q.text : q.text === '' ? draft.text : `${q.text}\n${draft.text}`, about: draft?.about ?? q.about })
}

/** What the next question has to read is so much that he is asked first. Also when nobody knows how much it is. */
function isDear({ toRead, knowsUntil }: SideChat): boolean {
  return toRead ? toRead.isCold && toRead.tokens >= DEAR_TOKENS : knowsUntil === undefined
}

const canGo = (s: SideStore, ticketId: string, text: string): boolean => {
  const chat = s.chats[ticketId]
  return text !== '' && text.length <= MAX_QUESTION_CHARS && chat !== undefined && !chat.cannot && !selectBusy(s, ticketId)
}

/**
 * The one way of every question. What it costs changes by itself, with time and with the model, so that is looked at right before, and a
 * dear question is held until the user says yes to it. Only `sendHeld()` goes on from there.
 */
async function go(ticketId: string, q: Question): Promise<void> {
  letHeldGo(ticketId)
  put('problems', ticketId, undefined)
  // From here on no second one goes, though main knows nothing yet.
  put('sending', ticketId, q)
  const chat = await readSide(ticketId)
  // The page has gone into another window meanwhile, and the question with it.
  if (!isStillSending(ticketId, q)) return
  if (chat && !chat.cannot && !chat.turns.some(isAtWork) && !isDear(chat)) return send(ticketId, q)
  // Why nothing can be asked, or that another window has asked, stands in the chat by now.
  if (chat?.cannot || chat?.turns.some(isAtWork)) giveBack(ticketId, q)
  else put('held', ticketId, { ...q, tokens: chat?.toRead?.tokens })
  put('sending', ticketId, undefined)
}

const isStillSending = (ticketId: string, q: Question): boolean => useSide.getState().sending[ticketId]?.id === q.id
async function send(ticketId: string, q: Question): Promise<void> {
  put('sending', ticketId, q)
  const result = await outcome(getApi().side.ask(ticketId, { id: q.id, text: q.text, ...(q.about !== undefined && { about: q.about }) }))
  if (!isStillSending(ticketId, q)) return
  if (!result.ok) {
    giveBack(ticketId, q)
    put('problems', ticketId, result.reason)
  }
  put('sending', ticketId, undefined)
}

/** The question of a button. What he writes in the field stays there. */
export async function ask(ticketId: string, words: string, about?: string): Promise<void> {
  const s = useSide.getState()
  const text = words.trim()
  if (!canGo(s, ticketId, text)) return
  // A part was noted for his next question, and this is it.
  if (!s.drafts[ticketId]?.text.trim()) setDraft(ticketId, undefined)
  await go(ticketId, { id: crypto.randomUUID(), text, about, isTyped: false })
}

/** The question in the field, which is empty from then on: whatever he writes next is another one. */
export async function askTyped(ticketId: string): Promise<void> {
  const s = useSide.getState()
  const draft = s.drafts[ticketId]
  const text = draft?.text.trim() ?? ''
  if (!canGo(s, ticketId, text)) return
  setDraft(ticketId, undefined)
  await go(ticketId, { id: crypto.randomUUID(), text, about: draft?.about, isTyped: true })
}

/** The yes to a dear question: only for a press on its own card. */
export async function sendHeld(ticketId: string, id: string): Promise<void> {
  const s = useSide.getState()
  const q = s.held[ticketId]
  if (q?.id !== id || selectBusy(s, ticketId)) return
  put('problems', ticketId, undefined)
  const sent = send(ticketId, q)
  put('held', ticketId, undefined)
  await sent
}

/** The dear question is not wanted now, or another one takes its card. */
export function letHeldGo(ticketId: string): void {
  const q = useSide.getState().held[ticketId]
  if (!q) return
  giveBack(ticketId, q)
  put('held', ticketId, undefined)
}

/**
 * "Ask about this" at a part of the page: asks `question` about it. When he is writing one of his own, or an answer is on its way, it only
 * notes for the field what the next one is about.
 */
export function askAbout(ticketId: string, about: string, question: string): 'asked' | 'noted' {
  const s = useSide.getState()
  const text = s.drafts[ticketId]?.text ?? ''
  if (text.trim() !== '' || selectBusy(s, ticketId) || !s.chats[ticketId]) {
    setDraft(ticketId, { text, about })
    return 'noted'
  }
  void ask(ticketId, question, about)
  return 'asked'
}

async function press(ticketId: string, call: (id: string) => Promise<SideResult>): Promise<boolean> {
  put('problems', ticketId, undefined)
  const result = await outcome(call(ticketId))
  if (!result.ok) put('problems', ticketId, result.reason)
  return result.ok
}
export const stop = (ticketId: string): Promise<boolean> => press(ticketId, (id) => getApi().side.stop(id))
/** The next question branches off anew. */
export const renew = (ticketId: string): Promise<boolean> => press(ticketId, (id) => getApi().side.renew(id))
export const clear = (ticketId: string): Promise<boolean> => press(ticketId, (id) => getApi().side.clear(id))

/** Puts what a turn has for the main session into its prompt. The user sends it there. */
export async function handOver(ticketId: string, turnId: string): Promise<boolean> {
  put('handProblems', turnId, undefined)
  const result = await outcome(getApi().side.handOver(ticketId, turnId))
  if (!result.ok) put('handProblems', turnId, result.reason)
  return result.ok
}

// The chat in a window of its own, or with the whole ticket. Each window has its own field, its own card and its own question on the way; what was
// typed and not sent goes with the chat, through main (src/main/side/sideMoves.ts), and is in one window at a time. So do the words of the page.

/** Takes what waits in main for this window: words into the fields, and a question that was pressed in the app. */
export function takeWaiting(ticketId: string): Promise<void> {
  const began = age
  taking = taking.then(async () => {
    if (began !== age) return
    const all = await getApi().side.take(ticketId)
    // Whether anything can be asked at all stands in the chat. When that cannot be read, the part is noted.
    if (all.some((w) => w.question !== undefined) && !useSide.getState().chats[ticketId]) await readSide(ticketId)
    if (began !== age) return
    // Nothing waits from here on: what is taken, and that it is, are told to main together.
    const news = all.filter((w) => w.n > (useSide.getState().taken[ticketId] ?? 0))
    for (const { page } of news) if (page) putOnPage(ticketId, page)
    const words = news.filter((w) => w.question === undefined && w.page === undefined)
    if (words.length > 0) toField(ticketId, { text: words.map((w) => w.text).filter((t) => t !== '').join('\n'), about: words.findLast((w) => w.about !== undefined)?.about })
    for (const { question, about } of news) {
      if (question === undefined || about === undefined) continue
      askAbout(ticketId, about, question)
      useSide.setState((s) => ({ arrived: s.arrived + 1 }))
    }
    const last = news.at(-1)
    if (last) useSide.setState((s) => ({ taken: { ...s.taken, [ticketId]: last.n } }))
    // It can have gone out again while this was on its way.
    if (useSide.getState().out.includes(ticketId)) void handAway(ticketId)
    if (useSide.getState().whole.includes(ticketId)) void handPageAway(ticketId)
  }).catch(() => undefined)
  return taking
}

const isOnItsWay = (ticketId: string): boolean => ticketId in useSide.getState().sending
/** The chat has gone into its own window. A question that was pressed here before goes as it was pressed; the rest goes along. */
async function handAway(ticketId: string): Promise<void> {
  if (isOnItsWay(ticketId))
    await new Promise<void>((resolve) => {
      const off = useSide.subscribe(() => {
        if (isOnItsWay(ticketId)) return
        off()
        resolve()
      })
    })
  if (!useSide.getState().out.includes(ticketId)) return
  letHeldGo(ticketId)
  const draft = useSide.getState().drafts[ticketId]
  if (!draft) return
  setDraft(ticketId, undefined)
  const { text, about } = draft
  await getApi().side.give(ticketId, { text, ...(about !== undefined && { about }) }).catch(() => toField(ticketId, draft))
}

/** The ticket's page has gone into its own window, and what was typed there goes along. */
async function handPageAway(ticketId: string, isLate = false): Promise<void> {
  const page = takeFromPage(ticketId, isLate)
  if (page) await getApi().side.give(ticketId, { text: '', page }).catch(() => putOnPage(ticketId, page))
}
/** In the app: which tickets are in windows of their own as a whole now. */
export function setWhole(whole: string[]): void {
  const was = useSide.getState().whole
  useSide.setState({ whole })
  for (const id of whole) if (!was.includes(id)) void handPageAway(id)
  for (const id of was) if (!whole.includes(id)) void takeWaiting(id)
}

/** Which chats are in another window now. */
export function setChatsOut(out: string[]): void {
  const was = useSide.getState().out
  useSide.setState((s) => ({ out, ...(s.led && !out.includes(s.led.ticketId) && { led: undefined }) }))
  for (const id of out) if (!was.includes(id)) void handAway(id)
  for (const id of was) if (!out.includes(id)) void takeWaiting(id)
}

/** In the app: the chat's own window led here, to hand over what this turn has for the main session. Back here, the turn has its own button. */
export function leadToWords(ticketId: string, turnId: string): void {
  if (useSide.getState().out.includes(ticketId)) useSide.setState((s) => ({ led: { ticketId, turnId, n: (s.led?.n ?? 0) + 1 } }))
}

export const noteLed = (what: { isSeen?: boolean; isDone?: boolean }): void => useSide.setState((s) => (s.led ? { led: { ...s.led, ...what } } : s))

/**
 * Hears where the chats and the pages are, and of what comes back from their windows. `own`: in the window with this whole ticket, whose chat can
 * be in one of its own beside it.
 */
export function listenForChats({ popouts, side }: Pick<TdApi, 'popouts' | 'side'>, own?: string): () => void {
  /** Of what is told, or when nobody listens here any more: an answer that comes then is older. */
  let hasHeard = false
  let chats: string[] = []
  // Which tickets are out as a whole the app's page knows from main (`setOut()` of the store).
  const wholeNow = (): string[] => (own === undefined ? useUi.getState().whole : [])
  const tell = (): void => {
    const whole = wholeNow()
    setChatsOut([...new Set([...chats, ...whole])])
    setWhole(whole)
  }
  const set = (all: Awaited<ReturnType<TdApi['popouts']['ownPages']>>): void => {
    chats = all.filter((o) => o.page === 'side' && (own === undefined || o.ticketId === own)).map((o) => o.ticketId)
    tell()
  }
  const ends = [
    () => void (hasHeard = true),
    popouts.onOwnPages((all) => {
      hasHeard = true
      set(all)
    }),
    side.onWaiting((id) => void ((own === undefined || id === own) && takeWaiting(id)))
  ]
  popouts.ownPages().then((all) => hasHeard || set(all), () => undefined)
  if (own === undefined) {
    ends.push(
      useUi.subscribe((s, prev) => {
        if (s.whole !== prev.whole) tell()
        // At a start main can say which are out before the tickets were read, and a thread can go into one that is out while he writes in it.
        else if (s.tickets !== prev.tickets) for (const id of s.whole) void handPageAway(id, true)
      })
    )
    // What waits already: as after a start, when a window of the last time could not be opened again.
    side.waiting().then((ids) => ids.forEach((id) => void takeWaiting(id)), () => undefined)
  } else void takeWaiting(own)
  return () => ends.forEach((end) => end())
}

/** In the app, while the chat is in its own window: "Ask about this" is asked there, once, as if it had been pressed there. */
export async function askInItsWindow(ticketId: string, about: string, question: string): Promise<void> {
  put('problems', ticketId, undefined)
  await getApi().side.give(ticketId, { text: '', about, question }).catch((err: unknown) => put('problems', ticketId, errorMessage(err)))
}

const unsentOf = (ticketId: string): KeptUnsent => {
  const { drafts, held, sending, taken } = useSide.getState()
  const draft = drafts[ticketId]
  const typed = [sending[ticketId], held[ticketId]].filter((q) => q?.isTyped === true)
  const withAbout = <T extends object>(what: T, about: string | undefined): T & { about?: string } => ({ ...what, ...(about !== undefined && { about }) })
  return {
    taken: taken[ticketId] ?? 0,
    ...(draft && { draft: withAbout({ text: draft.text }, draft.about) }),
    questions: typed.map((q) => withAbout({ id: q!.id, text: q!.text }, q!.about)),
    ...(ownWindow.getState().face === 'ticket' && { page: wordsHere(ticketId) })
  }
}

let tellNow = (): void => undefined
/** The page goes into the app and only the terminal stays: main has the last word of it, and nothing is left here that could come back later. */
export function leavePage(): void {
  tellNow()
  resetSide()
  forgetPage()
}

/** In a window with the chat or the whole ticket: main has what is not sent there at any moment, as the window can go at any moment. Gives the end of it. */
export function keepInMain(ticketId: string): () => void {
  const { side } = getApi()
  let last = ''
  let isOver = false
  const tell = (): void => {
    if (isOver) return
    const kept = unsentOf(ticketId)
    const now = JSON.stringify(kept)
    if (now === last) return
    last = now
    side.keep(kept)
  }
  let isComing = false
  const tellSoon = (): void => {
    if (isComing) return
    isComing = true
    queueMicrotask(() => {
      isComing = false
      tell()
    })
  }
  tellNow = () => {
    tell()
    isOver = true
  }
  const offs = [
    // Once what belongs together has changed: on its way a question is in no place for a moment.
    useSide.subscribe(tellSoon),
    onWordsHere(tellSoon),
    side.onWaiting((id) => void (id === ticketId && takeWaiting(id)))
  ]
  // The last word before the window closes: the browser waits for the page then.
  window.addEventListener('beforeunload', tell)
  tell()
  return () => {
    isOver = true
    window.removeEventListener('beforeunload', tell)
    for (const off of offs) off()
  }
}
