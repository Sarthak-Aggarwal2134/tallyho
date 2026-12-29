// When a calendar is read, and when not: only after the user's yes, by the clock, and never more than that costs. A clock and readers of
// the test's own.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MINUTE, readingRange, type CalendarEvent, type MeetingsFrom, type MeetingsView } from '@shared/meetings'
import { defaultSettings, type Settings } from '@shared/settings'
import { HelperError, type HelperEvents, type Permission } from '../../src/main/meetings/calendarHelper'
import { createMeetingDesk, MAX_PAID_A_DAY, type MeetingDesk } from '../../src/main/meetings/desk'
import { ASK_AGAIN, createMacCalendar, REFUSED } from '../../src/main/meetings/macCalendar'
import type { Reading } from '../../src/main/meetings/reader'

const HOUR = 60 * MINUTE
/** A Monday. */
const NINE = new Date(2026, 11, 28, 9, 0).getTime()
const at = (h: number, m = 0, day = 28): number => new Date(2026, 11, day, h, m).getTime()
const MEET = 'https://meet.google.com/abc-defg-hij'
const event = (id: string, start: number, over: Partial<CalendarEvent> = {}): CalendarEvent => ({ id, title: id, start, end: start + 30 * MINUTE, answer: 'yes', hasOthers: true, call: MEET, links: [], ...over })

interface World {
  desk: MeetingDesk
  settings: Settings
  views: MeetingsView[]
  /** What was done, in its order: `ask` is the question of macOS. */
  did: string[]
  opened: string[]
  reminded: string[]
  presence: { isOnline: boolean; isAtMac: boolean; isLocked: boolean; isInFront: boolean }
  /** What the next readings through Claude bring; the last one stays. */
  claude: Reading[]
  mac: { permission: Permission; answers: Permission; events: CalendarEvent[]; calendars: HelperEvents['calendars']; cannotBuild?: boolean }
  now: number
  pass(ms: number): Promise<void>
  settle(): Promise<void>
  last(): MeetingsView
}

let dir: string
let worlds: World[]
const file = (): string => join(dir, 'meetings.json')
const GOOGLE = { id: 'c1', name: 'Work', account: 'Google', kind: 'caldav' }

function make(over: { from?: MeetingsFrom; settings?: Partial<Settings>; now?: number; claude?: Reading[]; isHeld?: boolean; problems?: Partial<Record<'mac' | 'claude', string>>; slow?: Promise<unknown> } = {}): World {
  let timer: { at: number; fn: () => void } | undefined
  const w: World = {
    settings: { ...defaultSettings, ...(over.from !== undefined && { meetingsFrom: over.from }), ...over.settings },
    views: [],
    did: [],
    opened: [],
    reminded: [],
    presence: { isOnline: true, isAtMac: true, isLocked: false, isInFront: true },
    claude: over.claude ?? [{ events: [event('Standup', at(12))] }],
    mac: { permission: 'not-asked', answers: 'allowed', events: [event('Standup', at(12), { calendar: 'c1' })], calendars: [GOOGLE] },
    now: over.now ?? NINE,
    async settle() {
      for (let i = 0; i < 3; i++) {
        await new Promise((r) => setImmediate(r))
        await w.desk.settled()
      }
    },
    async pass(ms) {
      const until = w.now + ms
      await w.settle()
      while (timer && timer.at <= until) {
        const { at: when, fn } = timer
        timer = undefined
        w.now = Math.max(w.now, when)
        fn()
        await w.settle()
      }
      w.now = until
    },
    last: () => w.views.at(-1)!,
    desk: undefined as unknown as MeetingDesk
  }
  const mac = createMacCalendar({
    problem: async () => over.problems?.mac,
    sweep: async () => void w.did.push('sweep'),
    prepare: async () => {
      w.did.push('prepare')
      if (w.mac.cannotBuild) throw new HelperError('It could not be built.')
    },
    state: async () => (w.did.push('state'), w.mac.permission),
    ask: async () => (w.did.push('ask'), (w.mac.permission = w.mac.answers)),
    events: async () => {
      w.did.push('read mac')
      return w.mac.permission === 'allowed' ? { calendars: w.mac.calendars, events: w.mac.events } : w.mac.permission
    },
    stop: () => undefined
  })
  w.desk = createMeetingDesk({
    file: file(),
    readers: {
      mac,
      claude: {
        problem: async () => over.problems?.claude,
        read: async (range) => {
          expect(range).toEqual(readingRange(w.now))
          w.did.push('read claude')
          await over.slow
          return w.claude.length > 1 ? w.claude.shift()! : w.claude[0]!
        },
        stop: () => undefined
      }
    },
    settings: async () => w.settings,
    saveFrom: async (from) => {
      w.settings = { ...w.settings, meetingsFrom: from }
      w.desk.settingsSaved(w.settings)
    },
    presence: { isOnline: () => w.presence.isOnline, isAtMac: () => w.presence.isAtMac && !w.presence.isLocked, isLocked: () => w.presence.isLocked, isInFront: () => w.presence.isInFront },
    now: () => w.now,
    setTimer: (fn, ms) => {
      const its = { at: w.now + ms, fn }
      timer = its
      return () => void (timer === its && (timer = undefined))
    },
    openLink: async (url) => void w.opened.push(url),
    openCalendarApp: async () => void w.opened.push('the Calendar app'),
    remind: (title) => void w.reminded.push(title),
    onChanged: (view) => void w.views.push(view),
    onError: () => undefined,
    ...(over.isHeld && { isHeld: true })
  })
  worlds.push(w)
  return w
}
const reads = (w: World): string[] => w.did.filter((d) => d.startsWith('read'))

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'td-desk-'))
  worlds = []
})
afterEach(async () => {
  for (const w of worlds) w.desk.stop()
  await rm(dir, { recursive: true, force: true, maxRetries: 5 })
})

