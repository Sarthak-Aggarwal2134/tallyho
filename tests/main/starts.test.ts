// A Start or Resume that is on its way while the page of its ticket changes windows: the page that comes knows of it, and why it failed is said
// where the page is by then.
import { beforeEach, describe, expect, it } from 'vitest'
import { FOLDER_GONE, IPC, START_CANCELLED } from '@shared/ipc'
import { createWindows, type AppWindow, type Windows } from '../../src/main/windows/registry'
import { createStarts } from '../../src/main/windows/starts'

type Fake = AppWindow & { got: unknown[][] }
const fake = (id: number): Fake => {
  const got: unknown[][] = []
  return { id, got, isDestroyed: () => false, isFocused: () => false, canBeSeen: () => true, send: (...m) => void got.push(m), show: () => undefined, onMinimize: () => undefined }
}
const on = (w: Fake, channel: string): unknown[][] => w.got.filter(([c]) => c === channel).map((m) => m.slice(1))

let windows: Windows
let [app, one, two] = [fake(1), fake(2), fake(3)]
let starts: ReturnType<typeof createStarts>
let end: { ok(value?: unknown): void; fail(err: Error): void }
let calls: number
const handlers = new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>()
const call = (w: Fake, channel: string, ...args: unknown[]): Promise<unknown> => handlers.get(channel)!({ sender: w }, ...args)
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve))
beforeEach(() => {
  windows = createWindows()
  ;[app, one, two] = [fake(1), fake(2), fake(3)]
  windows.setApp(app)
  calls = 0
  starts = createStarts({ windows, lookAtFolder: async (id) => ({ is: 'there', of: id }) as never, now: () => 50 })
  const ipc = starts.through({ handle: (c, f) => void handlers.set(c, f as never), on: () => undefined })
  for (const channel of [IPC.ticketsStart, IPC.ticketsResume, IPC.ticketsRestore, IPC.ticketsMarkDone])
    ipc.handle(channel, () => (calls++, new Promise((resolve, reject) => void (end = { ok: resolve, fail: reject }))))
})

describe('a start that is on its way', () => {
  it('is known to a page that comes now, and told to every window but the one that has pressed', async () => {
    windows.give('B', two)
    const done = call(app, IPC.ticketsStart, 'A', { mode: 'no-copy' })
    expect(starts.all()).toEqual({ A: 50 })
    expect([app, two].map((w) => on(w, IPC.ticketsOnStarting))).toEqual([[], [['A', 50]]])
    end.ok('the ticket')
    expect(await done).toBe('the ticket')
    // Claude Code has not written yet, and the windows hear of that by themselves.
    expect([starts.all(), on(two, IPC.ticketsOnStarting)]).toEqual([{}, [['A', 50]]])
  })

  it('goes on beside a second press, whose refusal is its own', async () => {
    windows.give('B', two)
    void call(app, IPC.ticketsStart, 'A', {})
    const first = end
    const second = call(app, IPC.ticketsResume, 'A').catch((e: Error) => e.message)
    end.fail(new Error('Session already running'))
    expect(await second).toBe('Session already running')
    expect([starts.all(), on(two, IPC.ticketsOnStarting), on(two, IPC.ticketsOnStartFailed)]).toEqual([{ A: 50 }, [['A', 50]], []])
    first.ok()
  })

  it('other calls are none', () => {
    void call(app, IPC.ticketsMarkDone, 'A')
    expect([starts.all(), calls]).toEqual([{}, 1])
  })
})

describe('why it failed', () => {
  it('is said where the page is by then: in the window that the ticket went out to', async () => {
    const done = call(app, IPC.ticketsStart, 'A', { mode: 'no-copy' }).catch((e: Error) => e.message)
    windows.give('A', one, 'ticket')
    end.fail(new Error('Setup command failed'))
    expect(await done).toBe('Setup command failed')
    await settle()
    expect(on(one, IPC.ticketsOnStartFailed)).toEqual([['A', { message: 'Setup command failed', options: { mode: 'no-copy' } }]])
    expect([on(app, IPC.ticketsOnStartFailed), on(one, IPC.ticketsOnStarting).at(-1), starts.all()]).toEqual([[], ['A', null], {}])
  })

  it('and in the app, when the window that pressed is closed, with what can be made again of its folder', async () => {
    windows.give('A', one, 'ticket')
    const done = call(one, IPC.ticketsResume, 'A').catch(() => undefined)
    windows.takeBack('A')
    end.fail(new Error(`${FOLDER_GONE}: /w`))
    await done
    await settle()
    expect(on(app, IPC.ticketsOnStartFailed)).toEqual([['A', { message: `${FOLDER_GONE}: /w`, folder: { is: 'there', of: 'A' } }]])
  })

  it('a folder that could not be made again is an answer, and is told in the same way', async () => {
    windows.give('A', one, 'ticket')
    const done = call(one, IPC.ticketsRestore, 'A', 'seal')
    windows.takeBack('A')
    end.ok({ ok: false, folder: { is: 'gone' } })
    await done
    await settle()
    expect(on(app, IPC.ticketsOnStartFailed)).toEqual([['A', { message: FOLDER_GONE, folder: { is: 'gone' } }]])
  })

  it('is not told twice to the page that has pressed, nor when he has marked it done meanwhile', async () => {
    const done = call(app, IPC.ticketsResume, 'A').catch(() => undefined)
    end.fail(new Error('No'))
    await done
    windows.give('A', one, 'ticket')
    const cancelled = call(app, IPC.ticketsResume, 'A').catch(() => undefined)
    end.fail(new Error(START_CANCELLED))
    await cancelled
    await settle()
    expect([on(app, IPC.ticketsOnStartFailed), on(one, IPC.ticketsOnStartFailed), on(one, IPC.ticketsOnStarting)]).toEqual([[], [], [['A', 50], ['A', null]]])
  })
})
