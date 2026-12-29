import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildClaudeEnv } from '../../src/main/claude/args'
import { git } from '../../src/main/git/git'
import {
  defaultBranch,
  halfDoneAt,
  lastSeenIn,
  listWorktrees,
  ownersOf,
  prepareWorkspace as prepare,
  repoProblem,
  removeWorktree,
  resolveBranch,
  runSetup,
  WorkspaceError,
  workSeenIn,
  worktreeHealth,
  worktreePathFor
} from '../../src/main/git/worktrees'
import { branchNameFor } from '@shared/ticket'

const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com']

/** As the session manager calls it for a Jira ticket: a new branch that has no name yet gets the ticket's. */
function prepareWorkspace(repo: string, o: Parameters<typeof prepare>[1] & { title: string }): ReturnType<typeof prepare> {
  const { title, ...opts } = o
  const branch = opts.branch ?? (opts.mode === 'new-branch' ? branchNameFor({ source: 'jira', key: o.key, title, createdAt: 0 }) : undefined)
  return prepare(repo, { ...opts, branch })
}

async function commit(repo: string, file: string, msg = 'c'): Promise<void> {
  await writeFile(join(repo, file), file)
  await git(repo, ['add', '.'])
  await git(repo, [...ID, 'commit', '-m', msg])
}

async function makeRepo(): Promise<string> {
  const repo = await realpath(await mkdtemp(join(tmpdir(), 'td-wt-')))
  await git(repo, ['init', '-b', 'main'])
  await commit(repo, 'a.txt', 'init')
  return repo
}

async function exists(p: string): Promise<boolean> {
  return stat(p).then(
    () => true,
    () => false
  )
}

/** A clone on `develop`, where the default branch `main` exists only as origin/main. */
async function cloneWithoutLocalMain(): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'td-clone-')))
  const origin = join(root, 'origin.git')
  await git(root, ['init', '-q', '--bare', '-b', 'main', origin])
  await git(repo, ['push', '-q', origin, 'main', 'main:develop'])
  const clone = join(root, 'clone')
  await git(root, ['clone', '-q', '-b', 'develop', origin, clone])
  return clone
}

/** Gives `repo` an origin that holds `branch`, which then exists here only as origin/<branch>. */
async function onlyOnOrigin(branch: string): Promise<void> {
  const origin = await mkdtemp(join(tmpdir(), 'td-origin-'))
  await git(origin, ['init', '-q', '--bare', '-b', 'main'])
  await git(repo, ['remote', 'add', 'origin', origin])
  await git(repo, ['branch', branch])
  await git(repo, ['push', '-q', '-u', 'origin', 'main', branch])
  await git(repo, ['branch', '-q', '-D', branch])
}

/** A repo hook that runs `script` after every checkout, `worktree add` included. */
async function postCheckoutHook(script: string): Promise<void> {
  const hooks = join(repo, '.git', 'hooks')
  await mkdir(hooks, { recursive: true })
  await writeFile(join(hooks, 'post-checkout'), `#!/bin/sh\n${script}\n`)
  await chmod(join(hooks, 'post-checkout'), 0o755)
  await git(repo, ['config', 'core.hooksPath', hooks])
}

/** Writes a small program; returns its folder. */
async function program(dir: string, name: string, script: string): Promise<string> {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, name), `#!/bin/sh\n${script}\n`)
  await chmod(join(dir, name), 0o755)
  return dir
}

let repo: string
beforeEach(async () => {
  repo = await makeRepo()
})
afterEach(() => {
  vi.unstubAllEnvs()
})

describe('worktreePathFor', () => {
  it('puts the worktree under .claude/worktrees', () => {
    expect(worktreePathFor('/r', 'SHOP-123')).toBe('/r/.claude/worktrees/SHOP-123')
  })
  it('rejects keys with path separators or ..', () => {
    for (const k of ['../x', 'a/b', '..', '', 'a\\b']) {
      expect(() => worktreePathFor('/r', k)).toThrow()
    }
  })
})

describe('prepareWorkspace with a symlinked repo path', () => {
  it('detects an occupied worktree path through the symlink', async () => {
    await prepareWorkspace(repo, { mode: 'new-branch', key: 'SHOP-9', title: 'first' })
    const link = `${repo}-link`
    await symlink(repo, link)
    await expect(
      prepareWorkspace(link, { mode: 'new-branch', key: 'SHOP-9', title: 'second', branch: 'other-branch' })
    ).rejects.toThrow(/already a worktree/)
  })
})

