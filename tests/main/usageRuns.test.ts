// Usage with real processes: the line of a headless run on its way to the desk, and a stand-in for `codex app-server`. Never the real ones.
import type { AppRun } from '@shared/appUsage'
import { chmod, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startHeadless, type HeadlessRun } from '../../src/main/claude/headless'
import { endCommands } from '../../src/main/command'
import { onAppRun } from '../../src/main/usage/meter'
import { onClaudeUsage } from '../../src/main/usage/claude'
import { createCodexReader, readRateLimits } from '../../src/main/usage/codex'
import type { UsageReader, UsageReading } from '../../src/main/usage/reading'
import { isAlive } from './processes'

const FAKE = join(import.meta.dirname, '../fake-claude/fake-codex.mjs')
const NOW = 1_798_360_000_000
const HOUR = 3_600_000

let dir: string
beforeEach(async () => void (dir = await realpath(await mkdtemp(join(tmpdir(), 'td-usage-')))))
afterEach(async () => {
  onClaudeUsage(undefined)
  await endCommands()
  await rm(dir, { recursive: true, force: true, maxRetries: 5 })
})

describe('a run of Claude Code in the background', () => {
  const LINE = JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.5 } } } })
  // The last line without an end, as when a run is cut off.
  const run = (seen: string[]) => startHeadless({ kind: 'check', binary: '/bin/sh', args: ['-c', `printf '%s\\nother\\n%s' '${LINE}' '${LINE}'`], cwd: dir, env: process.env, timeoutMs: 20_000, onLine: (l) => seen.push(l) }).done

  it('hands its limits to the desk, and each line still goes to whoever started it', async () => {
    const heard: UsageReading[] = []
    const seen: string[] = []
    onClaudeUsage((r) => heard.push(r))
    expect(await run(seen)).toMatchObject({ code: 0, isGone: true })
    expect(heard.map((r) => r.windows)).toEqual([[{ name: '5 hours', left: 0.5, lasts: 5 * HOUR }], [{ name: '5 hours', left: 0.5, lasts: 5 * HOUR }]])
    expect(seen).toEqual([LINE, 'other', LINE])
  })

  it('is counted under what it was for, also when the app ends it before its last line', async () => {
    const heard: AppRun[] = []
    onAppRun((r) => heard.push(r))
    const said = JSON.stringify({ type: 'assistant', message: { id: 'm1', model: 'claude-haiku-5-5', content: [], usage: { input_tokens: 1000, output_tokens: 10 } } })
    const its: HeadlessRun = startHeadless({ kind: 'teams', binary: '/bin/sh', args: ['-c', `printf '%s\\n' '${said}'; sleep 20`], cwd: dir, env: process.env, timeoutMs: 20_000, onLine: () => its.cancel() })
    await its.done
    onAppRun(undefined)
    expect(heard).toMatchObject([{ kind: 'teams', model: 'claude-haiku-5-5', input: 1000, output: 10, end: 'ended' }])
    expect(heard[0]!.usd).toBeCloseTo(0.000105, 12)
  })

  it('is none the worse for a desk that fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    onClaudeUsage(() => {
      throw new Error('full disk')
    })
    const seen: string[] = []
    expect(await run(seen)).toMatchObject({ code: 0, isGone: true })
    expect(seen).toHaveLength(3)
    error.mockRestore()
  })
})

