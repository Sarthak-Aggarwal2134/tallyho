// The sub-session of main for renderer tests: each call is recorded, and what main would push is pushed by the test.
import { vi } from 'vitest'
import type { ForChat, KeptUnsent, SideChat, SideResult, SideTurn, SideWords } from '@shared/sideChat'

export function fakeSide(initial: Partial<SideChat> = {}) {
  let now: SideChat = { ticketId: 't', turns: [], toRead: { tokens: 5_000, isCold: false }, ...initial }
  const changed = new Set<(c: SideChat) => void>()
  const heard = new Set<(w: SideWords) => void>()
  const on = <T>(all: Set<T>) => (cb: T): (() => void) => {
    all.add(cb)
    return () => void all.delete(cb)
  }
  const waiting = new Set<(ticketId: string) => void>()
  let items: ForChat[] = []
  let n = 0
  const answer = (): ReturnType<typeof vi.fn<(...a: unknown[]) => Promise<SideResult>>> => vi.fn(async () => ({ ok: true }) as SideResult)
  return {
    read: vi.fn(async (ticketId: string): Promise<SideChat> => (ticketId === now.ticketId ? now : { ticketId, turns: [] })),
    ask: answer(),
    stop: answer(),
    renew: answer(),
    clear: answer(),
    handOver: answer(),
    onChanged: on(changed),
    onWords: on(heard),
    take: vi.fn<(ticketId: string) => Promise<ForChat[]>>(async () => items),
    give: vi.fn<(ticketId: string, what: Omit<ForChat, 'n'>) => Promise<void>>(async () => undefined),
    keep: vi.fn<(kept: KeptUnsent) => void>(),
    onWaiting: on(waiting),
    waiting: vi.fn<() => Promise<string[]>>(async () => []),
    /** Something waits in main for this window. It stays there, as it does for a window that has not said yet that it has it. */
    waits(what: Omit<ForChat, 'n'>, ticketId = now.ticketId): void {
      items = [...items, { ...what, n: ++n }]
      for (const cb of [...waiting]) cb(ticketId)
    },
    /** What a read finds from now on, without a word of main about it: time went by, or the model is another one. */
    turnsOut(over: Partial<SideChat>): void {
      now = { ...now, ...over }
    },
    /** What main says next. */
    push(over: Partial<SideChat>): void {
      now = { ...now, ...over }
      for (const cb of [...changed]) cb(now)
    },
    words(turnId: string, answer: string, ticketId = now.ticketId): void {
      for (const cb of [...heard]) cb({ ticketId, turnId, answer })
    },
    listeners: () => changed.size + heard.size
  }
}

export const sideTurn = (over: Partial<SideTurn> = {}): SideTurn => ({ id: 'a', at: 1_700_000_000_000, question: 'Why?', answer: '', state: 'done', ...over })
