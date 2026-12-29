// How a pull request stands by GitHub's own words: whether it waits for a review, and how the checks of its commit ended. An answer that has none of
// it, or one that nobody knows, says nothing.
import * as z from 'zod'
import type { OwnPull } from '@shared/saw'

export const STANDS_FIELDS = 'reviewDecision,statusCheckRollup'
export type Stands = Pick<OwnPull, 'decision' | 'checks'>

const word = z.string().nullish().catch(undefined)
/** A check of GitHub's own (`name`, `status`, `conclusion`), or one that another service reports (`context`, `state`). */
const check = z.object({ name: word, workflowName: word, status: word, conclusion: word, context: word, state: word, startedAt: word })
/** What `gh pr checks --json` writes of each, and alone says for which event it ran. An older gh has no such answer. */
export const CHECKS_FIELDS = 'name,workflow,event,state,startedAt'
const listed = z.array(z.object({ name: word, workflow: word, event: word, state: word, startedAt: word })).min(1)
interface Check {
  /** Which one it is. Absent: nobody says for which event it ran, so two of a name can be two. */
  id?: string
  name: string
  how: string
  at: string
}
const answer = z.object({ reviewDecision: word, statusCheckRollup: z.array(check).nullish().catch(undefined) })

const DECISIONS: Record<string, OwnPull['decision']> = { REVIEW_REQUIRED: 'waits', APPROVED: 'approved', CHANGES_REQUESTED: 'changes' }
/** As `gh pr checks` sorts them (pkg/cmd/pr/checks/aggregate.go), and one that could not even start has failed too. */
const PASSED: ReadonlySet<string> = new Set(['SUCCESS'])
const SKIPPED: ReadonlySet<string> = new Set(['SKIPPED', 'NEUTRAL'])
const FAILED: ReadonlySet<string> = new Set(['ERROR', 'FAILURE', 'TIMED_OUT', 'ACTION_REQUIRED', 'CANCELLED', 'STARTUP_FAILURE'])

function countsOf(all: readonly Check[]): OwnPull['checks'] {
  if (all.length === 0) return undefined
  const counts = { passed: 0, failed: 0, running: 0, skipped: 0 }
  for (const key of new Set(all.map((c) => c.id ?? c.name))) {
    const its = all.filter((c) => (c.id ?? c.name) === key)
    const last = its.reduce((a, b) => (b.at >= a.at ? b : a))
    // One that failed counts until the very same one has passed later.
    const failed = its.some((c) => FAILED.has(c.how) && !its.some((x) => x.id !== undefined && PASSED.has(x.how) && x.at > c.at))
    counts[failed ? 'failed' : PASSED.has(last.how) ? 'passed' : SKIPPED.has(last.how) ? 'skipped' : 'running']++
  }
  const { skipped, ...rest } = counts
  return { ...rest, ...(skipped > 0 && { skipped }) }
}

function read(text: string | undefined): unknown {
  try {
    return JSON.parse(text ?? '')
  } catch {
    return undefined
  }
}

/** `text`: what `gh pr view --json` has written. `runs`: what `gh pr checks --json` has, if it could. */
export function standsOf(text: string, runs?: string): Stands {
  const its = answer.safeParse(read(text))
  if (!its.success) return {}
  const list = listed.safeParse(read(runs))
  const all = list.success
    ? list.data.map((c): Check => ({ id: JSON.stringify([c.workflow, c.name, c.event]), name: '', how: c.state ?? '', at: c.startedAt ?? '' }))
    : (its.data.statusCheckRollup ?? []).map((c): Check => ({ name: JSON.stringify([c.workflowName, c.name ?? c.context]), how: c.state ?? (c.status === 'COMPLETED' ? c.conclusion : undefined) ?? '', at: c.startedAt ?? '' }))
  const [decision, checks] = [DECISIONS[its.data.reviewDecision ?? ''], countsOf(all)]
  return { ...(decision && { decision }), ...(checks && { checks }) }
}
