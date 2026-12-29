// How the branches and commit messages of each repo are written: read from what git has of the server, without a fetch, a model or the network,
// once when a repo is added and once a day at most while it is used. Kept in a file of the app (branch-forms.json), which a newer look
// replaces. Nothing here waits for git but the look itself, and a look that fails says nothing.
import { readFile } from 'node:fs/promises'
import * as z from 'zod'
import { FOLDER_PATTERN, learnBranches, learnCommits, MIN_NAMES, type BranchFound, type CommitForm, type Learnt, type SeenBranch } from '@shared/branchForm'
import type { Ticket } from '@shared/ticket'
import { codeOf, writeAtomic } from '../store/files'
import { git } from './git'
import { defaultBranch, tryGit } from './worktrees'

const DAY_MS = 24 * 60 * 60 * 1000
const TIMEOUT_MS = 5000
const MOST_BRANCHES = 500
const RECENT_MS = 90 * DAY_MS
const MOST_COMMITS = 300

const word = z.string().regex(FOLDER_PATTERN)
const join = z.enum(['-', '_'])
// A file that was changed by hand must not bring a word into a name that a branch could not have brought.
const learntSchema: z.ZodType<Learnt> = z.object({
  match: z.number().int().nonnegative(),
  of: z.number().int().positive(),
  form: z.object({
    key: z.enum(['first', 'last', 'number', 'issue', 'none']),
    folders: z.array(z.union([z.literal('type'), z.literal('name'), z.object({ word })])).max(2),
    upper: z.boolean(),
    keyJoin: join,
    wordJoin: join,
    title: z.boolean(),
    type: word.optional(),
    name: word.optional(),
    foreign: z.string().regex(/^[A-Z][A-Z0-9]{0,9}$/).optional()
  })
})
const entrySchema = z.looseObject({
  at: z.number(),
  /** How many branches of others there were; absent when the repo has no server, or git could not say. */
  of: z.number().optional().catch(undefined),
  found: learntSchema.optional().catch(undefined),
  commits: z.enum(['bracket', 'space', 'colon', 'scoped']).optional().catch(undefined)
})
const fileSchema = z.looseObject({ repos: z.record(z.string(), entrySchema) })
type Entry = z.infer<typeof entrySchema>

interface Read {
  branches: SeenBranch[]
  subjects: string[]
}

