// A ticket whose folder is not the app's: a session that the user had begun himself. What may start there, what never happens to the folder, and
// that one conversation is never open in two places.
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FOLDER_GONE, NOBODY_KNOWS, STILL_OPEN } from '@shared/ipc'
import { ticketSchema, type TakenOver, type Ticket } from '@shared/ticket'
import { git } from '../../src/main/git/git'
import { createRemover } from '../../src/main/git/removeFolder'
import { lookAtFolder } from '../../src/main/git/restore'
import type { Elsewhere } from '../../src/main/sessions/openElsewhere'
import { ASKS_NOBODY } from '../../src/main/sessions/whoIsIn'
import { ID, sessionWorld, type World } from './sessionWorld'

const TALK = '22222222-2222-4222-8222-222222222222'
let w: World
let own: string
/** What Claude Code's list says of the conversation. */
let elsewhere: Elsewhere
const openElsewhere = vi.fn<(its: { sessionId: string; folder: string }, isOwn: (pid: number) => boolean) => Promise<Elsewhere>>()
let at = 0
const now = (): number => (at += 5000)

beforeEach(async () => {
  w = await sessionWorld()
  // A worktree of the user's own, beside the repo.
  own = join(w.root, 'shop-spike')
  await git(w.repo, ['worktree', 'add', '-b', 'spike', own])
  elsewhere = { is: 'free' }
  openElsewhere.mockReset().mockImplementation(async () => elsewhere)
})
afterEach(() => w.end())

const manager = (over = {}) => w.manager({ openElsewhere, now, ...over })
const taken = (id = 'x', over: Partial<Ticket> = {}, mark: Partial<TakenOver> = {}): Promise<Ticket> =>
  w.ticket(id, { startMode: 'taken-over', worktreePath: own, branch: 'spike', sessionId: TALK, takenOver: { at: 1, folder: own, place: 'worktree', ...mark }, ...over })
const isThere = (path: string): Promise<boolean> => stat(path).then(() => true, () => false)
/** All that git and the disk say of the repo and of the user's folder. */
const picture = async (): Promise<unknown> => [await git(w.repo, ['worktree', 'list', '--porcelain']), await git(w.repo, ['branch', '--list']), (await isThere(own)) && (await readdir(own)).sort()]

