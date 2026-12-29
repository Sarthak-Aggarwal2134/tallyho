// What a ticket with a session has, and what that session hands over, read from real git and the ticket's own files.
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { Ticket } from '@shared/ticket'
import type { Busy } from '@shared/whoLeads'
import { whyItStays } from '../../src/main/git/worktrees'
import { createWorkDesk, type WorkDesk } from '../../src/main/joined/workDesk'
import { createTicketStore, PLAN_NOTE, type TicketStore } from '../../src/main/store/ticketStore'

const exec = promisify(execFile)
const git = async (cwd: string, ...args: string[]): Promise<string> =>
  (await exec('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd })).stdout.trim()
const S = '11111111-1111-4111-8111-111111111111'

let root: string
let repo: string
let folder: string
let store: TicketStore
let ticket: Ticket
let busy: Busy[]
let desk: WorkDesk

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'td-work-')))
  repo = join(root, 'repo')
  folder = join(repo, '.claude', 'worktrees', 'T-1')
  await git(root, 'init', '-q', '--bare', '-b', 'main', 'server.git')
  await mkdir(repo)
  await git(repo, 'init', '-q', '-b', 'main')
  await writeFile(join(repo, '.gitignore'), '.claude/\n')
  await writeFile(join(repo, 'a.ts'), 'a\n')
  await git(repo, 'add', '-A')
  await git(repo, 'commit', '-qm', 'of main')
  await git(repo, 'remote', 'add', 'origin', join(root, 'server.git'))
  await git(repo, 'push', '-q', 'origin', 'main')
  await git(repo, 'worktree', 'add', '-q', '--no-track', '-b', 't-1', folder, 'main')
  store = createTicketStore(join(root, 'data'))
  ticket = { id: 'T-1', source: 'manual', key: 'T-1', title: 'x', createdAt: 0, updatedAt: 0, done: false, sessionId: S, repoPath: repo, worktreePath: folder, branch: 't-1', startMode: 'new-branch' }
  await store.upsert(ticket)
  busy = []
  desk = createWorkDesk({ root: join(root, 'data'), store, busy: () => busy })
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

it('says what is only there, when it was used last, and what an end now would cut off', async () => {
  expect(await desk.look(['T-1'])).toEqual([{ ticketId: 'T-1', folder: 'own', branch: 't-1', files: 0, commits: 0, unpushed: 0 }])
  await writeFile(join(folder, 'b.ts'), 'b\n')
  await git(folder, 'add', '-A')
  await git(folder, 'commit', '-qm', 'Keep the prefix')
  await writeFile(join(folder, 'a.ts'), 'other\n')
  await writeFile(join(folder, 'c.ts'), 'new\n')
  await store.appendEvent('T-1', { kind: 'prompt', at: 77, sessionId: S, text: 'x', fromHelper: false })
  busy = ['works']
  expect(await desk.look(['T-1', 'gone'])).toEqual([{ ticketId: 'T-1', folder: 'own', branch: 't-1', files: 2, commits: 1, unpushed: 1, lastAt: 77, busy: ['works'] }])
})

it('says so when the folder is gone, is not its own, or is no worktree', async () => {
  await store.upsert({ ...ticket, startMode: 'no-copy', worktreePath: repo })
  expect(await desk.look(['T-1'])).toEqual([{ ticketId: 'T-1', folder: 'shared' }])
  await store.upsert(ticket)
  await rm(folder, { recursive: true })
  expect(await desk.look(['T-1'])).toEqual([{ ticketId: 'T-1', folder: 'gone', branch: 't-1', commits: 0, unpushed: 0 }])
  // In a plain folder at its place git would speak of the main checkout.
  await mkdir(folder)
  await writeFile(join(repo, 'a.ts'), 'of the user\n')
  expect(await desk.look(['T-1'])).toEqual([{ ticketId: 'T-1', folder: 'unread' }])
  expect((await desk.handover(ticket))!.text).not.toContain('git -C')
})

