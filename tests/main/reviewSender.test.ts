// A review for GitHub, sent with a stand-in for `gh` (tests/fake-gh). The real one is never started by a test.
import { chmod, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC } from '@shared/ipc'
import { nameNow, payloadOf, placed, type CommentInput, type ReviewComment, type ReviewEvent, type ReviewNotes, type ReviewPayload, type ReviewRequest, type SendResult } from '@shared/review'
import { registerDiff } from '../../src/main/diff/diffIpc'
import { judge } from '../../src/main/diff/reviewSender'
import { parsePatch, type DiffFile } from '@shared/diff'
import type { GhEnd } from '../../src/main/diff/gh'
import { ghWorld, type Answer, type GhWorld } from './ghWorld'

const URL = 'https://github.com/demo/shop/pull/12'
const COMMIT = 'a'.repeat(40)
const ONE = '11111111-1111-4111-8111-111111111111'
const TWO = '22222222-2222-4222-8222-222222222222'
const PATCH = 'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -2,3 +2,3 @@\n two\n-three\n+THREE\n four\n'
const head = (commit = COMMIT): Answer => ({ args: ['pr', 'view'], json: 'headRefOid', stdout: JSON.stringify({ headRefOid: commit }) })
const reading: Answer[] = [
  { args: ['pr', 'view'], stdout: JSON.stringify({ number: 12, title: 'Day', body: '', url: URL, state: 'OPEN', isDraft: false, author: { login: 'demo' }, baseRefName: 'main', headRefName: 'day', headRefOid: COMMIT }) },
  { args: ['pr', 'diff'], stdout: PATCH }
]
const post = (over: Partial<Answer> = {}): Answer => ({ args: ['api', '--method', 'POST'], stdout: JSON.stringify({ id: 5, state: 'COMMENTED' }), ...over })
const input = (over: Partial<CommentInput> = {}): CommentInput => ({ id: ONE, on: URL, path: 'src/a.ts', side: 'new', start: 3, end: 3, lines: ['THREE'], before: 'two', behind: 'four', text: 'Why upper case?', ...over })

let world: GhWorld
let root: string
let handlers: Map<string, (args: unknown[]) => unknown>
let told: ReviewNotes[]
const call = <T>(channel: string, ...args: unknown[]): Promise<T> => Promise.resolve(handlers.get(channel)!(args) as T)
/** As after a start of the app. */
const start = (gh = world.gh): void => {
  handlers = new Map()
  told = []
  registerDiff({
    handle: (channel, schema, fn) => void handlers.set(channel, (args) => fn(schema.parse(args) as never)),
    broadcast: (_channel, notes) => void told.push(notes as ReviewNotes),
    graph: { change: vi.fn() },
    review: { root, gh, isRunning: () => false, paste: () => 'not-running', hasQuestion: async () => false },
    now: () => 1000,
    placeOf: async () => undefined
  })
}
const notes = (): Promise<ReviewNotes> => call(IPC.diffNotes, 't1')
/** What the window would show, worked out from what main has saved, as it does. */
async function request(event: ReviewEvent = 'COMMENT', ids?: string[]): Promise<ReviewRequest> {
  const n = await notes()
  const files = parsePatch(PATCH)
  const comments = n.comments.filter((c: ReviewComment) => ids?.includes(c.id) ?? c.sentIn === undefined)
  const of = (path: string) => files.find((f) => f.path === path)?.hunks ?? []
  return { on: URL, commit: COMMIT, event, comments: comments.map((c) => c.id), shown: JSON.stringify(payloadOf({ commit: COMMIT, event, text: n.texts[URL] ?? '', comments: comments.flatMap((c) => placed([c], of(c.path))), of })) }
}
const send = (r: ReviewRequest): Promise<SendResult> => call(IPC.diffSend, 't1', r)
const posts = async (): Promise<ReviewPayload[]> => (await world.calls()).filter((c) => c.args.includes('POST')).map((c) => JSON.parse(c.input) as ReviewPayload)

beforeEach(async () => {
  world = await ghWorld()
  root = await mkdtemp(join(tmpdir(), 'td-send-'))
  await world.answer([head(), ...reading, post()])
  start()
  await call(IPC.diffPull, 't1', URL)
  await call(IPC.diffComment, 't1', input())
})
afterEach(async () => {
  await Promise.all([world.end(), rm(root, { recursive: true, force: true, maxRetries: 5 })])
})