describe('a Resume', () => {
  it('goes on with the conversation in his folder, with his own permission mode, and nothing of the app is run there', async () => {
    const log = join(w.root, 'setup')
    await w.settings({ setupCommand: `echo x > '${log}'`, cleanupCommand: `echo x > '${log}'` })
    await taken('x', { setupPendingFor: own })
    const saved = await manager().resume('x')
    const [its] = w.spawned
    expect(its!.cwd).toBe(own)
    expect(its!.args).toEqual(expect.arrayContaining(['--resume', TALK]))
    for (const flag of ['--permission-mode', '--session-id', '--model', '--effort']) expect(its!.args).not.toContain(flag)
    expect(saved).toMatchObject({ startMode: 'taken-over', worktreePath: own, sessionId: TALK, done: false })
    expect(await isThere(log)).toBe(false)
  })

  it('can ask the code index about his folder, but not where there is no repo: that can be the home folder with all that lies there', async () => {
    const registerSession = vi.fn()
    const offersCode = vi.fn(async () => true)
    const m = manager({ offersCode, server: { port: 1, registerSession, revokeSession: () => undefined } })
    await taken('x')
    await m.resume('x')
    expect(registerSession).toHaveBeenLastCalledWith(expect.any(String), TALK, 'x', { folder: own, repo: w.repo })
    const plain = join(w.root, 'plain')
    await mkdir(plain)
    await taken('y', { repoPath: undefined, branch: undefined, worktreePath: plain, sessionId: '55555555-5555-4555-8555-555555555555' }, { folder: plain, place: 'none' })
    offersCode.mockClear()
    await m.resume('y')
    expect(offersCode).not.toHaveBeenCalled()
    expect(registerSession.mock.lastCall).toHaveLength(3)
    expect(w.spawned.at(-1)!.args.join(' ')).not.toContain('tallyho__code')
  })

  it('starts where he had begun, below the top of the checkout too', async () => {
    const deep = join(own, 'packages', 'web')
    await mkdir(deep, { recursive: true })
    await taken('x', {}, { cwd: deep })
    const m = manager()
    await m.resume('x')
    expect(w.spawned[0]!.cwd).toBe(deep)
    // The folder that counts for others is the whole checkout.
    expect(m.folders()).toEqual([{ ticketId: 'x', key: 'X', path: own }])
  })

  it('works in the main folder without plan mode, beside a ticket without a copy, and in a folder that is no repo', async () => {
    await w.ticket('n')
    const m = manager()
    await m.start('n', { mode: 'no-copy' })
    await taken('x', { worktreePath: w.repo, branch: 'main' }, { folder: w.repo, place: 'main' })
    await m.resume('x')
    expect(w.spawned[1]!.cwd).toBe(w.repo)
    expect(w.spawned[1]!.args).not.toContain('--permission-mode')
    const notes = join(w.root, 'notes')
    await mkdir(notes)
    await taken('y', { worktreePath: notes, repoPath: undefined, branch: undefined, sessionId: '33333333-3333-4333-8333-333333333333' }, { folder: notes, place: 'none' })
    await m.resume('y')
    expect(w.spawned[2]!.cwd).toBe(notes)
  })

  it('never makes a new conversation in his folder when Claude Code does not have this one', async () => {
    await taken()
    const m = manager({ now: () => Date.now() })
    await m.resume('x')
    w.spawned[0]!.print(`No conversation found with session ID: ${TALK}\r\n`)
    w.spawned[0]!.exit(1)
    await vi.waitFor(() => expect(w.failures).toHaveLength(1))
    // The second one, as the log knows of a launch by then, and of no prompt.
    await m.resume('x')
    w.spawned[1]!.print(`No conversation found with session ID: ${TALK}\r\n`)
    w.spawned[1]!.exit(1)
    await vi.waitFor(() => expect(w.failures).toHaveLength(2))
    expect(w.spawned).toHaveLength(2)
    expect((await w.store.get('x'))!.sessionId).toBe(TALK)
  })

  it('keeps no note of his branch, which is only for making a folder again', async () => {
    await taken()
    const m = manager()
    await m.resume('x')
    await m.noteWork('x')
    expect((await w.store.get('x'))!.lastSeen).toBeUndefined()
  })
})

