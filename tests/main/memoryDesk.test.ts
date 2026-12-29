import { execFileSync } from 'node:child_process'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { chmod, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { TdEvent } from '@shared/events'
import type { MemoryReading } from '@shared/memory'
import type { TicketSummary } from '@shared/summary'
import { AGAIN_MS } from '../../src/main/memory/memoryDesk'
import { memoryWorld, MODEL, session, settled, type World } from './memoryWorld'

const S = session()
const readingOf = async (w: World, id = 'T1'): Promise<MemoryReading> => (await w.desk.read(id)).reading
const UNKNOWN: MemoryReading = { is: 'unknown' }

/** A world in which Claude has answered once, and holds this much. */
async function answered(tokens = 340_000, over: Parameters<typeof memoryWorld>[1] = {}): Promise<World> {
  const w = await memoryWorld(undefined, over)
  w.record.set(S, { tokens, at: w.clock.now, model: MODEL })
  w.stop('T1')
  await settled()
  return w
}

describe('how full it is', () => {
  it('is not known before Claude has answered, and then it is what the record says, of what the hook said', async () => {
    const w = await memoryWorld()
    expect(await w.desk.read('T1')).toEqual({ ticketId: 'T1', reading: UNKNOWN, checkpoints: [] })
    w.record.set(S, { tokens: 340_000, at: 999_000, model: MODEL })
    w.stop('T1')
    await settled()
    expect(await readingOf(w)).toEqual({ is: 'known', tokens: 340_000, of: 400_000, limit: 'usual', at: 999_000 })
    expect(w.shown.at(-1)?.reading).toEqual(await readingOf(w))
  })

  it('is looked for where a session that was taken over was begun, below the top of its checkout', async () => {
    const seen: string[] = []
    const w = await memoryWorld({ T1: S }, { use: async (_projects, cwd) => (seen.push(cwd), undefined) })
    await w.store.update('T1', (t) => ({ ...t, startMode: 'taken-over', takenOver: { at: 1, folder: t.worktreePath!, cwd: '/work/T1/web', place: 'worktree' } }))
    w.stop('T1')
    await vi.waitFor(() => expect(seen).toEqual(['/work/T1/web']))
  })

  it('is out of the size where the user has Claude Code shorten, and never of more than the model holds', async () => {
    const w = await memoryWorld()
    w.record.set(S, { tokens: 340_000, at: 1, model: `${MODEL}-20261101` })
    await w.settings({ modelSettings: { [MODEL]: { autoCompactWindow: 500_000 } } })
    w.stop('T1', 1_000_000, `${MODEL}[1m]`)
    await settled()
    expect(await readingOf(w)).toMatchObject({ of: 500_000, limit: 'own' })
    await w.settings({ autoCompactWindow: 5_000_000 })
    w.stop('T1')
    await settled()
    expect(await readingOf(w)).toMatchObject({ of: 1_000_000, limit: 'own' })
    await w.settings({ autoCompactEnabled: false })
    w.stop('T1')
    await settled()
    expect(await readingOf(w)).toMatchObject({ of: 1_000_000, limit: 'off' })
  })

  it.each<[string, number, number, unknown, Partial<MemoryReading>]>([
    ['nothing is set and the model holds 1,000,000: the usual place', 340_000, 1_000_000, undefined, { of: 400_000, limit: 'usual' }],
    ['"auto" is set for the model', 340_000, 1_000_000, { autoCompactWindow: 900_000, modelSettings: { [MODEL]: { autoCompactWindow: 'auto' } } }, { of: 400_000, limit: 'usual' }],
    ['it holds just as much as the usual place', 400_000, 1_000_000, {}, { of: 400_000, limit: 'usual' }],
    ['it holds more, so it was not shortened there', 400_001, 1_000_000, {}, { of: 1_000_000, limit: 'unknown' }],
    ['the model holds more than 1,000,000', 340_000, 2_000_000, {}, { of: 400_000, limit: 'usual' }],
    ['the model holds less', 150_000, 200_000, {}, { of: 200_000, limit: 'unknown' }],
    ['the model holds a little less than 1,000,000', 340_000, 999_999, {}, { of: 999_999, limit: 'unknown' }],
    ['the settings are ambiguous', 340_000, 1_000_000, { modelSettings: { opus: { autoCompactWindow: 500_000 } } }, { of: 1_000_000, limit: 'unknown' }],
    ['the settings cannot be read', 340_000, 1_000_000, '{ "auto', { of: 1_000_000, limit: 'unknown' }],
    ['the user has set a size', 340_000, 1_000_000, { autoCompactWindow: 800_000 }, { of: 800_000, limit: 'own' }],
    ['the shortening is off', 340_000, 1_000_000, { autoCompactEnabled: false }, { of: 1_000_000, limit: 'off' }]
  ])('is out of what is certain when %s', async (_when, tokens, size, settings, expected) => {
    const w = await memoryWorld()
    if (settings !== undefined) await w.settings(settings)
    w.record.set(S, { tokens, at: 1, model: MODEL })
    w.stop('T1', size)
    await settled()
    expect(await readingOf(w)).toMatchObject({ is: 'known', tokens, ...expected })
    // The same after a start of the app.
    w.again()
    expect(await readingOf(w)).toMatchObject({ is: 'known', tokens, ...expected })
  })

  it.each([`${MODEL}[1m]`, 'my-gateway/big', 'my-gateway-opus', 'eu.anthropic.claude-opus-5-6-v1:0'])('counts the whole size for a model whose name says that the usual place may not be its own: %s', async (model) => {
    const w = await memoryWorld()
    w.record.set(S, { tokens: 340_000, at: 1, model })
    w.stop('T1', 1_000_000, model)
    await settled()
    expect(await readingOf(w)).toMatchObject({ of: 1_000_000, limit: 'unknown' })
    // The record has the name without the mark.
    w.record.set(S, { tokens: 340_000, at: 1, model: model.replace('[1m]', '') })
    w.stop('T1', 1_000_000, model)
    await settled()
    expect(await readingOf(w)).toMatchObject({ of: 1_000_000, limit: 'unknown' })
  })

  it.each(['repo', 'work', 'organisation'])('takes neither the usual place nor the size of the user when settings that go before them may say otherwise: %s', async (whose) => {
    const w = await memoryWorld()
    w.record.set(S, { tokens: 340_000, at: 1, model: MODEL })
    await w.othersSet(whose as 'repo' | 'work' | 'organisation')
    for (const settings of [{}, { autoCompactWindow: 500_000 }, { autoCompactEnabled: false }]) {
      await w.settings(settings)
      w.stop('T1')
      await settled()
      expect(await readingOf(w)).toMatchObject({ of: 1_000_000, limit: 'unknown' })
      w.again()
      expect(await readingOf(w)).toMatchObject({ of: 1_000_000, limit: 'unknown' })
    }
  })

  it.each<[string, (w: World) => void]>([
    ['no hook has said how much the model holds', (w) => w.send('T1', { kind: 'turn-stop', backgroundTasks: [] }, { model: MODEL })],
    ['the size is in another form', (w) => w.send('T1', { kind: 'turn-stop', backgroundTasks: [] }, { model: MODEL, context_window: { context_window_size: '1M' } })],
    ['the size is that of another model', (w) => w.stop('T1', 500_000, 'claude-haiku-5-5')],
    ['the hook names no model', (w) => w.send('T1', { kind: 'turn-stop', backgroundTasks: [] }, { context_window: { context_window_size: 1_000_000 } })],
    ['the answer is larger than the size', (w) => w.stop('T1', 200_000)],
    ['the body is no object', (w) => w.desk.onEvent('T1', { kind: 'turn-stop', at: 1, sessionId: S, backgroundTasks: [] }, 'x')]
  ])('is not known when %s', async (_why, send) => {
    const w = await memoryWorld()
    w.record.set(S, { tokens: 340_000, at: 1, model: MODEL })
    send(w)
    await settled()
    expect(w.reads).toEqual([S])
    expect(await readingOf(w)).toEqual(UNKNOWN)
  })

  it('is no longer known when the record cannot be read: the old number would look as if it still held', async () => {
    const w = await answered()
    w.record.delete(S)
    w.stop('T1')
    await settled()
    expect(await readingOf(w)).toEqual(UNKNOWN)
  })

  it("takes nothing from a helper, whose model can hold another amount", async () => {
    const w = await memoryWorld()
    w.record.set(S, { tokens: 100_000, at: 1, model: MODEL })
    w.stop('T1')
    const helper = { model: MODEL, context_window: { context_window_size: 200_000 }, agent_id: 'h1' }
    w.send('T1', { kind: 'tool-start', toolUseId: 'c', tool: 'Read', input: {}, agentId: 'h1', agentType: 'Explore' } as TdEvent, helper)
    w.send('T1', { kind: 'helper-stop', agentId: 'h1', agentType: 'Explore' } as TdEvent, helper)
    // An event that does not say itself whose it is.
    w.send('T1', { kind: 'interrupt' } as TdEvent, helper)
    await settled()
    expect(await readingOf(w)).toMatchObject({ of: 400_000, limit: 'usual' })
  })

  it('is not known after a change of the model, until Claude has answered with the new one', async () => {
    const w = await answered()
    w.send('T1', { kind: 'model-switched', model: MODEL } as TdEvent)
    await settled()
    expect(await readingOf(w)).toMatchObject({ is: 'known' })
    w.send('T1', { kind: 'model-switched', model: 'claude-haiku-5-5' } as TdEvent)
    await settled()
    expect(await readingOf(w)).toEqual(UNKNOWN)
    w.record.set(S, { tokens: 150_000, at: 2, model: 'claude-haiku-5-5' })
    w.stop('T1', 200_000, 'claude-haiku-5-5')
    await settled()
    expect(await readingOf(w)).toMatchObject({ tokens: 150_000, of: 200_000 })
  })

  it('after /clear the number of the old conversation goes with the first message of the new one', async () => {
    const w = await answered()
    w.send('T1', { kind: 'prompt', text: 'go', fromHelper: false, sessionId: session(2) } as TdEvent)
    await settled()
    expect(await readingOf(w)).toEqual(UNKNOWN)
    expect(w.reads).toEqual([S])
  })

  it.each(['clear', 'resume'])('goes at once with /clear and /resume in the session (%s), also when a look or a turn that has just ended would read the old record again', async (reason) => {
    const w = await answered()
    w.stop('T1')
    w.send('T1', { kind: 'session-end', reason } as TdEvent)
    await settled()
    expect(await readingOf(w)).toEqual(UNKNOWN)
    expect(w.shown.at(-1)?.reading).toEqual(UNKNOWN)
    w.desk.look('T1')
    w.send('T1', { kind: 'interrupt' } as TdEvent)
    await settled()
    expect(await readingOf(w)).toEqual(UNKNOWN)
    // The user goes back into it.
    w.send('T1', { kind: 'prompt', text: 'go', fromHelper: false } as TdEvent)
    w.stop('T1')
    await settled()
    expect(await readingOf(w)).toMatchObject({ tokens: 340_000 })
    w.send('T1', { kind: 'session-end', reason } as TdEvent)
    await settled()
    w.again()
    expect(await readingOf(w)).toEqual(UNKNOWN)
  })

  it('stays away after /clear twice without a message between, also when a turn ends that the user did not begin', async () => {
    const w = await answered()
    w.send('T1', { kind: 'session-end', reason: 'clear' } as TdEvent)
    w.send('T1', { kind: 'session-end', reason: 'clear', sessionId: session(2) } as TdEvent)
    w.send('T1', { kind: 'prompt', text: '<agent-message>', fromHelper: true, sessionId: session(3) } as TdEvent)
    w.stop('T1')
    await settled()
    expect(await readingOf(w)).toEqual(UNKNOWN)
    expect(w.reads).toEqual([S])
  })

  it('an end of the process keeps the number: the conversation is the same with the next Resume', async () => {
    const w = await answered()
    w.send('T1', { kind: 'session-end', reason: 'prompt_input_exit' } as TdEvent)
    await settled()
    expect(await readingOf(w)).toMatchObject({ tokens: 340_000 })
    w.send('T1', { kind: 'session-end', reason: 'clear' } as TdEvent)
    w.desk.onRunning(['T1'])
    await settled()
    expect(await readingOf(w)).toMatchObject({ tokens: 340_000 })
  })

  it('is there again after a start of the app, without a look at the record, and goes when the ticket has another conversation by then', async () => {
    const w = await answered()
    w.again()
    expect(await readingOf(w)).toMatchObject({ tokens: 340_000, at: 1_000_000 })
    expect(w.reads).toEqual([S])
    await w.store.update('T1', (t) => ({ ...t, sessionId: session(2) }))
    w.again()
    expect(await readingOf(w)).toEqual(UNKNOWN)
  })
})

describe('right after a shortening', () => {
  const POST = { compact_summary: '<summary>\nGo on with the retry.\n</summary>' }

  it('it says so until Claude has answered again, also when the record is behind and still ends with an answer from before', async () => {
    const w = await answered(900_000)
    w.clock.now += 1000
    w.send('T1', { kind: 'memory-shortened', by: 'manual' } as TdEvent, POST)
    await settled()
    expect(await readingOf(w)).toEqual({ is: 'shortened' })
    w.stop('T1')
    await settled()
    expect(await readingOf(w)).toEqual({ is: 'shortened' })
    w.again()
    expect(await readingOf(w)).toEqual({ is: 'shortened' })
    w.record.set(S, 'shortened')
    w.stop('T1')
    await settled()
    expect(await readingOf(w)).toEqual({ is: 'shortened' })
    w.clock.now += 1000
    w.record.set(S, { tokens: 40_000, at: w.clock.now, model: MODEL })
    w.stop('T1')
    await settled()
    expect(await readingOf(w)).toMatchObject({ is: 'known', tokens: 40_000 })
  })

  it('one that the app was not told of is known by the record alone', async () => {
    const w = await answered()
    w.record.set(S, 'shortened')
    w.stop('T1')
    await settled()
    expect(await readingOf(w)).toEqual({ is: 'shortened' })
  })
})

describe('when the record is read', () => {
  it('20 sessions work and one is on screen: only that one is read, every 30 seconds at most, and each once more when its turn ends', async () => {
    const ids = Array.from({ length: 20 }, (_, i) => `T${i + 1}`)
    const tickets = Object.fromEntries(ids.map((id, i) => [id, `${String(i + 10)}111111-1111-4111-8111-111111111111`]))
    const w = await memoryWorld(tickets)
    for (const id of ids) w.send(id, { kind: 'prompt', text: 'go', fromHelper: false } as TdEvent)
    const begun = w.clock.now
    // Ten minutes, in which each session makes a call every 5 seconds, and the window asks as often.
    for (let n = 0; n < 120; n++) {
      w.clock.now = begun + n * 5000
      for (const id of ids) w.send(id, { kind: 'tool-start', toolUseId: `c${n}`, tool: 'Read', input: {} } as TdEvent, { model: MODEL, context_window: { context_window_size: 1_000_000 } })
      w.desk.look('T1')
      w.desk.look('T1')
    }
    const due = (10 * 60_000) / AGAIN_MS
    // 2,400 events are on their way to the disk before.
    await vi.waitFor(() => expect(w.reads.length).toBeGreaterThanOrEqual(due), 20_000)
    await settled(100)
    expect(w.reads).toHaveLength(due)
    expect(new Set(w.reads)).toEqual(new Set([tickets['T1']]))
    w.reads.length = 0
    for (const id of ids) w.stop(id)
    await vi.waitFor(() => expect(w.reads.length).toBeGreaterThanOrEqual(ids.length), 20_000)
    await settled(100)
    expect(w.reads.toSorted()).toEqual(Object.values(tickets).toSorted())
  })

  it('comes every 30 seconds and not every 60 when the window asks a few milliseconds early', async () => {
    const w = await answered()
    w.send('T1', { kind: 'prompt', text: 'go', fromHelper: false } as TdEvent)
    const begun = w.clock.now
    w.reads.length = 0
    for (const [n, late] of [3, 1, 2, 0, 2, 0].entries()) {
      w.clock.now = begun + (n + 1) * AGAIN_MS + late
      w.desk.look('T1')
      await settled()
      expect(w.reads).toHaveLength(n + 1)
    }
    w.clock.now += 20_000
    w.desk.look('T1')
    await settled()
    expect(w.reads).toHaveLength(6)
  })

  it('at rest a look takes a changed setting and reads no record', async () => {
    const w = await answered()
    expect(await readingOf(w)).toMatchObject({ of: 400_000, limit: 'usual' })
    await w.settings({ modelSettings: { [MODEL]: { autoCompactWindow: 1_000_000 } } })
    w.desk.look('T1')
    await settled()
    expect(w.shown.at(-1)?.reading).toMatchObject({ tokens: 340_000, of: 1_000_000, limit: 'own' })
    expect(w.reads).toEqual([S])
  })

  it('at rest a look reads nothing, also of a ticket that was never read', async () => {
    const w = await answered()
    w.clock.now += 10 * AGAIN_MS
    w.desk.look('T1')
    w.again()
    w.desk.look('T1')
    await settled()
    expect(w.reads).toEqual([S])
  })

  it('also after the clock was set back', async () => {
    const w = await answered()
    w.clock.now -= 24 * 60 * 60_000
    w.send('T1', { kind: 'prompt', text: 'go', fromHelper: false } as TdEvent)
    w.desk.look('T1')
    await settled()
    expect(w.reads).toHaveLength(2)
  })

  it('when a session is taken up again, once', async () => {
    const w = await answered()
    w.again()
    w.record.set(S, { tokens: 500_000, at: 5, model: MODEL })
    w.desk.onRunning(['T1'])
    w.desk.onRunning(['T1', 'T9'])
    await settled()
    expect(w.reads).toEqual([S, S])
    expect(await readingOf(w)).toMatchObject({ tokens: 500_000 })
  })

  it('once for ends that come together, and not after the app has stopped', async () => {
    const w = await memoryWorld(undefined, { behindMs: 20 })
    w.stop('T1')
    w.send('T1', { kind: 'interrupt' } as TdEvent)
    await settled(60)
    expect(w.reads).toEqual([S])
    w.stop('T1')
    w.desk.stop()
    await settled(60)
    expect(w.reads).toEqual([S])
  })
})

describe('the checkpoint', () => {
  const bash = (id: string, command: string, over: Partial<Extract<TdEvent, { kind: 'tool-start' }>> = {}): TdEvent => ({ kind: 'tool-start', toolUseId: id, tool: 'Bash', input: { command }, ...over }) as TdEvent
  const ended = (id: string, over: Partial<Extract<TdEvent, { kind: 'tool-end' }>> = {}): TdEvent => ({ kind: 'tool-end', toolUseId: id, tool: 'Bash', ok: true, end: 'whole', ...over }) as TdEvent
  const POST = { compact_summary: '<summary>\nGo on with the retry.\n</summary>' }
  const summary: TicketSummary = {
    why: { short: 'a' }, what: { short: 'b' }, sideEffects: { short: 'c' }, architecture: { short: 'd' }, impact: { short: 'e' }, updatedAt: 1,
    ways: [
      { name: 'Wait and try again', gist: 'Small', isTaken: true, weighed: 'working' },
      { name: 'A queue', gist: 'Too much for one job', isTaken: false, weighed: 'working', con: 'Needs a new service' },
      { name: 'Ask the storage', gist: 'Not ours', isTaken: false, weighed: 'afterwards' }
    ],
    ideas: [{ name: 'Backoff', kind: 'wait', what: 'Each wait is longer than the one before.' }]
  }
  const only = async (w: World) => {
    const { checkpoints } = await w.desk.read('T1')
    expect(checkpoints).toHaveLength(1)
    return (await w.desk.checkpoint('T1', checkpoints[0]!.id))!
  }

  it('has the commands with how each ended, the ways that were not taken, the ideas, and then what Claude goes on with', async () => {
    const w = await memoryWorld()
    const at = w.clock.now
    await w.store.updateSummary('T1', () => ({ ...summary, updatedAt: at }))
    w.send('T1', { kind: 'summary-updated' } as TdEvent)
    w.send('T1', bash('old', 'ls', { sessionId: session(2) }))
    w.send('T1', bash('a', 'npm test'))
    w.send('T1', ended('a', { ok: false, error: 'Exit code 1' }))
    w.send('T1', bash('b', 'rg retry src', { agentId: 'h1', agentType: 'Explore' }))
    w.send('T1', { ...ended('b'), agentId: 'h1', agentType: 'Explore' } as TdEvent)
    w.send('T1', bash('x', 'internal', { agentId: 'h2' }))
    w.send('T1', bash('c', 'npm run dev'))
    w.send('T1', ended('c', { end: 'background' }))
    w.send('T1', bash('d', 'sleep 900'))
    w.send('T1', ended('d', { ok: false, end: 'cut-off', error: 'Command timed out' }))
    w.send('T1', bash('e', 'grep -c x y'))
    w.send('T1', ended('e', { end: undefined }))
    w.send('T1', bash('f', 'npm run build'))
    w.clock.now += 1000
    w.send('T1', { kind: 'memory-shortening', by: 'auto' } as TdEvent)
    await settled(60)
    const open = await only(w)
    expect(open).toMatchObject({ at: at + 1000, by: 'auto', left: 0 })
    expect(open.endedAt).toBeUndefined()
    expect(open.summary).toBeUndefined()
    expect(open.commands).toEqual([
      { at, command: 'npm run build', end: 'unseen' },
      { at, command: 'grep -c x y', end: 'ended' },
      { at, command: 'sleep 900', end: 'cut-off', error: 'Command timed out' },
      { at, command: 'npm run dev', end: 'background' },
      { at, command: 'rg retry src', end: 'well', helper: 'Explore' },
      { at, command: 'npm test', end: 'failed', error: 'Exit code 1' }
    ])
    expect(open.ways).toEqual([
      { name: 'A queue', gist: 'Too much for one job', con: 'Needs a new service' },
      { name: 'Ask the storage', gist: 'Not ours', isLate: true }
    ])
    expect(open.ideas).toEqual([{ name: 'Backoff', what: 'Each wait is longer than the one before.' }])
    w.clock.now += 6000
    w.send('T1', { kind: 'memory-shortened', by: 'auto' } as TdEvent, POST)
    await settled(60)
    expect(await only(w)).toEqual({ ...open, endedAt: at + 7000, summary: 'Go on with the retry.' })
    expect(w.shown.at(-1)?.checkpoints).toEqual([{ id: open.id, at: at + 1000, endedAt: at + 7000 }])
  })

  it('has the call that ended in the same moment: the log is read once it has all from before', async () => {
    const w = await memoryWorld()
    for (let n = 0; n < 50; n++) {
      w.send('T1', bash(`c${n}`, `echo ${n}`))
      w.send('T1', ended(`c${n}`))
    }
    w.send('T1', { kind: 'memory-shortening' } as TdEvent)
    await settled(150)
    const { commands } = await only(w)
    expect([commands.length, commands[0]]).toMatchObject([50, { command: 'echo 49', end: 'well' }])
  })

  it('does not say that all went well when the output or the command says otherwise', async () => {
    const w = await memoryWorld()
    w.send('T1', bash('a', 'npm test'))
    w.send('T1', ended('a', { says: 'errors' }))
    w.send('T1', bash('b', 'npm test'))
    w.send('T1', ended('b', { isOther: true }))
    w.send('T1', { kind: 'memory-shortening' } as TdEvent)
    await settled(60)
    expect((await only(w)).commands.map((c) => c.end)).toEqual(['ended', 'ended'])
  })

  it('one that never ends stays and is not completed by a later one; Esc ends it', async () => {
    const w = await memoryWorld()
    w.send('T1', { kind: 'memory-shortening' } as TdEvent)
    w.send('T1', { kind: 'interrupt' } as TdEvent)
    w.clock.now += 1000
    w.send('T1', { kind: 'memory-shortened' } as TdEvent, POST)
    await settled(60)
    const { checkpoints } = await w.desk.read('T1')
    expect(checkpoints.map((c) => c.endedAt)).toEqual([w.clock.now, undefined])
  })

  it('shortenings that a hook of the user stops again and again push out none that was done', async () => {
    const w = await memoryWorld()
    w.send('T1', { kind: 'memory-shortening' } as TdEvent)
    w.send('T1', { kind: 'memory-shortened' } as TdEvent, POST)
    for (let n = 0; n < 12; n++) {
      w.clock.now += 1000
      w.send('T1', { kind: 'memory-shortening' } as TdEvent)
    }
    await settled(200)
    const { checkpoints } = await w.desk.read('T1')
    expect(checkpoints.map((c) => [c.at, c.endedAt])).toEqual([[1_012_000, undefined], [1_011_000, undefined], [1_010_000, undefined], [1_009_000, undefined], [1_000_000, 1_000_000]])
  })

  it('with five that were done a stopped one is not kept, and one that ends has what was known when it began', async () => {
    const w = await memoryWorld()
    for (let n = 0; n < 5; n++) {
      w.clock.now += 1000
      w.send('T1', { kind: 'memory-shortening' } as TdEvent)
      w.send('T1', { kind: 'memory-shortened' } as TdEvent, POST)
    }
    await settled(100)
    const done = (await w.desk.read('T1')).checkpoints
    expect(done.map((c) => c.at)).toEqual([1_005_000, 1_004_000, 1_003_000, 1_002_000, 1_001_000])
    w.clock.now += 1000
    w.send('T1', bash('a', 'npm test'))
    w.send('T1', { kind: 'memory-shortening', by: 'auto' } as TdEvent)
    await settled(60)
    expect((await w.desk.read('T1')).checkpoints).toEqual(done)
    w.clock.now += 1000
    w.send('T1', bash('b', 'too late'))
    w.send('T1', { kind: 'memory-shortened', by: 'auto' } as TdEvent, POST)
    await settled(60)
    const after = (await w.desk.read('T1')).checkpoints
    expect(after.map((c) => [c.at, c.endedAt])).toEqual([[1_006_000, 1_007_000], ...done.slice(0, 4).map((c) => [c.at, c.endedAt])])
    expect((await w.desk.checkpoint('T1', after[0]!.id))!.commands.map((c) => c.command)).toEqual(['npm test'])
  })

  it('has the ways and the ideas only when they were written in this conversation, and says when others are left out', async () => {
    const w = await memoryWorld()
    /** As `update_summary` does it: the same time in the file and in the log. */
    const written = async (sessionId: string, over: Partial<TicketSummary>): Promise<void> => {
      w.clock.now += 1000
      const at = w.clock.now
      await w.store.updateSummary('T1', () => ({ ...summary, ...over, updatedAt: at }))
      w.send('T1', { kind: 'summary-updated', sessionId } as TdEvent)
    }
    const next = async () => {
      w.clock.now += 1000
      w.send('T1', { kind: 'memory-shortened' } as TdEvent, POST)
      await settled(60)
      const { checkpoints } = await w.desk.read('T1')
      return (await w.desk.checkpoint('T1', checkpoints[0]!.id))!
    }
    await written(session(2), { waysAt: 1_001_000, ideasAt: 1_001_000 })
    expect(await next()).toMatchObject({ ways: [], ideas: [], leftOut: true })
    // Written again since, but for the ideas.
    await written(S, { waysAt: 1_003_000, ideasAt: 1_001_000 })
    expect(await next()).toMatchObject({ ways: [{ name: 'A queue' }, { name: 'Ask the storage' }], ideas: [], leftOut: true })
    await written(S, { waysAt: 1_005_000, ideasAt: 1_005_000 })
    const all = await next()
    expect(all.ideas).toHaveLength(1)
    expect(all).not.toHaveProperty('leftOut')
  })

  it('is saved when only the end comes, with what the log has', async () => {
    const w = await memoryWorld()
    w.send('T1', bash('a', 'npm test'))
    w.send('T1', { kind: 'memory-shortened' } as TdEvent, POST)
    await settled(60)
    expect(await only(w)).toMatchObject({ endedAt: w.clock.now, summary: 'Go on with the retry.', commands: [{ command: 'npm test', end: 'unseen' }] })
  })

  it('is saved without a summary when Claude Code gives none', async () => {
    const w = await memoryWorld()
    for (const body of [undefined, {}, { compact_summary: 7 }, { compact_summary: '<summary></summary>' }]) w.send('T1', { kind: 'memory-shortened' } as TdEvent, body as Record<string, unknown>)
    await settled(80)
    const { checkpoints } = await w.desk.read('T1')
    expect(checkpoints).toHaveLength(4)
    for (const c of checkpoints) expect(await w.desk.checkpoint('T1', c.id)).not.toHaveProperty('summary')
  })

  it('is bounded, and says what is missing', async () => {
    const w = await memoryWorld()
    for (let n = 0; n < 230; n++) w.send('T1', bash(`c${n}`, n === 229 ? `echo ${'x'.repeat(5000)}` : `echo ${n}`))
    for (let n = 0; n < 7; n++) {
      w.clock.now += 10
      w.send('T1', { kind: 'memory-shortening' } as TdEvent)
      w.send('T1', { kind: 'memory-shortened' } as TdEvent, { compact_summary: 'y'.repeat(70_000) })
    }
    await settled(400)
    const { checkpoints } = await w.desk.read('T1')
    expect(checkpoints.map((c) => c.at)).toEqual([1_000_070, 1_000_060, 1_000_050, 1_000_040, 1_000_030])
    const c = (await w.desk.checkpoint('T1', checkpoints[0]!.id))!
    expect([c.commands.length, c.left, c.commands[0]!.isCut, c.commands[0]!.command.length]).toEqual([200, 30, true, 500])
    expect([c.summary!.length, c.summaryChars]).toEqual([60_000, 70_000])
  })

  it('its line goes when it was read, also after a start of the app', async () => {
    const w = await memoryWorld()
    w.send('T1', { kind: 'memory-shortened' } as TdEvent, POST)
    await settled(60)
    const { id } = await only(w)
    await w.desk.seen('T1', id)
    await w.desk.seen('T1', 'another')
    expect((await w.desk.read('T1')).checkpoints).toMatchObject([{ id, isRead: true }])
    w.again()
    expect((await w.desk.read('T1')).checkpoints).toMatchObject([{ id, isRead: true }])
  })

  it('a word of a newer version stays in the file, and is shown as the careful one', async () => {
    const w = await memoryWorld()
    w.send('T1', bash('a', 'npm test'))
    w.send('T1', { kind: 'memory-shortening' } as TdEvent)
    await settled(60)
    const file = await w.file('T1', 'checkpoints.json')
    const [c] = file['checkpoints'] as Array<Record<string, unknown>>
    const newer = { ...file, format: 2, checkpoints: [{ ...c, colour: 'red', commands: [{ at: 1, command: 'npm test', end: 'dreamt', cost: 3 }] }] }
    await writeFile(join(w.root, 'tickets', 'T1', 'checkpoints.json'), JSON.stringify(newer))
    w.again()
    expect((await only(w)).commands).toEqual([{ at: 1, command: 'npm test', end: 'ended' }])
    w.send('T1', { kind: 'memory-shortened' } as TdEvent, POST)
    await settled(60)
    const after = await w.file('T1', 'checkpoints.json')
    expect(after).toMatchObject({ format: 2, checkpoints: [newer.checkpoints[0], {}] })
  })

  it.each(['checkpoints.json', 'memory.json'])('a damaged %s is not written over; the rest goes on', async (name) => {
    const w = await memoryWorld()
    const path = join(w.root, 'tickets', 'T1', name)
    await writeFile(path, '{ "check')
    w.record.set(S, { tokens: 340_000, at: 1, model: MODEL })
    w.stop('T1')
    w.send('T1', { kind: 'memory-shortening' } as TdEvent)
    await settled(60)
    expect(await readFile(path, 'utf8')).toBe('{ "check')
    expect(w.errors[0]).toBe(`tickets/T1/${name} is damaged or from a newer version of the app, so nothing was changed in it.`)
    expect(await readingOf(w)).toMatchObject({ is: 'known' })
    expect((await w.desk.read('T1')).checkpoints).toHaveLength(name === 'memory.json' ? 1 : 0)
  })

  it('what cannot be saved is told once for a shortening, and the meter goes on', async () => {
    const w = await answered()
    await chmod(join(w.root, 'tickets', 'T1'), 0o500)
    w.clock.now += 1000
    w.send('T1', { kind: 'memory-shortening' } as TdEvent)
    w.send('T1', { kind: 'memory-shortened' } as TdEvent, POST)
    await settled(80)
    await chmod(join(w.root, 'tickets', 'T1'), 0o700)
    expect(w.told).toEqual(['T1: What Claude knew before its memory was shortened could not be saved.'])
    expect(await readingOf(w)).toEqual({ is: 'shortened' })
  })
})

describe("a settings.json of the user's that is no plain file", () => {
  it.each<[string, (path: string) => void]>([
    ['a pipe that nobody writes to', (path) => void execFileSync('mkfifo', [path])],
    ['a link to a device without an end', (path) => symlinkSync('/dev/zero', path)],
    ['a folder', (path) => mkdirSync(path)],
    ['a file of 5 MB', (path) => writeFileSync(path, ' '.repeat(5_000_000))]
  ])('%s holds nothing up: the size is not certain, and the checkpoint is saved', async (_what, make) => {
    const w = await memoryWorld()
    make(join(w.root, 'claude', 'settings.json'))
    w.record.set(S, { tokens: 340_000, at: 1, model: MODEL })
    w.stop('T1')
    await settled()
    expect(await readingOf(w)).toMatchObject({ of: 1_000_000, limit: 'unknown' })
    w.again()
    w.send('T1', { kind: 'memory-shortening' } as TdEvent)
    w.send('T1', { kind: 'memory-shortened' } as TdEvent, { compact_summary: 'Go on.' })
    await settled(60)
    expect((await w.desk.read('T1')).checkpoints).toMatchObject([{ endedAt: w.clock.now }])
  }, 8000)
})

it('settings that never come, as from a disk that is away, are not known, and a checkpoint does not wait for them', async () => {
  const w = await memoryWorld(undefined, { readSettings: () => new Promise(() => undefined) })
  w.record.set(S, { tokens: 340_000, at: 1, model: MODEL })
  w.stop('T1')
  w.send('T1', { kind: 'memory-shortening' } as TdEvent)
  await vi.waitFor(async () => {
    expect(await w.desk.read('T1')).toMatchObject({ reading: { of: 1_000_000, limit: 'unknown' }, checkpoints: [{ at: w.clock.now }] })
  }, 10_000)
})

describe('in the files', () => {
  it('fields of a newer version stay with a new reading, and what is no longer true goes', async () => {
    const w = await answered()
    const path = join(w.root, 'tickets', 'T1', 'memory.json')
    await writeFile(path, JSON.stringify({ ...(await w.file('T1', 'memory.json')), mood: 'good' }))
    w.send('T1', { kind: 'memory-shortened' } as TdEvent, {})
    await settled()
    expect(await w.file('T1', 'memory.json')).toEqual({ sessionId: S, size: 1_000_000, model: MODEL, shortenedAt: 1_000_000, isShort: true, mood: 'good' })
  })
})
