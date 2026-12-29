import { useCallback, useMemo, useRef, type RefObject } from 'react'
import { create } from 'zustand'
import type { Mark, PeopleApi, PeopleReading, PeopleRow, PeopleState, RowAt, ToldResult } from '@shared/people'
import { getApi } from '../../../api'
import { useRunState, type RunState } from '../../useRunState'

export interface TicketPeople extends Pick<RunState<PeopleState>, 'state' | 'error' | 'isAsking' | 'retry' | 'stop'> {
  /** A press that costs was made here: Stop takes the place of its button, and gets the keyboard. */
  pressed: RefObject<boolean>
  follow(): void
  /** The rows whose code has changed, or all of them. */
  again(list: number, isAll: boolean): void
  mark(at: RowAt, mark: Mark | null): void
  whose(list: number, surface: string, whose: 'product' | 'tests' | null): void
  toClaude(at: RowAt): Promise<ToldResult>
}

const calls = (): PeopleApi => getApi().people

/** "What people get" of a ticket. */
export function usePeople(ticketId: string): TicketPeople {
  const { state, error, isAsking, retry, press, change, stop } = useRunState<PeopleState>(ticketId, calls)
  const pressed = useRef(false)
  const follow = useCallback(() => {
    pressed.current = true
    press(async () => calls().follow(ticketId))
  }, [ticketId, press])
  const again = useCallback(
    (list: number, isAll: boolean) => {
      pressed.current = true
      press(async () => calls().again(ticketId, list, isAll))
    },
    [ticketId, press]
  )
  return useMemo(
    () => ({
      state,
      error,
      isAsking,
      retry,
      stop,
      pressed,
      follow,
      again,
      mark: (at, mark) => change(async () => calls().mark(ticketId, at, mark)),
      whose: (list, surface, whose) => change(async () => calls().whose(ticketId, list, surface, whose)),
      toClaude: (at) => calls().toClaude(ticketId, at)
    }),
    [ticketId, state, error, isAsking, retry, stop, follow, again, change]
  )
}

/** When the oldest row was read that still stands there. */
export const oldestOf = ({ rows, readAt }: PeopleReading): number => (rows.length === 0 ? readAt : Math.min(...rows.map((r) => r.readAt)))
export const atOf = (list: number, { id, readAt }: PeopleRow): RowAt => ({ list, row: id, readAt })

/** What is open in the list of a ticket, for as long as the window lives: the user looks at a place in the lines, and comes back. */
interface Seen {
  isOpen: boolean
  /** All rows are there, and not the first ones alone. */
  hasAll: boolean
  /** Rows of which everything stands there. */
  rows: readonly string[]
  top: number
}
const NONE: Seen = { isOpen: false, hasAll: false, rows: [], top: 0 }
export const peopleSeen = create<{ of: Record<string, Seen> }>()(() => ({ of: {} }))
export const useSeen = (ticketId: string): Seen => peopleSeen((s) => s.of[ticketId] ?? NONE)
export const see = (ticketId: string, next: Partial<Seen>): void => peopleSeen.setState((s) => ({ of: { ...s.of, [ticketId]: { ...(s.of[ticketId] ?? NONE), ...next } } }))
export const keyOf = (list: number, id: number): string => `${list}:${id}`
