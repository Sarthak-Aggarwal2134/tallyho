// Makes a ticket's worktree again when its folder is gone. Nothing of the user's is ever deleted, moved or written over: whatever is
// written stands in a new folder of the app's own first, and takes the empty place in one step. No --force, no prune, no reset, no
// fetch, and never `git worktree repair`: that one also writes into the folders of all other worktrees.
import { createHash } from 'node:crypto'
import { copyFile, lstat, mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { KEPT_MS, somethingElseAt, type Blocked, type FolderLook, type Restorable, type ShownCommit } from '@shared/restore'
import { plainText } from '@shared/sanitize'
import { shorten } from '@shared/text'
import { COMMIT_PATTERN, isInUsersWorktree, isTakenOver, sessionFolder, type Ticket } from '@shared/ticket'
import { git, GitError } from './git'
import { addWorktree, branchLookup, checkoutOf, entryOf, goneOutside, halfDoneIn, halfMadeAt, halfMadeGone, isManaged, isWorktreeOf, lastSeenIn, listWorktrees, ownersOf, realPathOf, samePath, shellQuote, takenBy, type WorktreeInfo } from './worktrees'

/** What is to be made, with names and paths as git has them. */
export interface RestorePlan {
  repo: string
  path: string
  way: Restorable['way']
  branch?: string
  /** The whole id. */
  commit: string
  /** Git's own folder for the worktree. Of `listed` alone. */
  entry?: string
  setupCommand?: string
}

export interface Look {
  shown: FolderLook
  /** There when `shown` is `gone`. */
  plan?: RestorePlan
}

const NAME_CHARS = 200
const PATH_CHARS = 400
/** Text of others, on one line. */
const name = (s: string): string => shorten(plainText(s), NAME_CHARS)
const place = (s: string): string => shorten(plainText(s), PATH_CHARS)

/** What is left to do without the user's own folder. The app does not go on with the conversation in another one. */
const ANEW = 'Otherwise “Start again” begins a new conversation, in a folder of the app.'

const isMissing = (e: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')

/** What stands at the path itself; a link counts as something, also one that leads nowhere. An empty folder counts as nothing. */
export async function isFree(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isDirectory() && (await readdir(path)).length === 0
  } catch (e) {
    if (isMissing(e)) return true
    throw e
  }
}

const exists = (path: string): Promise<boolean> => lstat(path).then(() => true, () => false)

/** The commit that `rev` names, if it is in this repo. Never from a server. */
async function commitAt(repo: string, rev: string): Promise<{ id: string; shown: ShownCommit } | undefined> {
  try {
    const out = await git(repo, ['-c', 'log.showSignature=false', 'show', '-s', '--format=%H %h %ct', `${rev}^{commit}`], { env: { GIT_NO_LAZY_FETCH: '1' } })
    const [id = '', short = '', at = ''] = out.trim().split(' ')
    return COMMIT_PATTERN.test(id) ? { id, shown: { id: short, at: Number(at) * 1000 } } : undefined
  } catch (e) {
    if (e instanceof GitError) return undefined
    throw e
  }
}

export async function isAncestor(repo: string, older: string, newer: string): Promise<boolean> {
  return git(repo, ['merge-base', '--is-ancestor', older, newer], { env: { GIT_NO_LAZY_FETCH: '1' } }).then(() => true, () => false)
}

/** A name that git takes for a new branch: never an option, and nothing that it would read as another name. */
async function isBranchName(repo: string, branch: string): Promise<boolean> {
  return git(repo, ['check-ref-format', '--branch', branch]).then((out) => out.replace(/\n$/, '') === branch, () => false)
}

async function stagedIn(repo: string, entry: string): Promise<number> {
  // Without those of `git add -N`: git has their names alone, and they come back empty.
  const out = await git(repo, ['diff-index', '--cached', '--ita-invisible-in-index', '--name-only', '-z', 'HEAD'], { env: { GIT_DIR: entry, GIT_OPTIONAL_LOCKS: '0' } })
  return new Set(out.split('\0').filter(Boolean)).size
}

/** By the list that git has of them: the one in the index, or in the commit. */
async function hasSubmodules(repo: string, commit: string, entry: string | undefined): Promise<boolean> {
  const blob = `${entry === undefined ? commit : ''}:.gitmodules`
  return git(repo, ['config', '--blob', blob, '--get-regexp', '^submodule\\..*\\.path$'], { env: { GIT_NO_LAZY_FETCH: '1', ...(entry !== undefined && { GIT_DIR: entry }) } }).then(() => true, () => false)
}

export interface LookOptions {
  /** All tickets: another one may have the folder or the branch by now. */
  tickets: Ticket[]
  /** The one that the repo has in Settings. */
  setupCommand?: string
  /** When the conversation was last used, if anybody knows. */
  usedAt?: number
  now: number
}

/** Reads what can be made again of a ticket's folder that is gone. It changes nothing. */
export async function lookAtFolder(t: Ticket & { worktreePath: string }, o: LookOptions): Promise<Look> {
  const { repoPath: repo, worktreePath: path } = t
  const blocked = (b: Blocked): Look => ({ shown: b })
  // Whatever became of a folder of the user's own, there is no plan for it.
  if (isTakenOver(t)) {
    const its = sessionFolder(t) ?? path
    const said = (what: string): Look => blocked({ is: 'blocked', why: 'outside', said: `${what} ${ANEW}` })
    if (!(await isDirectory(its))) return said(`${place(its)} is gone. It was your own folder, so the app does not make it again. If you moved it, move it back and press Resume.`)
    if (isInUsersWorktree(t) && !(await isWorktreeOf(path, repo).catch(() => true))) return said(`Your own worktree is not at ${place(path)} any more: something else is there. Git takes that for another checkout, so nothing was started. If you moved the worktree, move it back and press Resume.`)
    return { shown: { is: 'there' } }
  }
  if (repo === undefined) throw new Error('This ticket has no repo saved. Start it again.')
  const noRepo = blocked({ is: 'blocked', why: 'no-repo', path: place(repo) })
  const its = (await isDirectory(repo)) ? await checkoutOf(repo) : undefined
  if (its === undefined) return noRepo
  if (t.startMode === 'no-copy') return { shown: { is: 'there' } }

  const something = (key?: string): Look => blocked({ is: 'blocked', why: 'occupied', path: place(path), ...(key !== undefined && { key: name(key) }) })
  if (!(await isFree(path))) {
    if (!(await isWorktreeOf(path, repo).catch(() => false))) return something()
    const other = await takenBy(t, o.tickets)
    if (other) return something(other.key)
    const half = await halfMadeAt(path)
    return half ? blocked({ is: 'blocked', ...half, path: place(path) }) : { shown: { is: 'there' } }
  }

  const worktrees = await listWorktrees(repo)
  let listed: WorktreeInfo | undefined
  for (const w of worktrees) if (await samePath(w.path, path)) listed = w
  // A repo that has lost its .git, inside another one: git answers for that. But a folder of a repo can be picked as the repo too,
  // and then this repo has the ticket's folder in its list, or its commit.
  if (!(await samePath(its.top, repo)) && !listed && !(t.lastSeen && (await commitAt(repo, t.lastSeen.commit)))) return noRepo
  // Of another ticket, whose folder is gone too.
  const claims = await claimsOn(path, o.tickets)
  const owners = ownersOf(claims.some((c) => c.id === t.id) ? claims : [t, ...claims], listed?.branch ?? null)
  if (listed && !owners.some((c) => c.id === t.id)) return something(owners[0]?.key)

  const wanted = t.lastSeen ? t.lastSeen.branch : t.branch
  if (!isAbsolute(path) || !(await isManaged(repo, path))) {
    const said = listed ? goneOutside(listed) : goneOutsideForgotten(path, wanted)
    return blocked({ is: 'blocked', why: 'outside', said: shorten(plainText(said), 3 * PATH_CHARS) })
  }

  const found = listed ? await fromEntry(repo, path, listed) : await fromBranch(repo, worktrees, t, wanted, o.tickets)
  if ('is' in found) return blocked(found)
  const { commit, shown, ...rest } = found
  const plan: RestorePlan = { repo, path, commit: commit.id, ...rest, ...(o.setupCommand !== undefined && { setupCommand: o.setupCommand }) }
  const facts: Omit<Restorable, 'seal'> = {
    is: 'gone',
    way: plan.way,
    folder: place(shownPath(repo, path)),
    ...(plan.branch !== undefined && { branch: name(plan.branch) }),
    commit: commit.shown,
    staged: 0,
    ...shown,
    ...((await hasSubmodules(repo, commit.id, plan.entry)) && { hasSubmodules: true as const }),
    ...(plan.setupCommand !== undefined && { setupCommand: place(plan.setupCommand) }),
    ...(o.usedAt !== undefined && o.now - o.usedAt > KEPT_MS && { isOld: true as const })
  }
  const seal = createHash('sha256').update(JSON.stringify([facts, plan])).digest('hex')
  return { shown: { ...facts, seal }, plan }
}

const isDirectory = (path: string): Promise<boolean> => lstat(path).then(async (s) => s.isDirectory() || (s.isSymbolicLink() && isDirectory(await realPathOf(path))), () => false)

async function claimsOn(path: string, tickets: Ticket[]): Promise<Ticket[]> {
  const found: Ticket[] = []
  for (const t of tickets) if (t.worktreePath !== undefined && (await samePath(t.worktreePath, path))) found.push(t)
  return found
}

/** In the repo, as a person would type it there. */
function shownPath(repo: string, path: string): string {
  const inRepo = relative(repo, path)
  return inRepo === '' || inRepo.startsWith('..') || isAbsolute(inRepo) ? path : inRepo
}

const goneOutsideForgotten = (path: string, branch: string | undefined): string =>
  `The folder is gone: ${path}. It was outside .claude/worktrees, so the app does not make it again. If it is on a drive, connect it.${
    branch === undefined ? '' : ` If you deleted it, run “git worktree add ${shellQuote(path)} ${shellQuote(branch)}” in the repo.`
  } Then try again.`

type Found = Pick<RestorePlan, 'way' | 'branch' | 'entry'> & { commit: { id: string; shown: ShownCommit }; shown?: Partial<Pick<Restorable, 'staged' | 'halfDone' | 'lastSeen' | 'onOrigin'>> }

/** Git still lists the folder: what it has of it is what comes back. */
async function fromEntry(repo: string, path: string, w: WorktreeInfo): Promise<Found | Blocked> {
  const entry = await entryOf(repo, path)
  if (entry === undefined) throw new Error(`Git lists the folder ${place(path)}, but what it has of it was not found, so nothing was changed.`)
  // Before anything is counted: without the index every file counts as staged, and none comes back.
  const half = await halfMadeGone(repo, w, entry)
  if (half) return { is: 'blocked', ...half, path: place(path) }
  const commit = COMMIT_PATTERN.test(w.head) ? await commitAt(repo, w.head) : undefined
  if (!commit) return { is: 'blocked', why: 'no-commit', ...(w.branch !== null && { branch: name(w.branch) }) }
  const halfDone = await halfDoneIn(entry)
  return { way: 'listed', ...(w.branch !== null && { branch: w.branch }), entry, commit, shown: { staged: await stagedIn(repo, entry), ...(halfDone && { halfDone }) } }
}

/** Git has forgotten the folder: from the branch, here or on origin, or else from the last commit the app saw. */
async function fromBranch(repo: string, worktrees: WorktreeInfo[], t: Ticket, wanted: string | undefined, tickets: Ticket[]): Promise<Found | Blocked> {
  const last = t.lastSeen?.commit
  const none: Blocked = { is: 'blocked', why: 'no-commit', ...(wanted !== undefined && { branch: name(wanted) }) }
  if (wanted === undefined) {
    const commit = last === undefined ? undefined : await commitAt(repo, last)
    return commit ? { way: 'commit', commit } : none
  }
  const lookUp = await branchLookup(repo)
  const local = lookUp(wanted)
  const onOrigin = local === undefined ? (await branchLookup(repo, 'refs/remotes/origin/'))(wanted) : undefined
  const branch = local ?? onOrigin
  if (branch !== undefined) {
    const open = worktrees.find((w) => w.branch !== null && (lookUp(w.branch) ?? w.branch) === branch)
    if (open) {
      const [owner] = ownersOf(await claimsOn(open.path, tickets), open.branch)
      return {
        is: 'blocked',
        why: 'open-elsewhere',
        branch: name(branch),
        folder: place(open.path),
        // Several tickets can work in the main checkout.
        ...(owner && !open.isMain && { key: name(owner.key) }),
        ...(!(await exists(open.path)) && { isMissing: true as const })
      }
    }
    const commit = await commitAt(repo, `${local === undefined ? 'refs/remotes/origin/' : 'refs/heads/'}${branch}`)
    if (!commit) return none
    const seen = local !== undefined || last === undefined || last === commit.id ? undefined : await commitAt(repo, last)
    // Never pushed: nothing but the ticket's note leads to it, and the next turn writes over that.
    if (seen && !(await isAncestor(repo, seen.id, commit.id)) && (await isBranchName(repo, branch))) return { way: 'commit', branch, commit: seen, shown: { onOrigin: commit.shown } }
    const isMoved = last !== undefined && last !== commit.id
    const lastSeen = isMoved ? { id: (await commitAt(repo, last))?.shown.id ?? last.slice(0, commit.shown.id.length), isIn: await isAncestor(repo, last, commit.id) } : undefined
    return { way: local === undefined ? 'origin' : 'branch', branch, commit, ...(lastSeen && { shown: { lastSeen } }) }
  }
  const commit = last === undefined ? undefined : await commitAt(repo, last)
  // The name comes from the ticket's file alone here.
  return commit && (await isBranchName(repo, wanted)) ? { way: 'commit', branch: wanted, commit } : none
}

/** Makes the folder as `plan` says, or throws. Then nothing is at its place that was not there before, unless a hook of the repo failed at the end. */
export async function makeFolder(plan: RestorePlan): Promise<void> {
  const { repo, path, way, branch, commit } = plan
  if (way === 'listed') await connect(plan)
  else {
    // git takes an empty folder at the end of a link for the place itself.
    if (!(await isFree(path))) throw new Error(somethingElseAt(place(path)))
    const args =
      branch === undefined
        ? ['--detach', path, commit]
        : way === 'branch'
          ? [path, branch]
          : way === 'origin'
            ? ['--track', '-b', branch, path, `refs/remotes/origin/${branch}`]
            : ['--no-track', '-b', branch, path, commit]
    await addWorktree(repo, path, branch ?? null, args, commit)
  }
  const now = await lastSeenIn(path, repo)
  if (now?.commit !== commit || now.branch !== branch) throw new Error(`The folder ${place(path)} was made again, but it is not where it should be. Look at it, then try again.`)
}

/** Something came to the folder's place while the app wrote its own beside it. That one is gone again, and nothing was made. */
export class PlaceTaken extends Error {}

/** How the app's own new folder begins. */
const RESTORING = '.restoring-'
/** Those of restores that run now, by name. */
const inUse = new Set<string>()

/**
 * Connects a folder to what git still has of it. The files are written into a new folder beside the place, which then takes the place in
 * one step: a rename puts a folder over an empty one alone, whatever has come there meanwhile. So either all of it is there or
 * nothing, and what is removed at the end is this new folder only. Git's own index is read and never written.
 */
async function connect({ path, entry }: RestorePlan): Promise<void> {
  if (entry === undefined) throw new Error('Nothing to connect')
  await mkdir(dirname(path), { recursive: true })
  const own = await mkdtemp(join(dirname(path), RESTORING))
  inUse.add(basename(own))
  try {
    // First of all: `git add -A` in the main checkout would take in what follows, now and when a crash leaves it here.
    await writeFile(join(own, '.gitignore'), '*\n', { flag: 'wx' })
    // One below, with the usual rights: the folder of mkdtemp is for this user alone.
    const tree = join(own, 'tree')
    await mkdir(tree)
    await writeFiles(entry, tree, join(own, 'index'))
    await writeFile(join(tree, '.git'), `gitdir: ${entry}\n`, { flag: 'wx' })
    await rename(tree, path)
  } catch (e) {
    if (['ENOTEMPTY', 'EEXIST', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')) throw new PlaceTaken(somethingElseAt(place(path)))
    throw e
  } finally {
    await rm(own, { recursive: true, force: true }).catch(() => undefined)
    inUse.delete(basename(own))
  }
}

/** What a restore that was cut short has left in this repo, as a person would type it there. The app never deletes it. */
export async function leftBehind(repo: string): Promise<string[]> {
  const places = new Set([join(repo, '.claude', 'worktrees')])
  // An adopted worktree can lie deeper.
  for (const w of await listWorktrees(repo).catch(() => [])) if (await isManaged(repo, w.path)) places.add(dirname(w.path))
  const found: string[] = []
  for (const dir of places) {
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (e.isDirectory() && /^\.restoring-\w{6}$/.test(e.name) && !inUse.has(e.name)) found.push(place(shownPath(repo, join(dir, e.name))))
    }
  }
  return [...new Set(found)]
}

/** Puts what the index has into `tree`, a new folder. `spare`: where a copy of the index can stand. */
async function writeFiles(entry: string, tree: string, spare: string): Promise<void> {
  const env = { GIT_DIR: entry, GIT_WORK_TREE: tree }
  // No hook runs, and no watcher of files is asked about a folder that it does not know.
  const quiet = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false']
  // -f: only for two names that this disk takes for one, where git's own checkout keeps the last as well.
  await git(tree, [...quiet, 'checkout-index', '-a', '-f'], { env })

  // It leaves out the files of a conflict, and without them the next commit would delete them.
  const conflicts = new Map<string, Map<string, string>>()
  for (const line of (await git(tree, [...quiet, 'ls-files', '-u', '-z'], { env })).split('\0').filter(Boolean)) {
    const [, mode, stage, path] = /^(\d+) \S+ (\d)\t([^]*)$/.exec(line) ?? []
    if (mode === undefined || stage === undefined || path === undefined) continue
    conflicts.set(path, (conflicts.get(path) ?? new Map<string, string>()).set(stage, mode))
  }
  const isFile = (mode: string | undefined): boolean => mode?.startsWith('100') ?? false
  const [merged, ours, theirs]: string[][] = [[], [], []]
  for (const [path, stages] of conflicts) {
    if (isFile(stages.get('2')) && isFile(stages.get('3'))) merged!.push(path)
    // A submodule has no file of its own.
    else if (stages.has('2') && stages.get('2') !== '160000') ours!.push(path)
    else if (stages.has('3') && stages.get('3') !== '160000') theirs!.push(path)
  }
  const input = (paths: string[]): string => paths.map((p) => `${p}\0`).join('')
  for (const [stage, paths] of [['2', ours!], ['3', theirs!]] as const) {
    if (paths.length > 0) await git(tree, [...quiet, 'checkout-index', '-f', `--stage=${stage}`, '-z', '--stdin'], { env, input: input(paths) })
  }
  if (merged!.length > 0) {
    // With the marks of the conflict. This one writes the index, so it gets a copy.
    await copyFile(join(entry, 'index'), spare)
    await git(tree, [...quiet, 'checkout', '-m', '--pathspec-from-file=-', '--pathspec-file-nul'], {
      env: { ...env, GIT_INDEX_FILE: spare, GIT_LITERAL_PATHSPECS: '1' },
      input: input(merged!)
    })
  }
}

/** For Claude, with the next message of the user: what it remembers of the folder may not be there. */
export function madeAgainNote(now: { commit: string; branch?: string } | undefined): string {
  const at = now === undefined ? '' : ` It is ${now.branch === undefined ? 'on no branch' : `on the branch ${JSON.stringify(name(now.branch))}`}, at commit ${now.commit.slice(0, 12)}.`
  return `Note from Tallyho, the app this session runs in: this ticket's working folder was gone, and the app has made it again in the same place.${at} Changes that were never committed or staged are not in it, nor are files that git ignores, apart from what the repo's setup command makes. Commits you remember can be missing too. Read files again before you rely on what you remember of them, and tell the user if work is missing.`
}
