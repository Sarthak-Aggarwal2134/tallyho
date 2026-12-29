// The code of a library: read only in the folders where a ticket's repo has its packages, by no link out of them, with the version that is installed.
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findInPackages, packageFolders, type PackageFolder } from '../../src/main/board/packages'

let top: string
let folder: string
let repo: string
let home: string
const put = async (path: string, text = 'x\n'): Promise<void> => {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, text)
}
const SITE = '.venv/lib/python3.12/site-packages'
beforeEach(async () => {
  top = await realpath(await mkdtemp(join(tmpdir(), 'td-packages-')))
  ;[repo, folder, home] = [join(top, 'repo'), join(top, 'repo/.worktrees/one'), join(top, 'home')]
  for (const dir of [folder, home]) await mkdir(dir, { recursive: true })
})
afterEach(() => rm(top, { recursive: true, force: true, maxRetries: 5 }))

const folders = (files: string[] = [], env: NodeJS.ProcessEnv = {}): Promise<PackageFolder[]> => packageFolders({ folder, repo, files, env, home })
const find = async (file: string, library?: string, files?: string[]): Promise<object | undefined> => {
  const found = await findInPackages(await folders(files), file, library)
  return found && { file: found.file, library: found.library, path: found.path.slice(top.length + 1) }
}

describe('Python', () => {
  beforeEach(async () => {
    await put(join(repo, SITE, 'mailer/client.py'))
    await put(join(repo, SITE, 'mailer_kit-2.1.0.dist-info/RECORD'), 'mailer/__init__.py,sha256=a,1\nmailer/client.py,sha256=b,2\n')
    await put(join(repo, SITE, 'other-1.0.dist-info/RECORD'), 'other.py,,\n')
  })

  it('has the package that owns the file, and its installed version, also from the main folder of the repo', async () => {
    const is = { file: 'mailer/client.py', library: { name: 'mailer_kit', version: '2.1.0' }, path: `repo/${SITE}/mailer/client.py` }
    expect(await find('mailer/client.py', 'mailer-kit')).toEqual(is)
    // Whatever name Claude gives it.
    expect(await find('mailer/client.py', 'other')).toEqual(is)
    expect(await find('mailer/client.py')).toEqual(is)
    expect(await find(`${SITE}/mailer/client.py`)).toEqual(is)
    expect(await find(join(repo, SITE, 'mailer/client.py'))).toEqual(is)
  })

  it('without a list of its files has the name of its folder, and no version', async () => {
    await put(join(repo, SITE, 'bare/a.py'))
    expect(await find('bare/a.py', 'other')).toMatchObject({ library: { name: 'bare' } })
  })
})

describe('Node', () => {
  it('has the nearest one to the change, with a scope in its name', async () => {
    await put(join(folder, 'node_modules/@acme/mail/lib/post.js'))
    await put(join(folder, 'node_modules/@acme/mail/package.json'), '{"version":"1.0.0"}')
    await put(join(folder, 'web/node_modules/@acme/mail/lib/post.js'))
    await put(join(folder, 'web/node_modules/@acme/mail/package.json'), '{"version":"2.0.0"}')
    expect(await find('@acme/mail/lib/post.js')).toMatchObject({ library: { name: '@acme/mail', version: '1.0.0' } })
    expect(await find('@acme/mail/lib/post.js', undefined, ['web/src/a.ts'])).toMatchObject({ library: { name: '@acme/mail', version: '2.0.0' }, path: 'repo/.worktrees/one/web/node_modules/@acme/mail/lib/post.js' })
  })

  it('has the inner one of two', async () => {
    await put(join(folder, 'node_modules/.pnpm/mail@3.0.0/node_modules/mail/i.js'))
    await put(join(folder, 'node_modules/.pnpm/mail@3.0.0/node_modules/mail/package.json'), '{"version":"3.0.0"}')
    expect(await find('node_modules/.pnpm/mail@3.0.0/node_modules/mail/i.js')).toMatchObject({ library: { name: 'mail', version: '3.0.0' } })
  })

  it('says no version that is none', async () => {
    for (const [name, text] of [['a', '{"version":7}'], ['b', 'no json'], ['c', '{"version":"1.0 <b>"}']]) {
      await put(join(folder, `node_modules/${name}/i.js`))
      await put(join(folder, `node_modules/${name}/package.json`), text)
      expect(await find(`${name}/i.js`)).toMatchObject({ library: { name } })
      expect(await find(`${name}/i.js`)).not.toHaveProperty('library.version')
    }
  })
})