describe('before the user has said yes', () => {
  it.each<[string, MeetingsFrom | undefined]>([['not asked yet', undefined], ['"Not now"', 'off']])('nothing is read, built or asked, whatever happens: %s', async (_n, from) => {
    const w = make(from === undefined ? {} : { from })
    w.desk.start()
    await w.pass(3 * HOUR)
    w.desk.front()
    w.desk.settingsSaved({ ...w.settings, meetingsRemind: true })
    await w.desk.again()
    await w.pass(24 * HOUR)
    // What a crash has left behind is taken away in any case: it can have titles in it.
    expect(w.did).toEqual(['sweep'])
    expect((await w.desk.view()).from).toBe(from)
  })

  it('nothing is said of the ways until both were looked at: neither can be pressed before', async () => {
    const w = make({ problems: { mac: 'This needs macOS 14 or newer.' } })
    w.desk.start()
    await w.settle()
    expect(w.last()).not.toHaveProperty('ways')
    await w.desk.view()
    w.desk.settingsSaved({ ...w.settings, meetingsRemind: true })
    await w.settle()
    expect(w.last().ways).toEqual({ mac: { ok: false, reason: 'This needs macOS 14 or newer.' }, claude: { ok: true } })
  })

  it('it says of each way whether it can be chosen', async () => {
    const w = make({ problems: { mac: 'This needs macOS 14 or newer.' } })
    expect((await w.desk.view()).ways).toEqual({ mac: { ok: false, reason: 'This needs macOS 14 or newer.' }, claude: { ok: true } })
    expect(await w.desk.use('mac')).toEqual({ ok: false, reason: 'This needs macOS 14 or newer.' })
    expect(w.did).toEqual([])
    expect(w.settings.meetingsFrom).toBeUndefined()
  })

  it('settings that cannot be read are no yes', async () => {
    const w = make({ from: 'claude' })
    await w.settle()
    const broken = createMeetingDesk({ ...deskDeps(w), settings: () => Promise.reject(new Error('damaged')) })
    broken.start()
    await w.settle()
    expect(w.did).toEqual([])
    expect((await broken.view()).from).toBe('off')
    broken.stop()
  })

  it('a test run reads nothing even after a yes, and shows no strip', async () => {
    const w = make({ from: 'claude', isHeld: true })
    w.desk.start()
    await w.pass(3 * HOUR)
    await w.desk.again()
    expect(w.did).toEqual([])
    expect((await w.desk.view()).from).toBe('off')
  })
})

