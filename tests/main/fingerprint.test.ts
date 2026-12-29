// The fingerprint with real git: what it sees, and that it leaves no trace in the repo.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFile, chmod, lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rename, rm, stat, symlink, truncate, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseHookEvent, tdEventSchema, type TdEvent } from '@shared/events'
import { judgeTesting } from '@shared/testing/judge'
import { createEventHandler } from '../../src/main/ipc'
import type { TicketStore } from '../../src/main/store/ticketStore'
import { createCodeWatch } from '../../src/main/testing/codeWatch'
import { OLD_LOOK_MARK } from '../../src/shared/oldNames'
import { fingerprint, LOOK_MARK, MAX_BYTES, removeOldLooks } from '../../src/main/testing/fingerprint'

const exec = promisify(execFile)
const LIMIT = 20_000
let root: string
let repo: string

const git = async (cwd: string, ...args: string[]): Promise<string> =>
  (await exec('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'protocol.file.allow=always', ...args], { cwd })).stdout.trim()
const treeOf = async (folder = repo): Promise<string> => {
  const f = await fingerprint(folder, LIMIT)
  if (!('tree' in f)) throw new Error(f.problem)
  return f.tree
}

/** Every file under a folder with its checksum, its rights and the time of its last change. */
async function sums(dir: string): Promise<string[]> {
  const out: string[] = []
  for (const name of await readdir(dir, { recursive: true })) {
    const path = join(dir, name)
    const s = await lstat(path)
    const body = s.isSymbolicLink() ? await readlink(path) : s.isDirectory() ? '' : createHash('sha256').update(await readFile(path)).digest('hex')
    out.push(`${name} ${s.mode} ${s.mtimeMs} ${s.ino} ${body}`)
  }
  return out.sort()
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'td-fp-test-')))
  repo = join(root, 'repo')
  await mkdir(join(repo, 'src'), { recursive: true })
  await git(repo, 'init', '-q', '-b', 'main')
  await writeFile(join(repo, '.gitignore'), 'out/\n.env\n')
  await writeFile(join(repo, 'src', 'a.ts'), 'export const a = 1\n')
  await writeFile(join(repo, 'src', 'b.ts'), 'export const b = 1\n')
  await git(repo, 'add', '-A')
  await git(repo, 'commit', '-qm', 'first')
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 3 }))

describe('the same code', () => {
  it('has the same fingerprint, also after a commit or an add alone, and one letter changes it', async () => {
    const first = await treeOf()
    expect(await treeOf()).toBe(first)
    await writeFile(join(repo, 'src', 'a.ts'), 'export const a = 2\n')
    const second = await treeOf()
    expect(second).not.toBe(first)
    await git(repo, 'add', '-A')
    expect(await treeOf()).toBe(second)
    await git(repo, 'commit', '-qm', 'second')
    expect(await treeOf()).toBe(second)
    await writeFile(join(repo, 'src', 'a.ts'), 'export const a = 1\n')
    expect(await treeOf()).toBe(first)
  })

  it('is another one with a new file, without one, with another name and with another right', async () => {
    const seen = new Set([await treeOf()])
    await writeFile(join(repo, 'src', 'new.ts'), '')
    seen.add(await treeOf())
    await rename(join(repo, 'src', 'new.ts'), join(repo, 'src', 'other.ts'))
    seen.add(await treeOf())
    await chmod(join(repo, 'src', 'other.ts'), 0o755)
    seen.add(await treeOf())
    await rm(join(repo, 'src', 'b.ts'))
    seen.add(await treeOf())
    expect(seen.size).toBe(5)
  })

  it('leaves out what git ignores, and the folders of other tickets', async () => {
    const first = await treeOf()
    await writeFile(join(repo, '.env'), 'KEY=1')
    await git(repo, 'worktree', 'add', '-q', join(repo, '.claude', 'worktrees', 'ABC-1'), '-b', 'other')
    expect(await treeOf()).toBe(first)
    await writeFile(join(repo, '.claude', 'worktrees', 'ABC-1', 'src', 'a.ts'), 'other')
    expect(await treeOf()).toBe(first)
  })

  it('is seen from a folder inside, in a worktree, and in a repo without a commit', async () => {
    const first = await treeOf()
    expect(await treeOf(join(repo, 'src'))).toBe(first)
    const tree = join(root, 'tree')
    await git(repo, 'worktree', 'add', '-q', tree, '-b', 'side')
    expect(await treeOf(tree)).toBe(first)
    await writeFile(join(tree, 'src', 'a.ts'), 'x')
    expect(await treeOf(tree)).not.toBe(first)
    const empty = join(root, 'empty')
    await mkdir(empty)
    await git(empty, 'init', '-q')
    await writeFile(join(empty, 'x'), '1')
    const x1 = await treeOf(empty)
    await writeFile(join(empty, 'x'), '2')
    expect(await treeOf(empty)).not.toBe(x1)
  })
})

