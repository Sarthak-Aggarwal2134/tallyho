import { existsSync } from 'node:fs'
import { chmod, mkdtemp, mkdir, readdir, readFile, rm, writeFile, appendFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdEvent } from '@shared/events'
import { isFileNotice, TICKET_NOT_SHOWN } from '@shared/ipc'
import { DEFAULT_WATCHER_TOOLS, defaultSettings, firstSettings, type Settings } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import { InvalidTicketIdError } from '../../src/main/paths'
import { createTicketStore, UnreadableFileError } from '../../src/main/store/ticketStore'

/** Set by a test: a rename to this path fails, as on a disk error between two steps. */
const disk = vi.hoisted(() => ({ failRenameTo: undefined as string | undefined }))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  return {
    ...real,
    rename: async (from: string, to: string): Promise<void> => {
      if (to === disk.failRenameTo) throw Object.assign(new Error('EIO: i/o error, rename'), { code: 'EIO' })
      await real.rename(from, to)
    }
  }
})

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'td-store-'))
  disk.failRenameTo = undefined
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 5 })
})

const ticket: Ticket = {
  id: 't1',
  source: 'manual',
  key: 'TD-1',
  title: 'Fix it',
  createdAt: 1,
  updatedAt: 2,
  done: false
}

const events: TdEvent[] = [
  { kind: 'session-launched', at: 1, sessionId: 's', mode: 'new' },
  { kind: 'prompt', at: 2, sessionId: 's', text: 'hi', fromHelper: false },
  { kind: 'session-end', at: 3, sessionId: 's', reason: 'done' }
]

describe('ticket store', () => {
  it('round-trips an upserted ticket and lists it', async () => {
    const store = createTicketStore(root)
    await store.upsert(ticket)
    expect(await store.get('t1')).toEqual(ticket)
    expect(await store.list()).toEqual([ticket])
    expect(await store.get('nope')).toBeUndefined()
  })

  it('reads 3 appended events in order from a new store instance', async () => {
    const a = createTicketStore(root)
    for (const e of events) await a.appendEvent('t1', e)
    const b = createTicketStore(root)
    expect(await b.readEvents('t1')).toEqual(events)
  })

  it('serializes 50 concurrent appends on one ticket, intact and in call order', async () => {
    const store = createTicketStore(root)
    const many: TdEvent[] = Array.from({ length: 50 }, (_, i) => ({
      kind: 'prompt',
      at: i,
      sessionId: 's',
      text: `prompt ${i} ${'x'.repeat(5000)}`,
      fromHelper: false
    }))
    await Promise.all(many.map((e) => store.appendEvent('t1', e)))
    expect(await store.readEvents('t1')).toEqual(many)
  })

  it('skips corrupt and schema-invalid event lines', async () => {
    const store = createTicketStore(root)
    await store.appendEvent('t1', events[0]!)
    await appendFile(join(root, 'tickets', 't1', 'events.jsonl'), 'not json\n{"kind":"bogus"}\n')
    await store.appendEvent('t1', events[1]!)
    expect(await store.readEvents('t1')).toEqual([events[0], events[1]])
  })

  it('returns no events for an unknown ticket', async () => {
    expect(await createTicketStore(root).readEvents('x')).toEqual([])
  })

  it('a new installation looks at Slack and Jira with Haiku, and one that has settings keeps what stands there: nothing means the default of Claude Code', async () => {
    const store = createTicketStore(root)
    expect((await store.readSettings()).watcherModel).toBe('haiku')
    // The first model of before looks the same as one that was picked, so nobody loses his own without a word: the panel asks.
    for (const watcherModel of [undefined, 'sonnet', 'opus']) {
      await store.writeSettings({ ...defaultSettings, ...(watcherModel !== undefined && { watcherModel }) })
      const next = createTicketStore(root)
      expect((await next.readSettings()).watcherModel).toBe(watcherModel)
      expect(next.settingsNotices()).toEqual([])
    }
  })

  it('gives the first settings when settings.json is missing, and round-trips writes', async () => {
    const store = createTicketStore(root)
    expect(await store.readSettings()).toEqual(firstSettings)
    const s = { ...defaultSettings, teamHandles: ['@a'] }
    await store.writeSettings(s)
    expect(await store.readSettings()).toEqual(s)
  })

  it('drops a bad hand-edited watcher tool instead of resetting settings.json', async () => {
    const store = createTicketStore(root)
    await writeFile(join(root, 'settings.json'), JSON.stringify({ teamHandles: ['@a'], watcherTools: ['--bad', 'mcp__a__b'] }))
    const s = await store.readSettings()
    expect(s.teamHandles).toEqual(['@a'])
    expect(s.watcherTools).toEqual(['mcp__a__b'])
  })

  it('falls back to the default tools when every hand-edited tool name is invalid, and says so', async () => {
    const store = createTicketStore(root)
    await writeFile(join(root, 'settings.json'), JSON.stringify({ watcherTools: ['--a', 'Bash'] }))
    expect((await store.readSettings()).watcherTools).toEqual(DEFAULT_WATCHER_TOOLS)
    expect(store.settingsNotices()).toEqual(['Removed 2 invalid watcher tool names from settings.json: "--a", "Bash". The default tools are used.'])
  })

  it('keeps the good tools of a mixed list and notes what was removed; a clean file has no notice', async () => {
    const store = createTicketStore(root)
    await writeFile(join(root, 'settings.json'), JSON.stringify({ watcherTools: ['--a', 'mcp__a__b'] }))
    expect((await store.readSettings()).watcherTools).toEqual(['mcp__a__b'])
    expect(store.settingsNotices()).toEqual(['Removed 1 invalid watcher tool name from settings.json: "--a".'])
    await writeFile(join(root, 'settings.json'), JSON.stringify({ watcherTools: [] }))
    expect((await store.readSettings()).watcherTools).toEqual([])
    expect(store.settingsNotices()).toEqual([])
  })

  it('replaces a hand-edited bad jiraJql with the default instead of resetting the file', async () => {
    const store = createTicketStore(root)
    await writeFile(join(root, 'settings.json'), JSON.stringify({ teamHandles: ['@a'], jiraJql: 'a\nb' }))
    const s = await store.readSettings()
    expect(s.teamHandles).toEqual(['@a'])
    expect(s.jiraJql).toBe(defaultSettings.jiraJql)
    expect(store.settingsNotices()).toEqual(['The Jira search (JQL) in settings.json was not valid, so the default is used.'])
  })

  it('gives null for an invalid summary.json and round-trips a valid one', async () => {
    const store = createTicketStore(root)
    expect(await store.readSummary('t1')).toBeNull()
    await mkdir(join(root, 'tickets', 't1'), { recursive: true })
    await writeFile(join(root, 'tickets', 't1', 'summary.json'), '{"why": 1}')
    expect(await store.readSummary('t1')).toBeNull()
    const f = { short: 's' }
    const summary = { why: f, what: f, sideEffects: f, architecture: f, impact: f, updatedAt: 5 }
    await store.updateSummary('t1', () => summary)
    expect(await store.readSummary('t1')).toEqual(summary)
  })

  it.each(['../x', '', '/', 'a/b', '..', '../../..'])('rejects ticket id %j and writes nothing outside tickets/', async (id) => {
    const store = createTicketStore(root)
    await expect(store.upsert({ ...ticket, id })).rejects.toThrow()
    await expect(store.appendEvent(id, events[0]!)).rejects.toThrow(InvalidTicketIdError)
    await expect(store.readEvents(id)).rejects.toThrow(InvalidTicketIdError)
    expect(await readdir(root)).toEqual([])
  })

  it('does not let a torn last event line swallow the next event', async () => {
    const store = createTicketStore(root)
    await store.appendEvent('t1', events[0]!)
    await appendFile(join(root, 'tickets', 't1', 'events.jsonl'), '{"kind":"pro')
    await store.appendEvent('t1', events[1]!)
    expect(await store.readEvents('t1')).toEqual([events[0], events[1]])
  })

  it('returns fresh settings objects each read', async () => {
    const store = createTicketStore(root)
    const a = await store.readSettings()
    a.teamHandles.push('x')
    a.repos.push({ path: 'p', jiraProjectKeys: [], branchTemplate: 't' })
    expect(await store.readSettings()).toEqual(firstSettings)
    expect(defaultSettings.teamHandles).toEqual([])
    expect(defaultSettings.repos).toEqual([])
  })

  it('moves a corrupt settings.json aside to a .bak file', async () => {
    const store = createTicketStore(root)
    await writeFile(join(root, 'settings.json'), '{oops')
    // The old file cannot say whether the watcher was paused, so it is off.
    expect(await store.readSettings()).toEqual({ ...defaultSettings, watcherEnabled: false, doneFolder: 'leave' })
    const bak = (await readdir(root)).find((f) => f.startsWith('settings.json.bak-'))
    expect(bak).toBeDefined()
    expect(await readFile(join(root, bak!), 'utf8')).toBe('{oops')
  })

  it('lists newest-updated first', async () => {
    const store = createTicketStore(root)
    await store.upsert({ ...ticket, id: 'a', updatedAt: 1 })
    await store.upsert({ ...ticket, id: 'b', updatedAt: 9 })
    await store.upsert({ ...ticket, id: 'c', updatedAt: 5 })
    expect((await store.list()).map((t) => t.id)).toEqual(['b', 'c', 'a'])
  })

  it('rejects invalid data on write', async () => {
    const store = createTicketStore(root)
    await expect(store.writeSettings({ ...defaultSettings, idleThresholdMin: 'x' as unknown as number })).rejects.toThrow()
  })

  it('update applies fn to the stored ticket, serialised per ticket, and rejects an unknown id', async () => {
    const store = createTicketStore(root)
    await store.upsert(ticket)
    const results = await Promise.all(
      [1, 2, 3, 4, 5].map(() => store.update('t1', (t) => ({ ...t, updatedAt: t.updatedAt + 1 })))
    )
    expect(results.map((t) => t.updatedAt)).toEqual([3, 4, 5, 6, 7])
    expect((await store.get('t1'))?.updatedAt).toBe(7)
    await expect(store.update('nope', (t) => t)).rejects.toThrow('Unknown ticket')
  })

  it('update runs after pending appends for the same ticket', async () => {
    const store = createTicketStore(root)
    await store.upsert(ticket)
    const order: string[] = []
    const a = store.appendEvent('t1', events[0]!).then(() => order.push('append'))
    const u = store.update('t1', (t) => (order.push('update'), t)).then(() => undefined)
    await Promise.all([a, u])
    expect(order).toEqual(['append', 'update'])
  })
})

