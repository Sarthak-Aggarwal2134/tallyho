// What the user writes as an answer in Slack, and what becomes of it. Kept here and not in the field: he changes tickets while he
// writes and while an answer is on its way. The text goes by its thread, not by the ticket, and stays over a restart until Slack has
// confirmed it or he takes it out himself. While all of a ticket is in a window of its own its texts are there (pageWords.ts).
import { create } from 'zustand'
import type { TdApi } from '@shared/ipc'
import { LAST_SENT, leftWithout, type SentReply } from '@shared/pageWords'
import { slackThreads, type ShownThread } from '@shared/slackConversation'
import { isPlace, isSamePlace, placesIn, replyPlaceOf, textKey, type ReplyHow, type ReplyOnWay, type ReplyPlace, type ReplyResult, type ReplyWay } from '@shared/slackReply'
import { isDirectMessage } from '@shared/slackLink'
import type { SlackRef, Ticket } from '@shared/ticket'
import { errorMessage, getApi } from '../api'
import { askedAs, useUi } from '../store'

export interface KeptReply {
  text: string
  /** Where it goes: as the line above the field said when he began. */
  place: ReplyPlace
  /** The latest message that the thread had then. */
  since: string
}

export interface ReplyAt {
  ref: SlackRef
  /** Of a ticket that is about one thread of direct messages alone. */
  ownThread: string | undefined
  place: ReplyPlace
}
/** Where an answer to this thread goes. Undefined when nobody knows for sure, and for Teams: then there is no field. */
export function replyAt({ ticket, ref: attached }: ShownThread): ReplyAt | undefined {
  const ref = attached ?? ticket.slack
  const ownThread = attached ? undefined : ticket.ownThread
  const place = ref && replyPlaceOf(ref, ownThread)
  return ref && place && { ref, ownThread, place }
}

/** Where the field of a conversation stays, though a later question stands elsewhere: he has the keyboard in it, or has chosen it. */
export interface HeldPlace {
  place: ReplyPlace
  /** The latest message that the conversation had then. */
  since: string
  isChosen: boolean
}

interface ReplyState {
  /** By place (`textKey`), in the order in which they were begun. */
  kept: Record<string, KeptReply>
  /** By channel. */
  held: Record<string, HeldPlace>
  /** What the button says. Null until main was asked. */
  way: ReplyWay | null
  /** Answers that this window has sent and that are on their way now, by thread. */
  going: Record<string, ReplyHow>
  /** The same of all windows, as main says. */
  onWay: ReplyOnWay[]
  /** Up to which one this window knows what came of an answer (`ReplyOver`). */
  heard: number
  /** The last ones that have arrived: words that are on their way here can be from before that. */
  sent: SentReply[]
  /** Why the last one did not go, by thread. */
  said: Record<string, string>
  /** He has opened Slack to look whether one is there, by its thread. */
  looked: Record<string, true>
}

const KEY = 'td.replies'

function load(): Record<string, KeptReply> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, Partial<KeptReply> | null>
    const good = Object.entries(saved).filter((x): x is [string, KeptReply] => {
      const [, k] = x
      return typeof k?.text === 'string' && k.text !== '' && typeof k.since === 'string' && typeof k.place?.channelId === 'string' && isPlace(k.place)
    })
    // By its place, whatever it was kept under.
    return Object.fromEntries(good.map(([, k]) => [textKey(k.place), k]))
  } catch {
    return {}
  }
}

const first = (kept = load()): ReplyState => ({ kept, held: {}, way: null, going: {}, onWay: [], heard: 0, sent: [], said: {}, looked: {} })
export const useReplies = create<ReplyState>(() => first())
/** For tests: as after a start of the app. */
export const resetReplies = (): void => useReplies.setState(first(), true)

/** In a window of one ticket: what the app keeps is the app's. What is meant for this window comes from main. */
export const startWithoutReplies = (): void => useReplies.setState(({ onWay, heard, sent }) => ({ ...first({}), onWay, heard, sent }), true)

