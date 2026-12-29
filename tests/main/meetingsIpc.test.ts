import { describe, expect, it, vi } from 'vitest'
import { IPC } from '@shared/ipc'
import { registerMeetingsIpc, SETTINGS_PAGES } from '../../src/main/meetings/meetingsIpc'
import { whyRefused } from '../../src/main/windows/gate'

const make = () => {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  const desk = { view: vi.fn(), use: vi.fn(), again: vi.fn(), open: vi.fn() }
  const openSettings = vi.fn(async () => undefined)
  registerMeetingsIpc({ ipcMain: { handle: (channel, fn) => void handlers.set(channel, fn), on: () => undefined }, desk, openSettings })
  return { desk, openSettings, call: (channel: string, ...args: unknown[]) => handlers.get(channel)!(undefined, ...args) }
}

describe('what a window can ask of the meetings', () => {
  it('one of the ways, a meeting by its id, and two pages of the System Settings', () => {
    const { desk, openSettings, call } = make()
    call(IPC.meetingsUse, 'mac')
    call(IPC.meetingsOpen, 'e1')
    call(IPC.meetingsGoTo, 'privacy')
    call(IPC.meetingsGoTo, 'accounts')
    expect([desk.use.mock.calls, desk.open.mock.calls]).toEqual([[['mac']], [['e1']]])
    expect(openSettings.mock.calls).toEqual([[SETTINGS_PAGES.privacy], [SETTINGS_PAGES.accounts]])
    for (const url of Object.values(SETTINGS_PAGES)) expect(url).toMatch(/^x-apple\.systempreferences:com\.apple\.[\w.-]+(\?\w+)?$/)
  })

  it('and nothing else', () => {
    const { desk, openSettings, call } = make()
    for (const bad of ['yes', '', undefined, { from: 'mac' }]) expect(() => call(IPC.meetingsUse, bad)).toThrow()
    for (const bad of ['', 5, undefined, 'x'.repeat(3000)]) expect(() => call(IPC.meetingsOpen, bad)).toThrow()
    for (const bad of ['https://evil.example', 'toString', undefined]) expect(() => call(IPC.meetingsGoTo, bad)).toThrow()
    expect([desk.use, desk.open, openSettings].map((f) => f.mock.calls)).toEqual([[], [], []])
  })

  it('from a small window none of it', () => {
    const windows = { whose: () => ({ is: 'small' as const, ticketId: 'A' }), holderOf: () => undefined, isResting: () => false }
    for (const channel of [IPC.meetingsRead, IPC.meetingsUse, IPC.meetingsAgain, IPC.meetingsOpen, IPC.meetingsGoTo]) expect(whyRefused(windows as never, channel, 1, 'A')).toBeDefined()
  })
})
