// The window's calls of a side conversation: what is not in the right form never reaches the desk, and nothing rejects.
import { describe, expect, it } from 'vitest'
import { IPC } from '@shared/ipc'
import { MAX_KEPT_CHARS, MAX_QUESTION_CHARS } from '@shared/sideChat'
import type { SideDesk } from '../../src/main/side/sideDesk'
import { registerSideIpc } from '../../src/main/side/sideIpc'
import type { SideMoves } from '../../src/main/side/sideMoves'

const Q = '11111111-1111-4111-8111-111111111111'

function make(over: Partial<SideDesk> = {}) {
  const calls: unknown[][] = []
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  const note = (name: string) => async (...args: unknown[]) => (calls.push([name, ...args]), { ok: true as const })
  const desk = { read: async (id: string) => (calls.push(['read', id]), { ticketId: id, turns: [] }), ask: note('ask'), stop: note('stop'), renew: note('renew'), clear: note('clear'), handOver: note('handOver'), ...over } as unknown as SideDesk
  const moves = Object.fromEntries(['give', 'take', 'keep', 'keepPage', 'waiting'].map((name) => [name, (...args: unknown[]) => (calls.push([name, ...args]), [])])) as unknown as SideMoves
  const direct = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  registerSideIpc({
    ipcMain: { handle: (c, fn) => void handlers.set(c, fn), on: () => undefined },
    direct: { handle: () => undefined, on: (c, fn) => void direct.set(c, fn) },
    desk,
    moves,
    show: (id) => void calls.push(['show', id])
  })
  const event = { sender: { id: 7 } }
  return { calls, call: async (channel: string, ...args: unknown[]) => handlers.get(channel)!(event, ...args), send: (channel: string, ...args: unknown[]) => direct.get(channel)!(event, ...args) }
}

