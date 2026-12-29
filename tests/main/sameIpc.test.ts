// The window's calls about tickets that change one file: what is not in the right form never reaches the desk, and a ticket's own window can name
// another ticket only when both change a file.
import { describe, expect, it } from 'vitest'
import { IPC, type Face } from '@shared/ipc'
import { registerSame } from '../../src/main/same/sameIpc'
import { whyRefused } from '../../src/main/windows/gate'

function make() {
  const calls: unknown[][] = []
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  const take = (channel: string, fn: (event: unknown, ...args: unknown[]) => unknown): void => void handlers.set(channel, fn)
  registerSame({
    ipcMain: { handle: take, on: take },
    desk: {
      look: (id) => void calls.push(['look', id]),
      list: async () => (calls.push(['list']), []),
      putAway: async (id, shown) => void calls.push(['putAway', id, shown]),
      isPair: (a, b) => a === 'T1' && b === 'T2'
    },
    openInApp: (id, other) => void calls.push(['open', id, other])
  })
  return { calls, call: async (channel: string, ...args: unknown[]) => handlers.get(channel)!({}, ...args) }
}

describe('the calls', () => {
  it('reach the desk as they are', async () => {
    const { calls, call } = make()
    const shown = [{ ticketId: 'T2', path: 'src/a.ts', lines: 'same' }, { ticketId: 'T2', path: 'b' }]
    await call(IPC.sameFileLook, 'T1')
    await call(IPC.sameFileList)
    await call(IPC.sameFilePutAway, 'T1', shown)
    await call(IPC.sameFileOpenOther, 'T1', 'T2')
    expect(calls).toEqual([['look', 'T1'], ['list'], ['putAway', 'T1', shown], ['open', 'T1', 'T2']])
  })

  it('in another form do nothing', async () => {
    const { calls, call } = make()
    await call(IPC.sameFileLook, '../T1')
    for (const shown of ['x', [{ ticketId: '../T2', path: 'a' }], [{ ticketId: 'T2', path: 'a', lines: 'near' }], [{ ticketId: 'T2', path: 'a', more: 1 }]]) await expect(call(IPC.sameFilePutAway, 'T1', shown)).rejects.toThrow()
    await expect(call(IPC.sameFileOpenOther, 'T1', '../T2')).rejects.toThrow()
    expect(calls).toEqual([])
  })

  it('open no ticket that changes no file of this one', async () => {
    const { calls, call } = make()
    await expect(call(IPC.sameFileOpenOther, 'T1', 'T3')).rejects.toThrow('no file')
    expect(calls).toEqual([])
  })

  it('are for the window that shows the page of the ticket, and for its own one; the list of all is for the app', () => {
    const windows = (face: Face) => ({ rowOf: (id: string) => id, whose: () => ({ is: 'small' as const, ticketId: 'T1', face }), holderOf: () => undefined, isResting: () => false, cameByItself: () => false, leavingFrom: () => undefined })
    for (const channel of [IPC.sameFileLook, IPC.sameFilePutAway, IPC.sameFileOpenOther]) {
      expect(whyRefused(windows('terminal'), channel, 3, 'T1')).toBeDefined()
      expect(whyRefused(windows('ticket'), channel, 3, 'T1')).toBeUndefined()
      expect(whyRefused(windows('ticket'), channel, 3, 'T2')).toBeDefined()
    }
    expect(whyRefused(windows('ticket'), IPC.sameFileList, 3, undefined)).toBeDefined()
  })
})