describe('an edit that git would not look at', () => {
  it('of the same length, in the very moment of an add, is seen each time', async () => {
    for (let i = 0; i < 25; i++) {
      await writeFile(join(repo, 'src', 'a.ts'), `export const a = ${100 + i}\n`)
      await git(repo, 'add', '-A')
      await writeFile(join(repo, 'src', 'a.ts'), `export const a = ${200 + i}\n`)
      const edited = await treeOf()
      await git(repo, 'add', '-A')
      expect(await treeOf()).toBe(edited)
      expect(await git(repo, 'write-tree')).toBe(edited)
    }
  })

  it('in a file marked as unchanged or as left out', async () => {
    for (const [on, off] of [['--assume-unchanged', '--no-assume-unchanged'], ['--skip-worktree', '--no-skip-worktree']] as const) {
      await git(repo, 'update-index', on, 'src/a.ts')
      const first = await treeOf()
      await writeFile(join(repo, 'src', 'a.ts'), `edited ${on}`)
      expect(await treeOf()).not.toBe(first)
      await git(repo, 'update-index', off, 'src/a.ts')
    }
  })

  it('with the old time put back, whatever the repo says about times', async () => {
    await git(repo, 'config', 'core.trustctime', 'false')
    await git(repo, 'config', 'core.checkStat', 'minimal')
    const file = join(repo, 'src', 'a.ts')
    const old = new Date(Date.now() - 60_000)
    await utimes(file, old, old)
    await git(repo, 'add', '-A')
    const first = await treeOf()
    // Within one second not even git can tell: it compares whole seconds here.
    await new Promise((r) => setTimeout(r, 1100))
    await writeFile(file, 'export const a = 9\n')
    await utimes(file, old, old)
    expect(await treeOf()).not.toBe(first)
  })

  it('of the line ends alone, also where git makes them alike', async () => {
    await writeFile(join(repo, '.gitattributes'), '* text=auto\n')
    await git(repo, 'config', 'core.autocrlf', 'true')
    const first = await treeOf()
    await writeFile(join(repo, 'src', 'a.ts'), 'export const a = 1\r\n')
    expect(await treeOf()).not.toBe(first)
  })

  it('of the line ends where .git/info/attributes makes them alike: then there is no look', async () => {
    await mkdir(join(repo, '.git', 'info'), { recursive: true })
    await writeFile(join(repo, '.git', 'info', 'attributes'), '# mine\n*.png -diff\n')
    const first = await treeOf()
    await writeFile(join(repo, '.git', 'info', 'attributes'), '* text\n')
    await writeFile(join(repo, 'src', 'a.ts'), 'export const a = 1\r\n')
    const next = await fingerprint(repo, LIMIT)
    expect('tree' in next && next.tree === first).toBe(false)
  })

  it('in a repo whose config names another folder as its own: then there is no look', async () => {
    await git(repo, 'config', 'core.worktree', join(root, 'away'))
    await mkdir(join(root, 'away'))
    expect(await fingerprint(repo, LIMIT)).toEqual({ problem: 'failed' })
  })

  it('in a repo inside the repo, committed or not', async () => {
    const lib = join(root, 'lib')
    await mkdir(lib)
    await git(lib, 'init', '-q')
    await writeFile(join(lib, 'lib.ts'), '1')
    await git(lib, 'add', '-A')
    await git(lib, 'commit', '-qm', 'lib')
    await git(repo, 'submodule', '--quiet', 'add', lib, 'lib')
    const first = await treeOf()
    expect(await treeOf()).toBe(first)
    await writeFile(join(repo, 'lib', 'lib.ts'), '2')
    const second = await treeOf()
    expect(second).not.toBe(first)
    await writeFile(join(repo, 'lib', 'lib.ts'), '1')
    expect(await treeOf()).toBe(first)
  })
})