/** The same parts with another one of them, for a desk that the world does not have. */
function deskDeps(w: World): Parameters<typeof createMeetingDesk>[0] {
  return {
    file: file(),
    readers: { mac: createMacCalendar({ problem: async () => undefined, sweep: async () => undefined, prepare: async () => void w.did.push('prepare'), state: async () => 'allowed', ask: async () => 'allowed', events: async () => 'refused', stop: () => undefined }), claude: { problem: async () => undefined, read: async () => (w.did.push('read claude'), { events: [] }), stop: () => undefined } },
    settings: async () => w.settings,
    saveFrom: async () => undefined,
    presence: { isOnline: () => true, isAtMac: () => true, isLocked: () => false, isInFront: () => true },
    now: () => w.now,
    setTimer: () => () => undefined,
    openLink: async () => undefined,
    openCalendarApp: async () => undefined,
    remind: () => undefined,
    onChanged: () => undefined,
    onError: () => undefined
  }
}

describe("the Mac's calendar", () => {
  it('a press has macOS ask, and a yes brings the meetings', async () => {
    const w = make()
    expect(await w.desk.use('mac')).toEqual({ ok: true })
    await w.settle()
    expect(w.did).toEqual(['prepare', 'state', 'ask', 'prepare', 'read mac'])
    expect(w.views.map((v) => v.doing).filter((d, i, all) => d !== all[i - 1])).toEqual(['preparing', 'asking', 'reading', undefined])
    expect(w.last()).toMatchObject({ from: 'mac', readAt: NINE, meetings: [{ id: 'Standup', title: 'Standup', opens: 'call' }], calendars: [{ id: 'c1', name: 'Work', isOff: false }] })
    expect(w.last()).not.toHaveProperty('trouble')
  })

  it('a no is said, macOS is not asked again, and the way through Claude is still there', async () => {
    const w = make()
    w.mac.answers = 'refused'
    await w.desk.use('mac')
    await w.settle()
    expect(w.last()).toMatchObject({ from: 'mac', trouble: { is: 'refused', text: REFUSED } })
    await w.pass(HOUR)
    await w.desk.again()
    expect(w.did.filter((d) => d === 'ask')).toHaveLength(1)
    await w.desk.use('claude')
    await w.settle()
    expect(w.last()).toMatchObject({ from: 'claude', meetings: [{ id: 'Standup' }] })
    expect(w.last()).not.toHaveProperty('trouble')
  })

  it('after a start of the app it only reads. If macOS has to ask once more, that waits for a press', async () => {
    const w = make({ from: 'mac' })
    w.desk.start()
    await w.pass(HOUR)
    expect(w.did).not.toContain('ask')
    expect(w.last().trouble).toEqual({ is: 'ask-again', text: ASK_AGAIN })
    await w.desk.again()
    await w.settle()
    expect(w.did).toContain('ask')
    expect(w.last()).toMatchObject({ meetings: [{ id: 'Standup' }] })
  })

  it('is read every ten minutes while the app is in front, and at the moments of the strip also when it is not', async () => {
    const w = make({ from: 'mac' })
    w.mac.permission = 'allowed'
    w.desk.start()
    await w.pass(35 * MINUTE)
    expect(reads(w)).toHaveLength(4)
    w.presence.isInFront = false
    // 9:35 to 13:00: ten minutes before the meeting at 12, at its start and at its end.
    await w.pass(at(13) - w.now)
    expect(reads(w)).toHaveLength(7)
    w.presence.isInFront = true
    w.desk.front()
    await w.settle()
    expect(reads(w)).toHaveLength(8)
  })

  it('a helper that cannot be built is tried again only by a press, also after a start of the app', async () => {
    const first = make({ from: 'mac' })
    first.mac.cannotBuild = true
    first.desk.start()
    await first.pass(5 * HOUR)
    expect(first.did).toEqual(['sweep', 'prepare'])
    expect(first.last().trouble).toEqual({ is: 'stopped', text: 'It could not be built.' })
    first.desk.stop()
    const w = make({ from: 'mac', now: NINE + 6 * HOUR })
    w.mac.cannotBuild = true
    w.desk.start()
    await w.pass(2 * HOUR)
    expect(w.did).toEqual(['sweep'])
    // One press is one build.
    await w.desk.again()
    await w.settle()
    expect(w.did).toEqual(['sweep', 'prepare'])
    expect(w.last().trouble?.is).toBe('stopped')
    w.mac.cannotBuild = false
    await w.desk.again()
    await w.settle()
    expect(w.last()).toMatchObject({ meetings: [{ id: 'Standup' }] })
  })

  it('without an account in the Mac\'s Calendar it says so, but not while there are meetings', async () => {
    const w = make({ from: 'mac' })
    w.mac = { ...w.mac, permission: 'allowed', events: [], calendars: [{ id: 'l', name: 'Home', account: 'iCloud', kind: 'caldav' }] }
    w.desk.start()
    await w.settle()
    expect(w.last().trouble?.is).toBe('no-account')
    w.mac.events = [event('Standup', at(12), { calendar: 'l' })]
    await w.desk.again()
    await w.settle()
    expect(w.last()).not.toHaveProperty('trouble')
  })

  it('a calendar that is switched off is gone at once, and comes back without a reading', async () => {
    const w = make({ from: 'mac' })
    w.mac.permission = 'allowed'
    w.mac.calendars = [GOOGLE, { ...GOOGLE, id: 'c2', name: 'Team' }]
    // The same meeting stands in both.
    w.mac.events = [event('a', at(12), { title: 'Plan', calendar: 'c1' }), event('b', at(12), { title: 'Plan', calendar: 'c2' }), event('c', at(15), { calendar: 'c2' })]
    w.desk.start()
    await w.settle()
    const n = reads(w).length
    const show = async (off: string[]): Promise<string[]> => {
      w.settings = { ...w.settings, meetingCalendarsOff: off }
      w.desk.settingsSaved(w.settings)
      await w.settle()
      return w.last().meetings.map((m) => m.id)
    }
    expect(w.last().meetings.map((m) => m.id)).toEqual(['a', 'c'])
    expect(await show(['c1'])).toEqual(['b', 'c'])
    expect(await show(['c2'])).toEqual(['a'])
    expect(w.last().calendars).toEqual([{ id: 'c1', name: 'Work', isOff: false }, { id: 'c2', name: 'Team', isOff: true }])
    expect(await show([])).toEqual(['a', 'c'])
    expect(reads(w)).toHaveLength(n)
  })
})