describe('a press on "Send"', () => {
  it('sends one review with all its comments, for the commit that was read, and nothing of it stands in an argument', async () => {
    await call(IPC.diffComment, 't1', input({ id: TWO, side: 'old', start: 3, lines: ['three'], text: '$(id) `x` "y"' }))
    await call(IPC.diffText, 't1', URL, 'Two questions.')
    expect(await send(await request())).toEqual({ ok: true, state: 'COMMENTED' })
    expect(await posts()).toEqual([
      {
        commit_id: COMMIT, event: 'COMMENT', body: 'Two questions.',
        comments: [{ path: 'src/a.ts', body: 'Why upper case?', line: 3, side: 'RIGHT' }, { path: 'src/a.ts', body: '$(id) `x` "y"', line: 3, side: 'LEFT' }]
      }
    ])
    expect((await world.calls()).at(-1)!.args).toEqual(['api', '--method', 'POST', '--hostname', 'github.com', '-H', 'Accept: application/vnd.github+json', 'repos/demo/shop/pulls/12/reviews', '--input', '-'])
    const n = await notes()
    expect(n.comments.every((c) => c.sentIn === n.reviews[0]!.id)).toBe(true)
    expect(n).toMatchObject({ texts: {}, reviews: [{ on: URL, state: 'COMMENTED' }] })
    expect(n.reviews[0]).not.toHaveProperty('isOpen')
  })

  it('says what GitHub said, not what was asked for', async () => {
    await world.answer([head(), ...reading, post({ stdout: JSON.stringify({ id: 5, state: 'APPROVED' }) })])
    expect(await send(await request('APPROVE'))).toEqual({ ok: true, state: 'APPROVED' })
    await world.answer([head(), ...reading, post({ stdout: JSON.stringify({ id: 6, state: 'PENDING' }) })])
    expect(await send(await request('APPROVE', []))).toMatchObject({ ok: false, isUnsure: true })
  })

  it('sends nothing when the pull request has another commit by now', async () => {
    const r = await request()
    await world.answer([head('b'.repeat(40)), ...reading, post()])
    expect(await send(r)).toMatchObject({ ok: false, hasMoved: true })
    expect(await posts()).toEqual([])
    expect((await notes()).reviews).toEqual([])
  })

  it('sends nothing but what stood on screen', async () => {
    const r = await request()
    await call(IPC.diffComment, 't1', input({ text: 'Why upper case here?' }))
    expect(await send(r)).toMatchObject({ ok: false, reason: expect.stringContaining('just changed') as string })
    expect(await send({ ...(await request()), event: 'APPROVE' })).toMatchObject({ ok: false })
    expect(await send({ ...(await request()), shown: '{}' })).toMatchObject({ ok: false })
    expect(await send({ ...(await request()), on: 'https://github.com/demo/shop/pull/13' })).toMatchObject({ ok: false, reason: expect.stringContaining('Read the pull request') as string })
    expect(await posts()).toEqual([])
  })

  it('sends nothing for another pull request or another commit than those of the press, though main has read them by now', async () => {
    const r = await request('APPROVE', [])
    // Read again meanwhile, here or for another ticket: main has the lines of another commit.
    const next = 'b'.repeat(40)
    await world.answer([head(next), { ...reading[0]!, stdout: reading[0]!.stdout!.replace(COMMIT, next) }, reading[1]!, post()])
    await call(IPC.diffPull, 't1', URL)
    expect(await send(r)).toMatchObject({ ok: false, hasMoved: true, reason: expect.stringContaining('nothing was sent') as string })
    // Whatever stands in the text that was shown: the press says for which commit it was.
    expect(await send({ ...r, shown: r.shown.replace(COMMIT, next) })).toMatchObject({ ok: false, hasMoved: true })
    expect(await send({ ...r, commit: next })).toMatchObject({ ok: false })
    expect(await posts()).toEqual([])
  })

  it('a comment on an unfolded line goes into the text with that line, though its words stand in a part too', async () => {
    const whole = Array.from({ length: 30 }, (_, i) => (i === 1 ? 'two' : i === 2 || i === 19 ? 'THREE' : i === 3 ? 'four' : `line ${i + 1}`))
    await world.answer([head(), ...reading, post(), { args: ['api', '--method', 'GET'], stdout: `${whole.join('\n')}\n` }])
    await call(IPC.diffComment, 't1', input({ id: TWO, start: 20, end: 20, before: 'line 19', behind: 'line 21', text: 'About line 20' }))
    // The window has asked for the whole file, and main keeps it: both look in the same lines.
    expect(await call(IPC.diffAfter, 't1', URL, 'src/a.ts')).toEqual(whole)
    expect(await call(IPC.diffFile, 't1', URL, 'src/a.ts', false)).toMatchObject({ is: 'lines', after: whole })
    const comments = (await notes()).comments
    const { hunks } = parsePatch(PATCH)[0]!
    const shown = payloadOf({ commit: COMMIT, event: 'COMMENT', text: '', comments: placed(comments, hunks, whole), of: () => hunks })
    expect(shown.body).toBe('`src/a.ts, line 20`: About line 20')
    expect(await send({ on: URL, commit: COMMIT, event: 'COMMENT', comments: comments.map((c) => c.id), shown: JSON.stringify(shown) })).toMatchObject({ ok: true })
    expect((await posts())[0]!.comments).toEqual([{ path: 'src/a.ts', body: 'Why upper case?', line: 3, side: 'RIGHT' }])
    // Read again at the same commit, main still has it.
    await call(IPC.diffPull, 't1', URL)
    expect(await call(IPC.diffFile, 't1', URL, 'src/a.ts', false)).toMatchObject({ after: whole })
  })

  it('to a server of a company goes to that one', async () => {
    const OWN = 'https://github.example.com/web/shop/pull/12'
    await world.answer([{ args: ['auth', 'status'], stdout: JSON.stringify({ hosts: { 'github.example.com': [{ state: 'success', active: true }] } }) }, head(), { ...reading[0]!, stdout: reading[0]!.stdout!.replace(URL, OWN) }, reading[1]!, post()])
    await call(IPC.diffPull, 't1', OWN)
    expect(await send({ ...(await request('APPROVE', [])), on: OWN })).toMatchObject({ ok: true })
    expect((await world.calls()).at(-1)!.args).toEqual(['api', '--method', 'POST', '--hostname', 'github.example.com', '-H', 'Accept: application/vnd.github+json', 'repos/web/shop/pulls/12/reviews', '--input', '-'])
  })

  it('a comment on a file that was renamed meanwhile goes to the file as it is called now', async () => {
    await world.answer([head(), reading[0]!, { args: ['pr', 'diff'], stdout: PATCH.replace('--- a', 'similarity index 90%\nrename from src/a.ts\nrename to src/b.ts\n--- a').replace('b/src/a.ts\nsim', 'b/src/b.ts\nsim').replace('+++ b/src/a.ts', '+++ b/src/b.ts') }, post()])
    const pulled = await call<{ pull: { files: DiffFile[] } }>(IPC.diffPull, 't1', URL)
    expect(pulled.pull.files).toMatchObject([{ path: 'src/b.ts', was: 'src/a.ts' }])
    const comments = (await notes()).comments.map((c) => ({ ...c, path: nameNow(c.path, pulled.pull.files) }))
    const { hunks } = parsePatch(PATCH)[0]!
    const shown = payloadOf({ commit: COMMIT, event: 'COMMENT', text: '', comments: placed(comments, hunks), of: () => hunks })
    expect(await send({ on: URL, commit: COMMIT, event: 'COMMENT', comments: comments.map((c) => c.id), shown: JSON.stringify(shown) })).toMatchObject({ ok: true })
    expect((await posts())[0]!.comments).toMatchObject([{ path: 'src/b.ts', line: 3 }])
  })

  it('twice at once sends one', async () => {
    const r = await request()
    const [a, b] = await Promise.all([send(r), send(r)])
    expect([a.ok, b.ok].sort()).toEqual([false, true])
    expect(await posts()).toHaveLength(1)
  })

  it('sends nothing when it cannot be written down before', async () => {
    const r = await request()
    await chmod(join(root, 'tickets/t1'), 0o500)
    expect(await send(r)).toMatchObject({ ok: false, reason: expect.stringContaining('nothing was sent') as string })
    await chmod(join(root, 'tickets/t1'), 0o700)
    expect(await posts()).toEqual([])
  })
})

