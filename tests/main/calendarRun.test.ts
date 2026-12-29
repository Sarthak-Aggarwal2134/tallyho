// Reading the calendar through a real process, the app's real server and guard, and a stand-in for Claude Code.
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { detectCapabilities } from '../../src/main/claude/capabilities'
import { createOneCallRunner } from '../../src/main/claude/oneCall'
import { createToolHandlers } from '../../src/main/ipc'
import { createClaudeCalendar } from '../../src/main/meetings/claudeCalendar'
import type { MeetingReader } from '../../src/main/meetings/reader'
import { startEventServer, type EventServer } from '../../src/main/server/eventServer'
import { createTicketStore } from '../../src/main/store/ticketStore'

const FAKE = join(__dirname, '../fake-claude/fake-claude-calendar.mjs')
const SERVER = 'mcp__claude_ai_Google_Calendar__'
const LIST = `${SERVER}list_events`
const range = { from: new Date(2026, 11, 28).getTime(), to: new Date(2026, 11, 30).getTime() }
const input = { startTime: '2026-12-28T00:00:00', endTime: '2026-12-30T00:00:00', timeZone: 'Asia/Kolkata', pageSize: 25, orderBy: 'startTime', eventType: ['DEFAULT'] }
const answer = { events: [{ id: 'ev1', summary: 'Standup', status: 'confirmed', eventType: 'DEFAULT', start: { dateTime: '2026-12-28T09:00:00+05:30' }, end: { dateTime: '2026-12-28T09:15:00+05:30' }, conferenceUrl: 'https://meet.google.com/abc-defg-hij' }] }

interface Fake { tools: string[]; runs?: Array<{ argv: string[]; prompt: string }>; made?: Array<{ tool: string; input: object }>; [option: string]: unknown }
let dir: string
let server: EventServer
let reader: MeetingReader
const file = (): string => join(dir, 'fake.json')
const fake = async (): Promise<Fake> => JSON.parse(await readFile(file(), 'utf8')) as Fake
const set = async (over: Partial<Fake>): Promise<void> => writeFile(file(), JSON.stringify({ ...(await fake()), ...over }))

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'td-meetings-'))
  await writeFile(join(dir, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`)
  await chmod(join(dir, 'claude'), 0o755)
  await writeFile(file(), JSON.stringify({ tools: ['list_events', 'list_calendars', 'create_event', 'delete_event'], answer }))
  server = await startEventServer({ onEvent: () => undefined, tools: createToolHandlers({ store: createTicketStore(join(dir, 'data')), isWatcherSession: () => false, now: () => 1 }) })
  reader = createClaudeCalendar({
    runner: createOneCallRunner({ kind: 'calendar', claudeBinary: async () => join(dir, 'claude'), caps: async () => detectCapabilities('2.1.355'), server, pluginDir: join(dir, 'plugin'), cwd: join(dir, 'runs'), now: Date.now, env: { ...process.env, FAKE_C: file() }, timeoutMs: 20_000 }),
    knownTools: async () => (await fake()).tools.map((t) => `${SERVER}${t}`),
    settings: async () => ({}),
    zone: () => 'Asia/Kolkata'
  })
})
afterEach(async () => {
  reader.stop()
  await server.close()
  await rm(dir, { recursive: true, force: true, maxRetries: 5 })
})

describe('one reading', () => {
  it('is one run with one call, and the answer comes from the stream', async () => {
    expect(await reader.read(range)).toMatchObject({ events: [{ title: 'Standup', call: 'https://meet.google.com/abc-defg-hij' }] })
    const { made, runs } = await fake()
    expect(made).toEqual([{ tool: LIST, input }])
    expect(runs).toHaveLength(1)
    const { argv } = runs![0]!
    const after = (name: string): string => argv[argv.indexOf(name) + 1]!
    expect([after('--tools'), after('--permission-mode'), after('--model')]).toEqual(['', 'dontAsk', 'haiku'])
    // No rule allows it: only the guard does.
    expect(argv).not.toContain('--allowedTools')
    expect(after('--disallowedTools').split(',')).toEqual(expect.arrayContaining([`${SERVER}create_event`, `${SERVER}delete_event`, `${SERVER}list_calendars`]))
  })

  it('nothing else goes through: another tool, other days, one field more, nor a second call', async () => {
    const wrong = [
      { tool: `${SERVER}create_event`, input: { summary: 'x' } },
      { tool: LIST, input: { ...input, endTime: '2027-12-30T00:00:00' } },
      { tool: LIST, input: { ...input, calendarId: 'jane@example.com' } },
      { tool: LIST, input: { ...input, eventType: ['DEFAULT', 'FOCUS_TIME'] } }
    ]
    await set({ calls: [...wrong, { tool: LIST, input }, { tool: LIST, input }] })
    expect(await reader.read(range)).toMatchObject({ events: [{ title: 'Standup' }] })
    expect((await fake()).made).toEqual([{ tool: LIST, input }])
    await set({ made: [], calls: wrong })
    expect(await reader.read(range)).toEqual({ problem: 'Claude Code did not write the call as the app gave it, so the app refused it.' })
    expect((await fake()).made).toEqual([])
  })

  it('where an organisation has turned hooks off nothing is read, and it is not tried again', async () => {
    await set({ hooks: 'off' })
    expect(await reader.read(range)).toMatchObject({ isOver: true })
    expect((await fake()).made).toBeUndefined()
  })
})
