// What the app's own runs of Claude Code took: heard in their output, kept in a file, and summed up for the card.
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appUsage, type AppRun } from '@shared/appUsage'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createAppRuns, MAX_LINES } from '../../src/main/usage/appRuns'
import { onAppRun, startMeter } from '../../src/main/usage/meter'

const HAIKU = 'claude-haiku-5-5-20261001'
const NOW = new Date(2026, 11, 29, 15, 0).getTime()
const HOUR = 60 * 60_000
const line = (o: object): string => JSON.stringify(o)
const answer = (id: string, usage: object, model = HAIKU): string => line({ type: 'assistant', message: { id, model, content: [], usage } })
const took = (input: number, output: number, read = 0, written = 0): object => ({ input_tokens: input, output_tokens: output, cache_read_input_tokens: read, cache_creation_input_tokens: written })

describe('the meter of a run', () => {
  let heard: AppRun[]
  let now: number
  beforeEach(() => {
    now = NOW
    heard = []
    onAppRun((r) => heard.push(r))
  })
  afterEach(() => onAppRun(undefined))
  const meter = (kind: Parameters<typeof startMeter>[0] = 'check') => startMeter(kind, () => now)

  it('counts each message of a run that the app ends once, by its id and its last numbers, at list price', () => {
    const m = meter()
    m.take(line({ type: 'system', subtype: 'init', tools: [] }))
    m.take(answer('m1', took(10, 1, 0, 20_000)))
    m.take(answer('m1', took(10, 90, 0, 20_000)))
    m.take(answer('m2', took(5, 40, 20_000, 1_000)))
    now += 12_000
    m.end('ended')
    expect(heard).toEqual([{ at: NOW, ms: 12_000, kind: 'check', model: HAIKU, input: 15, output: 130, read: 20_000, written: 21_000, usd: expect.closeTo((15 * 0.1 + 130 * 0.5 + 20_000 * 0.01 + 21_000 * 0.2) / 1e6, 12) as number, end: 'ended' }])
  })

  it('takes what Claude Code says at the end before its own sum, of all models that it used', () => {
    const m = meter('board')
    m.take(answer('m1', took(10, 1)))
    m.take(line({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.31, modelUsage: { 'claude-opus-5-6': { inputTokens: 100, outputTokens: 200, cacheReadInputTokens: 300, cacheCreationInputTokens: 400, costUSD: 0.3 }, [HAIKU]: { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0.01 } } }))
    m.end('done')
    expect(heard).toMatchObject([{ kind: 'board', input: 101, output: 202, read: 300, written: 400, end: 'done' }])
    expect(heard[0]!.usd).toBeCloseTo(0.31, 9)
  })

  it('gives each answer of a conversation its own part, as its numbers count on, without what the session of the ticket took', () => {
    const m = meter('side')
    const end = (costUSD: number, inputTokens: number): string => line({ type: 'result', subtype: 'success', total_cost_usd: 9, modelUsage: { 'claude-opus-5-6': { inputTokens, costUSD } } })
    m.take(answer('m1', took(100, 0), 'claude-opus-5-6'))
    m.take(end(0.25, 100))
    now += HOUR
    m.take(answer('m2', took(40, 0), 'claude-opus-5-6'))
    now += 3000
    m.take(end(0.35, 140))
    m.take(answer('m3', took(7, 0), 'claude-opus-5-6'))
    m.end('ended')
    expect(heard.map((r) => [r.at, r.ms, r.input, r.end])).toEqual([[NOW, 0, 100, 'done'], [NOW + HOUR, 3000, 40, 'done'], [NOW + HOUR + 3000, 0, 7, 'ended']])
    expect(heard[1]!.usd).toBeCloseTo(0.1, 9)
    m.take(line({ type: 'result', subtype: 'success', total_cost_usd: 9 }))
    expect(heard).toHaveLength(3)
  })

  it('has tokens and no price for a model that is not in the list', () => {
    const m = meter()
    m.take(answer('m1', took(10, 1), 'my-gateway-model'))
    m.end('failed')
    expect(heard).toMatchObject([{ model: 'my-gateway-model', input: 10, end: 'failed' }])
    expect(heard[0]!.usd).toBeUndefined()
  })

  it('is not fooled by the words of a message, a line that is torn, or numbers that are none', () => {
    const m = meter()
    const forged = answer('m9', took(1e9, 1e9))
    m.take(line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't', content: forged }] } }))
    m.take(line({ type: 'user', usage: took(5, 5), message: { id: 'x', usage: took(5, 5) } }))
    m.take(forged.slice(0, 80) + '"usage"')
    m.take(answer('m1', took(3, 1)))
    m.take(line({ type: 'assistant', message: { id: 'm2', model: HAIKU, usage: { input_tokens: '7', output_tokens: -3 } } }))
    m.end('ended')
    expect(heard).toMatchObject([{ input: 3, output: 1 }])
  })

  it('leaves nothing of a run that never asked a model, and stops nobody when the listener throws', () => {
    meter('teams').end('ended')
    expect(heard).toEqual([])
    onAppRun(() => {
      throw new Error('full disk')
    })
    const m = meter()
    m.take(answer('m1', took(3, 1)))
    expect(() => m.end('done')).not.toThrow()
  })
})

