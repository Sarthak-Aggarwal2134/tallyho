// The helper that reads the Mac's calendar, with stand-ins for the programs of macOS: the real one is never started here, as only the
// user's own press may have macOS ask him. The words that it takes are checked in Swift itself, without the calendar.
import { execFileSync } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OLD_HELPER_NAME } from '../../src/shared/oldNames'
import { createCalendarHelper, type CalendarHelper, type CalendarHelperDeps } from '../../src/main/meetings/calendarHelper'

let dir: string
let helpers: CalendarHelper[]
const file = (name: string): string => join(dir, name)
const program = async (name: string, script: string): Promise<string> => {
  await writeFile(file(name), `#!/bin/sh\n${script}\n`)
  await chmod(file(name), 0o755)
  return file(name)
}
const callsOf = async (name: string): Promise<string[]> => (await readFile(file(`${name}.calls`), 'utf8').catch(() => '')).split('\n').filter(Boolean)
const says = (json: unknown): Promise<void> => writeFile(file('answer'), typeof json === 'string' ? json : JSON.stringify(json))

async function make(over: Partial<CalendarHelperDeps> = {}): Promise<CalendarHelper> {
  const helper = createCalendarHelper({
    dir: file('data'),
    platform: 'darwin',
    release: '27.2.0',
    env: process.env,
    programs: {
      // Prints the test's answer into the file that it is given, as `open --stdout` does.
      open: await program('open', `echo "$@" >> "${file('open.calls')}"\nstat -f %Lp "$5" >> "${file('rights')}"\ncat "${file('answer')}" > "$5"`),
      xcrun: await program('xcrun', `echo "$@" >> "${file('xcrun.calls')}"\n[ -e "${file('broken')}" ] && { echo "error: no such module" >&2; exit 1; }\nfor last; do :; done\necho built > "$last"`),
      codesign: await program('codesign', `echo "$@" >> "${file('codesign.calls')}"`),
      xcodeSelect: await program('xcode-select', `[ -e "${file('notools')}" ] && exit 2\necho "${file('tools')}"`)
    },
    ...over
  })
  helpers.push(helper)
  return helper
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'td-calendar-'))
  helpers = []
  await mkdir(file('tools/usr/bin'), { recursive: true })
  await writeFile(file('tools/usr/bin/swiftc'), '')
  await says({ state: 'not-asked' })
})
afterEach(async () => {
  for (const h of helpers) h.stop()
  await rm(dir, { recursive: true, force: true, maxRetries: 5 })
})

const EVENT = { id: 'e1/1798440000', calendar: 'c1', title: 'PRD review', start: 1_798_440_000, end: 1_798_441_800, isAllDay: false, isCancelled: false, answer: 'open', hasOthers: true, links: ['https://meet.google.com/abc'] }
const GOOGLE = { id: 'c1', name: 'jane@example.com', account: 'Google', kind: 'caldav' }

describe('whether it can be used', () => {
  it('is said without building it, and without starting it', async () => {
    expect(await (await make()).problem()).toBeUndefined()
    expect([await callsOf('xcrun'), await callsOf('open')]).toEqual([[], []])
  })

  it.each<[string, Partial<CalendarHelperDeps>, RegExp]>([
    ['another system', { platform: 'linux' }, /no Mac calendar/],
    ['an older macOS', { release: '22.6.0' }, /macOS 14/]
  ])('not on %s', async (_n, over, why) => expect(await (await make(over)).problem()).toMatch(why))

  it("not without Apple's tools, unless it is built already", async () => {
    const helper = await make()
    await helper.prepare()
    await writeFile(file('notools'), '')
    expect(await helper.problem()).toBeUndefined()
    await rm(file('data'), { recursive: true })
    expect(await helper.problem()).toMatch(/command line tools/)
    await rm(file('notools'))
    await rm(file('tools/usr/bin/swiftc'))
    expect(await helper.problem()).toMatch(/command line tools/)
  })
})

