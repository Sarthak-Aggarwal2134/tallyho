import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KEPT_MS, type FolderLook, type Restorable } from '@shared/restore'
import { ticketSchema, type Ticket } from '@shared/ticket'
import { git } from '../../src/main/git/git'
import { leftBehind, lookAtFolder, madeAgainNote, makeFolder, type Look } from '../../src/main/git/restore'
import { isWorktreeOf, removeWorktree } from '../../src/main/git/worktrees'

const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com']

let root: string
let repo: string
let path: string

const at = (name: string): string => join(repo, '.claude', 'worktrees', name)
const tip = async (rev: string, dir = repo): Promise<string> => (await git(dir, ['rev-parse', rev])).trim()
const short = async (rev: string): Promise<string> => (await git(repo, ['rev-parse', '--short', rev])).trim()
const there = (p: string): Promise<boolean> => lstat(p).then(() => true, () => false)
async function commit(dir: string, files: Record<string, string>, msg = 'c'): Promise<string> {
  for (const [file, text] of Object.entries(files)) await writeFile(join(dir, file), text)
  await git(dir, ['add', '.'])
  await git(dir, [...ID, 'commit', '-q', '-m', msg])
  return tip('HEAD', dir)
}

const ticket = (over: Partial<Ticket> = {}): Ticket & { worktreePath: string } => ({
  id: 't1', source: 'jira', key: 'ABC-12', title: 'Search', createdAt: 1, updatedAt: 1, done: false,
  repoPath: repo, worktreePath: path, branch: 'abc-12-search', startMode: 'new-branch', ...over
})
const look = (t = ticket(), o: Partial<Parameters<typeof lookAtFolder>[1]> = {}): Promise<Look> => lookAtFolder(t, { tickets: [t], now: 1000, ...o })
/** What is shown, without the seal. */
const shown = async (t = ticket(), o: Partial<Parameters<typeof lookAtFolder>[1]> = {}): Promise<FolderLook> => {
  const { shown: s } = await look(t, o)
  if (s.is !== 'gone') return s
  const { seal, ...rest } = s
  expect(seal).toMatch(/^[0-9a-f]{64}$/)
  return rest as Restorable
}
async function restore(t = ticket()): Promise<void> {
  const { plan } = await look(t)
  if (!plan) throw new Error('nothing to restore')
  await makeFolder(plan)
}

/** All files below a folder, links as such, with what is in them. */
async function filesIn(dir: string, skip: string[] = []): Promise<Record<string, string>> {
  const found: Record<string, string> = {}
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (skip.includes(p)) continue
    if (e.isDirectory()) {
      found[p] = 'folder'
      Object.assign(found, await filesIn(p, skip))
    } else found[p] = e.isSymbolicLink() ? `to ${await readlink(p)}` : createHash('sha1').update(await readFile(p)).digest('hex')
  }
  return found
}
/** Everything but the ticket's own folder, and what git writes down for itself when it adds a worktree. */
const world = async (): Promise<unknown> => ({ files: await filesIn(root, [path, join(repo, '.git')]), refs: await git(repo, ['for-each-ref']), index: await filesIn(repo, [path, at(''), join(repo, '.git', 'objects'), join(repo, '.git', 'worktrees'), join(repo, '.git', 'logs'), join(repo, '.claude')]) })

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'td-restore-')))
  repo = join(root, 'repo')
  await git(root, ['init', '-q', '-b', 'main', repo])
  await commit(repo, { 'a.txt': 'one\ntwo\nthree\n', 'b.txt': 'b\n', '.gitignore': '.env\n' }, 'init')
  path = at('ABC-12')
  await git(repo, ['worktree', 'add', '-q', '-b', 'abc-12-search', path])
})
afterEach(async () => rm(root, { recursive: true, force: true, maxRetries: 5 }))

/** Something of the user's at every other place where git could reach: a worktree at work, and a plain folder where git still lists one. */
async function neighbours(): Promise<void> {
  await git(repo, ['worktree', 'add', '-q', '-b', 'busy', at('BUSY')])
  await writeFile(join(at('BUSY'), 'open.txt'), 'not saved in git')
  await git(repo, ['worktree', 'add', '-q', '-b', 'lost', at('LOST')])
  await rm(at('LOST'), { recursive: true })
  await mkdir(at('LOST'))
  await writeFile(join(at('LOST'), 'notes.txt'), 'mine')
}

