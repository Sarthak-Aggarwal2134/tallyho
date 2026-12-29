// Pull requests, read with a stand-in for `gh` (tests/fake-gh). The real one is never started by a test.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OwnPull } from '@shared/saw'
import { createDiffDesk, type DiffDesk } from '../../src/main/diff/diffDesk'
import { createGh } from '../../src/main/diff/gh'
import { createReviewFiles } from '../../src/main/diff/reviewFile'
import { ghWorld, type Answer, type GhWorld } from './ghWorld'

const URL = 'https://github.com/demo/shop/pull/12'
const COMMIT = 'a'.repeat(40)
const view = (over: Record<string, unknown> = {}): string =>
  JSON.stringify({ number: 12, title: 'Show the delivery date', body: 'Closes <b>it</b>', url: URL, state: 'OPEN', isDraft: false, author: { login: 'demo-user' }, baseRefName: 'main', headRefName: 'delivery', headRefOid: COMMIT, ...over })
const PATCH = ['diff --git a/src/a.ts b/src/a.ts', '--- a/src/a.ts', '+++ b/src/a.ts', '@@ -2,2 +2,2 @@', ' two', '-three', '+THREE', 'diff --git a/old.ts b/new name.ts', 'similarity index 100%', 'rename from old.ts', 'rename to new name.ts', 'diff --git a/logo.png b/logo.png', 'index 1..2 100644', 'Binary files a/logo.png and b/logo.png differ', ''].join('\n')
const good: Answer[] = [
  { args: ['pr', 'view'], json: 'headRefOid', stdout: JSON.stringify({ headRefOid: COMMIT }) },
  { args: ['pr', 'view'], stdout: view() },
  { args: ['pr', 'diff'], stdout: PATCH }
]

let world: GhWorld
let data: string
let desk: DiffDesk
const newDesk = (): DiffDesk => createDiffDesk({ graph: { change: vi.fn() }, gh: world.gh, review: createReviewFiles(data) })
const place = (): { id: string; worktree: string; repo: string } => ({ id: 't1', worktree: world.dir, repo: world.dir })
beforeEach(async () => {
  world = await ghWorld()
  data = await mkdtemp(join(tmpdir(), 'td-pull-'))
  await world.answer(good)
  desk = newDesk()
})
afterEach(async () => {
  await Promise.all([world.end(), rm(data, { recursive: true, force: true, maxRetries: 5 })])
})

