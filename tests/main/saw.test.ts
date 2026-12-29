// What the app sees of a ticket's folder once a turn is over, with real git: what is not committed, what is not pushed, whether Claude's word is of
// this very code, and that nothing in the repo is another by it.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { OwnPull } from '@shared/saw'
import type { Claims, TicketSummary } from '@shared/summary'
import type { Ticket } from '@shared/ticket'
import { fingerprint } from '../../src/main/testing/fingerprint'
import { readStart } from '../../src/main/testing/place'
import { createSaw } from '../../src/main/testing/saw'

const exec = promisify(execFile)
const git = async (cwd: string, ...args: string[]): Promise<string> =>
  (await exec('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'protocol.file.allow=always', ...args], { cwd })).stdout.trim()

let root: string
let repo: string
let folder: string
let ticket: Ticket
let summary: TicketSummary | null
let looks: number
let pull: OwnPull | undefined
/** "Let Claude write the test plan and findings". */
let isOn: boolean
const desk = (codeMs?: number): ReturnType<typeof createSaw> =>
  createSaw({
    ticket: async () => ticket,
    summary: async () => summary,
    look: async () => (looks++, { at: 1, ...(await fingerprint(folder, 20_000)) }),
    pull: () => pull,
    wantsNotes: async () => isOn,
    now: () => 7,
    ...(codeMs !== undefined && { codeMs })
  })
const put = (path: string, text: string): Promise<void> => writeFile(join(folder, path), text)
const commit = async (at = folder): Promise<void> => {
  await git(at, 'add', '-A')
  await git(at, 'commit', '-qm', 'work')
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'td-saw-test-')))
  repo = join(root, 'repo')
  folder = join(repo, '.claude', 'worktrees', 'T-1')
  await mkdir(repo)
  await git(root, 'init', '-q', '--bare', '-b', 'main', 'server.git')
  await git(repo, 'init', '-q', '-b', 'main')
  await writeFile(join(repo, '.gitignore'), '.claude/\nout/\n')
  await writeFile(join(repo, 'a.ts'), 'a\n')
  await writeFile(join(repo, 'b.ts'), 'b\n')
  await commit(repo)
  await git(repo, 'remote', 'add', 'origin', join(root, 'server.git'))
  await git(repo, 'push', '-q', 'origin', 'main')
  await git(repo, 'worktree', 'add', '-q', '--no-track', '-b', 't-1', folder, 'main')
  ticket = { id: 'T-1', source: 'manual', key: 'T-1', title: 'x', createdAt: 0, updatedAt: 0, done: false, repoPath: repo, worktreePath: folder, branch: 't-1', startMode: 'new-branch' }
  ;[summary, looks, pull, isOn] = [null, 0, undefined, true]
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 3 }))

