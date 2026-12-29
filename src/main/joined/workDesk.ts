// What tickets with a session have, before the user joins two of them, and what the session that is paused hands over (docs/architecture/joined.md). It
// only reads: git, the files of the ticket, and what the session does now.
import { createHash } from 'node:crypto'
import { access } from 'node:fs/promises'
import type { BesideNews } from '@shared/beside'
import { plansFileSchema, stateOf } from '@shared/plans'
import { lastUsedAt } from '@shared/status'
import { ticketSummarySchema } from '@shared/summary'
import { stepKey } from '@shared/testing/plan'
import { hasOwnFolder, type Ticket } from '@shared/ticket'
import type { Busy, Worked } from '@shared/whoLeads'
import { handoverText, MAX_COMMITS, PAGE, type Handover, type HandoverFacts } from '../claude/handover'
import { git } from '../git/git'
import { isUpstreamGone, isWorktreeOf } from '../git/worktrees'
import { defaultTips, describeChanges, sharedCommits } from '../graph/changes'
import { readJson } from '../plans/planFiles'
import { quietly } from '../same/changedIn'
import { FINDINGS_NOTE, PLAN_NOTE, TICKS_NOTE, type Note, type TicketStore } from '../store/ticketStore'
import { readBranch, readFolder, type Folder } from '../testing/saw'

export interface WorkDesk {
  /** Of each of these that has a session, in their order: what it has now. */
  look(ticketIds: readonly string[]): Promise<Worked[]>
  /**
   * Of a ticket in which Claude has worked. Undefined for any other. `beside`: its session goes on beside another one, whose Claude is told only what is
   * news there, and of its commits those since `after`.
   */
  handover(t: Ticket, beside?: { news: readonly BesideNews[]; after: string | undefined }): Promise<Handover | undefined>
  /** A print of what changed there and what is still open: with another one its page says something new. Rejects when it cannot be read. */
  page(t: Ticket): Promise<string | undefined>
}
export interface WorkDeskDeps {
  root: string
  store: Pick<TicketStore, 'get' | 'readEvents' | 'settled'>
  /** What an end of its session would cut off now. */
  busy(ticketId: string): readonly Busy[]
  /** So long git has for one ticket. A dialog waits for it, or a press. */
  limitMs?: number
}

const LIMIT_MS = 5000
/** In this order it is said which of them could not be read. */
const PARTS = [PAGE, 'its open questions', 'its plan', 'its test plan']
const none = (): undefined => undefined
/** Undefined when it fails or takes too long. */
function within<T>(ms: number, work: Promise<T>): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), ms)))
  return Promise.race([work.catch(none), late]).finally(() => clearTimeout(timer))
}

/** The subjects of what this branch alone has. */
async function subjectsIn(folder: string, rev = 'HEAD', after?: string): Promise<string[] | undefined> {
  // One that was amended since may be gone: then it is all of them.
  if (after !== undefined) return (await git(folder, ['cat-file', '-e', `${after}^{commit}`]).then(() => true, () => false)) ? subjectsBut(folder, rev, [after]) : subjectsBut(folder, rev, [])
  return subjectsBut(folder, rev, [])
}
async function subjectsBut(folder: string, rev: string, but: readonly string[]): Promise<string[] | undefined> {
  const [quiet, { tips }] = await Promise.all([quietly(folder), defaultTips(folder)])
  if (tips.length === 0) return undefined
  return (await git(folder, ['log', '--format=%s', '-n', String(MAX_COMMITS), rev, '--not', ...tips, ...but], quiet)).split('\n').filter((l) => l !== '')
}

/** In the words of git, and by the rule of the clean-up what counts as pushed (`whyItStays()`): one whose branch is deleted on the server has nothing left to push. */
async function commitsOf(repo: string, branch: string | undefined, { commits, unpushed }: Folder['facts']): Promise<Pick<Worked, 'commits' | 'unpushed' | 'isMerged'>> {
  if (commits === undefined) return {}
  if (commits > 0 && branch !== undefined && (await isUpstreamGone(repo, branch))) return { commits, unpushed: 0, isMerged: true }
  return { commits, ...(unpushed !== undefined && { unpushed }) }
}
/** The branch that the ticket had, as far as its files know. */
const lastBranch = (t: Ticket): string | undefined => t.lastSeen?.branch ?? t.branch

/** Its folder is gone: its branch in the repo, when it is still there. */
async function branchLeft(t: Ticket): Promise<Pick<Worked, 'branch' | 'commits' | 'unpushed' | 'isMerged'>> {
  const [repoPath, branch] = [t.repoPath, lastBranch(t)]
  if (repoPath === undefined || branch === undefined) return {}
  const facts = await readBranch(repoPath, branch)
  return facts ? { branch, ...(await commitsOf(repoPath, branch, facts)) } : {}
}

