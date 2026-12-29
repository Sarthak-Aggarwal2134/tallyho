// Where a check runs, what it names and what its script does: with real files, and a made-up git.
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readStart } from '../../src/main/testing/place'

let root: string
let folder: string
const isIgnored = vi.fn(async (_folder: string, paths: string[]) => paths.some((p) => /^(tmp|dist)(\/|$)/.test(p)))
const start = (command: string, cwd = folder) => readStart(folder, cwd, command, { isIgnored })
const scripts = (of: Record<string, unknown>, dir = folder): Promise<void> => writeFile(join(dir, 'package.json'), JSON.stringify({ scripts: of }))

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'td-place-')))
  // As in the app: the folder of a ticket is itself below such a one.
  folder = join(root, 'repo', '.claude', 'worktrees', 'SHOP-1')
  for (const dir of ['src', 'tmp/clone', 'dist', 'packages/a', 'lib/.git', '.claude/worktrees/agent-1/src']) await mkdir(join(folder, dir), { recursive: true })
  await writeFile(join(folder, '.git'), 'gitdir: elsewhere')
  await mkdir(join(root, 'other'))
  await symlink(join(root, 'other'), join(folder, 'link'))
  await symlink(join(folder, 'tmp', 'clone'), join(folder, 'inner'))
  isIgnored.mockClear()
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 3 }))

describe('the place of a check', () => {
  it.each([
    ['npx vitest run', { dir: '' }],
    ['npx vitest run --project node', { dir: '' }],
    ['npx vitest run src/a.test.ts', { dir: '' }],
    ['npx vitest run --root packages/a', { dir: '' }],
    ['npx vite build', { dir: '' }],
    ['npx vite build --outDir dist', { dir: '' }],
    ['npx vitest run -t "tmp"', { dir: '', doubt: 'ignored' }],
    ['cd packages/a && npx vitest run', { dir: 'packages/a' }],
    // Where the app does not see the code it says which place that is, or two of them would be one.
    ['cd tmp/clone && npx vitest run', { doubt: 'ignored', place: 'tmp/clone' }],
    ['cd inner && npx vitest run', { doubt: 'ignored', place: 'tmp/clone' }],
    ['cd .claude/worktrees/agent-1 && npx vitest run', { doubt: 'helperTree', place: '.claude/worktrees/agent-1' }],
    ['cd lib && npx vitest run', { doubt: 'otherRepo', place: 'lib' }],
    ['cd link && npx vitest run', { place: '../../../../other' }],
    ['cd ../SHOP-2 && npx vitest run', { place: '../SHOP-2' }],
    // `dir` is where the line begins. That a part of it goes on elsewhere stands in its words.
    ['npx vitest run && cd packages/a && npx vitest run', { dir: '' }],
    ['npx vitest run; cd packages && npx vitest run ../tmp/clone', { dir: '', doubt: 'ignored' }],
    ['npx vitest run; cd "$X" && npx vitest run tmp/clone', { dir: '' }],
    ['make -C packages/a test | tail -5', { dir: '' }],
    ['npx vitest run --root tmp/clone', { dir: '', doubt: 'ignored' }],
    ['npx vitest run --root=tmp/clone', { dir: '', doubt: 'ignored' }],
    ['npx vitest run --dir ./tmp/clone', { dir: '', doubt: 'ignored' }],
    ['npx vitest run --config tmp/vitest.config.ts', { dir: '', doubt: 'ignored' }],
    ['npx vitest run tmp/clone/a.test.ts', { dir: '', doubt: 'ignored' }],
    ['npx vitest run "tmp/**/*.test.ts"', { dir: '', doubt: 'ignored' }],
    ['npx eslint tmp', { dir: '', doubt: 'ignored' }],
    ['npx eslint -ctmp/eslint.config.js src', { dir: '', doubt: 'ignored' }],
    ['npx vitest run --root .claude/worktrees/agent-1', { dir: '', doubt: 'helperTree' }],
    ['npx vitest run lib/a.test.ts', { dir: '', doubt: 'otherRepo' }],
    ['npx vitest run link/a.test.ts', { dir: '', doubt: 'elsewhere' }],
    ['cd packages/a && npx vitest run inner', { dir: 'packages/a' }]
  ])('%s', async (command, facts) => {
    expect(await start(command)).toEqual(facts)
  })
  it('asks git only when there is a place to ask about, and says so when it cannot answer', async () => {
    await start('npx vitest run')
    expect(isIgnored).not.toHaveBeenCalled()
    isIgnored.mockRejectedValueOnce(new Error('no'))
    expect(await start('npx vitest run src/a.test.ts')).toEqual({ doubt: 'place' })
  })
  it('is none without a folder to begin in', async () => {
    expect(await readStart(folder, undefined, 'npx vitest run', { isIgnored })).toEqual({})
  })
})