describe('what is there', () => {
  it('says that nothing has changed while the branch is as it began', async () => {
    expect(await desk().saw('T-1')).toEqual({ at: 7, hasChange: false, uncommitted: 0, commits: 0, unpushed: 0 })
  })

  it('counts the files that are not committed, new ones too, and the commits that no branch of the server has', async () => {
    await put('a.ts', 'a2\n')
    await put('new file.ts', 'n\n')
    await mkdir(join(folder, 'out'))
    await put('out/ignored', 'x')
    expect(await desk().saw('T-1')).toMatchObject({ hasChange: true, uncommitted: 2, commits: 0 })
    await commit()
    expect(await desk().saw('T-1')).toMatchObject({ hasChange: true, uncommitted: 0, commits: 1, unpushed: 1 })
    // Without -u the branch has no upstream, and the server has it all the same.
    await git(folder, 'push', '-q', 'origin', 't-1')
    expect(await desk().saw('T-1')).toMatchObject({ commits: 1, unpushed: 0 })
    await git(folder, 'mv', 'b.ts', 'c.ts')
    await put('a.ts', 'a3\n')
    // One with another name is one file.
    expect(await desk().saw('T-1')).toMatchObject({ uncommitted: 2, unpushed: 0 })
  })

  it('counts the commits of the ticket, and none that main has here and has not pushed', async () => {
    for (const n of [1, 2, 3]) {
      await writeFile(join(repo, `m${n}.ts`), 'x\n')
      await commit(repo)
    }
    await git(folder, 'merge', '-q', '--ff-only', 'main')
    await put('a.ts', 'a2\n')
    await commit()
    expect(await desk().saw('T-1')).toMatchObject({ commits: 1, unpushed: 1 })
  })

  it('goes by what this Mac knows of the server, and says nothing of it without one', async () => {
    await put('a.ts', 'a2\n')
    await commit()
    await git(folder, 'push', '-q', 'origin', 't-1')
    // Somebody takes the branch away there: without a fetch nobody here knows.
    await git(join(root, 'server.git'), 'branch', '-D', 't-1')
    expect(await desk().saw('T-1')).toMatchObject({ unpushed: 0 })
    await git(repo, 'remote', 'remove', 'origin')
    const without = await desk().saw('T-1')
    expect(without).toMatchObject({ hasChange: true, commits: 1 })
    expect(without).not.toHaveProperty('unpushed')
  })

  describe('which server counts', () => {
    const work = async (): Promise<void> => {
      await put('a.ts', 'a2\n')
      await commit()
    }
    const add = async (name: string): Promise<void> => {
      await git(root, 'init', '-q', '--bare', '-b', 'main', `${name}.git`)
      await git(repo, 'remote', 'add', name, join(root, `${name}.git`))
      await git(repo, 'push', '-q', name, 'main')
    }

    it('one that fetches only main never hears of the branch, so nothing is said, whatever was pushed', async () => {
      await git(repo, 'config', 'remote.origin.fetch', '+refs/heads/main:refs/remotes/origin/main')
      await git(repo, 'update-ref', '-d', 'refs/remotes/origin/t-1')
      await work()
      for (const push of [false, true]) {
        if (push) await git(folder, 'push', '-q', '-u', 'origin', 't-1')
        await git(folder, 'fetch', '-q')
        const now = await desk().saw('T-1')
        expect(now).toMatchObject({ commits: 1 })
        expect(now).not.toHaveProperty('unpushed')
      }
      // One that has this branch among a few does hear of it.
      await git(repo, 'config', '--add', 'remote.origin.fetch', '+refs/heads/t-1:refs/remotes/origin/t-1')
      await git(folder, 'fetch', '-q')
      expect(await desk().saw('T-1')).toMatchObject({ unpushed: 0 })
      await git(repo, 'config', '--add', 'remote.origin.fetch', '^refs/heads/t-1')
      expect(await desk().saw('T-1')).not.toHaveProperty('unpushed')
    })

    it('a commit that only another remote has is not on the server; one on another branch of the server is', async () => {
      await add('backup')
      await work()
      await git(folder, 'push', '-q', 'backup', 't-1')
      expect(await desk().saw('T-1')).toMatchObject({ unpushed: 1 })
      await git(folder, 'push', '-q', 'origin', 't-1:another')
      expect(await desk().saw('T-1')).toMatchObject({ unpushed: 0 })
    })

    it('is where the branch is pushed to, else where it comes from, else origin, else the only one', async () => {
      await add('fork')
      await work()
      await git(folder, 'push', '-q', 'fork', 't-1')
      expect(await desk().saw('T-1')).toMatchObject({ unpushed: 1 })
      for (const [name, value] of [['branch.t-1.remote', 'fork'], ['remote.pushDefault', 'origin'], ['branch.t-1.pushRemote', 'fork']] as const) {
        await git(repo, 'config', name, value)
        expect(await desk().saw('T-1'), name).toMatchObject({ unpushed: value === 'fork' ? 0 : 1 })
      }
      for (const name of ['branch.t-1.pushRemote', 'remote.pushDefault', 'branch.t-1.remote']) await git(repo, 'config', '--unset', name)
      // Its upstream can be a branch here, which is no server.
      await git(repo, 'config', 'branch.t-1.remote', '.')
      expect(await desk().saw('T-1')).toMatchObject({ unpushed: 1 })
      await git(repo, 'remote', 'remove', 'origin')
      expect(await desk().saw('T-1')).toMatchObject({ unpushed: 0 })
      await add('second')
      expect(await desk().saw('T-1')).not.toHaveProperty('unpushed')
    })

    it('an address in the place of a name is one that this Mac keeps nothing of', async () => {
      await work()
      await git(repo, 'config', 'branch.t-1.pushRemote', join(root, 'server.git'))
      await git(folder, 'push', '-q', join(root, 'server.git'), 't-1')
      expect(await desk().saw('T-1')).not.toHaveProperty('unpushed')
    })

    it('one that was never fetched from is not known', async () => {
      await work()
      await git(repo, 'remote', 'remove', 'origin')
      await git(repo, 'remote', 'add', 'origin', join(root, 'server.git'))
      expect(await desk().saw('T-1')).not.toHaveProperty('unpushed')
    })
  })

  describe('in the middle of something', () => {
    it('a rebase is named, and nothing is said of the server, as no branch is checked out until it is over', async () => {
      for (const n of [1, 2, 3]) {
        await put('a.ts', `mine ${n}\n`)
        await commit()
      }
      await git(folder, '-c', 'sequence.editor=sed -i "" "s/^pick/edit/"', 'rebase', '-q', '-i', 'HEAD~3')
      const now = await desk().saw('T-1')
      expect(now).toMatchObject({ halfDone: 'rebase', uncommitted: 0, commits: 1 })
      expect(now).not.toHaveProperty('unpushed')
      await git(folder, 'rebase', '--abort')
      expect(await desk().saw('T-1')).not.toHaveProperty('halfDone')
    })

    it('a merge that was put right and not committed is named too', async () => {
      await put('a.ts', 'mine\n')
      await commit()
      await writeFile(join(repo, 'a.ts'), 'theirs\n')
      await commit(repo)
      await git(folder, 'merge', 'main').catch(() => undefined)
      await put('a.ts', 'mine\n')
      await git(folder, 'add', '-A')
      expect(await desk().saw('T-1')).toMatchObject({ halfDone: 'merge', uncommitted: 0, unpushed: 1 })
    })
  })

  it('has the pull request that the user has read, while the ticket is on its branch', async () => {
    pull = { name: 'acme/shop #12', state: 'open', head: 't-1', readAt: 3 }
    expect((await desk().saw('T-1')).pull).toEqual(pull)
    expect(await desk().saw('T-1')).not.toHaveProperty('isPullOfNow')
    await git(folder, 'checkout', '-q', '-b', 'another')
    expect(await desk().saw('T-1')).not.toHaveProperty('pull')
  })

  it('says that this very commit was read, and not once something is on top of it', async () => {
    pull = { name: 'acme/shop #12', state: 'open', head: 't-1', readAt: 3, commit: (await git(folder, 'rev-parse', 'HEAD')).trim() }
    expect(await desk().saw('T-1')).toMatchObject({ isPullOfNow: true })
    await put('a.ts', 'mine\n')
    expect(await desk().saw('T-1')).toMatchObject({ isPullOfNow: false })
    await commit()
    expect(await desk().saw('T-1')).toMatchObject({ isPullOfNow: false })
  })

  it('is nothing for the main folder, for a ticket without a folder, and where git cannot read', async () => {
    await writeFile(join(repo, 'a.ts'), 'mine\n')
    ticket = { ...ticket, worktreePath: repo, startMode: 'no-copy' }
    expect(await desk().saw('T-1')).toEqual({ at: 7, hasChange: false })
    expect(await desk().codeNow('T-1')).toBeUndefined()
    // A session that the user had begun himself, there or where there is no repo, or at a place that only a newer version knows.
    for (const place of ['main', 'none', 'submodule'] as const) {
      ticket = { ...ticket, startMode: 'taken-over', takenOver: { at: 1, folder: repo, place: place as 'main' } }
      expect(await desk().saw('T-1')).toEqual({ at: 7, hasChange: false })
      expect(await desk().codeNow('T-1')).toBeUndefined()
    }
    expect(looks).toBe(0)
    ticket = { ...ticket, worktreePath: undefined as never, startMode: 'new-branch' }
    expect(await desk().saw('T-1')).toEqual({ at: 7, hasChange: false })
    ticket = { ...ticket, worktreePath: join(root, 'gone') }
    expect(await desk().saw('T-1')).toEqual({ at: 7, hasChange: false })
  })
})