describe('through Claude, where each reading is paid for', () => {
  it('at the start, then once an hour, and by a press', async () => {
    const w = make({ from: 'claude' })
    w.desk.start()
    await w.pass(59 * MINUTE)
    expect(reads(w)).toHaveLength(1)
    await w.pass(3 * HOUR)
    expect(reads(w)).toHaveLength(4)
    await w.desk.again()
    await w.settle()
    expect(reads(w)).toHaveLength(5)
    expect(w.did).toEqual(['sweep', ...Array(5).fill('read claude')])
  })

  it.each<[string, Partial<World['presence']>]>([
    ['away', { isAtMac: false }],
    ['locked', { isLocked: true }],
    ['offline', { isOnline: false }]
  ])('not while the user is %s; once that is over it is read, and only once', async (_n, over) => {
    const w = make({ from: 'claude' })
    Object.assign(w.presence, over)
    w.desk.start()
    await w.pass(5 * HOUR)
    expect(reads(w)).toEqual([])
    Object.assign(w.presence, { isAtMac: true, isLocked: false, isOnline: true })
    w.desk.front()
    await w.pass(10 * MINUTE)
    expect(reads(w)).toHaveLength(1)
  })

  it('a start of the app within the hour pays for nothing twice, and shows what is kept', async () => {
    const first = make({ from: 'claude' })
    first.desk.start()
    await first.settle()
    first.desk.stop()
    const w = make({ from: 'claude', now: NINE + 30 * MINUTE })
    w.desk.start()
    await w.settle()
    expect((await w.desk.view()).meetings.map((m) => m.id)).toEqual(['Standup'])
    expect(reads(w)).toEqual([])
    await w.pass(31 * MINUTE)
    expect(reads(w)).toHaveLength(1)
  })

  it('two presses at once are one reading', async () => {
    let end = (): void => undefined
    const w = make({ from: 'claude', slow: new Promise<void>((r) => (end = r)) })
    w.desk.start()
    void w.desk.again()
    void w.desk.again()
    await new Promise((r) => setTimeout(r, 20))
    end()
    await w.settle()
    expect(reads(w)).toHaveLength(1)
  })

  it('after three failures it stops and says why; a press begins anew', async () => {
    const w = make({ from: 'claude', claude: [{ problem: 'Claude Code did not answer in time.' }] })
    w.desk.start()
    await w.settle()
    expect(w.last().trouble).toEqual({ is: 'failed', text: 'Claude Code did not answer in time.' })
    await w.pass(12 * HOUR)
    expect(reads(w)).toHaveLength(3)
    expect(w.last().trouble).toEqual({ is: 'stopped', text: 'Claude Code did not answer in time.' })
    w.claude = [{ events: [event('Standup', at(21, 30))] }]
    await w.desk.again()
    await w.settle()
    expect(w.last()).toMatchObject({ meetings: [{ id: 'Standup' }] })
    expect(w.last()).not.toHaveProperty('trouble')
    await w.pass(61 * MINUTE)
    expect(reads(w)).toHaveLength(5)
  })

  it('failures outlast a start of the app: three in a row are three, however often it is started, and a stop stays one', async () => {
    let paid = 0
    for (let i = 0; i < 6; i++) {
      const w = make({ from: 'claude', now: NINE + i * 30 * MINUTE, claude: [{ problem: 'No answer.' }] })
      w.desk.start()
      await w.settle()
      paid += reads(w).length
      if (i >= 3) expect((await w.desk.view()).trouble).toEqual({ is: 'stopped', text: 'No answer.' })
      w.desk.stop()
    }
    expect(paid).toBe(3)
    const w = make({ from: 'claude', now: NINE + 4 * HOUR })
    w.desk.start()
    await w.desk.again()
    await w.settle()
    expect(reads(w)).toHaveLength(1)
    expect(w.last()).not.toHaveProperty('trouble')
  })

  it('at most so many a day by itself, also over many starts; a press is not one of them, and the next day begins anew', async () => {
    // Two of three fail, so that it is tried again soon and never stops.
    const flaky: Reading[] = Array.from({ length: 200 }, (_, i) => (i % 3 === 2 ? { events: [] } : { problem: 'x' }))
    const midnight = at(0, 1)
    const w = make({ from: 'claude', now: midnight, claude: flaky })
    w.desk.start()
    await w.pass(23 * HOUR)
    const day = reads(w).length
    expect(day).toBeLessThanOrEqual(MAX_PAID_A_DAY)
    w.desk.stop()
    await writeFile(file(), JSON.stringify({ from: 'claude', tries: { at: at(8), failures: 0, day: '2026-12-28', paid: MAX_PAID_A_DAY } }))
    const full = make({ from: 'claude', now: at(10) })
    full.desk.start()
    await full.pass(10 * HOUR)
    expect(reads(full)).toHaveLength(0)
    await full.desk.again()
    await full.settle()
    expect(reads(full)).toHaveLength(1)
    await full.pass(6 * HOUR)
    expect(reads(full).length).toBeGreaterThan(1)
  })

  it('one that cannot be trusted, or waits for the user, is not tried again by itself', async () => {
    const w = make({ from: 'claude', claude: [{ problem: 'Claude Code did not ask the app', isOver: true }] })
    w.desk.start()
    await w.pass(12 * HOUR)
    expect(reads(w)).toHaveLength(1)
    expect(w.last().trouble?.is).toBe('stopped')
  })

  it('what could not be read is told with the rest', async () => {
    const w = make({ from: 'claude', claude: [{ events: [event('Standup', at(12))], unread: 2, isCut: true }] })
    w.desk.start()
    await w.settle()
    expect(w.last()).toMatchObject({ unread: 2, isCut: true })
  })

  it('a failure keeps the meetings that are known, with their time', async () => {
    const w = make({ from: 'claude', claude: [{ events: [event('Standup', at(12))] }, { problem: 'x' }] })
    w.desk.start()
    await w.pass(61 * MINUTE)
    expect(w.last()).toMatchObject({ meetings: [{ id: 'Standup' }], readAt: NINE, trouble: { is: 'failed' } })
  })

  it('a clock that was set back does not hold it up', async () => {
    const w = make({ from: 'claude' })
    w.desk.start()
    await w.settle()
    w.now -= 5 * HOUR
    w.desk.front()
    await w.settle()
    expect(reads(w)).toHaveLength(2)
  })
})

