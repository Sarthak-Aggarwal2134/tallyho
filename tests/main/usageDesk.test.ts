import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ProviderUsage } from '@shared/usage'
import { AGAIN_MS, createUsageDesk, EVERY_MS, LOOK_AGAIN_MS, type UsageDesk } from '../../src/main/usage/desk'
import { createGoogleReader } from '../../src/main/usage/google'
import { usedUpAt, withReading, type KeptWindow } from '../../src/main/usage/pace'
import type { UsageAnswer, UsageReading } from '../../src/main/usage/reading'

const MIN = 60_000
const HOUR = 60 * MIN
const NOW = 1_798_360_000_000
const END = NOW + 4 * HOUR

const claude = (left: number, over: Partial<UsageReading> = {}, name = '5 hours', resetsAt = END): UsageReading => ({ provider: 'claude', at: NOW, windows: [{ name, left, resetsAt }], ...over })
/** One limit after readings of it, each some minutes after the first. */
const after = (name: string, end: number, ...readings: Array<[minutes: number, left: number]>): KeptWindow => {
  let known: ReturnType<typeof withReading> | undefined
  for (const [minutes, left] of readings) known = withReading(known, claude(left, { at: NOW + minutes * MIN }, name, end))
  return known!.windows[0]!
}

describe('pacing', () => {
  it('says nothing of a use of less than 5 points, which can be little more than rounding', () => {
    // 12% and then 10%, with 3.5 hours to go: as little as 1.02 points may have been used, and then it lasts.
    expect(usedUpAt(after('5 hours', NOW + 4 * HOUR, [0, 0.12], [30, 0.1]))).toBeUndefined()
    expect(usedUpAt(after('5 hours', NOW + 4 * HOUR, [0, 0.14], [30, 0.1]))).toBeUndefined()
    expect(usedUpAt(after('5 hours', NOW + 4 * HOUR, [0, 0.15], [30, 0.1]))).toBe(NOW + 90 * MIN)
  })

  it('is told from two readings of the same stretch, some time apart, and only when the limit is used up before its end', () => {
    // 20 points in 40 minutes: the 40 that are left last 80 more.
    expect(usedUpAt(after('5 hours', END, [0, 0.6], [40, 0.4]))).toBe(NOW + 120 * MIN)
    // 5 points in 40 minutes: 55 are left for 200.
    expect(usedUpAt(after('5 hours', END, [0, 0.6], [40, 0.55]))).toBeUndefined()
  })

  it.each<[string, KeptWindow]>([
    ['one reading', after('5 hours', END, [0, 0.1])],
    ['two that are close', after('5 hours', END, [0, 0.6], [20, 0.3])],
    ['a use that may be rounding alone', after('5 hours', END, [0, 0.02], [40, 0.01])],
    ['another stretch', withReading(withReading(undefined, claude(0.6)), claude(0.2, { at: NOW + HOUR }, '5 hours', END + HOUR)).windows[0]!],
    ['more left than before', after('5 hours', END, [0, 0.2], [40, 0.9])],
    ['nothing left', after('5 hours', END, [0, 0.2], [40, 0])],
    ['a week after an hour', after('This week', NOW + 100 * HOUR, [0, 0.6], [60, 0.4])],
    ['a limit whose length is not known to matter', after('30 days', NOW + 100 * HOUR, [0, 0.6], [6000, 0.1])]
  ])('%s says nothing', (_name, w) => expect(usedUpAt(w)).toBeUndefined())

  it('follows what is done now and not what was done before a pause, however many readings there are', () => {
    // Much in the first half hour, then nothing for an hour.
    const readings = [[0, 0.9], [20, 0.5], [40, 0.3], [60, 0.3], [80, 0.3], [100, 0.3]] as Array<[number, number]>
    expect(usedUpAt(after('5 hours', END, ...readings))).toBeUndefined()
    expect(usedUpAt(after('5 hours', END, ...readings.slice(0, 3)))).toBe(NOW + 60 * MIN)
    const often = after('This week', NOW + 160 * HOUR, ...Array.from({ length: 480 }, (_, i): [number, number] => [i * 20, 1 - i / 1000]))
    expect(often.earlier.length).toBeLessThanOrEqual(25)
    expect(usedUpAt(after('This week', NOW + 160 * HOUR, [0, 0.9], [1200, 0.5]))).toBe(NOW + 45 * HOUR)
  })
})

