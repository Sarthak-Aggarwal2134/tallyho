// The window's side of joining tickets by hand (docs/architecture/joined.md): main writes it, and tells of each ticket that changes.
import { create } from 'zustand'
import type { HalfJoined, Joined, PauseSaid, Refusal, TellResult } from '@shared/ipc'
import { slackRefs } from '@shared/sameWork'
import type { Ticket } from '@shared/ticket'
import { errorMessage, getApi } from '../api'
import { say } from '../notices/noticeStore'
import { ticketWith, useUi } from '../store'

const LIST = new Intl.ListFormat('en-GB')
export const keysOf = (tickets: readonly Pick<Ticket, 'key'>[]): string => LIST.format(tickets.map((t) => t.key))

interface JoinState {
  /** The rows whose joined tickets are shown below them. A row that changes its group is a new element, and stays open. */
  open: Record<string, true>
  /** The last join, while there is a way back. */
  last: { n: number; lead: string; words: string; joined: string[] } | null
  /** Why "Undo" did not work. */
  problem: string | null
  /** What is left to do for the user once it did. */
  left: string | null
}
const FIRST: JoinState = { open: {}, last: null, problem: null, left: null }
const joinStore = create<JoinState>(() => FIRST)
export const useJoins = joinStore
/** For tests: as after a start of the app. */
export const resetJoined = (): void => joinStore.setState(FIRST, true)

export const toggleJoined = (leadId: string): void =>
  joinStore.setState(({ open }) => ({ open: leadId in open ? Object.fromEntries(Object.entries(open).filter(([id]) => id !== leadId)) : { ...open, [leadId]: true as const } }))
export const putAwayJoin = (): void => joinStore.setState({ last: null, problem: null, left: null })

/** What main has answered, or why it did not do it. */
function taken<T extends object>(r: T | HalfJoined | Refusal): T | { reason: string } {
  if (!('refused' in r)) return r as T
  // Some are joined although it failed: the line with "Undo" is for these.
  if ('still' in r) joinStore.setState({ last: { n: r.still.n, lead: r.still.lead, words: r.refused, joined: r.still.ids }, problem: null, left: null })
  return { reason: r.refused }
}
async function ask<T extends object>(work: () => Promise<T | HalfJoined | Refusal>): Promise<T | { reason: string }> {
  try {
    return taken(await work())
  } catch (err) {
    return { reason: errorMessage(err) }
  }
}

/** What Claude gets of these: the threads that they have, or else their descriptions. */
export function whatIsTold(tickets: readonly Ticket[]): string {
  if (tickets.some((t) => t.sessionId !== undefined)) return tickets.length === 1 ? 'what its session knew' : 'what was written there and what their sessions knew'
  if (tickets.some((t) => slackRefs(t).length > 0)) return 'what was written there'
  return tickets.length === 1 ? 'its description' : 'their descriptions'
}

/** Why Claude does not have it, or what the user has to do for that. */
const toldWords = (r: TellResult, others: readonly Ticket[]): string => {
  const what = whatIsTold(others)
  return r.ok ? `${what[0]!.toUpperCase()}${what.slice(1)} ${others.length > 1 && what.startsWith('their') ? 'stand' : 'stands'} in Claude’s prompt: send it there.${r.unread === undefined ? '' : ` ${r.unread}`}` : `Claude does not know yet. ${r.reason}`
}

/** Types what Claude does not know yet of the joined tickets into the session of their lead. Gives why it was not typed, or what of it could not be read, or undefined. */
export const tellClaude = (leadId: string): Promise<string | undefined> => typed(() => getApi().joined.tell(leadId))
/** The same of what is new in a ticket that is kept side by side with this one. */
export const tellClaudeOf = (ticketId: string, otherId: string): Promise<string | undefined> => typed(() => getApi().joined.tellBeside(ticketId, otherId))
async function typed(work: () => Promise<TellResult>): Promise<string | undefined> {
  const r = await work()
    .catch((err: unknown): TellResult => ({ ok: false, reason: errorMessage(err) }))
  if (!r.ok) return r.reason
  say(['It stands in Claude’s prompt, not sent'])
  return r.unread
}

/**
 * `leads`: the one that was named before the press. `others`: those that go into its row by it. `also`: more rows than the two. Gives why nothing was
 * joined, or undefined. `said`: whose sessions the window has said are paused by it.
 */