describe("Claude's word", () => {
  const say = async (claims: Claims): Promise<void> => {
    const on = await desk().codeNow('T-1')
    summary = { ...({} as TicketSummary), claims, claimsAt: 6, ...(on && { claimsOn: on }) }
  }
  const all: Claims = { tests: 'passed', committed: 'no', pushed: 'no' }

  it('is given while the code is the one that it was said of, and no part of it once that part is another', async () => {
    await put('a.ts', 'a2\n')
    await commit()
    await put('b.ts', 'b2\n')
    await say(all)
    expect((await desk().saw('T-1')).claims).toEqual(all)
    // A commit leaves the code as it is, so the word on the tests holds. That on the commits was true then, and is old.
    await commit()
    expect((await desk().saw('T-1')).claims).toEqual({ tests: 'passed' })
    await say(all)
    expect((await desk().saw('T-1')).claims).toEqual(all)
    await git(folder, 'push', '-q', 'origin', 't-1')
    expect((await desk().saw('T-1')).claims).toEqual({ tests: 'passed', committed: 'no' })
    await put('b.ts', 'b3\n')
    expect(await desk().saw('T-1')).not.toHaveProperty('claims')
    await put('b.ts', 'b2\n')
    expect((await desk().saw('T-1')).claims).toEqual({ tests: 'passed', committed: 'no' })
  })

  it('is left out while the user lets Claude write no notes, whatever it said before', async () => {
    await put('a.ts', 'a2\n')
    await say(all)
    expect(await desk().saw('T-1')).toMatchObject({ claims: all, claimsAt: 6 })
    isOn = false
    const [before, now] = [looks, await desk().saw('T-1')]
    expect(now).toEqual({ at: 7, hasChange: true, uncommitted: 1, commits: 0, unpushed: 0 })
    expect(looks).toBe(before)
  })

  it('of which nobody knows the code is held against nothing, and without any the code is not looked at', async () => {
    await put('a.ts', 'a2\n')
    await desk().saw('T-1')
    summary = { ...({} as TicketSummary), claims: all }
    expect(await desk().saw('T-1')).not.toHaveProperty('claims')
    expect(looks).toBe(0)
  })

  it('Claude does not wait for a look that takes too long', async () => {
    const slow = createSaw({ ticket: async () => ticket, summary: async () => null, look: () => new Promise(() => undefined), pull: () => undefined, wantsNotes: async () => true, now: () => 7, codeMs: 30 })
    const began = performance.now()
    expect(await slow.codeNow('T-1')).toBeUndefined()
    expect(performance.now() - began).toBeLessThan(5000)
  })
})