const run = (over: Partial<AppRun> = {}): AppRun => ({ at: NOW - HOUR, ms: 1000, kind: 'check', model: HAIKU, input: 1, output: 2, read: 3, written: 4, usd: 0.01, end: 'ended', ...over })

describe('the sums', () => {
  it('are of today and of the last seven days, by what the runs were for, the most first', () => {
    const midnight = new Date(2026, 11, 29).getTime()
    const u = appUsage([run(), run({ at: midnight - 1 }), run({ at: midnight, kind: 'board', input: 100_000, usd: 0.4 }), run({ at: new Date(2026, 11, 23).getTime() }), run({ at: new Date(2026, 11, 23).getTime() - 1 }), run({ at: NOW + HOUR })], NOW)
    expect(u.today).toEqual({ runs: 2, tokens: 100_019, usd: expect.closeTo(0.41, 9) as number, unpriced: 0 })
    expect(u.week.runs).toBe(4)
    expect(u.kinds.map((k) => [k.kind, k.today.runs, k.week.runs])).toEqual([['board', 1, 1], ['check', 1, 3]])
    // Something is older than the week, so all of it was counted.
    expect(u.since).toBeUndefined()
  })

  it('say since when they count, and how many runs have no price', () => {
    const free = run({ at: NOW - 2 * HOUR })
    delete free.usd
    expect(appUsage([run(), free], NOW)).toMatchObject({ since: NOW - 2 * HOUR, week: { runs: 2, usd: 0.01, unpriced: 1 } })
    expect(appUsage([], NOW)).toEqual({ today: { runs: 0, tokens: 0, usd: 0, unpriced: 0 }, week: { runs: 0, tokens: 0, usd: 0, unpriced: 0 }, kinds: [] })
  })
})

describe('the file', () => {
  let dir: string
  let file: string
  let errors: unknown[]
  const open = () => createAppRuns({ file, now: () => NOW, onError: (e) => errors.push(e) })
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'td-app-usage-'))
    file = join(dir, 'app-usage.jsonl')
    errors = []
  })
  afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))

  it('has one line for each run, for this user alone, and is there after a restart', async () => {
    const runs = open()
    runs.add(run())
    runs.add(run({ kind: 'side' }))
    await runs.settled()
    expect((await readFile(file, 'utf8')).split('\n').map((l) => l && (JSON.parse(l) as AppRun).kind)).toEqual(['check', 'side', ''])
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    expect((await open().read()).week.runs).toBe(2)
  })

  it('goes on after a line that is damaged, cut off or of a newer version, and leaves it there', async () => {
    const newer = line({ ...run(), kind: 'poem' })
    await writeFile(file, `not json\n${line(run())}\n${newer}\n{"at":17`)
    const runs = open()
    runs.add(run({ kind: 'board' }))
    expect((await runs.read()).week.runs).toBe(2)
    const text = await readFile(file, 'utf8')
    expect(text.startsWith(`not json\n${line(run())}\n${newer}\n{"at":17\n{"at"`)).toBe(true)
    expect((await open().read()).kinds.map((k) => k.kind).sort()).toEqual(['board', 'check'])
    expect(errors).toEqual([])
  })

  it('is cut to its newest lines, whatever the clock says at that moment', async () => {
    // They were written before the clock went a year ahead.
    const before = line(run({ at: NOW - 365 * 86_400_000 }))
    await writeFile(file, `${Array<string>(MAX_LINES + 499).fill(before).join('\n')}\n`)
    const runs = open()
    runs.add(run({ kind: 'board' }))
    await runs.settled()
    expect((await readFile(file, 'utf8')).split('\n')).toHaveLength(MAX_LINES + 500 + 1)
    runs.add(run({ kind: 'side' }))
    await runs.settled()
    const lines = (await readFile(file, 'utf8')).trim().split('\n')
    expect(lines).toHaveLength(MAX_LINES)
    expect(lines.slice(-2).map((l) => (JSON.parse(l) as AppRun).kind)).toEqual(['board', 'side'])
  })

  it('is left alone when it cannot be read, and what comes is counted all the same', async () => {
    await writeFile(file, line(run()))
    await chmod(file, 0o000)
    const runs = open()
    runs.add(run())
    expect((await runs.read()).week.runs).toBe(1)
    expect(errors).toHaveLength(1)
    await chmod(file, 0o600)
    expect(await readFile(file, 'utf8')).toBe(line(run()))
  })
})
