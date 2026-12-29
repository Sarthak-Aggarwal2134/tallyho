// Which lines the Changes tab shows, those of the ticket or of a pull request, and the one that was read. Kept for as long as the window
// lives: reading takes some seconds, and the user looks elsewhere meanwhile.
import { create } from 'zustand'
import type { PullResult } from '@shared/pulls'
import { errorMessage, getApi } from '../../api'

export type Source = 'ticket' | 'pull'
interface PullState {
  /** What the user chose, by ticket. Absent: `ChangesTab` says which one it opens with. */
  source: Record<string, Source>
  /** The last answer of each ticket, and what was asked: null is the one of its branch. */
  read: Record<string, { typed: string | null; result: PullResult }>
  /** What is asked now. */
  reading: Record<string, { typed: string | null }>
  /** The address of the one that he looked at, to be read when the page is back. */
  again: Record<string, string>
}
const NOTHING: PullState = { source: {}, read: {}, reading: {}, again: {} }
export const pullStore = create<PullState>()(() => NOTHING)
/** For tests: as after a start of the app. */
export const resetPulls = (): void => pullStore.setState(NOTHING)
const without = <T>(all: Record<string, T>, key: string): Record<string, T> => Object.fromEntries(Object.entries(all).filter(([k]) => k !== key))
/** What was read is old by the time the page is back: main keeps the lines of the one that the ticket was given last, wherever that was. */
export const forgetPull = (ticketId: string): void =>
  pullStore.setState(({ read, reading, again }) => {
    const last = read[ticketId]?.result
    return { read: without(read, ticketId), reading: without(reading, ticketId), again: last?.ok ? { ...again, [ticketId]: last.pull.on } : again }
  })
export const chooseSource = (ticketId: string, source: Source): void => pullStore.setState((s) => ({ source: { ...s.source, [ticketId]: source } }))

/** Asks GitHub. `byItself`: nobody has pressed anything for it. An answer to what is no longer asked is dropped. What was read stays when another one cannot be. */
export async function readPull(ticketId: string, typed: string | null, byItself = false): Promise<void> {
  const asked = { typed }
  pullStore.setState((s) => ({ reading: { ...s.reading, [ticketId]: asked }, again: without(s.again, ticketId) }))
  const result = await getApi()
    .diff.pull(ticketId, typed, ...(byItself ? [true] : []))
    .catch((err: unknown): PullResult => ({ ok: false, why: 'other', reason: errorMessage(err) }))
  pullStore.setState((s) => {
    if (s.reading[ticketId] !== asked) return s
    return { reading: without(s.reading, ticketId), read: { ...s.read, [ticketId]: { typed, result } } }
  })
}