describe('a folder that git still lists', () => {
  const entry = (): string => join(repo, '.git', 'worktrees', 'ABC-12')
  const indexOf = async (): Promise<string> => createHash('sha1').update(await readFile(join(entry(), 'index'))).digest('hex')

  it('comes back with its commits and what was staged, without the rest, and nothing else is touched', async () => {
    const last = await commit(path, { 'c.txt': 'c\n' })
    await writeFile(join(path, 'staged.txt'), 'staged')
    await writeFile(join(path, 'a.txt'), 'changed and staged')
    await git(path, ['rm', '-q', 'b.txt'])
    await git(path, ['add', '-A'])
    await writeFile(join(path, 'a.txt'), 'and changed again')
    await writeFile(join(path, 'new.txt'), 'never added')
    await writeFile(join(path, '.env'), 'SECRET=1')
    await neighbours()
    await rm(path, { recursive: true })
    const [before, index] = [await world(), await indexOf()]

    expect(await shown()).toEqual({
      is: 'gone', way: 'listed', folder: '.claude/worktrees/ABC-12', branch: 'abc-12-search',
      commit: { id: await short('abc-12-search'), at: Number(await git(repo, ['show', '-s', '--format=%ct', last])) * 1000 }, staged: 3
    })
    expect([await world(), await indexOf(), await there(path)]).toEqual([before, index, false])

    await restore()
    expect([await world(), await indexOf()]).toEqual([before, index])
    expect(await isWorktreeOf(path, repo)).toBe(true)
    expect(await readFile(join(path, 'a.txt'), 'utf8')).toBe('changed and staged')
    expect((await readdir(path)).sort()).toEqual(['.git', '.gitignore', 'a.txt', 'c.txt', 'staged.txt'])
    expect((await git(path, ['status', '--porcelain'])).split('\n').filter(Boolean).sort()).toEqual(['A  staged.txt', 'D  b.txt', 'M  a.txt'])
    // Others of this Mac can read it as before, as far as they could.
    expect((await stat(path)).mode & 0o777).toBe((await stat(at('BUSY'))).mode & 0o777)
  })

  it('also when it is locked, when an empty folder is there, and when .claude/worktrees is gone with it', async () => {
    await git(repo, ['worktree', 'lock', path])
    await rm(path, { recursive: true })
    await mkdir(path)
    await restore()
    expect(await git(path, ['status', '--porcelain'])).toBe('')
    await rm(join(repo, '.claude'), { recursive: true })
    await restore()
    expect(await git(path, ['branch', '--show-current'])).toBe('abc-12-search\n')
  })

  it('is on the branch that git has for it, whatever the ticket says, or on none', async () => {
    await git(path, ['switch', '-q', '-c', 'by-hand'])
    await rm(path, { recursive: true })
    expect(await shown()).toMatchObject({ way: 'listed', branch: 'by-hand' })
    await restore()
    await git(path, ['switch', '-q', '--detach'])
    const id = await commit(path, { 'd.txt': 'd' })
    await rm(path, { recursive: true })
    const now = await shown()
    expect(now).toMatchObject({ way: 'listed', commit: { id: await short(id) } })
    expect(now).not.toHaveProperty('branch')
    await restore()
    expect([await tip('HEAD', path), await git(path, ['branch', '--show-current'])]).toEqual([id, ''])
  })

  it('has a merge with conflicts as git left it: the marks, the file that one side deleted, and names with odd characters', async () => {
    await commit(path, { 'a.txt': 'one\nOURS\nthree\n', 'b.txt': 'ours\n', '*odd name.txt': 'ours\n' })
    await git(repo, ['rm', '-q', 'b.txt'])
    await commit(repo, { 'a.txt': 'one\nTHEIRS\nthree\n', '*odd name.txt': 'theirs\n' })
    await git(path, [...ID, 'merge', '-q', 'main']).catch(() => undefined)
    const status = await git(path, ['status', '--porcelain'])
    expect(status).toContain('UU a.txt')
    // A hook that runs at a checkout would run in the unfinished folder.
    await writeFile(join(repo, '.git', 'hooks', 'post-checkout'), `#!/bin/sh\ntouch "${root}/hook-ran"\n`)
    await chmod(join(repo, '.git', 'hooks', 'post-checkout'), 0o755)
    await rm(path, { recursive: true })
    // git writes an index by putting a new file in its place, also with the same in it.
    const which = async (): Promise<unknown> => [await indexOf(), (await stat(join(entry(), 'index'))).ino]
    const index = await which()
    expect(await shown()).toMatchObject({ way: 'listed', halfDone: 'merge' })
    await restore()
    expect([await which(), await there(join(root, 'hook-ran'))]).toEqual([index, false])
    expect(await git(path, ['status', '--porcelain'])).toBe(status)
    expect(await readFile(join(path, 'a.txt'), 'utf8')).toMatch(/^one\n<<<<<<< .*\nOURS\n=======\nTHEIRS\n>>>>>>> .*\nthree\n$/)
    expect(await readFile(join(path, '*odd name.txt'), 'utf8')).toContain('<<<<<<<')
    expect(await readFile(join(path, 'b.txt'), 'utf8')).toBe('ours\n')
  })

  it('says that a rebase is half done, and the rebase goes on', async () => {
    await commit(path, { 'a.txt': 'ours\n' })
    await commit(repo, { 'a.txt': 'theirs\n' })
    await git(path, [...ID, 'rebase', '-q', 'main']).catch(() => undefined)
    await rm(path, { recursive: true })
    expect(await shown()).toMatchObject({ way: 'listed', halfDone: 'rebase' })
    await restore()
    await writeFile(join(path, 'a.txt'), 'both\n')
    await git(path, ['add', 'a.txt'])
    await git(path, [...ID, '-c', 'core.editor=true', 'rebase', '--continue'])
    expect(await git(path, ['branch', '--show-current'])).toBe('abc-12-search\n')
  })

  it('leaves nothing behind when git fails halfway, and works the next time', async () => {
    await writeFile(join(path, '.gitattributes'), 'z.txt filter=need\n')
    await commit(path, { 'z.txt': 'z' })
    await git(repo, ['config', 'filter.need.required', 'true'])
    await git(repo, ['config', 'filter.need.smudge', 'false'])
    await rm(path, { recursive: true })
    const before = await world()
    await expect(restore()).rejects.toThrow(/smudge filter need failed/)
    expect([await world(), await there(path)]).toEqual([before, false])
    // The empty folder that was there stays.
    await mkdir(path)
    await expect(restore()).rejects.toThrow(/smudge filter need failed/)
    expect(await readdir(path)).toEqual([])
    await git(repo, ['config', 'filter.need.smudge', 'cat'])
    await restore()
    expect(await readFile(join(path, 'z.txt'), 'utf8')).toBe('z')
  })

  it('takes two names that this disk takes for one, as git does', async () => {
    const blob = (await git(repo, ['hash-object', '-w', '--stdin'], { input: 'upper' })).trim()
    await git(path, ['update-index', '--add', '--cacheinfo', `100644,${blob},A.TXT`])
    await rm(path, { recursive: true })
    await restore()
    expect(await isWorktreeOf(path, repo)).toBe(true)
  })

  it('does not come back without its index: nothing is promised or made, and the way out forgets this one alone', async () => {
    await neighbours()
    await writeFile(join(path, 'staged.txt'), 'staged')
    await git(path, ['add', '.'])
    await rm(path, { recursive: true })
    await rm(join(entry(), 'index'))
    await git(repo, ['worktree', 'lock', path])
    // An empty folder that is left of it is as good as none.
    for (const isLeft of [false, true]) {
      if (isLeft) await mkdir(path)
      const before = await world()
      const found = await look()
      expect(found).toEqual({ shown: { is: 'blocked', why: 'half-made', path, isGone: true, commands: expect.any(Array) as string[] } })
      expect(await world()).toEqual(before)
    }
    const { commands } = (await shown()) as { commands: string[] }
    for (const c of commands) await promisify(execFile)('/bin/sh', ['-c', c], { cwd: root })
    expect((await git(repo, ['worktree', 'list'])).split('\n').filter(Boolean)).toHaveLength(3)
    expect(await shown()).toMatchObject({ is: 'gone', way: 'branch' })
    await restore()
    expect(await git(path, ['status', '--porcelain'])).toBe('')
  })

  it('has no such way out while git has more of it: a half done rebase', async () => {
    await rm(path, { recursive: true })
    await rm(join(entry(), 'index'))
    await mkdir(join(entry(), 'rebase-merge'))
    expect(await shown()).toEqual({ is: 'blocked', why: 'half-made', path, isGone: true, keeps: 'work' })
  })

  it('is made where no commit of the main checkout can take it in, and only what an earlier one left behind is named', async () => {
    const flag = join(root, 'go')
    await mkdir(join(repo, '.git', 'info'), { recursive: true })
    await writeFile(join(repo, '.git', 'info', 'attributes'), 'b.txt filter=slow\n')
    await git(repo, ['config', 'filter.slow.smudge', `while ! test -f '${flag}'; do sleep 0.05; done; cat`])
    await mkdir(at('.restoring-Ab12Cd'))
    await writeFile(at('.restoring-notes'), 'mine')
    await rm(path, { recursive: true })
    const restoring = restore()
    const own = async (): Promise<string | undefined> => (await readdir(at(''))).find((n) => n.startsWith('.restoring-') && !['.restoring-Ab12Cd', '.restoring-notes'].includes(n))
    // git writes them in order, so the first file is there.
    await vi.waitFor(async () => expect(await there(join(at((await own())!), 'tree', 'a.txt'))).toBe(true), { timeout: 20_000 })
    const [left] = [await leftBehind(repo), await git(repo, ['add', '-A'])]
    await writeFile(flag, '')
    await restoring
    expect(left).toEqual(['.claude/worktrees/.restoring-Ab12Cd'])
    expect((await git(repo, ['diff', '--cached', '--name-only'])).split('\n').filter(Boolean)).toEqual(['.claude/worktrees/.restoring-notes'])
    expect([await own(), await leftBehind(repo), await git(path, ['status', '--porcelain'])]).toEqual([undefined, left, ''])
    expect(await leftBehind(join(root, 'nowhere'))).toEqual([])
  })

  it('does not count a file that was only announced (git add -N): nothing of it is staged', async () => {
    await writeFile(join(path, 'new.txt'), 'words')
    await git(path, ['add', '-N', 'new.txt'])
    await writeFile(join(path, 'staged.txt'), 'staged')
    await git(path, ['add', 'staged.txt'])
    await rm(path, { recursive: true })
    expect(await shown()).toMatchObject({ way: 'listed', staged: 1 })
  })

  it('says that submodules come back empty, whether git still lists the folder or not, and only where there are any', async () => {
    const sub = join(root, 'sub')
    await git(root, ['init', '-q', '-b', 'main', sub])
    await commit(sub, { 's.txt': 's' })
    await git(path, ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'sub'])
    // Staged alone, then committed.
    await rename(path, join(root, 'away'))
    expect(await shown()).toMatchObject({ way: 'listed', hasSubmodules: true })
    await rename(join(root, 'away'), path)
    const last = await commit(path, {})
    await rm(path, { recursive: true })
    await git(repo, ['worktree', 'remove', path])
    expect(await shown()).toMatchObject({ way: 'branch', commit: { id: await short(last) }, hasSubmodules: true })
    await restore()
    expect(await readdir(join(path, 'sub'))).toEqual([])
    await git(repo, ['branch', 'none', 'main'])
    expect(await shown(ticket({ worktreePath: at('NONE'), branch: 'none' }))).not.toHaveProperty('hasSubmodules')
  })

  it('leaves a leftover of a restore that was cut short alone', async () => {
    const old = at('.restoring-old')
    await mkdir(old)
    await writeFile(join(old, 'x'), 'x')
    await rm(path, { recursive: true })
    await restore()
    expect(await readdir(old)).toEqual(['x'])
  })

  it('is not taken for the ticket\'s when it is that of another ticket by now', async () => {
    await rm(path, { recursive: true })
    const old = ticket({ branch: 'before' })
    const now = ticket({ id: 't2', key: 'ABC-9' })
    expect(await shown(old, { tickets: [old, now] })).toEqual({ is: 'blocked', why: 'occupied', path, key: 'ABC-9' })
    expect(await shown(now, { tickets: [old, now] })).toMatchObject({ is: 'gone', way: 'listed' })
  })
})

