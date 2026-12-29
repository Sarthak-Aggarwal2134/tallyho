import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LIST_KEEPS_MS, NO_MOVES, NO_ROUTE, NOT_FOUND_OUT, OUT_OF_DATE, type JiraMove } from '@shared/jiraMoves'
import type { Ticket } from '@shared/ticket'
import { JiraError, UnsureChangeError } from '../../src/main/jira/jiraCloud'
import { applyJiraToStore } from '../../src/main/jira/applySync'
import { createJiraMoves, issueOf, type ClaudeWay, type JiraMoveService, type MoveSent } from '../../src/main/jira/jiraMoves'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'

const NOW = 5000
const creds = { site: 'https://team.atlassian.net', email: 'me@example.com', token: 'tok-SECRET' }
const jiraTicket = (over: Partial<Ticket> = {}): Ticket => ({
  id: 'PAY-7',
  source: 'jira',
  key: 'PAY-7',
  title: 'Refunds fail',
  url: 'https://team.atlassian.net/browse/PAY-7',
  sourceStatus: 'In Progress',
  createdAt: 1,
  updatedAt: 1,
  done: false,
  ...over
})

/** A Jira with one issue: it makes a move when asked, and says where the issue stands. */
function fakeJira() {
  const jira = {
    status: 'In Progress',
    transitions: [
      { id: '31', name: 'Ask for review', to: { name: 'In Review', statusCategory: { key: 'indeterminate' } }, fields: {} },
      { id: '41', name: 'Close', to: { name: 'Done', statusCategory: { key: 'done' } }, fields: {} },
      { id: '51', name: 'Reject', to: { name: 'Rejected', statusCategory: { key: 'done' } }, fields: { resolution: { required: true } } }
    ] as unknown[],
    /** What the POST does before it answers. */
    onMove: (id: string): Response => {
      jira.status = (jira.transitions as Array<{ id: string; to: { name: string } }>).find((t) => t.id === id)!.to.name
      return new Response(null, { status: 204 })
    },
    onRead: undefined as undefined | (() => Response),
    calls: [] as string[],
    fetch: vi.fn(async (url: string, init: RequestInit): Promise<Response> => {
      const u = new URL(url)
      jira.calls.push(`${init.method} ${u.host}${u.pathname.replace('/rest/api/3', '')}`)
      if (init.method === 'POST') return jira.onMove((JSON.parse(init.body as string) as { transition: { id: string } }).transition.id)
      if (u.pathname.endsWith('/transitions')) return Response.json({ transitions: jira.transitions })
      return jira.onRead?.() ?? Response.json({ key: 'PAY-7', fields: { status: { name: jira.status } } })
    })
  }
  return jira
}

let root: string
let store: TicketStore
let jira: ReturnType<typeof fakeJira>
let saved: typeof creds | null
let online: boolean
let claude: { [K in keyof ClaudeWay]: ReturnType<typeof vi.fn<ClaudeWay[K]>> }
let changed: Ticket[]
let clock: number
let moves: JiraMoveService

const MOVES: JiraMove[] = [
  { id: '31', name: 'Ask for review', to: 'In Review', category: 'in-progress', needsFields: false },
  { id: '41', name: 'Close', to: 'Done', category: 'done', needsFields: false },
  { id: '51', name: 'Reject', to: 'Rejected', category: 'done', needsFields: true }
]
const posts = (): string[] => jira.calls.filter((c) => c.startsWith('POST'))

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'td-moves-'))
  store = createTicketStore(root)
  await store.upsert(jiraTicket())
  jira = fakeJira()
  saved = creds
  online = true
  changed = []
  clock = NOW
  claude = {
    problem: vi.fn(async () => undefined),
    read: vi.fn(async () => ({ status: 'In Progress', moves: MOVES })),
    move: vi.fn(async () => ({ how: 'answered', said: '{"success":true}', isError: false, status: 'In Review' })),
    status: vi.fn(async () => 'In Review'),
    stop: vi.fn()
  }
  moves = service()
})
/** The service as a start of the app makes it: it knows only what is on the disk. */
const service = (): JiraMoveService =>
  createJiraMoves({
    store,
    credentials: async () => saved,
    claude,
    isOnline: () => online,
    now: () => clock,
    onTicketChanged: (t) => void changed.push(t),
    fetchImpl: jira.fetch as unknown as typeof fetch
  })
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

describe('which issue a ticket is', () => {
  it('is said by its key and its own address, which have to agree', () => {
    expect(issueOf(jiraTicket())).toEqual({ site: 'team.atlassian.net', key: 'PAY-7' })
    expect(issueOf(jiraTicket({ url: 'https://TEAM.atlassian.net/browse/PAY-7' }))).toEqual({ site: 'team.atlassian.net', key: 'PAY-7' })
  })

  it.each<[string, Partial<Ticket>]>([
    ['a Slack ticket', { source: 'slack' }],
    ['a manual ticket with a Jira key', { source: 'manual' }],
    ['no address', { url: undefined }],
    ['the address of another issue', { url: 'https://team.atlassian.net/browse/PAY-8' }],
    ['an address that is no issue', { url: 'https://team.atlassian.net/jira/projects' }],
    ['more path behind the key', { url: 'https://team.atlassian.net/browse/PAY-7/x' }],
    ['another host', { url: 'https://team.example.com/browse/PAY-7' }],
    ['a host that looks like Jira', { url: 'https://team.atlassian.net.evil.example/browse/PAY-7' }],
    ['a deeper host', { url: 'https://a.team.atlassian.net/browse/PAY-7' }],
    ['no TLS', { url: 'http://team.atlassian.net/browse/PAY-7' }],
    ['another port', { url: 'https://team.atlassian.net:8443/browse/PAY-7' }],
    ['no URL', { url: 'PAY-7' }],
    ['a key in small letters', { key: 'pay-7', url: 'https://team.atlassian.net/browse/pay-7' }],
    ['a key with more in it', { key: 'PAY-7 now', url: 'https://team.atlassian.net/browse/PAY-7%20now' }]
  ])('is unknown for %s', (_name, over) => {
    expect(issueOf(jiraTicket(over))).toBeUndefined()
  })
})

