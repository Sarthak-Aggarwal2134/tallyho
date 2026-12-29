// What the app itself sees of a ticket's folder once a turn of Claude is over: files that are not committed, commits that are not on the server, and
// whether what Claude has said of its work was said of this very code. It asks git, which only reads, and fetches nothing.
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import type { OwnPull, Saw } from '@shared/saw'
import type { ClaimedCode, Claims, TicketSummary } from '@shared/summary'
import type { CodeLook } from '@shared/testing/look'
import { hasOwnFolder, type Ticket } from '@shared/ticket'
import { git, type GitOptions } from '../git/git'
import { halfDoneIn } from '../git/worktrees'
import { defaultTips } from '../graph/changes'
import { quietly, readAttributes, type Quietly } from '../same/changedIn'
import { serverRefs } from './server'

/** The longest that Claude waits for the look when it says how its work stands. */
export const CODE_MS = 2000

export interface SawDeps {
  ticket(id: string): Promise<Pick<Ticket, 'worktreePath' | 'startMode'> | undefined>
  summary(id: string): Promise<TicketSummary | null>
  /** Which code is in the ticket's folder (codeWatch.ts). */
  look(id: string): Promise<CodeLook>
  /** The pull request that the user read last as that of the ticket's branch. The ticket can be on another branch by now. */
  pull(id: string): OwnPull | undefined
  /** Whether the user lets Claude write notes (`claudeNotes`). Without that there are the facts alone, whatever it said before. */
  wantsNotes(): Promise<boolean>
  now(): number
  codeMs?: number
}
export interface SawDesk {
  /** Never rejects: what git could not say is left out. */
  saw(ticketId: string): Promise<Saw>
  /** Which code is there as Claude speaks of it. Undefined when that cannot be told in time. */
  codeNow(ticketId: string): Promise<ClaimedCode | undefined>
}

const unknown = (): undefined => undefined
const countOf = (folder: string, args: string[], quiet: GitOptions): Promise<number | undefined> => git(folder, ['rev-list', '--count', ...args], quiet).then(Number, unknown)
/** Repos inside each other, as deep as anybody has them. */
const MAX_DEPTH = 5

interface Uncommitted {
  /** So many files are not as they were committed. One with another name is one file. */
  certain: number
  /** So many that nobody can tell without running a program: they look changed, and go through a filter, or are a repo inside this one with something in it. */
  untold: number
}