describe('prepareWorkspace', () => {
  it('makes no name of its own: without a branch nothing is started', async () => {
    for (const mode of ['new-branch', 'existing-branch'] as const) await expect(prepare(repo, { mode, key: 'SLACK-1' })).rejects.toThrow(`${mode} needs a branch name`)
    expect(await listWorktrees(repo)).toHaveLength(1)
  })

  it('creates a new branch under .claude/worktrees/<key>', async () => {
    const r = await prepareWorkspace(repo, {
      mode: 'new-branch',
      key: 'SHOP-123',
      title: 'Fix retry loop!'
    })
    expect(r).toEqual({
      path: join(repo, '.claude', 'worktrees', 'SHOP-123'),
      branch: 'shop-123-fix-retry-loop',
      reused: false
    })
    expect(await exists(join(r.path, 'a.txt'))).toBe(true)
    expect(await git(r.path, ['branch', '--show-current'])).toBe('shop-123-fix-retry-loop\n')
  })

  it('reuses the worktree when called again for the same ticket', async () => {
    const o = { mode: 'new-branch' as const, key: 'SHOP-1', title: 'x' }
    const a = await prepareWorkspace(repo, o)
    const b = await prepareWorkspace(repo, o)
    expect(b).toEqual({ ...a, reused: true })
  })

  it('new-branch reuses a branch name that exists but is not checked out', async () => {
    await git(repo, ['branch', 'shop-2-x'])
    const r = await prepareWorkspace(repo, { mode: 'new-branch', key: 'SHOP-2', title: 'x' })
    expect(r.reused).toBe(false)
    expect(r.branch).toBe('shop-2-x')
    expect(await git(r.path, ['branch', '--show-current'])).toBe('shop-2-x\n')
  })

  it('existing-branch reuses a worktree already on that branch', async () => {
    const a = await prepareWorkspace(repo, { mode: 'new-branch', key: 'SHOP-3', title: 'y' })
    const b = await prepareWorkspace(repo, {
      mode: 'existing-branch',
      key: 'SHOP-3B',
      title: 'y',
      branch: a.branch
    })
    expect(b).toEqual({ path: a.path, branch: a.branch, reused: true })
  })

  it('existing-branch adds a worktree for a local branch not checked out', async () => {
    await git(repo, ['branch', 'feature'])
    const r = await prepareWorkspace(repo, {
      mode: 'existing-branch',
      key: 'SHOP-4',
      title: 't',
      branch: 'feature'
    })
    expect(r).toEqual({ path: join(repo, '.claude', 'worktrees', 'SHOP-4'), branch: 'feature', reused: false })
  })

  it('existing-branch tracks origin/<branch> when only the remote has it (no fetch)', async () => {
    const origin = await mkdtemp(join(tmpdir(), 'td-origin-'))
    await git(origin, ['init', '--bare', '-b', 'main'])
    await git(repo, ['remote', 'add', 'origin', origin])
    await git(repo, ['branch', 'remote-only'])
    await git(repo, ['push', 'origin', 'remote-only'])
    await git(repo, ['branch', '-D', 'remote-only'])
    await git(repo, ['fetch', 'origin'])
    const r = await prepareWorkspace(repo, {
      mode: 'existing-branch',
      key: 'SHOP-5',
      title: 't',
      branch: 'remote-only'
    })
    expect(r.reused).toBe(false)
    expect(await git(r.path, ['rev-parse', '--abbrev-ref', '@{u}'])).toBe('origin/remote-only\n')
  })

  it('existing-branch fails clearly when the branch exists nowhere', async () => {
    await expect(
      prepareWorkspace(repo, { mode: 'existing-branch', key: 'K-1', title: 't', branch: 'nope' })
    ).rejects.toThrow(/nope/)
  })

  it('existing-branch on the main checkout\'s own branch is refused with a WorkspaceError', async () => {
    await git(repo, ['checkout', '-b', 'feature-x'])
    const err = await prepareWorkspace(repo, { mode: 'existing-branch', key: 'K-1', title: 't', branch: 'feature-x' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(WorkspaceError)
    expect(err).toMatchObject({
      code: 'main-checkout-branch',
      message: 'That branch is checked out in your main folder. Pick another branch, or start with “No repo copy” to read it.'
    })
  })

  it('new-branch naming the main checkout\'s branch is refused the same way', async () => {
    await expect(prepareWorkspace(repo, { mode: 'new-branch', key: 'K-1', title: 't', branch: 'main' })).rejects.toMatchObject({ code: 'main-checkout-branch' })
  })

  it('refuses a worktree that already belongs to another ticket (M13)', async () => {
    const first = await prepareWorkspace(repo, { mode: 'new-branch', key: 'SHOP-1', title: 'one' })
    const owners = new Map([[first.path, 'SHOP-1']])
    const ownerOf = async (p: string): Promise<string | undefined> => owners.get(p)
    await expect(prepareWorkspace(repo, { mode: 'existing-branch', key: 'SHOP-2', title: 'two', branch: first.branch, ownerOf })).rejects.toThrow(
      'This worktree belongs to SHOP-1'
    )
    // Its own ticket gets it back.
    const again = await prepareWorkspace(repo, { mode: 'new-branch', key: 'SHOP-1', title: 'one', ownerOf: async () => undefined })
    expect(again).toMatchObject({ path: first.path, reused: true })
  })

  it('no-copy returns the repo itself on its current branch', async () => {
    const r = await prepareWorkspace(repo, { mode: 'no-copy', key: 'K-2', title: 't' })
    expect(r).toEqual({ path: repo, branch: 'main', reused: true })
  })

  it('a new branch start is on the ticket’s branch, never on main, when only origin/main exists', async () => {
    const clone = await cloneWithoutLocalMain()
    const r = await prepareWorkspace(clone, { mode: 'new-branch', key: 'ABC-1', title: 'x' })
    expect(r.branch).toBe('abc-1-x')
    expect((await git(r.path, ['branch', '--show-current'])).trim()).toBe('abc-1-x')
    // No local main was made, and a plain push has no origin/main to go to.
    expect(await git(clone, ['branch', '--list', 'main'])).toBe('')
    expect((await worktreeHealth(r.path)).hasUpstream).toBe(false)
  })

  it('a new branch starts from the local base branch when there is one, not from a tag with the same name', async () => {
    await git(repo, ['tag', 'main'])
    await commit(repo, 'b.txt')
    const r = await prepareWorkspace(repo, { mode: 'new-branch', key: 'ABC-1', title: 'x' })
    expect(await git(r.path, ['rev-parse', 'HEAD'])).toBe(await git(repo, ['rev-parse', 'refs/heads/main']))
  })

  it('a push from a new branch never goes to main, even when git is set to copy the base branch’s upstream', async () => {
    await onlyOnOrigin('other')
    await git(repo, ['config', 'branch.autoSetupMerge', 'inherit'])
    await git(repo, ['config', 'push.default', 'upstream'])
    const before = await git(repo, ['ls-remote', 'origin', 'refs/heads/main'])
    const r = await prepareWorkspace(repo, { mode: 'new-branch', key: 'ABC-1', title: 'x' })
    expect((await worktreeHealth(r.path)).hasUpstream).toBe(false)
    await commit(r.path, 'work.txt')
    await expect(git(r.path, ['push', '-q'])).rejects.toThrow(/no upstream/)
    expect(await git(repo, ['ls-remote', 'origin', 'refs/heads/main'])).toBe(before)
  })

  it('is not confused by a local branch named like one on origin', async () => {
    await onlyOnOrigin('feature')
    await git(repo, ['remote', 'set-head', 'origin', 'main'])
    const pushed = await git(repo, ['rev-parse', 'HEAD'])
    await commit(repo, 'b.txt')
    await git(repo, ['branch', 'origin/main'])
    await git(repo, ['branch', 'origin/feature'])
    const fresh = await prepareWorkspace(repo, { mode: 'new-branch', key: 'ABC-1', title: 'x' })
    expect(await git(fresh.path, ['branch', '--show-current'])).toBe('abc-1-x\n')
    const existing = await prepareWorkspace(repo, { mode: 'existing-branch', key: 'ABC-2', title: 'x', branch: 'feature' })
    expect(await git(existing.path, ['rev-parse', 'HEAD'])).toBe(pushed)
    expect(await git(existing.path, ['rev-parse', '--symbolic-full-name', '@{u}'])).toBe('refs/remotes/origin/feature\n')
  })

  it('says so when the default branch is neither local nor on origin', async () => {
    const clone = await cloneWithoutLocalMain()
    await git(clone, ['update-ref', '-d', 'refs/remotes/origin/main'])
    await expect(prepareWorkspace(clone, { mode: 'new-branch', key: 'ABC-1', title: 'x' })).rejects.toThrow('Branch main not found locally or on origin')
  })
})

describe('the branch a new worktree is really on', () => {
  it('fails the start and names the branch git checked out instead, leaving no folder behind', async () => {
    await postCheckoutHook('git symbolic-ref HEAD refs/heads/other')
    await git(repo, ['branch', 'other'])
    const err = await prepareWorkspace(repo, { mode: 'new-branch', key: 'ABC-1', title: 'x' }).catch((e: unknown) => e as Error)
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toMatch(/is on other, not on abc-1-x/)
    expect(await exists(worktreePathFor(repo, 'ABC-1'))).toBe(false)
    expect((await listWorktrees(repo)).length).toBe(1)
    // Branches are never deleted.
    expect(await resolveBranch(repo, 'abc-1-x')).toBe('abc-1-x')
  })

  it('checks a start on an existing branch too, a detached HEAD included', async () => {
    await git(repo, ['branch', 'feature'])
    // Hooks off inside the hook: this checkout would run it again, without end.
    await postCheckoutHook('git -c core.hooksPath=/dev/null checkout -q --detach')
    await expect(prepareWorkspace(repo, { mode: 'existing-branch', key: 'ABC-1', title: 'x', branch: 'feature' })).rejects.toThrow(
      /is on a detached HEAD, not on feature/
    )
    expect(await exists(worktreePathFor(repo, 'ABC-1'))).toBe(false)
  })

  it('leaves the folder, and names it, when it holds files git would have to be forced to delete', async () => {
    await git(repo, ['branch', 'other'])
    await git(repo, ['config', 'status.showUntrackedFiles', 'no'])
    await postCheckoutHook('git symbolic-ref HEAD refs/heads/other; echo kept > made-by-hook.txt')
    const path = worktreePathFor(repo, 'ABC-1')
    const err = await prepareWorkspace(repo, { mode: 'new-branch', key: 'ABC-1', title: 'x' }).catch((e: unknown) => e as Error)
    expect((err as Error).message).toContain('is on other, not on abc-1-x')
    expect((err as Error).message).toContain(`could not be removed: ${path}`)
    expect(await exists(join(path, 'made-by-hook.txt'))).toBe(true)
  })

  it('never reuses a folder that lost its .git file: git there means the main folder and its branch', async () => {
    const first = await prepareWorkspace(repo, { mode: 'new-branch', key: 'ABC-1', title: 'x' })
    await rm(join(first.path, '.git'))
    await expect(prepareWorkspace(repo, { mode: 'new-branch', key: 'ABC-1', title: 'x' })).rejects.toThrow(/is on main, not on abc-1-x/)
    expect(await exists(join(first.path, 'a.txt'))).toBe(true)
  })
})

describe('resolveBranch', () => {
  beforeEach(async () => {
    await git(repo, ['branch', 'Fix-Login'])
  })

  it('gives the exact name, or nothing', async () => {
    await git(repo, ['config', 'core.ignorecase', 'false'])
    expect(await resolveBranch(repo, 'Fix-Login')).toBe('Fix-Login')
    expect(await resolveBranch(repo, 'fix-login')).toBeUndefined()
    expect(await resolveBranch(repo, 'nope')).toBeUndefined()
  })

  it('with core.ignorecase on, finds the one branch that differs only in case, under its real spelling', async () => {
    await git(repo, ['config', 'core.ignorecase', 'true'])
    expect(await resolveBranch(repo, 'fix-login')).toBe('Fix-Login')
    expect(await resolveBranch(repo, 'fix-logi')).toBeUndefined()
  })

  it('prefers the exact name, and does not guess between two others', async () => {
    await git(repo, ['config', 'core.ignorecase', 'true'])
    // Packed, so both spellings exist on a case-insensitive disk too.
    await git(repo, ['pack-refs', '--all'])
    await git(repo, ['branch', 'fix-login'])
    expect(await resolveBranch(repo, 'fix-login')).toBe('fix-login')
    expect(await resolveBranch(repo, 'Fix-Login')).toBe('Fix-Login')
    expect(await resolveBranch(repo, 'FIX-LOGIN')).toBeUndefined()
  })
})

describe('a branch name typed in another case', () => {
  beforeEach(async () => {
    await git(repo, ['config', 'core.ignorecase', 'true'])
  })

  it('a branch name in another case is the same branch on a case-insensitive disk, not a second checkout of it', async (ctx) => {
    if (!(await exists(join(repo, 'A.TXT')))) return ctx.skip()
    await git(repo, ['checkout', '-q', '-b', 'shop-7-fix'])
    const started = await prepareWorkspace(repo, { mode: 'existing-branch', key: 'SHOP-7', title: 'x', branch: 'SHOP-7-fix' }).catch(() => null)
    if (started !== null) await commit(started.path, 'claude.txt')
    const inMainFolder = (await git(repo, ['status', '--porcelain', '--untracked-files=no'])).trim()
    expect(inMainFolder, 'nothing the user did not do is staged in their main folder').toBe('')
  })

  it('is refused when that branch is checked out in the main folder, whichever side has the other spelling', async (ctx) => {
    await git(repo, ['checkout', '-q', '-b', 'shop-7-fix'])
    const start = (branch: string) => prepareWorkspace(repo, { mode: 'existing-branch', key: 'SHOP-7', title: 'x', branch })
    await expect(start('SHOP-7-fix')).rejects.toMatchObject({ code: 'main-checkout-branch' })
    if (!(await exists(join(repo, 'A.TXT')))) return ctx.skip()
    // `git checkout SHOP-7-fix` by hand leaves HEAD with that spelling.
    await git(repo, ['checkout', '-q', 'main'])
    await git(repo, ['checkout', '-q', 'SHOP-7-fix'])
    expect((await listWorktrees(repo))[0]?.branch).toBe('SHOP-7-fix')
    await expect(start('shop-7-fix')).rejects.toMatchObject({ code: 'main-checkout-branch' })
  })

  it('is refused when that branch’s worktree belongs to another ticket', async () => {
    const first = await prepareWorkspace(repo, { mode: 'new-branch', key: 'SHOP-1', title: 'one' })
    const ownerOf = async (p: string): Promise<string | undefined> => (p === first.path ? 'SHOP-1' : undefined)
    await expect(prepareWorkspace(repo, { mode: 'existing-branch', key: 'SHOP-2', title: 'two', branch: 'SHOP-1-ONE', ownerOf })).rejects.toThrow(
      'This worktree belongs to SHOP-1'
    )
  })

  // The name in the form of the team has the key in capitals, and a branch of an older start has it in small letters.
  it('takes a new branch’s name for taken when only the capitals differ, and goes on on that branch', async () => {
    await git(repo, ['branch', 'shop-241-fix'])
    const r = await prepareWorkspace(repo, { mode: 'new-branch', key: 'SHOP-241', title: 'x', branch: 'SHOP-241-fix' })
    expect(r.branch).toBe('shop-241-fix')
    expect((await git(repo, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/'])).split('\n')).not.toContain('SHOP-241-fix')
  })

  it('starts on the branch under its real spelling', async () => {
    await git(repo, ['branch', 'Fix-Login'])
    const r = await prepareWorkspace(repo, { mode: 'existing-branch', key: 'SHOP-3', title: 'x', branch: 'fix-login' })
    expect(r.branch).toBe('Fix-Login')
    expect(await git(r.path, ['branch', '--show-current'])).toBe('Fix-Login\n')
  })

  it('takes the real spelling from origin when the branch is only there, for the local branch and its upstream', async () => {
    await onlyOnOrigin('shop-8-fix')
    const r = await prepareWorkspace(repo, { mode: 'existing-branch', key: 'SHOP-8', title: 'x', branch: 'SHOP-8-fix' })
    expect(r.branch).toBe('shop-8-fix')
    expect(await git(r.path, ['branch', '--show-current'])).toBe('shop-8-fix\n')
    expect(await git(repo, ['config', 'branch.shop-8-fix.merge'])).toBe('refs/heads/shop-8-fix\n')
    expect(await resolveBranch(repo, 'SHOP-8-fix')).toBe('shop-8-fix')
  })
})

describe('a worktree whose folder is gone', () => {
  it('never reuses a worktree whose folder is gone', async () => {
    const first = await prepareWorkspace(repo, { mode: 'new-branch', key: 'ABC-1', title: 'x' })
    await commit(first.path, 'work.txt')
    await rm(first.path, { recursive: true, force: true, maxRetries: 5 })
    const again = await prepareWorkspace(repo, { mode: 'new-branch', key: 'ABC-1', title: 'x' })
    expect(await stat(again.path).then(() => 'folder exists', () => 'folder is missing')).toBe('folder exists')
    expect(again).toEqual({ ...first, reused: false })
    // The branch, and the work committed on it, came back.
    expect(await exists(join(again.path, 'work.txt'))).toBe(true)
  })

  it('makes room for a start on another branch in the same folder', async () => {
    const first = await prepareWorkspace(repo, { mode: 'new-branch', key: 'ABC-1', title: 'x' })
    await rm(first.path, { recursive: true, force: true, maxRetries: 5 })
    const again = await prepareWorkspace(repo, { mode: 'new-branch', key: 'ABC-1', title: 'x', branch: 'second-try' })
    expect(again).toEqual({ path: first.path, branch: 'second-try', reused: false })
    expect(await resolveBranch(repo, first.branch)).toBe(first.branch)
  })

  it('leaves another ticket’s entry alone, on its branch or in the folder', async () => {
    const first = await prepareWorkspace(repo, { mode: 'new-branch', key: 'ABC-1', title: 'x' })
    await rm(first.path, { recursive: true, force: true, maxRetries: 5 })
    const ownerOf = async (): Promise<string | undefined> => 'ABC-9'
    for (const branch of [first.branch, 'second-try']) {
      await expect(prepareWorkspace(repo, { mode: 'new-branch', key: 'ABC-1', title: 'x', branch, ownerOf })).rejects.toThrow('This worktree belongs to ABC-9')
    }
    expect((await listWorktrees(repo)).map((w) => w.path)).toContain(first.path)
  })

  it('outside .claude/worktrees is never cleared by a start: it may be on a drive that is not connected', async () => {
    const elsewhere = join(await realpath(await mkdtemp(join(tmpdir(), 'td-drive-'))), 'spike')
    await git(repo, ['worktree', 'add', '-q', '-b', 'spike', elsewhere])
    await rm(elsewhere, { recursive: true, force: true, maxRetries: 5 })
    const start = prepareWorkspace(repo, { mode: 'existing-branch', key: 'ABC-1', title: 'x', branch: 'spike' })
    await expect(start).rejects.toThrow(`its folder is gone: ${elsewhere}`)
    expect((await listWorktrees(repo)).map((w) => w.path)).toContain(elsewhere)
    expect(await exists(worktreePathFor(repo, 'ABC-1'))).toBe(false)
  })

  it('outside .claude/worktrees comes with a command that can be pasted as it is, whatever the drive is called', async () => {
    const drive = join(await realpath(await mkdtemp(join(tmpdir(), 'td-drive-'))), "Sam's old $HOME drive")
    const elsewhere = join(drive, 'spike')
    await git(repo, ['worktree', 'add', '-q', '-b', 'spike', elsewhere])
    await rm(drive, { recursive: true, force: true, maxRetries: 5 })
    const start = (): Promise<unknown> => prepareWorkspace(repo, { mode: 'existing-branch', key: 'ABC-1', title: 'x', branch: 'spike' })
    const message = await start().then(() => '', (e: Error) => e.message)
    const command = /“(git worktree remove .+)”/.exec(message)?.[1] ?? 'exit 1'
    expect(await runSetup(repo, command).done).toEqual({ ok: true, output: '' })
    expect(await start()).toMatchObject({ branch: 'spike', reused: false })
  })

  it('is reported as missing, not as clean', async () => {
    const a = await prepareWorkspace(repo, { mode: 'new-branch', key: 'P-1', title: 'p' })
    await rm(a.path, { recursive: true, force: true, maxRetries: 5 })
    expect(await worktreeHealth(a.path)).toEqual({ dirty: false, unpushed: null, hasUpstream: false, missing: true })
  })

  it('Remove clears its entry without --force and keeps the branch, unpushed commits and all', async () => {
    const a = await prepareWorkspace(repo, { mode: 'new-branch', key: 'P-2', title: 'p' })
    await commit(a.path, 'work.txt')
    const other = await prepareWorkspace(repo, { mode: 'new-branch', key: 'P-3', title: 'p' })
    await rm(a.path, { recursive: true, force: true, maxRetries: 5 })
    await rm(other.path, { recursive: true, force: true, maxRetries: 5 })
    expect(await removeWorktree(repo, a.path)).toMatchObject({ ok: true })
    // Only its own entry goes.
    expect((await listWorktrees(repo)).map((w) => w.path)).toEqual([repo, other.path])
    expect(await git(repo, ['show', `${a.branch}:work.txt`])).toBe('work.txt')
  })

  it('Remove refuses while commits on a detached HEAD are kept by that entry alone', async () => {
    const path = join(repo, '.claude', 'worktrees', 'DET-1')
    await git(repo, ['worktree', 'add', '-q', '--detach', path])
    await commit(path, 'work.txt')
    const head = (await git(path, ['rev-parse', 'HEAD'])).trim()
    await rm(path, { recursive: true, force: true, maxRetries: 5 })
    const r = await removeWorktree(repo, path)
    expect(r).toMatchObject({ ok: false, reason: expect.stringContaining(head) })
    await git(repo, ['branch', 'rescued', head])
    expect(await removeWorktree(repo, path)).toMatchObject({ ok: true })
  })
})

describe('a folder that is no repository', () => {
  it('is told in plain words, by the start and by the list of worktrees', async () => {
    const plain = await realpath(await mkdtemp(join(tmpdir(), 'td-plain-')))
    const said = `${plain} is not a git repository. Pick the folder of one repository.`
    await expect(listWorktrees(plain)).rejects.toThrow(said)
    await expect(prepareWorkspace(plain, { mode: 'new-branch', key: 'TD-1', title: 'x' })).rejects.toThrow(said)
    await expect(prepareWorkspace(plain, { mode: 'no-copy', key: 'TD-1', title: 'x' })).rejects.toThrow(said)
    expect(await repoProblem(plain)).toBe(said)
    await rm(plain, { recursive: true, force: true, maxRetries: 5 })
    expect(await repoProblem(plain)).toBe(`${plain} is no longer there.`)
    await expect(listWorktrees(plain)).rejects.toThrow(`${plain} is no longer there.`)
  })

  it('nothing is said of a repository, of a folder in one, and when git fails for another reason', async () => {
    const repo = await makeRepo()
    await mkdir(join(repo, 'packages'))
    expect(await repoProblem(repo)).toBeUndefined()
    expect(await repoProblem(join(repo, 'packages'))).toBeUndefined()
    await writeFile(join(repo, '.git', 'config'), '[broken')
    expect(await repoProblem(repo)).toBeUndefined()
    await rm(repo, { recursive: true, force: true, maxRetries: 5 })
  })
})

describe('listWorktrees', () => {
  it('parses main, a branch worktree, detached HEAD and locked entries', async () => {
    const a = await prepareWorkspace(repo, { mode: 'new-branch', key: 'A-1', title: 'a' })
    const det = join(repo, '.claude', 'worktrees', 'DET-1')
    await git(repo, ['worktree', 'add', '--detach', det])
    const lk = join(repo, '.claude', 'worktrees', 'LK-1')
    await git(repo, ['worktree', 'add', '-b', 'lk', lk])
    await git(repo, ['worktree', 'lock', lk])

    const list = await listWorktrees(repo)
    const by = (p: string) => list.find((w) => w.path === p)
    expect(list[0]).toMatchObject({ path: repo, branch: 'main', isMain: true, locked: false })
    expect(by(a.path)).toMatchObject({ branch: a.branch, isMain: false })
    expect(by(det)).toMatchObject({ branch: null, isMain: false })
    expect(by(det)?.head).toMatch(/^[0-9a-f]{40}$/)
    expect(by(lk)).toMatchObject({ branch: 'lk', locked: true })
  })

  it('marks a worktree whose folder vanished as prunable', async () => {
    const a = await prepareWorkspace(repo, { mode: 'new-branch', key: 'P-1', title: 'p' })
    const { rm } = await import('node:fs/promises')
    await rm(a.path, { recursive: true })
    const w = (await listWorktrees(repo)).find((x) => x.path === a.path)
    expect(w?.prunable).toBe(true)
  })
})

describe('defaultBranch', () => {
  it('uses main, then master, without a remote', async () => {
    expect(await defaultBranch(repo)).toBe('main')
    await git(repo, ['branch', '-m', 'main', 'master'])
    expect(await defaultBranch(repo)).toBe('master')
  })

  it('prefers origin/HEAD', async () => {
    const origin = await mkdtemp(join(tmpdir(), 'td-origin-'))
    await git(origin, ['init', '--bare', '-b', 'main'])
    await git(repo, ['remote', 'add', 'origin', origin])
    await git(repo, ['branch', 'trunk'])
    await git(repo, ['push', 'origin', 'main', 'trunk'])
    await git(repo, ['fetch', 'origin'])
    await git(repo, ['remote', 'set-head', 'origin', 'trunk'])
    expect(await defaultBranch(repo)).toBe('trunk')
    // A local branch with that very name makes git's short name longer.
    await git(repo, ['branch', 'origin/trunk'])
    expect(await defaultBranch(repo)).toBe('trunk')
  })
})

describe('worktreeHealth', () => {
  it('reports dirty and no upstream as null', async () => {
    expect(await worktreeHealth(repo)).toEqual({ dirty: false, changes: 0, unpushed: null, hasUpstream: false })
    await writeFile(join(repo, 'new.txt'), 'x')
    expect(await worktreeHealth(repo)).toMatchObject({ dirty: true, changes: 1 })
  })

  it('counts untracked files one by one, even when the user’s git config hides them', async () => {
    await git(repo, ['config', 'status.showUntrackedFiles', 'no'])
    await mkdir(join(repo, 'new'))
    await writeFile(join(repo, 'new', 'one.ts'), '1')
    await writeFile(join(repo, 'new', 'two.ts'), '2')
    expect(await worktreeHealth(repo)).toMatchObject({ dirty: true, changes: 2 })
  })

  it('never writes the index, so it cannot get in the way of a commit made at the same moment', async () => {
    const index = join(repo, '.git', 'index')
    const before = await readFile(index)
    // A file whose time changed but not its content: a plain `git status` would refresh the index.
    await utimes(join(repo, 'a.txt'), new Date(2020, 0, 1), new Date(2020, 0, 1))
    await worktreeHealth(repo)
    expect((await readFile(index)).equals(before)).toBe(true)
  })

  it('counts commits ahead of the upstream', async () => {
    const origin = await mkdtemp(join(tmpdir(), 'td-origin-'))
    await git(origin, ['init', '--bare', '-b', 'main'])
    await git(repo, ['remote', 'add', 'origin', origin])
    await git(repo, ['push', '-u', 'origin', 'main'])
    expect(await worktreeHealth(repo)).toEqual({ dirty: false, changes: 0, unpushed: 0, hasUpstream: true })
    await commit(repo, 'b.txt')
    await commit(repo, 'c.txt')
    expect((await worktreeHealth(repo)).unpushed).toBe(2)
  })
})

describe('removeWorktree', () => {
  it('refuses a dirty worktree and leaves the folder', async () => {
    const a = await prepareWorkspace(repo, { mode: 'new-branch', key: 'R-1', title: 'r' })
    await writeFile(join(a.path, 'wip.txt'), 'x')
    const r = await removeWorktree(repo, a.path)
    expect(r).toEqual({ ok: false, reason: 'has uncommitted changes' })
    expect(await exists(a.path)).toBe(true)
  })

  it('removes a clean worktree but keeps the branch', async () => {
    const a = await prepareWorkspace(repo, { mode: 'new-branch', key: 'R-2', title: 'r' })
    expect(await removeWorktree(repo, a.path)).toMatchObject({ ok: true })
    expect(await exists(a.path)).toBe(false)
    expect(await git(repo, ['branch', '--list', a.branch])).toContain(a.branch)
  })

  it('refuses commits that exist on no remote (no upstream)', async () => {
    const a = await prepareWorkspace(repo, { mode: 'new-branch', key: 'R-3', title: 'r' })
    await commit(a.path, 'work.txt')
    const r = await removeWorktree(repo, a.path)
    expect(r).toEqual({ ok: false, reason: 'has 1 unpushed commits' })
    expect(await exists(a.path)).toBe(true)
  })

  it('refuses commits ahead of the upstream', async () => {
    const origin = await mkdtemp(join(tmpdir(), 'td-origin-'))
    await git(origin, ['init', '--bare', '-b', 'main'])
    await git(repo, ['remote', 'add', 'origin', origin])
    const a = await prepareWorkspace(repo, { mode: 'new-branch', key: 'R-4', title: 'r' })
    await git(a.path, ['push', '-u', 'origin', a.branch])
    expect(await removeWorktree(repo, a.path)).toMatchObject({ ok: true })
    const b = await prepareWorkspace(repo, { mode: 'existing-branch', key: 'R-5', title: 'r', branch: a.branch })
    await commit(b.path, 'more.txt')
    expect(await removeWorktree(repo, b.path)).toEqual({ ok: false, reason: 'has 1 unpushed commits' })
  })

  describe('of a branch whose upstream is gone, as after a squash merge', () => {
    async function merged(): Promise<string> {
      const origin = await mkdtemp(join(tmpdir(), 'td-origin-'))
      await git(origin, ['init', '--bare', '-b', 'main'])
      await git(repo, ['remote', 'add', 'origin', origin])
      const a = await prepareWorkspace(repo, { mode: 'new-branch', key: 'R-7', title: 'r' })
      await commit(a.path, 'work.txt')
      await git(a.path, ['push', '-u', 'origin', a.branch])
      await git(repo, ['push', 'origin', `:${a.branch}`])
      await git(repo, ['fetch', '--prune'])
      return a.path
    }
    it('allows it: the branch keeps the commits', async () => {
      const path = await merged()
      const head = (await git(path, ['rev-parse', 'HEAD'])).trim()
      expect(await removeWorktree(repo, path)).toMatchObject({ ok: true })
      expect(await git(repo, ['branch', '--contains', head])).toContain('r-7-r')
    })
    it('refuses it where no branch is checked out', async () => {
      const path = await merged()
      await git(path, ['switch', '--detach'])
      await commit(path, 'loose.txt')
      expect(await removeWorktree(repo, path)).toEqual({ ok: false, reason: 'has 1 unpushed commits' })
    })
    it('refuses it when the upstream was only another branch here, which was never pushed', async () => {
      const a = await prepareWorkspace(repo, { mode: 'new-branch', key: 'R-8', title: 'r' })
      await commit(a.path, 'work.txt')
      await git(repo, ['branch', 'base'])
      await git(a.path, ['branch', '-u', 'base'])
      await git(repo, ['branch', '-D', 'base'])
      expect(await removeWorktree(repo, a.path)).toEqual({ ok: false, reason: 'has 1 unpushed commits' })
    })
  })

  it('allows removal once the work is pushed (no upstream configured)', async () => {
    const origin = await mkdtemp(join(tmpdir(), 'td-origin-'))
    await git(origin, ['init', '--bare', '-b', 'main'])
    await git(repo, ['remote', 'add', 'origin', origin])
    const a = await prepareWorkspace(repo, { mode: 'new-branch', key: 'R-6', title: 'r' })
    await commit(a.path, 'work.txt')
    await git(a.path, ['push', 'origin', a.branch])
    expect(await removeWorktree(repo, a.path)).toMatchObject({ ok: true })
  })

  it('refuses the main worktree', async () => {
    expect(await removeWorktree(repo, repo)).toEqual({ ok: false, reason: 'is the main worktree' })
  })

  it('refuses a path that is not a worktree of the repo', async () => {
    const other = await mkdtemp(join(tmpdir(), 'td-other-'))
    await mkdir(join(other, 'x'))
    const r = await removeWorktree(repo, join(other, 'x'))
    expect(r.ok).toBe(false)
  })

  it('never deletes another worktree (with uncommitted work) that sits inside the one being removed', async () => {
    await writeFile(join(repo, '.gitignore'), '.claude/worktrees/\n')
    await commit(repo, 'b.txt', 'ignore worktrees')
    const outer = await prepareWorkspace(repo, { mode: 'new-branch', key: 'ABC-1', title: 'outer' })
    const inner = join(outer.path, '.claude', 'worktrees', 'helper')
    await git(outer.path, ['worktree', 'add', '-q', '-b', 'helper', inner])
    await writeFile(join(inner, 'new.txt'), 'hours of uncommitted work')
    expect((await listWorktrees(repo)).map((w) => w.path)).toContain(inner)
    expect((await worktreeHealth(inner)).dirty).toBe(true)

    const r = await removeWorktree(repo, outer.path)
    expect(await exists(join(inner, 'new.txt')), 'the inner worktree and its uncommitted file still exist').toBe(true)
    expect(r).toEqual({ ok: false, reason: `contains another worktree, ${inner}; remove that one first` })
  })

  it('is not stopped by a worktree next to it whose name starts the same', async () => {
    const a = await prepareWorkspace(repo, { mode: 'new-branch', key: 'ABC-1', title: 'r' })
    const b = await prepareWorkspace(repo, { mode: 'new-branch', key: 'ABC-10', title: 'r' })
    expect(await removeWorktree(repo, a.path)).toMatchObject({ ok: true })
    expect(await exists(b.path)).toBe(true)
  })

  it('refuses a worktree with untracked files even when the user’s git config hides them', async () => {
    await git(repo, ['config', 'status.showUntrackedFiles', 'no'])
    const w = await prepareWorkspace(repo, { mode: 'new-branch', key: 'ABC-1', title: 'x' })
    await writeFile(join(w.path, 'new-module.ts'), 'export const work = 1\n')
    const result = await removeWorktree(repo, w.path)
    expect(result, 'Remove must refuse').toMatchObject({ ok: false })
    expect(await exists(join(w.path, 'new-module.ts'))).toBe(true)
  })

  it.each(['skip-worktree', 'assume-unchanged'])('refuses edits that git status hides, in a file marked %s, and names the file', async (mark) => {
    await commit(repo, 'local settings.yml')
    const w = await prepareWorkspace(repo, { mode: 'new-branch', key: 'ABC-1', title: 'x' })
    await git(w.path, ['update-index', `--${mark}`, 'a.txt', 'local settings.yml'])
    await writeFile(join(w.path, 'local settings.yml'), 'my own values')
    expect((await worktreeHealth(w.path)).dirty).toBe(false)
    const r = await removeWorktree(repo, w.path)
    expect(r).toMatchObject({ ok: false, reason: expect.stringContaining('local settings.yml') })
    expect(r).not.toMatchObject({ reason: expect.stringContaining('a.txt') })
    expect(await readFile(join(w.path, 'local settings.yml'), 'utf8')).toBe('my own values')
    // The mark is the user's: looking does not take it away.
    expect(await git(w.path, ['ls-files', '-v'])).not.toMatch(/^H /m)
    // What the message says to do works.
    await rm(join(w.path, 'local settings.yml'))
    expect(await removeWorktree(repo, w.path)).toMatchObject({ ok: true })
  })

  it('removes a worktree whose marked files were not edited, or are not there (a sparse checkout)', async () => {
    await mkdir(join(repo, 'big'))
    await commit(repo, 'big/b.txt')
    const marked = await prepareWorkspace(repo, { mode: 'new-branch', key: 'ABC-1', title: 'x' })
    await git(marked.path, ['update-index', '--skip-worktree', 'a.txt'])
    await git(marked.path, ['update-index', '--assume-unchanged', 'big/b.txt'])
    await git(repo, ['config', 'diff.autoRefreshIndex', 'false'])
    await utimes(join(marked.path, 'a.txt'), new Date(2020, 0, 1), new Date(2020, 0, 1))
    expect(await removeWorktree(repo, marked.path)).toMatchObject({ ok: true })
    const sparse = await prepareWorkspace(repo, { mode: 'new-branch', key: 'ABC-2', title: 'x' })
    await git(sparse.path, ['sparse-checkout', 'set', '--cone', 'nothing'])
    expect(await exists(join(sparse.path, 'big'))).toBe(false)
    expect(await removeWorktree(repo, sparse.path)).toMatchObject({ ok: true })
  })

  describe('with core.ignoreStat on, where git marks files assume-unchanged by itself', () => {
    const ignoreStat = (): Promise<string> => git(repo, ['config', 'core.ignoreStat', 'true'])
    const make = async (): Promise<string> => (await prepareWorkspace(repo, { mode: 'new-branch', key: 'ABC-1', title: 'x' })).path
    const touch = (path: string): Promise<void> => utimes(join(path, 'a.txt'), new Date(2020, 0, 1), new Date(2020, 0, 1))

    it.each<[string, () => Promise<string>]>([
      ['marked skip-worktree', async () => {
        await ignoreStat()
        const path = await make()
        await git(path, ['update-index', '--skip-worktree', 'a.txt'])
        return path
      }],
      ['marked assume-unchanged', async () => {
        await ignoreStat()
        const path = await make()
        await git(path, ['update-index', '--assume-unchanged', 'a.txt'])
        return path
      }],
      ['the user never marked', async () => {
        await ignoreStat()
        return make()
      }],
      ['in a worktree made before the setting', async () => {
        const path = await make()
        await ignoreStat()
        // git marks a file when it next writes it: here the user undoes a change.
        await writeFile(join(path, 'a.txt'), 'a change')
        await git(path, ['checkout', '-q', '--', 'a.txt'])
        return path
      }]
    ])('refuses an edit in a file %s, and names the file', async (_name, setUp) => {
      const path = await setUp()
      await writeFile(join(path, 'a.txt'), 'my own values')
      expect((await worktreeHealth(path)).dirty).toBe(false)
      expect(await removeWorktree(repo, path)).toMatchObject({ ok: false, reason: expect.stringContaining('git hides, in a.txt ') })
      expect(await readFile(join(path, 'a.txt'), 'utf8')).toBe('my own values')
    })

    it('removes a worktree without edits', async () => {
      await ignoreStat()
      const path = await make()
      await touch(path)
      expect(await removeWorktree(repo, path)).toMatchObject({ ok: true })
    })
  })

  it('leaves nothing behind in the worktree’s git folder after a refusal, also with core.splitIndex on', async () => {
    await commit(repo, 'b.txt')
    await git(repo, ['config', 'core.splitIndex', 'true'])
    const { path } = await prepareWorkspace(repo, { mode: 'new-branch', key: 'ABC-1', title: 'x' })
    // b.txt is marked and not edited: comparing it is what makes `git diff` write an index.
    await git(path, ['update-index', '--skip-worktree', 'a.txt', 'b.txt'])
    await writeFile(join(path, 'a.txt'), 'my own values')
    const gitFolder = (await git(path, ['rev-parse', '--absolute-git-dir'])).trim()
    const before = (await readdir(gitFolder)).sort()
    expect(await removeWorktree(repo, path)).toMatchObject({ ok: false, reason: expect.stringContaining('a.txt') })
    expect((await readdir(gitFolder)).sort()).toEqual(before)
  })

  it('looks no further than one listing when no file is marked', async () => {
    const w = await prepareWorkspace(repo, { mode: 'new-branch', key: 'ABC-1', title: 'x' })
    const log = join(await mkdtemp(join(tmpdir(), 'td-trace-')), 'trace')
    vi.stubEnv('GIT_TRACE', log)
    expect(await removeWorktree(repo, w.path)).toMatchObject({ ok: true })
    const trace = await readFile(log, 'utf8')
    expect(trace.match(/built-in: git ls-files/g)?.length).toBe(1)
    expect(trace).not.toContain('update-index')
  })

  it('reports git refusing a locked worktree', async () => {
    const a = await prepareWorkspace(repo, { mode: 'new-branch', key: 'R-7', title: 'r' })
    await git(repo, ['worktree', 'lock', a.path])
    const r = await removeWorktree(repo, a.path)
    expect(r.ok).toBe(false)
    expect(await exists(a.path)).toBe(true)
  })
})

describe('runSetup', () => {
  it('captures stdout and stderr and reports failure', async () => {
    const ok = await runSetup(repo, 'echo out; echo err 1>&2').done
    expect(ok.ok).toBe(true)
    expect(ok.output).toContain('out')
    expect(ok.output).toContain('err')
    const bad = await runSetup(repo, 'echo nope; exit 3').done
    expect(bad.ok).toBe(false)
    expect(bad.output).toContain('nope')
  })

  it('does not hang on a command that reads stdin', async () => {
    const r = await runSetup(repo, 'cat; echo done', 5000).done
    expect(r.ok).toBe(true)
    expect(r.output).toContain('done')
  })

  it('runs in the given folder', async () => {
    const r = await runSetup(repo, 'pwd').done
    expect(r.output.trim()).toBe(repo)
  })

  it('kills the command on timeout', async () => {
    const t0 = Date.now()
    const r = await runSetup(repo, 'sleep 25', 200).done
    expect(r.ok).toBe(false)
    expect(r.output).toMatch(/timed out/)
    // Far from both ends: a busy Mac can take seconds to start a program and to end it.
    expect(Date.now() - t0).toBeLessThan(15_000)
  })

  it('caps output at 200 KB', async () => {
    const r = await runSetup(repo, 'head -c 400000 /dev/zero | tr "\\0" x').done
    expect(r.output.length).toBeLessThanOrEqual(200 * 1024)
  })

  it('finds the same programs Claude Code does from a Finder launch', async () => {
    const home = await mkdtemp(join(tmpdir(), 'td-home-'))
    const bin = await program(join(home, '.local', 'bin'), 'td-setup-tool', 'echo found')
    vi.stubEnv('HOME', home)
    vi.stubEnv('PATH', '/usr/bin:/bin:/usr/sbin:/sbin')
    expect(buildClaudeEnv(process.env, { token: 't' })['PATH']).toContain(bin)
    expect(await runSetup(repo, 'td-setup-tool').done).toMatchObject({ ok: true })
  })
  it('has the port of its ticket under the name of the setting, and none that the app itself was started with', async () => {
    process.env['TD_PORT'] = '41990'
    try {
      const said = async (port: { name: string; value: number | undefined } | undefined): Promise<string> => (await runSetup(repo, 'echo "[$TD_PORT] [$WEB_PORT]"', undefined, port).done).output.trim()
      expect(await said({ name: 'WEB_PORT', value: 41020 })).toBe('[] [41020]')
      expect(await said({ name: 'TD_PORT', value: 41020 })).toBe('[41020] []')
      expect(await said(undefined)).toBe('[] []')
    } finally {
      delete process.env['TD_PORT']
    }
  })
})

describe('git', () => {
  it('finds the same programs Claude Code does from a Finder launch, such as git-lfs', async () => {
    const home = await mkdtemp(join(tmpdir(), 'td-home-'))
    await program(join(home, '.local', 'bin'), 'git-td-tool', 'echo found')
    vi.stubEnv('HOME', home)
    vi.stubEnv('PATH', '/usr/bin:/bin:/usr/sbin:/sbin')
    expect(await git(repo, ['td-tool'])).toBe('found\n')
  })

  it('takes no optional lock for a read, and keeps git’s normal locking for everything that writes', async () => {
    const bin = await program(await mkdtemp(join(tmpdir(), 'td-git-')), 'git', 'printf %s "${GIT_OPTIONAL_LOCKS-normal}"')
    vi.stubEnv('PATH', `${bin}:${process.env['PATH']}`)
    vi.stubEnv('GIT_OPTIONAL_LOCKS', undefined)
    const reads = [['status', '--porcelain'], ['-c', 'core.quotepath=false', 'diff', '-U0'], ['rev-list', '--count', 'HEAD'], ['ls-files', '--others']]
    for (const args of reads) expect(await git(repo, args), args.join(' ')).toBe('0')
    const writes = [['worktree', 'add', '/x', 'status'], ['-c', 'status.showUntrackedFiles=all', 'worktree', 'remove', '/x'], ['commit', '-m', 'diff']]
    for (const args of writes) expect(await git(repo, args), args.join(' ')).toBe('normal')
  })
})

describe('what a worktree was at, for the day when it is gone', () => {
  const tip = async (path: string): Promise<string> => (await git(path, ['rev-parse', 'HEAD'])).trim()

  it('is read from the folder, also on another branch or on none, and never from the main checkout around a plain folder', async () => {
    const { path } = await prepareWorkspace(repo, { mode: 'new-branch', key: 'A-1', title: 'x' })
    await commit(path, 'b.txt')
    expect(await lastSeenIn(path, repo)).toEqual({ commit: await tip(path), branch: 'a-1-x' })
    await git(path, ['switch', '-q', '-c', 'by/hand'])
    expect(await lastSeenIn(path, repo)).toEqual({ commit: await tip(path), branch: 'by/hand' })
    await git(path, ['switch', '-q', '--detach'])
    expect(await lastSeenIn(path, repo)).toEqual({ commit: await tip(path) })
    await rm(path, { recursive: true })
    await mkdir(path)
    expect(await lastSeenIn(path, repo)).toBeUndefined()
    const other = await makeRepo()
    expect(await lastSeenIn(other, repo)).toBeUndefined()
    await rm(other, { recursive: true, force: true, maxRetries: 5 })
  })

  it('comes with a removed worktree, whether its folder was there or not', async () => {
    for (const isThere of [true, false]) {
      const { path } = await prepareWorkspace(repo, { mode: 'new-branch', key: 'A-1', title: 'x' })
      const commitId = await tip(path)
      if (!isThere) await rm(path, { recursive: true })
      expect(await removeWorktree(repo, path)).toEqual({ ok: true, was: { commit: commitId, branch: 'a-1-x' } })
    }
  })

  it.each([['rebase-merge', []], ['rebase-apply', ['--apply']]] as const)('in the middle of a rebase (%s) it is the branch of that rebase, where it still is; what is checked out stays none', async (dir, how) => {
    const { path } = await prepareWorkspace(repo, { mode: 'new-branch', key: 'A-1', title: 'x' })
    await commit(path, 'b.txt')
    const branchTip = await tip(path)
    await commit(repo, 'b.txt', 'other')
    await writeFile(join(repo, 'b.txt'), 'other')
    await git(repo, ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qam', 'differs'])
    await git(path, ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'rebase', '-q', ...how, 'main']).catch(() => undefined)
    expect(await exists(join(repo, '.git', 'worktrees', 'A-1', dir))).toBe(true)
    expect(await lastSeenIn(path, repo)).toEqual({ commit: await tip(repo) })
    expect(await workSeenIn(path, repo)).toEqual({ commit: branchTip, branch: 'a-1-x' })
    expect(await halfDoneAt(repo, path)).toEqual({ what: 'rebase', branch: 'a-1-x' })
  })

  it('a clean worktree that is removed at a stop of a rebase leaves the branch with its later commits in the note', async () => {
    const { path } = await prepareWorkspace(repo, { mode: 'new-branch', key: 'A-1', title: 'x' })
    await commit(path, 'b.txt')
    await commit(path, 'c.txt')
    const branchTip = await tip(path)
    await git(path, ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'sequence.editor=sed -i "" s/pick/edit/', 'rebase', '-q', '-i', 'main']).catch(() => undefined)
    expect(await tip(path)).not.toBe(branchTip)
    expect(await removeWorktree(repo, path)).toEqual({ ok: true, was: { commit: branchTip, branch: 'a-1-x' } })
  })

  it('a folder that two tickets name is of the one whose branch is there; when it is nobody\'s, of both', () => {
    const [old, now] = [{ id: 'old', branch: 'a' }, { id: 'now', branch: 'start', lastSeen: { commit: 'c', branch: 'b' } }]
    expect(ownersOf([old, now], 'b')).toEqual([now])
    expect(ownersOf([old, now], 'a')).toEqual([old])
    expect(ownersOf([old, now], 'start')).toEqual([old, now])
    expect(ownersOf([old, now], null)).toEqual([old, now])
  })
})