describe('a folder that git has forgotten', () => {
  let last: string
  const seenTicket = (over: Partial<Ticket> = {}): Ticket & { worktreePath: string } => ticket({ lastSeen: { commit: last, branch: 'abc-12-search' }, ...over })
  /** The branch goes, and with `loses` the commit too. */
  const deleteBranch = async (loses = false): Promise<void> => {
    await git(repo, ['branch', '-q', '-D', 'abc-12-search'])
    if (loses) {
      await git(repo, ['reflog', 'expire', '--expire=now', '--all'])
      await git(repo, ['gc', '-q', '--prune=now'])
    }
  }

  beforeEach(async () => {
    last = await commit(path, { 'c.txt': 'c\n' })
    await neighbours()
    await rm(path, { recursive: true })
    // Of the listed one alone: a prune would take the neighbour's entry too.
    await git(repo, ['worktree', 'remove', path])
  })

  it('is made anew on its branch, and nothing else is touched', async () => {
    const before = await world()
    expect(await shown(seenTicket())).toMatchObject({ way: 'branch', branch: 'abc-12-search', commit: { id: await short(last) }, staged: 0 })
    expect(await shown(seenTicket())).not.toHaveProperty('lastSeen')
    expect(await world()).toEqual(before)
    await restore(seenTicket())
    expect(await world()).toEqual(before)
    expect([await tip('HEAD', path), await git(path, ['branch', '--show-current'])]).toEqual([last, 'abc-12-search\n'])
  })

  it('on the branch that was checked out last, not on the one it was started on', async () => {
    await git(repo, ['branch', 'by-hand', last])
    expect(await shown(seenTicket({ lastSeen: { commit: last, branch: 'by-hand' } }))).toMatchObject({ way: 'branch', branch: 'by-hand' })
  })

  it('says where the branch was when it has moved, and whether that is still in it', async () => {
    const newer = await tip('main')
    const ahead = (await git(repo, [...ID, 'commit-tree', '-p', last, '-m', 'more', `${last}^{tree}`])).trim()
    await git(repo, ['branch', '-f', 'abc-12-search', ahead])
    expect(await shown(seenTicket())).toMatchObject({ commit: { id: await short(ahead) }, lastSeen: { id: await short(last), isIn: true } })
    await git(repo, ['branch', '-f', 'abc-12-search', newer])
    expect(await shown(seenTicket())).toMatchObject({ commit: { id: await short(newer) }, lastSeen: { id: await short(last), isIn: false } })
    await restore(seenTicket())
    // As it is now: it was not moved back.
    expect(await tip('abc-12-search')).toBe(newer)
  })

  it('from origin, when only that has the branch, with origin as its upstream', async () => {
    const origin = join(root, 'origin.git')
    await git(root, ['init', '-q', '--bare', origin])
    await git(repo, ['remote', 'add', 'origin', origin])
    await git(repo, ['push', '-q', 'origin', 'abc-12-search'])
    await deleteBranch()
    const remote = await tip('refs/remotes/origin/abc-12-search')
    expect(await shown(seenTicket())).toMatchObject({ way: 'origin', branch: 'abc-12-search', commit: { id: await short(last) } })
    await restore(seenTicket())
    expect(await git(path, ['rev-parse', '--abbrev-ref', '@{u}'])).toBe('origin/abc-12-search\n')
    expect([await tip('abc-12-search'), await tip('refs/remotes/origin/abc-12-search')]).toEqual([remote, remote])
  })

  it('from the last commit that the app saw, when origin has only an older one; from origin when that has it', async () => {
    const older = await tip('main')
    await git(repo, ['update-ref', 'refs/remotes/origin/abc-12-search', older])
    await deleteBranch()
    const t = seenTicket()
    expect(await shown(t)).toMatchObject({ way: 'commit', branch: 'abc-12-search', commit: { id: await short(last) }, onOrigin: { id: await short(older) } })
    await restore(t)
    expect([await tip('abc-12-search'), await tip('refs/remotes/origin/abc-12-search')]).toEqual([last, older])

    // Origin has it, with more on top: nothing of it would be lost.
    await git(repo, ['worktree', 'remove', path])
    const more = (await git(repo, [...ID, 'commit-tree', '-p', last, '-m', 'more', `${last}^{tree}`])).trim()
    await git(repo, ['update-ref', 'refs/remotes/origin/abc-12-search', more])
    await git(repo, ['branch', '-q', '-D', 'abc-12-search'])
    const found = await shown(t)
    expect(found).toMatchObject({ way: 'origin', commit: { id: await short(more) }, lastSeen: { isIn: true } })
    expect(found).not.toHaveProperty('onOrigin')
    // A commit that is no longer here is no reason to pass origin over.
    expect(await shown(ticket({ lastSeen: { commit: 'a'.repeat(40), branch: 'abc-12-search' } }))).toMatchObject({ way: 'origin', lastSeen: { isIn: false } })
  })

  it('from the last commit that the app saw, when the branch is deleted', async () => {
    await deleteBranch()
    expect(await shown(seenTicket())).toMatchObject({ way: 'commit', branch: 'abc-12-search', commit: { id: await short(last) } })
    await restore(seenTicket())
    expect([await tip('abc-12-search'), await git(path, ['branch', '--show-current'])]).toEqual([last, 'abc-12-search\n'])
  })

  it('on no branch, when there was none', async () => {
    const t = seenTicket({ lastSeen: { commit: last } })
    const now = await shown(t)
    expect(now).toMatchObject({ way: 'commit', commit: { id: await short(last) } })
    expect(now).not.toHaveProperty('branch')
    const refs = await git(repo, ['for-each-ref'])
    await restore(t)
    expect([await git(path, ['branch', '--show-current']), await git(repo, ['for-each-ref'])]).toEqual(['', refs])
  })

  it('not at all, when neither the branch nor a commit is left', async () => {
    await deleteBranch(true)
    const none = { is: 'blocked', why: 'no-commit', branch: 'abc-12-search' }
    expect(await shown(seenTicket())).toEqual(none)
    expect(await shown(ticket())).toEqual(none)
    await expect(restore(seenTicket())).rejects.toThrow('nothing to restore')
  })

  it.each(['--force', '-f', '@{-1}', 'a..b', 'HEAD', 'x y'])('never with a name from the ticket file that git reads as something else: %s', async (branch) => {
    const refs = await git(repo, ['for-each-ref'])
    expect(await shown(seenTicket({ lastSeen: { commit: last, branch } }))).toEqual({ is: 'blocked', why: 'no-commit', branch })
    expect([await git(repo, ['for-each-ref']), await there(path)]).toEqual([refs, false])
  })

  it('not while its branch is open elsewhere: in another ticket\'s folder, in the main checkout, or in a folder that is gone', async () => {
    await git(repo, ['worktree', 'add', '-q', at('OTHER'), 'abc-12-search'])
    const other = ticket({ id: 't2', key: 'ABC-9', worktreePath: at('OTHER') })
    const open = { is: 'blocked', why: 'open-elsewhere', branch: 'abc-12-search', folder: at('OTHER') }
    expect(await shown(seenTicket(), { tickets: [seenTicket(), other] })).toEqual({ ...open, key: 'ABC-9' })
    await rm(at('OTHER'), { recursive: true })
    expect(await shown(seenTicket())).toEqual({ ...open, isMissing: true })
    await git(repo, ['worktree', 'remove', at('OTHER')])
    await git(repo, ['switch', '-q', 'abc-12-search'])
    const inMain = ticket({ id: 't2', key: 'ABC-9', worktreePath: repo, startMode: 'no-copy' })
    expect(await shown(seenTicket(), { tickets: [seenTicket(), inMain] })).toEqual({ ...open, folder: repo })
  })

  it('neither moves a branch that came, nor opens one a second time that was opened, between the look and the click', async () => {
    const { plan: onBranch } = await look(seenTicket())
    await git(repo, ['worktree', 'add', '-q', at('OTHER'), 'abc-12-search'])
    await expect(makeFolder(onBranch!)).rejects.toThrow(/already/)
    await git(repo, ['worktree', 'remove', at('OTHER')])
    await deleteBranch()
    const { plan: fromCommit } = await look(seenTicket())
    expect(fromCommit).toMatchObject({ way: 'commit' })
    await git(repo, ['branch', 'abc-12-search', 'main'])
    await expect(makeFolder(fromCommit!)).rejects.toThrow(/already exists/)
    expect([await tip('abc-12-search'), await there(path)]).toEqual([await tip('main'), false])
  })

  const hook = async (body: string): Promise<void> => {
    await writeFile(join(repo, '.git', 'hooks', 'post-checkout'), `#!/bin/sh\n${body}\n`)
    await chmod(join(repo, '.git', 'hooks', 'post-checkout'), 0o755)
  }

  it('takes only its own folder away when a hook of the repo switches the branch or makes a commit there', async () => {
    await git(repo, ['branch', 'hooked', last])
    const refs = await git(repo, ['for-each-ref'])
    await hook('test "$(git branch --show-current)" = hooked || git switch -q hooked')
    await expect(restore(seenTicket())).rejects.toThrow(/is on hooked, not on abc-12-search/)
    expect([await there(path), await git(repo, ['for-each-ref'])]).toEqual([false, refs])
    await hook(`test -f "${root}/once" && exit 0; touch "${root}/once"; git -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m by-hook`)
    await expect(restore(seenTicket())).rejects.toThrow(/is at [0-9a-f]{7}, not at [0-9a-f]{7}/)
    expect(await there(path)).toBe(false)
    // The branch keeps what the hook has put there.
    expect(await git(repo, ['log', '-1', '--format=%s', 'abc-12-search'])).toBe('by-hook\n')
  })

  it('stays, with all in it, when a hook of the repo fails at the end', async () => {
    await hook('exit 3')
    await expect(restore(seenTicket())).rejects.toThrow()
    expect(await isWorktreeOf(path, repo)).toBe(true)
    expect(await shown(seenTicket())).toEqual({ is: 'there' })
  })
})

