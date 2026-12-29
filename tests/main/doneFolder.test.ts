// The folder of a ticket that was marked done goes without anybody looking at it. With real git, in throwaway repos.
import { chmod, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Ticket } from '@shared/ticket'
import { git } from '../../src/main/git/git'
import { createRemover, type Remover, type RemoverDeps } from '../../src/main/git/removeFolder'
import { ID, sessionWorld, type World } from './sessionWorld'

let w: World
let wt: string
let log: string
const SESSION = '11111111-1111-4111-8111-111111111111'
beforeEach(async () => {
  w = await sessionWorld()
  wt = join(w.repo, '.claude', 'worktrees', 'A')
  log = join(w.root, 'cleaned')
  await writeFile(join(w.repo, '.gitignore'), '.claude/\n*.env\nnode_modules/\n')
  await git(w.repo, ['add', '.'])
  await git(w.repo, [...ID, 'commit', '-m', 'ignore'])
  await git(w.repo, ['worktree', 'add', '-b', 'a', wt])
  await w.ticket('a', { worktreePath: wt, branch: 'a', startMode: 'new-branch', sessionId: SESSION, done: true })
})
afterEach(() => w.end())

const nobody: RemoverDeps['whoIsIn'] = { claude: async () => undefined, programs: async () => undefined }
const remover = (over: Partial<RemoverDeps> = {}): Remover =>
  createRemover({ store: w.store, sessions: { isRunning: () => false, folders: () => [] }, withoutSide: (_ids, work) => work(), whoIsIn: nobody, changed: () => undefined, now: () => 5, ...over })
const isThere = (path: string): Promise<boolean> => stat(path).then(() => true, () => false)
const cleaned = (): Promise<string> => readFile(log, 'utf8').catch(() => '')
const always = async (): Promise<boolean> => true
/** The clean-up command of these tests, as the user was told of it. */
const runs = (): string => `echo run >> '${log}'`
/** Both say the same: what may go, and the removal itself. */
async function both(over: Partial<RemoverDeps> = {}): Promise<unknown> {
  const r = remover(over)
  const may = await r.mayGo('a')
  expect(await isThere(wt)).toBe(true)
  expect(await r.removeOf('a', always)).toEqual(may)
  return may
}

