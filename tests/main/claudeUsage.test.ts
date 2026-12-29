import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { hearLine, onClaudeUsage, readRateLimitLine } from '../../src/main/usage/claude'
import type { UsageReading } from '../../src/main/usage/reading'

const AT = 1_798_360_000_000
/** As it came from a real run, on a Team plan. */
const LINE =
  '{"type":"rate_limit_event","rate_limit_info":{"status":"allowed","resetsAt":1798370400,"rateLimitType":"five_hour","isUsingOverage":false,"unifiedWindows":{"five_hour":{"utilization":0.11,"resetsAt":1798370400,"status":"allowed"},"seven_day":{"utilization":0.33,"resetsAt":1798448400,"status":"allowed"}}}}'
const [FIVE, WEEK] = [5 * 3_600_000, 7 * 24 * 3_600_000]
const line = (info: object): string => JSON.stringify({ type: 'rate_limit_event', rate_limit_info: info })

afterEach(() => onClaudeUsage(undefined))

describe('what a run of Claude Code says of the limits', () => {
  it('both limits, by the name the user knows, with what is left and when each starts again', () => {
    const reading = readRateLimitLine(LINE, AT)
    expect(reading).toEqual({
      provider: 'claude',
      at: AT,
      windows: [
        { name: '5 hours', left: expect.closeTo(0.89, 9) as number, lasts: FIVE, resetsAt: 1_798_370_400_000 },
        { name: 'This week', left: expect.closeTo(0.67, 9) as number, lasts: WEEK, resetsAt: 1_798_448_400_000 }
      ]
    })
  })

  it('an unknown limit gets no name: it is left out and counted; null is no limit', () => {
    const unifiedWindows = { seven_day: { utilization: 1.04 }, seven_day_new: { utilization: 0.9, resetsAt: 1798448400 }, toString: { utilization: 0.2 }, five_hour: null }
    expect(readRateLimitLine(line({ unifiedWindows }), AT)).toEqual({ provider: 'claude', at: AT, windows: [{ name: 'This week', left: 0, lasts: WEEK }], unnamed: 2 })
  })

  it('without the list of limits the one that the line names, if it says how much is used, and the others stay as they are', () => {
    expect(readRateLimitLine(line({ rateLimitType: 'seven_day', utilization: 0.8, resetsAt: 1798448400 }), AT)).toEqual({
      provider: 'claude', at: AT, isPart: true, windows: [{ name: 'This week', left: expect.closeTo(0.2, 9) as number, lasts: WEEK, resetsAt: 1_798_448_400_000 }]
    })
    expect(readRateLimitLine(line({ status: 'allowed', rateLimitType: 'five_hour', resetsAt: 1798370400, unifiedWindows: null }), AT)).toBeUndefined()
    expect(readRateLimitLine(line({ rateLimitType: 'something_new', utilization: 0.8 }), AT)).toEqual({ provider: 'claude', at: AT, isPart: true, windows: [], unnamed: 1 })
  })

  describe('a limit that refuses has nothing left, whatever number stands beside it', () => {
    const END = 1_798_370_400
    const usedUp = { name: '5 hours', left: 0, isUsedUp: true, lasts: FIVE, resetsAt: END * 1000 }
    const week = { name: 'This week', left: 0.5, lasts: WEEK }
    it.each<[string, object, object]>([
      ['named by the line alone', { status: 'rejected', rateLimitType: 'five_hour', resetsAt: END }, { isPart: true, windows: [usedUp] }],
      ['with a number in the line', { status: 'rejected', rateLimitType: 'five_hour', resetsAt: END, utilization: 0.9 }, { isPart: true, windows: [usedUp] }],
      ['in the list, with a number', { unifiedWindows: { five_hour: { status: 'rejected', utilization: 0.9, resetsAt: END }, seven_day: { utilization: 0.5 } } }, { windows: [usedUp, week] }],
      ['in the list, without one', { unifiedWindows: { five_hour: { status: 'rejected', resetsAt: END }, seven_day: { utilization: 0.5 } } }, { windows: [usedUp, week] }],
      ['by the line, beside a list that does not say so', { status: 'rejected', rateLimitType: 'five_hour', resetsAt: END, unifiedWindows: { five_hour: { status: 'allowed', utilization: 0.9 }, seven_day: { utilization: 0.5 } } }, { windows: [usedUp, week] }],
      ['by the line, beside a list without it', { status: 'rejected', rateLimitType: 'five_hour', resetsAt: END, unifiedWindows: { seven_day: { utilization: 0.5 } } }, { windows: [week, usedUp] }],
      ['one without a name is counted, and says nothing of the others', { status: 'rejected', rateLimitType: 'seven_day_new', unifiedWindows: { seven_day: { utilization: 0.5 } } }, { windows: [week], unnamed: 1 }],
      ['nor alone', { status: 'rejected', rateLimitType: 'seven_day_new' }, { isPart: true, windows: [], unnamed: 1 }]
    ])('%s', (_name, info, is) => expect(readRateLimitLine(line(info), AT)).toEqual({ provider: 'claude', at: AT, ...is }))

    it('but not when it is the extra usage that refuses, or when nobody knows which one it is', () => {
      const unifiedWindows = { five_hour: { status: 'allowed', utilization: 0.5 } }
      const is = { provider: 'claude', at: AT, windows: [{ name: '5 hours', left: 0.5, lasts: FIVE }] }
      expect(readRateLimitLine(line({ status: 'allowed', overageStatus: 'rejected', rateLimitType: 'five_hour', unifiedWindows }), AT)).toEqual(is)
      expect(readRateLimitLine(line({ status: 'rejected', unifiedWindows }), AT)).toEqual(is)
      expect(readRateLimitLine(line({ status: 'rejected' }), AT)).toBeUndefined()
    })
  })

  it('an end that cannot be a time is none, and the number stays', () => {
    for (const resetsAt of [1.79e18, 1.79e15, 5, 1e300]) expect(readRateLimitLine(line({ unifiedWindows: { five_hour: { utilization: 0.5, resetsAt } } }), AT)?.windows, String(resetsAt)).toEqual([{ name: '5 hours', left: 0.5, lasts: FIVE }])
  })

  it('a number that cannot be a share is not guessed at, and what is no such line says nothing', () => {
    expect(readRateLimitLine(line({ unifiedWindows: { five_hour: { utilization: 11 } } }), AT)).toBeUndefined()
    for (const other of ['', 'rate_limit_event', '{"type":"rate_limit_event"', '{"type":"rate_limit_event"}', line({}), '{"type":"system","subtype":"init"}']) expect(readRateLimitLine(other, AT), other).toBeUndefined()
    // What somebody has written in Slack stands inside a result, and is never taken for a line of Claude Code.
    expect(readRateLimitLine(JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a', content: LINE }] } }), AT)).toBeUndefined()
  })
})

describe('the hand-over', () => {
  it('tells the desk, and a desk that fails is nobody else\'s trouble', () => {
    const heard: UsageReading[] = []
    hearLine(LINE)
    onClaudeUsage((r) => heard.push(r))
    hearLine(LINE)
    hearLine('{"type":"result"}')
    expect(heard).toHaveLength(1)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    onClaudeUsage(() => {
      throw new Error('full disk')
    })
    expect(() => hearLine(LINE)).not.toThrow()
    expect(error).toHaveBeenCalledOnce()
    error.mockRestore()
  })

  it('every run in the background goes through it: whoever writes the arguments of one starts it where the lines are heard', () => {
    const src = join(import.meta.dirname, '../../src/main')
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts')).map((f) => ({ f, text: readFileSync(join(src, f), 'utf8') }))
    const runs = files.filter(({ f, text }) => text.includes("'--output-format'") || (/build(Watcher|Side)Args\(/.test(text) && f !== 'claude/args.ts'))
    expect(runs.map(({ f }) => f)).toEqual(expect.arrayContaining(['side/sideDesk.ts']))
    expect(runs.length).toBeGreaterThanOrEqual(4)
    for (const { f, text } of runs) if (f !== 'claude/args.ts') expect(text, f).toMatch(/startHeadless\(|hearLine\(/)
    expect(files.find(({ f }) => f === 'claude/headless.ts')?.text).toContain('hearLine(line)')
  })
})