describe('the way to Jira', () => {
  const NO_CONNECTOR = async (): Promise<string> => NO_ROUTE

  it('is the token when there is one, and says so without asking Jira anything', async () => {
    expect(await moves.route('PAY-7')).toEqual({ ok: true, via: 'api' })
    expect(jira.fetch).not.toHaveBeenCalled()
    expect(claude.problem).not.toHaveBeenCalled()
  })

  it('is Claude Code without a token, and none when that cannot either', async () => {
    saved = null
    expect(await moves.route('PAY-7')).toEqual({ ok: true, via: 'claude' })
    claude.problem.mockImplementation(NO_CONNECTOR)
    expect(await moves.route('PAY-7')).toEqual({ ok: false, reason: 'Add a Jira token in Settings, or the Jira connector in Claude Code' })
    expect(await moves.moves('PAY-7')).toEqual({ ok: false, reason: 'Add a Jira token in Settings, or the Jira connector in Claude Code' })
    expect(claude.read).not.toHaveBeenCalled()
  })

  it('is never Claude Code with a token, also after Jira refused it', async () => {
    jira.fetch.mockImplementation(async () => Response.json({}, { status: 401 }))
    expect(await moves.moves('PAY-7')).toEqual({ ok: false, reason: 'Jira rejected the token' })
    expect(await moves.move('PAY-7', '31')).toMatchObject({ ok: false })
    expect(claude.read).not.toHaveBeenCalled()
    expect(claude.move).not.toHaveBeenCalled()
  })

  it('is not the token when that is for another site: the same key is another issue there', async () => {
    saved = { ...creds, site: 'https://other.atlassian.net' }
    const reason = 'This ticket is on team.atlassian.net, and your Jira token is for other.atlassian.net. Change the status in Jira, or save a token for that site in Settings.'
    expect(await moves.route('PAY-7')).toEqual({ ok: false, reason })
    expect(await moves.moves('PAY-7')).toEqual({ ok: false, reason })
    expect(jira.fetch).not.toHaveBeenCalled()
    expect(claude.read).not.toHaveBeenCalled()
  })

  it('takes the site of the token as it was typed', async () => {
    saved = { ...creds, site: 'https://Team.Atlassian.net' }
    expect(await moves.route('PAY-7')).toEqual({ ok: true, via: 'api' })
  })

  it.each<[string, Partial<Ticket>, RegExp]>([
    ['a Slack ticket', { source: 'slack' }, /Only a Jira ticket/],
    ['a ticket without a usable address', { url: undefined }, /no Jira address/]
  ])('there is none for %s', async (_name, over, reason) => {
    await store.upsert(jiraTicket(over))
    for (const r of [await moves.route('PAY-7'), await moves.moves('PAY-7')]) expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(reason) as string })
  })

  it('there is none while the Mac is offline, nor for a ticket that is not there', async () => {
    online = false
    expect(await moves.route('PAY-7')).toMatchObject({ ok: false, reason: expect.stringContaining('offline') as string })
    online = true
    expect(await moves.route('nope')).toMatchObject({ ok: false })
  })

  it('a ticket file that cannot be read is a reason, and never an error', async () => {
    await writeFile(join(root, 'tickets', 'PAY-7', 'ticket.json'), '{')
    for (const r of [await moves.route('PAY-7'), await moves.moves('PAY-7'), await moves.move('PAY-7', '31')]) expect(r).toMatchObject({ ok: false })
    expect(await readFile(join(root, 'tickets', 'PAY-7', 'ticket.json'), 'utf8')).toBe('{')
  })
})

