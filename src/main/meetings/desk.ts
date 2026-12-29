// The desk for the meetings: where they come from, when a calendar is read, and what is kept of it in <appData>/meetings.json
// (docs/architecture/meetings.md). Nobody's calendar is read before the user has said yes to one of the ways, and macOS asks its question
// only for a press of his. A reading through Claude is paid for, so the clock and the user's presence say when; what the strip shows at which
// moment is the window's own affair and reads nothing.
import { readFile } from 'node:fs/promises'
import * as z from 'zod'
import { isCallLink, isEventPage, localTime, meetingFrom, MINUTE, momentAfter, readingRange, withoutDoubles, type KeptMeeting, type Meeting, type MeetingOpened, type MeetingsFrom, type MeetingsView, type MeetingsWay, type WayState } from '@shared/meetings'
import type { Settings } from '@shared/settings'
import { UnreadableFileError, unlessMissing, writeAtomic } from '../store/files'
import type { MacCalendar } from './macCalendar'
import type { MeetingReader, ReadCalendar, Reading } from './reader'

const HOUR = 60 * MINUTE
/** The Mac's calendar costs nothing, but each reading is a process: while the app is in front. */
export const MAC_EVERY_MS = 10 * MINUTE
/** Each reading through Claude is paid for. */
export const CLAUDE_EVERY_MS = HOUR
const AFTER_FAILURE_MS = 10 * MINUTE
/** Readings through Claude that fail in a row, before it stops. They are kept, or each start of the app would begin anew. */
const MAX_FAILURES = 3
/** Paid readings by itself in one day, whatever fails and however often the app is started. A press is none of them. */
export const MAX_PAID_A_DAY = 30
/** No timer runs while the Mac sleeps, and no event tells that somebody is back at it: so the desk looks at the clock. That reads nothing. */
const LOOK_MS = MINUTE
const REMIND_MS = MINUTE
const LEAST_PAUSE_MS = 1000

const NO_ACCOUNT = "No account of Google or of your work is in the Mac's Calendar."
const NOTHING_NOW = 'You are offline.'
const GONE = 'The app does not have this meeting any more.'

type Chosen = Pick<Settings, 'meetingsFrom' | 'meetingsRemind' | 'meetingCalendarsOff'>

const time = z.number().finite()
const keptMeeting = z.object({ id: z.string().min(1), title: z.string(), start: time, end: time, answer: z.enum(['yes', 'maybe', 'open']), link: z.string().optional(), page: z.string().optional(), calendar: z.string().optional() })
const triesSchema = z.object({ at: time, failures: z.number().int().min(0), day: z.string(), paid: z.number().int().min(0), why: z.string().optional() })
const readSchema = z.object({
  at: time,
  meetings: z.array(keptMeeting),
  calendars: z.array(z.object({ id: z.string(), name: z.string() })).default([]),
  isCut: z.literal(true).optional(),
  hasNoAccount: z.literal(true).optional(),
  unread: z.number().int().positive().optional()
})
const keptSchema = z.object({ from: z.enum(['mac', 'claude']), tries: triesSchema.optional().catch(undefined), read: readSchema.optional().catch(undefined) })
const OWN_FIELDS = Object.keys(keptSchema.shape)

/** What came of the readings of the way that is chosen. */
interface Tries {
  /** When the last one began. Undefined: there is none, or none that counts. */
  at?: number | undefined
  /** In a row. */
  failures: number
  /** The day of `paid`, by the clock of this Mac. */
  day: string
  /** So many through Claude by itself on that day. */
  paid: number
  /** Why it has stopped, until a press. */
  why?: string | undefined
}
interface Kept {
  at: number
  meetings: KeptMeeting[]
  calendars: ReadCalendar[]
  isCut?: true | undefined
  hasNoAccount?: true | undefined
  unread?: number | undefined
}
const NO_TRIES: Tries = { failures: 0, day: '', paid: 0 }

export interface MeetingDesk {
  /** What the strip shows, with what each way says of itself now. */
  view(): Promise<MeetingsView>
  /** The user has chosen, by a press: from here on that calendar is read, or none. */
  use(from: MeetingsFrom): Promise<MeetingOpened>
  /** "Read again". For the Mac's calendar macOS asks once more, if it has not yet been answered. */
  again(): Promise<void>
  /** The user's press on a meeting, which the window names by its id alone. */
  open(id: string): Promise<MeetingOpened>
  start(): void
  /** The app came to the front, the screen was unlocked, or the Mac woke up. */
  front(): void
  settingsSaved(saved: Chosen): void
  stop(): void
  /** When all that is to be kept so far is written. */
  settled(): Promise<void>
}