describe('from the hook to the sign, with real git', () => {
  it('is green on the very code that was tested, and on no other', async () => {
    const events: TdEvent[] = []
    const append = async (_id: string, e: TdEvent): Promise<void> => void events.push(tdEventSchema.parse(JSON.parse(JSON.stringify(e))))
    const watch = createCodeWatch({ ticket: async () => ({ worktreePath: repo }), append, now: Date.now, beforeLimitMs: LIMIT })
    const handle = createEventHandler({ store: { appendEvent: append } as unknown as TicketStore, sessions: { followSession: async () => undefined }, codeWatch: watch })
    const command = 'npx vitest run'
    const plan = { steps: [{ name: 'Unit', command }], updatedAt: 1 }
    const state = async (): Promise<string | undefined> => judgeTesting({ events, plan, ticks: [], look: await watch.look('T'), isAlive: true, folder: repo }).steps[0]?.state
    const send = async (name: string): Promise<void> => {
      const e = parseHookEvent(name, { session_id: 's', cwd: repo, tool_name: 'Bash', tool_use_id: 'u', tool_input: { command }, tool_response: { stdout: '      Tests  3 passed (3)', stderr: '', interrupted: false } }, Date.now())
      if (e) await handle(e, 'T')
    }
    await send('PreToolUse')
    await send('PostToolUse')
    await expect.poll(() => events.filter((e) => e.kind === 'code-seen').length, { timeout: LIMIT }).toBe(2)
    expect(await state()).toBe('passed')
    await writeFile(join(repo, 'src', 'a.ts'), 'export const a = 3\n')
    expect(await state()).toBe('old')
    await writeFile(join(repo, 'src', 'a.ts'), 'export const a = 1\n')
    expect(await state()).toBe('passed')
    await writeFile(join(repo, 'src', 'extra.ts'), '')
    expect(await state()).toBe('old')
    await rm(join(repo, 'src', 'extra.ts'))
    await git(repo, 'commit', '-q', '--allow-empty', '-m', 'alone')
    expect(await state()).toBe('passed')
  })
})

describe('where the app does not see the code, with real git', () => {
  it('no check is ever green, in the worktree of a ticket', async () => {
    await writeFile(join(repo, '.gitignore'), 'out/\n.env\ntmp/\n')
    await writeFile(join(repo, 'package.json'), JSON.stringify({ scripts: { lint: 'eslint .', 'lint:tmp': 'eslint tmp/clone' } }))
    await git(repo, 'add', '-A')
    await git(repo, 'commit', '-qm', 'more')
    const folder = join(repo, '.claude', 'worktrees', 'SHOP-1')
    await git(repo, 'worktree', 'add', '-q', folder, '-b', 'shop-1')
    await git(folder, 'worktree', 'add', '-q', join(folder, '.claude', 'worktrees', 'agent-1'), '-b', 'agent-1')
    await mkdir(join(folder, 'tmp', 'clone'), { recursive: true })
    await mkdir(join(folder, 'lib'))
    await git(join(folder, 'lib'), 'init', '-q')
    await writeFile(join(folder, 'lib', 'a.ts'), '1')
    await git(join(folder, 'lib'), 'add', '-A')
    await git(join(folder, 'lib'), 'commit', '-qm', 'lib')

    const events: TdEvent[] = []
    const append = async (_id: string, e: TdEvent): Promise<void> => void events.push(tdEventSchema.parse(JSON.parse(JSON.stringify(e))))
    const watch = createCodeWatch({ ticket: async () => ({ worktreePath: folder }), append, now: Date.now, beforeLimitMs: LIMIT, waitLimitMs: LIMIT })
    const handle = createEventHandler({ store: { appendEvent: append } as unknown as TicketStore, sessions: { followSession: async () => undefined }, codeWatch: watch })
    let n = 0
    const states = async (command: string, cwd = folder): Promise<Array<string | undefined>> => {
      events.length = 0
      const body = { session_id: 's', cwd, tool_name: 'Bash', tool_use_id: `u${++n}`, tool_input: { command }, tool_response: { stdout: '      Tests  3 passed (3)', stderr: '', interrupted: false } }
      for (const name of ['PreToolUse', 'PostToolUse']) await handle(parseHookEvent(name, body, Date.now())!, 'T')
      const first = events.find((e) => e.kind === 'code-seen')
      if (first?.kind === 'code-seen' && first.tree !== undefined) await expect.poll(() => events.filter((e) => e.kind === 'code-seen').length, { timeout: LIMIT }).toBe(2)
      const look = await watch.look('T')
      return [null, { steps: [{ name: 'Step', command }], updatedAt: 1 }].map((plan) => judgeTesting({ events, plan, ticks: [], look, isAlive: true, folder }).steps[0]?.state)
    }
    expect(await states('npx vitest run')).toEqual(['passed', 'passed'])
    expect(await states('npx vitest run src/a.test.ts')).toEqual(['passed', 'passed'])
    expect(await states('npm run lint')).toEqual(['passed', 'passed'])
    for (const command of ['cd tmp/clone && npx vitest run', 'npx vitest run --root tmp/clone', 'npx vitest run tmp/clone/a.test.ts', 'cd .claude/worktrees/agent-1 && npx vitest run', 'cd lib && npx vitest run', 'npx eslint lib', 'npm run lint:tmp']) expect(await states(command), command).toEqual(['unclear', 'unclear'])
    expect(await states('npx vitest run', join(folder, '.claude', 'worktrees', 'agent-1'))).toEqual(['unclear', 'unclear'])
  })
})