describe('the moves of a ticket', () => {
  it('come with the status Jira gives now, and the ticket takes that over', async () => {
    jira.status = 'Blocked'
    expect(await moves.moves('PAY-7')).toEqual({ ok: true, via: 'api', current: 'Blocked', moves: MOVES })
    expect(await store.get('PAY-7')).toMatchObject({ sourceStatus: 'Blocked', updatedAt: NOW, createdAt: 1, done: false })
    expect(changed.map((t) => t.sourceStatus)).toEqual(['Blocked'])
  })

  it('that say nothing new change nothing', async () => {
    await moves.moves('PAY-7')
    expect(await store.get('PAY-7')).toEqual(jiraTicket())
    expect(changed).toEqual([])
    expect(posts()).toEqual([])
  })

  it('go with the ticket as it is by then: a sync that came while they were read does not make them useless', async () => {
    const sync = (status: string): Promise<string> => applyJiraToStore(store, { tickets: [{ key: 'PAY-7', title: 'Refunds fail', status, url: jiraTicket().url!, updated: 'n' }] }, { now: () => clock })
    saved = null
    // The issue itself says what it did before, and the list of the sync was older.
    claude.read.mockImplementationOnce(async () => (await sync('Blocked'), { status: 'In Progress', moves: MOVES }))
    expect(await moves.moves('PAY-7')).toMatchObject({ ok: true, current: 'In Progress' })
    expect((await store.get('PAY-7'))?.sourceStatus).toBe('In Progress')
    expect(await moves.move('PAY-7', '31')).toMatchObject({ ok: true })
    // Without a status of its own the list goes with the one of the sync.
    claude.read.mockImplementationOnce(async () => (await sync('Blocked'), { moves: MOVES }))
    expect(await moves.moves('PAY-7')).toMatchObject({ ok: true, current: 'Blocked' })
    expect(await moves.move('PAY-7', '31')).not.toMatchObject({ reason: OUT_OF_DATE })
  })

  it('can be none, which is a reason', async () => {
    jira.transitions = []
    expect(await moves.moves('PAY-7')).toEqual({ ok: false, reason: 'Jira allows you no status change on this issue' })
    expect(NO_MOVES).toBe('Jira allows you no status change on this issue')
  })

  it('without the issue come with the status that is known', async () => {
    saved = null
    claude.read.mockResolvedValue({ moves: MOVES })
    expect(await moves.moves('PAY-7')).toMatchObject({ ok: true, via: 'claude', current: 'In Progress' })
  })

  it('are read once when asked for twice at the same time', async () => {
    const both = await Promise.all([moves.moves('PAY-7'), moves.moves('PAY-7')])
    expect(both[0]).toEqual(both[1])
    expect(jira.calls).toHaveLength(2)
  })

  it('an error that was not written for the user is not shown', async () => {
    jira.fetch.mockRejectedValue(new Error('tok-SECRET'))
    const r = await moves.moves('PAY-7')
    expect(r.ok).toBe(false)
    expect(JSON.stringify(r)).not.toContain('SECRET')
    saved = null
    claude.read.mockRejectedValue(new Error('ENOENT /secret/path'))
    expect(await moves.moves('PAY-7')).toEqual({ ok: false, reason: "The app couldn't read the status changes" })
  })
})

