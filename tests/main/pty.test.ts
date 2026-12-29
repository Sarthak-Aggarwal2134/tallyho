import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nodePtyFactory } from '../../src/main/sessions/pty'

// The native module is never loaded here: only what the wrapper makes of an exit is tested.
const native = vi.hoisted(() => ({ end: undefined as ((e: { exitCode: number; signal?: number }) => void) | undefined }))
vi.mock('node-pty', () => ({
  spawn: () => ({ pid: 1, onData: () => undefined, onExit: (cb: typeof native.end) => void (native.end = cb), write: () => undefined, resize: () => undefined, kill: () => undefined })
}))

beforeEach(() => void (native.end = undefined))

describe('the exit code of a process', () => {
  it.each([
    ['left by itself', { exitCode: 0, signal: 0 }, 0],
    ['failed', { exitCode: 1, signal: 0 }, 1],
    // node-pty reports 0 with the signal: macOS kills a program it does not trust this way, which is not a clean exit.
    ['was killed', { exitCode: 0, signal: 9 }, 137]
  ])('that %s', async (_n, end, code) => {
    const seen: number[] = []
    nodePtyFactory('/bin/claude', [], { cwd: '/', env: {}, cols: 80, rows: 24 }).onExit((e) => seen.push(e.exitCode))
    await vi.waitFor(() => expect(native.end).toBeDefined())
    native.end?.(end)
    expect(seen).toEqual([code])
  })
})