describe('the build', () => {
  it('is made once, signed, with its own name and why it asks; and again only for another source', async () => {
    const helper = await make()
    await Promise.all([helper.prepare(), helper.prepare()])
    await helper.prepare()
    await (await make()).prepare()
    expect(await callsOf('xcrun')).toHaveLength(1)
    expect(await callsOf('codesign')).toEqual([expect.stringMatching(/^--force --sign - .*Tallyho Calendar\.app$/)])
    const plist = await readFile(file('data/Tallyho Calendar.app/Contents/Info.plist'), 'utf8')
    expect(plist).toContain('<string>io.github.sarthak-aggarwal2134.tallyho.calendar</string>')
    expect(plist).toMatch(/LSUIElement<\/key><true\/>/)
    expect(plist).toContain('NSCalendarsFullAccessUsageDescription')
    expect((await readdir(file('data'))).sort()).toEqual(['Tallyho Calendar.app', 'built.txt'])
    // The id is a part of what it was made of.
    await (await make({ bundleId: 'io.github.sarthak-aggarwal2134.tallyho.calendar.trial' })).prepare()
    expect(await callsOf('xcrun')).toHaveLength(2)
  })

  describe('of the version before the app had its name', () => {
    const old = `data/${OLD_HELPER_NAME}.app/Contents/MacOS/calendar`
    const isThere = (name: string): Promise<boolean> => stat(file(name)).then(() => true, () => false)
    beforeEach(async () => {
      await mkdir(file(`data/${OLD_HELPER_NAME}.app/Contents/MacOS`), { recursive: true })
      await writeFile(file(old), 'old')
      await writeFile(file('data/built.txt'), 'the source of that time')
    })
    it('the old one goes once the new one stands, and nothing else there', async () => {
      await writeFile(file('data/notes'), '')
      await (await make()).prepare()
      expect((await readdir(file('data'))).sort()).toEqual(['Tallyho Calendar.app', 'built.txt', 'notes'])
    })
    it('it stays while the new one cannot be built', async () => {
      await writeFile(file('broken'), '')
      await expect((await make()).prepare()).rejects.toThrow('could not be built')
      expect(await isThere(old)).toBe(true)
    })
    it('it goes at the next start when the app ended between the two', async () => {
      await (await make()).prepare()
      await mkdir(file(`data/${OLD_HELPER_NAME}.app/Contents/MacOS`), { recursive: true })
      await writeFile(file(old), 'old')
      await (await make()).prepare()
      expect([await isThere(`data/${OLD_HELPER_NAME}.app`), (await callsOf('xcrun')).length]).toEqual([false, 1])
    })
  })

  it('one that fails is said in words, and leaves nothing that counts as built', async () => {
    await writeFile(file('broken'), '')
    const helper = await make()
    await expect(helper.prepare()).rejects.toThrow("The part that reads the Mac's calendar could not be built.")
    await expect(helper.state()).rejects.toThrow('is not built')
    expect(await callsOf('open')).toEqual([])
    await rm(file('broken'))
    await helper.prepare()
    expect(await helper.state()).toBe('not-asked')
  })
})