const settingsFile = (): string => join(root, 'settings.json')
const ticketFile = (id: string): string => join(root, 'tickets', id, 'ticket.json')
const backups = async (): Promise<string[]> => (await readdir(root)).filter((f) => f.startsWith('settings.json.bak-'))
/** chmod does not stop root from reading, so a test that relies on it is skipped there. */
const isRoot = process.getuid?.() === 0
/** A store that does not wait for an editor to finish. */
const instantly = { wait: async () => undefined }

/** Runs `use` while the path cannot be read: chmod stands in for a passing disk or permission error. */
async function whileUnreadable<T>(path: string, use: () => Promise<T>): Promise<T> {
  await chmod(path, 0o000)
  try {
    return await use()
  } finally {
    if (existsSync(path)) await chmod(path, 0o755)
  }
}

describe.skipIf(isRoot)('a read error is not "missing"', () => {
  it('settings.json that cannot be read right now is left where it is', async () => {
    const store = createTicketStore(root)
    await store.writeSettings({ ...defaultSettings, watcherEnabled: false, teamHandles: ['@team'] })
    const kept = await whileUnreadable(settingsFile(), async () => {
      await store.readSettings().catch(() => undefined)
      return existsSync(settingsFile())
    })
    expect(kept, `settings.json is still there (folder now: ${(await readdir(root)).join(', ')})`).toBe(true)
  })

  it('gives the last good settings of this run while the file cannot be read, and says so', async () => {
    const store = createTicketStore(root)
    await writeFile(settingsFile(), JSON.stringify({ ...defaultSettings, watcherEnabled: false, teamHandles: ['@team'] }))
    const good = await store.readSettings()
    await whileUnreadable(settingsFile(), async () => {
      const again = await store.readSettings()
      expect(again).toEqual(good)
      again.teamHandles.push('@changed-by-the-caller')
      expect(await store.readSettings()).toEqual(good)
      expect(store.settingsNotices()).toEqual([
        'settings.json could not be read (EACCES), so nothing was changed in it. The settings read before are used.'
      ])
      // A save needs what the file says now, not what it said before.
      await expect(store.readSettings({ fresh: true })).rejects.toThrow('settings.json could not be read (EACCES), so nothing was changed in it.')
    })
    expect(await store.readSettings()).toEqual(good)
    expect(store.settingsNotices()).toEqual([])
  })

  it('without a good value it throws, and the notice for this launch stays', async () => {
    await createTicketStore(root).writeSettings({ ...defaultSettings, teamHandles: ['@team'] })
    const store = createTicketStore(root)
    await whileUnreadable(settingsFile(), async () => {
      await expect(store.readSettings()).rejects.toThrow(UnreadableFileError)
      await expect(store.readSettings()).rejects.toThrow('settings.json could not be read (EACCES), so nothing was changed in it.')
    })
    expect((await store.readSettings()).teamHandles).toEqual(['@team'])
    expect(store.settingsNotices()).toEqual([
      'settings.json could not be read (EACCES), so nothing was changed in it. The app started with the default notification settings and with the watcher off.'
    ])
  })

  it('never saves settings over a file that cannot be read', async () => {
    const store = createTicketStore(root)
    await store.writeSettings({ ...defaultSettings, teamHandles: ['@team'] })
    const before = await readFile(settingsFile(), 'utf8')
    await whileUnreadable(settingsFile(), () => expect(store.writeSettings(defaultSettings)).rejects.toThrow('settings.json could not be read (EACCES)'))
    expect(await readFile(settingsFile(), 'utf8')).toBe(before)
    expect(await readdir(root)).toEqual(['settings.json'])
  })

  it('rejects when the tickets folder itself cannot be read: that is not "no tickets"', async () => {
    const store = createTicketStore(root)
    expect(await store.list()).toEqual([])
    await store.upsert(ticket)
    await whileUnreadable(join(root, 'tickets'), () => expect(store.list()).rejects.toThrow('The tickets folder could not be read (EACCES)'))
    expect(await store.list()).toEqual([ticket])
  })

  it('a ticket.json that cannot be read is left out, noted and never written over, then comes back', async () => {
    const store = createTicketStore(root)
    await store.upsert(ticket)
    await store.upsert({ ...ticket, id: 't2' })
    const before = await readFile(ticketFile('t1'), 'utf8')
    await whileUnreadable(ticketFile('t1'), async () => {
      expect((await store.list()).map((t) => t.id)).toEqual(['t2'])
      expect(store.settingsNotices()).toEqual([
        'tickets/t1/ticket.json could not be read (EACCES), so nothing was changed in it. Its ticket is not shown.'
      ])
      await expect(store.get('t1')).rejects.toThrow(UnreadableFileError)
      await expect(store.upsert({ ...ticket, title: 'blank' })).rejects.toThrow('tickets/t1/ticket.json could not be read (EACCES)')
      await expect(store.update('t1', (t) => ({ ...t, title: 'blank' }))).rejects.toThrow(UnreadableFileError)
    })
    expect(await readFile(ticketFile('t1'), 'utf8')).toBe(before)
    expect((await store.list()).map((t) => t.id).sort()).toEqual(['t1', 't2'])
    expect(store.settingsNotices()).toEqual([])
  })
})

