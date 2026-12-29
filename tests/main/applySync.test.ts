import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Ticket } from '@shared/ticket'
import { applyJiraToStore } from '../../src/main/jira/applySync'
import { inTurn } from '../../src/main/store/inTurn'
import { createTicketStore, UnreadableFileError, type TicketStore } from '../../src/main/store/ticketStore'

let root: string
let real: TicketStore
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'td-apply-'))
  real = createTicketStore(root)
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

const entry = (key: string) => ({ key, title: `T ${key}`, status: 'To Do', statusCategory: 'todo' as const, url: `https://x.atlassian.net/browse/${key}`, updated: 'n' })
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

describe('applyJiraToStore is serialised across callers (D1)', () => {
  it('two concurrent applies of the same new key give one ticket, one "new", and keep a ticket started in between', async () => {
    let started = false
    // A slow store, and the user starting the ticket right after it is first written.
    const store: TicketStore = {
      ...real,
      listAll: async () => {
        const l = await real.listAll()
        await wait(15)
        return l
      },
      upsert: async (t) => {
        await real.upsert(t)
        if (!started) {
          started = true
          await real.update(t.id, (c) => ({ ...c, repoPath: '/repos/a', sessionId: '11111111-1111-4111-8111-111111111111' }))
        }
      }
    }
    const hooks = { now: () => 5 }
    const [a, b] = await Promise.all([
      applyJiraToStore(store, { tickets: [entry('SHOP-9')] }, hooks),
      applyJiraToStore(store, { tickets: [entry('SHOP-9')] }, hooks)
    ])
    const all = (await real.list()).filter((t) => t.key === 'SHOP-9')
    expect(all).toHaveLength(1)
    expect(all[0]).toMatchObject({ repoPath: '/repos/a', sessionId: '11111111-1111-4111-8111-111111111111' })
    expect([a, b].filter((m) => m.includes('1 new'))).toHaveLength(1)
    expect([a, b].filter((m) => m.includes('0 new'))).toHaveLength(1)
  })

  it('a failing apply does not block the next one', async () => {
    const bad: TicketStore = { ...real, listAll: async () => Promise.reject(new Error('disk')) }
    await expect(applyJiraToStore(bad, { tickets: [] }, { now: () => 1 })).rejects.toThrow('disk')
    await expect(applyJiraToStore(real, { tickets: [entry('A-1')] }, { now: () => 1 })).resolves.toContain('1 new')
  })
})

describe('fields another version of the app saved', () => {
  it('are still there after a sync that changes the ticket, and after one that no longer lists it', async () => {
    await applyJiraToStore(real, { tickets: [entry('ABC-1')] }, { now: () => 1 })
    await real.update('ABC-1', (t) => ({ ...t, snoozedUntil: 99 }))
    await applyJiraToStore(real, { tickets: [{ ...entry('ABC-1'), title: 'Renamed' }] }, { now: () => 2 })
    expect(await real.get('ABC-1')).toMatchObject({ title: 'Renamed', snoozedUntil: 99 })
    await applyJiraToStore(real, { tickets: [] }, { now: () => 3 })
    expect(await real.get('ABC-1')).toMatchObject({ sourceStatus: 'Not in your open Jira list', snoozedUntil: 99 })
  })
})