describe('settings that change under it', () => {
  it('a file that was edited by hand and names another way is followed: that one is read, and macOS is asked only by a press', async () => {
    const w = make({ from: 'claude' })
    w.desk.start()
    await w.settle()
    w.settings = { ...w.settings, meetingsFrom: 'mac' }
    await w.pass(2 * HOUR)
    expect(w.last()).toMatchObject({ from: 'mac', trouble: { is: 'ask-again' } })
    expect(w.did).not.toContain('ask')
    w.settings = { ...w.settings, meetingsFrom: undefined }
    await w.pass(HOUR)
    expect(w.last()).not.toHaveProperty('from')
    const n = reads(w).length
    await w.pass(3 * HOUR)
    expect(reads(w)).toHaveLength(n)
  })

  it.each<[string, () => Promise<Settings>]>([
    ['names another way each time', (() => {
      // Never the one that the desk has: it follows, and the next look names the other again.
      let n = 0
      return () => new Promise<Settings>((r) => setImmediate(() => r({ ...defaultSettings, meetingsFrom: n++ % 2 ? 'claude' : 'mac' })))
    })()],
    ['cannot be read', () => Promise.reject(new Error('damaged'))]
  ])('it never looks at them again without a pause: a file that %s', async (_n, settings) => {
    const w = make({ from: 'claude' })
    await w.settle()
    let looks = 0
    let isOn = false
    const pauses: number[] = []
    const desk = createMeetingDesk({
      ...deskDeps(w),
      settings: () => (isOn ? (looks++, settings()) : Promise.resolve(w.settings)),
      setTimer: (_fn, ms) => (pauses.push(ms), () => undefined)
    })
    await desk.settled()
    isOn = true
    desk.start()
    await new Promise((r) => setTimeout(r, 50))
    desk.stop()
    // One look for one reading: whatever comes next waits for a timer.
    expect(looks).toBeLessThanOrEqual(2)
    expect(Math.min(...pauses)).toBeGreaterThanOrEqual(1000)
  })
})