/** What is on its way to this place. In direct messages one answer goes at a time, whichever thread it is for. */
export function onWayAt({ going, onWay }: Pick<ReplyState, 'going' | 'onWay'>, place: ReplyPlace): ReplyHow | undefined {
  const isDirect = isDirectMessage(place.channelId)
  const isHere = (key: string): boolean => key === textKey(place) || (isDirect && key.split('/')[0] === place.channelId)
  return Object.entries(going).find(([key]) => isHere(key))?.[1] ?? onWay.find((x) => isHere(textKey(x.place)))?.how
}

const without = <T>(all: Record<string, T>, key: string): Record<string, T> => Object.fromEntries(Object.entries(all).filter(([k]) => k !== key))

/** Undefined: the field goes to the latest question again. */
export const holdPlace = (channelId: string, next: HeldPlace | undefined): void =>
  useReplies.setState((s) => ({ held: next ? { ...s.held, [channelId]: next } : without(s.held, channelId) }))

/** Saved with each letter: the app can end at any moment. Without a text it is gone. `from`: the key that it had, if it was another. */
export function keepReply(key: string, next: KeptReply, from = key): void {
  const { kept: before, said } = useReplies.getState()
  const kept = from === key ? before : without(before, from)
  const all = next.text === '' ? without(kept, key) : { ...kept, [key]: next }
  useReplies.setState({ kept: all, said: without(said, key) })
  try {
    localStorage.setItem(KEY, JSON.stringify(all))
  } catch {
    // Without storage it is kept until the window closes.
  }
}
/** It is in Slack. */
function clearReply(key: string): void {
  const { kept, held } = useReplies.getState()
  const it = kept[key]
  if (!it) return
  keepReply(key, { ...it, text: '' })
  const { channelId } = it.place
  if (held[channelId] && textKey(held[channelId].place) === key) holdPlace(channelId, undefined)
}

/** What the button is to say. Asked for again when something that it depends on may have changed. */
export async function askWay(): Promise<void> {
  const way = await Promise.resolve()
    .then(() => getApi().slackReply.way())
    .catch((err: unknown): ReplyWay => ({ ok: false, reason: errorMessage(err) }))
  if (JSON.stringify(way) !== JSON.stringify(useReplies.getState().way)) useReplies.setState({ way })
}

/** Only for the click on the button, or ⌘Enter in the field (tests/replyCallers.test.ts). `how`: what the button said. */
export async function send(ticketId: string, key: string, { text, place }: KeptReply, how: ReplyHow): Promise<void> {
  if (onWayAt(useReplies.getState(), place) !== undefined) return
  useReplies.setState((s) => ({ going: { ...s.going, [key]: how }, said: without(s.said, key), looked: without(s.looked, key) }))
  let r: ReplyResult
  try {
    r = await getApi().slackReply.sendReply(askedAs(ticketId), { place, text, how })
  } catch (err) {
    r = { ok: false, reason: errorMessage(err) }
  }
  if (r.ticket) useUi.getState().upsertTicket(r.ticket)
  useReplies.setState((s) => ({ going: without(s.going, key) }))
  // Only what Slack has confirmed may go.
  if (r.ok) return void (useReplies.getState().kept[key]?.text === text && clearReply(key))
  const { reason, how: next, isUnsure } = r
  // What may have gone through stands on the ticket, with what to do about it.
  useReplies.setState((s) => ({ ...(next && { way: { ok: true, how: next } }), ...(!(isUnsure && r.ticket) && { said: { ...s.said, [key]: reason } }) }))
  if (next === undefined) void askWay()
}

export const setLooked = (key: string): void => useReplies.setState((s) => ({ looked: { ...s.looked, [key]: true } }))