export async function joinTickets(ticketId: string, withId: string, leads: Ticket, others: readonly Ticket[], also: readonly string[] = [], said?: PauseSaid): Promise<string | undefined> {
  const r = await ask(() => getApi().joined.join(ticketId, withId, leads.id, also, ...(said ? [said] : [])))
  return 'reason' in r ? r.reason : areJoined(r, leads, others, said)
}
/** The same of a join that main has made with something else (jiraFlow.ts): the line with "Undo", or why there is none. */
export function noteJoin(r: Joined | HalfJoined | Refusal, leads: Ticket, others: readonly Ticket[]): string | undefined {
  const its = taken(r)
  return 'reason' in its ? its.reason : areJoined(its, leads, others)
}
function areJoined(r: Joined, leads: Ticket, others: readonly Ticket[], said?: PauseSaid): undefined {
  const paused = others.filter((t) => said?.pauses.includes(t.id))
  const words = [`${keysOf(others)} ${others.length === 1 ? 'is' : 'are'} joined to ${leads.key}.`, ...(paused.length === 0 ? [] : [paused.length === 1 ? `The session of ${keysOf(paused)} is paused.` : `The sessions of ${keysOf(paused)} are paused.`]), ...(r.told ? [toldWords(r.told, others)] : [])].join(' ')
  joinStore.setState({ last: { n: r.n, lead: r.lead, words, joined: others.map((t) => t.id) }, problem: null, left: null })
  say([words])
  return undefined
}

const DRAFT_STAYS = 'Taken back. The text for Claude still stands in its prompt: delete it there if you do not want it.'

/** `keys`: of those whose session the join had ended. */
const endedWords = (keys: readonly string[]): string => (keys.length === 1 ? `The session of ${keys[0]!} was ended: Resume goes on with it.` : `The sessions of ${LIST.format(keys)} were ended: Resume goes on with each.`)

/** Gives the id of the lead that it was taken back from, or undefined when it was not. */
export async function undoJoin(): Promise<string | undefined> {
  const { last } = joinStore.getState()
  if (!last) return undefined
  const r = await ask(() => getApi().joined.undo(last.n))
  if ('reason' in r) {
    // Said by the line itself, when it is about what is left.
    if (joinStore.getState().last?.words !== r.reason) joinStore.setState({ problem: r.reason })
    return undefined
  }
  if (joinStore.getState().last?.n === last.n) putAwayJoin()
  const left = [...(r.draftStays ? [DRAFT_STAYS] : r.ended ? ['Taken back.'] : []), ...(r.ended ? [endedWords(r.ended)] : [])].join(' ')
  if (left !== '') joinStore.setState({ left })
  say([left || 'Taken back'])
  return last.lead
}

/** Each of these keeps its session, and has the others beside it. Gives why not, or undefined. */
export async function keepBoth(rows: readonly Ticket[]): Promise<string | undefined> {
  const r = await ask(() => getApi().joined.keepBoth(rows.map((t) => t.id)))
  if ('reason' in r) return r.reason
  say([keptWords(rows)])
  return undefined
}
export const keptWords = (rows: readonly Ticket[]): string => `${keysOf(rows)} go on side by side. The page of each says what is new in the ${rows.length === 2 ? 'other' : 'others'}.`
/** Gives why they are still together, or undefined. */
export async function notBeside(ticketId: string, otherId: string): Promise<string | undefined> {
  const r = await ask(() => getApi().joined.notBeside(ticketId, otherId))
  if ('reason' in r) return r.reason
  say(['No longer together'])
  return undefined
}

/** Gives why it was not separated, or undefined. */
export async function separateTicket(ticketId: string): Promise<string | undefined> {
  const r = await ask(() => getApi().joined.separate(ticketId))
  if ('reason' in r) return r.reason
  const ui = useUi.getState()
  ui.upsertTicket(r)
  // What that line says is not so any more.
  if (joinStore.getState().last?.joined.includes(ticketId)) putAwayJoin()
  say([`${ticketWith(ui, ticketId)?.key ?? 'The ticket'} is by itself again${r.sessionId === undefined ? '' : '. Resume goes on with its session.'}`])
  return undefined
}