it('writes the handover from the page, the plans and git', async () => {
  await writeFile(join(folder, 'b.ts'), 'b\nb\n')
  await git(folder, 'add', '-A')
  await git(folder, 'commit', '-qm', 'Keep the prefix')
  await writeFile(join(folder, 'c.ts'), 'new\n')
  const field = (short: string): { short: string } => ({ short })
  await store.updateSummary('T-1', () => ({ why: field('A prefix'), what: field('Kept it'), sideEffects: field('None'), architecture: field('x'), impact: field('x'), updatedAt: 1 }))
  await store.updateNote('T-1', PLAN_NOTE, () => ({ steps: [{ name: 'Unit tests', command: 'npm test' }], updatedAt: 1 }))
  await writeFile(join(root, 'data', 'tickets', 'T-1', 'plans.json'), JSON.stringify({ versions: [{ id: 'p', version: 1, at: 1, sessionId: S, text: '1. Keep it', state: 'approved' }] }))
  const { text, isPart } = (await desk.handover(ticket))!
  expect(isPart).toBeUndefined()
  for (const line of ['> Why: A prefix', '> What changed: Kept it', '> Branch: t-1 (1 commit not pushed, 1 changed file)', '> - Keep the prefix', '> - b.ts, new, +2 -0', '> - c.ts, new, +1 -0, not committed: only in its folder', '> Plan (approved by the user):', '> - Unit tests: npm test', `git -C '${folder}' diff ${await git(repo, 'rev-parse', 'main')}`]) expect(text.split('\n')).toContain(line)
  expect(text).not.toContain('of main')
  // One that never had a session has nothing to hand over. A file that cannot be read costs only its own part.
  expect(await desk.handover({ ...ticket, sessionId: undefined } as unknown as Ticket)).toBeUndefined()
  await writeFile(join(root, 'data', 'tickets', 'T-1', 'plans.json'), '{ "ver')
  const half = (await desk.handover(ticket))!
  expect(half).toMatchObject({ isPart: true, text: expect.stringContaining('> Why: A prefix') as string })
  expect(half.text.split('\n')).toContain('Its plan could not be read.')
  await writeFile(join(root, 'data', 'tickets', 'T-1', 'summary.json'), '{ "wh')
  const none = (await desk.handover(ticket))!.text
  expect(none).toContain('Its page and its plan could not be read.')
  expect(none).not.toContain('It wrote nothing on its page.')
})

it('waits for git only so long, and says then that it is not known', async () => {
  const slow = createWorkDesk({ root: join(root, 'data'), store, busy: () => [], limitMs: 0 })
  expect(await slow.look(['T-1'])).toEqual([{ ticketId: 'T-1', folder: 'unread' }])
  expect((await slow.handover(ticket))!.text).toContain('> Branch: t-1 (git could not say what it has)')
})

const commit = async (cwd: string, name: string, msg: string): Promise<void> => {
  await writeFile(join(cwd, name), `${name}\n`)
  await git(cwd, 'add', '-A')
  await git(cwd, 'commit', '-qm', msg)
}
/** What the commands in the text print, run as they stand there. */
const shown = (text: string): Promise<string[]> => Promise.all(text.split('\n').filter((l) => l.startsWith('git -C')).map(async (line) => (await exec('sh', ['-c', line])).stdout))

it('a squash merge whose branch is deleted on the server leaves nothing that is only there, as for the clean-up', async () => {
  await commit(folder, 'b.ts', 'one')
  await git(folder, 'push', '-q', '-u', 'origin', 't-1')
  expect(await desk.look(['T-1'])).toMatchObject([{ commits: 1, unpushed: 0 }])
  await git(repo, 'merge', '-q', '--squash', 't-1')
  await git(repo, 'commit', '-qm', 'one (#1)')
  await git(repo, 'push', '-q', 'origin', 'main')
  await git(repo, 'push', '-q', 'origin', '--delete', 't-1')
  await git(repo, 'fetch', '-q', '--prune')
  expect(await whyItStays(repo, folder)).toMatchObject({ ok: true })
  expect(await desk.look(['T-1'])).toEqual([{ ticketId: 'T-1', folder: 'own', branch: 't-1', files: 0, commits: 1, unpushed: 0, isMerged: true }])
  const { text } = (await desk.handover(ticket))!
  expect(text).toContain('> Branch: t-1 (1 commit, its branch is deleted on the server)')
  expect(text).toContain('The app has merged nothing of it into yours.')
})