describe('a ticket.json that holds no ticket this version knows', () => {
  it.each([
    ['damaged', '{"id":"t1","source":"jira","sess'],
    ['empty', ''],
    ['from a newer version', JSON.stringify({ ...ticket, source: 'github', sessionId: '11111111-1111-4111-8111-111111111111' })]
  ])('%s: left out, noted, and never written over', async (_name, text) => {
    const store = createTicketStore(root)
    await store.upsert({ ...ticket, id: 't2' })
    await mkdir(join(root, 'tickets', 't1'), { recursive: true })
    await writeFile(ticketFile('t1'), text)
    expect((await store.list()).map((t) => t.id)).toEqual(['t2'])
    await expect(store.get('t1')).rejects.toThrow(UnreadableFileError)
    await expect(store.upsert(ticket)).rejects.toThrow(UnreadableFileError)
    await expect(store.update('t1', (t) => t)).rejects.toThrow(UnreadableFileError)
    expect(await readFile(ticketFile('t1'), 'utf8')).toBe(text)
    expect(await readdir(join(root, 'tickets', 't1'))).toEqual(['ticket.json'])
    expect(store.settingsNotices()).toEqual([
      'tickets/t1/ticket.json is damaged or from a newer version of the app, so nothing was changed in it. Its ticket is not shown.'
    ])
    // The folder is gone: there is nothing left to say about it.
    await rm(join(root, 'tickets', 't1'), { recursive: true })
    await store.list()
    expect(store.settingsNotices()).toEqual([])
  })

  it('a folder without a ticket.json is no ticket, and nothing to note', async () => {
    const store = createTicketStore(root)
    await store.appendEvent('t1', events[0]!)
    expect(await store.list()).toEqual([])
    expect(await store.get('t1')).toBeUndefined()
    expect(store.settingsNotices()).toEqual([])
    await store.upsert(ticket)
    expect(await store.get('t1')).toEqual(ticket)
  })
})

/** Puts a ticket.json on the disk as another version of the app, or a hand, may have written it. */
async function onDisk(id: string, value: unknown): Promise<string> {
  const text = JSON.stringify(value)
  await mkdir(join(root, 'tickets', id), { recursive: true })
  await writeFile(ticketFile(id), text)
  return text
}
const saved = async (id: string): Promise<unknown> => JSON.parse(await readFile(ticketFile(id), 'utf8'))

/** As version 1.1 saved it: without channelId and sourceTime. */
const slackTicket = {
  ...ticket,
  id: 's1',
  source: 'slack',
  key: 'SLACK-1',
  slack: {
    channel: 'payments',
    author: 'maya',
    permalink: 'https://x.slack.com/archives/C0123ABCD/p1700000000123456?thread_ts=1699990000.000100&cid=C0123ABCD',
    threadTs: '1699990000.000100'
  }
}
const filled = { ...slackTicket, slack: { ...slackTicket.slack, channelId: 'C0123ABCD' }, sourceTime: { at: 1700000000123, kind: 'sent' } }