describe('a move', () => {
  beforeEach(async () => void (await moves.moves('PAY-7')))

  it('is sent once, and the ticket then has what Jira says', async () => {
    const r = await moves.move('PAY-7', '31')
    expect(r).toEqual({ ok: true, ticket: { ...jiraTicket(), sourceStatus: 'In Review', updatedAt: NOW, jiraChange: { at: NOW, from: ['In Progress'] } } })
    expect(posts()).toEqual(['POST team.atlassian.net/issue/PAY-7/transitions'])
    expect(jira.calls.at(-1)).toBe('GET team.atlassian.net/issue/PAY-7')
    // The mark that it is under way, and what came of it.
    expect(changed.map((t) => [t.sourceStatus, t.jiraChange?.isOpen])).toEqual([['In Progress', true], ['In Review', undefined]])
  })

  it('shows what Jira says afterwards, not what was asked for', async () => {
    jira.onMove = () => ((jira.status = 'Triage'), new Response(null, { status: 204 }))
    expect(await moves.move('PAY-7', '31')).toMatchObject({ ok: true, ticket: { sourceStatus: 'Triage' } })
  })

  it('that Jira took and did not make is no success', async () => {
    jira.onMove = () => new Response(null, { status: 204 })
    expect(await moves.move('PAY-7', '31')).toEqual({ ok: false, reason: 'Jira took the change, but still says In Progress', opensJira: true })
    expect((await store.get('PAY-7'))?.sourceStatus).toBe('In Progress')
  })

  it('to a done status never marks the ticket done, though it was never started', async () => {
    expect(await moves.move('PAY-7', '41')).toMatchObject({ ok: true, ticket: { sourceStatus: 'Done', done: false } })
    expect((await store.get('PAY-7'))?.done).toBe(false)
  })

  it('that Jira refused for a field it wants says so, and offers to open the issue', async () => {
    jira.onMove = () => Response.json({ errorMessages: [], errors: { resolution: 'Resolution is required.' } }, { status: 400 })
    expect(await moves.move('PAY-7', '31')).toEqual({ ok: false, reason: 'Jira needs more details for this change: Resolution is required.', opensJira: true })
    expect(await store.get('PAY-7')).toEqual(jiraTicket())
  })

  it('that Jira refused leaves the old status, with the reason', async () => {
    jira.onMove = () => Response.json({ errorMessages: ['You need to be the reviewer'] }, { status: 400 })
    expect(await moves.move('PAY-7', '31')).toEqual({ ok: false, reason: 'Jira refused the change: You need to be the reviewer' })
    expect(await store.get('PAY-7')).toEqual(jiraTicket())
    expect(posts()).toHaveLength(1)
  })

  it('without an answer is looked up, and never sent again', async () => {
    jira.onMove = () => { throw new TypeError('fetch failed') }
    expect(await moves.move('PAY-7', '31')).toEqual({ ok: false, reason: 'The change may have gone through. Jira says In Progress now. Look again in a moment.', opensJira: true })
    expect(posts()).toHaveLength(1)
    expect(jira.calls.at(-1)).toBe('GET team.atlassian.net/issue/PAY-7')
    // The list is used up: the next try begins with what Jira allows then.
    expect(await moves.move('PAY-7', '31')).toMatchObject({ ok: false, reason: OUT_OF_DATE })
    expect(posts()).toHaveLength(1)
  })

  it('without an answer that Jira made after all is what Jira says', async () => {
    jira.onMove = () => { jira.status = 'In Review'; throw new TypeError('fetch failed') }
    expect(await moves.move('PAY-7', '31')).toMatchObject({ ok: true, ticket: { sourceStatus: 'In Review' } })
  })

  it('without an answer whose issue cannot be read either says both', async () => {
    jira.onMove = () => { throw new TypeError('fetch failed') }
    jira.onRead = () => new Response(null, { status: 500 })
    expect(await moves.move('PAY-7', '31')).toEqual({ ok: false, reason: 'The change may have gone through. The app could not read the issue again: look in Jira.', opensJira: true })
  })

  it('that Jira took, whose issue cannot be read, claims nothing', async () => {
    jira.onRead = () => new Response(null, { status: 500 })
    expect(await moves.move('PAY-7', '31')).toEqual({ ok: false, reason: 'Jira took the change, but the app could not read the issue afterwards: look in Jira.', opensJira: true })
    expect((await store.get('PAY-7'))?.sourceStatus).toBe('In Progress')
  })

  it.each([
    ['one that is not in the list', '99'],
    ['the name of one', 'Close'],
    ['nothing', '']
  ])('is refused for %s', async (_name, id) => {
    expect(await moves.move('PAY-7', id)).toMatchObject({ ok: false })
    expect(posts()).toEqual([])
  })

  it('that needs more details is refused', async () => {
    expect(await moves.move('PAY-7', '51')).toEqual({ ok: false, reason: 'This change needs more details, which only Jira can take', opensJira: true })
    expect(posts()).toEqual([])
  })

  it('of a ticket whose list was never read is refused, also when another has one with that id', async () => {
    await store.upsert(jiraTicket({ id: 'PAY-8', key: 'PAY-8', url: 'https://team.atlassian.net/browse/PAY-8' }))
    expect(await moves.move('PAY-8', '31')).toMatchObject({ ok: false, reason: OUT_OF_DATE })
    expect(posts()).toEqual([])
  })

  it('goes only to the issue the list is of', async () => {
    await store.update('PAY-7', (t) => ({ ...t, key: 'PAY-9', url: 'https://team.atlassian.net/browse/PAY-9' }))
    expect(await moves.move('PAY-7', '31')).toMatchObject({ ok: false, reason: OUT_OF_DATE })
    expect(posts()).toEqual([])
  })

  it('goes only the way the list came: Claude Code has not shown its guard for this one', async () => {
    saved = null
    expect(await moves.move('PAY-7', '31')).toMatchObject({ ok: false, reason: OUT_OF_DATE })
    expect(claude.move).not.toHaveBeenCalled()
  })

  it('offline is refused, and nothing is sent', async () => {
    online = false
    expect(await moves.move('PAY-7', '31')).toMatchObject({ ok: false, reason: expect.stringContaining('offline') as string })
    expect(posts()).toEqual([])
  })

  it('while one runs, a second does nothing, and the list is not read', async () => {
    let answer: (r: Response) => void = () => undefined
    jira.fetch.mockImplementationOnce(() => new Promise<Response>((r) => (answer = r)))
    const first = moves.move('PAY-7', '31')
    await vi.waitFor(() => expect(jira.fetch).toHaveBeenCalledTimes(3))
    expect(await moves.move('PAY-7', '41')).toEqual({ ok: false, reason: 'Another change of this ticket is still running' })
    expect(await moves.moves('PAY-7')).toEqual({ ok: false, reason: 'Another change of this ticket is still running' })
    jira.status = 'In Review'
    answer(new Response(null, { status: 204 }))
    expect(await first).toMatchObject({ ok: true })
    expect(jira.fetch).toHaveBeenCalledTimes(4)
  })

  it('while one runs, whoever asks how the last one ended hears its end, and nothing is read for that', async () => {
    let answer: (r: Response) => void = () => undefined
    jira.fetch.mockImplementationOnce(() => new Promise<Response>((r) => (answer = r)))
    const first = moves.move('PAY-7', '31')
    await vi.waitFor(() => expect(jira.fetch).toHaveBeenCalledTimes(3))
    const asked = moves.check('PAY-7')
    jira.status = 'In Review'
    answer(new Response(null, { status: 204 }))
    expect(await asked).toEqual(await first)
    expect(await asked).toMatchObject({ ok: true, ticket: { sourceStatus: 'In Review' } })
    expect(jira.fetch).toHaveBeenCalledTimes(4)
  })

  it('two at once are one', async () => {
    const [a, b] = await Promise.all([moves.move('PAY-7', '31'), moves.move('PAY-7', '31')])
    expect([a.ok, b.ok]).toEqual([true, false])
    expect(posts()).toHaveLength(1)
  })

  it('that cannot be saved says what Jira says', async () => {
    const real = store.update
    const update = vi.spyOn(store, 'update').mockImplementationOnce(real).mockRejectedValue(new Error('EACCES /private/path'))
    expect(await moves.move('PAY-7', '31')).toEqual({ ok: false, reason: 'Jira says In Review now, but the app could not save that' })
    update.mockRestore()
    // The next start asks Jira again.
    expect((await store.get('PAY-7'))?.jiraChange?.isOpen).toBe(true)
  })

  it('that cannot be marked on the ticket first is not sent', async () => {
    const update = vi.spyOn(store, 'update').mockRejectedValue(new Error('EACCES /private/path'))
    expect(await moves.move('PAY-7', '31')).toEqual({ ok: false, reason: 'The app could not save the ticket, so nothing was sent to Jira' })
    update.mockRestore()
    expect(posts()).toEqual([])
  })
})