describe('a pull request', () => {
  it('by its link is read with what it says and its files, and nothing is asked but these three', async () => {
    const r = await desk.pull({ id: 't1' }, `${URL}/files`)
    expect(r).toEqual({
      ok: true,
      pull: {
        on: URL, name: 'demo/shop #12', title: 'Show the delivery date', body: 'Closes <b>it</b>', state: 'open', author: 'demo-user', base: 'main', head: 'delivery', commit: COMMIT,
        files: [{ path: 'src/a.ts', state: 'changed', added: 1, removed: 1 }, { path: 'new name.ts', state: 'changed', added: 0, removed: 0, was: 'old.ts' }, { path: 'logo.png', state: 'changed' }]
      }
    })
    const calls = await world.calls()
    expect(calls.map((c) => c.args)).toEqual([['pr', 'view', URL, '--json', expect.stringContaining('headRefOid')], ['pr', 'diff', URL, '--color', 'never'], ['pr', 'view', URL, '--json', 'headRefOid']])
    expect(calls.every((c) => c.prompts === '1' && c.input === '')).toBe(true)
  })

  it("of the ticket's branch, or by a number, is looked for in the ticket's folder", async () => {
    vi.stubEnv('GH_REPO', 'evil/repo')
    await desk.pull(place(), null)
    await desk.pull(place(), '#12')
    vi.unstubAllEnvs()
    const calls = await world.calls()
    expect(calls[0]).toMatchObject({ args: ['pr', 'view', '--json', expect.anything() as string], cwd: world.dir })
    expect(calls.map((c) => c.args.slice(0, 3))).toContainEqual(['pr', 'view', '12'])
    // What is set in the user's shell does not lead to another repo.
    expect(calls.every((c) => c.repo === undefined)).toBe(true)
  })

  it('what is none never reaches gh', async () => {
    for (const typed of ['--web', '-R evil/x', '', 'main', 'https://evil.example/a/b/issues/1', '0', '12;ls']) expect(await desk.pull(place(), typed), typed).toMatchObject({ ok: false, reason: expect.stringContaining('no pull request') as string })
    expect(await desk.pull({ id: 't1' }, '12')).toMatchObject({ ok: false, reason: expect.stringContaining('Paste the link') as string })
    expect(await desk.pull({ id: 't1' }, null)).toMatchObject({ ok: false, why: 'none' })
    expect(await world.calls()).toEqual([])
  })

  it('gives the lines of one file at a time, once it was read, and says what the others are', async () => {
    expect(await desk.file({ id: 't1' }, URL, 'src/a.ts', false)).toEqual({ is: 'nothing', why: 'gone' })
    await desk.pull({ id: 't1' }, URL)
    expect(await desk.file({ id: 't1' }, URL, 'src/a.ts', false)).toMatchObject({ is: 'lines', hunks: [{ lines: [' two', '-three', '+THREE'] }] })
    expect(await desk.file({ id: 't1' }, URL, 'new name.ts', false)).toMatchObject({ is: 'nothing', why: 'renamed' })
    expect(await desk.file({ id: 't1' }, URL, 'logo.png', false)).toMatchObject({ is: 'binary', picture: 'PNG' })
    expect(await desk.file({ id: 't1' }, URL, '../secret', false)).toEqual({ is: 'nothing', why: 'gone' })
  })

  it('says which one a ticket was given last, so that a window of one ticket can name no other', async () => {
    const shownBy = new Map<string, string>()
    desk = createDiffDesk({ graph: { change: vi.fn() }, gh: world.gh, review: createReviewFiles(data), shownBy })
    await desk.pull({ id: 't1' }, URL)
    await desk.pull({ id: 't2' }, 'https://github.com/demo/shop/issues/1')
    expect([...shownBy]).toEqual([['t1', URL]])
  })

  it('of the branch of a ticket is known from then on, and any other that it reads is not taken for that one', async () => {
    const ownPulls = new Map<string, OwnPull>()
    desk = createDiffDesk({ graph: { change: vi.fn() }, gh: world.gh, review: createReviewFiles(data), ownPulls, now: () => 5 })
    await desk.pull(place(), URL)
    expect(ownPulls.size).toBe(0)
    const own = await desk.pull(place(), null)
    if (!own.ok) throw new Error(own.reason)
    expect([...ownPulls]).toEqual([['t1', { name: own.pull.name, state: own.pull.state, head: own.pull.head, commit: COMMIT, readAt: 5 }]])
  })

  it('of the branch of a ticket has its review and its checks, when GitHub says them, and is read all the same when it does not', async () => {
    const ownPulls = new Map<string, OwnPull>()
    desk = createDiffDesk({ graph: { change: vi.fn() }, gh: world.gh, ownPulls, now: () => 5 })
    const FIELDS = 'reviewDecision,statusCheckRollup'
    const stands = { reviewDecision: 'REVIEW_REQUIRED', statusCheckRollup: [{ name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }] }
    await world.answer([{ args: ['pr', 'view'], json: FIELDS, stdout: JSON.stringify(stands) }, ...good])
    expect(await desk.pull(place(), null)).toMatchObject({ ok: true })
    expect(ownPulls.get('t1')).toMatchObject({ decision: 'waits', checks: { passed: 1, failed: 0, running: 0 } })
    await world.answer([{ args: ['pr', 'view'], json: FIELDS, code: 1, stderr: 'Resource not accessible by personal access token' }, ...good])
    expect(await desk.pull(place(), null)).toMatchObject({ ok: true })
    expect(Object.keys(ownPulls.get('t1')!).toSorted()).toEqual(['commit', 'head', 'name', 'readAt', 'state'])
    // Of any other one nobody asks for them.
    const before = (await world.calls()).length
    await desk.pull(place(), URL)
    expect((await world.calls()).slice(before).flatMap((c) => c.args)).not.toContain(FIELDS)
  })

  it('that moves while it is read is read again', async () => {
    await world.answer([{ args: ['pr', 'view'], json: 'headRefOid', stdout: JSON.stringify({ headRefOid: 'b'.repeat(40) }), once: true }, ...good])
    expect(await desk.pull({ id: 't1' }, URL)).toMatchObject({ ok: true, pull: { commit: COMMIT } })
    expect(await world.calls()).toHaveLength(6)
    await world.answer([{ args: ['pr', 'view'], json: 'headRefOid', stdout: JSON.stringify({ headRefOid: 'b'.repeat(40) }) }, ...good])
    expect(await desk.pull({ id: 't1' }, URL)).toMatchObject({ ok: false, reason: expect.stringContaining('pushing') as string })
  })

  it('stays with the ticket that shows it, however many are read for others', async () => {
    await desk.pull({ id: 't1' }, URL)
    const more = Array.from({ length: 8 }, (_, i) => `https://github.com/demo/shop/pull/${i + 20}`)
    await world.answer([good[0]!, ...more.map((url, i): Answer => ({ args: ['pr', 'view', url], stdout: view({ url, number: i + 20 }) })), good[2]!])
    for (const url of more) expect(await desk.pull({ id: 't2' }, url)).toMatchObject({ ok: true })
    expect(await desk.file({ id: 't1' }, URL, 'src/a.ts', false)).toMatchObject({ is: 'lines' })
    expect(await desk.file({ id: 't2' }, more[7]!, 'src/a.ts', false)).toMatchObject({ is: 'lines' })
    // The others go in the end.
    expect(await desk.file({ id: 't2' }, more[0]!, 'src/a.ts', false)).toMatchObject({ is: 'nothing' })
  })

  it('has its ticks by its address, for the lines as they were seen', async () => {
    await desk.pull({ id: 't1' }, URL)
    const { seal } = await desk.file({ id: 't1' }, URL, 'src/a.ts', false)
    expect(await desk.view({ id: 't1' }, URL, 'src/a.ts', true, seal)).toEqual({ ok: true })
    desk = newDesk()
    expect(await desk.pull({ id: 't1' }, URL)).toMatchObject({ pull: { files: [{ viewed: 'yes' }, {}, {}] } })
    await world.answer([good[0]!, good[1]!, { args: ['pr', 'diff'], stdout: PATCH.replace('+THREE', '+3') }])
    expect(await desk.pull({ id: 't1' }, URL)).toMatchObject({ pull: { files: [{ viewed: 'older' }, {}, {}] } })
  })
})

