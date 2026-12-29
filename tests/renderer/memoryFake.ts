import type { TdApi } from '@shared/ipc'
import type { Checkpoint, TicketMemory } from '@shared/memory'

/** Main's side of Claude's memory: nothing is known, unless a test says so. It notes what the window asked for. */
export function fakeMemory(over: Partial<TicketMemory> = {}, kept: Checkpoint[] = []) {
  const calls: string[] = []
  let tell: (m: TicketMemory) => void = () => undefined
  const api: TdApi['memory'] = {
    read: async (ticketId) => (calls.push(`read ${ticketId}`), { ticketId, reading: { is: 'unknown' }, checkpoints: [], ...over }),
    look: (ticketId) => void calls.push(`look ${ticketId}`),
    onChanged: (cb) => ((tell = cb), () => (tell = () => undefined)),
    checkpoint: async (_ticketId, id) => kept.find((c) => c.id === id) ?? null,
    seen: (ticketId, id) => void calls.push(`seen ${ticketId} ${id}`)
  }
  return { ...api, calls, tell: (m: TicketMemory) => tell(m) }
}