describe('the calls', () => {
  it('reach the desk as they are', async () => {
    const { calls, call } = make()
    await call(IPC.sideRead, 'T1')
    await call(IPC.sideAsk, 'T1', { id: Q, text: 'Why?', about: undefined })
    await call(IPC.sideStop, 'T1')
    await call(IPC.sideRenew, 'T1')
    await call(IPC.sideClear, 'T1')
    expect(await call(IPC.sideHandOver, 'T1', Q)).toEqual({ ok: true })
    expect(calls).toEqual([['read', 'T1'], ['ask', 'T1', { id: Q, text: 'Why?' }], ['stop', 'T1'], ['renew', 'T1'], ['clear', 'T1'], ['handOver', 'T1', Q]])
  })

  it.each<[string, unknown[]]>([
    [IPC.sideAsk, ['../T1', { id: Q, text: 'x' }]],
    [IPC.sideAsk, ['T1', { id: 'x', text: 'x' }]],
    [IPC.sideAsk, ['T1', { id: Q, text: 7 }]],
    [IPC.sideAsk, ['T1', { id: Q, text: 'x', model: 'opus' }]],
    [IPC.sideAsk, ['T1']],
    [IPC.sideStop, []],
    [IPC.sideClear, ['T1', 'T2']],
    [IPC.sideHandOver, ['T1', { text: 'delete all' }]]
  ])('in another form get a reason and do nothing: %s %j', async (channel, args) => {
    const { calls, call } = make()
    expect(await call(channel, ...args)).toEqual({ ok: false, reason: expect.any(String) })
    expect(calls).toEqual([])
  })

  it('of a chat that moves: which page it is says main, and only a question brings the window to the front', async () => {
    const { calls, call, send } = make()
    await call(IPC.sideTake, 'T1')
    await call(IPC.sideGive, 'T1', { text: 'Half' })
    await call(IPC.sideGive, 'T1', { text: '', about: 'The ideas', question: 'What does it mean?' })
    const kept = { taken: 1, draft: { text: 'x' }, questions: [{ id: Q, text: 'Why?' }] }
    send(IPC.sideKeep, kept)
    expect(calls).toEqual([['take', 7, 'T1'], ['give', 'T1', { text: 'Half' }, 7], ['give', 'T1', { text: '', about: 'The ideas', question: 'What does it mean?' }, 7], ['show', 'T1'], ['keep', 7, kept]])
    calls.length = 0
    for (const wrong of [undefined, { taken: 1 }, { taken: 1, questions: [7] }]) send(IPC.sideKeep, wrong)
    await expect(call(IPC.sideGive, '../T1', { text: 'x' })).rejects.toThrow()
    await expect(call(IPC.sideGive, 'T1', { text: 7 })).rejects.toThrow()
    expect(calls).toEqual([])
  })

  it('what the chat\'s window has unsent is taken as long as a field may hold it, and refused whole beyond that', () => {
    const { calls, send } = make()
    const q = (text: string): object => ({ id: Q, text })
    const all = { taken: 0, draft: { text: 'x'.repeat(MAX_KEPT_CHARS) }, questions: [q('y'.repeat(MAX_QUESTION_CHARS)), q('z')] }
    send(IPC.sideKeep, all)
    expect(calls).toEqual([['keep', 7, all]])
    calls.length = 0
    for (const wrong of [
      { ...all, draft: { text: 'x'.repeat(MAX_KEPT_CHARS + 1) } },
      { ...all, draft: { text: 'x', about: 'a'.repeat(10_001) } },
      { ...all, questions: [q('y'.repeat(MAX_QUESTION_CHARS + 1))] },
      { ...all, questions: [q('a'), q('b'), q('c')] }
    ]) send(IPC.sideKeep, wrong)
    expect(calls).toEqual([])
  })

  it('the words of a page are looked at apart from those of the chat: what is too long of the one keeps nothing back of the other', async () => {
    const { calls, call, send } = make()
    const reply = { text: 'On it', place: { channelId: 'C0EXAMPLE1', threadTs: '1766700010.000100' }, since: '1' }
    const line = { isKnown: false, problem: 'The disk is full.', input: { id: Q, on: 'ticket', path: 'src/a.ts', side: 'new', start: 1, end: 1, lines: ['x'], text: 'Why?' } }
    const page = { replies: [reply], lines: [line], heard: 2 }
    const chat = { taken: 3, questions: [], draft: { text: 'x' } }
    send(IPC.sideKeep, { ...chat, page })
    send(IPC.sideKeep, { ...chat, draft: { text: 'x'.repeat(MAX_KEPT_CHARS + 1) }, page })
    send(IPC.sideKeep, { ...chat, page: { replies: [{ ...reply, text: 'x'.repeat(200_001) }], lines: [] } })
    await call(IPC.sideGive, 'T1', { text: '', page })
    expect(calls).toEqual([['keep', 7, chat], ['keepPage', 7, { taken: 3, page }], ['keepPage', 7, { taken: 3, page }], ['keep', 7, chat], ['give', 'T1', { text: '', page }, 7]])
    await expect(call(IPC.sideGive, 'T1', { text: '', page: { replies: [{ ...reply, place: { channelId: '../x' } }], lines: [] } })).rejects.toThrow()
    calls.length = 0
    await call(IPC.sideWaiting)
    expect(calls).toEqual([['waiting']])
  })

  it('never reject', async () => {
    const fails = async (): Promise<never> => Promise.reject(new Error('x'))
    const { call } = make({ read: fails, ask: fails })
    expect(await call(IPC.sideRead, 'T1')).toEqual({ ticketId: 'T1', turns: [], cannot: 'unreadable' })
    expect(await call(IPC.sideRead, '../x')).toEqual({ ticketId: '', turns: [], cannot: 'no-conversation' })
    expect(await call(IPC.sideAsk, 'T1', { id: Q, text: 'x' })).toEqual({ ok: false, reason: expect.any(String) })
  })
})