export function createWorkDesk({ root, store, busy, limitMs = LIMIT_MS }: WorkDeskDeps): WorkDesk {
  async function workOf(t: Ticket): Promise<Worked> {
    const its = { ticketId: t.id }
    if (!hasOwnFolder(t)) return { ...its, folder: 'shared' }
    const folder = t.worktreePath!
    if (!(await access(folder).then(() => true, (err: NodeJS.ErrnoException) => err.code !== 'ENOENT'))) return { ...its, folder: 'gone', ...(await within(limitMs, branchLeft(t))) }
    const work = await within(limitMs, isWorktreeOf(folder, t.repoPath).then(async (is): Promise<Omit<Worked, 'ticketId' | 'folder'> | undefined> => {
      if (!is) return undefined
      const { branch, head, facts } = await readFolder(folder)
      const { uncommitted, untold, commits } = facts
      if (uncommitted === undefined && commits === undefined) return undefined
      return { ...(head !== undefined && { branch: branch ?? null }), ...(uncommitted !== undefined && { files: uncommitted }), ...(untold !== undefined && { untold }), ...(await commitsOf(folder, branch, facts)) }
    }))
    return { ...its, ...(work ? { folder: 'own', ...work } : { folder: 'unread' }) }
  }

  // Not by the store, which takes a file that it cannot read for an empty one.
  const noteOf = <T>(t: Ticket, { file, schema }: Note<T>): Promise<T | undefined> => readJson(root, t.id, file, schema)
  async function planOf(t: Ticket): Promise<HandoverFacts['plan']> {
    const latest = (await readJson(root, t.id, 'plans.json', plansFileSchema))?.versions.at(-1)
    return latest && { text: latest.text, state: stateOf(latest) }
  }
  async function testsOf(t: Ticket): Promise<HandoverFacts['tests']> {
    const plan = await noteOf(t, PLAN_NOTE)
    if (!plan || plan.steps.length === 0) return undefined
    const ticks = new Set((await noteOf(t, TICKS_NOTE))?.ticks.map((x) => x.key))
    return { steps: plan.steps, ticked: plan.steps.filter((s) => ticks.has(stepKey(s, t.worktreePath))).map((s) => s.name) }
  }

  return {
    async look(ticketIds) {
      const all = await Promise.all(
        ticketIds.map(async (id): Promise<Worked[]> => {
          const t = await store.get(id).catch(none)
          if (!t || (t.sessionId === undefined && busy(id).length === 0)) return []
          const [work, lastAt] = await Promise.all([workOf(t), store.settled(id).then(() => store.readEvents(id)).then(lastUsedAt).catch(none)])
          // Last, as it changes from one moment to the next.
          const now = busy(id)
          return [{ ...work, ...(lastAt !== undefined && { lastAt }), ...(now.length > 0 && { busy: now }) }]
        })
      )
      return all.flat()
    },

    async page(t) {
      const [summary, findings] = await Promise.all([readJson(root, t.id, 'summary.json', ticketSummarySchema), noteOf(t, FINDINGS_NOTE)])
      if (!summary && !findings) return undefined
      const open = (findings?.list ?? []).filter((f) => f.state === 'unsure' || f.state === 'likely').map((f) => [f.state, f.text])
      return createHash('sha256').update(JSON.stringify([summary?.what, findings?.question, open])).digest('hex').slice(0, 16)
    },

    async handover(t, beside) {
      if (t.sessionId === undefined) return undefined
      const work = await workOf(t)
      const isNews = (what: BesideNews): boolean => !beside || beside.news.includes('all') || beside.news.includes(what)
      const folder = work.folder === 'own' ? t.worktreePath! : undefined
      const left = work.folder === 'gone' && typeof work.branch === 'string' ? `refs/heads/${work.branch}` : undefined
      const unread: string[] = []
      const missing = (what: string) => (err: unknown): undefined => {
        console.error(`The handover of ${t.id}: ${what}`, err)
        if (!unread.includes(what)) unread.push(what)
      }
      const [summary, findings, plan, tests, commits, changes, from] = await Promise.all([
        readJson(root, t.id, 'summary.json', ticketSummarySchema).catch(missing(PAGE)),
        noteOf(t, FINDINGS_NOTE).catch(missing('its open questions')),
        beside && !beside.news.includes('all') ? undefined : planOf(t).catch(missing('its plan')),
        beside && !beside.news.includes('all') ? undefined : testsOf(t).catch(missing('its test plan')),
        folder !== undefined ? within(limitMs, subjectsIn(folder, 'HEAD', beside?.after)) : left === undefined ? undefined : within(limitMs, subjectsIn(t.repoPath!, left)),
        folder === undefined ? undefined : within(limitMs, describeChanges(folder, { hasGraph: true })),
        left === undefined ? undefined : within(limitMs, defaultTips(t.repoPath!).then(({ tips }) => (tips.length === 0 ? [] : sharedCommits(t.repoPath!, [left, ...tips]))))
      ])
      const text = handoverText({
        key: t.key,
        ...(beside && { beside: { page: isNews('page'), work: isNews('commits') } }),
        unread: unread.toSorted((a, b) => PARTS.indexOf(a) - PARTS.indexOf(b)),
        summary: summary ?? null,
        findings: findings ?? null,
        plan,
        tests,
        work,
        // What git says of it now. Where it says nothing, what the ticket knows.
        branch: work.branch !== undefined || work.folder === 'gone' ? work.branch : lastBranch(t),
        path: t.worktreePath,
        repo: t.repoPath,
        since: changes?.since ?? from?.[0],
        commits,
        files: changes?.files
      })
      return { text, ...(unread.length > 0 && { isPart: true }) }
    }
  }
}