describe('what is never touched', () => {
  const things: Array<[string, (p: string) => Promise<unknown>]> = [
    ['a file', (p) => writeFile(p, 'mine')],
    ['a folder with something in it', async (p) => (await mkdir(p), writeFile(join(p, 'notes.txt'), 'mine'))],
    ['a link to a folder', async (p) => (await mkdir(join(root, 'far')), symlink(join(root, 'far'), p))],
    ['a link that leads nowhere', (p) => symlink(join(root, 'nowhere'), p)],
    ['a repo of its own', (p) => git(root, ['init', '-q', p])]
  ]

  describe.each([['git still lists the folder', false], ['git has forgotten it', true]])('%s', (_n, isForgotten) => {
    beforeEach(async () => {
      await rm(path, { recursive: true })
      if (isForgotten) await git(repo, ['worktree', 'remove', path])
    })

    it.each(things)('%s at its place', async (_name, put) => {
      await put(path)
      const before = [await filesIn(root)]
      expect(await shown()).toEqual({ is: 'blocked', why: 'occupied', path })
      expect([await filesIn(root)]).toEqual(before)
    })

    it.each(things)('%s that comes there between the look and the click', async (_name, put) => {
      const { plan } = await look()
      await put(path)
      const kept = async (): Promise<unknown> => ({ files: await filesIn(root, [join(repo, '.git')]), refs: await git(repo, ['for-each-ref']) })
      const before = await kept()
      await expect(makeFolder(plan!)).rejects.toThrow()
      expect(await kept()).toEqual(before)
    })
  })

  it('a repo that is not there, or a folder in its place', async () => {
    await rename(repo, join(root, 'moved'))
    expect(await shown()).toEqual({ is: 'blocked', why: 'no-repo', path: repo })
    await mkdir(repo)
    expect(await shown()).toEqual({ is: 'blocked', why: 'no-repo', path: repo })
    expect(await readdir(repo)).toEqual([])
    const noCopy = ticket({ worktreePath: repo, startMode: 'no-copy' })
    expect(await shown(noCopy)).toEqual({ is: 'blocked', why: 'no-repo', path: repo })
  })

  it('a repo without its .git that lies in another repo: that one has no part in it, though a branch there has the name', async () => {
    const inner = join(repo, 'code')
    await mkdir(inner)
    await git(repo, ['worktree', 'remove', path])
    const its = { repoPath: inner, worktreePath: join(inner, '.claude', 'worktrees', 'ABC-12') }
    const before = await world()
    for (const lastSeen of [undefined, { commit: 'a'.repeat(40), branch: 'abc-12-search' }]) {
      expect(await look(ticket({ ...its, lastSeen }))).toEqual({ shown: { is: 'blocked', why: 'no-repo', path: inner } })
    }
    expect(await world()).toEqual(before)
    // A folder of a repo can be picked as the repo too. That it is this one, the last commit says.
    expect(await shown(ticket({ ...its, lastSeen: { commit: await tip('abc-12-search'), branch: 'abc-12-search' } }))).toMatchObject({ is: 'gone', way: 'branch' })
  })

  it('a folder outside .claude/worktrees: it may be on a drive', async () => {
    const far = join(root, "far's", 'spike')
    await mkdir(dirname(far))
    await git(repo, ['worktree', 'add', '-q', '-b', 'spike', far])
    await rm(far, { recursive: true })
    const t = ticket({ worktreePath: far, branch: 'spike' })
    const said = async (): Promise<string> => {
      const s = await shown(t)
      return s.is === 'blocked' && s.why === 'outside' ? s.said : JSON.stringify(s)
    }
    expect(await said()).toBe(`spike has a worktree, but its folder is gone: ${far}. If it is on a drive, connect it. If you deleted it, run “git worktree remove '${far.replace("'", "'\\''")}'” in the repo. Then start again.`)
    await git(repo, ['worktree', 'remove', far])
    expect(await said()).toContain(`run “git worktree add '${far.replace("'", "'\\''")}' 'spike'” in the repo. Then try again.`)
    expect(await there(far)).toBe(false)
    // As text it would be inside.
    expect(await shown(ticket({ worktreePath: `${at('x')}/../../../../far` }))).toMatchObject({ why: 'outside' })
  })
})