describe('a Slack ticket from before channelId and sourceTime', () => {
  it('reads back with both, taken from its link, from get and from list, and nothing is written', async () => {
    const text = await onDisk('s1', slackTicket)
    const store = createTicketStore(root)
    expect(await store.get('s1')).toEqual(filled)
    expect(await store.list()).toEqual([filled])
    expect(await readFile(ticketFile('s1'), 'utf8')).toBe(text)
    expect(await readdir(join(root, 'tickets', 's1'))).toEqual(['ticket.json'])
  })

  it('update sees both and saves them, and the app’s own times stay', async () => {
    await onDisk('s1', slackTicket)
    const store = createTicketStore(root)
    await store.update('s1', (t) => ({ ...t, title: `${t.slack?.channelId} at ${t.sourceTime?.at}` }))
    expect(await saved('s1')).toEqual({ ...filled, title: 'C0123ABCD at 1700000000123' })
  })

  it('a time in the future is not believed, nor saved', async () => {
    const t = { ...slackTicket, slack: { ...slackTicket.slack, permalink: 'https://x.slack.com/archives/C1/p9999999999000000' } }
    await onDisk('s1', t)
    const store = createTicketStore(root)
    const placed = { ...t, slack: { ...t.slack, channelId: 'C1' } }
    expect(await store.get('s1')).toEqual(placed)
    await store.update('s1', (cur) => cur)
    expect(await saved('s1')).toEqual(placed)
  })

  it.each(['', 'not a link', 'https://%', 'https://x.slack.com/archives/C0/p1', 'x'.repeat(100_000)])('loads as it is when its link says nothing (%#)', async (permalink) => {
    const t = { ...slackTicket, slack: { ...slackTicket.slack, permalink } }
    await onDisk('s1', t)
    const store = createTicketStore(root)
    expect(await store.get('s1')).toEqual(t)
    expect(await store.list()).toEqual([t])
    expect(store.settingsNotices()).toEqual([])
  })
})

describe('fields of ticket.json', () => {
  const messages = [{ ts: '1797857559.353509', author: 'maya', text: 'can you look?', mentionsMe: true }]

  it('the new ones are kept as they were saved', async () => {
    const store = createTicketStore(root)
    const full = { ...filled, sourceTime: { at: 9, kind: 'sent' }, slack: { ...filled.slack, channelId: 'C9', messages, readAt: 12 } } as Ticket
    await store.upsert(full)
    expect(await store.get('s1')).toEqual(full)
    expect(await saved('s1')).toEqual(full)
  })

  const badTimes = [0, -5, 8.64e15 + 2, 1e300].map((at) => ({ at, kind: 'created' }))
  it.each([{ at: 'x' }, { at: 'x', kind: 'created' }, { at: 5, kind: 'guessed' }, 5, null, [[]], ...badTimes])('a bad sourceTime (%j) goes alone', async (sourceTime) => {
    await onDisk('t1', { ...ticket, sourceTime })
    const store = createTicketStore(root)
    const t = await store.get('t1')
    expect(t).toEqual(ticket)
    expect(t?.sourceTime).toBeUndefined()
    expect(await store.list()).toEqual([ticket])
    expect(store.settingsNotices()).toEqual([])
  })

  it('the mark of a change of its Jira status is kept, and a bad one goes alone: the ticket is shown', async () => {
    const store = createTicketStore(root)
    const marked = { ...ticket, jiraChange: { at: 5, from: ['To Do'], isOpen: true as const } }
    await store.upsert(marked)
    expect(await createTicketStore(root).get('t1')).toEqual(marked)
    for (const jiraChange of [5, null, 'x', [], {}, { at: 'x', from: [] }, { at: 5 }, { at: 5, from: 'To Do' }, { at: 5, from: [7] }]) {
      await onDisk('t1', { ...ticket, jiraChange })
      expect(await createTicketStore(root).get('t1')).toEqual(ticket)
    }
    // What was tried, and that it was given up, each go alone.
    await store.upsert({ ...ticket, jiraChange: { at: 5, from: [], isOpen: true, tries: 2 } })
    expect((await createTicketStore(root).get('t1'))?.jiraChange).toEqual({ at: 5, from: [], isOpen: true, tries: 2 })
    for (const odd of [{ tries: 'two' }, { tries: -1 }, { tries: 1.5 }, { isLost: 'yes' }]) {
      await onDisk('t1', { ...ticket, jiraChange: { at: 5, from: [], isOpen: true, ...odd } })
      expect((await createTicketStore(root).get('t1'))?.jiraChange).toEqual({ at: 5, from: [], isOpen: true })
    }
    // An odd isOpen is no doubt about the change.
    await onDisk('t1', { ...ticket, jiraChange: { at: 5, from: [], isOpen: 'yes' } })
    expect((await store.get('t1'))?.jiraChange).toEqual({ at: 5, from: [] })
  })

  it.each([
    ['channelId', 5],
    ['channelId', 'general'],
    ['channelId', ''],
    ['messages', 'none'],
    ['messages', { 0: messages[0] }],
    // A thread without one good message was not read yet: [] would say that it was.
    ['messages', [{ ts: 1 }, null]],
    ['messages', []],
    ['readAt', 'today']
  ])('a bad slack.%s (%j) goes alone', async (key, bad) => {
    // Its link says nothing, so nothing is filled in.
    const slack = { ...slackTicket.slack, permalink: '', channelId: 'C9', messages, readAt: 12 }
    await onDisk('s1', { ...slackTicket, slack: { ...slack, [key]: bad } })
    const t = await createTicketStore(root).get('s1')
    expect(t).toEqual({ ...slackTicket, slack: { ...slack, [key]: undefined } })
  })

  it('a bad channelId makes room for the one in the link', async () => {
    await onDisk('s1', { ...filled, slack: { ...filled.slack, channelId: 'general' } })
    expect((await createTicketStore(root).get('s1'))?.slack?.channelId).toBe('C0123ABCD')
  })

  it('a bad entry in slack.messages goes alone, on a read and on a save', async () => {
    const [good] = messages
    const last = { ts: '1797857600.000100', author: 'sam', text: 'on it', mine: true }
    await onDisk('s1', { ...filled, slack: { ...filled.slack, messages: [good, { ts: 1 }, null, 'hi', last] } })
    const store = createTicketStore(root)
    expect(await store.get('s1')).toEqual({ ...filled, slack: { ...filled.slack, messages: [good, last] } })
    await store.update('s1', (t) => t)
    expect(await saved('s1')).toEqual({ ...filled, slack: { ...filled.slack, messages: [good, last] } })
  })

  it('a thread label on a message is kept, and a bad one costs only itself', async () => {
    const [m] = messages
    await onDisk('s1', { ...filled, slack: { ...filled.slack, textAt: 'now', messages: [{ ...m, threadTs: '1700000000.000100' }, { ...m, ts: '1797857560.000100', threadTs: 'general' }] } })
    const store = createTicketStore(root)
    await store.update('s1', (t) => ({ ...t, done: true }))
    expect((await store.get('s1'))?.slack).toEqual({ ...filled.slack, messages: [{ ...m, threadTs: '1700000000.000100' }, { ...m, ts: '1797857560.000100' }] })
    await store.update('s1', (t) => ({ ...t, slack: { ...t.slack!, textAt: 5 } }))
    expect((await store.get('s1'))?.slack?.textAt).toBe(5)
    await onDisk('s2', { ...filled, id: 's2', slack: { ...filled.slack, leftOut: ['1700000000.000100', 5, 'x', '1700000001.000100'] } })
    await onDisk('s3', { ...filled, id: 's3', slack: { ...filled.slack, leftOut: '1700000000.000100' } })
    expect((await store.get('s2'))?.slack?.leftOut).toEqual(['1700000000.000100', '1700000001.000100'])
    expect((await store.get('s3'))?.slack?.leftOut).toBeUndefined()
  })

  it('a bad mark on one message costs that mark, not the conversation', async () => {
    await onDisk('s1', { ...filled, slack: { ...filled.slack, messages: [{ ...messages[0], mine: 'yes' }] } })
    expect((await createTicketStore(root).get('s1'))?.slack?.messages).toEqual(messages)
  })

  it('attached threads and where a ticket went are kept; a bad thread goes alone, and a bad value costs only itself', async () => {
    const thread = { ...filled.slack, channelId: 'C9', messages, team: 'T1', finished: true, doneUpTo: '1797857559.353509' }
    const more = { mergedInto: 'ABC-1', ownTicket: true, ownThread: '1797857559.353509' }
    await onDisk('t1', { ...ticket, linked: [thread, null, { channel: 5 }], ...more })
    const store = createTicketStore(root)
    await store.update('t1', (t) => ({ ...t, updatedAt: 9 }))
    expect(await saved('t1')).toEqual({ ...ticket, updatedAt: 9, linked: [thread], ...more })
    await onDisk('t2', { ...ticket, id: 't2', linked: [null], mergedInto: '../t1', ownTicket: 'yes', ownThread: 'general' })
    expect(await store.get('t2')).toEqual({ ...ticket, id: 't2' })
  })

  it('those this version does not know are still there after a save, also when it fills in the ones it does', async () => {
    const { slack } = slackTicket
    const newer = { snoozedUntil: 99, labels: { a: ['b'] } }
    await onDisk('s1', { ...slackTicket, ...newer, slack: { ...slack, team: 'T1', messages: [{ ...messages[0], reactions: ['eyes'] }] } })
    const store = createTicketStore(root)
    const kept = { ...filled, ...newer, slack: { ...filled.slack, team: 'T1', messages: [{ ...messages[0], reactions: ['eyes'] }] } }
    expect(await store.get('s1')).toEqual(kept)
    await store.update('s1', (t) => ({ ...t, done: true }))
    expect(await saved('s1')).toEqual({ ...kept, done: true })
    await store.upsert((await store.get('s1'))!)
    expect(await saved('s1')).toEqual({ ...kept, done: true })
  })
})

