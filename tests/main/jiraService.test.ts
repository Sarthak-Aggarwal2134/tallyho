import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { jiraStatusShort } from '@shared/jira'
import { defaultSettings } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import { applyJiraToStore } from '../../src/main/jira/applySync'
import { createJiraService, type JiraService } from '../../src/main/jira/jiraService'
import { createTicketStore, UnreadableFileError, type TicketStore } from '../../src/main/store/ticketStore'
import { DONE_IN_JIRA, NOT_IN_JIRA_LIST } from '../../src/main/watcher/inbox'
import type { Presence } from '../../src/main/watcher/presence'

const creds = { site: 'https://team.atlassian.net', email: 'me@example.com', token: 'tok-SECRET' }
const jsonRes = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status })
const issue = (key: string, cat = 'indeterminate', name = 'In Progress') => ({
  key,
  fields: { summary: `T ${key}`, status: { name, statusCategory: { key: cat } }, priority: { name: 'High' }, updated: '2026-12-21T10:00:00Z' }
})

let root: string
let store: TicketStore
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'td-jsvc-'))
  store = createTicketStore(root)
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

const jiraTicket = (key: string, over: Partial<Ticket> = {}): Ticket => ({ id: key, source: 'jira', key, title: key, createdAt: 1, updatedAt: 1, done: false, ...over })

describe('the shared apply path with API-sourced lists (R15 and the carry rule)', () => {
  const hooks = { now: () => 50 }

  it('creates tickets without a repoPath and keeps a started ticket repo, worktree and session', async () => {
    await store.upsert(jiraTicket('SHOP-1', { repoPath: '/repos/a', worktreePath: '/repos/a/wt', branch: 'b', sessionId: '33333333-3333-4333-8333-333333333333' }))
    const { searchIssues } = await import('../../src/main/jira/jiraCloud')
    const fetchImpl = vi.fn().mockResolvedValue(jsonRes({ issues: [issue('SHOP-1'), issue('SHOP-2', 'new', 'To Do')], isLast: true }))
    const { tickets, complete } = await searchIssues(creds, 'x', fetchImpl)
    await applyJiraToStore(store, { tickets, complete }, hooks)
    expect(await store.get('SHOP-1')).toMatchObject({ repoPath: '/repos/a', worktreePath: '/repos/a/wt', branch: 'b', sessionId: '33333333-3333-4333-8333-333333333333', sourceStatus: 'In Progress' })
    const added = await store.get('SHOP-2')
    expect(added).toMatchObject({ source: 'jira', sourceStatus: 'To Do', done: false })
    expect(added).not.toHaveProperty('repoPath')
  })

  it('never marks a missing ticket done (it is flagged), and marks done only on the done category', async () => {
    await store.upsert(jiraTicket('SHOP-1'))
    await store.upsert(jiraTicket('SHOP-2'))
    const { searchIssues } = await import('../../src/main/jira/jiraCloud')
    const fetchImpl = vi.fn().mockResolvedValue(jsonRes({ issues: [issue('SHOP-3', 'done', 'Closed')], isLast: true }))
    const r = await searchIssues(creds, 'x', fetchImpl)
    await applyJiraToStore(store, r, hooks)
    expect(await store.get('SHOP-1')).toMatchObject({ done: false, sourceStatus: 'Not in your open Jira list' })
    expect((await store.get('SHOP-2'))?.done).toBe(false)
    expect(await store.get('SHOP-3')).toBeUndefined()

    const done = await searchIssues(creds, 'x', vi.fn().mockResolvedValue(jsonRes({ issues: [issue('SHOP-1', 'done', 'Done')], isLast: true })))
    await applyJiraToStore(store, done, hooks)
    expect((await store.get('SHOP-1'))?.done).toBe(true)
  })

  it('a teammate closing the issue never closes a ticket the user started (I5)', async () => {
    await store.upsert(jiraTicket('SHOP-1', { sessionId: '33333333-3333-4333-8333-333333333333', worktreePath: '/repos/a/wt' }))
    await store.upsert(jiraTicket('SHOP-2'))
    const { searchIssues } = await import('../../src/main/jira/jiraCloud')
    const r = await searchIssues(creds, 'x', vi.fn().mockResolvedValue(jsonRes({ issues: [issue('SHOP-1', 'done', 'Done'), issue('SHOP-2', 'done', 'Done')], isLast: true })))
    await applyJiraToStore(store, r, { ...hooks, isRunning: (id) => id === 'SHOP-2' })
    expect(await store.get('SHOP-1')).toMatchObject({ done: false, sourceStatus: 'Done in Jira', sessionId: '33333333-3333-4333-8333-333333333333' })
    expect(await store.get('SHOP-2')).toMatchObject({ done: false, sourceStatus: 'Done in Jira' })
  })

  it('a stored ticket gains its time by an update that keeps everything else, and the same list again writes nothing', async () => {
    const started = { ...jiraTicket('SHOP-1', { title: 'T SHOP-1', url: 'https://team.atlassian.net/browse/SHOP-1', sourceStatus: 'In Progress', branch: 'b', updatedAt: 7 }), snoozedUntil: 99 }
    await store.upsert(started)
    const upsert = vi.spyOn(store, 'upsert')
    const update = vi.spyOn(store, 'update')
    const { searchIssues } = await import('../../src/main/jira/jiraCloud')
    const created = '2023-11-14T22:13:20.000+0000'
    const one = { ...issue('SHOP-1'), fields: { ...issue('SHOP-1').fields, created } }
    const { tickets } = await searchIssues(creds, 'x', vi.fn().mockResolvedValue(jsonRes({ issues: [one], isLast: true })))
    const later = { now: () => 1_700_000_100_000 }
    expect(await applyJiraToStore(store, { tickets }, later)).toBe('Synced 1 Jira tickets: 0 new, 1 updated, 0 not in your open list.')
    expect(await store.get('SHOP-1')).toEqual({ ...started, sourceTime: { at: 1_700_000_000_000, kind: 'created' } })
    await applyJiraToStore(store, { tickets }, later)
    expect(update).toHaveBeenCalledTimes(1)
    expect(upsert).not.toHaveBeenCalled()
  })

  it('an issue that cannot be read leaves its ticket as it is, and flags no other as missing', async () => {
    const left = [jiraTicket('SHOP-2', { sourceStatus: 'To Do' }), jiraTicket('SHOP-3', { sourceStatus: 'To Do' })]
    for (const t of [jiraTicket('SHOP-1'), ...left]) await store.upsert(t)
    const { searchIssues } = await import('../../src/main/jira/jiraCloud')
    const odd = { key: 'SHOP-2', fields: { ...issue('SHOP-2').fields, status: 'Closed' } }
    const { tickets, complete } = await searchIssues(creds, 'x', vi.fn().mockResolvedValue(jsonRes({ issues: [issue('SHOP-1'), odd], isLast: true })))
    await applyJiraToStore(store, { tickets, complete }, hooks)
    expect(await store.get('SHOP-1')).toMatchObject({ sourceStatus: 'In Progress' })
    expect([await store.get('SHOP-2'), await store.get('SHOP-3')]).toEqual(left)
  })

  it('a truncated list (complete: false) flags nothing as missing', async () => {
    await store.upsert(jiraTicket('SHOP-1'))
    await applyJiraToStore(store, { tickets: [], complete: false }, hooks)
    expect(await store.get('SHOP-1')).not.toHaveProperty('sourceStatus')
  })
})