describe('another choice', () => {
  it('while something is read: what comes of it is thrown away', async () => {
    let end = (): void => undefined
    const w = make({ from: 'claude', slow: new Promise<void>((r) => (end = r)) })
    w.desk.start()
    await new Promise((r) => setTimeout(r, 20))
    await w.desk.use('off')
    end()
    await w.settle()
    expect(await w.desk.view()).toMatchObject({ from: 'off', meetings: [] })
    expect(await readFile(file(), 'utf8').catch(() => '')).not.toContain('Standup')
    await w.pass(5 * HOUR)
    expect(reads(w)).toHaveLength(1)
  })

  it('the other way while one is being read: macOS asks at once, and what the first one brings is nothing', async () => {
    let end = (): void => undefined
    const w = make({ from: 'claude', slow: new Promise<void>((r) => (end = r)) })
    w.mac.events = [event('Of the Mac', at(12), { calendar: 'c1' })]
    w.desk.start()
    await new Promise((r) => setTimeout(r, 20))
    await w.desk.use('mac')
    await w.settle()
    expect(w.did.slice(1)).toEqual(['read claude', 'prepare', 'state', 'ask', 'prepare', 'read mac'])
    end()
    await w.settle()
    expect(w.last()).toMatchObject({ from: 'mac', meetings: [{ id: 'Of the Mac' }] })
    expect(w.last()).not.toHaveProperty('doing')
  })

  it('"off" takes what is kept out of the file', async () => {
    const w = make({ from: 'claude' })
    w.desk.start()
    await w.settle()
    expect(await readFile(file(), 'utf8')).toContain('Standup')
    await w.desk.use('off')
    await w.settle()
    expect(await readFile(file(), 'utf8')).not.toContain('Standup')
  })
})

