// The window's calls about Claude's memory: what is not in the right form never reaches the desk.
import { describe, expect, it } from 'vitest'
import { IPC, type Face } from '@shared/ipc'
import { registerMemoryIpc } from '../../src/main/memory/memoryIpc'
import { whyRefused } from '../../src/main/windows/gate'

const ID = '11111111-1111-4111-8111-111111111111'

function make() {
  const calls: unknown[][] = []
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  const take = (channel: string, fn: (event: unknown, ...args: unknown[]) => unknown): void => void handlers.set(channel, fn)
  registerMemoryIpc({
    ipcMain: { handle: take, on: take },
    desk: {
      read: async (id) => (calls.push(['read', id]), { ticketId: id, reading: { is: 'unknown' }, checkpoints: [] }),
      look: (id) => void calls.push(['look', id]),
      checkpoint: async (id, c) => (calls.push(['checkpoint', id, c]), null),
      seen: async (id, c) => void calls.push(['seen', id, c])
    }
  })
  return { calls, call: async (channel: string, ...args: unknown[]) => handlers.get(channel)!({}, ...args) }
}

describe('the calls', () => {
  it('reach the desk as they are', async () => {
    const { calls, call } = make()
    await call(IPC.memoryRead, 'T1')
    await call(IPC.memoryLook, 'T1')
    await call(IPC.memoryCheckpoint, 'T1', ID)
    await call(IPC.memorySeen, 'T1', ID)
    expect(calls).toEqual([['read', 'T1'], ['look', 'T1'], ['checkpoint', 'T1', ID], ['seen', 'T1', ID]])
  })

  it('in another form do nothing', async () => {
    const { calls, call } = make()
    for (const channel of [IPC.memoryRead, IPC.memoryCheckpoint]) await expect(call(channel, '../T1', ID)).rejects.toThrow()
    await call(IPC.memoryLook, '../T1')
    await call(IPC.memoryLook, 'T1', 'T2')
    await call(IPC.memorySeen, 'T1', 'x')
    expect(calls).toEqual([])
  })

  it('are for the window that shows the page of the ticket, and for its own one', () => {
    const windows = (face: Face) => ({ rowOf: (id: string) => id, whose: () => ({ is: 'small' as const, ticketId: 'T1', face }), holderOf: () => undefined, isResting: () => false, cameByItself: () => false, leavingFrom: () => undefined })
    for (const channel of [IPC.memoryRead, IPC.memoryLook, IPC.memoryCheckpoint, IPC.memorySeen]) {
      expect(whyRefused(windows('terminal'), channel, 3, 'T1')).toBeDefined()
      expect(whyRefused(windows('ticket'), channel, 3, 'T1')).toBeUndefined()
      expect(whyRefused(windows('ticket'), channel, 3, 'T2')).toBeDefined()
    }
  })
})
