// What a worktree can hold that nobody else has: everything here was tried with git itself, in a throwaway repo.
import { chmod, link, mkdir, mkdtemp, readdir, realpath, rename, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { git } from '../../src/main/git/git'
import { onlyHere as look, TOO_LONG, TOO_MANY, TOO_SLOW } from '../../src/main/git/onlyHere'

let root: string
let repo: string
let wt: string
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com']
async function put(dir: string, path: string, text = 'x'): Promise<void> {
  await mkdir(dirname(join(dir, path)), { recursive: true })
  await writeFile(join(dir, path), text)
}
/** Why the folder stays, if it does. */
const onlyHere = async (...its: Parameters<typeof look>): Promise<string | undefined> => {
  const said = await look(...its)
  return 'stays' in said ? said.stays : undefined
}
const commit = async (dir: string, message: string): Promise<string> => {
  await git(dir, ['add', '-A'])
  await git(dir, [...ID, 'commit', '--allow-empty', '-m', message])
  return (await git(dir, ['rev-parse', 'HEAD'])).trim()
}
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'td-only-')))
  repo = join(root, 'repo')
  wt = join(repo, '.claude', 'worktrees', 'A')
  await mkdir(repo)
  await git(repo, ['init', '-b', 'main'])
  await put(repo, 'a.txt', 'a')
  await put(repo, '.gitignore', ['.claude/', 'node_modules/', 'dist/*', '!dist/keep.txt', '*.env', 'secret/', 'build/', 'out/', 'data/', '.DS_Store', '*.pyc', 'cache-link', ''].join('\n'))
  await commit(repo, 'init')
  await git(repo, ['worktree', 'add', '-b', 'a', wt])
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

it('there is nothing in a folder that is as git made it', async () => {
  expect(await onlyHere(repo, wt)).toBeUndefined()
})

describe('files that are not committed', () => {
  it('one, and more', async () => {
    await put(wt, 'new.txt')
    expect(await onlyHere(repo, wt)).toBe('1 file is not committed')
    await put(wt, 'a.txt', 'other')
    expect(await onlyHere(repo, wt)).toBe('2 files are not committed')
  })
  it('also where the user has git hide them', async () => {
    await git(repo, ['config', 'status.showUntrackedFiles', 'no'])
    await put(wt, 'new.txt')
    expect(await onlyHere(repo, wt)).toBe('1 file is not committed')
  })
})

it('what git cannot read, and only warns of, keeps the folder', async () => {
  await put(wt, 'closed/f')
  await chmod(join(wt, 'closed'), 0)
  expect(await git(wt, ['status', '--porcelain'])).toBe('')
  await expect(onlyHere(repo, wt)).rejects.toThrow()
  await chmod(join(wt, 'closed'), 0o700)
})