describe('a GitHub server of a company', () => {
  const OWN = 'https://github.example.com/web/shop/pull/12'
  /** What `gh auth status --json hosts` says, by gh's own source. A token is in none of it, as none is asked for. */
  const status = (host: string, entry: Record<string, unknown> | null): Answer => ({ args: ['auth', 'status', '--hostname', host], stdout: JSON.stringify({ hosts: entry ? { [host]: [{ state: 'success', active: true, host, login: 'demo-user', tokenSource: 'keyring', scopes: 'repo', gitProtocol: 'https', ...entry }] } : {} }) })
  const NOT = (host: string): string => `gh is not signed in to ${host}. Run gh auth login --hostname ${host} in a terminal, then try again.`
  const asked = async (): Promise<string[]> => (await world.calls()).map((c) => c.args.slice(0, 2).join(' '))

  it('is read like any other when gh is signed in there, and that is asked once', async () => {
    await world.answer([status('github.example.com', {}), good[0]!, { args: ['pr', 'view'], stdout: view({ url: OWN }) }, good[2]!, { args: ['api'], stdout: 'one\ntwo\nTHREE\n' }])
    expect(await desk.pull({ id: 't1' }, OWN)).toMatchObject({ ok: true, pull: { on: OWN, name: 'web/shop #12 on github.example.com' } })
    await desk.pull({ id: 't1' }, OWN)
    await desk.after('t1', OWN, 'src/a.ts')
    const calls = (await world.calls()).map((c) => c.args)
    expect(calls.filter((a) => a[0] === 'auth')).toEqual([['auth', 'status', '--hostname', 'github.example.com', '--json', 'hosts']])
    expect(calls.at(-1)).toEqual(expect.arrayContaining(['--hostname', 'github.example.com']))
  })

  it.each<[string, Answer]>([
    ['one that gh does not know', status('git.example.org', null)],
    ['one where it was signed in', status('git.example.org', { state: 'error', error: 'HTTP 401: Bad credentials' })],
    ['one with an odd state', status('git.example.org', { state: 'refresh_expired' })]
  ])('%s is not asked for anything, and it says how to sign in there', async (_what, answer) => {
    await world.answer([answer, ...good])
    expect(await desk.pull({ id: 't1' }, 'https://git.example.org/a/b/pull/1')).toEqual({ ok: false, why: 'signed-out', reason: NOT('git.example.org') })
    expect(await asked()).toEqual(['auth status'])
    // Asked again: the user has signed in meanwhile.
    await world.answer([status('git.example.org', {}), good[0]!, { args: ['pr', 'view'], stdout: view({ url: 'https://git.example.org/a/b/pull/1', number: 1 }) }, good[2]!])
    expect(await desk.pull({ id: 't1' }, 'https://git.example.org/a/b/pull/1')).toMatchObject({ ok: true })
  })

  it('without the network, or with an old gh, it says that and no other reason', async () => {
    await world.answer([status('github.example.com', { state: 'error', error: 'dial tcp: lookup github.example.com: no such host' })])
    expect(await desk.pull({ id: 't1' }, OWN)).toMatchObject({ why: 'other', reason: expect.stringContaining('cannot be reached') as string })
    await world.answer([status('github.example.com', { state: 'timeout' })])
    expect(await desk.pull({ id: 't1' }, OWN)).toMatchObject({ why: 'other', reason: expect.stringContaining('cannot be reached') as string })
    await world.answer([{ args: ['auth'], code: 1, stderr: 'unknown flag: --json' }])
    expect(await desk.pull({ id: 't1' }, OWN)).toMatchObject({ why: 'other', reason: expect.stringContaining('Update gh') as string })
  })

  it("is found by the ticket's branch too, and an answer from another server is none", async () => {
    await world.answer([status('github.example.com', {}), good[0]!, { args: ['pr', 'view'], stdout: view({ url: OWN }) }, good[2]!])
    expect(await desk.pull(place(), null)).toMatchObject({ ok: true, pull: { on: OWN } })
    // Asked for the one, answered with the other.
    expect(await desk.pull(place(), URL)).toMatchObject({ ok: false, reason: expect.stringContaining('another address') as string })
    await world.answer([{ args: ['pr', 'view'], code: 1, stderr: 'none of the git remotes configured for this repository point to a known GitHub host. To tell gh about a new GitHub host, please use `gh auth login`' }])
    expect(await desk.pull(place(), null)).toMatchObject({ why: 'signed-out', reason: expect.stringContaining('gh auth login --hostname') as string })
  })

  it('without a press only what gh is signed in to is read, github.com too, and nothing tells the user to sign in anywhere', async () => {
    for (const url of ['https://evil.example/a/b/pull/1', URL]) {
      const { host } = new globalThis.URL(url)
      await world.answer([status(host, null), ...good])
      const r = await desk.pull({ id: 't1' }, url, true)
      expect(r).toMatchObject({ ok: false, why: 'waits' })
      expect(JSON.stringify(r)).not.toContain('auth login')
    }
    expect(await asked()).toEqual(['auth status', 'auth status'])
    await world.answer([status('github.com', {}), ...good])
    expect(await desk.pull({ id: 't1' }, URL, true)).toMatchObject({ ok: true })
  })
})