it('the branch is the one that git names now, or none, and what git does not know is said to be not known', async () => {
  await git(repo, 'checkout', '-q', '-b', 'other')
  await commit(repo, 'o.ts', 'of a colleague')
  await git(repo, 'push', '-q', 'origin', 'other')
  await git(repo, 'checkout', '-q', 'main')
  await git(folder, 'checkout', '-q', '--detach', 'origin/other')
  expect(await desk.look(['T-1'])).toEqual([{ ticketId: 'T-1', folder: 'own', branch: null, files: 0, commits: 1 }])
  expect((await desk.handover(ticket))!.text).toContain('> On no branch (1 commit, pushed or not is not known)')
  await git(folder, 'checkout', '-q', '-b', 'by-hand')
  expect((await desk.handover({ ...ticket, lastSeen: { commit: 'a'.repeat(40), branch: 't-1' } }))!.text).toContain('> Branch: by-hand (')
})

it('the three commands show each commit, each line and each new file, and leave all as it is', async () => {
  await commit(folder, 'b.ts', 'Keep the prefix')
  await writeFile(join(folder, 'a.ts'), 'other\n')
  await writeFile(join(folder, 'd.ts'), 'new\n')
  const before = await git(folder, 'status', '--porcelain')
  const [log, diff, status] = await shown((await desk.handover(ticket))!.text)
  expect(log).toContain('Keep the prefix')
  expect(diff).toMatch(/\+b\.ts[^]*|\+other/)
  expect(diff).toContain('+other')
  expect(status!.split('\n')).toContain('?? d.ts')
  expect(await git(folder, 'status', '--porcelain')).toBe(before)
})

it('of a folder that is gone the branch tells its commits, and the commands go by it', async () => {
  await commit(folder, 'b.ts', 'Keep the prefix')
  await git(repo, 'worktree', 'remove', folder)
  expect(await desk.look(['T-1'])).toEqual([{ ticketId: 'T-1', folder: 'gone', branch: 't-1', commits: 1, unpushed: 1 }])
  const { text } = (await desk.handover(ticket))!
  for (const line of ['> Branch: t-1 (its folder is gone, 1 commit not pushed)', '> - Keep the prefix']) expect(text.split('\n')).toContain(line)
  const [log, diff] = await shown(text)
  expect([log!.includes('Keep the prefix'), log!.includes('of main'), diff!.includes('+b.ts')]).toEqual([true, true, true])
  await git(repo, 'branch', '-D', 't-1')
  expect(await desk.look(['T-1'])).toEqual([{ ticketId: 'T-1', folder: 'gone' }])
  expect((await desk.handover(ticket))!.text).toContain('> No branch is known (its folder is gone)')
})

it('of one that goes on beside another it gives what is new alone: of its commits those since the one that was told of', async () => {
  const field = (short: string): { short: string } => ({ short })
  const says = (what: string): Promise<unknown> => store.updateSummary('T-1', () => ({ why: field('A prefix'), what: field(what), sideEffects: field('None'), architecture: field('x'), impact: field(what), updatedAt: 1 }))
  await says('Kept it')
  const print = await desk.page(ticket)
  await commit(folder, 'b.ts', 'Keep the prefix')
  const after = await git(folder, 'rev-parse', 'HEAD')
  await commit(folder, 'c.ts', 'Test it')
  expect(await desk.page(ticket)).toBe(print)
  const all = (await desk.handover(ticket, { news: ['all'], after: undefined }))!.text
  expect(all).toMatch(/^What the session of T-1 knows so far, [^]*> Why: A prefix[^]*> - Test it\n> - Keep the prefix/)
  const work = (await desk.handover(ticket, { news: ['commits'], after }))!.text
  expect(work).toContain('> - Test it')
  for (const old of ['Keep the prefix', '> Why:', 'It wrote nothing']) expect(work).not.toContain(old)
  // One that was amended away is not there any more.
  expect((await desk.handover(ticket, { news: ['commits'], after: 'a'.repeat(40) }))!.text).toContain('Keep the prefix')
  await says('Kept it, and in the export too')
  expect(await desk.page(ticket)).not.toBe(print)
  const page = (await desk.handover(ticket, { news: ['page'], after }))!.text
  expect(page).toContain('> What changed: Kept it, and in the export too')
  for (const old of ['git -C', '> Branch:', 'Test it']) expect(page).not.toContain(old)
  await writeFile(join(root, 'data', 'tickets', 'T-1', 'summary.json'), '{ "wh')
  await expect(desk.page(ticket)).rejects.toThrow('damaged')
})