describe('files that git ignores', () => {
  it('that a build, a package manager or a cache makes again do not count', async () => {
    for (const path of ['node_modules/x/i.js', 'packages/p/node_modules/y/i.js', 'build/deep/a.o', '.DS_Store', 'src/.DS_Store', 'data/.DS_Store']) await put(wt, path)
    expect(await onlyHere(repo, wt)).toBeUndefined()
  })
  it('that nobody makes again keep the folder, by name', async () => {
    await put(wt, 'local.env')
    expect(await onlyHere(repo, wt)).toBe('only this folder has local.env, which git ignores')
    await put(wt, 'secret/deep/key')
    await put(wt, 'secret/b')
    expect(await onlyHere(repo, wt)).toBe('only this folder has local.env and 2 more, which git ignores')
  })
  it.each(['data/target/labels.csv', 'data/coverage/map.csv', 'data/build/notes.md', 'secret/node_modules/x.js', 'secret/tsconfig.tsbuildinfo'])('%s counts: the folder is ignored as a whole, and not as one that is made again', async (path) => {
    await put(wt, path, 'by hand')
    expect(await onlyHere(repo, wt)).toBe(`only this folder has ${path}, which git ignores`)
  })
  it.each(['dist/gen.js', 'src/__pycache__/m.pyc'])('%s counts: git ignores the file, and has no word on the folder', async (path) => {
    await put(wt, path)
    expect(await onlyHere(repo, wt)).toBe(`only this folder has ${path}, which git ignores`)
  })
  it.each(['data/*', 'data/**'])('with "%s" all in that folder is ignored for its place, and not for its name', async (pattern) => {
    await put(repo, '.git/info/exclude', `${pattern}\n`)
    await put(repo, '.gitignore', '.claude/\nnode_modules/\n')
    await commit(repo, 'other words')
    await git(wt, ['reset', '--hard', 'main'])
    await put(wt, 'data/node_modules/x.js')
    expect(await onlyHere(repo, wt)).toBeUndefined()
    await put(wt, 'data/build/notes.md')
    expect(await onlyHere(repo, wt)).toBe('only this folder has data/build/notes.md, which git ignores')
  })
  it('are looked for in a folder that is ignored as a whole', async () => {
    await put(wt, 'secret/notes.md')
    expect(await onlyHere(repo, wt)).toBe('only this folder has secret/notes.md, which git ignores')
  })
  it('may go when the main checkout has the same one, to the last byte', async () => {
    const big = 'k'.repeat(700_000)
    await put(wt, 'local.env', big + 'A')
    await put(repo, 'local.env', big + 'B')
    expect(await onlyHere(repo, wt)).toContain('local.env')
    await put(repo, 'local.env', big + 'AA')
    expect(await onlyHere(repo, wt)).toContain('local.env')
    await put(repo, 'local.env', big + 'A')
    expect(await onlyHere(repo, wt)).toBeUndefined()
    await put(wt, 'empty.env', '')
    await put(repo, 'empty.env', '')
    expect(await onlyHere(repo, wt)).toBeUndefined()
  })
  it('do not go when what the main checkout has leads back into this very folder', async () => {
    await put(wt, 'local.env')
    await symlink(join(wt, 'local.env'), join(repo, 'local.env'))
    expect(await onlyHere(repo, wt)).toContain('local.env')
    await rm(join(repo, 'local.env'))
    await link(join(wt, 'local.env'), join(repo, 'local.env'))
    expect(await onlyHere(repo, wt)).toBeUndefined()
    await put(wt, 'secret/k')
    await symlink(join(wt, 'secret'), join(repo, 'secret'))
    expect(await onlyHere(repo, wt)).toContain('secret/k')
  })
  it('a link may go when it leads to what the main checkout has there, or is the same link', async () => {
    await put(repo, 'local.env')
    await symlink('../../../local.env', join(wt, 'local.env'))
    expect(await onlyHere(repo, wt)).toBeUndefined()
    await symlink('/nowhere/at/all', join(wt, 'other.env'))
    expect(await onlyHere(repo, wt)).toContain('other.env')
    await symlink('/nowhere/at/all', join(repo, 'other.env'))
    expect(await onlyHere(repo, wt)).toBeUndefined()
  })
  it('a file or a link with the name of such a folder is none', async () => {
    await put(repo, '.git/info/exclude', 'node_modules\nvenv\n')
    await put(wt, 'node_modules', 'not a folder')
    expect(await onlyHere(repo, wt)).toContain('has node_modules, which git ignores')
    await rm(join(wt, 'node_modules'))
    await put(root, 'elsewhere/x')
    await symlink(join(root, 'elsewhere'), join(wt, 'venv'))
    expect(await onlyHere(repo, wt)).toContain('has venv, which git ignores')
  })
  it('in a "build" that is a part of the repo count like any other', async () => {
    await put(wt, 'tools/build/sign.sh')
    await git(wt, ['add', '-f', 'tools/build/sign.sh'])
    await git(wt, [...ID, 'commit', '-m', 'sign'])
    await put(wt, 'tools/build/sign.env')
    expect(await onlyHere(repo, wt)).toBe('only this folder has tools/build/sign.env, which git ignores')
  })
  it('in "out" count: that is no name of a build alone', async () => {
    await put(wt, 'out/result.csv')
    expect(await onlyHere(repo, wt)).toContain('out/result.csv')
  })
  it('of a repo inside it count, with all that this one has', async () => {
    await mkdir(join(wt, 'data', 'other'), { recursive: true })
    await git(join(wt, 'data', 'other'), ['init', '-b', 'main'])
    expect(await onlyHere(repo, wt)).toMatch(/has data\/other\/\.git\//)
  })
  it('are named so that no name can break the line', async () => {
    await put(wt, 'a\nb.env')
    expect(await onlyHere(repo, wt)).not.toContain('\n')
  })
  it('that cannot be read, or not in time, keep the folder', async () => {
    await put(wt, 'local.env')
    await put(repo, 'local.env')
    expect(await onlyHere(repo, wt, { lookMs: -1 })).toBe(TOO_LONG)
    await chmod(join(repo, 'local.env'), 0)
    await expect(onlyHere(repo, wt)).rejects.toThrow('EACCES')
    await chmod(join(repo, 'local.env'), 0o600)
    await put(wt, 'secret/k')
    await chmod(join(wt, 'secret'), 0)
    await expect(onlyHere(repo, wt)).rejects.toThrow('EACCES')
    await chmod(join(wt, 'secret'), 0o700)
  })
  it('of which there are very many are given up on after a while', async () => {
    await Promise.all(Array.from({ length: 1500 }, (_, i) => Promise.all([put(wt, `data/${i % 30}/${i}`, 'same'), put(repo, `data/${i % 30}/${i}`, 'same')])))
    const from = performance.now()
    expect(await onlyHere(repo, wt, { lookMs: 20 })).toBe(TOO_LONG)
    expect(performance.now() - from).toBeLessThan(5000)
    expect(await onlyHere(repo, wt, { lookMs: 20_000 })).toBeUndefined()
  })
})

describe('the cache of a Python tool that only its own .gitignore hides', () => {
  const TAG = 'Signature: 8a477f597d28d172789f06886806bc55'
  /** As pytest 9.2, mypy 2.5 and ruff 0.17 make them. Ruff ends its tag without a line break. */
  const CACHES: Record<string, Record<string, string>> = {
    '.pytest_cache': { 'CACHEDIR.TAG': `${TAG}\n# This file is a cache directory tag created by pytest.\n`, 'README.md': '# pytest cache directory #\n', 'v/cache/nodeids': '[]' },
    '.mypy_cache': { 'CACHEDIR.TAG': `${TAG}\n# This file is a cache directory tag automatically created by mypy.\n`, '3.13/cache.0.db': 'x' },
    '.ruff_cache': { 'CACHEDIR.TAG': TAG, '0.17.8/7051227500655138830': 'x' }
  }
  const names = Object.keys(CACHES)
  async function cache(name: string, { at = name, tag }: { at?: string; tag?: string | null } = {}): Promise<void> {
    for (const [path, text] of Object.entries({ '.gitignore': '# Automatically created\n*\n', ...CACHES[name] })) await put(wt, `${at}/${path}`, path === 'CACHEDIR.TAG' && typeof tag === 'string' ? tag : text)
    if (tag === null) await rm(join(wt, at, 'CACHEDIR.TAG'))
  }
  const stays = (at: string): unknown => expect.stringMatching(new RegExp(`^only this folder has ${at.replaceAll('.', '\\.')}[/ ,]`))

  it.each(names)('%s goes, as the tool makes it, and Undo does not speak of it', async (name) => {
    await cache(name)
    await cache(name, { at: `packages/p/${name}` })
    const said = await look(repo, wt)
    expect(said).toMatchObject({ goes: { files: [], installed: [], built: [] } })
    expect('isAsItWas' in said && (await said.isAsItWas())).toBe(true)
  })
  it.each(names)('%s stays without the tag that says that it is a cache, or with another one', async (name) => {
    await cache(name, { tag: null })
    expect(await onlyHere(repo, wt)).toEqual(stays(name))
    for (const tag of ['Signature: 8a477f597d28d172789f06886806bc56\n', `# mine\n${TAG}\n`, `${TAG}0\n`, ` ${TAG}\n`, '']) {
      await cache(name, { tag })
      expect(await onlyHere(repo, wt), JSON.stringify(tag)).toEqual(stays(name))
    }
  })
  it('stays when the tag is a link', async () => {
    await cache('.ruff_cache', { tag: null })
    await put(root, 'tag', TAG)
    await symlink(join(root, 'tag'), join(wt, '.ruff_cache', 'CACHEDIR.TAG'))
    expect(await onlyHere(repo, wt)).toEqual(stays('.ruff_cache'))
  })
  it('stays when it is a link itself', async () => {
    await cache('.ruff_cache', { at: 'node_modules/.ruff_cache' })
    await rename(join(wt, 'node_modules', '.ruff_cache'), join(root, 'cache'))
    await symlink(join(root, 'cache'), join(wt, '.ruff_cache'))
    expect(await onlyHere(repo, wt)).toBe('1 file is not committed')
    await put(repo, '.git/info/exclude', '.ruff_cache\n')
    expect(await onlyHere(repo, wt)).toEqual(stays('.ruff_cache'))
  })
  it('stays below another folder that is ignored, also where that has a line for each thing in it', async () => {
    await cache('.pytest_cache', { at: 'data/.pytest_cache' })
    expect(await onlyHere(repo, wt)).toEqual(stays('data/.pytest_cache'))
    await rm(join(wt, 'data'), { recursive: true })
    await put(repo, '.git/info/exclude', 'out2/*\n')
    await cache('.pytest_cache', { at: 'out2/.pytest_cache' })
    expect(await onlyHere(repo, wt)).toEqual(stays('out2/.pytest_cache'))
  })
  it('stays when something else hides what is in it', async () => {
    await cache('.mypy_cache')
    await rm(join(wt, '.mypy_cache', '.gitignore'))
    await put(repo, '.git/info/exclude', '.mypy_cache/*\n')
    expect(await onlyHere(repo, wt)).toEqual(stays('.mypy_cache'))
  })
  it('stays with a clone in it', async () => {
    await cache('.pytest_cache')
    await git(wt, ['init', '-b', 'main', '.pytest_cache/d/lib'])
    expect(await onlyHere(repo, wt)).toBe('has another git repository in it, at .pytest_cache/d/lib')
  })
  it('stays with a file in it that git has', async () => {
    await cache('.mypy_cache')
    await put(wt, '.mypy_cache/mine.md')
    await git(wt, ['add', '-f', '.mypy_cache/mine.md'])
    await git(wt, [...ID, 'commit', '-m', 'mine'])
    expect(await onlyHere(repo, wt)).toEqual(stays('.mypy_cache'))
  })
  it.each(['.other_cache', '.venv', 'build2', '.Ruff_Cache'])('the tag alone frees nothing: %s', async (at) => {
    await cache('.ruff_cache', { at })
    expect(await onlyHere(repo, wt)).toEqual(stays(at))
  })
})

describe('a repo of its own', () => {
  const inIt = (at: string): string => `has another git repository in it, at ${at}`
  it.each(['build/_deps/lib', 'node_modules/@scope/lib/deep', 'node_modules'])('below a folder that is made again keeps it, with the place: %s', async (at) => {
    await put(wt, 'node_modules/x/i.js')
    await mkdir(join(wt, at), { recursive: true })
    await git(join(wt, at), ['init', '-b', 'main'])
    await put(wt, `${at}/fix.c`)
    await commit(join(wt, at), 'a fix of the user')
    expect(await onlyHere(repo, wt)).toBe(inIt(at))
  })
  it('counts as a worktree of another repo too, which has a file of that name, and without files of its own', async () => {
    const other = join(root, 'other')
    await git(root, ['init', '-b', 'main', other])
    await commit(other, 'one')
    await git(other, ['worktree', 'add', join(wt, 'node_modules', 'lib')])
    expect(await onlyHere(repo, wt)).toBe(inIt('node_modules/lib'))
    await git(other, ['worktree', 'remove', '--force', join(wt, 'node_modules', 'lib')])
    await git(root, ['init', '--bare', join(wt, 'node_modules', 'copy.git')])
    expect(await onlyHere(repo, wt)).toBe(inIt('node_modules/copy.git'))
  })
  it.each(['pkg', 'pkg/deep', 'pkg/deep/er'])('around files that this one has too keeps it, though git calls all of it clean: %s', async (at) => {
    await put(wt, 'pkg/deep/er/a.txt', 'a')
    await commit(wt, 'files')
    await git(join(wt, at), ['init', '-b', 'main'])
    await put(wt, `${at}/own.txt`)
    await commit(join(wt, at), 'own work')
    await rm(join(wt, at, 'own.txt'))
    expect(await git(wt, ['status', '--porcelain', '--ignored'])).toBe('')
    expect(await onlyHere(repo, wt)).toBe(inIt(at))
  })
  it('is not looked for behind a link', async () => {
    await git(root, ['init', '-b', 'main', join(root, 'other')])
    await mkdir(join(wt, 'node_modules'))
    await symlink(join(root, 'other'), join(wt, 'node_modules', 'other'))
    expect(await onlyHere(repo, wt)).toBeUndefined()
  })
  it('that nobody can look for, or not in time, keeps the folder', async () => {
    for (let i = 0; i < 300; i++) await mkdir(join(wt, 'node_modules', `p${i}`, 'dist'), { recursive: true })
    expect(await onlyHere(repo, wt, { walkMs: 1 })).toBe(TOO_MANY)
    expect(await onlyHere(repo, wt)).toBeUndefined()
    await chmod(join(wt, 'node_modules', 'p7'), 0)
    await expect(onlyHere(repo, wt)).rejects.toThrow('EACCES')
    await chmod(join(wt, 'node_modules', 'p7'), 0o700)
  })
})

describe('files that go through a filter of git', () => {
  const lost = (path: string): string => `git does not have all of ${path}, which goes through a filter`
  /** The filter of the repo, and one file that was committed through it from the worktree. */
  async function filtered(set: Record<string, string>, text: string, name = 'n.nb'): Promise<void> {
    for (const [key, value] of Object.entries(set)) await git(repo, ['config', `filter.f.${key}`, value])
    await put(wt, '.gitattributes', '*.nb filter=f\n')
    await put(wt, name, text)
    // git trusts its list only for a file that is older than the list.
    await utimes(join(wt, name), 1, 1)
    await commit(wt, 'through the filter')
    expect(await git(wt, ['status', '--porcelain'])).toBe('')
  }
  const strips = { clean: 'grep -v ^output', smudge: 'cat' }

  it.each(['n.nb', 'deep/2:x.nb', ':(top)é.nb'])('keep the folder when it has left a part of one out, though git calls that one clean: %s', async (name) => {
    await filtered(strips, 'code\noutput of 6 hours\n', name)
    expect(await onlyHere(repo, wt)).toBe(lost(name))
    await put(wt, name, 'code\n')
    await git(wt, ['add', '-A'])
    expect(await onlyHere(repo, wt)).toBeUndefined()
  })
  it('may go when git would write the very same again', async () => {
    await filtered({ clean: 'tr a-z b-za', smudge: 'tr b-za a-z' }, 'code\n')
    expect(await git(wt, ['show', 'HEAD:n.nb'])).toBe('dpef\n')
    expect(await onlyHere(repo, wt)).toBeUndefined()
  })
  it('keep it when only bytes that are no letters differ', async () => {
    await filtered({ clean: `perl -pe 's/\\xff/\\xfe/'`, smudge: 'cat' }, '')
    await writeFile(join(wt, 'n.nb'), Buffer.from([0xff, 10]))
    await commit(wt, 'bytes')
    expect(await onlyHere(repo, wt)).toBe(lost('n.nb'))
  })
  it('keep it when the filter fails, or takes too long', async () => {
    await filtered({ clean: 'tr a-z b-za', smudge: 'exit 3', required: 'true' }, 'code\n')
    await expect(onlyHere(repo, wt)).rejects.toThrow()
    await git(repo, ['config', 'filter.f.smudge', 'sleep 5'])
    expect(await onlyHere(repo, wt, { filterMs: 700 })).toBe(TOO_SLOW)
  })
  it('keep it also after the words for the filter were taken away: git does not look at the file again for that', async () => {
    await filtered(strips, 'code\noutput\n')
    await rm(join(wt, '.gitattributes'))
    await commit(wt, 'no filter any more')
    expect(await git(wt, ['status', '--porcelain'])).toBe('')
    expect(await onlyHere(repo, wt)).toBe(lost('n.nb'))
  })
  it('that are not there, as in a sparse checkout, are no obstacle', async () => {
    await filtered(strips, 'code\noutput\n')
    await git(wt, ['update-index', '--skip-worktree', 'n.nb'])
    await rm(join(wt, 'n.nb'))
    expect(await onlyHere(repo, wt)).toBeUndefined()
  })

  describe('of Git LFS', () => {
    let store: string
    let asked: string
    beforeEach(async () => {
      // The Mac on which this runs can have Git LFS set up for all repos.
      vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null')
      store = join(repo, '.git', 'lfs')
      asked = join(root, 'asked')
      const clean = join(root, 'clean.sh')
      await put(
        root,
        'clean.sh',
        `f=$(mktemp '${root}/lfs.XXXXXX'); cat > "$f"; grep -q ^version "$f" && exec cat "$f"; id=$(shasum -a 256 "$f" | cut -c1-64); size=$(wc -c < "$f" | tr -d ' ')
d='${store}'/objects/$(echo $id | cut -c1-2)/$(echo $id | cut -c3-4); mkdir -p "$d"; mv "$f" "$d/$id"
printf 'version https://git-lfs.github.com/spec/v1\\noid sha256:%s\\nsize %s\\n' $id $size\n`
      )
      await git(repo, ['config', 'filter.lfs.clean', `sh '${clean}'`])
      // It would fetch from a server what the store does not have.
      await git(repo, ['config', 'filter.lfs.smudge', `touch '${asked}'; cat`])
      await put(wt, '.gitattributes', '*.bin filter=lfs -text\n')
      await put(wt, 'big.bin', 'b'.repeat(5000))
      await utimes(join(wt, 'big.bin'), 1, 1)
      await commit(wt, 'big')
      expect(await git(wt, ['show', 'HEAD:big.bin'])).toMatch(/^version .*\noid sha256:[0-9a-f]{64}\nsize 5000\n$/)
      expect(await git(wt, ['status', '--porcelain'])).toBe('')
    })
    afterEach(async () => {
      vi.unstubAllEnvs()
      expect(await readdir(root)).not.toContain('asked')
    })

    it('go, when the store of the repo has the same', async () => {
      expect(await onlyHere(repo, wt)).toBeUndefined()
    })
    it('stay when the store does not have it, or not all of it', async () => {
      await rename(join(store, 'objects'), join(store, 'away'))
      expect(await onlyHere(repo, wt)).toBe(lost('big.bin'))
      await rename(join(store, 'away'), join(store, 'objects'))
      const [a] = await readdir(join(store, 'objects'))
      const [b] = await readdir(join(store, 'objects', a!))
      const [id] = await readdir(join(store, 'objects', a!, b!))
      await writeFile(join(store, 'objects', a!, b!, id!), 'half')
      expect(await onlyHere(repo, wt)).toBe(lost('big.bin'))
    })
    it('are looked for where the settings have the store, but not in this very folder', async () => {
      await git(repo, ['config', 'lfs.storage', 'elsewhere'])
      expect(await onlyHere(repo, wt)).toBe(lost('big.bin'))
      await rename(store, join(repo, '.git', 'elsewhere'))
      expect(await onlyHere(repo, wt)).toBeUndefined()
      await rename(join(repo, '.git', 'elsewhere'), join(wt, 'node_modules'))
      await git(repo, ['config', 'lfs.storage', join(wt, 'node_modules')])
      expect(await onlyHere(repo, wt)).toBe(lost('big.bin'))
    })
    it('stay when the file is another one by now, also when git was told to look away', async () => {
      await git(wt, ['update-index', '--assume-unchanged', 'big.bin'])
      await put(wt, 'big.bin', 'c'.repeat(5000))
      expect(await onlyHere(repo, wt)).toBe(lost('big.bin'))
    })
    it('go when only the pointer was ever checked out', async () => {
      await put(wt, 'big.bin', await git(wt, ['show', 'HEAD:big.bin']))
      await git(wt, ['add', '-A'])
      await rm(join(store, 'objects'), { recursive: true })
      expect(await onlyHere(repo, wt)).toBeUndefined()
    })
  })
})

describe('once more, right before the folder goes', () => {
  async function isAsItWas(change: () => Promise<unknown>): Promise<boolean> {
    const said = await look(repo, wt)
    if ('stays' in said) throw new Error(said.stays)
    await change()
    return said.isAsItWas()
  }
  beforeEach(async () => {
    for (const dir of [wt, repo]) for (const path of ['same.env', 'secret/deep/key']) await put(dir, path, 'same')
    await put(wt, 'node_modules/x/i.js')
    await git(repo, ['config', 'filter.f.clean', 'grep -v ^output'])
    await put(wt, '.gitattributes', '*.nb filter=f\n')
    await put(wt, 'n.nb', 'code\n')
    await commit(wt, 'a notebook')
  })
  it('also what a link in the main checkout leads to', async () => {
    await put(root, 'elsewhere.env', 'same')
    await rm(join(repo, 'same.env'))
    await symlink(join(root, 'elsewhere.env'), join(repo, 'same.env'))
    expect(await isAsItWas(async () => undefined)).toBe(true)
    expect(await isAsItWas(() => put(root, 'elsewhere.env', 'more'))).toBe(false)
  })
  it('all is as it was when nothing has changed', async () => {
    expect(await isAsItWas(async () => undefined)).toBe(true)
  })
  it.each<[string, () => Promise<unknown>]>([
    ['a new file that git ignores', () => put(wt, 'late.env')],
    ['one more in a folder that is ignored as a whole', () => put(wt, 'secret/deep/late')],
    ['a new folder that is ignored', () => put(wt, 'data/late')],
    ['a new file that git does not ignore', () => put(wt, 'late.txt')],
    [
      'another word of the same length in one that the main checkout has too, at the time of before',
      async () => {
        const { atime, mtime } = await stat(join(wt, 'same.env'))
        await put(wt, 'same.env', 'mine')
        await utimes(join(wt, 'same.env'), atime, mtime)
      }
    ],
    ['the one in the main checkout: then this is the only one with these words', () => put(repo, 'secret/deep/key', 'more')],
    ['the one in the main checkout is gone', () => rm(join(repo, 'same.env'))],
    ['a file with a filter gets what git will not hear of', () => put(wt, 'n.nb', 'code\noutput\n')]
  ])('%s is seen', async (_what, change) => {
    expect(await isAsItWas(change)).toBe(false)
  })
})

describe('what git keeps with the folder alone', () => {
  const onNone = (id: string): string => `only this folder knows commit ${id.slice(0, 10)}, which is on no branch`
  const head = async (): Promise<string> => (await git(wt, ['rev-parse', 'HEAD'])).trim()
  /** main goes on, and what the worktree has made of the same line since does not go with that. */
  async function twoWays(): Promise<void> {
    await put(repo, 'a.txt', 'main')
    await commit(repo, 'main goes on')
    await put(wt, 'a.txt', 'mine')
    await commit(wt, 'mine')
  }
  async function rebasedByHand(): Promise<void> {
    await git(wt, [...ID, 'rebase', 'main']).catch(() => undefined)
    await put(wt, 'a.txt', 'put together by hand')
    await git(wt, ['add', '-A'])
    await git(wt, [...ID, 'rebase', '--continue'], { env: { GIT_EDITOR: 'true' } })
  }
  it('the result of a rebase on no branch', async () => {
    await twoWays()
    await git(wt, ['switch', '--detach'])
    await rebasedByHand()
    const lost = await head()
    await git(wt, ['switch', 'a'])
    expect(await onlyHere(repo, wt)).toBe(onNone(lost))
    // A tag, a branch or one on a server is enough.
    await git(wt, ['tag', 'keep', lost])
    expect(await onlyHere(repo, wt)).toBeUndefined()
    await git(wt, ['tag', '-d', 'keep'])
    await git(wt, ['update-ref', 'refs/remotes/origin/x', lost])
    expect(await onlyHere(repo, wt)).toBeUndefined()
  })
  it('the merge that a pull made on no branch', async () => {
    await put(repo, 'other.txt')
    await commit(repo, 'main goes on')
    await put(wt, 'mine.txt')
    await commit(wt, 'mine')
    await git(wt, ['switch', '--detach'])
    await git(wt, [...ID, 'pull', '--no-rebase', '--no-edit', repo, 'main'])
    const lost = await head()
    await git(wt, ['switch', 'a'])
    expect(await onlyHere(repo, wt)).toBe(onNone(lost))
  })
  it.each<[string, () => Promise<unknown>]>([
    ['a reset', () => git(wt, ['reset', '--hard', 'main'])],
    [
      'the next rebase',
      async () => {
        await put(repo, 'more.txt')
        await commit(repo, 'main goes on once more')
        await git(wt, [...ID, 'rebase', 'main'])
        await git(wt, ['branch', 'keep'])
      }
    ]
  ])('and one that %s left behind there', async (_what, leave) => {
    await twoWays()
    await git(wt, ['switch', '--detach'])
    await rebasedByHand()
    const lost = await head()
    await leave()
    await git(wt, ['switch', 'a'])
    expect(await onlyHere(repo, wt)).toBe(onNone(lost))
  })
  it('the result of a rebase on a branch that was deleted after that', async () => {
    await twoWays()
    await git(wt, ['switch', '-c', 'tried'])
    await rebasedByHand()
    const lost = await head()
    await git(wt, ['switch', 'a'])
    expect(await onlyHere(repo, wt)).toBeUndefined()
    await git(wt, ['branch', '-D', 'tried'])
    expect(await onlyHere(repo, wt)).toBe(onNone(lost))
  })
  it('but nothing of a rebase or a reset on a branch, whose own log has what was there before', async () => {
    await twoWays()
    await rebasedByHand()
    await git(wt, ['reset', '--hard', 'main'])
    await git(wt, ['switch', '--detach'])
    await git(wt, ['switch', 'a'])
    expect(await onlyHere(repo, wt)).toBeUndefined()
  })
  it('a commit that was made on no branch, after the branch is checked out again', async () => {
    await git(wt, ['switch', '--detach'])
    await put(wt, 'b.txt')
    const lost = await commit(wt, 'lost')
    await git(wt, ['switch', 'a'])
    expect(await onlyHere(repo, wt)).toBe(onNone(lost))
    await git(wt, ['branch', 'keep', lost])
    expect(await onlyHere(repo, wt)).toBeUndefined()
    // Its branch is deleted, and the log of that with it.
    await git(repo, ['branch', '-D', 'keep'])
    expect(await onlyHere(repo, wt)).toContain(lost.slice(0, 10))
  })
  it('but not one that was replaced on a branch, or that a rebase made on its way', async () => {
    await put(wt, 'b.txt')
    await commit(wt, 'one')
    await git(wt, [...ID, 'commit', '--amend', '-m', 'one, better'])
    await commit(repo, 'main goes on')
    await git(wt, [...ID, 'rebase', 'main'])
    await git(wt, ['reset', '--hard', 'main'])
    expect(await onlyHere(repo, wt)).toBeUndefined()
  })
  it('nothing where git keeps no logs', async () => {
    await git(repo, ['config', 'core.logAllRefUpdates', 'false'])
    await rm(join(repo, '.git', 'logs'), { recursive: true })
    await rm(join(repo, '.git', 'worktrees', 'A', 'logs'), { recursive: true })
    await put(wt, 'b.txt')
    await commit(wt, 'one')
    expect(await onlyHere(repo, wt)).toBeUndefined()
  })
  it('a bisect, from its first word on', async () => {
    await commit(wt, 'two')
    await commit(wt, 'three')
    await git(wt, ['bisect', 'start'])
    expect(await onlyHere(repo, wt)).toBe('a bisect is half done in it')
    await git(wt, ['bisect', 'bad'])
    await git(wt, ['bisect', 'good', 'main'])
    expect(await onlyHere(repo, wt)).toBe('a bisect is half done in it')
    await git(wt, ['bisect', 'reset'])
    expect(await onlyHere(repo, wt)).toBeUndefined()
  })
  it('marks of its own', async () => {
    await git(wt, ['update-ref', 'refs/worktree/mine', 'HEAD'])
    expect(await onlyHere(repo, wt)).toBe('git has marks in it that belong to this folder alone')
  })
  it('settings of its own, but not those that git copied from the main checkout', async () => {
    await git(repo, ['config', 'extensions.worktreeConfig', 'true'])
    await git(wt, ['config', '--worktree', 'user.email', 'me@example.com'])
    expect(await onlyHere(repo, wt)).toBe('it has git settings of its own')
  })
  it('the choice of files of a sparse checkout is no obstacle when it is that of the main checkout', async () => {
    await put(repo, 'one/x')
    await put(repo, 'two/x')
    await commit(repo, 'folders')
    await git(repo, ['sparse-checkout', 'set', 'one'])
    const b = join(repo, '.claude', 'worktrees', 'B')
    await git(repo, ['worktree', 'add', '-b', 'b', b])
    expect(await onlyHere(repo, b)).toBeUndefined()
    await git(b, ['sparse-checkout', 'set', 'two'])
    expect(await onlyHere(repo, b)).toBe('it has git settings of its own')
  })
  it('a lock, and submodules: git would refuse, and the clean-up command must not have run by then', async () => {
    await git(repo, ['worktree', 'lock', wt])
    expect(await onlyHere(repo, wt)).toBe('it is locked in git')
    await git(repo, ['worktree', 'unlock', wt])
    await git(wt, ['update-index', '--add', '--cacheinfo', `160000,${(await git(wt, ['rev-parse', 'HEAD'])).trim()},sub`])
    await git(wt, [...ID, 'commit', '-m', 'sub'])
    await mkdir(join(wt, 'sub'))
    expect(await onlyHere(repo, wt)).toBe('it has submodules, which git does not remove')
  })
})

it('a plain folder at its place is not taken for it: there git would speak of the main checkout', async () => {
  await rm(join(wt, '.git'))
  expect(await onlyHere(repo, wt)).toBe('git does not know it as a worktree of this repo any more')
})