describe('the notices the window also shows outside Settings', () => {
  /** What the store says about this settings.json. */
  async function about(text: string): Promise<string[]> {
    const store = createTicketStore(root, instantly)
    await writeFile(settingsFile(), text)
    await store.readSettings()
    return store.settingsNotices()
  }

  it.each([
    ['is not JSON', '{ "watcherEnabled": tr'],
    ['holds no settings', '["repos"]'],
    ['has a damaged watcher switch', JSON.stringify({ ...defaultSettings, watcherEnabled: 'yes' })]
  ])('a settings.json that %s, which leaves the watcher off', async (_n, text) => {
    const notices = await about(text)
    expect(notices).toHaveLength(1)
    expect(notices.every(isFileNotice)).toBe(true)
  })

  it('not one value of it that was repaired', async () => {
    const notices = await about(JSON.stringify({ ...defaultSettings, idleThresholdMin: '30', jiraJql: '', watcherTools: ['--x'], teamHandles: [7], repos: [{ path: 7 }] }))
    expect(notices).toHaveLength(5)
    expect(notices.filter(isFileNotice)).toEqual([])
  })

  it.skipIf(isRoot)('a settings.json that cannot be read, at launch or later', async () => {
    const early = createTicketStore(root)
    await early.writeSettings(defaultSettings)
    const late = createTicketStore(root)
    await late.readSettings()
    await whileUnreadable(settingsFile(), async () => {
      for (const store of [createTicketStore(root), late]) {
        await store.readSettings().catch(() => undefined)
        expect(store.settingsNotices()).toHaveLength(1)
        expect(store.settingsNotices().every(isFileNotice)).toBe(true)
      }
    })
  })

  it('a damaged settings.json that could not be set aside', async () => {
    disk.failRenameTo = settingsFile()
    const [notice, ...more] = await about('{oops')
    expect(more).toEqual([])
    expect(notice).toContain('could not be set aside')
    expect(isFileNotice(notice!)).toBe(true)
  })

  it('a ticket that was refused because the folder belongs to another ticket', async (ctx) => {
    const store = createTicketStore(root)
    await store.upsert({ ...ticket, id: 'ABC-1' })
    if (!existsSync(join(root, 'tickets', 'abc-1'))) return ctx.skip()
    await store.upsert({ ...ticket, id: 'abc-1' }).catch(() => undefined)
    const [notice, ...more] = store.settingsNotices()
    expect(more).toEqual([])
    expect(notice).toContain('belongs to another ticket')
    expect(isFileNotice(notice!)).toBe(true)
    // It is not a ticket that the next list could bring back.
    expect(notice!.endsWith(TICKET_NOT_SHOWN)).toBe(false)
  })

  it('a ticket that is left out of the list, which main may find again', async () => {
    const store = createTicketStore(root)
    await store.upsert(ticket)
    await writeFile(ticketFile('t1'), '{"id":')
    await store.list()
    const [notice, ...more] = store.settingsNotices()
    expect(more).toEqual([])
    expect(isFileNotice(notice!)).toBe(true)
    expect(notice!.endsWith(TICKET_NOT_SHOWN)).toBe(true)
  })
})