describe('when it does not go well', () => {
  it('a refusal of GitHub is said, and everything stays for another try', async () => {
    await call(IPC.diffText, 't1', URL, 'Fine.')
    await world.answer([head(), ...reading, post({ code: 1, stdout: '{"message":"Unprocessable"}', stderr: 'gh: Can not approve your own pull request (HTTP 422)' })])
    expect(await send(await request('APPROVE'))).toEqual({ ok: false, reason: 'GitHub lets nobody approve or refuse a pull request of their own. Send it as a comment. Your comments stay here.' })
    expect(await notes()).toMatchObject({ comments: [{ text: 'Why upper case?' }], texts: { [URL]: 'Fine.' }, reviews: [] })
    await world.answer([head(), ...reading, post()])
    expect(await send(await request())).toMatchObject({ ok: true })
  })

  it('without an answer nobody knows: no other one goes, also after a start, until the user has looked', async () => {
    await world.answer([head(), ...reading, post({ code: 1, stdout: '', stderr: 'unexpected EOF' })])
    expect(await send(await request())).toMatchObject({ ok: false, isUnsure: true })
    await world.answer([head(), ...reading, post()])
    start()
    await call(IPC.diffPull, 't1', URL)
    expect((await notes()).reviews).toMatchObject([{ isOpen: true }])
    expect(await send(await request())).toMatchObject({ ok: false, isUnsure: true })
    expect(await posts()).toHaveLength(1)
    // What went is not changed meanwhile.
    expect(await call(IPC.diffComment, 't1', input({ text: 'x' }))).toMatchObject({ ok: false })

    await call(IPC.diffSettle, 't1', URL, false)
    expect(await notes()).toMatchObject({ comments: [{ text: 'Why upper case?' }], reviews: [] })
    expect(await send(await request())).toMatchObject({ ok: true })
    expect(await posts()).toHaveLength(2)
  })

  it('a refusal for one takes nothing from another one of the ticket that is on its way', async () => {
    const SECOND = URL.replace('12', '13')
    const ends = new Map<string, (end: GhEnd) => void>()
    const gh = async (args: readonly string[]): Promise<GhEnd> => {
      const url = args.some((a) => /pulls?\/13/.test(a)) ? SECOND : URL
      if (args.includes('POST')) return new Promise((r) => ends.set(url, r))
      const stdout = args[1] === 'diff' ? PATCH : args.at(-1) === 'headRefOid' ? head().stdout! : reading[0]!.stdout!.replace(URL, url).replace('12', url.slice(-2))
      return { code: 0, stdout, stderr: '' }
    }
    start(gh)
    const mine = (on: string): Promise<SendResult> => send({ on, commit: COMMIT, event: 'APPROVE', comments: [], shown: JSON.stringify({ commit_id: COMMIT, event: 'APPROVE', body: '', comments: [] }) })
    for (const url of [URL, SECOND]) expect(await call(IPC.diffPull, 't1', url)).toMatchObject({ ok: true, pull: { on: url } })
    // One of before, which GitHub has: it is still known after a refusal.
    const first = mine(URL)
    await vi.waitFor(() => expect(ends.has(URL)).toBe(true))
    ends.get(URL)!({ code: 0, stdout: '{"id":1,"state":"APPROVED"}', stderr: '' })
    await first
    ends.clear()
    const [a, b] = [mine(URL), mine(SECOND)]
    await vi.waitFor(() => expect(ends.size).toBe(2))
    ends.get(URL)!({ code: 1, stdout: '', stderr: 'gh: no (HTTP 422)' })
    expect(await a).toMatchObject({ ok: false })
    ends.get(SECOND)!({ code: null, stdout: '', stderr: '', why: 'timeout' })
    expect(await b).toMatchObject({ ok: false, isUnsure: true })
    const marks = (await notes()).reviews
    expect(marks).toHaveLength(2)
    expect(marks.find((m) => m.on === URL)).toMatchObject({ state: 'APPROVED' })
    expect(marks.find((m) => m.on === SECOND)).toMatchObject({ isOpen: true })
    ends.clear()
    expect(await mine(SECOND)).toMatchObject({ ok: false, isUnsure: true })
    expect(ends.size).toBe(0)
  })

  it('"It is there" counts it as sent, without saying what GitHub has not said', async () => {
    await world.answer([head(), ...reading, post({ stdout: 'oops' })])
    await send(await request('COMMENT'))
    await call(IPC.diffSettle, 't1', URL, true)
    const n = await notes()
    expect(n.comments[0]!.sentIn).toBe(n.reviews[0]!.id)
    expect(n.reviews[0]).not.toHaveProperty('state')
    expect(await posts()).toHaveLength(1)
  })

  it('it is on disk as open before the call goes', async () => {
    await world.answer([head(), ...reading, post({ hangs: true })])
    const going = send(await request())
    await vi.waitFor(async () => expect(await posts()).toHaveLength(1), { timeout: 20_000, interval: 50 })
    expect(JSON.parse(await readFile(join(root, 'tickets/t1/review.json'), 'utf8'))).toMatchObject({ reviews: [{ on: URL, isOpen: true }] })
    expect(told.at(-1)?.reviews).toMatchObject([{ isOpen: true, isSending: true }])
    // The process is ended by the test's own end: nobody waits for its minute here.
    void going
  })

  it('only what GitHub has surely refused counts as not sent', () => {
    const end = { code: 1, stdout: '', stderr: '' }
    expect(judge({ ...end, stderr: 'gh: Not Found (HTTP 404)' }).is).toBe('not-sent')
    expect(judge({ ...end, code: null, why: 'missing' }).is).toBe('not-sent')
    expect(judge({ ...end, stderr: 'gh: Bad credentials (HTTP 401)' }, 'github.example.com')).toMatchObject({ reason: expect.stringContaining('gh auth login --hostname github.example.com') as string })
    for (const e of [end, { ...end, stderr: 'gh: Server Error (HTTP 502)' }, { ...end, stderr: 'gh: (HTTP 408)' }, { ...end, code: null, why: 'timeout' as const }, { ...end, stderr: 'read: connection reset by peer' }, { ...end, code: 0, stdout: '{}' }]) expect(judge(e).is, JSON.stringify(e)).toBe('unsure')
  })
})
