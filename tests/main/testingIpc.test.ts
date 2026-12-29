import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TEXT_IN_PROMPT } from '@shared/planRequest'
import { IPC, REFRESH_REFUSED, type Refusal, type TestingNotes } from '@shared/ipc'
import type { CodeLook } from '@shared/testing/look'
import { stepKey, type PlanStep } from '@shared/testing/plan'
import { createTicketStore, PLAN_NOTE, TICKS_NOTE, type TicketStore } from '../../src/main/store/ticketStore'
import { ASK_RUNS_PROMPT, ASK_TEST_PLAN_PROMPT, registerTesting } from '../../src/main/testing/testingIpc'

const byHand: PlanStep = { name: 'Look at 420 px', how: 'No row may be cut.' }
const unit: PlanStep = { name: 'Unit $(rm -rf x)', command: 'npx vitest run' }
let root: string
let store: TicketStore
let look: CodeLook
let isRunning: boolean
const prefill = vi.fn()
const copy = vi.fn()
let wantsNotes = true
const handlers = new Map<string, (args: unknown[]) => Promise<unknown>>()
const call = <T>(channel: string, ...args: unknown[]): Promise<T> => handlers.get(channel)!(args) as Promise<T>
const tick = (key: string, on: boolean): Promise<TestingNotes | Refusal> => call(IPC.testingTick, 'T', key, on)

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'td-testing-'))
  store = createTicketStore(root)
  await store.upsert({ id: 'T', source: 'manual', key: 'TD-1', title: 'x', worktreePath: '/work/shop', createdAt: 1, updatedAt: 1, done: false })
  await store.updateNote('T', PLAN_NOTE, () => ({ steps: [unit, byHand], updatedAt: 1 }))
  look = { at: 5, tree: 'A' }
  isRunning = true
  copy.mockReset()
  wantsNotes = true
  prefill.mockReset().mockReturnValue('ok')
  registerTesting({
    handle: (channel, schema, fn) => void handlers.set(channel, async (args) => fn(schema.parse(args) as never)),
    store,
    sessions: { isRunning: () => isRunning, prefill },
    codeWatch: { look: async () => look },
    saw: { saw: async (id) => ({ at: 9, hasChange: id === 'T', uncommitted: 1 }) },
    copy,
    wantsNotes: async () => wantsNotes,
    now: () => 9
  })
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

describe('what the app saw', () => {
  it('is asked for one ticket, by its id', async () => {
    expect(await call(IPC.testingSaw, 'T')).toEqual({ at: 9, hasChange: true, uncommitted: 1 })
    await expect(call(IPC.testingSaw, '../T')).rejects.toThrow()
  })
})

describe('a tick of the user', () => {
  it('is kept with the code that was there, and can be taken back', async () => {
    const key = stepKey(byHand)
    expect(await tick(key, true)).toMatchObject({ ticks: [{ key, at: 9, tree: 'A' }] })
    look = { at: 6, tree: 'B' }
    expect(await tick(key, true)).toMatchObject({ ticks: [{ key, at: 9, tree: 'B' }] })
    expect(await tick(key, false)).toMatchObject({ ticks: [] })
  })
  it('is refused for a command, for a step that Claude has changed, and when the app cannot see the code', async () => {
    expect(await tick(stepKey(unit, '/work/shop'), true)).toEqual({ refused: 'Only a step by hand can be ticked.' })
    expect(await tick(stepKey({ ...byHand, how: 'All is well.' }), true)).toMatchObject({ refused: expect.stringContaining('changed this step') })
    look = { at: 6, problem: 'slow' }
    expect(await tick(stepKey(byHand), true)).toMatchObject({ refused: expect.stringContaining('cannot look at the code') })
    expect(await store.readNote('T', TICKS_NOTE)).toBeNull()
  })
  it('stands in a file for this user alone', async () => {
    await tick(stepKey(byHand), true)
    expect(JSON.parse(await readFile(join(root, 'tickets', 'T', 'ticks.json'), 'utf8'))).toMatchObject({ ticks: [{ tree: 'A' }] })
  })
})

