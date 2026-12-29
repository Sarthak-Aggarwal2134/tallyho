import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC, type TdApi } from '@shared/ipc'

const electron = vi.hoisted(() => ({
  exposed: undefined as unknown,
  invoke: vi.fn(),
  on: vi.fn(),
  removeListener: vi.fn(),
  getPathForFile: vi.fn()
}))
vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: (_name: string, api: unknown) => void (electron.exposed = api) },
  ipcRenderer: { invoke: electron.invoke, send: vi.fn(), on: electron.on, removeListener: electron.removeListener },
  webUtils: { getPathForFile: electron.getPathForFile }
}))

let td: TdApi

beforeEach(async () => {
  electron.invoke.mockReset().mockResolvedValue({ ok: true })
  electron.getPathForFile.mockReset()
  await import('../../src/preload/index')
  td = electron.exposed as TdApi
})

describe('files dropped on the terminal', () => {
  it('go to main as paths only, and the page gets main’s answer', async () => {
    const files = [new File(['a'], 'a.png'), new File(['b'], 'b.txt')]
    electron.getPathForFile.mockImplementation((f: File) => `/Users/x/${f.name}`)
    expect(await td.terminal.dropFiles('T-1', files)).toEqual({ ok: true })
    expect(electron.invoke.mock.calls).toEqual([[IPC.terminalDropFiles, 'T-1', ['/Users/x/a.png', '/Users/x/b.txt']]])
  })

  it('that are not on disk, or are no files at all, go as an empty path, which main refuses', async () => {
    electron.getPathForFile.mockImplementation((f: unknown) => {
      if (f instanceof File) return ''
      throw new TypeError('not a File')
    })
    await td.terminal.dropFiles('T-1', [new File(['a'], 'made-up.png'), '/etc/passwd' as unknown as File])
    expect(electron.invoke.mock.calls).toEqual([[IPC.terminalDropFiles, 'T-1', ['', '']]])
  })

  it('are only taken from a real array: the bridge would run the page’s own `map`, and hand it our function', async () => {
    const map = vi.fn((pathOf: (f: unknown) => string) => [pathOf('x'), '/etc/passwd'])
    await td.terminal.dropFiles('T-1', { map, length: 1, 0: '/etc/passwd' } as unknown as File[])
    expect(map).not.toHaveBeenCalled()
    expect(electron.getPathForFile).not.toHaveBeenCalled()
    expect(electron.invoke.mock.calls).toEqual([[IPC.terminalDropFiles, 'T-1', []]])
  })
})

describe('files on the clipboard', () => {
  it('are told apart by their path, at once, and the page only hears yes or no', () => {
    const copied = [new File(['a'], 'a.png'), new File(['b'], 'b.txt')]
    const picture = new File(['c'], 'image.png')
    electron.getPathForFile.mockImplementation((f: File) => (f === picture ? '' : `/Users/x/${f.name}`))
    expect(td.terminal.onDisk(copied)).toBe(true)
    expect(td.terminal.onDisk([picture])).toBe(false)
    expect(td.terminal.onDisk([...copied, picture])).toBe(false)
    expect(td.terminal.onDisk([])).toBe(false)
    expect(td.terminal.onDisk({ map: () => ['/etc/passwd'], length: 1 } as unknown as File[])).toBe(false)
    expect(electron.invoke).not.toHaveBeenCalled()
  })
})

describe('pasted images', () => {
  it('go to main in one call', async () => {
    const [a, b] = [new Uint8Array([1]), new Uint8Array([2])]
    await td.terminal.pasteImage('T-1', a, b)
    expect(electron.invoke.mock.calls).toEqual([[IPC.terminalPasteImage, 'T-1', a, b]])
  })
})

describe('what the page can reach', () => {
  it('has nothing to say which ticket is open: main does not need to know', () => {
    expect(Object.keys(td)).not.toContain('ui')
    expect(Object.values(IPC).filter((channel) => channel.startsWith('ui:'))).toEqual([])
  })
})

describe('notices', () => {
  it('come to the page as main sends them, without the event, until it unsubscribes', () => {
    const cb = vi.fn()
    const off = td.system.onNotices(cb)
    const [channel, listener] = electron.on.mock.lastCall as [string, (...args: unknown[]) => void]
    expect(channel).toBe(IPC.systemOnNotices)
    listener({ sender: 'main' }, [{ ticketId: 'T-1', kind: 'new' }], false)
    listener({ sender: 'main' }, [], true)
    expect(cb.mock.calls).toEqual([[[{ ticketId: 'T-1', kind: 'new' }], false], [[], true]])
    off()
    expect(electron.removeListener).toHaveBeenCalledWith(IPC.systemOnNotices, listener)
  })
})