describe('what is shown', () => {
  it('has text of others on one line, without hidden characters, and cut', async () => {
    const branch = 'a\u202E\u200Bb-'.padEnd(240, 'x')
    await git(repo, ['branch', '-m', 'abc-12-search', branch])
    await rm(path, { recursive: true })
    const s = await shown(ticket(), { setupCommand: 'npm ci\nnpm run\u202E build' })
    expect(s).toMatchObject({ setupCommand: 'npm ci npm run build' })
    expect((s as Restorable).branch).toMatch(/^ab-x{190,}…$/)
    // What is made has the real name.
    await restore()
    expect(await git(path, ['branch', '--show-current'])).toBe(`${branch}\n`)
    expect(madeAgainNote({ commit: 'a'.repeat(40), branch: `x"\u202E\n${branch}` })).not.toMatch(/[\n\u202E]/)
  })

  it('has another seal for everything else that is found', async () => {
    await rm(path, { recursive: true })
    const seal = async (o: Partial<Parameters<typeof lookAtFolder>[1]> = {}): Promise<string> => ((await look(ticket(), o)).shown as Restorable).seal
    const first = await seal()
    expect(await seal()).toBe(first)
    const others = [await seal({ setupCommand: 'npm ci' }), await seal({ setupCommand: 'npm  ci' })]
    await git(repo, ['branch', 'x', await commit(repo, { 'n.txt': 'n' })])
    await git(repo, ['update-ref', 'refs/heads/abc-12-search', 'x'])
    others.push(await seal())
    expect(new Set([first, ...others]).size).toBe(4)
  })

  it('says when Claude Code may have deleted the conversation, and not when nobody knows', async () => {
    await rm(path, { recursive: true })
    const now = 2 * KEPT_MS
    expect(await shown(ticket(), { now, usedAt: KEPT_MS - 1 })).toMatchObject({ isOld: true })
    for (const usedAt of [KEPT_MS, undefined]) expect(await shown(ticket(), { now, ...(usedAt !== undefined && { usedAt }) })).not.toHaveProperty('isOld')
  })
})