describe('what it is asked', () => {
  it('goes through open, so that macOS asks in its name, with one of three words; what it printed is gone afterwards', async () => {
    const helper = await make()
    await helper.prepare()
    expect(await helper.state()).toBe('not-asked')
    await says({ state: 'allowed' })
    expect(await helper.ask()).toBe('allowed')
    await says({ state: 'allowed', calendars: [GOOGLE], events: [EVENT] })
    await helper.events({ from: 1_798_440_000_500, to: 1_798_500_000_500 })
    const calls = await callsOf('open')
    expect(calls.map((c) => c.replace(/^(-W -n -g --stdout) .*answer-\w+\/answer\.json .*\.app --args /, '$1 '))).toEqual(['-W -n -g --stdout state', '-W -n -g --stdout ask', '-W -n -g --stdout events 1798440000 1798500001'])
    expect((await readdir(file('data'))).filter((n) => n.startsWith('answer-'))).toEqual([])
    expect((await readFile(file('rights'), 'utf8')).trim().split('\n')).toEqual(['600', '600', '600'])
    expect((await stat(file('data'))).mode & 0o077).toBe(0)
  })

  it('gives the events in the form that both ways have', async () => {
    const helper = await make()
    await helper.prepare()
    await says({ state: 'allowed', calendars: [GOOGLE, { id: 'b', name: 'Birthdays', account: '', kind: 'birthday' }], events: [EVENT, { ...EVENT, id: 'e2', calendar: 'b' }] })
    expect(await helper.events({ from: 1_798_440_000_000, to: 1_798_500_000_000 })).toEqual({
      calendars: [GOOGLE, { id: 'b', name: 'Birthdays', account: '', kind: 'birthday' }],
      events: [{ ...EVENT, start: 1_798_440_000_000, end: 1_798_441_800_000 }, { ...EVENT, id: 'e2', calendar: 'b', start: 1_798_440_000_000, end: 1_798_441_800_000, isBlock: true }]
    })
  })

  it.each(['refused', 'not-asked'])('without the permission it says so: %s', async (state) => {
    const helper = await make()
    await helper.prepare()
    await says({ state })
    expect(await helper.events({ from: 1_798_440_000_000, to: 1_798_500_000_000 })).toBe(state)
  })

  it.each([['nothing', ''], ['no JSON', 'Killed: 9'], ['another state', '{"state":"yes"}'], ['half an event', { state: 'allowed', events: [{ id: 'x' }] }]])('%s is no answer', async (_n, said) => {
    const helper = await make()
    await helper.prepare()
    await says(said)
    await expect(helper.events({ from: 1_798_440_000_000, to: 1_798_500_000_000 })).rejects.toThrow("The Mac's calendar gave no answer.")
  })

  it('what a crash has left in its folder is taken away at the next start, and nothing else there', async () => {
    const helper = await make()
    await helper.prepare()
    for (const left of ['answer-x1', 'build-x2', 'notes']) {
      await mkdir(file(`data/${left}`))
      await writeFile(file(`data/${left}/answer.json`), '{"events":[{"title":"PRD review"}]}')
    }
    await (await make()).sweep()
    expect((await readdir(file('data'))).sort()).toEqual(['Tallyho Calendar.app', 'built.txt', 'notes'])
    // Without the folder there is nothing to do.
    await rm(file('data'), { recursive: true })
    await (await make()).sweep()
  })

  it('once it was stopped nothing is started any more', async () => {
    const helper = await make()
    await helper.prepare()
    helper.stop()
    await expect(helper.state()).rejects.toThrow('Stopped by the app.')
    expect(await callsOf('open')).toEqual([])
  })
})

/** Its folder is asked for, as /usr/bin/swiftc opens a window where Apple's tools are missing. */
const hasSwift = ((): boolean => {
  try {
    execFileSync('/usr/bin/xcode-select', ['-p'], { stdio: 'ignore' })
    return process.platform === 'darwin'
  } catch {
    return false
  }
})()

describe.skipIf(!hasSwift)('the words that the helper itself takes', () => {
  it('are three, and two times', async () => {
    await writeFile(file('main.swift'), 'for line in CommandLine.arguments.dropFirst() { print(wish(of: line == "" ? [] : line.components(separatedBy: "|")).map { "\\($0)" } ?? "refused") }')
    execFileSync('/usr/bin/xcrun', ['swiftc', join(__dirname, '../../src/main/meetings/helper/Words.swift'), file('main.swift'), '-o', file('words')], { cwd: dir })
    const good = ['state', 'ask', 'events|1798440000|1798500000']
    const bad = ['', 'State', 'state|', 'state|x', 'ask|--now', 'events', 'events|1798440000', 'events|1798500000|1798440000', 'events|1798440000|1798440000', 'events|1798440000|1899999999', 'events|-798440000|1798440000', 'events|+798440000|1798440000', 'events|1798440000|179850000x', 'events|1798440000|1798500000|x', 'events|١٧٩٨٤٤٠٠٠٠|1798500000', 'delete', '--help']
    const said = execFileSync(file('words'), [...good, ...bad], { encoding: 'utf8' }).trim().split('\n')
    expect(said).toEqual(['state', 'ask', 'events(from: 1798440000, to: 1798500000)', ...bad.map(() => 'refused')])
  })

  it('nothing in its source changes a calendar, and the question to macOS stands behind one word', async () => {
    const source = await readFile(join(__dirname, '../../src/main/meetings/helper/main.swift'), 'utf8')
    expect(source.match(/\b(?:save|remove|commit|reset|saveCalendar|removeCalendar|EKEvent\(|EKReminder|requestWriteOnly\w*)\b/g)).toBeNull()
    expect(source.match(/requestFullAccessToEvents/g)).toHaveLength(1)
    expect(source).toMatch(/case \.ask:\n\s+EKEventStore\(\)\.requestFullAccessToEvents/)
  })
})
