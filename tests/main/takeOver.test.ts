// A ticket from a session that the user had begun himself: which ones are offered, what the ticket knows, and what is refused.
import { mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClaudeSession, SessionList } from '../../src/main/claude/sessionList'
import { git } from '../../src/main/git/git'
import { createTakeOver, type TakeOverDeps } from '../../src/main/sessions/takeOver'
import { createTicketMaker } from '../../src/main/store/newTicket'
import { sessionWorld, type World } from './sessionWorld'

const idOf = (n: number): string => `${String(n).repeat(8)}-2222-4222-8222-222222222222`
let w: World
let all: SessionList
const now = (): number => 5000
const session = (n: number, over: Partial<ClaudeSession> = {}): ClaudeSession => ({ sessionId: idOf(n), cwd: w.repo, kind: 'interactive', startedAt: n * 1000, name: `work ${n}`, pid: 4000 + n, status: 'idle', ...over })
const listed = (...sessions: ClaudeSession[]): void => void (all = { ok: true, sessions, isWhole: true, unnamed: [] })
const service = (over: Partial<TakeOverDeps> = {}) => {
  const limits: number[] = []
  const its = createTakeOver({
    list: async (ms) => (limits.push(ms), all),
    store: w.store,
    makeTicket: createTicketMaker({ store: w.store, now }),
    appPids: () => [],
    parents: async () => new Map(),
    isThere: () => true,
    now,
    ...over
  })
  return { ...its, limits }
}
const names = async (its: { sessions: ReturnType<typeof service>['sessions'] }): Promise<string[]> => {
  const r = await its.sessions()
  return r.ok ? r.sessions.map((s) => s.name) : [r.reason]
}
beforeEach(async () => {
  w = await sessionWorld()
  listed()
})
afterEach(() => w.end())

describe('the list', () => {
  it('has the name, the folder, since when, and whether it is at work: those at work first, then the latest', async () => {
    listed(session(1), session(2, { status: 'busy' }), session(3, { status: 'waiting' }), session(4, { kind: 'background', pid: undefined, status: undefined }))
    const its = service()
    expect(await its.sessions()).toEqual({
      ok: true,
      isWhole: true,
      sessions: [
        { sessionId: idOf(2), name: 'work 2', folder: w.repo, since: 2000, status: 'busy' },
        { sessionId: idOf(4), name: 'work 4', folder: w.repo, since: 4000, isInBackground: true },
        { sessionId: idOf(3), name: 'work 3', folder: w.repo, since: 3000, status: 'waiting' },
        { sessionId: idOf(1), name: 'work 1', folder: w.repo, since: 1000, status: 'idle' }
      ]
    })
    expect(its.limits).toEqual([10_000])
  })

  it('leaves out a conversation that a ticket has, done and hidden ones too', async () => {
    await w.ticket('a', { sessionId: idOf(1), done: true })
    await w.ticket('b', { sessionId: idOf(2), mergedInto: 'a' })
    listed(session(1), session(2), session(3))
    expect(await names(service())).toEqual(['work 3'])
  })

  it('leaves out the processes of the app, also below a script that starts Claude Code, and names one conversation once', async () => {
    listed(session(1, { pid: 10 }), session(2, { pid: 21 }), session(3, { pid: 31 }), session(3, { pid: 32 }))
    expect(await names(service({ appPids: () => [10, 20], parents: async () => new Map([[21, 20], [31, 30], [30, 1]]) }))).toEqual(['work 3'])
    // A circle in what the system says is no reason to go on for ever.
    expect(await names(service({ parents: async () => new Map([[31, 32], [32, 31]]) }))).toHaveLength(3)
  })

  it('a name of others is one plain line, and one without a name says where it is', async () => {
    listed(session(1, { name: '  fix\u202e the\n\u0007login \u200b ' }), session(2, { name: undefined }), session(3, { name: '\u200b' }), session(4, { name: 'x'.repeat(5000) }))
    const [long, third, second, first] = await names(service())
    expect([first, second, third]).toEqual(['fix the login', 'Session in repo', 'Session in repo'])
    expect(long!.length).toBeLessThanOrEqual(201)
  })

  it('says why there is none', async () => {
    all = { ok: false, reason: 'Claude Code did not answer in time.' }
    expect(await service().sessions()).toEqual({ ok: false, reason: 'Claude Code did not answer in time.' })
  })

  it('keeps nothing of the others: no file has a name or a folder of them', async () => {
    listed(session(1, { name: 'secret one' }), session(2, { name: 'chosen' }))
    const its = service()
    await its.sessions()
    expect(await readdir(join(w.root, 'data')).catch(() => [])).toEqual([])
    await its.takeOver(idOf(2))
    expect(await git(w.root, ['-c', 'x=y', 'grep', '--no-index', '-l', 'secret one', '--', 'data']).catch(() => 'nowhere')).toBe('nowhere')
  })
})

