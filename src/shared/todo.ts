// To do (section 11 of docs/specs/2026-12-22-real-data-design.md): what the user wants to look at later. It is a mark on the
// ticket, and on messages of its threads, never a copy. Only the user sets and clears it: whatever moves a ticket or a thread
// moves it along (joinTodo, splitMarks).
import { asThread, slackRefs } from './sameWork'
import { plainText } from './sanitize'
import { parseSlackLink } from './slackLink'
import { slackPreview, type SlackPreview } from './slackThread'
import { shorten } from './text'
import { ROW, type NewTicketInput, type SlackRef, type Ticket, type Todo } from './ticket'

/** The most messages of one ticket that the user can tag. */
export const MAX_TAGGED = 30
const MAX_TITLE = 200

/** Whether the ticket is in To do, for itself or for a message. */
export const isTodo = (t: Pick<Ticket, 'todo' | 'done'>): boolean => t.todo !== undefined && !t.done

/** Whether this message is tagged, and not only its ticket. */
export const isTagged = (t: Pick<Ticket, 'todo' | 'done'>, messageTs: string): boolean => isTodo(t) && t.todo?.messages?.includes(messageTs) === true

const isWhole = (todo: Todo): boolean => todo.whole === true || !todo.messages?.length

/** A tag with these messages; undefined when nothing of it is left. */
function tagOf(from: Todo, messages: string[], whole: boolean): Todo | undefined {
  if (messages.length === 0 && !whole) return undefined
  const todo: Todo = { ...from, messages, whole: true }
  if (messages.length === 0) delete todo.messages
  if (messages.length === 0 || !whole) delete todo.whole
  return todo
}

/** The ticket with this tag, or with none. */
export function withTag<T extends Ticket>(t: T, todo: Todo | undefined): T {
  const next = { ...t }
  if (todo) next.todo = todo
  else delete next.todo
  return next
}

/** The ticket as it is marked done: out of To do, with a note of what was tagged. Done already, it has that note. */
export function tickedOff(t: Ticket): Ticket {
  if (t.done) return t
  const next = withTag(t, undefined)
  if (t.todo) next.ticked = t.todo
  else delete next.ticked
  delete next.takenOut
  delete next.reopened
  return next
}

/** An open ticket out of To do, with all that was tagged in it. Its messages are noted for a while: one press took them all. */
function putAway(t: Ticket): Ticket {
  if (!t.todo) return t
  const next = withTag(t, undefined)
  if (t.todo.messages?.length) next.takenOut = { ...t.todo, ticketAt: t.updatedAt }
  else delete next.takenOut
  return next
}

/** What the next press on an open ticket gives back. */
function givenBack({ takenOut, updatedAt }: Ticket): Todo | undefined {
  if (takenOut?.ticketAt !== updatedAt) return undefined
  const todo: Todo & { ticketAt?: number } = { ...takenOut }
  delete todo.ticketAt
  return todo
}

/** The ticket with another `updatedAt`, as when a start comes to nothing: that is no change, so what one press took out counts on. */
export function withTime(t: Ticket, updatedAt: number): Ticket {
  const { takenOut } = t
  return { ...t, updatedAt, ...(takenOut?.ticketAt === t.updatedAt && { takenOut: { ...takenOut, ticketAt: updatedAt } }) }
}

/**
 * The ticket with a tag set or taken off: of one of its messages, or of all of it. A tag has the time of the first one. Taking the
 * ticket's own off takes those of its messages too, as its row has one button, and setting it again undoes that. A done ticket that
 * is tagged is open again, and was it ticked off, that is undone.
 */
export function withTodo(t: Ticket, on: boolean, now: number, messageTs?: string): Ticket {
  const { todo } = t
  const messages = todo?.messages ?? []
  if (!on) return messageTs === undefined ? putAway(t) : withTag(t, todo && tagOf(todo, messages.filter((ts) => ts !== messageTs), isWhole(todo)))
  if (t.done) {
    const open: Ticket = { ...withTag(t, messageTs === undefined ? (t.ticked ?? { at: now }) : { at: now, messages: [messageTs] }), done: false, updatedAt: now }
    delete open.ticked
    return open
  }
  if (messageTs !== undefined && messages.includes(messageTs)) return t
  if (messageTs !== undefined && messages.length >= MAX_TAGGED) throw new Error(`At most ${MAX_TAGGED} messages of one ticket can be in To do.`)
  const next =
    messageTs === undefined
      ? withTag(t, todo ? tagOf(todo, messages, true) : (givenBack(t) ?? { at: now }))
      : withTag(t, tagOf(todo ?? { at: now }, [...messages, messageTs], todo !== undefined && isWhole(todo)))
  delete next.takenOut
  return next
}

/**
 * A done ticket that the user opens again: as when it is put in To do (`withTodo`), but not in To do. The messages that were ticked
 * off come back with the next press on its To do button, as after one that took them out.
 */
export function reopened(t: Ticket, now: number): Ticket {
  if (!t.done) return t
  const open = putAway(withTodo(t, true, now))
  return t.source === 'jira' ? { ...open, reopened: true } : open
}

/** The tag of a ticket that two were merged into. No message is forgotten for the limit: that one is for what the user adds. */
export function joinTodo(a: Todo | undefined, b: Todo | undefined): Todo | undefined {
  if (!a || !b) return a ?? b
  return tagOf({ ...b, ...a, at: Math.min(a.at, b.at) }, [...new Set([...(a.messages ?? []), ...(b.messages ?? [])])], isWhole(a) || isWhole(b))
}