export interface MeetingDeskDeps {
  file: string
  readers: { mac: MacCalendar; claude: MeetingReader }
  settings(): Promise<Chosen>
  /** Saves the user's answer. */
  saveFrom(from: MeetingsFrom): Promise<unknown>
  presence: { isOnline(): boolean; isAtMac(): boolean; isLocked(): boolean; isInFront(): boolean }
  now(): number
  setTimer(fn: () => void, ms: number): () => void
  openLink(url: string): Promise<void>
  openCalendarApp(): Promise<void>
  /** A notification of the Mac. */
  remind(title: string): void
  onChanged(view: MeetingsView): void
  onError(err: unknown): void
  /** A test run: no calendar is read, and there is no strip. */
  isHeld?: true
}

export function createMeetingDesk(d: MeetingDeskDeps): MeetingDesk {
  let from: MeetingsFrom | undefined = 'off'
  let calendarsOff: readonly string[] = []
  let isReminding = false
  let kept: Kept | undefined
  /** Undefined until both were looked at. */
  let ways: Record<MeetingsWay, WayState> | undefined
  let doing: MeetingsView['doing']
  let trouble: MeetingsView['trouble']
  let tries: Tries = NO_TRIES
  /** Grows with each choice: what an earlier one was reading is thrown away. */
  let turn = 0
  /** The choice for which something runs now: that of an earlier one holds nobody up. */
  let busy: number | undefined
  const isBusy = (): boolean => busy === turn
  let isChoosing = false
  let isStopped = false
  let cancelTimer: (() => void) | undefined
  const reminded = new Set<string>()
  /** What the file holds beside our own. Undefined when it could not be read: then it is never replaced. */
  let foreign: Record<string, unknown> | undefined

  let queue: Promise<unknown> = load()
  const inTurn = (run: () => Promise<void>): Promise<void> => {
    const next = queue.then(run).catch(d.onError)
    queue = next
    return next
  }

  async function load(): Promise<void> {
    await d.settings().then(take, () => undefined)
    try {
      const text = await unlessMissing('meetings.json', () => readFile(d.file, 'utf8'))
      let json: unknown
      try {
        json = JSON.parse(text ?? '{}')
      } catch {
        // Below.
      }
      if (typeof json !== 'object' || json === null || Array.isArray(json)) throw new UnreadableFileError('meetings.json is damaged')
      foreign = Object.fromEntries(Object.entries(json).filter(([name]) => !OWN_FIELDS.includes(name)))
      const { data } = keptSchema.safeParse(json)
      if (data && data.from === from) {
        kept = data.read
        tries = data.tries ?? NO_TRIES
        if (tries.why !== undefined) trouble = { is: 'stopped', text: tries.why }
      }
    } catch (err) {
      d.onError(err)
    }
  }
  const save = (): Promise<void> =>
    inTurn(async () => {
      if (foreign === undefined) return
      const isOn = from === 'mac' || from === 'claude'
      await writeAtomic(d.file, { ...foreign, ...(isOn && { from, ...(tries.at !== undefined && { tries }), ...(kept && { read: kept }) }) })
    })

  function take(s: Chosen): void {
    from = d.isHeld ? 'off' : s.meetingsFrom
    calendarsOff = s.meetingCalendarsOff
    isReminding = s.meetingsRemind
  }

  const shown = (): KeptMeeting[] => withoutDoubles((kept?.meetings ?? []).filter((m) => m.calendar === undefined || !calendarsOff.includes(m.calendar)))
  /** Checked again: the file can have been changed by somebody else. */
  const placeOf = (m: KeptMeeting): { opens: Meeting['opens']; url?: string } =>
    m.link !== undefined && isCallLink(m.link) ? { opens: 'call', url: new URL(m.link).href } : m.page !== undefined && isEventPage(m.page) ? { opens: 'page', url: new URL(m.page).href } : { opens: from === 'mac' ? 'app' : 'page' }

  function viewNow(): MeetingsView {
    const meetings = shown().map((m): Meeting => ({ id: m.id, title: m.title, start: m.start, end: m.end, answer: m.answer, opens: placeOf(m).opens }))
    const none: MeetingsView['trouble'] = kept?.hasNoAccount && meetings.length === 0 ? { is: 'no-account', text: NO_ACCOUNT } : undefined
    const wrong = trouble ?? none
    return {
      ...(from !== undefined && { from }),
      ...(ways && { ways }),
      meetings,
      ...(kept && { readAt: kept.at }),
      ...(doing && { doing }),
      ...(wrong && { trouble: wrong }),
      calendars: (kept?.calendars ?? []).map(({ id, name }) => ({ id, name, isOff: calendarsOff.includes(id) })),
      ...(kept?.isCut && { isCut: kept.isCut }),
      ...(kept?.unread !== undefined && { unread: kept.unread })
    }
  }
  const tell = (): void => void (!isStopped && d.onChanged(viewNow()))
  const set = (next: MeetingsView['doing']): void => {
    doing = next
    tell()
  }

  const wayOf = async (way: MeetingsWay): Promise<WayState> => {
    const reason = await d.readers[way].problem().catch(() => 'The app could not find out whether this works. Try again.')
    return reason === undefined ? { ok: true } : { ok: false, reason }
  }

  const dayOf = (at: number): string => localTime(at).slice(0, 10)

  function isDue(now: number): boolean {
    if (from === undefined || from === 'off' || tries.why !== undefined) return false
    if (from === 'claude' && tries.day === dayOf(now) && tries.paid >= MAX_PAID_A_DAY) return false
    const { at } = tries
    // A clock that was set back does not hold it up.
    if (at === undefined || at > now) return true
    const since = now - at
    if (from === 'claude') return since >= (tries.failures > 0 ? AFTER_FAILURE_MS : CLAUDE_EVERY_MS)
    return momentAfter(shown(), at) <= now || (since >= MAC_EVERY_MS && d.presence.isInFront())
  }
  const mayRead = (): boolean => (from === 'claude' ? d.presence.isOnline() && d.presence.isAtMac() : !d.presence.isLocked())

  /** What there is to do now. Whatever comes after a reading waits for the timer of `plan`: only so can nothing run in a circle. */
  function look(): void {
    remindOf()
    if (!isBusy() && isDue(d.now()) && mayRead()) void read()
    plan()
  }

  /** When to look again: never at once. */
  function plan(): void {
    cancelTimer?.()
    cancelTimer = undefined
    if (isStopped || d.isHeld || from === undefined || from === 'off') return
    const now = d.now()
    const next = [momentAfter(shown(), now), ...(isReminding ? shown().map((m) => m.start - REMIND_MS) : [])].filter((at) => at > now)
    cancelTimer = d.setTimer(look, Math.max(LEAST_PAUSE_MS, Math.min(LOOK_MS, ...next.map((at) => at - now))))
  }

  function remindOf(): void {
    if (!isReminding) return
    const now = d.now()
    for (const m of shown()) {
      const key = `${m.id}/${m.start}`
      if (now < m.start - REMIND_MS || now >= m.start || reminded.has(key)) continue
      reminded.add(key)
      d.remind(m.title)
    }
  }

  /** The settings name another way than the desk has, as when somebody has edited their file: it follows them. macOS is asked for no such change. */
  function follow(saved: Chosen): void {
    take(saved)
    forget()
    tell()
  }

  /** One reading of the way that is chosen. Its settings are read anew first: a yes that was taken back meanwhile is none. */
  async function read(isPressed = false): Promise<void> {
    if (isBusy() || isStopped || d.isHeld) return
    const mine = (busy = turn)
    try {
      const saved = await d.settings().catch(() => undefined)
      if (mine !== turn || isStopped) return
      const at = d.now()
      // Settings that cannot be read are no yes: the next time that it is due.
      if (saved === undefined) return void (tries = { ...tries, at })
      const way = saved.meetingsFrom
      if (way !== from) return follow(saved)
      if (way === undefined || way === 'off') return
      const day = dayOf(at)
      const paid = tries.day === day ? tries.paid : 0
      tries = { ...tries, at, day, paid: paid + Number(way === 'claude' && !isPressed) }
      // Before the run: one that the app does not outlive has been paid for too.
      void save()
      set('reading')
      const reading = await d.readers[way].read(readingRange(at))
      if (mine !== turn || isStopped) return
      heard(way, reading)
    } finally {
      if (busy === mine) busy = undefined
      plan()
    }
  }

  function heard(way: MeetingsWay, reading: Reading): void {
    doing = undefined
    if ('problem' in reading) {
      const failures = tries.failures + 1
      const isOver = reading.isOver === true || (way === 'claude' && failures >= MAX_FAILURES)
      tries = { ...tries, failures, ...(isOver && { why: reading.problem }) }
      trouble = { is: reading.is ?? (isOver ? 'stopped' : 'failed'), text: reading.problem }
    } else {
      tries = { ...tries, failures: 0, why: undefined }
      trouble = undefined
      kept = {
        at: d.now(),
        meetings: reading.events.map(meetingFrom).filter((m) => m !== undefined),
        calendars: reading.calendars ?? [],
        ...(reading.isCut && { isCut: true }),
        ...(reading.hasNoAccount && { hasNoAccount: true }),
        ...(reading.unread !== undefined && { unread: reading.unread })
      }
    }
    void save()
    tell()
  }

  /** The user's own press: only here macOS may be made to ask him. */
  async function pressed(): Promise<void> {
    if (isBusy() || isStopped || d.isHeld || from === undefined || from === 'off') return
    tries = { ...tries, failures: 0, why: undefined }
    if (from === 'claude' && !d.presence.isOnline()) {
      trouble = { is: 'failed', text: NOTHING_NOW }
      return tell()
    }
    trouble = undefined
    if (from === 'mac' && !(await asked())) return plan()
    await read(true)
  }

  /** Builds the helper and has macOS ask the user. False when there is nothing to read after it. */
  async function asked(): Promise<boolean> {
    const mine = (busy = turn)
    try {
      set('preparing')
      const problem = await d.readers.mac.prepare()
      if (mine !== turn) return false
      if (problem !== undefined) {
        tries = { ...tries, at: d.now() }
        heard('mac', { problem, isOver: true })
        return false
      }
      set('asking')
      // What came of it the reading says, and also why it did not work.
      await d.readers.mac.ask().catch(() => undefined)
      return mine === turn
    } finally {
      if (busy === mine) busy = undefined
    }
  }

  function forget(): void {
    turn++
    doing = undefined
    trouble = undefined
    tries = NO_TRIES
    kept = undefined
    void save()
  }

  return {
    async view() {
      await queue
      if (!d.isHeld) {
        const [mac, claude] = await Promise.all([wayOf('mac'), wayOf('claude')])
        ways = { mac, claude }
      }
      return viewNow()
    },
    async use(next) {
      await queue
      if (d.isHeld) return { ok: false, reason: 'Off in smoke, end-to-end and screenshot runs.' }
      if (next !== 'off') {
        const way = await wayOf(next)
        if (ways) ways = { ...ways, [next]: way }
        if (!way.ok) return way
      }
      isChoosing = true
      try {
        await d.saveFrom(next)
      } catch (e) {
        return { ok: false, reason: `Your answer could not be saved: ${e instanceof Error ? e.message : 'try again'}` }
      } finally {
        isChoosing = false
      }
      from = next
      forget()
      tell()
      // Not waited for: macOS can wait long for the user.
      void pressed()
      return { ok: true }
    },
    async again() {
      await queue
      await pressed()
    },
    async open(id) {
      const m = shown().find((x) => x.id === id)
      if (!m) return { ok: false, reason: GONE }
      const { opens, url } = placeOf(m)
      try {
        if (url !== undefined) await d.openLink(url)
        else if (opens === 'app') await d.openCalendarApp()
        else return { ok: false, reason: 'Nothing says where this meeting is.' }
        return { ok: true }
      } catch {
        return { ok: false, reason: 'It could not be opened. Try again.' }
      }
    },
    start() {
      // Whatever is chosen now: a crash can have left titles of meetings behind.
      if (!d.isHeld) void d.readers.mac.sweep().catch(() => undefined)
      void queue.then(() => (tell(), look()))
    },
    front: () => void queue.then(look),
    settingsSaved(saved) {
      const was = from
      const { meetingsFrom } = saved
      if (isChoosing) return take({ ...saved, ...(was === undefined ? { meetingsFrom: undefined } : { meetingsFrom: was }) })
      if (!d.isHeld && was !== meetingsFrom) follow(saved)
      else {
        take(saved)
        tell()
      }
      look()
    },
    stop() {
      isStopped = true
      cancelTimer?.()
      d.readers.mac.stop()
      d.readers.claude.stop()
    },
    settled: () => queue.then(() => undefined)
  }
}