describe('his folder', () => {
  it('that is gone is not made again, and he hears whose it is', async () => {
    const t = await taken()
    await git(w.repo, ['worktree', 'remove', own])
    const before = await picture()
    const m = manager()
    await expect(m.resume('x')).rejects.toThrow(`${FOLDER_GONE}: ${own}`)
    const look = await m.lookAtFolder('x')
    expect(look).toEqual({ is: 'blocked', why: 'outside', said: `${own} is gone. It was your own folder, so the app does not make it again. If you moved it, move it back and press Resume. Otherwise “Start again” begins a new conversation, in a folder of the app.` })
    expect(await m.restore('x', 'a'.repeat(64))).toEqual({ ok: false, folder: look })
    expect(await picture()).toEqual(before)
    expect(w.spawned).toEqual([])
    expect((await lookAtFolder({ ...t, worktreePath: own, repoPath: undefined }, { tickets: [t], now: 1 })).plan).toBeUndefined()
  })

  it('that is a plain folder by now is no place to go on: git there means the main folder, and a commit would land there', async () => {
    const its = join(w.repo, '.claude', 'worktrees', 'brave-fox')
    await git(w.repo, ['worktree', 'add', '-b', 'fox', its])
    await taken('x', { worktreePath: its, branch: 'fox' }, { folder: its })
    await git(w.repo, ['worktree', 'remove', its])
    // A build or an editor writes there again.
    await mkdir(join(its, 'dist'), { recursive: true })
    const m = manager()
    await expect(m.resume('x')).rejects.toThrow(`${FOLDER_GONE}: ${its}`)
    expect(await m.lookAtFolder('x')).toMatchObject({ is: 'blocked', why: 'outside', said: expect.stringMatching(/^Your own worktree is not at .*brave-fox any more: something else is there\..*“Start again” begins a new conversation/) as string })
    expect(await m.restore('x', 'a'.repeat(64))).toMatchObject({ ok: false })
    expect(w.spawned).toEqual([])
    // A place that this version does not know is looked at as closely, and one that is known for sure is left alone.
    await w.store.update('x', (t) => ({ ...t, takenOver: { ...t.takenOver!, place: 'submodule' as 'main' } }))
    await expect(m.resume('x')).rejects.toThrow(FOLDER_GONE)
    await git(w.repo, ['worktree', 'add', join(w.root, 'moved'), 'fox'])
    await w.ticket('y', { startMode: 'taken-over', worktreePath: join(w.root, 'moved'), sessionId: '44444444-4444-4444-8444-444444444444', takenOver: { at: 1, folder: join(w.root, 'moved'), place: 'worktree' } })
    await m.resume('y')
    expect(w.spawned.map((s) => s.cwd)).toEqual([join(w.root, 'moved')])
  })

  it('below its checkout is looked for where he had begun', async () => {
    const deep = join(own, 'packages')
    await taken('x', {}, { cwd: deep })
    const m = manager()
    await expect(m.resume('x')).rejects.toThrow(`${FOLDER_GONE}: ${deep}`)
    expect(await m.lookAtFolder('x')).toMatchObject({ is: 'blocked', said: expect.stringContaining(`${deep} is gone. It was your own folder`) as string })
  })

  it('in .claude/worktrees is as little the app\'s: Claude Code puts its own ones there', async () => {
    const its = join(w.repo, '.claude', 'worktrees', 'brave-fox')
    await git(w.repo, ['worktree', 'add', '-b', 'fox', its])
    await taken('x', { worktreePath: its, branch: 'fox' }, { folder: its })
    await w.settings({ cleanupCommand: 'touch cleaned' })
    const remove = createRemover({ store: w.store, sessions: { isRunning: () => false, folders: () => [] }, withoutSide: (_i, work) => work(), whoIsIn: ASKS_NOBODY, changed: () => undefined, now }).remove
    const refusal = { ok: false, reason: 'is your own folder, in which you had begun X; the app never removes it' }
    expect(await remove(w.repo, its)).toEqual(refusal)
    expect(await remove(w.repo, its, { withoutCleanup: true })).toEqual(refusal)
    // Also when the ticket works elsewhere by now, and when only a folder below is his.
    await w.store.update('x', (t) => ({ ...t, startMode: 'new-branch', worktreePath: join(w.repo, '.claude', 'worktrees', 'X') }))
    expect(await remove(w.repo, its)).toEqual(refusal)
    await w.store.update('x', (t) => ({ ...t, takenOver: { ...t.takenOver!, folder: join(its, 'sub') } }))
    expect(await remove(w.repo, its)).toEqual({ ok: false, reason: 'your own folder is inside it (X), and the app never removes that' })
    expect((await readdir(its)).sort()).toEqual(['.git', 'a.txt'])
    await rm(its, { recursive: true })
    await w.store.update('x', (t) => ({ ...t, startMode: 'taken-over', worktreePath: its, takenOver: { ...t.takenOver!, folder: its } }))
    // What git has staged of it is his too.
    expect(await remove(w.repo, its)).toEqual(refusal)
    expect(await git(w.repo, ['worktree', 'list'])).toContain('brave-fox')
  })

  describe('in .claude/worktrees, where only the mark says whose it is', () => {
    let its: string
    let log: string
    const remover = () => createRemover({ store: w.store, sessions: { isRunning: () => false, folders: () => [] }, withoutSide: (_i, work) => work(), whoIsIn: ASKS_NOBODY, changed: () => undefined, now })
    const file = (id: string): string => join(w.root, 'data', 'tickets', id, 'ticket.json')
    const cleaned = (): Promise<string> => readFile(log, 'utf8').catch(() => '')
    beforeEach(async () => {
      its = join(w.repo, '.claude', 'worktrees', 'brave-fox')
      log = join(w.root, 'cleaned')
      await git(w.repo, ['worktree', 'add', '-b', 'fox', its])
      await taken('x', { worktreePath: its, branch: 'fox' }, { folder: its, entry: join(w.repo, '.git', 'worktrees', 'brave-fox') })
      await w.settings({ cleanupCommand: `pwd >> '${log}'` })
    })

    it('stays while the file of any ticket cannot be read: that one may be his', async () => {
      await writeFile(file('x'), '{"id":"x"')
      expect(await remover().remove(w.repo, its)).toEqual({ ok: false, reason: 'has no ticket that the app can read, and tickets/x/ticket.json cannot be read now. It may say that this folder is your own, so the app leaves it alone until that file is right' })
      expect([await isThere(its), await cleaned()]).toEqual([true, ''])
      // Nor does a start take it for its own.
      await w.ticket('b')
      await expect(manager().start('b', { mode: 'existing-branch', branch: 'fox' })).rejects.toThrow(`${its} has no ticket that the app can read, and tickets/x/ticket.json cannot be read now.`)
      // A folder with a ticket that can be read goes on as before.
      const wt = join(w.repo, '.claude', 'worktrees', 'C')
      await git(w.repo, ['worktree', 'add', '-b', 'c', wt])
      await w.ticket('c', { worktreePath: wt, branch: 'c', startMode: 'new-branch' })
      expect(await remover().remove(w.repo, wt)).toEqual({ ok: true })
    })

    it('is known after he has moved it, by the name that git has for it', async () => {
      const to = join(w.repo, '.claude', 'worktrees', 'renamed')
      await git(w.repo, ['worktree', 'move', its, to])
      expect(await remover().remove(w.repo, to)).toEqual({ ok: false, reason: 'is your own folder, in which you had begun X; the app never removes it' })
      expect([await isThere(to), await cleaned()]).toEqual([true, ''])
      await w.ticket('b')
      await expect(manager().start('b', { mode: 'existing-branch', branch: 'fox' })).rejects.toThrow(`fox is checked out in your own folder, ${to}`)
    })

    it('is not mixed up with a worktree that the app has made since, which git gives the same name', async () => {
      await git(w.repo, ['worktree', 'remove', its])
      const wt = join(w.repo, '.claude', 'worktrees', 'B')
      await w.ticket('x', { ...(await w.store.get('x')), takenOver: { at: 1, folder: join(w.root, 'elsewhere', 'B'), entry: join(w.repo, '.git', 'worktrees', 'B'), place: 'worktree' } })
      await w.ticket('b')
      const m = manager()
      expect((await m.start('b', { mode: 'new-branch', branch: 'b' })).worktreePath).toBe(wt)
      m.stop('b')
      expect(await remover().remove(w.repo, wt)).toEqual({ ok: true })
    })

    it('stays his when the ticket was started anew and the rest of the mark is of a newer version, which is kept in the file', async () => {
      const m = manager()
      await m.start('x', { mode: 'new-branch', branch: 'x-anew' })
      m.stop('x')
      await w.store.settled('x')
      const saved = JSON.parse(await readFile(file('x'), 'utf8')) as Ticket
      const mark = { ...saved.takenOver, at: 'tomorrow', place: 'submodule', cwd: 7, more: { of: 'it' } }
      await writeFile(file('x'), JSON.stringify({ ...saved, takenOver: mark }))
      await w.store.update('x', (t) => ({ ...t, updatedAt: 9 }))
      expect((JSON.parse(await readFile(file('x'), 'utf8')) as Ticket).takenOver).toEqual(mark)
      expect(await remover().remove(w.repo, its)).toMatchObject({ ok: false, reason: expect.stringContaining('is your own folder') as string })
      expect(await cleaned()).toBe('')
    })

    it('a mark that does not even say the folder makes the whole ticket unreadable, and so keeps every folder without a ticket', async () => {
      const saved = JSON.parse(await readFile(file('x'), 'utf8')) as Ticket
      await writeFile(file('x'), JSON.stringify({ ...saved, startMode: 'new-branch', worktreePath: undefined, takenOver: { ...saved.takenOver, folder: 5 } }))
      expect(await remover().remove(w.repo, its)).toMatchObject({ ok: false, reason: expect.stringContaining('cannot be read now') as string })
    })
  })

  it('is no place for a start of the app: not of this ticket, nor of another one, also when it is gone', async () => {
    const its = join(w.repo, '.claude', 'worktrees', 'brave-fox')
    await git(w.repo, ['worktree', 'add', '-b', 'fox', its])
    await taken('x', { worktreePath: its, branch: 'fox' }, { folder: its })
    await w.ticket('b')
    const m = manager()
    const why = `fox is checked out in your own folder, ${its}, where you had begun X. The app starts nothing new there. Pick another branch, or press Resume on X.`
    for (const id of ['x', 'b']) await expect(m.start(id, { mode: 'existing-branch', branch: 'fox' })).rejects.toThrow(why)
    await rm(its, { recursive: true })
    for (const id of ['x', 'b']) await expect(m.start(id, { mode: 'existing-branch', branch: 'fox' })).rejects.toThrow(why)
    expect(await git(w.repo, ['worktree', 'list'])).toContain('brave-fox')
    expect(w.spawned).toEqual([])
  })

  it('stays his when he starts the ticket anew, which gets a folder of the app', async () => {
    await taken()
    const saved = await manager().start('x', { mode: 'new-branch', branch: 'x-anew' })
    expect(saved).toMatchObject({ startMode: 'new-branch', worktreePath: join(w.repo, '.claude', 'worktrees', 'X'), takenOver: { folder: own } })
    expect(saved.sessionId).not.toBe(TALK)
    expect(await isThere(own)).toBe(true)
  })
})