describe('what is kept', () => {
  it('is a few fields, and neither the window nor the file has more', async () => {
    const secret = { ...event('Standup', at(12)), description: 'secret notes', attendees: ['jane@example.com'], links: ['https://docs.example.com/secret'] }
    const w = make({ from: 'claude', claude: [{ events: [secret, event('Focus', at(14), { call: undefined, hasOthers: false })] }] })
    w.desk.start()
    await w.settle()
    const text = await readFile(file(), 'utf8')
    expect(JSON.parse(text)).toEqual({ from: 'claude', tries: { at: NINE, failures: 0, day: '2026-12-28', paid: 1 }, read: { at: NINE, calendars: [], meetings: [{ id: 'Standup', title: 'Standup', start: at(12), end: at(12, 30), answer: 'yes', link: MEET }] } })
    const shown = JSON.stringify(w.views)
    for (const word of ['secret', 'jane@', 'meet.google.com', 'Focus']) expect(shown).not.toContain(word)
  })

  it('fields of a newer version stay, and a file that cannot be read is not replaced', async () => {
    await writeFile(file(), JSON.stringify({ from: 'mac', read: { at: 1, calendars: [], meetings: [] }, newer: { x: 1 } }))
    const w = make({ from: 'claude' })
    w.desk.start()
    await w.settle()
    expect(JSON.parse(await readFile(file(), 'utf8'))).toMatchObject({ newer: { x: 1 }, from: 'claude' })
    await writeFile(file(), 'half a fi')
    const other = make({ from: 'claude' })
    other.desk.start()
    await other.settle()
    expect(other.last()).toMatchObject({ meetings: [{ id: 'Standup' }] })
    expect(await readFile(file(), 'utf8')).toBe('half a fi')
  })

  it('a link in the file that somebody has changed is not opened', async () => {
    await writeFile(file(), JSON.stringify({ from: 'claude', tries: { at: NINE, failures: 0, day: '2026-12-28', paid: 1 }, read: { at: NINE, calendars: [], meetings: [{ id: 'x', title: 'x', start: at(12), end: at(13), answer: 'yes', link: 'https://evil.example/x' }] } }))
    const w = make({ from: 'claude' })
    w.desk.start()
    await w.settle()
    expect(await w.desk.open('x')).toMatchObject({ ok: false })
    expect(w.opened).toEqual([])
  })
})

describe('a press on a meeting', () => {
  it('opens its call, or its page in Google Calendar, or the Calendar app, and nothing that the window names', async () => {
    const page = 'https://www.google.com/calendar/event?eid=abc'
    const w = make({ from: 'claude', claude: [{ events: [event('call', at(12)), event('page', at(13), { call: undefined, page })] }] })
    w.desk.start()
    await w.settle()
    expect(w.last().meetings.map((m) => m.opens)).toEqual(['call', 'page'])
    expect([await w.desk.open('call'), await w.desk.open('page')]).toEqual([{ ok: true }, { ok: true }])
    expect(w.opened).toEqual([MEET, page])
    for (const id of ['https://evil.example', '', 'gone']) expect(await w.desk.open(id)).toMatchObject({ ok: false })
    expect(w.opened).toHaveLength(2)
    const m = make({ from: 'mac' })
    m.mac.permission = 'allowed'
    m.mac.events = [event('app', at(12), { call: undefined, calendar: 'c1' })]
    m.desk.start()
    await m.settle()
    expect(m.last().meetings).toMatchObject([{ opens: 'app' }])
    await m.desk.open('app')
    expect(m.opened).toEqual(['the Calendar app'])
  })

  it('nothing opens by itself, at any moment of the day', async () => {
    const w = make({ from: 'claude', settings: { meetingsRemind: true } })
    w.desk.start()
    await w.pass(24 * HOUR)
    expect(w.opened).toEqual([])
  })
})

describe('the reminder', () => {
  it('is off at first', async () => {
    const w = make({ from: 'claude' })
    w.desk.start()
    await w.pass(5 * HOUR)
    expect(w.reminded).toEqual([])
  })

  it('comes once, a minute before, and not for one that has begun while the Mac slept', async () => {
    const w = make({ from: 'claude', settings: { meetingsRemind: true }, claude: [{ events: [event('Standup', at(12)), event('Late', at(15))] }] })
    w.desk.start()
    await w.pass(at(11, 58, 28) - w.now)
    expect(w.reminded).toEqual([])
    await w.pass(MINUTE)
    expect(w.reminded).toEqual(['Standup'])
    await w.pass(HOUR)
    expect(w.reminded).toEqual(['Standup'])
    // No timer runs while the Mac sleeps.
    w.now = at(15, 5)
    w.desk.front()
    await w.pass(MINUTE)
    expect(w.reminded).toEqual(['Standup'])
  })
})