describe('a script of package.json is judged as if Claude had typed it', () => {
  const FOLLOWED = { dir: '', script: 'followed' }
  const doubted = (doubt: string) => ({ dir: '', script: 'doubted', doubt })
  it.each([
    ['a plain one', { lint: 'eslint .' }, FOLLOWED],
    ['several checks', { lint: 'eslint . && tsc --noEmit' }, FOLLOWED],
    ['one that runs another', { lint: 'npm run lint:js', 'lint:js': 'eslint src' }, FOLLOWED],
    ['one that runs tests', { lint: 'eslint . && vitest run' }, { ...FOLLOWED, isTest: true }],
    ['writes to an ignored folder', { lint: 'eslint . --cache-location dist/cache' }, FOLLOWED],
    ['|| true', { lint: 'eslint . || true' }, doubted('joined')],
    [';', { lint: 'eslint . ; echo done' }, doubted('joined')],
    ['a pipe', { lint: 'eslint . | tee lint.txt' }, doubted('pipe')],
    ['a flag that swallows errors', { lint: 'ruff check --exit-zero' }, doubted('unknown')],
    ['the same for golangci', { lint: 'golangci-lint run --issues-exit-code=0' }, doubted('unknown')],
    ['one that runs the scripts of others', { lint: 'turbo run lint' }, doubted('others')],
    ['a program nobody knows', { lint: 'node scripts/lint.mjs' }, doubted('unknown')],
    ['|| true two levels down', { lint: 'npm run lint:js', 'lint:js': 'eslint . || true' }, doubted('joined')],
    ['three levels', { lint: 'npm run lint:a', 'lint:a': 'npm run lint:b', 'lint:b': 'eslint .' }, doubted('deep')],
    ['itself', { lint: 'npm run lint' }, doubted('deep')],
    ['two test commands', { lint: 'vitest run && jest' }, { ...doubted('several'), isTest: true }],
    ['two test commands in two scripts', { lint: 'npm run test:a && npm run test:b', 'test:a': 'vitest run a', 'test:b': 'vitest run b' }, { ...doubted('several'), isTest: true }],
    ['something before it', { prelint: 'git stash', lint: 'eslint .', postlint: 'git stash pop' }, doubted('unknown')],
    ['a check before it', { prelint: 'tsc --noEmit', lint: 'eslint .' }, FOLLOWED],
    ['in an ignored folder', { lint: 'cd tmp/clone && eslint .' }, doubted('ignored')],
    ['of an ignored folder', { lint: 'eslint tmp' }, doubted('ignored')],
    ['of a folder outside', { lint: 'eslint ../other' }, doubted('elsewhere')],
    ['none of that name', { build: 'tsc' }, doubted('unread')],
    ['no text', { lint: 7 }, doubted('unread')],
    ['an empty one', { lint: '' }, doubted('unknown')]
  ])('%s', async (_name, of, facts) => {
    await scripts(of)
    expect(await start('npm run lint')).toEqual(facts)
  })
  it('cannot tell without a package.json, or with one that cannot be read', async () => {
    expect(await start('npm run lint')).toEqual(doubted('unread'))
    await writeFile(join(folder, 'package.json'), '{ "scripts": ')
    expect(await start('npm run lint')).toEqual(doubted('unread'))
    // None above the folder of the ticket counts.
    await rm(join(folder, 'package.json'))
    await scripts({ lint: 'eslint .' }, root)
    expect(await start('npm run lint')).toEqual(doubted('unread'))
  })
  it('takes that of the folder it runs in, or the next one above', async () => {
    await scripts({ lint: 'eslint . || true' })
    await scripts({ lint: 'eslint .' }, join(folder, 'packages', 'a'))
    expect(await start('cd packages/a && npm run lint')).toEqual({ ...FOLLOWED, dir: 'packages/a' })
    expect(await start('cd src && npm run lint')).toEqual({ ...doubted('joined'), dir: 'src' })
    expect(await start('npx tsc && npm run lint')).toEqual(doubted('joined'))
  })
  it.each([
    ['one plain test command', { test: 'vitest run' }, 'npm test', { runs: 'vitest run' }],
    ['with a variable of its own', { test: 'TZ=UTC jest --ci' }, 'npm test -- a.test.ts', { runs: 'TZ=UTC jest --ci' }],
    ['one that runs another script', { test: 'npm run unit', unit: 'vitest run' }, 'npm test', {}],
    ['something before it', { pretest: 'tsc', test: 'vitest run' }, 'npm test', {}],
    ['two checks', { test: 'tsc && vitest run' }, 'npm test', {}],
    ['another folder', { test: 'cd packages/a && vitest run' }, 'npm test', {}]
  ])('says what a script comes down to: %s', async (_name, of, command, more) => {
    await scripts(of)
    expect(await start(command)).toEqual({ ...FOLLOWED, isTest: true, ...more })
  })
  it('not from a folder below it, as the script runs in its own', async () => {
    await scripts({ test: 'vitest run' })
    expect(await start('npm test', join(folder, 'src'))).toEqual({ ...FOLLOWED, dir: 'src', isTest: true })
  })
  it('follows the script of the package that the command names, and no other one', async () => {
    const named = (name: string, dir: string, test: string) => writeFile(join(folder, dir, 'package.json'), JSON.stringify({ name, scripts: { test } }))
    await scripts({ test: 'vitest run || true' })
    await mkdir(join(folder, 'packages', 'b'))
    await named('@acme/web', 'packages/a', 'vitest run')
    await named('api', 'packages/b', 'jest || true')
    const packages = async () => ['package.json', 'packages/a/package.json', 'packages/b/package.json']
    const ask = (command: string) => readStart(folder, folder, command, { isIgnored, packages })
    const web = { ...FOLLOWED, isTest: true, runs: 'vitest run' }
    // The same behind a pipe: the line begins at the top, and the script is that of the package.
    expect(await ask('npm --prefix packages/a test | tail -5')).toEqual({ ...FOLLOWED, isTest: true })
    expect(await ask('npm --prefix packages/b test | tail -5')).toEqual({ ...doubted('joined'), isTest: true })
    expect(await ask('npx tsc && cd "$X" && npm test')).toEqual({ ...doubted('place'), isTest: true })
    for (const command of ['pnpm --filter @acme/web test', 'pnpm --filter web test', 'npm -w packages/a test', 'pnpm --filter ./packages/a test', 'yarn workspace @acme/web test']) expect(await ask(command), command).toEqual(web)
    expect(await ask('npm --prefix packages/a test')).toEqual({ ...web, dir: 'packages/a' })
    expect(await ask('pnpm --filter api test')).toEqual({ ...doubted('joined'), isTest: true })
    expect(await ask('pnpm --filter nobody test')).toEqual(doubted('unread'))
    // Two of that name: nobody knows which one.
    await named('web', 'packages/b', 'jest')
    await named('web', 'packages/a', 'jest')
    expect(await ask('pnpm --filter web test')).toEqual(doubted('unread'))
    expect(await readStart(folder, folder, 'pnpm --filter web test', { isIgnored, packages: async () => Promise.reject(new Error('no git')) })).toEqual(doubted('unread'))
  })
  it('a name that is also a program runs the script first', async () => {
    await scripts({})
    expect(await start('pnpm eslint .')).toEqual({ dir: '' })
    await scripts({ eslint: 'eslint . || true' })
    expect(await start('pnpm eslint .')).toEqual(doubted('joined'))
  })
})