/** He has looked in Slack, or a check has: the mark of this place goes. `isThere`: its text is done with. */
export async function forget({ channelId, threadTs }: ReplyPlace, isThere: boolean): Promise<void> {
  const place: ReplyPlace = { channelId, ...(threadTs !== undefined && { threadTs }) }
  const key = textKey(place)
  try {
    await getApi().slackReply.forget(place)
  } catch (err) {
    return useReplies.setState((s) => ({ said: { ...s.said, [key]: errorMessage(err) } }))
  }
  if (isThere) clearReply(key)
  useReplies.setState((s) => ({ looked: without(s.looked, key) }))
}

/** Hears what is on its way, and what came of it: another window can have sent it, before the page came here. */
export function listenForReplies({ slackReply }: Pick<TdApi, 'slackReply'>): () => void {
  let hasHeard = false
  const offs = [
    () => void (hasHeard = true),
    slackReply.onGoing((onWay) => {
      hasHeard = true
      useReplies.setState({ onWay })
    }),
    slackReply.onOver(({ n, place, text, isSent, reason }) => {
      const key = textKey(place)
      const its = useReplies.getState().kept[key]
      const left = isSent && its ? leftWithout(its.text, text) : undefined
      if (left === '') clearReply(key)
      else if (left !== undefined) keepReply(key, { ...its!, text: left })
      useReplies.setState((s) => ({ heard: Math.max(s.heard, n), ...(isSent && { sent: [...s.sent, { n, place, text }].slice(-LAST_SENT) }), ...(reason !== undefined && !(key in s.going) && { said: { ...s.said, [key]: reason } }) }))
    })
  ]
  slackReply.going().then(({ all, n }) => useReplies.setState((s) => ({ heard: Math.max(s.heard, n), ...(!hasHeard && { onWay: all }) })), () => undefined)
  return () => offs.forEach((off) => off())
}

/** The places that the fields of a ticket have. In a conversation of direct messages without an own thread, its field offers more (`fieldsOf()`). */
const placesOf = (ticket: Ticket): Array<{ all: ReplyPlace[]; isOpen: boolean }> =>
  slackThreads(ticket).flatMap((thread) => {
    const at = replyAt(thread)
    return at ? [{ all: placesIn(at.ref, at.ownThread), isOpen: isDirectMessage(at.place.channelId) && at.ownThread === undefined }] : []
  })
/** The tickets whose field shows what was written for this place. Of a thread that none has any more: those with the same direct messages. */
export function fieldsOf(place: ReplyPlace, tickets: readonly Ticket[]): Ticket[] {
  const has = (t: Ticket): boolean => placesOf(t).some(({ all }) => all.some((p) => isSamePlace(p, place)))
  const its = tickets.filter(has)
  return its.length > 0 ? its : tickets.filter((t) => placesOf(t).some(({ all, isOpen }) => isOpen && all[0]?.channelId === place.channelId))
}
/**
 * The page of this ticket is in another window: what is not sent in its threads goes along, and is not here any more. `isLate`: he may be
 * writing here by now, so only what no page here has a field for.
 */
export function takeReplies(ticket: Ticket, isLate = false): KeptReply[] {
  const { tickets, whole } = useUi.getState()
  const all = Object.values(tickets)
  const its = Object.entries(useReplies.getState().kept).filter(([, { place }]) => {
    const fields = fieldsOf(place, all)
    return fields.some((t) => t.id === ticket.id) && !(isLate && fields.some((t) => !whole.includes(t.id)))
  })
  for (const [key, reply] of its) keepReply(key, { ...reply, text: '' })
  return its.map(([, reply]) => reply)
}
/** What came with the page stands before what was written here meanwhile. */
export function putReplies(replies: readonly KeptReply[]): void {
  for (const reply of replies) {
    const key = textKey(reply.place)
    const here = useReplies.getState().kept[key]
    keepReply(key, here ? { ...reply, text: `${reply.text}\n${here.text}` } : reply)
  }
}