describe('a list gets old', () => {
  beforeEach(async () => void (await moves.moves('PAY-7')))

  it('after five minutes: nothing is sent for a change picked from it', async () => {
    clock = NOW + LIST_KEEPS_MS - 1
    const young = moves.move('PAY-7', '31')
    expect(await young).toMatchObject({ ok: true })
    await moves.moves('PAY-7')
    clock += LIST_KEEPS_MS
    expect(await moves.move('PAY-7', '41')).toEqual({ ok: false, reason: 'The list is out of date. Choose again.' })
    expect(posts()).toHaveLength(1)
  })

  it('at once when the clock was set back: how old it is cannot be known', async () => {
    clock = NOW - 60 * 60_000
    expect(await moves.move('PAY-7', '31')).toEqual({ ok: false, reason: OUT_OF_DATE })
    expect(posts()).toEqual([])
  })

  it('when the ticket has another status than the one it was read with', async () => {
    await applyJiraToStore(store, { tickets: [{ key: 'PAY-7', title: 'Refunds fail', status: 'Blocked', url: jiraTicket().url!, updated: 'n' }] }, { now: () => clock })
    expect(await moves.move('PAY-7', '31')).toEqual({ ok: false, reason: OUT_OF_DATE })
    expect(posts()).toEqual([])
    // A new one is good again.
    jira.status = 'Blocked'
    await moves.moves('PAY-7')
    expect(await moves.move('PAY-7', '31')).toMatchObject({ ok: true })
  })
})

describe('the mark of a change on its ticket', () => {
  const mark = async (): Promise<Ticket['jiraChange']> => (await store.get('PAY-7'))?.jiraChange
  beforeEach(async () => void (await moves.moves('PAY-7')))

  it('is saved before anything is sent: whatever ends the app then, the next start knows', async () => {
    let onDisk: unknown
    jira.onMove = () => new Response(null, { status: 204 })
    const send = jira.fetch.getMockImplementation()!
    jira.fetch.mockImplementation(async (url, init) => {
      if (init.method === 'POST') onDisk = JSON.parse(await readFile(join(root, 'tickets', 'PAY-7', 'ticket.json'), 'utf8'))
      return send(url, init)
    })
    await moves.move('PAY-7', '31')
    expect(onDisk).toMatchObject({ sourceStatus: 'In Progress', updatedAt: 1, jiraChange: { at: NOW, from: ['In Progress'], isOpen: true } })
  })

  it('is taken back when Jira surely changed nothing, to the one from before', async () => {
    await moves.move('PAY-7', '31')
    const confirmed = await mark()
    expect(confirmed).toEqual({ at: NOW, from: ['In Progress'] })
    await moves.moves('PAY-7')
    clock += 1000
    jira.onMove = () => Response.json({ errorMessages: ['no'] }, { status: 400 })
    await moves.move('PAY-7', '41')
    expect(await mark()).toEqual(confirmed)
    // The window has it too, or its chip would wait for an answer that came.
    expect(changed.at(-1)?.jiraChange).toEqual(confirmed)
  })

  it('is the one from before, with its time, when Jira was read and still says the same', async () => {
    await moves.move('PAY-7', '31')
    const confirmed = await mark()
    for (const move of [() => new Response(null, { status: 204 }), () => { throw new TypeError('fetch failed') }]) {
      await moves.moves('PAY-7')
      clock += 60_000
      jira.onMove = move
      await moves.move('PAY-7', '41')
      expect(await mark()).toEqual(confirmed)
    }
  })

  it('has the time at which Jira confirmed it, and never moves updatedAt by itself', async () => {
    jira.onMove = (id) => ((clock += 90_000), (jira.status = id === '31' ? 'In Review' : 'Done'), new Response(null, { status: 204 }))
    await moves.move('PAY-7', '31')
    expect(await store.get('PAY-7')).toMatchObject({ updatedAt: NOW + 90_000, jiraChange: { at: NOW + 90_000 } })
  })

  it('stays when nobody knows what came of it, and goes with the next read of the issue', async () => {
    jira.onMove = () => { throw new TypeError('fetch failed') }
    jira.onRead = () => new Response(null, { status: 500 })
    await moves.move('PAY-7', '31')
    expect(await mark()).toMatchObject({ isOpen: true })
    expect(changed.at(-1)?.jiraChange?.isOpen).toBe(true)
    jira.onRead = undefined
    await moves.moves('PAY-7')
    expect(await mark()).toBeUndefined()
  })

  it('knows every status that was replaced shortly before, and none of the words of the app', async () => {
    await moves.move('PAY-7', '31')
    await moves.moves('PAY-7')
    clock += 60_000
    await moves.move('PAY-7', '41')
    expect(await mark()).toEqual({ at: NOW + 60_000, from: ['In Progress', 'In Review'] })
    // Not for ever: what was replaced long ago is no concern.
    clock += 11 * 60_000
    jira.status = 'In Progress'
    await moves.moves('PAY-7')
    await store.update('PAY-7', (t) => ({ ...t, sourceStatus: 'Not in your open Jira list' }))
    jira.status = 'Not in your open Jira list'
    saved = null
    claude.read.mockResolvedValue({ moves: MOVES })
    await moves.moves('PAY-7')
    claude.move.mockResolvedValue({ how: 'unsure' })
    await moves.move('PAY-7', '31')
    expect(await mark()).toEqual({ at: clock, from: [], isOpen: true })
  })
})