describe('what stands between the parts', () => {
  const file = (stdout: string): Promise<void> => world.answer([...good, { args: ['api'], stdout }])
  it('is read from GitHub for the commit that is shown, and only when it fits', async () => {
    await desk.pull({ id: 't1' }, URL)
    await file('something else\n')
    expect(await desk.after('t1', URL, 'src/a.ts')).toBeNull()
    await file('one\ntwo\nTHREE\nfour\n')
    expect(await desk.after('t1', URL, 'src/a.ts')).toEqual(['one', 'two', 'THREE', 'four'])
    expect((await world.calls()).at(-1)!.args).toEqual(['api', '--method', 'GET', '--hostname', 'github.com', '-H', 'Accept: application/vnd.github.raw+json', `repos/demo/shop/contents/src/a.ts?ref=${COMMIT}`])
    // It is kept for this commit.
    const asked = (await world.calls()).length
    expect(await desk.after('t1', URL, 'src/a.ts')).toHaveLength(4)
    expect(await desk.after('t1', URL, 'logo.png')).toBeNull()
    expect(await world.calls()).toHaveLength(asked)
  })

  it('a name of others cannot change the address that is asked', async () => {
    await world.answer([good[0]!, good[1]!, { args: ['pr', 'diff'], stdout: PATCH.replaceAll('src/a.ts', 'src/a?ref=x#&{owner}.ts') }])
    await desk.pull({ id: 't1' }, URL)
    await desk.after('t1', URL, 'src/a?ref=x#&{owner}.ts')
    expect((await world.calls()).at(-1)!.args.at(-1)).toBe(`repos/demo/shop/contents/src/a%3Fref%3Dx%23%26%7Bowner%7D.ts?ref=${COMMIT}`)
  })
})

