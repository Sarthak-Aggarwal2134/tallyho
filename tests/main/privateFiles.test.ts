// What the app writes down of the user's work is for this user alone: other accounts of the Mac can neither read nor list it.
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultSettings } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import { CHECKPOINTS_NOTE, READING_NOTE } from '../../src/main/memory/files'
import { writeText } from '../../src/main/store/files'
import { createTicketStore } from '../../src/main/store/ticketStore'

/** A disk that knows no rights, such as a USB stick, refuses each change of them. */
const disk = vi.hoisted(() => ({ hasNoRights: false }))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  return { ...real, chmod: async (...args: Parameters<typeof real.chmod>) => (disk.hasNoRights ? Promise.reject(Object.assign(new Error('no'), { code: 'EPERM' })) : real.chmod(...args)) }
})

let root: string
let umask: number
beforeEach(async () => {
  // As on any Mac: what a program makes can be read by all.
  umask = process.umask(0o022)
  root = await mkdtemp(join(tmpdir(), 'td-private-'))
})
afterEach(async () => {
  disk.hasNoRights = false
  process.umask(umask)
  await rm(root, { recursive: true, force: true, maxRetries: 5 })
})

const ticket = (id: string): Ticket => ({ id, source: 'manual', key: id, title: 'Fix it', createdAt: 1, updatedAt: 1, done: false })
const event = { kind: 'summary-updated', at: 1, sessionId: 's' } as const
const summary = { why: { short: 'a' }, what: { short: 'b' }, sideEffects: { short: 'c' }, architecture: { short: 'd' }, impact: { short: 'e' }, updatedAt: 1 }
const modeOf = async (...path: string[]): Promise<string> => ((await stat(join(root, ...path))).mode & 0o777).toString(8)
const FILES = ['ticket.json', 'summary.json', 'events.jsonl']

describe('files of the user', () => {
  it('are closed to others from the first write, and so are their folders', async () => {
    const store = createTicketStore(root)
    await store.upsert(ticket('t1'))
    await store.appendEvent('t1', event)
    await store.updateSummary('t1', () => summary)
    await store.updateNote('t1', READING_NOTE, () => ({ sessionId: 's' }))
    await store.updateNote('t1', CHECKPOINTS_NOTE, () => ({ checkpoints: [] }))
    await store.writeSettings(defaultSettings)
    for (const f of [...FILES, 'memory.json', 'checkpoints.json']) expect([f, await modeOf('tickets', 't1', f)]).toEqual([f, '600'])
    expect([await modeOf('settings.json'), await modeOf('tickets'), await modeOf('tickets', 't1')]).toEqual(['600', '700', '700'])
    // The log may be the first thing of a ticket.
    await store.appendEvent('t2', event)
    expect([await modeOf('tickets', 't2'), await modeOf('tickets', 't2', 'events.jsonl')]).toEqual(['700', '600'])
  })

  it('those of an older version are closed with their next write, and the others are left as they are until then', async () => {
    for (const id of ['t1', 't2']) {
      await mkdir(join(root, 'tickets', id), { recursive: true })
      await writeFile(join(root, 'tickets', id, 'ticket.json'), JSON.stringify(ticket(id)))
      await writeFile(join(root, 'tickets', id, 'events.jsonl'), `${JSON.stringify(event)}\n`)
    }
    const store = createTicketStore(root)
    await store.list()
    expect([await modeOf('tickets'), await modeOf('tickets', 't1'), await modeOf('tickets', 't1', 'ticket.json')]).toEqual(['755', '755', '644'])
    await store.appendEvent('t1', event)
    expect([await modeOf('tickets'), await modeOf('tickets', 't1'), await modeOf('tickets', 't1', 'events.jsonl')]).toEqual(['700', '700', '600'])
    await store.update('t1', (t) => ({ ...t, title: 'x' }))
    expect(await modeOf('tickets', 't1', 'ticket.json')).toBe('600')
    expect(await store.readEvents('t1')).toHaveLength(2)
    expect([await modeOf('tickets', 't2'), await modeOf('tickets', 't2', 'ticket.json')]).toEqual(['755', '644'])
  })

  it('a copy of all tickets is closed, also when nothing was written before it', async () => {
    await mkdir(join(root, 'tickets', 't1'), { recursive: true })
    await writeFile(join(root, 'tickets', 't1', 'ticket.json'), JSON.stringify(ticket('t1')))
    const store = createTicketStore(root)
    expect(await modeOf(await store.backUp(5, ['t1']))).toBe('700')
  })

  it("what the user has forbidden themselves stays so: only others' rights go", async () => {
    await mkdir(join(root, 'shut'))
    await writeFile(join(root, 'shut', 'a.txt'), 'a')
    await chmod(join(root, 'shut'), 0o555)
    await expect(writeText(join(root, 'shut', 'b.txt'), 'b')).rejects.toThrow('EACCES')
    expect(await modeOf('shut')).toBe('500')
    await chmod(join(root, 'shut'), 0o700)
  })

  it('are written all the same where a disk knows no rights', async () => {
    await mkdir(join(root, 'tickets', 't1'), { recursive: true })
    disk.hasNoRights = true
    const store = createTicketStore(root)
    await store.upsert(ticket('t1'))
    await store.appendEvent('t1', event)
    await store.appendEvent('t1', event)
    expect([(await store.get('t1'))?.title, (await store.readEvents('t1')).length]).toEqual(['Fix it', 2])
    expect(await readFile(join(root, 'tickets', 't1', 'events.jsonl'), 'utf8')).toContain('summary-updated')
  })
})
