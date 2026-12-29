// The window's calls about a board: what is not in the right form never reaches the desk, and nothing rejects.
import { describe, expect, it } from 'vitest'
import { IPC } from '@shared/ipc'
import type { BoardDesk } from '../../src/main/board/boardDesk'
import { registerBoardIpc } from '../../src/main/board/boardIpc'
import type { BoardPictures } from '../../src/main/board/boardPicture'

function make(over: Partial<BoardDesk> = {}, pictures: Partial<BoardPictures> = {}) {
  const calls: unknown[][] = []
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  const note = (name: string) => async (...args: unknown[]) => (calls.push([name, ...args]), { kept: null })
  const desk = { read: note('read'), draw: note('draw'), stop: note('stop'), step: note('step'), ...over } as unknown as BoardDesk
  registerBoardIpc({ ipcMain: { handle: (c, fn) => void handlers.set(c, fn) }, desk, pictures: { take: async (...args) => (calls.push(['take', ...args]), null), copy: async (...args) => (calls.push(['copy', ...args]), true), ...pictures } })
  return { calls, call: async (channel: string, ...args: unknown[]) => handlers.get(channel)!({ sender: { id: 7 } }, ...args) }
}

describe('the calls', () => {
  it('reach the desk with the ticket alone', async () => {
    const { calls, call } = make()
    expect(await call(IPC.boardRead, 'T1')).toEqual({ kept: null })
    await call(IPC.boardDraw, 'T1')
    expect(await call(IPC.boardStop, 'T1')).toBeUndefined()
    expect(calls).toEqual([['read', 'T1'], ['draw', 'T1'], ['stop', 'T1']])
  })

  it('for the code of a step reach it with its place on the board, and never with a path', async () => {
    const { calls, call } = make()
    const at = { drawnAt: 5, service: 0, step: 2 }
    await call(IPC.boardStep, 'T1', { ...at, file: '/etc/passwd' })
    expect(calls).toEqual([['step', 'T1', at]])
    for (const args of [['T1'], ['T1', 2], ['T1', { ...at, step: -1 }], ['T1', { ...at, step: 'x' }], ['../T1', at]]) expect(await call(IPC.boardStep, ...args)).toEqual({ is: 'unread' })
    expect(calls).toHaveLength(1)
    expect(await make({ step: async () => Promise.reject(new Error('x')) }).call(IPC.boardStep, 'T1', at)).toEqual({ is: 'unread' })
  })

  it('for the picture ask for a part of the window that asks, and hand back bytes and nothing else', async () => {
    const { calls, call } = make()
    const [part, png] = [{ x: 0, y: 43.5, width: 1512, height: 821 }, new Uint8Array([1, 2])]
    expect([await call(IPC.boardPicture, 'T1', part), await call(IPC.boardCopyPicture, 'T1', png)]).toEqual([null, true])
    expect(calls).toEqual([['take', 7, part], ['copy', png]])
    for (const args of [['T1'], ['../T1', part], ['T1', { ...part, x: -1 }], ['T1', { ...part, width: 0 }], ['T1', { ...part, height: Infinity }], ['T1', { ...part, width: 1e6 }]]) expect(await call(IPC.boardPicture, ...args)).toBeNull()
    for (const args of [['T1'], ['../T1', png], ['T1', '/etc/passwd'], ['T1', [1, 2]]]) expect(await call(IPC.boardCopyPicture, ...args)).toBe(false)
    expect(calls).toHaveLength(2)
    const fails = async (): Promise<never> => Promise.reject(new Error('x'))
    const bad = make({}, { take: fails, copy: fails })
    expect([await bad.call(IPC.boardPicture, 'T1', part), await bad.call(IPC.boardCopyPicture, 'T1', png)]).toEqual([null, false])
  })

  it('in another form do nothing, and nothing rejects', async () => {
    const { calls, call } = make()
    for (const args of [['../T1'], [], ['T1', 'opus'], [7]]) {
      for (const channel of [IPC.boardRead, IPC.boardDraw]) expect(await call(channel, ...args)).toEqual({ kept: null, cannot: expect.any(String) })
      expect(await call(IPC.boardStop, ...args)).toBeUndefined()
    }
    expect(calls).toEqual([])
    const fails = async (): Promise<never> => Promise.reject(new Error('x'))
    const bad = make({ read: fails, draw: fails, stop: fails })
    for (const channel of [IPC.boardRead, IPC.boardDraw]) expect(await bad.call(channel, 'T1')).toEqual({ kept: null, cannot: expect.any(String) })
    expect(await bad.call(IPC.boardStop, 'T1')).toBeUndefined()
  })
})
