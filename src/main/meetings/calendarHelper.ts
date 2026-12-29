// "Tallyho Calendar", the small app that reads the Mac's calendar (helper/main.swift). macOS asks for the permission in the name
// of an app that says why it wants it, and Electron's own bundle does not. So the helper is an app of its own, started through `open`:
// started as a plain program it would be asked for in the name of this app, or of the terminal that started this one.
//
// It is signed ad hoc, so the permission belongs to exactly this file: a new build asks the user again. It is built once, on the Mac
// itself, and again only when its source is another one.
import { createHash } from 'node:crypto'
import { access, mkdir, mkdtemp, open, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import type { CalendarEvent } from '@shared/meetings'
import { OLD_HELPER_NAME } from '@shared/oldNames'
import { runCommand, type Command } from '../command'
import { PRIVATE_FILE, privateDir, writeText } from '../store/files'
import main from './helper/main.swift?raw'
import words from './helper/Words.swift?raw'
import type { ReadCalendar } from './reader'

export const HELPER_NAME = 'Tallyho Calendar'
export const HELPER_ID = 'io.github.sarthak-aggarwal2134.tallyho.calendar'
/** The full access to a calendar, which this helper asks for, came with macOS 14: Darwin 23. */
const FIRST_DARWIN = 23
const MAX_ANSWER = 8 * 1024 * 1024
const BUILD_MS = 120_000
const READ_MS = 30_000
/** A little longer than the helper itself waits for the user's answer. */
const ASK_MS = 310_000

const infoPlist = (id: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>${id}</string>
  <key>CFBundleName</key><string>${HELPER_NAME}</string>
  <key>CFBundleDisplayName</key><string>${HELPER_NAME}</string>
  <key>CFBundleExecutable</key><string>calendar</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>LSUIElement</key><true/>
  <key>NSCalendarsFullAccessUsageDescription</key><string>Tallyho shows the meetings of today and the next working day above your tickets. It only reads them.</string>
</dict>
</plist>
`

export type Permission = 'allowed' | 'refused' | 'not-asked'
const permission = z.enum(['allowed', 'refused', 'not-asked'])
const seconds = z.number().int()
const answerSchema = z.object({
  state: permission,
  calendars: z.array(z.object({ id: z.string().min(1), name: z.string(), account: z.string(), kind: z.string() })).optional(),
  events: z
    .array(
      z.object({
        id: z.string().min(1),
        calendar: z.string(),
        title: z.string(),
        start: seconds,
        end: seconds,
        isAllDay: z.boolean(),
        isCancelled: z.boolean(),
        answer: z.enum(['yes', 'maybe', 'no', 'open']),
        hasOthers: z.boolean(),
        links: z.array(z.string())
      })
    )
    .optional()
})
export type HelperEvents = { calendars: Array<ReadCalendar & { account: string; kind: string }>; events: CalendarEvent[] }

/** With words for the user. */
export class HelperError extends Error {}

export interface CalendarHelper {
  /** Why it cannot be used on this Mac. Starts neither the helper nor a build. */
  problem(): Promise<string | undefined>
  /** Takes away the titles and links that a crash has left in the folder of an answer, and half a build. */
  sweep(): Promise<void>
  /** Builds it, unless the one that is there is of the same source. */
  prepare(): Promise<void>
  state(): Promise<Permission>
  /** Has macOS ask the user. Only on his own press. */
  ask(): Promise<Permission>
  /** Without the permission it reads nothing, and says so. */
  events(range: { from: number; to: number }): Promise<HelperEvents | Exclude<Permission, 'allowed'>>
  stop(): void
}

export interface CalendarHelperDeps {
  /** A folder of its own: the built helper, and for a moment what it prints. */
  dir: string
  /** Of the system, as `os.platform()` and `os.release()` say it. */
  platform: string
  release: string
  env: NodeJS.ProcessEnv
  /** Another one for trials, so that the user's answer to the real one is not used up. */
  bundleId?: string
  /** Programs of macOS. Tests have others in their place. */
  programs?: { open: string; xcrun: string; codesign: string; xcodeSelect: string }
}

const PROGRAMS = { open: '/usr/bin/open', xcrun: '/usr/bin/xcrun', codesign: '/usr/bin/codesign', xcodeSelect: '/usr/bin/xcode-select' }
const isThere = (path: string): Promise<boolean> => access(path).then(() => true, () => false)

export function createCalendarHelper(d: CalendarHelperDeps): CalendarHelper {
  const programs = d.programs ?? PROGRAMS
  const plist = infoPlist(d.bundleId ?? HELPER_ID)
  const source = createHash('sha256').update(JSON.stringify([words, main, plist])).digest('hex')
  const app = join(d.dir, `${HELPER_NAME}.app`)
  const stamp = join(d.dir, 'built.txt')
  const running = new Set<Command>()
  let building: Promise<void> | undefined
  let isStopped = false

  async function run(file: string, args: string[], timeoutMs: number): Promise<{ code: number | null; out: string; said: string }> {
    if (isStopped) throw new HelperError('Stopped by the app.')
    let out = ''
    let said = ''
    const command = runCommand({ file, args, env: d.env, timeoutMs, onOutput: (text, from) => void (from === 'stdout' ? (out += text) : (said += text)) })
    running.add(command)
    try {
      const { code, ended } = await command.done
      if (ended === 'timeout') throw new HelperError('The Mac did not answer in time.')
      return { code, out, said }
    } finally {
      running.delete(command)
    }
  }

  async function isBuilt(): Promise<boolean> {
    const built = await readFile(stamp, 'utf8').catch(() => '')
    return built.trim() === source && (await isThere(join(app, 'Contents', 'MacOS', 'calendar')))
  }

  /** The tools of Apple are asked for by their folder: /usr/bin/swiftc is always there, and without them it opens a window to install them. */
  async function hasCompiler(): Promise<boolean> {
    const { code, out } = await run(programs.xcodeSelect, ['-p'], READ_MS)
    const folder = out.trim()
    if (code !== 0 || folder === '') return false
    return (await isThere(join(folder, 'usr', 'bin', 'swiftc'))) || isThere(join(folder, 'Toolchains', 'XcodeDefault.xctoolchain', 'usr', 'bin', 'swiftc'))
  }

  /** Once, and before anything new is made there. Only one copy of the app has this folder. */
  let swept: Promise<void> | undefined
  const sweep = (): Promise<void> =>
    (swept ??= readdir(d.dir).then(
      async (names) => {
        for (const name of names.filter((n) => /^(?:answer|build)-/.test(n))) await rm(join(d.dir, name), { recursive: true, force: true }).catch(() => undefined)
      },
      () => undefined
    ))

  /** The one of the old name goes only behind a new one that stands, and each time that it is still there: the app can end between the two. */
  async function build(): Promise<void> {
    await sweep()
    if (!(await isBuilt())) await make()
    await rm(join(d.dir, `${OLD_HELPER_NAME}.app`), { recursive: true, force: true }).catch(() => undefined)
  }

  async function make(): Promise<void> {
    await privateDir(d.dir)
    const place = await mkdtemp(join(d.dir, 'build-'))
    try {
      const made = join(place, `${HELPER_NAME}.app`)
      const [contents, code] = [join(made, 'Contents'), join(place, 'source')]
      await mkdir(join(contents, 'MacOS'), { recursive: true })
      await mkdir(code)
      await writeFile(join(contents, 'Info.plist'), plist)
      await writeFile(join(code, 'Words.swift'), words)
      await writeFile(join(code, 'main.swift'), main)
      const compiled = await run(programs.xcrun, ['swiftc', '-O', join(code, 'Words.swift'), join(code, 'main.swift'), '-o', join(contents, 'MacOS', 'calendar')], BUILD_MS)
      if (compiled.code !== 0) throw new HelperError("The part that reads the Mac's calendar could not be built.", { cause: compiled.said })
      const signed = await run(programs.codesign, ['--force', '--sign', '-', made], READ_MS)
      if (signed.code !== 0) throw new HelperError("The part that reads the Mac's calendar could not be signed.", { cause: signed.said })
      // Without a stamp, whatever is there counts as not built.
      await rm(stamp, { force: true })
      await rm(app, { recursive: true, force: true })
      await rename(made, app)
      await writeText(stamp, source)
    } finally {
      await rm(place, { recursive: true, force: true })
    }
  }

  /** One start of the helper. What it prints is in a file that only this user can read, and that is gone once it was read. */
  async function start(asked: string[], timeoutMs: number): Promise<z.infer<typeof answerSchema>> {
    await sweep()
    if (!(await isBuilt())) throw new HelperError("The part that reads the Mac's calendar is not built.")
    const place = await mkdtemp(join(d.dir, 'answer-'))
    try {
      const file = join(place, 'answer.json')
      await writeFile(file, '', { mode: PRIVATE_FILE })
      // -W waits for its end, -n starts one of its own, -g leaves the front to whoever has it.
      await run(programs.open, ['-W', '-n', '-g', '--stdout', file, app, '--args', ...asked], timeoutMs)
      const { data } = answerSchema.safeParse(await jsonIn(file))
      if (!data) throw new HelperError("The Mac's calendar gave no answer.")
      return data
    } finally {
      await rm(place, { recursive: true, force: true })
    }
  }

  async function jsonIn(file: string): Promise<unknown> {
    const handle = await open(file, 'r')
    try {
      if ((await handle.stat()).size > MAX_ANSWER) return undefined
      return JSON.parse(await handle.readFile('utf8')) as unknown
    } catch {
      return undefined
    } finally {
      await handle.close()
    }
  }

  return {
    async problem() {
      if (d.platform !== 'darwin') return 'There is no Mac calendar on this system.'
      if (!(Number.parseInt(d.release, 10) >= FIRST_DARWIN)) return 'This needs macOS 14 or newer.'
      if ((await isBuilt()) || (await hasCompiler().catch(() => false))) return undefined
      return "This needs Apple's command line tools. Install them with xcode-select --install in a terminal."
    },
    sweep,
    prepare: () => (building ??= build().finally(() => (building = undefined))),
    state: async () => (await start(['state'], READ_MS)).state,
    ask: async () => (await start(['ask'], ASK_MS)).state,
    async events({ from, to }) {
      const { state, calendars = [], events = [] } = await start(['events', String(Math.floor(from / 1000)), String(Math.ceil(to / 1000))], READ_MS)
      if (state !== 'allowed') return state
      const birthdays = new Set(calendars.filter((c) => c.kind === 'birthday').map((c) => c.id))
      return {
        calendars,
        events: events.map(({ start: begins, end, ...e }) => ({ ...e, start: begins * 1000, end: end * 1000, ...(birthdays.has(e.calendar) && { isBlock: true }) }))
      }
    },
    stop() {
      isStopped = true
      for (const command of running) command.cancel()
    }
  }
}