describe('a ticket whose file cannot be read is skipped', () => {
  const SESSION = '11111111-1111-4111-8111-111111111111'
  const started: Ticket = {
    id: 'ABC-1',
    source: 'jira',
    key: 'ABC-1',
    title: 'Fix it',
    repoPath: '/repos/a',
    worktreePath: '/repos/a/.claude/worktrees/ABC-1',
    branch: 'abc-1',
    sessionId: SESSION,
    createdAt: 1,
    updatedAt: 1,
    done: false
  }
  const file = (id: string): string => join(root, 'tickets', id, 'ticket.json')

  it('a Jira sync never writes a blank ticket over one it could not read', async (ctx) => {
    if (process.getuid?.() === 0) return ctx.skip()
    await real.upsert(started)
    await chmod(file('ABC-1'), 0o000)
    const changed: string[] = []
    const message = await applyJiraToStore(real, { tickets: [entry('ABC-1'), entry('ABC-2')] }, { now: () => 2000, onTicketChanged: (t) => changed.push(t.id) })
    await chmod(file('ABC-1'), 0o644)
    expect(JSON.parse(await readFile(file('ABC-1'), 'utf8'))).toMatchObject({ sessionId: SESSION, branch: 'abc-1' })
    // The other ticket went through, and the result says what was left alone.
    expect((await real.get('ABC-2'))?.title).toBe('T ABC-2')
    expect(changed).toEqual(['ABC-2'])
    expect(message).toBe('Synced 2 Jira tickets: 1 new, 0 updated, 0 not in your open list. Skipped 1: the ticket file could not be used, and was not changed.')
  })

  it('a damaged one is skipped too, and its file keeps its text', async () => {
    await mkdir(join(root, 'tickets', 'ABC-1'), { recursive: true })
    await writeFile(file('ABC-1'), '{"id":"ABC-1","sess')
    await mkdir(join(root, 'tickets', 'ABC-3'), { recursive: true })
    await writeFile(file('ABC-3'), JSON.stringify({ ...started, id: 'ABC-3', source: 'from-a-newer-version' }))
    const message = await applyJiraToStore(real, { tickets: [entry('ABC-1'), entry('ABC-2'), entry('ABC-3')] }, { now: () => 2000 })
    expect(message).toContain('1 new, 0 updated')
    expect(message).toContain('Skipped 2: the ticket files could not be used, and were not changed.')
    expect(await readFile(file('ABC-1'), 'utf8')).toBe('{"id":"ABC-1","sess')
    expect(JSON.parse(await readFile(file('ABC-3'), 'utf8'))).toMatchObject({ sessionId: SESSION })
  })

  it('a ticket the list missed, but whose file reads again, keeps its session', async () => {
    await real.upsert(started)
    const blink: TicketStore = { ...real, list: async () => [] }
    expect(await applyJiraToStore(blink, { tickets: [entry('ABC-1')] }, { now: () => 2000 })).toContain('0 new, 1 updated')
    expect(await real.get('ABC-1')).toMatchObject({ sessionId: SESSION, branch: 'abc-1', title: 'T ABC-1', createdAt: 1 })
  })

  it('a key whose folder is another ticket’s (only the case differs) is skipped, and the notices name it', async (ctx) => {
    await real.upsert({ ...started, id: 'abc-1', key: 'OTHER-5' })
    if (!existsSync(join(root, 'tickets', 'ABC-1'))) return ctx.skip()
    expect(await applyJiraToStore(real, { tickets: [entry('ABC-1'), entry('OTHER-5')] }, { now: () => 2000 })).toContain('0 new, 1 updated, 0 not in your open list. Skipped 1:')
    expect(real.settingsNotices()).toEqual([
      'tickets/ABC-1/ticket.json belongs to another ticket (abc-1), so nothing was changed in it. The ticket ABC-1 was not added.'
    ])
    expect(await real.get('abc-1')).toMatchObject({ id: 'abc-1', key: 'OTHER-5', sessionId: SESSION })
  })

  it('any other failure still ends the sync', async () => {
    const full: TicketStore = { ...real, upsert: async () => Promise.reject(new Error('disk full')) }
    await expect(applyJiraToStore(full, { tickets: [entry('ABC-1')] }, { now: () => 1 })).rejects.toThrow('disk full')
  })
})