describe('the folder of a done ticket', () => {
  it('says what Undo would not bring back: what the main folder has too, and what somebody has to make again', async () => {
    await writeFile(join(w.repo, '.git', 'info', 'exclude'), ['data/', 'dist/', '.venv/', '.vite/', '.DS_Store', ''].join('\n'))
    for (const dir of [w.repo, wt]) {
      await mkdir(join(dir, 'data', 'deep'), { recursive: true })
      for (const file of ['local.env', 'data/deep/x', 'data/y']) await writeFile(join(dir, file), 'same')
    }
    for (const dir of ['node_modules', 'packages/p/node_modules', '.venv', 'dist', '.vite']) {
      await mkdir(join(wt, dir), { recursive: true })
      await writeFile(join(wt, dir, 'x.js'), 'x')
    }
    await writeFile(join(wt, '.DS_Store'), 'x')
    const r = remover()
    expect(await r.mayGo('a')).toEqual({ ok: true, without: ['data', 'local.env', '.venv', 'node_modules', 'dist'] })
    // The next Resume runs it.
    await w.settings({ setupCommand: 'npm ci' })
    expect(await r.mayGo('a')).toEqual({ ok: true, without: ['data', 'local.env', 'dist'] })
    // Also what the clean-up command took away before git did.
    await w.settings({ cleanupCommand: 'rm -rf node_modules local.env' })
    expect(await r.removeOf('a', always, 'rm -rf node_modules local.env')).toEqual({ ok: true, without: ['data', 'local.env', '.venv', 'node_modules', 'dist'] })
  })

  it('goes, when git has all of it, and the ticket knows', async () => {
    await mkdir(join(wt, 'node_modules'))
    await writeFile(join(wt, 'node_modules', 'x.js'), 'x')
    expect(await both()).toEqual({ ok: true, without: ['node_modules'] })
    expect(await isThere(wt)).toBe(false)
    expect(await w.store.get('a')).toMatchObject({ folderRemoved: true, lastSeen: { branch: 'a' }, sessionId: SESSION, worktreePath: wt, done: true })
    expect(await git(w.repo, ['branch', '--list', 'a'])).toContain('a')
  })

  it.each<[string, () => Promise<unknown>, string]>([
    ['files that are not committed', () => writeFile(join(wt, 'wip.txt'), 'x'), '1 file is not committed'],
    ['an ignored file of its own', () => writeFile(join(wt, 'local.env'), 'x'), 'only this folder has local.env, which git ignores'],
    ['commits that are not pushed', async () => git(wt, [...ID, 'commit', '--allow-empty', '-m', 'work']), 'has 1 unpushed commits'],
    [
      'a merge that is half done',
      async () => {
        await git(w.repo, ['switch', '-c', 'other'])
        await git(w.repo, [...ID, 'commit', '--allow-empty', '-m', 'other'])
        await git(wt, [...ID, 'merge', '--no-commit', '--no-ff', 'other'])
      },
      'a merge is half done in it'
    ],
    ['another open ticket with this folder', () => w.ticket('b', { worktreePath: wt, branch: 'b' }), 'B works in it too'],
    [
      'a ticket that cannot be read',
      async () => {
        await mkdir(join(w.root, 'data', 'tickets', 'x'), { recursive: true })
        await writeFile(join(w.root, 'data', 'tickets', 'x', 'ticket.json'), '{')
      },
      'tickets/x/ticket.json cannot be read now, and that ticket may work in it too'
    ]
  ])('stays with %s', async (_what, make, reason) => {
    await make()
    expect(await both()).toEqual({ ok: false, reason })
    expect(await isThere(wt)).toBe(true)
    expect((await w.store.get('a'))!.folderRemoved).toBeUndefined()
  })

  it('stays when git, or the disk, does not say all of it', async () => {
    await rm(join(w.repo, '.git', 'worktrees', 'A', 'HEAD'))
    expect(await both()).toMatchObject({ ok: false })
    expect(await isThere(wt)).toBe(true)
  })

  it('stays with a folder that nobody may read: git only warns of that one, and would forget the worktree half way', async () => {
    await mkdir(join(wt, 'closed'))
    await writeFile(join(wt, 'closed', 'f'), 'x')
    await chmod(join(wt, 'closed'), 0)
    try {
      expect(await both()).toEqual({ ok: false, reason: 'the app could not look at all that is in it' })
      expect(await isThere(join(wt, 'a.txt'))).toBe(true)
      expect(await git(w.repo, ['worktree', 'list'])).toContain(join('worktrees', 'A'))
    } finally {
      await chmod(join(wt, 'closed'), 0o700)
    }
  })

  it('that git cannot delete is said in the words of the app, not in those of git', async () => {
    await mkdir(join(wt, 'pkg'))
    await writeFile(join(wt, 'pkg', 'b.txt'), 'b')
    await git(wt, ['add', '-A'])
    await git(wt, [...ID, 'commit', '-m', 'b'])
    await git(w.repo, ['branch', 'kept', 'a'])
    await chmod(join(wt, 'pkg'), 0o500)
    try {
      expect(await remover().removeOf('a', always)).toEqual({ ok: false, reason: 'git could not delete it, or not all of it' })
    } finally {
      await chmod(join(wt, 'pkg'), 0o700)
    }
  })

  it('stays while a session of another ticket is in it, or one that the app did not start, or a program', async () => {
    const sessions = { isRunning: () => false, folders: () => [{ ticketId: 'x', key: 'X-1', path: join(wt, 'sub') }] }
    expect(await both({ sessions })).toEqual({ ok: false, reason: 'Claude Code is running in it for X-1; stop that session first' })
    // Its own session has just been told to end: until then Claude Code's list has it, and what it has started runs. So they are asked for only at the removal.
    for (const whoIsIn of [{ ...nobody, claude: async () => 'Claude Code is open in it in a terminal' }, { ...nobody, programs: async () => 'node still runs in it' }] satisfies Array<RemoverDeps['whoIsIn']>) {
      const r = remover({ whoIsIn })
      expect(await r.mayGo('a')).toEqual({ ok: true })
      expect(await r.removeOf('a', always)).toEqual({ ok: false, reason: (await whoIsIn.claude(wt)) ?? (await whoIsIn.programs(wt)) })
      expect(await isThere(wt)).toBe(true)
    }
  })

  it('its own session that is still ending is no reason before, and one at the removal', async () => {
    const r = remover({ sessions: { isRunning: (id) => id === 'a', folders: () => [{ ticketId: 'a', key: 'A', path: wt }] } })
    expect(await r.mayGo('a')).toEqual({ ok: true })
    expect(await r.removeOf('a', always)).toEqual({ ok: false, reason: 'Claude Code is running in it for A; stop that session first' })
  })

  it('outside of .claude/worktrees stays: the app could not make it again', async () => {
    const own = join(w.root, 'mine')
    await git(w.repo, ['worktree', 'add', '-b', 'mine', own])
    await w.ticket('a', { worktreePath: own, branch: 'mine', startMode: 'existing-branch', done: true })
    const r = remover()
    expect(await r.removeOf('a', always)).toEqual({ ok: false, reason: 'it is not in .claude/worktrees, so the app could not make it again' })
    expect(await isThere(own)).toBe(true)
  })

  it.each<[string, Partial<Ticket>]>([
    ['that is open', { done: false }],
    ['that was never started', { worktreePath: undefined }],
    ['that works in the main checkout', { startMode: 'no-copy' }],
    ['with a session that was taken over', { startMode: 'taken-over', takenOver: { folder: '/x', cwd: '/x', place: 'worktree', at: 1 } }],
    ['whose folder was removed before', { folderRemoved: true }]
  ])('of one %s is none of this, and nothing is said', async (_what, over) => {
    await w.ticket('a', { worktreePath: wt, branch: 'a', startMode: 'new-branch', done: true, ...over })
    expect(await both()).toBeUndefined()
    expect(await isThere(wt)).toBe(true)
  })

  it('that is another ticket\'s by now is none of this: that one is checked out there', async () => {
    await w.ticket('b', { worktreePath: wt, branch: 'a', done: true })
    await w.ticket('a', { worktreePath: wt, branch: 'old', startMode: 'new-branch', done: true })
    expect(await both()).toBeUndefined()
  })

  it('that is gone, or empty, is left as it is: git may still have what was staged in it', async () => {
    await writeFile(join(wt, 'staged.txt'), 'x')
    await git(wt, ['add', '.'])
    await rm(wt, { recursive: true })
    const r = remover()
    expect(await r.mayGo('a')).toBeUndefined()
    expect(await r.removeOf('a', always)).toBeUndefined()
    await mkdir(wt)
    expect(await r.removeOf('a', always)).toBeUndefined()
    expect(await git(w.repo, ['worktree', 'list'])).toContain(join('worktrees', 'A'))
  })
})