describe('after a start of the app', () => {
  const open = { at: 1, from: ['In Progress'], isOpen: true as const }
  beforeEach(async () => void (await store.upsert(jiraTicket({ jiraChange: open }))))

  it('every ticket with an open mark is read, one after the other, and no other', async () => {
    await store.upsert(jiraTicket({ id: 'PAY-8', key: 'PAY-8', url: 'https://team.atlassian.net/browse/PAY-8', jiraChange: { at: 1, from: ['x'] } }))
    await store.upsert(jiraTicket({ id: 'PAY-9', key: 'PAY-9', url: 'https://team.atlassian.net/browse/PAY-9', jiraChange: open }))
    saved = null
    let running = 0
    let most = 0
    claude.status.mockImplementation(async () => {
      most = Math.max(most, ++running)
      await new Promise((r) => setTimeout(r, 5))
      running--
      return 'In Review'
    })
    await moves.checkOpen()
    expect(claude.status.mock.calls.map(([issue]) => issue.key).sort()).toEqual(['PAY-7', 'PAY-9'])
    expect(most).toBe(1)
    expect(await store.get('PAY-7')).toMatchObject({ sourceStatus: 'In Review', jiraChange: { at: NOW, from: ['In Progress'] } })
    expect((await store.get('PAY-7'))?.jiraChange).not.toHaveProperty('isOpen')
    expect([claude.move, claude.read].map((f) => f.mock.calls.length)).toEqual([0, 0])
    expect(posts()).toEqual([])
  })

  it('one that Jira did not change loses its mark, and nothing else', async () => {
    expect(await moves.check('PAY-7')).toMatchObject({ ok: true, ticket: { sourceStatus: 'In Progress', updatedAt: 1 } })
    expect(await store.get('PAY-7')).toEqual(jiraTicket())
    expect(changed).toHaveLength(1)
    expect(jira.calls).toEqual(['GET team.atlassian.net/issue/PAY-7'])
  })

  it('one that cannot be read keeps it, with the reason, and the others are read all the same', async () => {
    await store.upsert(jiraTicket({ id: 'PAY-9', key: 'PAY-9', url: 'https://team.atlassian.net/browse/PAY-9', jiraChange: open }))
    saved = null
    claude.status.mockImplementation(async (issue) => {
      if (issue.key === 'PAY-7') throw new JiraError('The Jira connector is signed out')
      return 'Done'
    })
    await moves.checkOpen()
    expect((await store.get('PAY-7'))?.jiraChange).toEqual({ ...open, tries: 1 })
    expect((await store.get('PAY-9'))?.sourceStatus).toBe('Done')
    expect(await moves.check('PAY-7')).toEqual({ ok: false, reason: 'The Jira connector is signed out' })
  })

  it('two who ask at once get one answer, and a list waits until the issue was read', async () => {
    saved = null
    let answer: (status: string) => void = () => undefined
    claude.status.mockImplementation(() => new Promise((r) => (answer = r)))
    const both = [moves.check('PAY-7'), moves.check('PAY-7')]
    await vi.waitFor(() => expect(claude.status).toHaveBeenCalled())
    const list = moves.moves('PAY-7')
    await new Promise((r) => setTimeout(r, 20))
    expect(claude.read).not.toHaveBeenCalled()
    expect(await moves.move('PAY-7', '31')).toMatchObject({ ok: false })
    answer('In Review')
    expect((await Promise.all(both)).map((r) => r.ok)).toEqual([true, true])
    expect(await list).toMatchObject({ ok: true })
    expect(claude.status).toHaveBeenCalledTimes(1)
  })

  it('a ticket that is done or went into another one is not read', async () => {
    await store.upsert(jiraTicket({ jiraChange: open, done: true }))
    await store.upsert(jiraTicket({ id: 'PAY-9', key: 'PAY-9', url: 'https://team.atlassian.net/browse/PAY-9', jiraChange: open, mergedInto: 'PAY-7' }))
    saved = null
    await moves.checkOpen()
    expect(claude.status).not.toHaveBeenCalled()
  })

  describe('that cannot find out', () => {
    const mark = async (): Promise<Ticket['jiraChange']> => (await store.get('PAY-7'))?.jiraChange
    const LOST = { ok: false, reason: 'The app could not find out: look in Jira.', opensJira: true }
    beforeEach(() => {
      saved = null
      claude.status.mockRejectedValue(new JiraError('The app could not read the issue.'))
    })

    it('tries three times for one change, over all its starts, and then never again; what it has to say waits on the ticket', async () => {
      expect(NOT_FOUND_OUT).toBe(LOST.reason)
      const onDisk: unknown[] = []
      claude.status.mockImplementation(async () => {
        onDisk.push(await mark())
        throw new JiraError('The app could not read the issue.')
      })
      for (let start = 0; start < 5; start++) {
        moves = service()
        await moves.checkOpen()
      }
      // Counted before each run: one that the app does not live to see the end of counts too.
      expect(onDisk).toEqual([1, 2, 3].map((tries) => ({ ...open, tries })))
      expect(await mark()).toEqual({ at: open.at, from: open.from, isLost: true })
      expect(changed.at(-1)?.jiraChange?.isLost).toBe(true)
      // Nobody was there at the start. Whoever opens the ticket is told, without another run, and offline too.
      online = false
      for (const s of [moves, service()]) expect(await s.check('PAY-7')).toEqual(LOST)
      expect(claude.status).toHaveBeenCalledTimes(3)
      expect([claude.read, claude.move].map((f) => f.mock.calls.length)).toEqual([0, 0])
    })

    it('says so with the third one, and why it could not with those before', async () => {
      expect(await moves.check('PAY-7')).toEqual({ ok: false, reason: 'The app could not read the issue.' })
      expect(await moves.check('PAY-7')).toEqual({ ok: false, reason: 'The app could not read the issue.' })
      expect(await moves.check('PAY-7')).toEqual(LOST)
    })

    it('counts one that was cut off: after three of them there is no fourth', async () => {
      await store.upsert(jiraTicket({ jiraChange: { ...open, tries: 3 } }))
      expect(await moves.check('PAY-7')).toEqual(LOST)
      expect(claude.status).not.toHaveBeenCalled()
      expect((await mark())?.isLost).toBe(true)
    })

    it.each([0, 2])('takes the answer of a sync that came while it tried in vain (%i tries before)', async (tries) => {
      await store.upsert(jiraTicket({ jiraChange: { ...open, ...(tries > 0 && { tries }) } }))
      claude.status.mockImplementation(async () => {
        await applyJiraToStore(store, { tickets: [{ key: 'PAY-7', title: 'Refunds fail', status: 'In Review', url: jiraTicket().url!, updated: 'n' }] }, { now: () => open.at + 10 * 60_000 })
        throw new JiraError('The app could not read the issue.')
      })
      expect(await moves.check('PAY-7')).toMatchObject({ ok: true, ticket: { sourceStatus: 'In Review' } })
      expect(await mark()).toBeUndefined()
    })

    it('does not give up for a run that the app itself ended: the next start does, without another one', async () => {
      await store.upsert(jiraTicket({ jiraChange: { ...open, tries: 2 } }))
      claude.status.mockImplementation(async () => {
        moves.stop()
        throw new JiraError('Stopped by the app')
      })
      await moves.checkOpen()
      expect(await mark()).toEqual({ ...open, tries: 3 })
      await service().checkOpen()
      expect((await mark())?.isLost).toBe(true)
      expect(claude.status).toHaveBeenCalledTimes(1)
    })

    it('counts only what was tried: offline, or without a way to Jira, nothing was', async () => {
      online = false
      for (let i = 0; i < 4; i++) await moves.checkOpen()
      online = true
      claude.problem.mockResolvedValue(NO_ROUTE)
      for (let i = 0; i < 4; i++) await moves.checkOpen()
      expect(await mark()).toEqual(open)
      claude.problem.mockResolvedValue(undefined)
      claude.status.mockResolvedValue('In Review')
      expect(await moves.check('PAY-7')).toMatchObject({ ok: true, ticket: { sourceStatus: 'In Review' } })
      expect(await mark()).toEqual({ at: NOW, from: ['In Progress'] })
    })

    it('knows again with the next read of the issue, and a new change begins at zero', async () => {
      await store.upsert(jiraTicket({ jiraChange: { at: 1, from: ['In Progress'], isLost: true } }))
      claude.read.mockResolvedValue({ status: 'In Review', moves: MOVES })
      await moves.moves('PAY-7')
      expect(await store.get('PAY-7')).toMatchObject({ sourceStatus: 'In Review', jiraChange: { at: NOW, from: ['In Progress'] } })
      expect(await mark()).not.toHaveProperty('isLost')
      await store.upsert(jiraTicket({ jiraChange: { ...open, tries: 2 } }))
      claude.read.mockResolvedValue({ moves: MOVES })
      claude.move.mockResolvedValue({ how: 'unsure' })
      await moves.moves('PAY-7')
      await moves.move('PAY-7', '31')
      expect(await mark()).toEqual({ at: NOW, from: ['In Progress'], isOpen: true })
    })
  })

  it('a stop ends it: no other ticket is read', async () => {
    await store.upsert(jiraTicket({ id: 'PAY-9', key: 'PAY-9', url: 'https://team.atlassian.net/browse/PAY-9', jiraChange: open }))
    saved = null
    claude.status.mockImplementation(async () => {
      moves.stop()
      throw new JiraError('Stopped by the app')
    })
    await moves.checkOpen()
    expect(claude.status).toHaveBeenCalledTimes(1)
  })
})