describe('ticket ids that differ only in case', () => {
  it('name one folder on a disk that ignores case: the second ticket is refused, never written over the first', async (ctx) => {
    const store = createTicketStore(root)
    const first = { ...ticket, id: 'ABC-1', sessionId: '11111111-1111-4111-8111-111111111111' }
    await store.upsert(first)
    if (!existsSync(join(root, 'tickets', 'abc-1'))) return ctx.skip()
    await expect(store.upsert({ ...ticket, id: 'abc-1' })).rejects.toThrow('tickets/abc-1/ticket.json belongs to another ticket (ABC-1)')
    const clash = 'tickets/abc-1/ticket.json belongs to another ticket (ABC-1), so nothing was changed in it. The ticket abc-1 was not added.'
    expect(store.settingsNotices()).toEqual([clash])
    expect(await store.get('abc-1')).toBeUndefined()
    await expect(store.update('abc-1', (t) => ({ ...t, title: 'other' }))).rejects.toThrow('Unknown ticket')
    expect(await store.list()).toEqual([first])
    // Listing happens all the time: the notice stays until the ticket can be added.
    expect(store.settingsNotices()).toEqual([clash])
    await rm(join(root, 'tickets', 'ABC-1'), { recursive: true })
    await store.upsert({ ...ticket, id: 'abc-1' })
    expect(store.settingsNotices()).toEqual([])

    // Two at once: neither is there yet when they are asked for.
    const both = await Promise.allSettled([store.upsert({ ...ticket, id: 'xyz-2' }), store.upsert({ ...ticket, id: 'XYZ-2' })])
    expect(both.map((r) => r.status)).toEqual(['fulfilled', 'rejected'])
    expect((await store.get('xyz-2'))?.id).toBe('xyz-2')
  })
})

describe('add: a new ticket, whatever is in its folder', () => {
  const raw = (id: string): string => join(root, 'tickets', id, 'ticket.json')

  it('is saved under its own id when that is free', async () => {
    const store = createTicketStore(root)
    expect(await store.add({ ...ticket, id: 'new' })).toEqual({ ...ticket, id: 'new' })
    expect((await store.list()).map((t) => t.id)).toEqual(['new'])
  })

  it('goes beside a file that cannot be used, which keeps its bytes, and past the ids that are taken', async () => {
    const store = createTicketStore(root)
    await store.upsert({ ...ticket, id: 'new-2' })
    for (const id of ['new', 'new-3']) {
      await mkdir(join(root, 'tickets', id), { recursive: true })
      await writeFile(raw(id), '{"id":')
    }
    expect((await store.add({ ...ticket, id: 'new', title: 'the new one' })).id).toBe('new-4')
    expect((await store.list()).map((t) => t.id).sort()).toEqual(['new-2', 'new-4'])
    expect((await store.get('new-4'))?.title).toBe('the new one')
    for (const id of ['new', 'new-3']) expect(await readFile(raw(id), 'utf8')).toBe('{"id":')
  })

  it('keeps a long id within what an id may have', async () => {
    const id = 'x'.repeat(128)
    const store = createTicketStore(root)
    await mkdir(join(root, 'tickets', id), { recursive: true })
    await writeFile(raw(id), '{')
    expect((await store.add({ ...ticket, id })).id).toBe(`${'x'.repeat(120)}-2`)
  })

  it('any other failure is one: a disk error is not a file to step aside for', async () => {
    const store = createTicketStore(root)
    disk.failRenameTo = raw('new')
    await expect(store.add({ ...ticket, id: 'new' })).rejects.toThrow('EIO')
    expect(await store.list()).toEqual([])
  })
})