describe('what is beside the folder', () => {
  it('a link in it goes, and never what it leads to', async () => {
    await git(w.repo, ['config', 'core.excludesFile', join(w.root, 'ignore')])
    await writeFile(join(w.root, 'ignore'), 'packages\n')
    await writeFile(join(w.repo, 'local.env'), 'secret')
    await mkdir(join(w.repo, 'packages'))
    await writeFile(join(w.repo, 'packages', 'x.js'), 'x')
    for (const name of ['local.env', 'packages']) await symlink(join(w.repo, name), join(wt, name))
    expect(await both()).toEqual({ ok: true, without: ['local.env', 'packages'] })
    expect(await isThere(wt)).toBe(false)
    expect([await readFile(join(w.repo, 'local.env'), 'utf8'), await readFile(join(w.repo, 'packages', 'x.js'), 'utf8')]).toEqual(['secret', 'x'])
  })
  it('a note that cannot be saved does not make a folder that is gone one that stays', async () => {
    const store = { ...w.store, update: async () => Promise.reject(new Error('disk full')) }
    expect(await remover({ store: store as RemoverDeps['store'] }).removeOf('a', always)).toEqual({ ok: true })
    expect(await isThere(wt)).toBe(false)
  })
})

describe('the clean-up command', () => {
  it('never runs by itself: it can delete what is not in the folder, such as a database', async () => {
    const command = runs()
    await w.settings({ cleanupCommand: ` ${command} ` })
    const r = remover()
    expect(await r.mayGo('a')).toEqual({ ok: true, runs: command })
    // Nobody was told of it, or of another one, as it was set or changed after that.
    for (const told of [undefined, 'true']) expect(await r.removeOf('a', always, told)).toEqual({ ok: false, reason: 'your clean-up command would run there first', runs: command })
    expect(await cleaned()).toBe('')
    expect(await isThere(wt)).toBe(true)
    expect((await w.store.get('a'))!.setupPendingFor).toBeUndefined()
    expect(await r.removeOf('a', always, command)).toEqual({ ok: true })
    expect((await cleaned()).trim()).toBe('run')
  })
  it('is not spoken of where the folder stays anyway', async () => {
    await w.settings({ cleanupCommand: 'true' })
    await writeFile(join(wt, 'local.env'), 'x')
    for (const said of [await remover().mayGo('a'), await remover().removeOf('a', always)]) expect(said).toEqual({ ok: false, reason: 'only this folder has local.env, which git ignores' })
  })
  it('runs before, and only where all else says that the folder goes', async () => {
    await w.settings({ cleanupCommand: runs() })
    await writeFile(join(wt, 'local.env'), 'x')
    const r = remover()
    expect(await r.removeOf('a', always, runs())).toMatchObject({ ok: false })
    expect(await remover({ whoIsIn: { ...nobody, claude: async () => 'Claude Code is open in it in a terminal' } }).removeOf('a', always, runs())).toMatchObject({ ok: false })
    expect(await cleaned()).toBe('')
    await rm(join(wt, 'local.env'))
    expect(await r.removeOf('a', always, runs())).toEqual({ ok: true })
    expect((await cleaned()).trim()).toBe('run')
    expect(await isThere(wt)).toBe(false)
  })

  it('that leaves an ignored file behind keeps the folder, and it is said that it has run', async () => {
    await w.settings({ setupCommand: 'true', cleanupCommand: 'echo dump > dump.env' })
    expect(await remover().removeOf('a', always, 'echo dump > dump.env')).toEqual({
      ok: false,
      reason: 'only this folder has dump.env, which git ignores. The clean-up command has run already, so the next Resume runs the setup command again'
    })
    expect(await isThere(wt)).toBe(true)
  })

  it('may end the programs that still run there: they are asked for after it', async () => {
    await w.settings({ cleanupCommand: runs() })
    const programs = async (): Promise<string | undefined> => ((await cleaned()) === '' ? 'node still runs in it' : undefined)
    expect(await remover({ whoIsIn: { ...nobody, programs } }).removeOf('a', always, runs())).toEqual({ ok: true })
  })

  it('while which another ticket with this folder is opened keeps it', async () => {
    await w.ticket('b', { worktreePath: wt, branch: 'a', done: true })
    await w.settings({ cleanupCommand: 'true' })
    const programs = async (): Promise<undefined> => void (await w.store.update('b', (t) => ({ ...t, done: false })))
    expect(await remover({ whoIsIn: { ...nobody, programs } }).removeOf('a', always, 'true')).toEqual({ ok: false, reason: 'B works in it too. The clean-up command has run already' })
    expect(await isThere(wt)).toBe(true)
  })

  it('that fails keeps the folder', async () => {
    await w.settings({ cleanupCommand: 'exit 3' })
    expect(await remover().removeOf('a', always, 'exit 3')).toMatchObject({ ok: false, reason: 'your clean-up command failed' })
    expect(await isThere(wt)).toBe(true)
  })
})