describe('one conversation in one place', () => {
  it('is not taken up while it is open in another terminal, and is once it is closed there', async () => {
    await taken()
    const m = manager()
    elsewhere = { is: 'open', kind: 'interactive' }
    await expect(m.resume('x')).rejects.toThrow(`${STILL_OPEN}. Close it there, then press Resume.`)
    // However often he presses.
    await expect(m.resume('x')).rejects.toThrow(STILL_OPEN)
    expect(w.spawned).toEqual([])
    elsewhere = { is: 'free' }
    await m.resume('x')
    expect(w.spawned).toHaveLength(1)
    expect(openElsewhere.mock.calls.map(([its]) => its)).toEqual(Array(3).fill({ sessionId: TALK, folder: own }))
  })

  it('in a worktree that Claude Code made says what can become of that when he closes it', async () => {
    const its = join(w.repo, '.claude', 'worktrees', 'brave-fox')
    await git(w.repo, ['worktree', 'add', '-b', 'fox', its])
    await taken('x', { worktreePath: its, branch: 'fox' }, { folder: its })
    const m = manager()
    const KEEP = 'If Claude Code asks, keep the worktree. It removes one without changes by itself.'
    elsewhere = { is: 'open', kind: 'interactive' }
    await expect(m.resume('x')).rejects.toThrow(`${STILL_OPEN}. Close it there, then press Resume. ${KEEP}`)
    elsewhere = { is: 'unknown', reason: 'Late.' }
    await expect(m.resume('x')).rejects.toThrow(KEEP)
    // In one that he made himself Claude Code removes nothing.
    await taken('y', { sessionId: '44444444-4444-4444-8444-444444444444' })
    elsewhere = { is: 'open', kind: 'interactive' }
    expect(await m.resume('y').catch((e: Error) => e.message)).toBe(`${STILL_OPEN}. Close it there, then press Resume.`)
  })

  it('of the background of Claude Code is stopped there, with the line that does it', async () => {
    await taken()
    const m = manager()
    elsewhere = { is: 'open', kind: 'background', id: '7c5dcf5d' }
    await expect(m.resume('x')).rejects.toThrow('Still running in the background of Claude Code. Stop it there with “claude stop 7c5dcf5d”, then press Resume.')
    elsewhere = { is: 'open', kind: 'background' }
    await expect(m.resume('x')).rejects.toThrow('Still running in the background of Claude Code. Stop it there, then press Resume.')
  })

  it('holds for a ticket of the app too: he can have taken its conversation up by hand', async () => {
    await w.ticket('a')
    const m = manager()
    await m.start('a', { mode: 'new-branch' })
    expect(openElsewhere).not.toHaveBeenCalled()
    m.stop('a')
    elsewhere = { is: 'open', kind: 'interactive' }
    await expect(m.resume('a')).rejects.toThrow(STILL_OPEN)
    expect(w.spawned).toHaveLength(1)
  })

  it('when nobody knows, asks for a second press for one that was taken over, and goes on at once for one of the app', async () => {
    await taken()
    await w.ticket('a')
    const m = manager()
    await m.start('a', { mode: 'new-branch' })
    m.stop('a')
    elsewhere = { is: 'unknown', reason: 'Claude Code did not answer in time.' }
    await m.resume('a')
    await expect(m.resume('x')).rejects.toThrow(`${NOBODY_KNOWS} whether this conversation is still open in another terminal. Claude Code did not answer in time. If you have closed it there, press Resume again.`)
    expect(w.spawned).toHaveLength(2)
    await m.resume('x')
    expect(w.spawned).toHaveLength(3)
    // It counts once.
    m.stop('x')
    await expect(m.resume('x')).rejects.toThrow(NOBODY_KNOWS)
  })

  it('the second press counts from when it was made, however long the question takes that it asks', async () => {
    await taken()
    let time = 1_000_000
    const m = manager({ now: () => time })
    openElsewhere.mockImplementation(async () => ((time += 2000), { is: 'unknown', reason: 'Late.' }))
    await expect(m.resume('x')).rejects.toThrow(NOBODY_KNOWS)
    time += 30
    await expect(m.resume('x')).rejects.toThrow(NOBODY_KNOWS)
    expect(w.spawned).toEqual([])
    // What comes before main asks counts neither: the caller says when he pressed.
    const at = time + 30
    time += 5000
    await expect(m.resume('x', at)).rejects.toThrow(NOBODY_KNOWS)
    time += 1500
    await m.resume('x')
    expect(w.spawned).toHaveLength(1)
  })

  it('the second press goes on only while still nobody knows, and is no second half of a double click, nor one of long ago', async () => {
    await taken()
    let time = 1_000_000
    const m = manager({ now: () => time })
    elsewhere = { is: 'unknown', reason: 'x' }
    await expect(m.resume('x')).rejects.toThrow(NOBODY_KNOWS)
    time += 300
    await expect(m.resume('x')).rejects.toThrow(NOBODY_KNOWS)
    time += 3_600_000
    await expect(m.resume('x')).rejects.toThrow(NOBODY_KNOWS)
    time += 5000
    elsewhere = { is: 'open', kind: 'interactive' }
    await expect(m.resume('x')).rejects.toThrow(STILL_OPEN)
    elsewhere = { is: 'unknown', reason: 'x' }
    await expect(m.resume('x')).rejects.toThrow(NOBODY_KNOWS)
    expect(w.spawned).toEqual([])
  })

  it('without a way to ask, it is as when nobody knows', async () => {
    await taken()
    await expect(manager({ openElsewhere: undefined }).resume('x')).rejects.toThrow(NOBODY_KNOWS)
  })

  it('is not open in another ticket of the app either, whatever the list says, also when both are pressed at once', async () => {
    await taken('x')
    await taken('y')
    const m = manager()
    await m.resume('x')
    await expect(m.resume('y')).rejects.toThrow('This conversation is open in X already. Stop that session first, then press Resume.')
    m.stop('x')
    const both = await Promise.allSettled([m.resume('x'), m.resume('y')])
    expect(both.filter((r) => r.status === 'fulfilled').length).toBeLessThanOrEqual(1)
    expect(w.spawned.length).toBeLessThanOrEqual(2)
  })

  it('that a session of the app has gone over to by /resume is open there', async () => {
    await taken('x')
    await w.ticket('a')
    const m = manager()
    await m.start('a', { mode: 'new-branch' })
    await m.followSession('a', { kind: 'prompt', at: 1, sessionId: TALK, text: 'hi', fromHelper: false })
    await expect(m.resume('x')).rejects.toThrow('This conversation is open in A already.')
  })

  it('knows the process of its own last session, which can still be in the list', async () => {
    await w.ticket('a')
    const m = manager()
    await m.start('a', { mode: 'new-branch' })
    const { pid } = w.spawned[0]!
    m.stop('a')
    openElsewhere.mockImplementation(async (_id, isOwn) => (isOwn(pid) && !isOwn(pid + 1) ? { is: 'free' } : { is: 'open', kind: 'interactive' }))
    await m.resume('a')
    expect(w.spawned).toHaveLength(2)
  })

  it('is asked for once in a Resume or Restore of the app, so that no slow list is waited for twice, and again after a setup command', async () => {
    await w.ticket('a')
    let [time, step] = [1_000_000, 0]
    const m = manager({ now: () => (time += step) })
    const { worktreePath } = await m.start('a', { mode: 'new-branch' })
    m.stop('a')
    elsewhere = { is: 'unknown', reason: 'Late.' }
    const again = async (): Promise<void> => {
      await rm(worktreePath!, { recursive: true })
      const look = await m.lookAtFolder('a')
      if (look.is !== 'gone') throw new Error('it is there')
      openElsewhere.mockClear()
      expect(await m.restore('a', look.seal)).toMatchObject({ ok: true })
      m.stop('a')
    }
    await again()
    expect(openElsewhere).toHaveBeenCalledTimes(1)
    // Nobody knew, and waiting once more would hold up a ticket of the app.
    await w.settings({ setupCommand: 'true' })
    await again()
    expect(openElsewhere).toHaveBeenCalledTimes(1)
    elsewhere = { is: 'free' }
    await again()
    expect(openElsewhere).toHaveBeenCalledTimes(1)
    // The command, or git, took its time: he can have opened it meanwhile.
    step = 6000
    await again()
    expect(openElsewhere.mock.calls.length).toBeGreaterThan(1)
  })

  it('is asked for before a folder is made again', async () => {
    await w.ticket('a')
    const m = manager()
    const { worktreePath } = await m.start('a', { mode: 'new-branch' })
    m.stop('a')
    await rm(worktreePath!, { recursive: true })
    const look = await m.lookAtFolder('a')
    if (look.is !== 'gone') throw new Error('it is there')
    elsewhere = { is: 'open', kind: 'interactive' }
    await expect(m.restore('a', look.seal)).rejects.toThrow(STILL_OPEN)
    expect(await isThere(worktreePath!)).toBe(false)
  })
})