describe('when it cannot be read', () => {
  it.each<[string, string, string]>([
    ['no pull requests found for branch "x"', 'none', 'no pull request for this ticket'],
    ['To get started with GitHub CLI, please run:  gh auth login', 'signed-out', 'not signed in'],
    ['GraphQL: Resource protected by organization SAML enforcement.', 'signed-out', 'organisation'],
    ['GraphQL: Could not resolve to a PullRequest with the number of 12.', 'other', 'does not show you'],
    ['X No default remote repository has been set for this directory.', 'other', 'Paste the link'],
    ['error connecting to api.github.com', 'other', 'cannot be reached'],
    ['could not find pull request diff: HTTP 406: Sorry, the diff exceeded the maximum number of lines', 'other', 'larger than'],
    ['Something \u001b[31mnew', 'other', 'gh says: Something [31mnew']
  ])('%s', async (stderr, why, words) => {
    await world.answer([{ args: ['pr'], code: 1, stderr }])
    expect(await desk.pull(place(), URL)).toEqual({ ok: false, why, reason: expect.stringContaining(words) as string })
  })

  it('without gh it says how to get there, and an answer that is none is said too', async () => {
    const none = createDiffDesk({ graph: { change: vi.fn() }, gh: createGh(async () => null) })
    expect(await none.pull({ id: 't1' }, URL)).toMatchObject({ ok: false, why: 'no-gh', reason: expect.stringContaining('brew install gh') as string })
    await world.answer([{ args: ['pr'], stdout: 'not json' }])
    expect(await desk.pull(place(), URL)).toMatchObject({ ok: false, reason: expect.stringContaining('cannot read') as string })
    await world.answer([{ args: ['pr', 'view'], stdout: view({ url: 'https://evil.example/x' }) }])
    expect(await desk.pull(place(), URL)).toMatchObject({ ok: false, reason: expect.stringContaining('another address') as string })
  })

  it('one that never answers is stopped', async () => {
    await world.answer([{ args: ['pr'], hangs: true }])
    expect(await world.gh(['pr', 'view'], { timeoutMs: 1500 })).toMatchObject({ code: null, why: 'timeout' })
  })
})