describe('once it is no longer wanted', () => {
  it('nothing runs and nothing goes', async () => {
    await w.settings({ cleanupCommand: runs() })
    expect(await remover().removeOf('a', async () => false, runs())).toMatchObject({ ok: false })
    expect(await cleaned()).toBe('')
    expect(await isThere(wt)).toBe(true)
  })
  it('also in the middle of it, after the clean-up', async () => {
    await w.settings({ cleanupCommand: runs() })
    expect(await remover().removeOf('a', async () => (await cleaned()) === '', runs())).toMatchObject({ ok: false })
    expect(await isThere(wt)).toBe(true)
  })
  it('or something was written into it while the app looked: the last look is right before git deletes', async () => {
    let asked = 0
    // Asked once the app has looked at everything, and once more at the very end.
    const isStill = async (): Promise<boolean> => (++asked === 1 && (await writeFile(join(wt, 'late.env'), 'mine')), true)
    expect(await remover().removeOf('a', isStill)).toEqual({ ok: false, reason: 'something in it has changed just now' })
    expect(await readFile(join(wt, 'late.env'), 'utf8')).toBe('mine')
    await rm(join(wt, 'late.env'))
    asked = 1
    expect(await remover().removeOf('a', async () => ++asked < 3)).toMatchObject({ ok: false })
    expect(await isThere(wt)).toBe(true)
  })
  it('a ticket that was opened again meanwhile is open: that is looked at right before', async () => {
    const programs = vi.fn(async () => void (await w.store.update('a', (t) => ({ ...t, done: false }))))
    expect(await remover({ whoIsIn: { ...nobody, programs: programs as RemoverDeps['whoIsIn']['programs'] } }).removeOf('a', always)).toMatchObject({ ok: false })
    expect(programs).toHaveBeenCalled()
    expect(await isThere(wt)).toBe(true)
  })
})

it('"Remove" in Worktrees asks none of this: there somebody looks, and was told of ignored files', async () => {
  await writeFile(join(wt, 'local.env'), 'x')
  await symlink('/nowhere', join(wt, 'link.env'))
  const whoIsIn = { claude: vi.fn(nobody.claude), programs: vi.fn(nobody.programs) }
  expect(await remover({ whoIsIn }).remove(w.repo, wt)).toEqual({ ok: true })
  expect(whoIsIn.claude).not.toHaveBeenCalled()
  expect(whoIsIn.programs).not.toHaveBeenCalled()
})