describe('the repo stays as it is', () => {
  it('no file in it or in .git is written, and no program of it runs', async () => {
    const ran = join(root, 'ran')
    const program = join(root, 'program.sh')
    await writeFile(program, `#!/bin/sh\necho "$0 $*" >> '${ran}'\ncat\n`)
    await chmod(program, 0o755)
    const hooks = join(repo, '.git', 'hooks')
    await mkdir(hooks, { recursive: true })
    for (const hook of ['post-index-change', 'pre-commit', 'fsmonitor-watchman']) {
      await writeFile(join(hooks, hook), `#!/bin/sh\necho ${hook} >> '${ran}'\n`)
      await chmod(join(hooks, hook), 0o755)
    }
    await git(repo, 'config', 'filter.big.clean', program)
    await git(repo, 'config', 'filter.big.required', 'true')
    await git(repo, 'config', 'core.fsmonitor', join(hooks, 'fsmonitor-watchman'))
    await git(repo, 'config', 'core.splitIndex', 'true')
    await mkdir(join(repo, '.git', 'info'), { recursive: true })
    await writeFile(join(repo, '.git', 'info', 'attributes'), '*.bin filter=big\n')
    await writeFile(join(repo, '.gitattributes'), '*.dat filter=big\n')
    await writeFile(join(repo, 'new.bin'), 'new')
    await writeFile(join(repo, 'new.dat'), 'new')
    await appendFile(join(repo, 'src', 'a.ts'), '// more\n')
    await rm(ran, { force: true })
    const before = await sums(repo)
    await treeOf()
    await treeOf()
    expect(await sums(repo)).toEqual(before)
    expect(await stat(ran).catch(() => undefined)).toBeUndefined()
  })

  describe('no program that the config names runs', () => {
    let ran: string
    const spy = async (cwd: string, name: string): Promise<void> => {
      await git(cwd, 'config', `hook.${name}.command`, `touch '${ran}'; true`)
      await git(cwd, 'config', `hook.${name}.event`, 'post-index-change')
    }
    const hasRun = (): Promise<boolean> => stat(ran).then(() => true, () => false)
    beforeEach(async () => {
      ran = join(root, 'ran')
      await writeFile(join(repo, 'src', 'a.ts'), 'edited\n')
    })
    it('as a hook, also with an odd name', async () => {
      await spy(repo, 'spy')
      await spy(repo, 'Odd name.x')
      await treeOf()
      expect(await hasRun()).toBe(false)
      // Of itself git runs it, or this would prove nothing.
      await git(repo, 'add', '-A')
      expect(await hasRun()).toBe(true)
    })
    it.each([
      ['a hook', (): Promise<void> => spy(repo, 'a=b')],
      ['a filter', async (): Promise<void> => {
        await git(repo, 'config', 'filter.a=b.clean', `sh -c "touch '${ran}'; cat"`)
        await writeFile(join(repo, '.git', 'info', 'attributes'), '* filter=a=b\n')
      }]
    ])('and there is no look at all for %s that no option can turn off', async (_name, set) => {
      await mkdir(join(repo, '.git', 'info'), { recursive: true })
      await set()
      expect(await fingerprint(repo, LIMIT)).toEqual({ problem: 'failed' })
      expect(await hasRun()).toBe(false)
    })
    it('of a repo inside this one, whose config this one does not know', async () => {
      const lib = join(root, 'lib')
      await mkdir(lib)
      await git(lib, 'init', '-q')
      await writeFile(join(lib, 'lib.bin'), '1')
      await git(lib, 'add', '-A')
      await git(lib, 'commit', '-qm', 'lib')
      await git(repo, 'submodule', '--quiet', 'add', lib, 'lib')
      const inside = join(repo, 'lib')
      const first = await treeOf()
      await spy(inside, 'spy')
      await git(inside, 'config', 'filter.big.clean', `sh -c "touch '${ran}'; cat"`)
      await writeFile(await git(inside, 'rev-parse', '--path-format=absolute', '--git-path', 'info/attributes'), '*.bin filter=big\n')
      await writeFile(join(inside, 'lib.bin'), '2')
      expect(await treeOf()).not.toBe(first)
      expect(await hasRun()).toBe(false)
    })
  })

  it('an index in two parts: git puts a new time on the shared part, and nothing else changes', async () => {
    await git(repo, 'config', 'core.splitIndex', 'true')
    await git(repo, 'update-index', '--split-index')
    const shared = (await readdir(join(repo, '.git'))).find((n) => n.startsWith('sharedindex.'))
    expect(shared).toBeDefined()
    const old = new Date(Date.now() - 3_600_000)
    await utimes(join(repo, '.git', shared!), old, old)
    const others = async (): Promise<string[]> => (await sums(repo)).filter((l) => !l.includes('sharedindex.'))
    const content = await readFile(join(repo, '.git', shared!))
    const before = await others()
    const first = await treeOf()
    await writeFile(join(repo, 'src', 'a.ts'), 'edited\n')
    expect(await treeOf()).not.toBe(first)
    await writeFile(join(repo, 'src', 'a.ts'), 'export const a = 1\n')
    expect((await others()).filter((l) => !l.includes('a.ts') && !l.startsWith('src '))).toEqual(before.filter((l) => !l.includes('a.ts') && !l.startsWith('src ')))
    expect(await readFile(join(repo, '.git', shared!))).toEqual(content)
  })

  it('gives up above 100 MB of new and changed files, and has copied none of them', async () => {
    const big = join(repo, 'big.bin')
    await writeFile(big, '')
    await truncate(big, MAX_BYTES - 1000)
    const temp = join(root, 'temp')
    await mkdir(temp)
    let most = 0
    let isOver = false
    const watching = (async () => {
      while (!isOver) {
        for (const name of await readdir(temp, { recursive: true }).catch((): string[] => [])) most = Math.max(most, (await stat(join(temp, name)).catch(() => ({ size: 0 }))).size)
        await new Promise((done) => setTimeout(done, 5))
      }
    })()
    await truncate(big, MAX_BYTES + 1)
    expect(await fingerprint(repo, LIMIT, temp)).toEqual({ problem: 'big' })
    // Two that are too much only together, and one that git knows and that was changed.
    await truncate(big, MAX_BYTES - 1000)
    await writeFile(join(repo, 'src', 'a.ts'), '')
    await truncate(join(repo, 'src', 'a.ts'), 2000)
    expect(await fingerprint(repo, LIMIT, temp)).toEqual({ problem: 'big' })
    isOver = true
    await watching
    expect(most).toBeLessThan(1_000_000)
    // One that git ignores does not count, nor one that is as it was committed, also with another time.
    await rm(big)
    await git(repo, 'checkout', '-q', '--', 'src/a.ts')
    await writeFile(join(repo, 'large.bin'), '')
    await truncate(join(repo, 'large.bin'), MAX_BYTES + 1)
    await git(repo, 'add', 'large.bin')
    await git(repo, 'commit', '-qm', 'large')
    await utimes(join(repo, 'large.bin'), 1000, 1000)
    expect(await fingerprint(repo, LIMIT, temp)).toHaveProperty('tree')
    await writeFile(big, '')
    await truncate(big, MAX_BYTES + 1)
    await writeFile(join(repo, '.gitignore'), 'out/\n.env\nbig.bin\n')
    expect(await fingerprint(repo, LIMIT, temp)).toHaveProperty('tree')
    expect(await readdir(temp)).toEqual([])
  })

  it('at the start of the app only its own old folders go, by the mark in them and never by the name alone', async () => {
    const temp = join(root, 'temp')
    const old = new Date(Date.now() - 2 * 3_600_000)
    const make = async (name: string, mark: string | null, at = old): Promise<void> => {
      await mkdir(join(temp, name, 'objects'), { recursive: true })
      await writeFile(join(temp, name, 'index'), 'x')
      if (mark === null) return
      await writeFile(join(temp, name, LOOK_MARK.file), mark)
      await utimes(join(temp, name, LOOK_MARK.file), at, at)
    }
    await make('td-code-old', LOOK_MARK.text)
    // From a version of the app under its old name, which had a file of another name as its mark.
    await make('td-code-older', null)
    await writeFile(join(temp, 'td-code-older', OLD_LOOK_MARK.file), OLD_LOOK_MARK.text)
    await utimes(join(temp, 'td-code-older', OLD_LOOK_MARK.file), old, old)
    await make('td-code-new', LOOK_MARK.text, new Date())
    await make('td-code-unmarked', null)
    await make('td-code-other', 'something else')
    await make('other-old', LOOK_MARK.text)
    await make('kept', LOOK_MARK.text)
    await symlink(join(temp, 'kept'), join(temp, 'td-code-link'))
    await removeOldLooks(temp)
    expect((await readdir(temp)).sort()).toEqual(['kept', 'other-old', 'td-code-link', 'td-code-new', 'td-code-other', 'td-code-unmarked'])
    expect(await readdir(join(temp, 'kept'))).toHaveLength(3)
    // One that is not there is no reason not to start.
    await removeOldLooks(join(root, 'nowhere'))
  })

  it('leaves nothing in the temporary folder, also when it gave up', async () => {
    const mine = async (): Promise<string[]> => (await readdir(tmpdir())).filter((n) => n.startsWith('td-code-'))
    const before = await mine()
    await treeOf()
    expect(await fingerprint(repo, 1)).toEqual({ problem: 'slow' })
    expect(await fingerprint(root, LIMIT)).toEqual({ problem: 'failed' })
    expect(await mine()).toEqual(before)
  })

  it('a commit and a rebase that run at the same moment go well, and end as they would alone', async () => {
    let isOver = false
    let looks = 0
    const looking = Promise.all(
      [0, 1, 2].map(async () => {
        while (!isOver) {
          await fingerprint(repo, LIMIT)
          looks++
        }
      })
    )
    try {
      for (let i = 0; i < 15; i++) {
        await writeFile(join(repo, 'src', `c${i}.ts`), `export const c = ${i}\n`)
        await git(repo, 'add', '-A')
        await git(repo, 'commit', '-qm', `c${i}`)
      }
      await git(repo, 'checkout', '-qb', 'side', 'HEAD~10')
      for (let i = 0; i < 5; i++) {
        await writeFile(join(repo, 'src', `s${i}.ts`), `export const s = ${i}\n`)
        await git(repo, 'add', '-A')
        await git(repo, 'commit', '-qm', `s${i}`)
      }
      await git(repo, 'rebase', '-q', 'main')
    } finally {
      isOver = true
      await looking
    }
    expect(looks).toBeGreaterThan(5)
    expect(await git(repo, 'status', '--porcelain')).toBe('')
    expect(await git(repo, 'rev-list', '--count', 'HEAD')).toBe('21')
    expect(await git(repo, 'fsck', '--no-dangling')).toBe('')
    expect(await treeOf()).toBe(await git(repo, 'rev-parse', 'HEAD^{tree}'))
  })
})