/** The tag of a ticket that some of its messages leave: theirs go along, and the ticket's own stays. */
export function splitTodo(todo: Todo | undefined, goes: (messageTs: string) => boolean): { gone?: Todo; stays?: Todo } {
  if (!todo) return {}
  const messages = todo.messages ?? []
  const gone = tagOf(todo, messages.filter(goes), false)
  const stays = tagOf(todo, messages.filter((ts) => !goes(ts)), isWhole(todo))
  return { ...(gone && { gone }), ...(stays && { stays }) }
}

/** What a ticket notes of To do: what is tagged, and what an undone tick or the next press gives back. */
export type Marks = Pick<Ticket, 'todo' | 'ticked' | 'takenOut'>

/** `splitTodo` for all that a ticket notes. What one press took out counts on in both, which are as they are since `updatedAt`. */
export function splitMarks(t: Ticket, goes: (messageTs: string) => boolean, updatedAt: number): { gone: Marks; stays: Marks } {
  const [todo, ticked, out] = [t.todo, t.ticked, givenBack(t)].map((x) => splitTodo(x, goes))
  const marks = (side: 'gone' | 'stays'): Marks => ({
    ...(todo![side] && { todo: todo![side] }),
    ...(ticked![side] && { ticked: ticked![side] }),
    ...(out![side]?.messages && { takenOut: { ...out![side], ticketAt: updatedAt } })
  })
  return { gone: marks('gone'), stays: marks('stays') }
}

/** The ticket with these marks, and none of its own. */
export function withMarks<T extends Ticket>(t: T, marks: Marks): T {
  const next = { ...t }
  delete next.todo
  delete next.ticked
  delete next.takenOut
  return { ...next, ...marks }
}

/**
 * The messages that a thread keeps when it is trimmed: those that are tagged, or that can come back to To do. Where there are too
 * many the first ones go (`mergeMessages`), so what is tagged now is last, and an old tick, which an open ticket may have, is first.
 */
export function keptTags({ todo, ticked, takenOut }: Marks): string[] {
  const all = [ticked, takenOut, todo].flatMap((tags) => tags?.messages ?? [])
  return all.filter((ts, i) => all.lastIndexOf(ts) === i)
}

/** The message that a ticket was made from, while its thread was not read yet: only the link has its time. */
export const unreadMessage = ({ slack }: { slack?: SlackRef }): string | undefined =>
  slack && !slack.messages?.length && slack.textAt === undefined ? parseSlackLink(slack.permalink)?.messageTs : undefined

/** Whether the ticket has this message, in its own thread or an attached one. */
export const holdsMessage = (t: Ticket, messageTs: string): boolean =>
  slackRefs(t).some((slack) => unreadMessage({ slack }) === messageTs || slack.messages?.some((m) => m.ts === messageTs))

/** Why the tag of this message can be neither set nor taken off here; undefined when it can. The message may have left with its tag. */
export function tagRefusal(t: Ticket, on: boolean, messageTs?: string): string | undefined {
  if (messageTs === undefined || holdsMessage(t, messageTs) || (!on && t.todo?.messages?.includes(messageTs))) return undefined
  return 'That message is not in this ticket any more.'
}

/** Its threads, and those of the tickets that are joined to it, each with the ticket that has it. */
const threadsOf = (t: Ticket): Array<{ of: Ticket; ref: SlackRef }> => [t, ...(t[ROW]?.others ?? [])].flatMap((of) => slackRefs(of).map((ref) => ({ of, ref })))
const has = (ref: SlackRef, ts: string | undefined): boolean => ref.messages?.some((m) => m.ts === ts) === true
/** The tagged messages that the ticket still has: of many in a long thread only some are kept for sure. */
const shownTags = (t: Ticket): string[] => (t.todo?.messages ?? []).filter((ts) => threadsOf(t).some(({ ref }) => has(ref, ts)))

/**
 * What a row in To do shows of Slack: the message that is tagged, in the words of `slackPreview`, or how many there are. Else what a
 * row shows anywhere: for a tag on the whole ticket, or a message that it no longer has. Undefined for one without Slack.
 */
export function todoPreview(t: Ticket): SlackPreview | undefined {
  const [tagged, ...others] = shownTags(t)
  const usual = slackPreview(t)
  if (others.length > 0) return usual && { where: usual.where, direct: usual.direct, text: `${others.length + 1} messages` }
  const its = threadsOf(t).find(({ ref }) => has(ref, tagged))
  if (!its) return usual
  const { of, ref } = its
  // Only what says who and where, so that this message is the one that is shown.
  const { channel, channelId, author, permalink, threadTs } = ref
  const messages = ref.messages?.filter((m) => m.ts === tagged)
  return slackPreview(asThread(of, { channel, author, permalink, threadTs, ...(channelId !== undefined && { channelId }), messages }))
}

/** One line for a ticket in To do: the tagged message's text, "2 messages", or what the ticket is called. */
export function todoLabel(t: Ticket): string {
  const count = shownTags(t).length
  return count > 1 ? `${count} messages` : (todoPreview(t)?.text ?? t.title)
}

/** A line that the user typed, as a ticket: a long one has a short title, and all of it in the description. */
export function todoFields(text: string): Pick<NewTicketInput, 'title' | 'description'> {
  const title = text.trim()
  return title.length <= MAX_TITLE ? { title } : { title: shorten(plainText(title), MAX_TITLE), description: title }
}