describe('no trace, and no program', () => {
  /** A program that writes down that it ran. */
  async function witness(): Promise<[ran: string, program: string]> {
    const [ran, program] = [join(root, 'ran'), join(root, 'program.sh')]
    await writeFile(program, `#!/bin/sh\necho x >> '${ran}'\ncat\n`)
    await chmod(program, 0o755)
    return [ran, program]
  }
  async function sums(dir: string): Promise<string[]> {
    const out: string[] = []
    for (const name of await readdir(dir, { recursive: true })) {
      const s = await lstat(join(dir, name))
      out.push(`${name} ${s.mode} ${s.mtimeMs} ${s.ino} ${s.isFile() ? createHash('sha256').update(await readFile(join(dir, name))).digest('hex') : ''}`)
    }
    return out.sort()
  }

  it('a file that was only touched stays so in the index, and nothing else in the repo is another', async () => {
    await put('b.ts', 'b2\n')
    await utimes(join(folder, 'a.ts'), new Date(), new Date(Date.now() + 5000))
    summary = { ...({} as TicketSummary), claims: { tests: 'passed' }, claimsOn: { tree: 'x' } }
    const before = await sums(repo)
    expect(await desk().saw('T-1')).toMatchObject({ uncommitted: 1 })
    await desk().codeNow('T-1')
    expect(await sums(repo)).toEqual(before)
  })

  it('a filter, a hook and the file monitor do not run, and of a file that would go through one it is said that nobody can tell', async () => {
    const [ran, program] = await witness()
    await put('.gitattributes', '*.bin filter=mine\n')
    await put('one.bin', 'x\n')
    await commit()
    for (const [name, value] of [['filter.mine.clean', program], ['filter.mine.required', 'true'], ['core.fsmonitor', program], ['core.hooksPath', root]] as const) await git(repo, 'config', name, value)
    await rm(ran, { force: true })
    await put('one.bin', 'y\n')
    expect(await desk().saw('T-1')).toMatchObject({ uncommitted: 0, untold: 1, commits: 1 })
    // One that git does not know, and one that is changed without a filter, need none to be told.
    await put('two.bin', 'z\n')
    await put('a.ts', 'a2\n')
    expect(await desk().saw('T-1')).toMatchObject({ uncommitted: 2, untold: 1 })
    await expect(readFile(ran, 'utf8')).rejects.toThrow('ENOENT')
  })

  it('an edit inside a submodule is seen without a program of its own, and nobody can tell what it is to the ticket', async () => {
    const [ran, program] = await witness()
    const lib = join(root, 'lib')
    await mkdir(lib)
    await git(lib, 'init', '-q', '-b', 'main')
    await writeFile(join(lib, 'l.ts'), 'lib\n')
    await writeFile(join(lib, '.gitattributes'), '*.ts filter=own\n')
    await commit(lib)
    await git(folder, 'submodule', 'add', '-q', lib, 'lib')
    await commit()
    expect(await desk().saw('T-1')).toMatchObject({ uncommitted: 0, commits: 1 })
    expect(await desk().saw('T-1')).not.toHaveProperty('untold')
    for (const [name, value] of [['filter.own.clean', program], ['core.fsmonitor', program]] as const) await git(join(folder, 'lib'), 'config', name, value)
    await writeFile(join(folder, 'lib', 'new.ts'), 'edited\n')
    await rm(ran, { force: true })
    const before = await sums(repo)
    expect(await desk().saw('T-1')).toMatchObject({ uncommitted: 0, untold: 1 })
    expect(await sums(repo)).toEqual(before)
    await expect(readFile(ran, 'utf8')).rejects.toThrow('ENOENT')
    // Another commit in it is a change of the ticket like any other.
    await git(join(folder, 'lib'), '-c', 'filter.own.clean=', '-c', 'core.fsmonitor=false', 'commit', '-q', '--allow-empty', '-m', 'x')
    await rm(join(folder, 'lib', 'new.ts'))
    expect(await desk().saw('T-1')).toMatchObject({ uncommitted: 1 })
  })
})

describe('the package that a test command names', () => {
  it('is found by its name in the ticket\'s own folder, among those that git does not ignore', async () => {
    for (const [dir, name, test] of [['packages/web', '@acme/web', 'vitest run'], ['out/web', '@acme/web', 'jest'], ['packages/api', 'api', 'jest || true']] as const) {
      await mkdir(join(folder, dir), { recursive: true })
      await put(`${dir}/package.json`, JSON.stringify({ name, scripts: { test } }))
    }
    expect(await readStart(folder, folder, 'pnpm --filter web test')).toEqual({ dir: '', script: 'followed', isTest: true, runs: 'vitest run' })
    expect(await readStart(folder, folder, 'npm -w api test')).toEqual({ dir: '', script: 'doubted', isTest: true, doubt: 'joined' })
    expect(await readStart(folder, folder, 'yarn workspace nobody test')).toEqual({ dir: '', script: 'doubted', doubt: 'unread' })
  })
})