async function uncommittedIn(folder: string, quiet: Quietly, depth = 0): Promise<Uncommitted> {
  const [status, index] = await Promise.all([
    git(folder, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=dirty'], quiet),
    git(folder, ['ls-files', '-s', '-z'], quiet)
  ])
  const records = status.split('\0').filter(Boolean)
  const files: Array<{ path: string; isOnlyInFolder: boolean }> = []
  for (let i = 0; i < records.length; i++) {
    const [staged, path] = [records[i]![0]!, records[i]!.slice(3)]
    files.push({ path, isOnlyInFolder: staged === ' ' })
    // Its old name is the next record.
    if (staged === 'R' || staged === 'C') i++
  }
  // Without its filter such a file looks changed when it was only touched. What is in the index, or not known to git, needs no filter to be told.
  const doubted = quiet.filters.size > 0 ? files.filter((f) => f.isOnlyInFolder).map((f) => f.path) : []
  const { hidden } = doubted.length > 0 ? await readAttributes(folder, doubted, quiet) : { hidden: new Set<string>() }
  const certain = files.filter((f) => !f.isOnlyInFolder || !hidden.has(f.path))
  // git would go into each of these with the programs of that one's own settings, so the app looks itself.
  const links = index.split('\0').flatMap((line) => (line.startsWith('160000 ') ? [line.slice(line.indexOf('\t') + 1)] : [])).filter((link) => !files.some((f) => f.path === link))
  let untold = files.length - certain.length
  for (const link of links) if (await hasSomething(join(folder, link), depth + 1)) untold++
  return { certain: certain.length, untold }
}
/** Whether something in the repo at this place is not committed, or nobody can say. A place without one is as git left it. */
async function hasSomething(folder: string, depth: number): Promise<boolean> {
  if (!(await lstat(join(folder, '.git')).then(() => true, () => false))) return false
  if (depth > MAX_DEPTH) return true
  return uncommittedIn(folder, await quietly(folder), depth).then((u) => u.certain + u.untold > 0, () => true)
}

export interface Folder {
  facts: Pick<Saw, 'uncommitted' | 'untold' | 'halfDone' | 'commits' | 'unpushed'>
  head: string | undefined
  branch: string | undefined
}
/** The commits that this one alone has, and those that its server has not. What main has here is not the ticket's to push. */
async function commitsIn(folder: string, rev: string, branch: string | undefined, quiet: GitOptions, tips: readonly string[]): Promise<Pick<Saw, 'commits' | 'unpushed'>> {
  const server = branch !== undefined && tips.length > 0 ? await serverRefs(folder, branch, quiet) : undefined
  const [commits, unpushed] = await Promise.all([
    tips.length > 0 ? countOf(folder, [rev, '--not', ...tips], quiet) : undefined,
    server ? countOf(folder, [rev, '--not', ...tips, ...server], quiet) : undefined
  ])
  return { ...(commits !== undefined && { commits }), ...(unpushed !== undefined && { unpushed }) }
}
/** The same of a branch in a repo, whoever has it checked out. Undefined when it is not there. */
export async function readBranch(repo: string, branch: string): Promise<Pick<Saw, 'commits' | 'unpushed'> | undefined> {
  const rev = `refs/heads/${branch}`
  const quiet = await quietly(repo)
  if (!(await git(repo, ['rev-parse', '--verify', '--quiet', rev], quiet).then(() => true, () => false))) return undefined
  return commitsIn(repo, rev, branch, quiet, (await defaultTips(repo)).tips)
}

/** What git says of a worktree now. What it cannot say is not there. */
export async function readFolder(folder: string): Promise<Folder> {
  const quiet = await quietly(folder)
  const [[head, ref = '', ...entry], files, { tips }] = await Promise.all([
    git(folder, ['rev-parse', 'HEAD', '--symbolic-full-name', 'HEAD', '--absolute-git-dir'], quiet).then((out) => out.replace(/\n$/, '').split('\n'), (): string[] => []),
    uncommittedIn(folder, quiet).catch(unknown),
    defaultTips(folder)
  ])
  const branch = /^refs\/heads\/(.+)$/.exec(ref)?.[1]
  const [halfDone, commits] = await Promise.all([entry.length > 0 ? halfDoneIn(entry.join('\n')) : undefined, commitsIn(folder, 'HEAD', branch, quiet, tips)])
  return {
    head,
    branch,
    facts: {
      ...(files && { uncommitted: files.certain, ...(files.untold > 0 && { untold: files.untold }) }),
      ...(halfDone !== undefined && { halfDone }),
      ...commits
    }
  }
}

/** Of what Claude has said, the parts that were said of what is there now. */
function stillOf(claims: Claims, on: ClaimedCode, now: { tree: string | undefined; head?: string | undefined; unpushed?: number | undefined }): Claims | undefined {
  if (now.tree === undefined || now.tree !== on.tree) return undefined
  const isSameCommit = now.head !== undefined && now.head === on.head
  const its: Claims = {
    ...(claims.tests !== undefined && { tests: claims.tests }),
    // A commit and a push leave the code as it is, and what was said before them was true then.
    ...(claims.committed !== undefined && isSameCommit && { committed: claims.committed }),
    ...(claims.pushed !== undefined && isSameCommit && now.unpushed === on.unpushed && { pushed: claims.pushed })
  }
  return Object.keys(its).length > 0 ? its : undefined
}

/** Whether what lies in the folder is the commit that was read of the pull request, and nothing else. */
function isOfNow(commit: string | undefined, head: string | undefined, { uncommitted, untold = 0 }: Folder['facts']): Pick<Saw, 'isPullOfNow'> {
  if (commit === undefined || head === undefined) return {}
  if (commit !== head || (uncommitted ?? 0) > 0) return { isPullOfNow: false }
  return uncommitted === undefined || untold > 0 ? {} : { isPullOfNow: true }
}

export function createSaw(deps: SawDeps): SawDesk {
  const folderOf = async (id: string): Promise<string | undefined> => {
    const t = await deps.ticket(id).catch(unknown)
    return t && hasOwnFolder(t) ? t.worktreePath : undefined
  }
  const codeMs = deps.codeMs ?? CODE_MS

  return {
    async saw(ticketId) {
      const at = deps.now()
      const folder = await folderOf(ticketId)
      const read = folder === undefined ? undefined : await readFolder(folder).catch(unknown)
      if (!read) return { at, hasChange: false }
      const { head, branch, facts } = read
      const pull = deps.pull(ticketId)
      const summary = (await deps.wantsNotes().catch(() => false)) ? await deps.summary(ticketId).catch(() => null) : null
      const [claims, on] = [summary?.claims, summary?.claimsOn]
      // The look at the code costs most, and only Claude's word needs it.
      const tree = claims && on ? (await deps.look(ticketId)).tree : undefined
      const still = claims && on && stillOf(claims, on, { tree, head, unpushed: facts.unpushed })
      return {
        at,
        hasChange: (facts.uncommitted ?? 0) > 0 || (facts.commits ?? 0) > 0,
        ...facts,
        ...(pull && pull.head === branch && { pull, ...isOfNow(pull.commit, head, facts) }),
        ...(still && tree !== undefined && { claims: still, tree, ...(summary?.claimsAt !== undefined && { claimsAt: summary.claimsAt }) })
      }
    },

    async codeNow(ticketId) {
      const read = async (): Promise<ClaimedCode | undefined> => {
        const folder = await folderOf(ticketId)
        if (folder === undefined) return undefined
        const [{ tree }, { head, facts }] = await Promise.all([deps.look(ticketId), readFolder(folder)])
        return tree === undefined ? undefined : { tree, ...(head !== undefined && { head }), ...(facts.unpushed !== undefined && { unpushed: facts.unpushed }) }
      }
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), codeMs)))
      return Promise.race([read().catch(unknown), late]).finally(() => clearTimeout(timer))
    }
  }
}