describe('a new Jira ticket takes in the Slack ticket that names only its key', () => {
  const slack = (n: number, text: string, over: Partial<Ticket> = {}): Ticket => {
    const permalink = `https://x.slack.com/archives/C0123ABCD/p170000000${n}000100`
    return {
      id: `slack-${n}`,
      source: 'slack',
      key: `SLACK-${n}`,
      title: text,
      description: text,
      slack: { channel: '#x', author: 'Jane Doe', permalink, threadTs: `170000000${n}.000100`, channelId: 'C0123ABCD' },
      sourceTime: { at: (1_700_000_000 + n) * 1000, kind: 'sent' },
      createdAt: n,
      updatedAt: n,
      done: false,
      ...over
    }
  }

  it('and leaves one that names two, or that the user has begun, finished or split off', async () => {
    await real.upsert({ id: 'OLD-1', source: 'jira', key: 'OLD-1', title: 't', createdAt: 1, updatedAt: 1, done: false })
    const all = [
      slack(1, 'see ABC-1'),
      slack(2, 'ABC-1 or OLD-1'),
      slack(3, 'ABC-1', { sessionId: '11111111-1111-4111-8111-111111111111' }),
      slack(4, 'ABC-1', { done: true }),
      slack(5, 'ABC-1', { ownTicket: true }),
      slack(6, 'ABC-1')
    ]
    for (const t of all) await real.upsert(t)
    const changed: Array<[string, string | undefined]> = []
    const answer = await applyJiraToStore(real, { tickets: [entry('ABC-1')], complete: false }, { now: () => 2_000_000_000_000, isRunning: (id) => id === 'slack-6', onTicketChanged: (t) => changed.push([t.id, t.mergedInto]) })
    expect(answer).toContain('1 new')
    expect((await real.list()).map((t) => t.id).sort()).toEqual(['ABC-1', 'OLD-1', 'slack-2', 'slack-3', 'slack-4', 'slack-5', 'slack-6'])
    expect(await real.get('ABC-1')).toMatchObject({ title: 'T ABC-1', linked: [{ messages: [{ text: 'see ABC-1' }] }] })
    // The window hears of the thread before its own ticket goes.
    expect(changed).toEqual([['ABC-1', undefined], ['ABC-1', undefined], ['slack-1', 'ABC-1']])
  })

  it('not one that lists several, of which only one is new here', async () => {
    await real.upsert(slack(1, 'Ready for review: ABC-10, ABC-11, ABC-12 and PAY-7. Please take PAY-7'))
    const changed: string[] = []
    await applyJiraToStore(real, { tickets: [entry('ABC-12')] }, { now: () => 2_000_000_000_000, onTicketChanged: (t) => changed.push(t.id) })
    expect((await real.list()).map((t) => t.id).sort()).toEqual(['ABC-12', 'slack-1'])
    expect((await real.get('ABC-12'))?.linked).toBeUndefined()
    expect(changed).toEqual(['ABC-12'])
  })

  it('a ticket that cannot be written does not end the sync', async () => {
    await real.upsert(slack(1, 'see ABC-1'))
    const tried: string[] = []
    const store: TicketStore = { ...real, update: (id) => (tried.push(id), Promise.reject(new Error('EACCES'))) }
    await expect(applyJiraToStore(store, { tickets: [entry('ABC-1')] }, { now: () => 2_000_000_000_000 })).resolves.toContain('1 new')
    expect(tried).toEqual(['ABC-1'])
    expect((await real.list()).map((t) => t.id).sort()).toEqual(['ABC-1', 'slack-1'])
  })

  it('a report of a Slack thread and a sync take turns, so none works on what the other is changing', async () => {
    const order: string[] = []
    const slow: TicketStore = { ...real, listAll: async () => (order.push('sync'), await wait(15), order.push('sync read'), real.listAll()) }
    await Promise.all([applyJiraToStore(slow, { tickets: [entry('ABC-1')] }, { now: () => 5 }), inTurn(async () => void order.push('report'))])
    expect(order).toEqual(['sync', 'sync read', 'sync', 'sync read', 'report'])
  })
})