describe.each([
  ['"Ask Claude to run what is left"', IPC.testingAskRuns, ASK_RUNS_PROMPT, 'tests'],
  ['"Ask Claude for a test plan"', IPC.testingAskPlan, ASK_TEST_PLAN_PROMPT, 'test-plan']
])('%s', (_name, channel, words, kind) => {
  it('types the words of the app alone, and nothing of the plan', async () => {
    await call(channel, 'T')
    expect(prefill).toHaveBeenCalledExactlyOnceWith('T', words, kind)
    expect(words).not.toMatch(/[\r\n$`]/)
  })
  it('needs a session', async () => {
    isRunning = false
    await expect(call(channel, 'T')).rejects.toThrow('Session not running')
    expect(prefill).not.toHaveBeenCalled()
  })
  it('types nothing while Claude waits for an answer, and says so in the words of Refresh', async () => {
    await store.appendEvent('T', { kind: 'permission-request', at: 5, sessionId: 's', tool: 'Bash', input: {} })
    await expect(call(channel, 'T')).rejects.toThrow(REFRESH_REFUSED.question)
    expect(prefill).not.toHaveBeenCalled()
    await store.appendEvent('T', { kind: 'turn-stop', at: 6, sessionId: 's', backgroundTasks: [] })
    await call(channel, 'T')
    expect(prefill).toHaveBeenCalledTimes(1)
  })
  it.each([['text-in-prompt', TEXT_IN_PROMPT], ['not-ready', REFRESH_REFUSED.notReady]])('that was not typed (%s) says why', async (outcome, why) => {
    prefill.mockReturnValue(outcome)
    await expect(call(channel, 'T')).rejects.toThrow(why)
  })
  it('is nothing for the watcher', async () => {
    await expect(call(channel, 'watcher')).rejects.toThrow()
  })
})

it('the request for a test plan names the tool, and how a test has to run so that the app can follow it', () => {
  expect(ASK_TEST_PLAN_PROMPT).toContain('update_summary')
  expect(ASK_TEST_PLAN_PROMPT).toMatch(/command of its own, without a pipe and with nothing else in the line/)
})

it('the request for a test plan is refused while Claude is not offered to write one, whatever the window thinks', async () => {
  wantsNotes = false
  await expect(call(IPC.testingAskPlan, 'T')).rejects.toThrow('Let Claude write the test plan and findings')
  expect(prefill).not.toHaveBeenCalled()
  await call(IPC.testingAskRuns, 'T')
  expect(prefill).toHaveBeenCalledTimes(1)
})

describe('"Copy" beside a command', () => {
  const ran = (toolUseId: string, command: unknown) => store.appendEvent('T', { kind: 'tool-start', at: 5, sessionId: 's', toolUseId, tool: 'Bash', input: { command } })
  it('puts the command of that run on the clipboard, as it is shown: the window only says which', async () => {
    await ran('u1', 'npm test')
    await ran('u2', "python3 - <<'E'\n    x = 1 \u202e\nE\nnpm test | tail -1")
    expect(await call(IPC.testingCopyCommand, 'T', 'u1')).toEqual({ copied: true })
    copy.mockReset()
    // What is copied is what stands there, and it says that this is not letter for letter.
    expect(await call(IPC.testingCopyCommand, 'T', 'u2')).toEqual({ copied: true, hasSigns: true })
    expect(copy).toHaveBeenCalledExactlyOnceWith("python3 - <<'E'\n    x = 1 \u27E8U+202E\u27E9\nE\nnpm test | tail -1")
  })
  it('says so when another command ran than the one that was asked for', async () => {
    await ran('u1', 'npm test')
    await store.appendEvent('T', { kind: 'tool-end', at: 6, sessionId: 's', toolUseId: 'u1', tool: 'Bash', ok: true, end: 'whole', isOther: true })
    expect(await call(IPC.testingCopyCommand, 'T', 'u1')).toEqual({ copied: true, isOther: true })
  })
  it('copies nothing of a command that the log has only the beginning of, nor of a call that is not there or is no command', async () => {
    await ran('u1', `npm test xx… [5009 characters, SHA-256 ${'a1'.repeat(32)}]`)
    expect(await call(IPC.testingCopyCommand, 'T', 'u1')).toEqual({ refused: 'The app kept only the beginning of this command.' })
    await store.appendEvent('T', { kind: 'tool-start', at: 5, sessionId: 's', toolUseId: 'u3', tool: 'Read', input: { file_path: '/x', command: 'x' } })
    for (const id of ['u9', 'u3']) expect(await call(IPC.testingCopyCommand, 'T', id)).toEqual({ refused: 'This command is not in the log any more.' })
    await expect(call(IPC.testingCopyCommand, '../T', 'u1')).rejects.toThrow()
    expect(copy).not.toHaveBeenCalled()
  })
})