it('the window knows the words that the sync writes for a missing ticket, and shortens only those', () => {
  expect([NOT_IN_JIRA_LIST, DONE_IN_JIRA, 'In Review'].map(jiraStatusShort)).toEqual(['Not listed', DONE_IN_JIRA, 'In Review'])
})

describe('the Jira service', () => {
  let stored: typeof creds | null
  let online: boolean
  let idle: 'active' | 'idle' | 'locked' | 'unknown'
  let resume: (() => void) | undefined
  let timers: Array<{ fn: () => void; ms: number; cancelled: boolean }>
  let clock: number
  let applied: unknown[]
  let fetchImpl: ReturnType<typeof vi.fn>
  /** Set while settings.json cannot be read. */
  let settingsError: Error | undefined
  let svc: JiraService
  const presence: Presence = {
    isOnline: () => online,
    idleState: () => idle,
    onResume: (cb) => ((resume = cb), () => void (resume = undefined))
  }
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 20; i++) await Promise.resolve()
    await new Promise((r) => setTimeout(r, 5))
  }
  const fire = async (): Promise<void> => {
    const t = timers.filter((x) => !x.cancelled).at(-1)
    if (!t) throw new Error('no timer')
    t.cancelled = true
    t.fn()
    await flush()
  }

  beforeEach(() => {
    stored = creds
    online = true
    idle = 'active'
    resume = undefined
    timers = []
    clock = 1_000_000
    applied = []
    settingsError = undefined
    fetchImpl = vi.fn().mockImplementation(async () => jsonRes({ issues: [issue('SHOP-1')], isLast: true }))
    svc = createJiraService({
      storage: {
        load: async () => stored,
        save: async (c) => void (stored = c),
        clear: async () => void (stored = null)
      },
      settings: async () => {
        if (settingsError) throw settingsError
        return { ...defaultSettings, watcherIntervalMin: 5 }
      },
      presence,
      apply: async (input) => (applied.push(input), 'ok'),
      now: () => clock,
      setTimer: (fn, ms) => {
        const t = { fn, ms, cancelled: false }
        timers.push(t)
        return () => void (t.cancelled = true)
      },
      fetchImpl: fetchImpl as unknown as typeof fetch
    })
  })

  it('status carries site and email but never the token', async () => {
    const s = await svc.status()
    expect(s).toEqual({ configured: true, site: creds.site, email: creds.email })
    expect(JSON.stringify(s)).not.toContain('tok-SECRET')
  })

  it('is enabled (so the watcher skips Jira) only while a token is saved', async () => {
    expect(await svc.enabled()).toBe(true)
    await svc.clear()
    expect(await svc.enabled()).toBe(false)
    expect(await svc.status()).toEqual({ configured: false })
  })

  it('polls at the clamped watcher interval (15 minutes for a setting of 5) and records the sync time', async () => {
    svc.start()
    await flush()
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(applied).toHaveLength(1)
    expect((await svc.status()).lastSyncAt).toBe(clock)
    expect(timers.filter((t) => !t.cancelled).at(-1)?.ms).toBe(15 * 60_000)
    await fire()
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['offline', () => (online = false)],
    ['idle', () => (idle = 'idle')],
    ['locked', () => (idle = 'locked')],
    ['unknown', () => (idle = 'unknown')]
  ])('waits while the user is %s, and looks again in a minute', async (_n, away) => {
    away()
    svc.start()
    await flush()
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(timers.filter((t) => !t.cancelled).at(-1)?.ms).toBe(60_000)
  })

  it('does not poll without a token', async () => {
    stored = null
    svc.start()
    await flush()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('while settings.json cannot be read it asks Jira nothing, says why, and polls again once it can', async () => {
    settingsError = new UnreadableFileError('settings.json could not be read (EACCES)')
    svc.start()
    await flush()
    await fire()
    expect(await svc.syncNow()).toEqual({ ok: false, message: 'settings.json could not be read (EACCES), so nothing was changed in it.' })
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(timers.filter((t) => !t.cancelled).at(-1)?.ms).toBe(60_000)
    settingsError = undefined
    await fire()
    expect(applied).toHaveLength(1)
  })

  describe('issues that could not be read', () => {
    const page = (odd: number): Response => jsonRes({ issues: [issue('SHOP-1'), ...Array.from({ length: odd }, (_, n) => ({ key: `SHOP-${n + 2}`, fields: 'odd' }))], isLast: true })

    it('are counted in the status by every sync, the poll too, until all can be read', async () => {
      const seen: Array<number | undefined> = []
      svc.onStatus((s) => seen.push(s.unreadable))
      fetchImpl.mockResolvedValueOnce(page(1))
      svc.start()
      await flush()
      expect(await svc.status()).toMatchObject({ lastSyncAt: clock, unreadable: 1 })
      fetchImpl.mockResolvedValueOnce(page(3))
      await svc.syncNow()
      expect((await svc.status()).unreadable).toBe(3)
      await fire()
      expect(await svc.status()).not.toHaveProperty('unreadable')
      expect(seen).toEqual([1, 3, undefined])
    })

    it('stay counted through a failed sync, as the time of the last good one does, and go with the token', async () => {
      fetchImpl.mockResolvedValueOnce(page(2))
      await svc.syncNow()
      fetchImpl.mockResolvedValueOnce(jsonRes({}, 500))
      expect(await svc.syncNow()).toMatchObject({ ok: false })
      expect(await svc.status()).toMatchObject({ unreadable: 2, error: expect.any(String) })
      await svc.clear()
      expect(await svc.status()).toEqual({ configured: false })
      // Another token has not read anything yet.
      fetchImpl.mockImplementation(() => new Promise(() => undefined))
      await svc.save(creds)
      expect(await svc.status()).not.toHaveProperty('unreadable')
    })
  })

  it('Sync now reads whether or not the user is active', async () => {
    idle = 'idle'
    expect(await svc.syncNow()).toMatchObject({ ok: true })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('keeps a failure as the status error, keeps the last good time, and clears it on the next good sync', async () => {
    await svc.syncNow()
    const good = clock
    clock += 60_000
    fetchImpl.mockResolvedValueOnce(jsonRes({}, 401))
    expect(await svc.syncNow()).toEqual({ ok: false, message: 'Jira rejected the token' })
    expect(await svc.status()).toMatchObject({ lastSyncAt: good, error: 'Jira rejected the token' })
    expect(applied).toHaveLength(1)
    await svc.syncNow()
    expect((await svc.status()).error).toBeUndefined()
  })

  it('save() does not join a stale in-flight sync: the new credentials get their own read', async () => {
    let release: (r: Response) => void = () => undefined
    fetchImpl.mockImplementationOnce(() => new Promise<Response>((r) => (release = r)))
    const first = svc.syncNow()
    await flush()
    const fresh = { site: 'https://new.atlassian.net', email: 'new@example.com', token: 'tok-NEW' }
    await svc.save(fresh)
    release(jsonRes({ issues: [issue('OLD-1')], isLast: true }))
    await first
    await flush()
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    const [url, init] = fetchImpl.mock.calls[1] as [string, RequestInit]
    expect(url.startsWith('https://new.atlassian.net/')).toBe(true)
    expect((init.headers as Record<string, string>)['Authorization']).toBe(`Basic ${Buffer.from('new@example.com:tok-NEW').toString('base64')}`)
    // the old credentials' result was dropped
    expect(applied).toHaveLength(1)
    expect(JSON.stringify(applied[0])).not.toContain('OLD-1')
  })

  it.each([
    [1, 'ok 1 issue could not be read.'],
    [3, 'ok 3 issues could not be read.']
  ])('says at the end that %i could not be read, and syncs the rest as a partial list', async (n, message) => {
    fetchImpl.mockImplementation(async () => jsonRes({ issues: [issue('SHOP-1'), ...Array.from({ length: n }, () => ({ key: 'SHOP-2' }))], isLast: true }))
    expect(await svc.syncNow()).toEqual({ ok: true, message })
    expect(applied).toEqual([{ tickets: [expect.objectContaining({ key: 'SHOP-1' })], complete: false }])
    expect((await svc.status()).error).toBeUndefined()
  })

  it('fails when no issue can be read', async () => {
    fetchImpl.mockImplementation(async () => jsonRes({ issues: [{ key: 'SHOP-1' }], isLast: true }))
    expect(await svc.syncNow()).toEqual({ ok: false, message: "Jira's answer wasn't what we expected" })
    expect(applied).toEqual([])
  })

  describe('when each ticket was assigned to me', () => {
    const CREATED = '2026-12-01T00:00:00.000Z'
    const ASSIGNED = '2026-12-19T14:02:00.000Z'
    /** What Jira holds: the issues of the search, and when each was assigned to me. */
    let found: Array<{ key: string; updated: string; assigned?: string }>
    let changelog: () => Response | Promise<Response>
    let me: () => Response
    const paths = (): string[] => fetchImpl.mock.calls.map(([url]) => new URL(url as string).pathname.split('/').at(-1)!)
    const askedFor = (): string[][] =>
      fetchImpl.mock.calls.filter(([url]) => String(url).endsWith('bulkfetch')).map(([, init]) => (JSON.parse((init as RequestInit).body as string) as { issueIdsOrKeys: string[] }).issueIdsOrKeys)
    /** The sync that comes by itself. "Sync now" is another one: it asks again what Jira refused. */
    let polls = 0
    const poll = async (): Promise<void> => {
      if (polls++ > 0) return fire()
      svc.start()
      await flush()
    }
    const times = (n = -1): unknown[] => (applied.at(n) as { tickets: Array<{ created?: string; assigned?: string }> }).tickets.map((t) => t.assigned ?? t.created)

    beforeEach(() => {
      polls = 0
      found = [
        { key: 'A-1', updated: 'u1', assigned: ASSIGNED },
        { key: 'A-2', updated: 'u1' }
      ]
      me = () => jsonRes({ displayName: 'Sam Doe', accountId: 'acc-me' })
      changelog = () =>
        jsonRes({
          issueChangeLogs: found.flatMap((f) => (f.assigned ? [{ issueId: `id-${f.key}`, changeHistories: [{ created: f.assigned, items: [{ fieldId: 'assignee', to: 'acc-me' }] }] }] : []))
        })
      fetchImpl.mockImplementation(async (url: string) => {
        if (url.endsWith('/changelog/bulkfetch')) return changelog()
        if (new URL(url).pathname.endsWith('/myself')) return me()
        const issues = found.map((f) => ({ id: `id-${f.key}`, key: f.key, fields: { ...issue(f.key).fields, updated: f.updated, created: CREATED } }))
        return jsonRes({ issues, isLast: true })
      })
    })

    it('goes with the list; a ticket never assigned since it was created has only that time', async () => {
      expect(await svc.syncNow()).toEqual({ ok: true, message: 'ok' })
      expect(times()).toEqual([ASSIGNED, CREATED])
      expect(paths()).toEqual(['jql', 'myself', 'bulkfetch'])
      expect(askedFor()).toEqual([['A-1', 'A-2']])
    })

    it('is asked once: a sync where nothing changed makes no extra request, and still sends the times', async () => {
      await svc.syncNow()
      await svc.syncNow()
      expect(paths()).toEqual(['jql', 'myself', 'bulkfetch', 'jql'])
      expect(times()).toEqual([ASSIGNED, CREATED])
    })

    it('is asked again for the tickets that changed or are new, in one request, without asking who I am', async () => {
      await svc.syncNow()
      const again = '2026-12-21T08:00:00.000Z'
      found = [found[0]!, { key: 'A-2', updated: 'u2', assigned: again }, { key: 'A-3', updated: 'u1' }]
      await svc.syncNow()
      expect(paths().slice(3)).toEqual(['jql', 'bulkfetch'])
      expect(askedFor()[1]).toEqual(['A-2', 'A-3'])
      expect(times()).toEqual([ASSIGNED, again, CREATED])
    })

    it('asks nothing when the list is empty', async () => {
      found = []
      await svc.syncNow()
      expect(paths()).toEqual(['jql'])
    })

    const endless = () => jsonRes({ issueChangeLogs: [], nextPageToken: 'more' })
    it.each([
      ['403', () => jsonRes({}, 403), 1],
      ['404', () => jsonRes({}, 404), 1],
      ['more than 10 pages', endless, 10]
    ])('%s will be the same next time: it is not asked again until an issue changes', async (_name, refuse, requests) => {
      const good = changelog
      changelog = refuse
      expect(await svc.syncNow()).toEqual({ ok: true, message: 'ok' })
      expect(times()).toEqual([CREATED, CREATED])
      expect((await svc.status()).error).toBeUndefined()
      expect(askedFor()).toHaveLength(requests)
      await poll()
      expect(paths().at(-1)).toBe('jql')
      expect(askedFor()).toHaveLength(requests)
      changelog = good
      found[0]!.updated = 'u2'
      await poll()
      expect(askedFor().at(-1)).toEqual(['A-1'])
      expect(times()).toEqual([ASSIGNED, CREATED])
    })

    it('"Sync now" forgets a refusal: a permission given later works at once', async () => {
      const good = changelog
      changelog = () => jsonRes({}, 403)
      await svc.syncNow()
      changelog = good
      await svc.syncNow()
      expect(askedFor().at(-1)).toEqual(['A-1', 'A-2'])
      expect(times()).toEqual([ASSIGNED, CREATED])
      // What was answered is not asked again.
      await svc.syncNow()
      expect(paths().at(-1)).toBe('jql')
    })

    it('"Sync now" that is refused again asks once more, and keeps the times that are known', async () => {
      await svc.syncNow()
      changelog = () => jsonRes({}, 403)
      found[0]!.updated = 'u2'
      await svc.syncNow()
      await svc.syncNow()
      expect(askedFor().slice(1)).toEqual([['A-1'], ['A-1']])
      expect(times()).toEqual([ASSIGNED, CREATED])
    })

    it('a refusal does not take away a time that is known', async () => {
      await svc.syncNow()
      changelog = () => jsonRes({}, 403)
      found[0]!.updated = 'u2'
      await svc.syncNow()
      await poll()
      expect(askedFor()).toHaveLength(2)
      expect(times()).toEqual([ASSIGNED, CREATED])
    })

    it('the same when Jira refuses to say who I am', async () => {
      me = () => jsonRes({}, 403)
      await svc.syncNow()
      await poll()
      expect(paths()).toEqual(['jql', 'myself', 'jql'])
    })

    it.each([
      ['401', () => jsonRes({}, 401)],
      ['429', () => jsonRes({}, 429)],
      ['500', () => jsonRes({}, 500)],
      ['odd JSON', () => jsonRes({ nope: 1 })],
      ['a network error', () => Promise.reject(new Error('getaddrinfo tok-SECRET'))]
    ])('%s: the sync still succeeds with the created times, without an error, and asks again next time', async (_name, bad) => {
      const good = changelog
      changelog = bad
      expect(await svc.syncNow()).toEqual({ ok: true, message: 'ok' })
      expect(times()).toEqual([CREATED, CREATED])
      expect((await svc.status()).error).toBeUndefined()
      changelog = good
      await svc.syncNow()
      expect(times()).toEqual([ASSIGNED, CREATED])
    })

    it('the same when Jira does not say who I am', async () => {
      me = () => jsonRes({}, 500)
      expect(await svc.syncNow()).toEqual({ ok: true, message: 'ok' })
      me = () => jsonRes({ displayName: 'Sam Doe' })
      await svc.syncNow()
      expect(times()).toEqual([CREATED, CREATED])
      expect(askedFor()).toEqual([])
      expect((await svc.status()).error).toBeUndefined()
    })

    it('new credentials start over: who I am is asked again, and nothing of the old account is used', async () => {
      await svc.syncNow()
      me = () => jsonRes({ displayName: 'Other', accountId: 'acc-other' })
      await svc.save({ ...creds, email: 'other@example.com' })
      await flush()
      expect(paths().slice(3)).toEqual(['jql', 'myself', 'bulkfetch'])
      expect(times()).toEqual([CREATED, CREATED])
    })

    it('a list read with credentials that were replaced meanwhile is dropped, also at this step', async () => {
      let release: (r: Response) => void = () => undefined
      changelog = () => new Promise<Response>((r) => (release = r))
      const first = svc.syncNow()
      await flush()
      expect(paths()).toEqual(['jql', 'myself', 'bulkfetch'])
      await svc.clear()
      release(jsonRes({ issueChangeLogs: [] }))
      expect(await first).toEqual({ ok: false, message: 'Jira settings changed' })
      expect(applied).toEqual([])
    })
  })

  it('tells listeners when the status changes', async () => {
    const seen: unknown[] = []
    svc.onStatus((s) => seen.push(s))
    await svc.syncNow()
    expect(seen.at(-1)).toMatchObject({ configured: true, lastSyncAt: clock })
  })

  it('save keeps the token and starts a first read; clear forgets it', async () => {
    stored = null
    const fresh = { ...creds, email: 'other@example.com' }
    await svc.save(fresh)
    await flush()
    expect(stored).toEqual(fresh)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(await svc.status()).toMatchObject({ configured: true, email: 'other@example.com' })
    await svc.clear()
    expect(stored).toBeNull()
  })

  it('test() says who the token belongs to, or why it failed', async () => {
    fetchImpl.mockResolvedValueOnce(jsonRes({ displayName: 'Sam Doe' }))
    expect(await svc.test()).toEqual({ ok: true, message: 'Connected as Sam Doe' })
    fetchImpl.mockResolvedValueOnce(jsonRes({}, 403))
    expect(await svc.test()).toEqual({ ok: false, message: 'Jira rejected the token' })
  })

  it('describe() returns plain text, or null when Jira cannot be read', async () => {
    fetchImpl.mockResolvedValueOnce(jsonRes({ fields: { description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Do it' }] }] } } }))
    const issue = { site: 'team.atlassian.net', key: 'SHOP-1' }
    expect(await svc.describe(issue)).toBe('Do it')
    fetchImpl.mockResolvedValueOnce(jsonRes({}, 500))
    expect(await svc.describe(issue)).toBeNull()
  })

  it('describe() asks nobody for an issue on another site than the one the token is for: the same key is another issue there', async () => {
    fetchImpl.mockResolvedValue(jsonRes({ fields: { description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Of another issue' }] }] } } }))
    expect(await svc.describe({ site: 'other.atlassian.net', key: 'SHOP-1' })).toBeNull()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('reads again on wake only when a poll was due', async () => {
    svc.start()
    await flush()
    resume?.()
    await flush()
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    clock += 16 * 60_000
    resume?.()
    await flush()
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('stop() cancels the timer and the wake hook', async () => {
    svc.start()
    await flush()
    svc.stop()
    expect(timers.every((t) => t.cancelled)).toBe(true)
    expect(resume).toBeUndefined()
  })
})