it('says while a change is under way, from before it is sent until the issue was read again, and not for a list', async () => {
  const seen: boolean[] = []
  const look = jira.fetch.getMockImplementation()!
  jira.fetch.mockImplementation(async (url, init) => (seen.push(moves.isChanging()), look(url, init)))
  await moves.moves('PAY-7')
  expect(seen).toEqual([false, false])
  const move = moves.move('PAY-7', '31')
  expect(moves.isChanging()).toBe(true)
  await move
  expect(seen.slice(2)).toEqual([true, true])
  expect(moves.isChanging()).toBe(false)
})

describe('a move by Claude Code', () => {
  beforeEach(async () => {
    saved = null
    await moves.moves('PAY-7')
  })

  it('goes to the issue with the id alone, and never over the network of the app', async () => {
    expect(await moves.move('PAY-7', '31')).toMatchObject({ ok: true, ticket: { sourceStatus: 'In Review' } })
    expect(claude.move.mock.calls).toEqual([[{ site: 'team.atlassian.net', key: 'PAY-7' }, '31']])
    expect(jira.fetch).not.toHaveBeenCalled()
  })

  it('that surely was not made keeps the old status, with the reason', async () => {
    claude.move.mockRejectedValue(new JiraError('Claude Code did not make the change'))
    expect(await moves.move('PAY-7', '31')).toEqual({ ok: false, reason: 'Claude Code did not make the change' })
  })

  it('that ended in an error nobody foresaw may have been made', async () => {
    claude.move.mockRejectedValue(new Error('EPIPE /private/path'))
    expect(await moves.move('PAY-7', '31')).toEqual({ ok: false, reason: 'The change may have gone through. Look in Jira.', opensJira: true })
    expect((await store.get('PAY-7'))?.jiraChange?.isOpen).toBe(true)
  })

  /** What the app says of each answer. `now`: what Jira says afterwards; it said In Progress before, unless a test says otherwise. */
  const told = async (sent: MoveSent, to = '31'): Promise<unknown> => {
    claude.move.mockResolvedValue(sent)
    const r = await moves.move('PAY-7', to)
    return r.ok ? { ok: true, status: r.ticket.sourceStatus, ...(r.said !== undefined && { said: r.said }) } : r
  }
  const error = (said: string, now?: string): MoveSent => ({ how: 'answered', said, isError: true, ...(now !== undefined && { status: now }) })
  const words = (said: string, now?: string): MoveSent => ({ ...error(said, now), isError: false }) as MoveSent

  it.each<[string, MoveSent, string]>([
    ['an error', error('Request timed out', 'In Progress'), 'Jira says In Progress now. The connector answered: Request timed out'],
    ['words of failure without an error flag', words('Error: no such step', 'In Progress'), 'Jira says In Progress now. The connector answered: Error: no such step'],
    ['words of success', words('{"success":true}', 'In Progress'), 'Jira says In Progress now. The connector answered: {"success":true}'],
    ['nothing at all', error('', 'In Progress'), 'Jira says In Progress now. The connector gave no answer in words.'],
    ['an error, and a rule of Jira moved it elsewhere', error('Request timed out', 'Triage'), 'Jira says Triage now. The connector answered: Request timed out'],
    ['an error, and the issue cannot be read', error('Request timed out'), 'The change may have gone through. The connector answered: Request timed out. The app could not read the issue again: look in Jira.'],
    ['words, and the issue cannot be read', words('ok'), 'The change may have gone through. The connector answered: ok. The app could not read the issue again: look in Jira.']
  ])('that was answered with %s says what is known, and never that it was not made', async (_name, sent, reason) => {
    expect(await told(sent)).toEqual({ ok: false, reason, opensJira: true })
  })

  it('whose issue has the target afterwards says so, whatever came back', async () => {
    for (const sent of [error('Request timed out', 'In Review'), words('Error', 'In Review'), { how: 'unsure', status: 'In Review' }, { how: 'refused', said: 'no', needsDetails: false, status: 'In Review' }] as MoveSent[]) {
      await store.upsert(jiraTicket())
      await moves.moves('PAY-7')
      expect(await told(sent)).toEqual({ ok: true, status: 'In Review' })
    }
  })

  it('that was answered without an error, and went on to a third status, is what Jira says', async () => {
    expect(await told(words('ok', 'Triage'))).toEqual({ ok: true, status: 'Triage' })
  })

  it('that Jira itself refused says so, also when the issue cannot be read', async () => {
    expect(await told({ how: 'refused', said: 'You may not close it', needsDetails: false, status: 'In Progress' })).toEqual({ ok: false, reason: 'Jira refused the change: You may not close it' })
    await moves.moves('PAY-7')
    expect(await told({ how: 'refused', said: 'Resolution is required.', needsDetails: true })).toEqual({ ok: false, reason: 'Jira needs more details for this change: Resolution is required.', opensJira: true })
    // Nobody read the issue after it, and the words came through the connector: the next start looks.
    expect((await store.get('PAY-7'))?.jiraChange?.isOpen).toBe(true)
  })

  describe('when the status proves nothing, as it is the target already or was not read before', () => {
    const NOT_ANSWERED = 'No answer came to the change itself.'
    it.each<[string, MoveSent, unknown]>([
      ['an error', error('no', 'In Progress'), { ok: true, status: 'In Progress', said: 'The connector answered: no' }],
      ['no answer', { how: 'unsure', status: 'In Progress' }, { ok: true, status: 'In Progress', said: NOT_ANSWERED }],
      ['a refusal by Jira', { how: 'refused', said: 'no', needsDetails: false, status: 'In Progress' }, { ok: false, reason: 'Jira refused the change: no' }]
    ])('a move back to the same status with %s', async (_name, sent, result) => {
      claude.read.mockResolvedValue({ status: 'In Progress', moves: [{ ...MOVES[0]!, id: '21', to: 'In Progress' }] })
      await moves.moves('PAY-7')
      expect(await told(sent, '21')).toEqual(result)
    })

    it.each<[string, MoveSent, string]>([
      ['an error', error('no', 'In Review'), 'The connector answered: no'],
      ['no answer', { how: 'unsure', status: 'In Review' }, NOT_ANSWERED],
      ['a refusal by Jira', { how: 'refused', said: 'no', needsDetails: false, status: 'In Review' }, 'Jira refused the change: no']
    ])('one whose issue could not be read before, with %s: the status is said, and what came back', async (_name, sent, said) => {
      claude.read.mockResolvedValue({ moves: MOVES })
      await moves.moves('PAY-7')
      expect(await told(sent)).toEqual({ ok: true, status: 'In Review', said })
    })
  })

  it('that was sent and got no answer says so', async () => {
    claude.move.mockResolvedValue({ how: 'unsure' })
    expect(await moves.move('PAY-7', '31')).toMatchObject({ ok: false, reason: expect.stringContaining('The change may have gone through') as string })
    claude.read.mockResolvedValue({ status: 'In Progress', moves: MOVES })
    await moves.moves('PAY-7')
    claude.move.mockRejectedValue(new UnsureChangeError('The change may have gone through'))
    expect(await moves.move('PAY-7', '31')).toMatchObject({ ok: false, reason: expect.stringContaining('The change may have gone through') as string })
  })
})

it('stop ends what runs in Claude Code', () => {
  moves.stop()
  expect(claude.stop).toHaveBeenCalledTimes(1)
})
