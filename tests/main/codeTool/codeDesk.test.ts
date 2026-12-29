// What stands between Claude and the code index: it answers in time, whatever becomes of the index, and never with an error.
import type { CodeAsk, Told } from '@shared/codeTool'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCodeDesk, NOT_NOW, STILL_READING } from '../../../src/main/codeTool/codeDesk'

const FIND: CodeAsk = { ask: 'find', name: 'load' }
const world = (tell: (ask: CodeAsk & { dir: string }) => Promise<Told>) => {
  const asked = vi.fn(tell)
  const errors: unknown[] = []
  let isOn = true
  const desk = createCodeDesk({ tell: asked, isOn: async () => isOn, waitMs: 20_000, onError: (e) => errors.push(e) })
  return { desk, asked, errors, turnOff: () => (isOn = false) }
}
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

it('asks about the folder of whoever asks, and about nothing else', async () => {
  const { desk, asked } = world(async () => ({ text: 'a.ts:1 load()' }))
  expect(await desk.ask('/work/a', { ...FIND, dir: '/etc' } as CodeAsk)).toBe('a.ts:1 load()')
  expect(asked).toHaveBeenCalledWith({ dir: '/work/a', ask: 'find', name: 'load' })
})

describe('a first reading that takes long', () => {
  it('says so after twenty seconds, and the same question again waits for the same answer', async () => {
    let settle: (told: Told) => void = () => undefined
    const { desk, asked } = world(() => new Promise((r) => (settle = r)))
    const first = desk.ask('/work/a', FIND)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(await first).toBe(STILL_READING)
    const again = desk.ask('/work/a', FIND)
    expect(asked).toHaveBeenCalledTimes(1)
    settle({ text: 'found' })
    expect(await again).toBe('found')
    // Once it is answered, the next one is a new one: the code may have changed.
    void desk.ask('/work/a', FIND)
    await vi.advanceTimersByTimeAsync(0)
    expect(asked).toHaveBeenCalledTimes(2)
  })
})

describe('an index that fails', () => {
  it('gives a sentence and no error, whatever happened, and the log gets the reason', async () => {
    const { desk, errors } = world(async () => Promise.reject(new Error('This folder has more code than the index has memory for.')))
    expect(await desk.ask('/work/a', FIND)).toBe(NOT_NOW)
    expect(errors).toHaveLength(1)
  })
  it('one that fails after nobody waits any more is no unhandled rejection', async () => {
    let fail: (e: Error) => void = () => undefined
    const { desk, errors } = world(() => new Promise((_, r) => (fail = r)))
    const said = desk.ask('/work/a', FIND)
    await vi.advanceTimersByTimeAsync(20_000)
    await said
    fail(new Error('gone'))
    await vi.advanceTimersByTimeAsync(0)
    expect(errors).toHaveLength(1)
  })
})

describe('who gets the tool', () => {
  it('everybody, but not when the user has turned it off', async () => {
    const { desk, turnOff } = world(async () => ({ text: 'x' }))
    expect(await desk.isOffered('/work/repo')).toBe(true)
    turnOff()
    expect(await desk.isOffered('/work/repo')).toBe(false)
  })
  it('not in a repo in which it found no code before, whichever worktree of it that was', async () => {
    const { desk } = world(async ({ dir }) => (dir === '/work/docs-1' ? { text: 'No code.', hasNoCode: true } : { text: 'x' }))
    await desk.ask('/work/docs-1', FIND, '/work/docs')
    await desk.ask('/work/app-1', FIND, '/work/app')
    expect(await desk.isOffered('/work/docs')).toBe(false)
    expect(await desk.isOffered('/work/app')).toBe(true)
  })
  it('settings that cannot be read stop nothing: then there is no tool', async () => {
    const desk = createCodeDesk({ tell: vi.fn(), isOn: () => Promise.reject(new Error('unreadable')), onError: () => undefined })
    expect(await desk.isOffered('/work/repo')).toBe(false)
  })
})
