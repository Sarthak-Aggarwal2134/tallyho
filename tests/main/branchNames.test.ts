import { mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { git } from '../../src/main/git/git'
import { createBranchDesk, readNames } from '../../src/main/git/branchNames'
import type { Ticket } from '@shared/ticket'

const NOW = Date.UTC(2026, 5, 20)
const DAY = 24 * 60 * 60 * 1000
const authors = [['Mina Vale', 'mina@example.test'], ['Olaf Brook', 'olaf@example.test'], ['Ida Fern', 'ida@example.test']] as const

let root: string
let repo: string

/** A commit of `who`, `daysOld` days before NOW, that a branch of the server can stand on. */
async function commitAs(who: number, message: string, daysOld = 1): Promise<string> {
  const [name, email] = authors[who]!
  const date = new Date(NOW - daysOld * DAY).toISOString()
  await git(repo, ['commit', '-q', '--allow-empty', '-m', message], { env: { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_AUTHOR_DATE: date, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email, GIT_COMMITTER_DATE: date } })
  return (await git(repo, ['rev-parse', 'HEAD'])).trim()
}
/** As a fetch would have left them. */
const onServer = (name: string, commit: string): Promise<string> => git(repo, ['update-ref', `refs/remotes/origin/${name}`, commit])

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'td-names-')))
  repo = join(root, 'repo')
  await git(root, ['init', '-q', '-b', 'main', repo])
  await git(repo, ['config', 'user.email', 'ida@example.test'])
  for (let i = 1; i <= 12; i++) await commitAs(i % 2, `[MR-${i}] do a thing`)
  const [mina, olaf, ida] = [await commitAs(0, '[MR-20] x'), await commitAs(1, '[MR-21] y'), await commitAs(2, '[MR-22] z')]
  const old = await commitAs(0, '[MR-23] long ago', 200)
  await git(repo, ['reset', '-q', '--hard', mina])
  await onServer('main', mina)
  for (let i = 1; i <= 12; i++) await onServer(`MR-${i}-thing`, i % 2 ? mina : olaf)
  await onServer('mine-only', ida)
  await onServer('MR-99-old', old)
})

describe('the names that git has of the server', () => {
  it('are those of the last 90 days without the default branch, the user’s own marked', async () => {
    const read = (await readNames(repo, NOW))!
    const names = read.branches.map((b) => b.name)
    expect(names).toHaveLength(13)
    expect(names).not.toContain('main')
    expect(names).not.toContain('MR-99-old')
    expect(read.branches.filter((b) => b.mine).map((b) => b.name)).toEqual(['mine-only'])
    expect(read.subjects[0]).toBe('[MR-20] x')
  })

  it('are none for a repo without a server', async () => {
    const alone = join(root, 'alone')
    await git(root, ['init', '-q', alone])
    expect(await readNames(alone, NOW)).toBeUndefined()
  })
})

const ticket = (o: Partial<Ticket>): Ticket => ({ id: 'a', source: 'jira', key: 'MR-1', title: 't', createdAt: 0, updatedAt: 0, done: false, ...o })

function desk(o: { tickets?: Ticket[]; repos?: string[]; now?: () => number } = {}) {
  const onChanged = vi.fn()
  const file = join(root, 'branch-forms.json')
  return { file, onChanged, desk: createBranchDesk({ file, now: o.now ?? (() => NOW), tickets: async () => o.tickets ?? [], repos: async () => o.repos ?? [repo], onChanged }) }
}

describe('what is kept of the look', () => {
  it('answers at once, looks behind it, and says what came of it', async () => {
    const { desk: d, onChanged, file } = desk()
    expect(await d.forms([repo])).toEqual({})
    await d.settled()
    expect(onChanged).toHaveBeenCalledWith({ [repo]: expect.objectContaining({ match: 12, of: 12 }) })
    expect((await d.forms([repo]))[repo]!.form).toMatchObject({ key: 'first', upper: true })
    expect(await d.of(repo)).toMatchObject({ commits: 'bracket' })
    // The next run of the app reads the file, and not git.
    const again = desk({ now: () => NOW + 1000 })
    expect((await again.desk.forms([repo]))[repo]!.match).toBe(12)
    expect(JSON.parse(await readFile(file, 'utf8')).repos[repo].at).toBe(NOW)
  })

  it('leaves out the branches that the app’s own tickets have', async () => {
    const { desk: d } = desk({ tickets: [1, 2, 3].map((i) => ticket({ branch: `mr-${i}-THING` })) })
    await d.added([repo])
    expect((await d.of(repo)).branches).toBeUndefined()
  })

  it('looks once a day, and only in a repo that the app has', async () => {
    let now = NOW
    const { desk: d, onChanged } = desk({ now: () => now })
    await d.added([repo, join(root, 'other')])
    for (let i = 1; i <= 12; i++) await git(repo, ['update-ref', '-d', `refs/remotes/origin/MR-${i}-thing`])
    now = NOW + DAY - 1
    await d.forms([repo])
    await d.settled()
    expect(Object.keys(await d.forms([]))).toEqual([repo])
    now = NOW + DAY
    await d.of(repo)
    await d.settled()
    expect(await d.forms([])).toEqual({})
    expect(onChanged).toHaveBeenCalledTimes(2)
  })

  it('says nothing where git cannot, and never replaces a file that cannot be read', async () => {
    const gone = join(root, 'gone')
    const { desk: d, file, onChanged } = desk({ repos: [gone, repo] })
    await writeFile(file, 'not json')
    await d.added([gone, repo])
    expect(onChanged).toHaveBeenCalledTimes(1)
    expect((await d.of(gone)).branches).toBeUndefined()
    expect(await readFile(file, 'utf8')).toBe('not json')
  })

  it('takes no word from a changed file that a branch could not have brought', async () => {
    const { desk: d, file } = desk()
    const form = { key: 'first', folders: [{ word: '../x' }], upper: true, keyJoin: '-', wordJoin: '-', title: true }
    await writeFile(file, JSON.stringify({ repos: { [repo]: { at: NOW, of: 20, found: { match: 20, of: 20, form } } } }))
    expect(await d.forms([])).toEqual({})
  })

  it('proposes the form of the other repos to one without branches of its own, and says so', async () => {
    const fresh = join(root, 'fresh')
    await git(root, ['init', '-q', fresh])
    await git(fresh, ['-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-q', '--allow-empty', '-m', 'init'])
    await git(fresh, ['update-ref', 'refs/remotes/origin/main', 'HEAD'])
    const { desk: d } = desk({ repos: [repo, fresh] })
    await d.added([repo, fresh])
    const all = await d.forms([])
    expect(all[fresh]).toMatchObject({ fromOthers: true, match: 12 })
    expect(all[repo]!.fromOthers).toBeUndefined()
  })
})