describe('a press', () => {
  const press = async (s: ClaudeSession, over: Partial<TakeOverDeps> = {}) => {
    listed(s)
    const its = service(over)
    await its.sessions()
    return its.takeOver(s.sessionId)
  }

  it('makes a ticket with that name, folder and conversation: the main folder', async () => {
    const r = await press(session(1))
    expect(r).toMatchObject({ ok: true, says: 'Still open in another terminal. Close it there, then press Resume.' })
    if (!r.ok) return
    expect(r.ticket).toEqual({
      id: r.ticket.id, source: 'manual', key: 'TD-1', title: 'work 1', createdAt: 5000, updatedAt: 5000, done: false,
      repoPath: w.repo, worktreePath: w.repo, branch: 'main', startMode: 'taken-over', sessionId: idOf(1), takenOver: { at: 5000, folder: w.repo, place: 'main' }
    })
    expect(await w.store.get(r.ticket.id)).toEqual(r.ticket)
  })

  it('a worktree of his own, begun below its top', async () => {
    const own = join(w.root, 'spike')
    await git(w.repo, ['worktree', 'add', '-b', 'spike', own])
    await mkdir(join(own, 'web'))
    expect(await press(session(1, { cwd: join(own, 'web') }))).toMatchObject({ ok: true, ticket: { repoPath: w.repo, worktreePath: own, branch: 'spike', takenOver: { folder: own, cwd: join(own, 'web'), entry: join(w.repo, '.git', 'worktrees', 'spike'), place: 'worktree' } } })
  })

  it('a folder without a repo', async () => {
    const notes = join(w.root, 'notes')
    await mkdir(notes)
    const r = await press(session(1, { cwd: notes }))
    expect(r).toMatchObject({ ok: true, ticket: { worktreePath: notes, takenOver: { folder: notes, place: 'none' } } })
    if (r.ok) expect([r.ticket.repoPath, r.ticket.branch]).toEqual([undefined, undefined])
  })

  it('one that is over by now has nothing to close, and one in the background says how it is stopped', async () => {
    const over = await press(session(1), { isThere: () => false })
    expect(over).toMatchObject({ ok: true })
    expect('says' in over).toBe(false)
    expect(await press(session(2, { kind: 'background', id: '7c5dcf5d', pid: undefined }))).toMatchObject({ ok: true, says: 'Still running in the background of Claude Code. Stop it there with “claude stop 7c5dcf5d”, then press Resume.' })
  })

  it('takes only what the app has read itself, and each conversation once, also with two presses at the same moment', async () => {
    listed(session(1))
    const its = service()
    const NOT_THERE = { ok: false, reason: 'That session is not in the list any more. Look again.' }
    expect(await its.takeOver(idOf(1))).toEqual(NOT_THERE)
    await its.sessions()
    expect(await its.takeOver(idOf(9))).toEqual(NOT_THERE)
    const both = await Promise.all([its.takeOver(idOf(1)), its.takeOver(idOf(1))])
    expect(both.filter((r) => r.ok)).toHaveLength(1)
    expect(both.find((r) => !r.ok)).toEqual({ ok: false, reason: 'TD-1 has this conversation already.' })
    expect(await w.store.listAll()).toHaveLength(1)
  })

  it('refuses one in the worktree of a ticket: that folder is the app\'s, and has a session of its own', async () => {
    const wt = join(w.repo, '.claude', 'worktrees', 'A')
    await git(w.repo, ['worktree', 'add', '-b', 'a', wt])
    await w.ticket('a', { worktreePath: wt, branch: 'a', startMode: 'new-branch' })
    expect(await press(session(1, { cwd: wt }))).toEqual({ ok: false, reason: 'This session works in the folder of A. One folder has one session, so go on with that ticket.' })
    // Without a copy of the repo a ticket shares the main folder on purpose.
    await w.ticket('n', { worktreePath: w.repo, startMode: 'no-copy' })
    expect(await press(session(2))).toMatchObject({ ok: true })
  })

  it('takes one of Claude Code\'s own worktrees, which stand at the same place as those of the app', async () => {
    const wt = join(w.repo, '.claude', 'worktrees', 'brave-fox')
    await git(w.repo, ['worktree', 'add', '-b', 'fox', wt])
    expect(await press(session(1, { cwd: wt }))).toMatchObject({ ok: true, ticket: { takenOver: { folder: wt, place: 'worktree' } }, says: 'Still open in another terminal. Close it there, then press Resume. If Claude Code asks, keep the worktree. It removes one without changes by itself.' })
  })

  it('refuses one whose folder is gone', async () => {
    const gone = join(w.root, 'gone')
    await mkdir(gone)
    await rm(gone, { recursive: true })
    expect(await press(session(1, { cwd: gone }))).toEqual({ ok: false, reason: `The folder of this session is gone: ${gone}.` })
  })

  it('says what went wrong with the disk, and logs nothing of it', async () => {
    const log = vi.spyOn(console, 'error')
    expect(await press(session(1), { makeTicket: async () => Promise.reject(new Error('no space')) })).toEqual({ ok: false, reason: 'no space' })
    expect(log).not.toHaveBeenCalled()
    log.mockRestore()
  })
})