describe('Go', () => {
  beforeEach(async () => {
    await put(join(home, 'go/pkg/mod/example.com/!acme/mail@v1.2.3/post.go'))
    await put(join(home, 'go/pkg/mod/example.com/!acme/mail@v9.0.0/post.go'))
    await put(join(home, 'go/pkg/mod/example.com/secret@v1.0.0/a.go'))
  })

  it('has only the modules that go.mod names, and of these that version', async () => {
    expect(await find('example.com/Acme/mail/post.go')).toBeUndefined()
    await put(join(folder, 'go.mod'), 'module example.com/shop\n\ngo 1.24\n\nrequire (\n\texample.com/Acme/mail v1.2.3 // indirect\n)\n')
    const is = { file: 'example.com/Acme/mail/post.go', library: { name: 'example.com/Acme/mail', version: 'v1.2.3' }, path: 'home/go/pkg/mod/example.com/!acme/mail@v1.2.3/post.go' }
    expect(await find('example.com/Acme/mail/post.go')).toEqual(is)
    expect(await find('example.com/Acme/mail@v1.2.3/post.go')).toEqual(is)
    expect(await find(join(home, 'go/pkg/mod/example.com/!acme/mail@v1.2.3/post.go'))).toEqual(is)
    expect(await find('example.com/Acme/mail@v9.0.0/post.go')).toBeUndefined()
    expect(await find('example.com/secret@v1.0.0/a.go')).toBeUndefined()
    expect(await find('example.com/secret/a.go')).toBeUndefined()
  })

  it('has no module that go.mod or go.work replaces or leaves out', async () => {
    const at = 'example.com/Acme/mail@v1.2.3/post.go'
    const is = async (mod: string): Promise<boolean> => (await put(join(folder, 'go.mod'), `module m\n${mod}`), (await find(at)) !== undefined)
    const need = 'require example.com/Acme/mail v1.2.3\n'
    expect(await is(`${need}replace example.com/other => ../fork\nexclude example.com/Acme/mail v1.0.0\n`)).toBe(true)
    for (const more of ['replace example.com/Acme/mail => ../fork\n', 'replace example.com/Acme/mail v1.2.3 => example.com/fork v1.0.0\n', 'replace (\n\texample.com/Acme/mail => ../fork // for now\n)\n']) expect(await is(need + more), more).toBe(false)
    expect(await is('require example.com/Acme/mail v1.9.9\nexclude (\n\texample.com/Acme/mail v1.2.3\n)\n')).toBe(false)
    expect(await is('require example.com/fork v1.0.0\nreplace example.com/x => example.com/Acme/mail v1.2.3\n')).toBe(false)
    await put(join(folder, 'go.work'), 'use .\nreplace example.com/Acme/mail => ../fork\n')
    expect(await is(need)).toBe(false)
  })

  it('looks where the settings of Go say', async () => {
    await put(join(top, 'cache/example.com/mail@v1.0.0/a.go'))
    await put(join(folder, 'go.mod'), 'require example.com/mail v1.0.0\n')
    const its = await packageFolders({ folder, repo, files: [], env: { GOMODCACHE: join(top, 'cache') }, home })
    expect(await findInPackages(its, 'example.com/mail/a.go')).toMatchObject({ library: { version: 'v1.0.0' } })
  })
})

describe('nothing outside of the packages', () => {
  beforeEach(async () => {
    await put(join(top, 'secret/key.js'))
    await put(join(repo, 'node_modules/mail/i.js'))
    await put(join(repo, '.env'))
    await put(join(repo, 'src/own.js'))
  })

  it('is reached by a name, a way up, a sign that nobody sees, or a file that is none', async () => {
    for (const file of ['../.env', 'mail/../../.env', '../src/own.js', 'node_modules/../../.env', join(top, 'secret/key.js'), join(repo, '.env'), 'mail', '', '.', 'mail/i\u202E.js', 'x'.repeat(2000), 'mail/none.js']) expect(await find(file)).toBeUndefined()
    expect(await find('mail/i.js')).toBeDefined()
  })

  it('is reached by a link: of a file, of a package, or of the whole folder', async () => {
    await symlink(join(top, 'secret/key.js'), join(repo, 'node_modules/mail/key.js'))
    await symlink(join(top, 'secret'), join(repo, 'node_modules/linked'))
    // A package of the same repo is no library either: it is the user's own code.
    await symlink(join(repo, 'src'), join(repo, 'node_modules/own'))
    expect([await find('mail/key.js'), await find('linked/key.js'), await find('own/own.js')]).toEqual([undefined, undefined, undefined])
    await symlink(join(top, 'secret'), join(folder, 'node_modules'))
    expect(await find('key.js')).toBeUndefined()
  })

  it('and the folder of a worktree that leads to that of its repo is one of them', async () => {
    await symlink(join(repo, 'node_modules'), join(folder, 'node_modules'))
    expect(await find('mail/i.js')).toMatchObject({ path: 'repo/node_modules/mail/i.js' })
    expect(await folders()).toHaveLength(1)
  })
})