describe('Codex', () => {
  const LIMITS = {
    ordinaryUsageAllowed: true,
    rateLimits: { limitId: 'codex', limitName: null, primary: { usedPercent: 25, windowDurationMins: 300, resetsAt: 1798370400 }, secondary: { usedPercent: 60, windowDurationMins: 10080, resetsAt: 1798448400000 } },
    rateLimitsByLimitId: null
  }
  let bin: string
  let said: string
  beforeEach(async () => {
    bin = join(dir, 'codex')
    said = join(dir, 'say.json')
    await writeFile(bin, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`)
    await chmod(bin, 0o755)
  })
  const reader = async (say: object, over: { find?: () => Promise<string | null>; timeoutMs?: number } = {}): Promise<UsageReader> => {
    await writeFile(said, JSON.stringify(say))
    return createCodexReader({ find: async () => bin, cwd: join(dir, 'usage'), env: { ...process.env, FAKE_CODEX: said }, version: '1.2.0', now: () => NOW, ...over })
  }
  const log = async (): Promise<Array<{ argv?: string[]; cwd?: string; pids?: number[]; asked?: object }>> =>
    (await readFile(`${said}.log`, 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as object)
  const nobodyIsLeft = async (): Promise<void> => {
    const pids = (await log()).flatMap((l) => l.pids ?? [])
    expect(pids).toHaveLength(2)
    await vi.waitFor(() => expect(pids.filter(isAlive)).toEqual([]), { timeout: 10_000 })
  }

  it('says what is left; it is asked that one thing, in an empty folder, and is gone with what it had started', async () => {
    expect(await (await reader({ limits: LIMITS })).read()).toEqual({
      provider: 'codex',
      at: NOW,
      // One end in seconds and one in milliseconds.
      windows: [{ name: '5 hours', left: 0.75, lasts: 5 * HOUR, resetsAt: 1_798_370_400_000 }, { name: 'This week', left: 0.4, lasts: 168 * HOUR, resetsAt: 1_798_448_400_000 }]
    })
    const [start, ...asked] = await log()
    expect(start).toMatchObject({ argv: ['app-server'], cwd: join(dir, 'usage') })
    expect(asked.map((l) => l.asked)).toEqual([
      { method: 'initialize', id: 1, params: { clientInfo: { name: 'tallyho', title: 'Tallyho', version: '1.2.0' } } },
      { method: 'initialized', params: {} },
      { method: 'account/rateLimits/read', id: 2 }
    ])
    await nobodyIsLeft()
  })

  it('that never answers is ended in time, also when it does not care for a polite signal', async () => {
    expect(await (await reader({ hangs: true, refuses: true }, { timeoutMs: 2500 })).read()).toEqual({ provider: 'codex', problem: 'Codex did not answer in time.' })
    await nobodyIsLeft()
  })

  it('that ends at once leaves nothing behind either, and says so in one sentence', async () => {
    expect(await (await reader({ quits: true })).read()).toEqual({ provider: 'codex', problem: 'Codex could not be asked. Try it in a terminal.' })
    await nobodyIsLeft()
  })

  it.each([
    ['codex account authentication required to read rate limits', 'Codex is not signed in. Run "codex login" in a terminal.'],
    ['chatgpt authentication required to read rate limits', 'Codex is signed in with an API key, and those have no such limits.'],
    ['Invalid request: unknown variant `account/rateLimits/read`, expected one of `initialize`', 'This Codex is too old to say what is left. Update it.'],
    ['failed to fetch codex rate limits: 503 at https://example.com', 'Codex could not say what is left. The app asks again later.']
  ])('an error is said in the app\'s own words: %s', async (words, problem) => {
    expect(await (await reader({ error: { code: -32600, message: words } })).read()).toEqual({ provider: 'codex', problem })
  })

  it('that is not installed is missing, and nothing is started', async () => {
    expect(await (await reader({}, { find: async () => null })).read()).toEqual({ provider: 'codex', missing: true })
    await expect(readFile(`${said}.log`)).rejects.toThrow('ENOENT')
  })

  it.each<[string, object, object | undefined]>([
    ['ordinary use is not allowed', { ordinaryUsageAllowed: false }, {}],
    ['nothing is told of it, and a limit is reached', { ordinaryUsageAllowed: null, own: { rateLimitReachedType: 'rate_limit_reached' } }, {}],
    ['an older Codex says that the spending has reached its end', { own: { spendControlReached: true } }, {}],
    ['credits are left for it', { ordinaryUsageAllowed: false, own: { credits: { hasCredits: true, unlimited: false, balance: '12' } } }, { hasCredits: true }],
    ['credits are left, but no more may be spent', { ordinaryUsageAllowed: false, own: { spendControlReached: true, credits: { hasCredits: true, unlimited: false } } }, {}],
    ['it is allowed', { ordinaryUsageAllowed: true, own: { spendControlReached: false } }, undefined],
    ['an older Codex says nothing', {}, undefined]
  ])('says whether it takes more work, whatever the numbers are: %s', (_name, { own, ...said }: { own?: object; ordinaryUsageAllowed?: unknown }, stopped) => {
    const answer = readRateLimits({ ...said, rateLimits: { ...LIMITS.rateLimits, primary: { usedPercent: 10, windowDurationMins: 300 }, secondary: null, ...own } }, NOW)
    expect(answer).toEqual({ provider: 'codex', at: NOW, windows: [{ name: '5 hours', left: 0.9, lasts: 5 * HOUR }], ...(stopped && { stopped }) })
  })

  it('that takes no more work says so also without any limit, and what it does not tell is not taken for a yes', () => {
    expect(readRateLimits({ ordinaryUsageAllowed: false, rateLimits: { primary: null, secondary: null } }, NOW)).toEqual({ provider: 'codex', at: NOW, windows: [], stopped: {} })
    expect(readRateLimits({ ordinaryUsageAllowed: null, rateLimits: { primary: { usedPercent: 10, windowDurationMins: 300 } } }, NOW)).toEqual({ provider: 'codex', at: NOW, windows: [{ name: '5 hours', left: 0.9, lasts: 5 * HOUR }], isStopUnknown: true })
  })

  it('names a limit by its length; one without a length, and those of single models, are left out and counted', () => {
    const of = (primary: object | null, byId: object | null = null) => readRateLimits({ rateLimits: { limitId: 'codex', primary, secondary: null }, rateLimitsByLimitId: byId }, NOW)
    for (const [minutes, name] of [[299, '5 hours'], [10079, 'This week'], [60, '1 hour'], [1440, '1 day'], [43200, '30 days'], [90, '90 minutes']] as const)
      expect(of({ usedPercent: 0, windowDurationMins: minutes, resetsAt: null }), name).toEqual({ provider: 'codex', at: NOW, windows: [{ name, left: 1, lasts: Math.ceil(minutes / 5) * 5 * 60_000 }] })
    expect(of({ usedPercent: 130, windowDurationMins: 300 }, { codex: { primary: { usedPercent: 130 } }, other_model: { primary: { usedPercent: 3 }, secondary: { usedPercent: 4 } }, gone: null })).toEqual({
      provider: 'codex', at: NOW, windows: [{ name: '5 hours', left: 0, lasts: 5 * HOUR }], unnamed: 2
    })
    expect(of({ usedPercent: 5, windowDurationMins: null })).toEqual({ provider: 'codex', at: NOW, windows: [], unnamed: 1 })
    expect(of({ usedPercent: 50, windowDurationMins: 300, resetsAt: 1.79e18 })).toEqual({ provider: 'codex', at: NOW, windows: [{ name: '5 hours', left: 0.5, lasts: 5 * HOUR }] })
    expect(of(null)).toEqual({ provider: 'codex', problem: 'Codex names no limit for your sign-in.' })
    expect(readRateLimits('yes', NOW)).toEqual({ provider: 'codex', problem: 'Codex answered in a way that this app does not understand.' })
  })
})
