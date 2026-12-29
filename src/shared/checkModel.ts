// Which model a check runs on, and which one the runs beside it that take the same setting (docs/architecture/watcher.md).
import type { ModelChoice } from './modelChoice'

/** Enough for a check whose model only makes the calls: tried with the real Slack and Jira on 29 December 2026. A new installation begins with it. */
export const SMALL = 'haiku'
/** For a run in which Claude copies, whatever makes the calls elsewhere: a copy has to be to the letter. */
export const COPIES = { model: 'sonnet', effort: 'medium' } as const

export const isSmall = (model: string | undefined): boolean => model !== undefined && /\bhaiku\b/i.test(model)

/** What is set for the checks, as a check gets it: the small one with the effort that it was tried with. */
export const ofChecks = (model: string | undefined): ModelChoice => (model === undefined ? {} : { model, ...(isSmall(model) && { effort: 'medium' as const }) })

/**
 * The same setting for a run that is no such check: Teams, whose messages Claude copies; a search, a change of a status; and in the place
 * of a small model that Claude Code does not have. None of them was tried with the small one.
 */
export const besideChecks = (model: string | undefined): string | undefined => (isSmall(model) ? COPIES.model : model)
