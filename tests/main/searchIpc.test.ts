import { describe, expect, it, vi } from 'vitest'
import { IPC } from '@shared/ipc'
import { registerIpc, type IpcDeps } from '../../src/main/ipc'

type Handler = (event: unknown, ...args: unknown[]) => unknown
function setup(search?: IpcDeps['search']) {
  const handlers = new Map<string, Handler>()
  const quiet = () => () => undefined
  registerIpc({
    ipcMain: { handle: (c: string, fn: Handler) => void handlers.set(c, fn), on: (c: string, fn: Handler) => void handlers.set(c, fn) },
    broadcast: () => undefined,
    sessions: { onRunningChanged: quiet, onData: quiet, onNotice: quiet, onTicketChanged: quiet, onStartFailed: quiet },
    now: () => 1,
    ...(search && { search })
  } as unknown as IpcDeps)
  return async (channel: string, ...args: unknown[]): Promise<unknown> => handlers.get(channel)!({}, ...args)
}

describe('the search over IPC', () => {
  it('hands on the source and what was typed, and the id of a hit; nothing else gets through', async () => {
    const search = { ways: vi.fn(async () => 'ways'), run: vi.fn(async () => 'found'), stop: vi.fn(), makeTicket: vi.fn(async () => 'made') }
    const call = setup(search as unknown as IpcDeps['search'])
    expect(await call(IPC.searchWays)).toBe('ways')
    expect(await call(IPC.searchRun, 'slack', 'refund')).toBe('found')
    expect(await call(IPC.searchMakeTicket, '1-0')).toBe('made')
    await call(IPC.searchStop)
    expect(search.run.mock.calls).toEqual([['slack', 'refund']])
    expect(search.makeTicket.mock.calls).toEqual([['1-0']])
    expect(search.stop).toHaveBeenCalledTimes(1)
    for (const args of [['teams', 'x'], ['slack'], ['slack', { query: 'x' }], ['slack', 'x', 'all'], ['slack', 'x'.repeat(5000)]]) await expect(call(IPC.searchRun, ...args), JSON.stringify(args).slice(0, 60)).rejects.toThrow('Invalid input')
    for (const id of [{ url: 'https://x' }, 'x'.repeat(100), undefined]) await expect(call(IPC.searchMakeTicket, id)).rejects.toThrow('Invalid input')
    expect(search.run).toHaveBeenCalledTimes(1)
  })

  it('for an epic nothing but the key of an issue', async () => {
    const search = { epicLook: vi.fn(async () => 'look'), askEpic: vi.fn(async () => 'tasks') }
    const call = setup(search as unknown as IpcDeps['search'])
    expect([await call(IPC.searchEpicLook, 'SHOP-100', false), await call(IPC.searchAskEpic, 'SHOP-100', 'api')]).toEqual(['look', 'tasks'])
    expect([search.epicLook.mock.calls, search.askEpic.mock.calls]).toEqual([[['SHOP-100', false]], [['SHOP-100', 'api']]])
    for (const key of ['own-1', 'shop-100', 'SHOP-1" OR project = "HR', `SHOP-${'1'.repeat(200)}`, { key: 'SHOP-1' }, undefined]) {
      for (const [channel, more] of [[IPC.searchEpicLook, false], [IPC.searchAskEpic, 'api']] as const) await expect(call(channel, key, more), String(key)).rejects.toThrow('Invalid input')
    }
    for (const via of [undefined, 'both', true]) await expect(call(IPC.searchAskEpic, 'SHOP-100', via), String(via)).rejects.toThrow('Invalid input')
    expect(search.askEpic).toHaveBeenCalledTimes(1)
  })

  it('without the service there is no way', async () => {
    const call = setup()
    expect(await call(IPC.searchWays)).toMatchObject({ slack: { ok: false }, jira: { ok: false } })
    expect(await call(IPC.searchRun, 'slack', 'refund')).toMatchObject({ ok: false })
    expect(await call(IPC.searchMakeTicket, '1-0')).toMatchObject({ ok: false })
    expect(await call(IPC.searchEpicLook, 'SHOP-100', false)).toMatchObject({ way: { ok: false }, look: null })
    expect(await call(IPC.searchAskEpic, 'SHOP-100', 'claude')).toMatchObject({ ok: false })
    await call(IPC.searchStop)
  })
})