describe('an older version of the app', () => {
  it('cannot read such a ticket, so it neither shows nor changes it, and the folder is no ticket\'s there', async () => {
    const t = await taken()
    // As every version up to 28 December 2026 has it: without a fallback, so the whole file does not count.
    const before = z.looseObject({ startMode: z.enum(['new-branch', 'existing-branch', 'no-copy']).optional() })
    expect(before.safeParse(t).success).toBe(false)
    // What such a version does with a file that it cannot read, this one does with a mode that it does not know.
    const file = join(w.root, 'data', 'tickets', 'x', 'ticket.json')
    const newer = JSON.stringify({ ...t, startMode: 'of-tomorrow' })
    await writeFile(file, newer)
    expect(await w.store.list()).toEqual([])
    await expect(w.store.update('x', (cur) => ({ ...cur, folderRemoved: true }))).rejects.toThrow('newer version')
    expect(await readFile(file, 'utf8')).toBe(newer)
  })

  it('without its mark the folder is still his, by the start mode', async () => {
    const t = await taken()
    expect(ticketSchema.safeParse({ ...t, takenOver: { at: 1 } }).success).toBe(false)
    await w.store.upsert({ ...t, takenOver: undefined })
    const m = manager()
    await git(own, [...ID, 'commit', '--allow-empty', '-m', 'x'])
    await expect(m.start('x', { mode: 'existing-branch', branch: 'spike' })).rejects.toThrow('your own folder')
  })
})