describe('the desk', () => {
  let dir: string
  let file: string
  let now: number
  let looks: 'somebody' | 'idle' | 'nobody'
  let timers: Array<{ fn: () => void; at: number }>
  let told: ProviderUsage[][]
  let errors: unknown[]
  let asked: number
  let codex: UsageAnswer
  let google: string | null

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'td-usage-desk-'))
    file = join(dir, 'usage.json')
    ;[now, looks, timers, told, errors, asked] = [NOW, 'somebody', [], [], [], 0]
    codex = { provider: 'codex', missing: true }
    google = null
  })
  afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))

  const make = (): UsageDesk =>
    createUsageDesk({
      file,
      readers: [{ provider: 'codex', read: async () => (asked++, codex) }, createGoogleReader({ find: async () => google })],
      whoLooks: () => looks,
      now: () => now,
      setTimer(fn, ms) {
        const timer = { fn, at: now + ms }
        timers.push(timer)
        return () => void (timers = timers.filter((t) => t !== timer))
      },
      onChanged: (all) => told.push(all),
      onError: (err) => errors.push(err)
    })
  const rest = async (desk: UsageDesk): Promise<void> => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r))
    await desk.settled()
  }
  const pass = (ms: number): void => {
    now += ms
    for (const t of timers.filter((x) => x.at <= now)) {
      timers = timers.filter((x) => x !== t)
      t.fn()
    }
  }
  const of = async (desk: UsageDesk, provider: string): Promise<ProviderUsage | undefined> => (await desk.read()).find((u) => u.provider === provider)

  it('knows nothing at first; what a run says is told, and is there after a start', async () => {
    const desk = make()
    expect(await desk.read()).toEqual(['claude', 'codex', 'google'].map((provider) => ({ provider, isThere: true, windows: [] })))
    desk.heard({ ...claude(0.6), unnamed: 1 })
    desk.heard({ ...claude(0.4, { at: NOW + 40 * MIN }), unnamed: 1 })
    await desk.settled()
    const is = { provider: 'claude', isThere: true, windows: [{ name: '5 hours', left: 0.4, at: NOW + 40 * MIN, resetsAt: END, usedUpAt: NOW + 120 * MIN }], unnamed: 1 }
    expect(told.at(-1)?.[0]).toEqual(is)
    expect((await make().read())[0]).toEqual(is)
    expect((await stat(file)).mode & 0o077).toBe(0)
    expect(errors).toEqual([])
  })

  it('a line that names one limit leaves the other as it was, with its own age', async () => {
    const desk = make()
    desk.heard({ provider: 'claude', at: NOW, windows: [{ name: '5 hours', left: 0.9 }, { name: 'This week', left: 0.5 }] })
    desk.heard({ provider: 'claude', at: NOW + HOUR, isPart: true, windows: [{ name: '5 hours', left: 0.7 }] })
    expect((await of(desk, 'claude'))?.windows).toEqual([{ name: '5 hours', left: 0.7, at: NOW + HOUR }, { name: 'This week', left: 0.5, at: NOW }])
    desk.heard({ provider: 'claude', at: NOW + 2 * HOUR, windows: [{ name: 'This week', left: 0.4 }] })
    expect((await of(desk, 'claude'))?.windows).toEqual([{ name: 'This week', left: 0.4, at: NOW + 2 * HOUR }])
  })

  it('never replaces a file that it cannot read, and says so; the numbers are there until the app is closed', async () => {
    for (const text of ['{"claude":', '[]', '7']) {
      await writeFile(file, text)
      errors = []
      const desk = make()
      desk.heard(claude(0.5))
      expect((await of(desk, 'claude'))?.windows).toHaveLength(1)
      await desk.settled()
      expect(await readFile(file, 'utf8')).toBe(text)
      expect(errors.map(String)).toEqual([expect.stringContaining('usage.json is damaged, so nothing was changed in it.')])
    }
  })

  const inFile = async (): Promise<Record<string, unknown>> => JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>

  it('keeps every field that it does not know, of a limit too, and leaves a limit of another shape as it stands', async () => {
    const strange = [{ label: '5 hours', used: 3 }, { name: '5 hours', left: 7, at: NOW }, 'x', { name: 'This week', left: 0.2, at: NOW, earlier: { points: [] } }]
    await writeFile(file, JSON.stringify({ other: { a: 1 }, claude: { v: 2, windows: [strange[0], { name: '5 hours', left: 0.9, at: NOW, resetsAt: END, earlier: [], color: 'red' }, ...strange.slice(1)] } }))
    const desk = make()
    // What it cannot read it does not show.
    expect(await of(desk, 'claude')).toEqual({ provider: 'claude', isThere: true, windows: [{ name: '5 hours', left: 0.9, at: NOW, resetsAt: END }] })
    desk.heard(claude(0.5))
    desk.heard(claude(0.4, { at: NOW + MIN }))
    await desk.settled()
    const { claude: kept, other } = await inFile()
    expect(other).toEqual({ a: 1 })
    expect(kept).toEqual({ v: 2, windows: [{ name: '5 hours', left: 0.4, at: NOW + MIN, resetsAt: END, earlier: [{ at: NOW, left: 0.9 }], color: 'red' }, ...strange] })
    expect(errors).toEqual([])
  })

  it.each<[string, unknown]>([
    ['a word', 'x'],
    ['nothing at all', null],
    ['its limits by name', { windows: { five_hour: { left: 0.5 } }, v: 2 }],
    ['another kind of count', { windows: [], unnamed: ['one'] }]
  ])('never replaces what the file holds of a provider in another shape (%s), says so once, and keeps the others', async (_name, held) => {
    await writeFile(file, JSON.stringify({ claude: held }))
    const desk = make()
    desk.heard(claude(0.5))
    desk.heard({ ...claude(0.8), provider: 'codex' })
    expect((await of(desk, 'claude'))?.windows).toHaveLength(1)
    await desk.settled()
    expect(await inFile()).toMatchObject({ claude: held, codex: { windows: [{ left: 0.8 }] } })
    expect((await inFile())['claude']).toEqual(held)
    expect(errors.map(String)).toEqual([expect.stringContaining('nothing was changed in it.')])
  })

  it('a limit without a name that is gone, and an end that is no longer told, do not come back after a start', async () => {
    const desk = make()
    desk.heard({ ...claude(0.5), unnamed: 2 })
    desk.heard({ provider: 'claude', at: NOW + MIN, windows: [{ name: '5 hours', left: 0.4 }] })
    await desk.settled()
    expect((await make().read())[0]).toEqual({ provider: 'claude', isThere: true, windows: [{ name: '5 hours', left: 0.4, at: NOW + MIN }] })
  })

  it('how long a limit lasts goes along to the window, and is there after a start', async () => {
    const desk = make()
    desk.heard({ provider: 'claude', at: NOW, windows: [{ name: '5 hours', left: 0.5, lasts: 5 * HOUR }] })
    await desk.settled()
    for (const d of [desk, make()]) expect((await of(d, 'claude'))?.windows).toEqual([{ name: '5 hours', left: 0.5, at: NOW, lasts: 5 * HOUR }])
  })

  it('an answer that names no limit leaves the numbers as they are, with their own age', async () => {
    const desk = make()
    desk.heard(claude(0.5))
    desk.heard({ provider: 'claude', at: NOW + HOUR, windows: [], unnamed: 1 })
    expect(await of(desk, 'claude')).toEqual({ provider: 'claude', isThere: true, windows: [{ name: '5 hours', left: 0.5, at: NOW, resetsAt: END }], unnamed: 1 })
  })

  it('after a run that was refused nothing is left, also after a start, until there is something left again', async () => {
    const desk = make()
    desk.heard({ provider: 'claude', at: NOW, windows: [{ name: '5 hours', left: 0.15, resetsAt: END }, { name: 'This week', left: 0.5 }] })
    desk.heard({ provider: 'claude', at: NOW + 40 * MIN, isPart: true, windows: [{ name: '5 hours', left: 0, isUsedUp: true, resetsAt: END }] })
    await desk.settled()
    const is = [{ name: '5 hours', left: 0, at: NOW + 40 * MIN, isUsedUp: true, resetsAt: END }, { name: 'This week', left: 0.5, at: NOW }]
    for (const d of [desk, make()]) expect((await of(d, 'claude'))?.windows).toEqual(is)
    desk.heard(claude(0.9, { at: END + MIN }, '5 hours', END + 5 * HOUR))
    expect((await of(desk, 'claude'))?.windows).toEqual([{ name: '5 hours', left: 0.9, at: END + MIN, resetsAt: END + 5 * HOUR }])
  })

  it('that Codex takes no more work stays, with its own age and after a start, until Codex says that it does', async () => {
    const desk = make()
    const codexSays = (at: number, over: Partial<UsageReading>): void => desk.heard({ provider: 'codex', at, windows: [{ name: '5 hours', left: 0.9 }], ...over })
    codexSays(NOW, { stopped: {} })
    await desk.settled()
    for (const d of [desk, make()]) expect(await of(d, 'codex')).toEqual({ provider: 'codex', isThere: true, windows: [{ name: '5 hours', left: 0.9, at: NOW }], stopped: { at: NOW } })
    // Codex could not tell: that is no yes.
    codexSays(NOW + MIN, { isStopUnknown: true })
    expect((await of(desk, 'codex'))?.stopped).toEqual({ at: NOW })
    codexSays(NOW + 2 * MIN, { stopped: { hasCredits: true } })
    expect((await of(desk, 'codex'))?.stopped).toEqual({ at: NOW + 2 * MIN, hasCredits: true })
    codexSays(NOW + 3 * MIN, {})
    await desk.settled()
    for (const d of [desk, make()]) expect((await of(d, 'codex'))?.stopped).toBeUndefined()
  })

  it('a time that cannot be one is not taken from the file', async () => {
    for (const bad of [{ resetsAt: 1.79e18 }, { at: 1.79e18 }, { at: 5 }]) {
      await writeFile(file, JSON.stringify({ claude: { windows: [{ name: '5 hours', left: 0.5, at: NOW, earlier: [], ...bad }] } }))
      const desk = make()
      expect((await of(desk, 'claude'))?.windows).toEqual([])
      desk.heard(claude(0.4))
      await desk.settled()
      expect((await of(make(), 'claude'))?.windows).toMatchObject([{ left: 0.4 }])
    }
  })

  it('asks the others when the card is opened, once a minute at most, and every ten minutes only while the app is in front', async () => {
    const desk = make()
    await rest(desk)
    expect(asked).toBe(0)
    desk.front()
    desk.look()
    await rest(desk)
    expect(asked).toBe(1)
    pass(AGAIN_MS)
    desk.front()
    expect(asked).toBe(1)
    desk.look()
    await rest(desk)
    expect(asked).toBe(2)
    pass(EVERY_MS)
    await rest(desk)
    expect(asked).toBe(3)
    looks = 'nobody'
    pass(EVERY_MS)
    pass(10 * EVERY_MS)
    await rest(desk)
    expect(asked).toBe(3)
    expect(timers).toEqual([])
    looks = 'somebody'
    desk.front()
    await rest(desk)
    expect(asked).toBe(4)
    desk.stop()
    pass(EVERY_MS)
    desk.look()
    expect(asked).toBe(4)
  })

  it('starts nothing while the Mac is idle, however long, and asks within a minute once somebody is back, for which there is no event', async () => {
    const desk = make()
    desk.front()
    await rest(desk)
    looks = 'idle'
    pass(EVERY_MS)
    for (let i = 0; i < 9 * 60; i++) pass(LOOK_AGAIN_MS)
    await rest(desk)
    expect(asked).toBe(1)
    expect(timers).toHaveLength(1)
    looks = 'somebody'
    pass(LOOK_AGAIN_MS)
    await rest(desk)
    expect(asked).toBe(2)
    // And as before from there on.
    pass(LOOK_AGAIN_MS)
    await rest(desk)
    expect(asked).toBe(2)
    pass(EVERY_MS - LOOK_AGAIN_MS)
    await rest(desk)
    expect(asked).toBe(3)
  })

  it('asks after an unlock when its time came while the screen was locked, also if the lock is told to be gone a moment late', async () => {
    const desk = make()
    desk.front()
    await rest(desk)
    looks = 'nobody'
    pass(EVERY_MS)
    expect(timers).toEqual([])
    // The unlock. The first look can come too early.
    desk.front()
    expect(asked).toBe(1)
    looks = 'somebody'
    pass(LOOK_AGAIN_MS)
    await rest(desk)
    expect(asked).toBe(2)
    // One in the middle of the ten minutes asks nothing, and in the background it is one look and no more.
    desk.front()
    await rest(desk)
    expect(asked).toBe(2)
    looks = 'nobody'
    pass(EVERY_MS)
    desk.front()
    pass(LOOK_AGAIN_MS)
    expect(timers).toEqual([])
    await rest(desk)
    expect(asked).toBe(2)
  })

  it('is told by the app of a focus, of an unlock and of the end of sleep', async () => {
    const index = await readFile(join(import.meta.dirname, '../../src/main/index.ts'), 'utf8')
    expect(index).toContain("app.on('browser-window-focus', usage.front)")
    expect(index).toContain('presence.onResume(usage.front)')
    expect(index).toContain('whoLooks: () => whoLooks(BrowserWindow.getAllWindows(), presence)')
  })

  it('asks when somebody comes back although the clock was set back meanwhile', async () => {
    const desk = make()
    desk.front()
    await rest(desk)
    looks = 'nobody'
    pass(EVERY_MS)
    now = NOW + MIN
    looks = 'somebody'
    desk.front()
    await rest(desk)
    expect(asked).toBe(2)
  })

  it('says what is not on this Mac, and why one that is has no numbers; its last ones stay beside that', async () => {
    const desk = make()
    desk.look()
    await rest(desk)
    expect((await desk.read()).slice(1)).toEqual([{ provider: 'codex', isThere: false, windows: [] }, { provider: 'google', isThere: false, windows: [] }])
    codex = { provider: 'codex', at: NOW, windows: [{ name: '5 hours', left: 0.4 }] }
    google = '/invented/agy'
    pass(AGAIN_MS)
    desk.look()
    await rest(desk)
    const [, first, second] = await desk.read()
    expect(first).toEqual({ provider: 'codex', isThere: true, windows: [{ name: '5 hours', left: 0.4, at: NOW }] })
    expect(second).toEqual({ provider: 'google', isThere: true, windows: [], problem: 'Antigravity shows its limits only in its own /usage, so there are no numbers here.' })
    codex = { provider: 'codex', problem: 'Codex did not answer in time.' }
    pass(AGAIN_MS)
    desk.look()
    await rest(desk)
    expect((await desk.read())[1]).toEqual({ ...first, problem: 'Codex did not answer in time.' })
    expect((await make().read())[1]).toEqual(first)
  })
})
