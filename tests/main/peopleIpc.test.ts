// The window's calls about "What people get": what reaches the desk, and what never does.
import { describe, expect, it, vi } from 'vitest'
import { IPC } from '@shared/ipc'
import { registerPeopleIpc } from '../../src/main/people/peopleIpc'

function calls(fails = false) {
  const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>()
  const fn = (name: string) => vi.fn(async (...args: unknown[]) => (fails ? Promise.reject(new Error('no')) : { name, args }))
  const desk = { read: fn('read'), follow: fn('follow'), lookAgain: fn('lookAgain'), stop: fn('stop'), mark: fn('mark'), whose: fn('whose'), toClaude: fn('toClaude') }
  registerPeopleIpc({ ipcMain: { handle: (channel: string, h: never) => void handlers.set(channel, h) } as never, desk: desk as never })
  return { desk, ask: (channel: string, ...args: unknown[]) => handlers.get(channel)!({ sender: { id: 1 } }, ...args) }
}
const AT = { list: 5, row: 1, readAt: 6 }

describe('the calls', () => {
  it('reach the desk with the ticket, the row as it was shown, and the user\'s word', async () => {
    const { desk, ask } = calls()
    await ask(IPC.peopleFollow, 'T1')
    await ask(IPC.peopleAgain, 'T1', 5, true)
    await ask(IPC.peopleMark, 'T1', AT, 'not so')
    await ask(IPC.peopleMark, 'T1', AT, null)
    await ask(IPC.peopleWhose, 'T1', 5, 'Refund page', 'tests')
    await ask(IPC.peopleToClaude, 'T1', AT)
    await ask(IPC.peopleStop, 'T1')
    expect([desk.follow, desk.lookAgain, desk.mark, desk.whose, desk.toClaude, desk.stop].map((f) => f.mock.calls)).toEqual([[['T1']], [['T1', 5, true]], [['T1', AT, 'not so'], ['T1', AT, null]], [['T1', 5, 'Refund page', 'tests']], [['T1', AT]], [['T1']]])
  })
  it('in another form do nothing, a text for the terminal among them, and nothing rejects', async () => {
    const { desk, ask } = calls()
    for (const args of [['../x'], [7], [], ['T1', 'more']]) expect(await ask(IPC.peopleFollow, ...args)).toMatchObject({ now: null, cannot: expect.any(String) })
    expect(await ask(IPC.peopleMark, 'T1', AT, 'wonderful')).toMatchObject({ now: null })
    expect(await ask(IPC.peopleToClaude, 'T1', { ...AT, text: 'rm -rf' })).toMatchObject({ ok: false })
    expect(await ask(IPC.peopleWhose, 'T1', 5, 'x', 'mine')).toMatchObject({ now: null })
    for (const f of Object.values(desk)) expect(f).not.toHaveBeenCalled()
    const broken = calls(true)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(await broken.ask(IPC.peopleRead, 'T1')).toMatchObject({ now: null, cannot: expect.any(String) })
    expect(await broken.ask(IPC.peopleToClaude, 'T1', AT)).toMatchObject({ ok: false })
    vi.restoreAllMocks()
  })
})