describe('a hand-edited settings.json', () => {
  const write = (v: unknown): Promise<void> => writeFile(settingsFile(), typeof v === 'string' ? v : JSON.stringify(v))
  const repo = { path: '/work/app', jiraProjectKeys: ['ABC'], branchTemplate: '{key}' }

  it('one bad field does not reset the rest, and never silently', async () => {
    const store = createTicketStore(root)
    await write({ ...defaultSettings, watcherEnabled: false, idleThresholdMin: '30', repos: [repo] })
    const s = await store.readSettings()
    expect({ watcherEnabled: s.watcherEnabled, repos: s.repos.length, told: store.settingsNotices().length > 0 }).toEqual({
      watcherEnabled: false,
      repos: 1,
      told: true
    })
    expect(store.settingsNotices()).toEqual(['idleThresholdMin in settings.json was not valid, so the default is used.'])
  })

  it('a damaged keepAwake means off, with a notice that names it', async () => {
    const store = createTicketStore(root)
    await write({ ...defaultSettings, keepAwake: 'yes', repos: [repo] })
    expect(await store.readSettings()).toMatchObject({ keepAwake: false, repos: [repo] })
    expect(store.settingsNotices()).toEqual(['keepAwake in settings.json was not valid, so the default is used.'])
  })

  it('a damaged word about the folders of done tickets means that they stay, and is told', async () => {
    const store = createTicketStore(root)
    await write({ ...defaultSettings, doneFolder: 'yes', repos: [repo] })
    expect(await store.readSettings()).toMatchObject({ doneFolder: 'leave', repos: [repo] })
    expect(store.settingsNotices()).toEqual(['doneFolder in settings.json was not valid, so the folders of done tickets are left.'])
  })

  it('a damaged word about tickets that look alike means that nothing looks, as that costs, and is told', async () => {
    const store = createTicketStore(root)
    await write({ ...defaultSettings, findMatches: 'yes' })
    expect(await store.readSettings()).toMatchObject({ findMatches: false })
    expect(store.settingsNotices()).toEqual(['findMatches in settings.json was not valid, so the app does not look for tickets about the same work.'])
  })

  it('a misspelt setting is kept, and told of once, whatever is read and saved; and not any more once it is right', async () => {
    const store = createTicketStore(root)
    const others: Partial<Settings> = { ...defaultSettings }
    delete others.watcherEnabled
    await write({ ...others, watcherEnabld: false })
    const told = ['settings.json has a setting that this version of the app does not know: watcherEnabld. It is misspelt or from a newer version, so it is kept and does nothing.']
    for (let i = 0; i < 2; i++) {
      const settings = await store.readSettings()
      expect(settings.watcherEnabled).toBe(true)
      expect(store.settingsNotices()).toEqual(told)
      await store.writeSettings({ ...settings, idleThresholdMin: 40 + i })
      expect(store.settingsNotices()).toEqual(told)
    }
    expect(JSON.parse(await readFile(join(root, 'settings.json'), 'utf8'))).toMatchObject({ watcherEnabld: false, idleThresholdMin: 41 })
    // A save makes no copy for it: nothing was repaired.
    expect(await readdir(root)).toEqual(['settings.json'])
    // The next start says it again.
    const next = createTicketStore(root)
    await next.readSettings()
    expect(next.settingsNotices()).toEqual(told)
    await write({ ...others, watcherEnabled: false })
    expect((await store.readSettings()).watcherEnabled).toBe(false)
    expect(store.settingsNotices()).toEqual([])
  })

  it('every setting that this version writes is known to it, and a very long name is cut', async () => {
    const store = createTicketStore(root)
    const all: Settings = { ...defaultSettings, slackScope: 'off', watcherModel: 'opus', claudeBinary: '/x/claude', editorCommand: 'code', promptPackId: 'team', promptPackHash: 'a'.repeat(64), repos: [{ ...repo, setupCommand: 'npm ci' }] }
    await write(all)
    await store.readSettings()
    expect(store.settingsNotices()).toEqual([])
    await write({ ...all, ['x'.repeat(5000)]: 1 })
    await store.readSettings()
    expect(store.settingsNotices()[0]!.length).toBeLessThan(300)
  })

  const optional = ['watcherModel', 'claudeBinary', 'editorCommand', 'promptPackId', 'promptPackHash']
  const others = Object.keys(defaultSettings).filter((k) => !['watcherEnabled', 'jiraJql', 'doneFolder', 'findMatches'].includes(k))
  // An unknown field in a group is one of a newer version, and stays (settingsWriter.test.ts).
  const groups = ['appearance', 'notifications', 'promptAdditions', 'onboarding']
  it.each([...others, ...optional].flatMap((key) => [[key, 7.5], [key, null], ...(groups.includes(key) ? [] : [[key, { a: 1 }]])] as Array<[string, unknown]>))(
    '%s set to %j falls back by itself, with a notice that names it',
    async (key, bad) => {
      // An interval of 7.5 is a number out of range; the test for those is below.
      const value = typeof bad === 'number' && key.endsWith('Min') ? '7.5' : bad
      const store = createTicketStore(root)
      const good: Settings = { ...defaultSettings, teamHandles: ['@team'], repos: [repo], watcherEnabled: false, editorCommand: 'code' }
      await write({ ...good, [key]: value })
      const expected: Record<string, unknown> = { ...good, [key]: (defaultSettings as unknown as Record<string, unknown>)[key] }
      if (expected[key] === undefined) delete expected[key]
      expect(await store.readSettings()).toEqual(expected)
      const notices = store.settingsNotices()
      expect(notices.length).toBeGreaterThan(0)
      for (const n of notices) expect(n).toContain(key)
      expect(await readdir(root)).toEqual(['settings.json'])
    }
  )

  it.each([['"false"', 'false'], ['null', null], ['0', 0]])('watcherEnabled set to %s means off: the watcher never starts by accident', async (_n, value) => {
    const store = createTicketStore(root)
    await write({ ...defaultSettings, watcherEnabled: value })
    expect((await store.readSettings()).watcherEnabled).toBe(false)
    expect(store.settingsNotices()).toEqual(['watcherEnabled in settings.json was not valid, so the watcher was left off.'])
  })

  it('a bad repository, team handle or value inside a group goes alone, and each has its notice', async () => {
    const store = createTicketStore(root)
    await write({
      ...defaultSettings,
      repos: [repo, { path: '/work/bad', jiraProjectKeys: 'ABC' }, 'nonsense', { ...repo, path: '/work/last' }],
      teamHandles: ['@a', 5, '@b'],
      watcherIntervalMin: 2,
      idleThresholdMin: 9000,
      appearance: { ...defaultSettings.appearance, layout: 'sideways', themeLight: 'light mode', themeDark: 'dracula' },
      notifications: { ...defaultSettings.notifications, sound: 'yes' },
      promptAdditions: { manual: 'x'.repeat(2500), jira: 4, slack: 'mine' }
    })
    const s = await store.readSettings()
    expect(s.repos.map((r) => r.path)).toEqual(['/work/app', '/work/last'])
    expect(s.teamHandles).toEqual(['@a', '@b'])
    expect(s).toMatchObject({ watcherIntervalMin: 15, idleThresholdMin: 240 })
    expect(s.appearance).toEqual({ ...defaultSettings.appearance, themeDark: 'dracula' })
    expect(s.promptAdditions).toEqual({ manual: 'x'.repeat(2000), jira: '', slack: 'mine' })
    expect(store.settingsNotices().sort()).toEqual(
      [
        'repos[1] (/work/bad) in settings.json was not valid, so it is left out.',
        'repos[2] in settings.json was not valid, so it is left out.',
        'teamHandles[1] in settings.json was not valid, so it is left out.',
        'watcherIntervalMin in settings.json was not valid, so 15 is used.',
        'idleThresholdMin in settings.json was not valid, so 240 is used.',
        'appearance.layout in settings.json was not valid, so the default is used.',
        'appearance.themeLight in settings.json was not valid, so the default is used.',
        'notifications.sound in settings.json was not valid, so the default is used.',
        'promptAdditions.manual in settings.json was too long, so it is cut to 2000 characters.',
        'promptAdditions.jira in settings.json was not valid, so the default is used.'
      ].sort()
    )
  })

  it('a notice names the place in the file as the user wrote it, also after an entry that was dropped', async () => {
    const store = createTicketStore(root)
    await write({ ...defaultSettings, repos: ['bad', { ...repo, label: 'x' }, 7, { ...repo, setupCommand: 5 }, repo] })
    expect((await store.readSettings()).repos).toEqual([{ ...repo, label: 'x' }, repo])
    expect(store.settingsNotices()).toEqual([
      'repos[0] in settings.json was not valid, so it is left out.',
      'repos[2] in settings.json was not valid, so it is left out.',
      'repos[3] (/work/app) in settings.json was not valid, so it is left out.',
      'settings.json has a setting that this version of the app does not know: repos[1].label. It is misspelt or from a newer version, so it is kept and does nothing.'
    ])
  })

  it('a file the app saved itself, or an old one without the newer fields, has no notice and no copy', async () => {
    const store = createTicketStore(root)
    const full: Settings = {
      ...defaultSettings,
      repos: [{ ...repo, setupCommand: 'npm ci' }, repo],
      teamHandles: ['@team'],
      watcherModel: 'opus',
      claudeBinary: '/opt/claude',
      editorCommand: 'code',
      promptPackId: 'team-habits',
      promptPackHash: 'a'.repeat(64),
      promptAdditions: { manual: 'm', jira: 'j', slack: 's' }
    }
    await store.writeSettings(full)
    expect(await store.readSettings()).toEqual(full)
    expect(store.settingsNotices()).toEqual([])
    await write({ repos: [{ path: '/work/app', jiraProjectKeys: [] }], teamHandles: ['@team'] })
    expect((await store.readSettings()).watcherEnabled).toBe(true)
    expect(store.settingsNotices()).toEqual([])
    await store.writeSettings(full)
    expect(await readdir(root)).toEqual(['settings.json'])
  })

  it('JSON that is no settings object stays where it is, with the watcher off', async () => {
    const store = createTicketStore(root)
    await write('["repos"]')
    expect(await store.readSettings()).toEqual({ ...defaultSettings, watcherEnabled: false, doneFolder: 'leave' })
    expect(store.settingsNotices()).toEqual(['settings.json held no settings, so the defaults are used, with the watcher left off.'])
    expect(await readFile(settingsFile(), 'utf8')).toBe('["repos"]')
  })

  it('a file that is not JSON is set aside with a notice, and the watcher stays off, also after a restart', async () => {
    const store = createTicketStore(root, instantly)
    await write('{ "watcherEnabled": false, ')
    const read = await Promise.all([store.readSettings(), store.readSettings(), store.readSettings()])
    expect(read.map((s) => s.watcherEnabled)).toEqual([false, false, false])
    const [bak, ...more] = await backups()
    expect(more).toEqual([])
    expect(await readFile(join(root, bak!), 'utf8')).toBe('{ "watcherEnabled": false, ')
    // Later reads find the new file, and the notice stays for this run.
    expect(store.settingsNotices()).toEqual([
      `settings.json was not valid JSON, so it was set aside as ${bak} and the defaults are used, with the watcher left off.`
    ])
    expect((await createTicketStore(root).readSettings()).watcherEnabled).toBe(false)
  })

  it.skipIf(isRoot)('a file that is not JSON and cannot be set aside is not written over either', async () => {
    const store = createTicketStore(root, instantly)
    await write('{oops')
    await chmod(root, 0o500)
    try {
      expect(await store.readSettings()).toEqual({ ...defaultSettings, watcherEnabled: false, doneFolder: 'leave' })
      await expect(store.writeSettings(defaultSettings)).rejects.toThrow('(EACCES), so nothing was changed in it.')
    } finally {
      await chmod(root, 0o755)
    }
    expect(await readFile(settingsFile(), 'utf8')).toBe('{oops')
  })

  it('when setting aside fails at its last step the original is still in place, and the watcher is off, also after a restart', async () => {
    const store = createTicketStore(root, instantly)
    await store.writeSettings({ ...defaultSettings, teamHandles: ['@team'], watcherEnabled: true })
    await write('{ "watcherEnabled": false, ')
    disk.failRenameTo = settingsFile()
    for (const s of [store, store, createTicketStore(root, instantly)]) {
      expect((await s.readSettings()).watcherEnabled).toBe(false)
      expect(s.settingsNotices()).toEqual([
        'settings.json was not valid JSON and could not be set aside (EIO), so nothing was changed in it, and the defaults are used, with the watcher left off.'
      ])
    }
    // Nothing piles up, however often it is read.
    expect(await readdir(root)).toEqual(['settings.json'])
    expect(await readFile(settingsFile(), 'utf8')).toBe('{ "watcherEnabled": false, ')

    disk.failRenameTo = undefined
    expect((await store.readSettings()).watcherEnabled).toBe(false)
    const [bak] = await backups()
    expect(await readFile(join(root, bak!), 'utf8')).toBe('{ "watcherEnabled": false, ')
  })

  it('a file an editor is still writing is read once more before it counts as damaged', async () => {
    const waits: number[] = []
    const store = createTicketStore(root, {
      wait: async (ms) => {
        waits.push(ms)
        await write({ ...defaultSettings, watcherEnabled: false, teamHandles: ['@team'] })
      }
    })
    // The editor has emptied the file and not written it yet: for a read, and for a save.
    await write('')
    expect(await store.readSettings()).toMatchObject({ watcherEnabled: false, teamHandles: ['@team'] })
    await write('')
    await store.writeSettings({ ...defaultSettings, teamHandles: ['@saved'] })
    expect(waits).toEqual([200, 200])
    expect(await readdir(root)).toEqual(['settings.json'])
    expect(store.settingsNotices()).toEqual([])
  })

  it('the first save after a repair copies the original once', async () => {
    const store = createTicketStore(root)
    const original = JSON.stringify({ ...defaultSettings, idleThresholdMin: '30', teamHandles: ['@team'] })
    await write(original)
    const s = await store.readSettings()
    expect(await backups()).toEqual([])
    await store.writeSettings({ ...s, teamHandles: ['@new'] })
    const copies = await backups()
    expect(copies).toHaveLength(1)
    expect(await readFile(join(root, copies[0]!), 'utf8')).toBe(original)
    await store.writeSettings({ ...s, teamHandles: ['@newer'] })
    expect(await backups()).toEqual(copies)
    expect((await store.readSettings()).teamHandles).toEqual(['@newer'])
    // A save often comes before anyone opens Settings, and the file is clean after it: the notices stay for this run.
    expect(store.settingsNotices()).toEqual([
      'idleThresholdMin in settings.json was not valid, so the default is used.',
      `The settings.json from before is kept as ${copies[0]}.`
    ])
  })

  it.skipIf(isRoot)('saves nothing over a file that needed a repair when it cannot be copied first', async () => {
    const store = createTicketStore(root)
    await write({ ...defaultSettings, idleThresholdMin: '30' })
    const before = await readFile(settingsFile(), 'utf8')
    await store.readSettings()
    await chmod(root, 0o500)
    try {
      await expect(store.writeSettings(defaultSettings)).rejects.toThrow('settings.json needed a repair, and its copy or the new file could not be written (EACCES), so nothing was changed in it.')
    } finally {
      await chmod(root, 0o755)
    }
    expect(await readFile(settingsFile(), 'utf8')).toBe(before)
  })
})
