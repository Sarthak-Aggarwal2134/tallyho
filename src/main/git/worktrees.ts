import { lstat, mkdtemp, readdir, readFile, realpath, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { halfMadeWords, type HalfDone, type HalfMade } from '@shared/restore'
import { withPort, type PortVariable } from '@shared/port'
import { plainText } from '@shared/sanitize'
import { COMMIT_PATTERN, TICKET_ID_PATTERN, type LastSeen, type NewStartMode, type Ticket } from '@shared/ticket'
import type { WorktreeHealth, WorktreeInfo } from '@shared/ipc'
import { programEnv } from '../binaries'
import { runCommand } from '../command'
import { git, GitError } from './git'

export type { WorktreeHealth, WorktreeInfo }

export function worktreePathFor(repo: string, key: string): string {
  if (!TICKET_ID_PATTERN.test(key)) throw new Error(`Invalid ticket key for a worktree path: ${key}`)
  return join(repo, '.claude', 'worktrees', key)
}

/** Said when git finds nothing up to the root. A worktree whose repo was moved is called no repository in other words. */
const NO_REPO = 'not a git repository (or any'

/** In one sentence why git has nothing to say of this folder. Undefined when it is in a repo, and when git fails for another reason. */
export async function noGitIn(folder: string): Promise<string | undefined> {
  if (await folderMissing(folder)) return `${plainText(folder)} is no longer there.`
  try {
    // Short, as the start dialog waits for it.
    await git(folder, ['rev-parse', '--git-dir'], { env: { LC_ALL: 'C' }, timeoutMs: 3000 })
  } catch (e) {
    if (e instanceof GitError && e.stderr.includes(NO_REPO)) return `${plainText(folder)} is not a git repository.`
  }
  return undefined
}

/** Why no ticket can start in this folder, in words for the user, as of `noGitIn()`. */
export async function repoProblem(repo: string): Promise<string | undefined> {
  const why = await noGitIn(repo)
  return why?.endsWith('is not a git repository.') ? `${why} Pick the folder of one repository.` : why
}

export async function listWorktrees(repo: string): Promise<WorktreeInfo[]> {
  // Only a path with a line break needs the other form, which an older git does not know.
  const end = repo.includes('\n') ? '\0' : '\n'
  const out = await git(repo, ['worktree', 'list', '--porcelain', ...(end === '\0' ? ['-z'] : [])]).catch(async (e: unknown) => {
    const problem = await repoProblem(repo)
    throw problem === undefined ? e : new WorkspaceError('no-repo', problem)
  })
  const result: WorktreeInfo[] = []
  for (const block of out.split(end === '\0' ? '\0\0' : /\n\s*\n/)) {
    const lines = block.split(end).filter(Boolean)
    if (lines.length === 0) continue
    const info: WorktreeInfo = {
      path: '',
      branch: null,
      head: '',
      isMain: result.length === 0,
      locked: false,
      prunable: false
    }
    for (const line of lines) {
      const [word = '', ...rest] = line.split(' ')
      const value = rest.join(' ')
      if (word === 'worktree') info.path = value
      else if (word === 'HEAD') info.head = value
      else if (word === 'branch') info.branch = value.replace(/^refs\/heads\//, '')
      else if (word === 'locked') info.locked = true
      else if (word === 'prunable') info.prunable = true
    }
    if (info.path) result.push(info)
  }
  return result
}

export async function tryGit(cwd: string, args: string[]): Promise<string | null> {
  try {
    return await git(cwd, args)
  } catch (e) {
    if (e instanceof GitError) return null
    throw e
  }
}

/** Only "not there" counts: a folder that cannot be read right now is not gone. */
async function folderMissing(path: string): Promise<boolean> {
  return stat(path).then(
    () => false,
    (e: NodeJS.ErrnoException) => e.code === 'ENOENT' || e.code === 'ENOTDIR'
  )
}

export async function worktreeHealth(path: string): Promise<WorktreeHealth> {
  if (await folderMissing(path)) return { dirty: false, unpushed: null, hasUpstream: false, missing: true }
  // Every untracked file counts, also when the user's git config hides them: Remove would delete them.
  const changes = (await git(path, ['status', '--porcelain', '--untracked-files=all'])).split('\n').filter((l) => l.trim() !== '').length
  const dirty = changes > 0
  const ahead = await tryGit(path, ['rev-list', '--count', '@{u}..HEAD'])
  if (ahead === null) return { dirty, changes, unpushed: null, hasUpstream: false }
  return { dirty, changes, unpushed: Number.parseInt(ahead, 10), hasUpstream: true }
}

export async function defaultBranch(repo: string): Promise<string> {
  // Not --short: with a local branch named origin/main, git's short name is remotes/origin/main.
  const head = await tryGit(repo, ['symbolic-ref', 'refs/remotes/origin/HEAD'])
  if (head) return head.trim().replace(/^refs\/remotes\/origin\//, '')
  for (const name of ['main', 'master']) {
    if ((await tryGit(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`])) !== null) return name
  }
  throw new Error('Could not determine the default branch (no origin/HEAD, main or master)')
}

export type WorkspaceErrorCode = 'main-checkout-branch' | 'half-made' | 'no-repo' | 'users-folder'

/** A start the app refuses on purpose; the message is written for the user. */
export class WorkspaceError extends Error {
  constructor(
    readonly code: WorkspaceErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'WorkspaceError'
  }
}

export const MAIN_CHECKOUT_BRANCH =
  'That branch is checked out in your main folder. Pick another branch, or start with “No repo copy” to read it.'

export type CreateResult = { path: string; branch: string; reused: boolean }

async function refExists(repo: string, ref: string): Promise<boolean> {
  return (await tryGit(repo, ['rev-parse', '--verify', '--quiet', ref])) !== null
}

/** Reads the repo's branches once, its own or the ones known from origin; the result looks a name up as resolveBranch does. */
export async function branchLookup(repo: string, under: 'refs/heads/' | 'refs/remotes/origin/' = 'refs/heads/'): Promise<(name: string) => string | undefined> {
  const refs = await git(repo, ['for-each-ref', '--format=%(refname)', under])
  const names = refs.split('\n').filter(Boolean).map((r) => r.slice(under.length))
  const ignoreCase = (await tryGit(repo, ['config', '--type=bool', '--get', 'core.ignorecase']))?.trim() === 'true'
  return (name) => {
    if (names.includes(name)) return name
    if (!ignoreCase) return undefined
    const same = names.filter((n) => n.toLowerCase() === name.toLowerCase())
    return same.length === 1 ? same[0] : undefined
  }
}

/**
 * The local branch `name` means, under its real spelling: the exact name first; then, where git ignores case (a default
 * macOS disk), the one branch that differs only in case. Asking git for the ref is not enough: it finds the file whatever
 * its case, and then checks one branch out twice.
 */
export async function resolveBranch(repo: string, name: string): Promise<string | undefined> {
  return (await branchLookup(repo))(name)
}

/** The branch git really has checked out in `path`; null for a detached HEAD, or when git cannot say. */
async function checkedOutBranch(path: string): Promise<string | null> {
  return (await tryGit(path, ['branch', '--show-current']))?.trim() || null
}

/**
 * Adds the ticket's worktree and reads back the branch it is really on: git may guess another one, and a repo hook may
 * switch it. Then the start fails, and only the folder made here is removed, never with --force; no branch is deleted.
 * `branch`: null for none. `commit`: where it has to be, when the caller knows.
 */
export async function addWorktree(repo: string, path: string, branch: string | null, args: string[], commit?: string): Promise<void> {
  await git(repo, ['worktree', 'add', ...args])
  const got = await checkedOutBranch(path)
  const head = commit === undefined ? undefined : (await git(path, ['rev-parse', 'HEAD'])).trim()
  if (got === branch && head === commit) return
  const left = await removeEntry(repo, path).then(
    () => '',
    () => ` The new folder could not be removed: ${path}. Look at what is in it, then delete it.`
  )
  const [is, should] = got === branch ? [`at ${head?.slice(0, 7)}`, `at ${commit?.slice(0, 7)}`] : [`on ${got ?? 'a detached HEAD'}`, `on ${branch ?? 'a detached HEAD'}`]
  throw new Error(
    `The new worktree is ${is}, not ${should}, so nothing was started. A git hook in this repo may switch branches: check it, then start again.${left}`
  )
}

export async function prepareWorkspace(
  repo: string,
  opts: {
    mode: NewStartMode
    key: string
    /** Nothing here makes a name: a new branch gets that of `branchNameFor`, or the user's. */
    branch?: string
    /** The key of another ticket that already works in this folder, if any: such a worktree is never shared (M13). */
    ownerOf?(path: string): Promise<string | undefined>
    /** Told just before a worktree is made: git can fail, or the app quit, with the worktree already there. */
    beforeCreate?(path: string): Promise<void>
  }
): Promise<CreateResult> {
  const worktrees = await listWorktrees(repo)

  if (opts.mode === 'no-copy') {
    const main = worktrees[0]
    if (!main?.branch) throw new Error('The repo has no branch checked out (detached HEAD)')
    return { path: repo, branch: main.branch, reused: true }
  }

  const wanted = opts.branch
  if (!wanted) throw new Error(`${opts.mode} needs a branch name`)
  const lookUp = await branchLookup(repo)
  const existing = lookUp(wanted)
  const onOrigin =
    existing === undefined && opts.mode === 'existing-branch' ? (await branchLookup(repo, 'refs/remotes/origin/'))(wanted) : undefined
  const branch = existing ?? onOrigin ?? wanted

  const refuseOwned = async (w: WorktreeInfo): Promise<void> => {
    const owner = await opts.ownerOf?.(w.path)
    if (owner !== undefined) throw new Error(`This worktree belongs to ${owner}`)
  }

  // A worktree's HEAD may have the other spelling, after a checkout by hand.
  const onBranch = worktrees.find((w) => w.branch !== null && (lookUp(w.branch) ?? w.branch) === branch)
  if (onBranch) {
    // The main folder is only ever opened by "No repo copy", which runs in plan mode (I8): a start that names its branch
    // would run there without it.
    if (onBranch === worktrees[0]) throw new WorkspaceError('main-checkout-branch', MAIN_CHECKOUT_BRANCH)
    await refuseOwned(onBranch)
    if (!(await folderMissing(onBranch.path))) {
      // Without its .git file, git in that folder means the main folder, and Claude would commit there.
      const got = await checkedOutBranch(onBranch.path)
      if (got !== onBranch.branch) {
        throw new Error(`${onBranch.path} is on ${got ?? 'no branch'}, not on ${branch}: it may no longer be a worktree. Move that folder away, then start again.`)
      }
      const half = await halfMadeAt(onBranch.path)
      if (half) throw halfMadeError(half)
      return { path: onBranch.path, branch, reused: true }
    }
    await clearMissing(repo, onBranch)
  }

  const path = worktreePathFor(repo, opts.key)
  let occupied: WorktreeInfo | undefined
  for (const w of worktrees) {
    if (w !== onBranch && (await samePath(w.path, path))) occupied = w
  }
  if (occupied) {
    if (!(await folderMissing(occupied.path))) {
      throw new Error(`${path} is already a worktree on ${occupied.branch ?? 'a detached HEAD'}, not ${branch}`)
    }
    await refuseOwned(occupied)
    await clearMissing(repo, occupied)
  }

  const create = async (args: string[]): Promise<void> => {
    await opts.beforeCreate?.(path)
    await addWorktree(repo, path, branch, args)
  }
  if (existing !== undefined) {
    await create([path, branch])
  } else if (opts.mode === 'new-branch') {
    const base = await defaultBranch(repo)
    // Full ref names: given a bare name it has only on origin, git makes that branch here, checks it out and drops `-b`.
    let from = `refs/heads/${base}`
    if (!(await refExists(repo, from))) from = `refs/remotes/origin/${base}`
    if (!(await refExists(repo, from))) throw new Error(`Branch ${base} not found locally or on origin`)
    // --no-track, whatever branch.autoSetupMerge says: with the base's upstream, a push from here would go to main.
    await create(['--no-track', '-b', branch, path, from])
  } else if (onOrigin !== undefined) {
    await create(['--track', '-b', branch, path, `refs/remotes/origin/${onOrigin}`])
  } else {
    throw new Error(`Branch ${branch} not found locally or on origin`)
  }
  return { path, branch, reused: false }
}

/** The real path, also of a folder that is gone: then the nearest folder above it that exists is the part resolved. */
export async function realPathOf(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch {
    const parent = dirname(path)
    return parent === path ? path : join(await realPathOf(parent), basename(path))
  }
}

export async function samePath(a: string, b: string): Promise<boolean> {
  return (await realPathOf(a)) === (await realPathOf(b))
}

/** Whether `path` is the folder that a start in this repo gives the ticket with this key. Either may be reached through a link. */
export const isOwnFolder = async (path: string, repo: string, key: string): Promise<boolean> =>
  TICKET_ID_PATTERN.test(key) && samePath(path, worktreePathFor(repo, key))

/**
 * The top of the checkout that git finds from this folder, and the git folder that all worktrees of its repo share. Undefined: it finds
 * none. `more` asks for other things in the same call, one line each.
 */
export async function checkoutOf(path: string, more: string[] = []): Promise<{ top: string; shared: string; more: string[] } | undefined> {
  let out: string
  try {
    out = await git(path, ['rev-parse', '--show-toplevel', '--git-common-dir', ...more], { env: { LC_ALL: 'C' } })
  } catch (e) {
    if (e instanceof GitError && e.stderr.includes(NO_REPO)) return undefined
    throw e
  }
  const lines = out.replace(/\n$/, '').split('\n')
  // From the end, as a path may hold a line break.
  const said = more.length === 0 ? [] : lines.splice(-MORE_LINES)
  const shared = lines.pop() ?? ''
  return { top: lines.join('\n'), shared: resolve(await realPathOf(path), shared), more: said }
}

/**
 * What a folder is that the app did not make: the main checkout of a repo or a worktree of it, or below the top of one, or no repo at all. `folder`: the
 * top, or the folder itself. It changes nothing, and where git cannot say it counts as no repo.
 */
export async function whereIs(path: string): Promise<{ place: 'main' | 'worktree' | 'none'; folder: string; repo?: string; branch?: string; entry?: string }> {
  try {
    const here = await checkoutOf(path)
    if (here === undefined) return { place: 'none', folder: path }
    const [main, ...others] = await listWorktrees(here.top)
    let its: WorktreeInfo | undefined
    for (const w of others) if (await samePath(w.path, here.top)) its = w
    const branch = (await checkedOutBranch(here.top)) ?? undefined
    // A submodule is in no such list, or under another path: it is a repo of its own.
    const entry = its && main ? await entryOf(main.path, here.top) : undefined
    return { place: its ? 'worktree' : 'main', folder: here.top, repo: its && main ? main.path : here.top, ...(branch !== undefined && { branch }), ...(entry !== undefined && { entry }) }
  } catch (e) {
    if (e instanceof GitError) return { place: 'none', folder: path }
    throw e
  }
}

/**
 * The git folder that this worktree shares with its repo, read from the files that git keeps for it, without a git. Undefined for any other
 * folder: the main checkout, one with a repo of its own, one that is gone.
 */
export async function sharedGitOf(path: string): Promise<string | undefined> {
  try {
    const entry = await ownGitOf(path)
    // A submodule has a file of that name too, and no folder that it shares.
    return entry && (await realpath(resolve(entry, (await readFile(join(entry, 'commondir'), 'utf8')).replace(/\n$/, ''))))
  } catch {
    return undefined
  }
}
/** What is git's own of this worktree alone. Rejects for a folder that is none. */
async function ownGitOf(path: string): Promise<string | undefined> {
  const own = /^gitdir: ([\s\S]+?)\n?$/.exec(await readFile(join(path, '.git'), 'utf8'))?.[1]
  return own === undefined ? undefined : resolve(path, own)
}
/** Whether this worktree has settings of git that the others do not have (`extensions.worktreeConfig`). In doubt it has. */
export async function hasOwnSettings(path: string): Promise<boolean> {
  try {
    const entry = await ownGitOf(path)
    return entry === undefined || (await exists(join(entry, 'config.worktree')))
  } catch {
    return true
  }
}

/**
 * Whether the folder is the top of a worktree of this repo. A worktree lies inside its repo: in a plain folder at its place git takes
 * the main checkout around it, and Claude would commit there. Its branch says nothing, as the user can switch it. Rejects when git
 * cannot tell.
 */
export async function isWorktreeOf(path: string, repo: string | undefined): Promise<boolean> {
  const here = await checkoutOf(path)
  if (here === undefined || !(await samePath(here.top, path))) return false
  if (repo === undefined) return true
  const its = await checkoutOf(repo)
  return its !== undefined && samePath(here.shared, its.shared)
}

/** The commit and the branch, as `lastSeenOf` asks for them. */
const HEAD_NOW = ['HEAD', '--symbolic-full-name', 'HEAD']
const MORE_LINES = 2

const seen = (commit: string, branch: string | null): LastSeen | undefined => (COMMIT_PATTERN.test(commit) && !/^0+$/.test(commit) ? { commit, ...(branch && { branch }) } : undefined)

/** What is checked out in a worktree of this repo, in two reads of git. Undefined when the folder is none, so nothing of the main checkout is taken for it. */
export async function lastSeenIn(path: string, repo: string): Promise<LastSeen | undefined> {
  const here = await checkoutOf(path, HEAD_NOW)
  if (here === undefined || !(await samePath(here.top, path))) return undefined
  const its = await checkoutOf(repo)
  if (its === undefined || !(await samePath(here.shared, its.shared))) return undefined
  const [commit = '', ref = ''] = here.more
  return seen(commit, ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : null)
}

const exists = (path: string): Promise<boolean> => lstat(path).then(() => true, () => false)

/** Git's own folder for the worktree at `path`, where its index, its HEAD and a half done rebase are. */
export async function entryOf(repo: string, path: string): Promise<string | undefined> {
  const all = join((await checkoutOf(repo))?.shared ?? '', 'worktrees')
  for (const id of await readdir(all).catch(() => [])) {
    const entry = join(all, id)
    const its = (await readFile(join(entry, 'gitdir'), 'utf8').catch(() => '')).replace(/\n$/, '')
    if (its !== '' && (await samePath(dirname(resolve(entry, its)), path))) return entry
  }
  return undefined
}

const HALF_DONE_FILES: Array<[file: string, what: HalfDone]> = [
  ['rebase-merge', 'rebase'],
  ['rebase-apply', 'rebase'],
  ['MERGE_HEAD', 'merge'],
  ['CHERRY_PICK_HEAD', 'cherry-pick'],
  ['REVERT_HEAD', 'revert']
]

export async function halfDoneIn(entry: string): Promise<HalfDone | undefined> {
  for (const [file, what] of HALF_DONE_FILES) if (await exists(join(entry, file))) return what
  return undefined
}

/** The branch that a rebase is of: until it is over git has none checked out. */
async function rebasedBranch(entry: string): Promise<string | undefined> {
  for (const dir of ['rebase-merge', 'rebase-apply']) {
    const ref = (await readFile(join(entry, dir, 'head-name'), 'utf8').catch(() => '')).replace(/\n$/, '')
    if (ref.startsWith('refs/heads/')) return ref.slice('refs/heads/'.length)
  }
  return undefined
}

/** What git is in the middle of in the worktree at `path`, whether its folder is there or not. */
export async function halfDoneAt(repo: string, path: string): Promise<WorktreeHealth['halfDone']> {
  const entry = await entryOf(repo, path)
  const what = entry && (await halfDoneIn(entry))
  if (!what) return undefined
  const branch = await rebasedBranch(entry)
  return { what, ...(branch !== undefined && { branch }) }
}

/**
 * During a rebase, its branch and where that is: all of its commits. What is rebased so far is git's own, and goes with the folder.
 * Undefined: there is no rebase.
 */
async function seenInRebase(repo: string, path: string): Promise<LastSeen | undefined> {
  const branch = (await halfDoneAt(repo, path))?.branch
  const tip = branch === undefined ? null : await tryGit(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`])
  return tip === null ? undefined : seen(tip.trim(), branch ?? null)
}

/** Whether there is anything that git cannot give back from the last commit. A file that is not there is what git did not come to. */
async function hasOwnFiles(path: string): Promise<boolean> {
  const dir = await mkdtemp(join(tmpdir(), 'td-index-'))
  try {
    // Compared in a throwaway index, as the folder has none.
    const env = { GIT_INDEX_FILE: join(dir, 'index') }
    const plain = ['-c', 'core.fsmonitor=false', '-c', 'core.splitIndex=false', '-c', 'core.untrackedCache=false']
    await git(path, [...plain, 'read-tree', 'HEAD'], { env })
    const said = await git(path, [...plain, 'status', '--porcelain', '--no-renames', '--untracked-files=all', '--ignored', '-z'], { env, maxBuffer: LISTING_CAP })
    return said.split('\0').some((l) => l !== '' && !l.startsWith(' D '))
  } catch (e) {
    if (e instanceof GitError) return true
    throw e
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** Whether a person sees all of it, and copies it as it is. */
const isShowable = (path: string): boolean => plainText(path.replaceAll(' ', '')) === path.replaceAll(' ', '')

const hasIndex = (entry: string): Promise<boolean> => exists(join(entry, 'index'))

/**
 * Set when the folder is a worktree without an index. git writes that once all files are there, so it was stopped before, or is at it
 * still. Only read: the way out is for the user, and no line of it reaches another worktree, as `git worktree prune` would.
 */
export async function halfMadeAt(path: string): Promise<HalfMade | undefined> {
  const entry = (await git(path, ['rev-parse', '--absolute-git-dir'])).replace(/\n$/, '')
  if (await hasIndex(entry)) return undefined
  const [main, ...others] = await listWorktrees(path)
  let its: WorktreeInfo | undefined
  for (const w of others) if (await samePath(w.path, path)) its = w
  if (!main || !its) return { why: 'half-made', path: plainText(path), keeps: 'path' }
  const keeps = (isShowable(path) ? await keepsOf(main.path, its, entry) : 'path') ?? ((await hasOwnFiles(path)) ? 'files' : undefined)
  return { why: 'half-made', path: plainText(path), ...(keeps ? { keeps } : { commands: [`ls -la ${shellQuote(path)}`, `rm -r ${shellQuote(path)}`, ...forgetLines(main.path, its)] }) }
}

/** The same of one whose folder is gone, or empty: without the index it would come back without a file. `entry`: git's own folder for it. */
export async function halfMadeGone(repo: string, w: WorktreeInfo, entry: string): Promise<HalfMade | undefined> {
  if (await hasIndex(entry)) return undefined
  const keeps = await keepsOf(repo, w, entry)
  const isEmpty = !(await folderMissing(w.path))
  return { why: 'half-made', path: plainText(w.path), isGone: true, ...(keeps ? { keeps } : { commands: [...(isEmpty ? [`rmdir ${shellQuote(w.path)}`] : []), ...forgetLines(repo, w)] }) }
}

const keepsOf = async (repo: string, w: WorktreeInfo, entry: string): Promise<'path' | 'work' | undefined> =>
  !isShowable(w.path) || !isShowable(repo) ? 'path' : (await hasOwnWork(repo, w, entry)) ? 'work' : undefined

/** For a Start, which has no panel for it. */
function halfMadeError(half: HalfMade): WorkspaceError {
  const { before, commands } = halfMadeWords(half)
  return new WorkspaceError('half-made', [...before, ...(commands.length > 0 ? [commands.join('\n')] : [])].join('\n\n'))
}

/** Whether git has something of this worktree that nothing else keeps. */
const hasOwnWork = async (repo: string, w: WorktreeInfo, entry: string): Promise<boolean> =>
  (await halfDoneIn(entry)) !== undefined || (w.branch === null && (await commitsOnNoOtherRef(repo, w.head, null).catch(() => 1)) > 0)

/** What makes git forget a worktree whose folder is gone, and that one alone. */
function forgetLines(repo: string, w: WorktreeInfo): string[] {
  const line = (what: string): string => `git -C ${shellQuote(repo)} worktree ${what} ${shellQuote(w.path)}`
  return [...(w.locked ? [line('unlock')] : []), line('remove')]
}

/** For the ticket's note: as `lastSeenIn`, but in the middle of a rebase the branch that this is of. */
export async function workSeenIn(path: string, repo: string): Promise<LastSeen | undefined> {
  const now = await lastSeenIn(path, repo)
  return now === undefined || now.branch !== undefined ? now : ((await seenInRebase(repo, path)) ?? now)
}

type Claim = Pick<Ticket, 'id' | 'worktreePath' | 'branch' | 'lastSeen'>

/**
 * Whose folder it is, of the tickets that name the same one: a ticket keeps the name of a folder that was removed, and another ticket
 * may have had it made again since. It is theirs whose branch is checked out there; when it is nobody's, nothing tells them apart.
 */
export function ownersOf<T extends Claim>(claims: T[], branch: string | null): T[] {
  const its = claims.filter((t) => branch !== null && (t.lastSeen?.branch ?? t.branch) === branch)
  return its.length > 0 ? its : claims
}

/** The other ticket that has this one's folder by now, if any. The folder is there. */
export async function takenBy<T extends Claim>(t: T, all: T[]): Promise<T | undefined> {
  if (t.worktreePath === undefined) return undefined
  const claims: T[] = []
  for (const other of all) if (other.id !== t.id && other.worktreePath !== undefined && (await samePath(other.worktreePath, t.worktreePath))) claims.push(other)
  if (claims.length === 0) return undefined
  const owners = ownersOf([t, ...claims], await checkedOutBranch(t.worktreePath))
  return owners.includes(t) ? undefined : owners[0]
}

/**
 * No upstream: count commits that exist on no remote branch and on no other local branch.
 * The worktree's own branch is not excluded, so local-only work is never treated as safe.
 * Other local branches are excluded so a fresh branch cut from main doesn't count main's history.
 */
async function commitsOnNoOtherRef(cwd: string, rev: string, branch: string | null): Promise<number> {
  const args = ['rev-list', '--count', rev, '--not', '--remotes']
  if (branch) args.push(`--exclude=${branch}`)
  args.push('--branches')
  return Number.parseInt((await git(cwd, args)).trim(), 10)
}

/** Whether the branch was on a server once and is not there any more, as after a squash merge. One that follows another branch of this repo never was. */
export async function isUpstreamGone(repo: string, branch: string): Promise<boolean> {
  const said = await git(repo, ['for-each-ref', '--format=%(upstream) %(upstream:track)', `refs/heads/${branch}`])
  return /^refs\/remotes\/\S+ \[gone\]$/.test(said.trim())
}

/** Another worktree inside this one's folder: `git worktree remove` deletes it with everything uncommitted in it when git ignores it. */
async function worktreeInside(worktrees: WorktreeInfo[], target: WorktreeInfo): Promise<WorktreeInfo | undefined> {
  const folder = (await realPathOf(target.path)) + sep
  for (const w of worktrees) {
    if (w !== target && (await realPathOf(w.path)).startsWith(folder)) return w
  }
  return undefined
}

/** A listing of a very big repo's files is longer than git()'s usual limit. */
const LISTING_CAP = 256 * 1024 * 1024

/**
 * Edited files that `git status` hides, because they are marked skip-worktree or assume-unchanged, by the user or by git
 * itself (core.ignoreStat): `git worktree remove` deletes them without a word. git compares them, in a throwaway index
 * without the marks; the real one is only read. A marked file that is not there (a sparse checkout) is not an edit.
 */
async function hiddenEdits(path: string): Promise<string[]> {
  const listed = (await git(path, ['ls-files', '-v', '-s', '-z'], { maxBuffer: LISTING_CAP })).split('\0')
  // `H 100644 <id> 0<tab><path>`; the mark is S (skip-worktree) or a small letter (assume-unchanged).
  const marked = listed.filter((l) => /^[a-zS] /.test(l)).map((l) => `${l.slice(2)}\0`)
  if (marked.length === 0) return []
  const dir = await mkdtemp(join(tmpdir(), 'td-index-'))
  try {
    const env = { GIT_INDEX_FILE: join(dir, 'index') }
    // Both calls write the throwaway index: with core.ignoreStat on git would put the marks back, and with core.splitIndex
    // on it would leave a file in the worktree's git folder.
    const plain = ['-c', 'core.ignoreStat=false', '-c', 'core.splitIndex=false']
    await git(path, [...plain, 'update-index', '-z', '--index-info'], { env, input: marked.join('') })
    // autoRefreshIndex: without it git also names files that were touched but not changed.
    const edited = await git(path, [...plain, '-c', 'diff.autoRefreshIndex=true', 'diff', '--name-only', '--diff-filter=d', '-z'], { env })
    return edited.split('\0').filter(Boolean)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** One word for a POSIX shell, whatever is in it. */
export const shellQuote = (s: string): string => `'${s.replaceAll("'", "'\\''")}'`

/** Never --force. git's own last check obeys the user's config, so it is told to count untracked files too. */
async function removeEntry(repo: string, path: string): Promise<void> {
  await git(repo, ['-c', 'status.showUntrackedFiles=all', 'worktree', 'remove', path])
}

/** Whether it is in the app's own folder of the repo. */
export const isManaged = async (repo: string, path: string): Promise<boolean> => (await realPathOf(path)).startsWith((await realPathOf(join(repo, '.claude', 'worktrees'))) + sep)

/** What to do about a worktree outside of it whose folder is gone. */
export const goneOutside = (w: Pick<WorktreeInfo, 'branch' | 'path'>): string =>
  `${w.branch ?? 'This branch'} has a worktree, but its folder is gone: ${w.path}. If it is on a drive, connect it. If you deleted it, run “git worktree remove ${shellQuote(w.path)}” in the repo. Then start again.`

/**
 * A start never reuses a worktree whose folder is gone: git's entry for it is cleared, so the folder can be made again.
 * Only in the app's own folder: one elsewhere may be on a drive that is not connected, and its entry holds what is staged.
 */
async function clearMissing(repo: string, w: WorktreeInfo): Promise<void> {
  if (!(await isManaged(repo, w.path))) throw new Error(goneOutside(w))
  const cleared = await removeWorktree(repo, w.path)
  if (cleared.ok) return
  const entry = await entryOf(repo, w.path)
  const half = entry && (await halfMadeGone(repo, w, entry))
  if (half) throw halfMadeError(half)
  throw new Error(`The folder ${w.path} is gone, and its worktree could not be cleared: ${cleared.reason}`)
}

/** The folders that the app removes now, by their real path. A clean-up command can take minutes before one is gone. */
const going = new Set<string>()
/** `path`: the real one. */
export const isGoing = (path: string): boolean => going.has(path)
/** Nothing starts in the folder until `work` is over. */
export async function whileGoing<T>(path: string, work: () => Promise<T>): Promise<T> {
  going.add(path)
  try {
    return await work()
  } finally {
    going.delete(path)
  }
}
/** Rejects while the app removes this folder. */
export async function mustNotBeGoing(path: string): Promise<void> {
  if (isGoing(await realPathOf(path))) throw new Error(`${path} is being removed. Wait until that is over, then try again.`)
}

/** `byGit`: the reason is in git's own words. */
type Stays = { ok: false; reason: string; byGit?: true }

/** Whether git may remove the worktree without anything being lost, or why not. It changes nothing. `was`: what is checked out in it, to bring the folder back later. */
export async function whyItStays(repo: string, path: string): Promise<{ ok: true; at: string; isMissing: boolean; was?: LastSeen } | Stays> {
  const worktrees = await listWorktrees(repo)
  let target: WorktreeInfo | undefined
  for (const w of worktrees) {
    if (await samePath(w.path, path)) target = w
  }
  if (!target) return { ok: false, reason: 'is not a worktree of this repo' }
  if (target.isMain) return { ok: false, reason: 'is the main worktree' }
  // Read before: afterwards git has forgotten it.
  const was = (target.branch === null ? await seenInRebase(repo, target.path) : undefined) ?? seen(target.head, target.branch)
  const may = (isMissing: boolean): { ok: true; at: string; isMissing: boolean; was?: LastSeen } => ({ ok: true, at: target.path, isMissing, ...(was && { was }) })

  try {
    const health = await worktreeHealth(target.path)
    if (health.missing) {
      // No files left to lose, and a branch keeps its commits. Those on a detached HEAD are kept by this entry alone.
      const lost = target.branch ? 0 : await commitsOnNoOtherRef(repo, target.head, null)
      if (lost > 0) return { ok: false, reason: `has ${lost} commits on no branch; give them one first: git branch <name> ${target.head}` }
      return may(true)
    }
    const inside = await worktreeInside(worktrees, target)
    if (inside) return { ok: false, reason: `contains another worktree, ${inside.path}; remove that one first` }
    if (health.dirty) return { ok: false, reason: 'has uncommitted changes' }
    const [hidden, ...more] = await hiddenEdits(target.path)
    if (hidden !== undefined) {
      const files = more.length > 0 ? `${hidden} and ${more.length} more` : hidden
      return { ok: false, reason: `has edits that git hides, in ${files} (marked skip-worktree or assume-unchanged); keep a copy of each file, then delete it there` }
    }
    // The branch keeps its commits, and there is no place any more to which they could still be pushed.
    const isMerged = target.branch !== null && !health.hasUpstream && (await isUpstreamGone(repo, target.branch))
    const unpushed = isMerged ? 0 : (health.unpushed ?? (await commitsOnNoOtherRef(target.path, 'HEAD', target.branch)))
    if (unpushed > 0) return { ok: false, reason: `has ${unpushed} unpushed commits` }
    return may(false)
  } catch (e) {
    return saidByGit(e)
  }
}

function saidByGit(e: unknown): Stays {
  if (e instanceof GitError) return { ok: false, reason: e.stderr.trim() || e.message, byGit: true }
  throw e
}

/**
 * Never uses --force and never deletes the branch. `was`: what was checked out in it, to bring the folder back later. `lastLook` is asked at the very end,
 * and can give a reason to leave it.
 */
export async function removeWorktree(repo: string, path: string, lastLook?: () => Promise<string | undefined>): Promise<{ ok: true; was?: LastSeen } | Stays> {
  const its = await whyItStays(repo, path)
  if (!its.ok) return its
  const why = await lastLook?.()
  if (why !== undefined) return { ok: false, reason: why }
  try {
    await removeEntry(repo, its.at)
    return { ok: true, ...(its.was && { was: its.was }) }
  } catch (e) {
    return saidByGit(e)
  }
}

const OUTPUT_CAP = 200 * 1024

export interface Setup {
  readonly done: Promise<{ ok: boolean; output: string }>
  cancel(): void
}

/** Runs a user-configured setup or clean-up command through /bin/sh, with the PATH Claude Code gets, and the ticket's port. Ends it on timeout. */
export function runSetup(path: string, command: string, timeoutMs = 600000, port?: PortVariable): Setup {
  let output = ''
  const { done, cancel } = runCommand({
    file: '/bin/sh',
    args: ['-c', command],
    cwd: path,
    env: withPort(programEnv(), port),
    timeoutMs,
    onOutput: (text) => (output = (output + text).slice(-OUTPUT_CAP))
  })
  const result = done.then(({ code, ended, error }) => {
    const why = ended === 'timeout' ? `timed out after ${timeoutMs} ms` : ended === 'cancelled' ? 'stopped' : error
    return { ok: code === 0, output: (why === undefined ? output : `${output}\n[${why}]`).slice(-OUTPUT_CAP) }
  })
  return { done: result, cancel }
}