/** The newest branches that git knows of the server, the user's own marked, and the first lines of the default branch. None without a server. */
export async function readNames(repo: string, now: number): Promise<Read | undefined> {
  const o = { timeoutMs: TIMEOUT_MS }
  const format = '--format=%(refname)%00%(authoremail:trim)%00%(authorname)%00%(committerdate:unix)'
  const refs = await git(repo, ['for-each-ref', `--count=${MOST_BRANCHES}`, '--sort=-committerdate', format, 'refs/remotes/origin/'], o)
  if (refs.trim() === '') return undefined
  const email = (await tryGit(repo, ['config', '--get', 'user.email']))?.trim().toLowerCase()
  const main = await defaultBranch(repo).catch(() => undefined)
  const branches = refs.split('\n').flatMap((line) => {
    const [ref = '', who = '', author = '', at = ''] = line.split('\0')
    const name = ref.slice('refs/remotes/origin/'.length)
    const mine = who.toLowerCase() === email
    // The user's own say their name however old they are.
    if (name === '' || name === 'HEAD' || name === main || (!mine && now - Number(at) * 1000 > RECENT_MS)) return []
    return [{ name, who: who.toLowerCase(), author, ...(mine && { mine }) }]
  })
  const from = main && ((await tryGit(repo, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${main}`])) !== null ? `refs/remotes/origin/${main}` : `refs/heads/${main}`)
  const log = from ? await git(repo, ['log', '--no-merges', '--no-show-signature', `--max-count=${MOST_COMMITS}`, '--format=%s', from, '--'], o).catch(() => '') : ''
  return { branches, subjects: log.split('\n').filter(Boolean) }
}

export interface BranchDesk {
  /** What is known, at once. The repos of `use` are looked at behind it when their look is a day old; `onChanged` says what came of it. */
  forms(use: readonly string[]): Promise<Record<string, BranchFound>>
  /** For a start: the same, of one repo, and how commits begin there. */
  of(repo: string): Promise<{ branches?: BranchFound | undefined; commits?: CommitForm | undefined }>
  /** Looks at those that were never looked at: the repos that were just added. */
  added(repos: readonly string[]): Promise<void>
  /** Once the looks that are under way are done. */
  settled(): Promise<void>
}

export function createBranchDesk(deps: {
  file: string
  now: () => number
  tickets: () => Promise<readonly Ticket[]>
  /** The repos that the app has: git is run in no other folder for this. */
  repos: () => Promise<readonly string[]>
  onChanged?: (all: Record<string, BranchFound>) => void
}): BranchDesk {
  let kept: Map<string, Entry> | undefined
  let rest: Record<string, unknown> = {}
  /** A file that cannot be read is never replaced. */
  let mayWrite = true
  let loading: Promise<Map<string, Entry>> | undefined
  const load = (): Promise<Map<string, Entry>> =>
    (loading ??= readFile(deps.file, 'utf8')
      .then((text) => {
        const { repos, ...others } = fileSchema.parse(JSON.parse(text))
        rest = others
        return new Map(Object.entries(repos))
      })
      .catch((err: unknown) => {
        mayWrite = codeOf(err) === 'ENOENT'
        return new Map<string, Entry>()
      })
      .then((read) => (kept = read)))

  /** A repo without branches of its own takes the form of the others only where they all have the same one. */
  const proposal = (all: Map<string, Entry>): BranchFound | undefined => {
    const others = [...all.values()].map((e) => e.found).filter((f) => f !== undefined)
    const shape = ({ form }: Learnt): string => JSON.stringify([form.key, form.folders, form.upper, form.keyJoin, form.wordJoin, form.title])
    return others[0] && others.every((f) => shape(f) === shape(others[0]!)) ? { ...others[0], fromOthers: true } : undefined
  }
  const foundIn = (all: Map<string, Entry>, repo: string): BranchFound | undefined => {
    const e = all.get(repo)
    return e?.found ?? (e?.of !== undefined && e.of < MIN_NAMES ? proposal(all) : undefined)
  }
  const shown = (all: Map<string, Entry>): Record<string, BranchFound> =>
    Object.fromEntries([...all.keys()].flatMap((repo) => {
      const found = foundIn(all, repo)
      return found ? [[repo, found]] : []
    }))

  async function look(repo: string): Promise<Entry> {
    const at = deps.now()
    const read = await readNames(repo, at)
    if (!read) return { at }
    const tickets = await deps.tickets()
    const own = new Set(tickets.flatMap((t) => (t.branch ? [t.branch.toLowerCase()] : [])))
    const jira = tickets.filter((t) => t.source === 'jira').map((t) => t.key.slice(0, t.key.indexOf('-')))
    const { found, of } = learnBranches(read.branches.filter((b) => !own.has(b.name.toLowerCase())), [...new Set(jira)])
    const commits = learnCommits(read.subjects)
    return { at, of, ...(found && { found }), ...(commits && { commits }) }
  }

  // One look at a time: several repos are not read side by side.
  let queue = Promise.resolve()
  const waiting = new Set<string>()
  function ask(repos: readonly string[], isDue: (e: Entry | undefined) => boolean): Promise<void> {
    queue = queue.then(async () => {
      const all = await load()
      const has = new Set(await deps.repos())
      for (const repo of repos) {
        if (!has.has(repo) || !isDue(all.get(repo))) continue
        const before = JSON.stringify(shown(all))
        // A look that fails leaves what was known, and is not made again today.
        all.set(repo, await look(repo).catch(() => ({ ...all.get(repo), at: deps.now() })))
        if (mayWrite) await writeAtomic(deps.file, { ...rest, repos: Object.fromEntries(all) }).catch((err: unknown) => console.error('The form of the branch names was not saved', err))
        const after = shown(all)
        if (JSON.stringify(after) !== before) deps.onChanged?.(after)
      }
    }).catch((err: unknown) => console.error('The branch names were not looked at', err))
    return queue
  }
  const stale = (e: Entry | undefined): boolean => !e || deps.now() - e.at >= DAY_MS || e.at > deps.now()

  function lookWhenDue(repos: readonly string[]): void {
    const due = repos.filter((r) => !waiting.has(r) && stale(kept?.get(r)))
    if (due.length === 0) return
    due.forEach((r) => waiting.add(r))
    void ask(due, stale).then(() => due.forEach((r) => waiting.delete(r)))
  }

  return {
    async forms(use) {
      const all = await load()
      const now = shown(all)
      lookWhenDue(use)
      return now
    },
    async of(repo) {
      const all = await load()
      const known = { branches: foundIn(all, repo), commits: all.get(repo)?.commits }
      lookWhenDue([repo])
      return known
    },
    async added(repos) {
      const all = await load()
      const fresh = repos.filter((r) => !all.has(r))
      if (fresh.length > 0) await ask(fresh, (e) => !e)
    },
    settled: () => queue
  }
}