describe('the note in the ticket file', () => {
  it('is whole or not there: a damaged one is dropped, and the ticket loads', () => {
    const commitId = 'a'.repeat(40)
    const saved = (lastSeen: unknown): unknown => ticketSchema.parse({ ...ticket(), lastSeen }).lastSeen
    expect(saved({ commit: commitId, branch: 'x', newer: 1 })).toEqual({ commit: commitId, branch: 'x', newer: 1 })
    expect(saved({ commit: commitId })).toEqual({ commit: commitId })
    for (const bad of [{ commit: 'HEAD' }, { commit: '--force' }, { commit: commitId, branch: 7 }, { commit: commitId, branch: '' }, 'x', null]) expect(saved(bad)).toBeUndefined()
  })

  it('what "Remove worktree" gives is enough to bring the folder back', async () => {
    const last = await commit(path, { 'c.txt': 'c\n' })
    await git(repo, ['merge', '-q', 'abc-12-search'])
    const removed = await removeWorktree(repo, path)
    expect(removed).toMatchObject({ ok: true })
    await git(repo, ['branch', '-q', '-D', 'abc-12-search'])
    await restore(ticket({ lastSeen: (removed as { was: Ticket['lastSeen'] }).was }))
    expect(await tip('abc-12-search')).toBe(last)
  })
})