describe('a list that was read around a change made in the app', () => {
  const MIN = 60_000
  const CHANGED = 1_800_000_000_000
  const ticket = (over: Partial<Ticket> = {}): Ticket => ({
    id: 'ABC-1',
    source: 'jira',
    key: 'ABC-1',
    title: 'T ABC-1',
    url: 'https://x.atlassian.net/browse/ABC-1',
    sourceStatus: 'In Review',
    createdAt: 1,
    updatedAt: CHANGED,
    done: false,
    jiraChange: { at: CHANGED, from: ['In Progress'] },
    ...over
  })
  const listed = (over: object = {}) => ({ ...entry('ABC-1'), status: 'In Progress', statusCategory: 'in-progress' as const, ...over })
  const sync = async (tickets: object[], at = CHANGED + MIN, complete = true): Promise<Ticket> => {
    await applyJiraToStore(real, { tickets: tickets as ReturnType<typeof entry>[], complete }, { now: () => at })
    return (await real.get('ABC-1'))!
  }
  beforeEach(() => real.upsert(ticket()))

  it('does not write the old status back, for ten minutes, also when it was read later', async () => {
    for (const after of [-MIN, 0, MIN, 10 * MIN - 1]) expect(await sync([listed()], CHANGED + after)).toEqual(ticket())
    expect(await sync([listed()], CHANGED + 10 * MIN)).toMatchObject({ sourceStatus: 'In Progress', updatedAt: CHANGED + 10 * MIN })
  })

  it('takes every other status at once', async () => {
    expect(await sync([listed({ status: 'Blocked' })])).toMatchObject({ sourceStatus: 'Blocked', updatedAt: CHANGED + MIN })
  })

  it('still takes a new title and a time beside the old status', async () => {
    const t = await sync([listed({ title: 'Renamed', created: '2026-12-01T09:30:00.000+0530' })])
    expect(t).toMatchObject({ title: 'Renamed', sourceStatus: 'In Review', sourceTime: { kind: 'created' } })
  })

  it('knows the old status in the words of the list, and the ticket whatever the case of its key; the first entry counts', async () => {
    expect((await sync([listed({ key: 'abc-1', status: ' In\u202E  Progress ' }), listed({ status: 'Blocked' })])).sourceStatus).toBe('In Review')
  })

  it('knows each status that was replaced shortly before', async () => {
    await real.upsert(ticket({ sourceStatus: 'Done', jiraChange: { at: CHANGED, from: ['In Progress', 'In Review'] } }))
    for (const status of ['In Progress', 'In Review']) expect((await sync([listed({ status })])).sourceStatus).toBe('Done')
  })

  it('that does not have the ticket does not say so for ten minutes', async () => {
    expect(await sync([])).toEqual(ticket())
    expect(await sync([], CHANGED + 10 * MIN)).toMatchObject({ sourceStatus: 'Not in your open Jira list' })
  })

  it('never marks a ticket done by the old status, started or not', async () => {
    const reopened = ticket({ sourceStatus: 'In Progress', jiraChange: { at: CHANGED, from: ['Closed'] } })
    const closed = listed({ status: 'Closed', statusCategory: 'done' })
    await real.upsert(reopened)
    expect(await sync([closed])).toEqual(reopened)
    const started = { ...reopened, sessionId: '11111111-1111-4111-8111-111111111111' }
    await real.upsert(started)
    expect(await sync([closed])).toEqual(started)
    // By a done status that is no old one it does what it always did.
    await real.upsert(reopened)
    expect(await sync([listed({ status: 'Released', statusCategory: 'done' })])).toMatchObject({ done: true, sourceStatus: 'Released' })
  })

  it('counts from the ticket as it is when it is written: the change can come between', async () => {
    const before = ticket({ sourceStatus: 'In Progress', updatedAt: 1, jiraChange: undefined })
    await real.upsert(before)
    for (const tickets of [[listed({ status: 'Triage' })], []]) {
      const store: TicketStore = {
        ...real,
        listAll: async () => {
          const all = await real.listAll()
          await real.upsert(ticket({ jiraChange: { at: CHANGED, from: ['In Progress', 'Triage'] } }))
          return all
        }
      }
      await applyJiraToStore(store, { tickets }, { now: () => CHANGED + 1 })
      expect((await real.get('ABC-1'))?.sourceStatus).toBe('In Review')
    }
  })

  describe('closes the mark of a change whose end nobody saw', () => {
    const open = { at: CHANGED, from: ['In Progress'], isOpen: true as const, tries: 2 }
    const lost = { at: CHANGED, from: ['In Progress'], isLost: true as const }
    const LATER = CHANGED + 10 * MIN

    it.each([['open', open], ['given up', lost]])('that is %s, with any status it has for the ticket, ten minutes later', async (_name, jiraChange) => {
      // The very status that the ticket has already: the change was not made, or not seen.
      for (const status of ['In Progress', 'In Review', 'Blocked']) {
        await real.upsert(ticket({ sourceStatus: 'In Progress', jiraChange }))
        const t = await sync([listed({ status })], LATER)
        expect(t.sourceStatus).toBe(status)
        expect(t.jiraChange).toBeUndefined()
      }
    })

    it('tells the window once, and counts it as no change of the ticket', async () => {
      const before = ticket({ sourceStatus: 'In Progress', jiraChange: open })
      await real.upsert(before)
      const told: Ticket[] = []
      const answer = await applyJiraToStore(real, { tickets: [listed()] }, { now: () => LATER, onTicketChanged: (t) => told.push(t) })
      expect(told).toEqual([{ ...before, jiraChange: undefined }])
      expect(answer).toBe('Synced 1 Jira tickets: 0 new, 0 updated, 0 not in your open list.')
    })

    it('not sooner, as it can be older than the change, and not by not having the ticket', async () => {
      const before = ticket({ sourceStatus: 'In Progress', jiraChange: open })
      await real.upsert(before)
      expect(await sync([listed()], LATER - 1)).toEqual(before)
      expect((await sync([], LATER)).jiraChange).toEqual(open)
    })

    it('not while a manual ticket of that key keeps the status from being written: the old one would stand there as known', async () => {
      const before = ticket({ sourceStatus: 'In Progress', jiraChange: open })
      await real.upsert(before)
      await real.upsert(ticket({ id: 'mine', source: 'manual', title: 'My own', url: undefined, sourceStatus: undefined, jiraChange: undefined }))
      expect(await sync([listed({ status: 'In Review' })], LATER)).toEqual(before)
      // The very status that it has is an answer all the same.
      expect(await sync([listed({ status: ' In  Progress' })], LATER)).toEqual({ ...before, jiraChange: undefined })
    })

    it('that a started ticket says it is done in Jira is the status it is given, whatever the list calls it', async () => {
      await real.upsert(ticket({ sessionId: '11111111-1111-4111-8111-111111111111', sourceStatus: 'Done in Jira', jiraChange: open }))
      const t = await sync([listed({ status: 'Released', statusCategory: 'done' })], LATER)
      expect([t.sourceStatus, t.done, t.jiraChange]).toEqual(['Done in Jira', false, undefined])
    })

    it('one ticket whose file cannot be used does not keep it from the others', async () => {
      await real.upsert(ticket({ sourceStatus: 'In Progress', jiraChange: open }))
      await real.upsert(ticket({ id: 'ABC-2', key: 'ABC-2', title: 'T ABC-2', url: 'https://x.atlassian.net/browse/ABC-2', sourceStatus: 'In Progress', jiraChange: open }))
      const store: TicketStore = { ...real, update: (id, fn) => (id === 'ABC-1' ? Promise.reject(new UnreadableFileError('tickets/ABC-1/ticket.json is damaged')) : real.update(id, fn)) }
      await applyJiraToStore(store, { tickets: [listed(), listed({ key: 'ABC-2', title: 'T ABC-2', url: 'https://x.atlassian.net/browse/ABC-2' })] }, { now: () => LATER })
      expect((await real.get('ABC-1'))?.jiraChange).toEqual(open)
      expect((await real.get('ABC-2'))?.jiraChange).toBeUndefined()
    })
  })

  it('leaves a ticket without such a change as it always was', async () => {
    await real.upsert(ticket({ jiraChange: undefined }))
    expect((await sync([listed()])).sourceStatus).toBe('In Progress')
  })
})
