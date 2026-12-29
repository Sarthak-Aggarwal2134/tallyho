// Claude's plans of a ticket and the user's comments on them, as main keeps them and as the window shows them. What becomes of an
// open plan is decided in main alone (src/main/plans/planDesk.ts); here is only what both sides have to judge alike.
import * as z from 'zod'
import { planParts, quotedTitle, type PlanParts } from './planSteps'

/** The most characters of one comment, and the most comments of a ticket. */
export const MAX_COMMENT_CHARS = 4000
export const MAX_COMMENTS = 200
/** The most characters of one message with comments, to Claude or into the terminal. Only 3,700 were ever tried with Claude Code. */
const MAX_MESSAGE_CHARS = 60_000
/** Why it cannot be sent, as it is shown. */
export const tooLong = (message: string): string | undefined =>
  message.length > MAX_MESSAGE_CHARS ? `Your comments are too long to go together: ${message.length.toLocaleString('en-US')} characters, and ${MAX_MESSAGE_CHARS.toLocaleString('en-US')} at most. Shorten or remove some.` : undefined
/** How many versions are kept. */
export const KEPT_PLANS = 5

const PLAN_STATES = ['open', 'approving', 'approved', 'not-taken', 'sent', 'unanswered', 'closed'] as const
/**
 * `open`: Claude Code waits for the answer. `approving`: it was given the user's approval, and has not said yet that it took it.
 * `approved`: it has said itself that the plan was approved, here or in the terminal. `not-taken`: it did not say so.
 * `sent`: it was given the comments. `unanswered`: after them its turn ended without a new plan. `closed`: it no longer waits.
 * A state of a newer version of the app reads as `closed`.
 */
export type PlanState = (typeof PLAN_STATES)[number]

/** What an approval lets Claude do: ask before each edit, or edit without asking. */
export const APPROVALS = ['ask', 'edit'] as const
export type Approval = (typeof APPROVALS)[number]

const planVersionSchema = z.looseObject({
  /** Of the one request that it came with: made by main, and never used again. */
  id: z.string(),
  version: z.number().int().min(1),
  sessionId: z.string(),
  at: z.number(),
  text: z.string(),
  state: z.string(),
  /** Its end is missing: it was too long. */
  isCut: z.boolean().optional(),
  /** It had characters that change how text looks. They are not in `text`. */
  hadHidden: z.boolean().optional(),
  /** The session works in the user's main checkout. */
  noCopy: z.boolean().optional(),
  /** The comments that were sent with it are a draft in the terminal, which the user has not sent yet. */
  isTyped: z.boolean().optional()
})
export type PlanVersion = z.infer<typeof planVersionSchema>

const planCommentSchema = z.looseObject({
  id: z.string(),
  /** The plan on which it was written: its id and version, the number of the step in it, or null for the whole plan, and that step's title. */
  planId: z.string(),
  version: z.number(),
  step: z.number().nullable(),
  title: z.string(),
  text: z.string(),
  at: z.number(),
  /** The plan that was sent back with it. Absent: it is not sent. */
  sentWith: z.string().optional()
})
export type PlanComment = z.infer<typeof planCommentSchema>

/** The two files of a ticket. Comments have one of their own, which is small: it is written with every letter. */
export const plansFileSchema = z.looseObject({ versions: z.array(planVersionSchema) })
export const planCommentsFileSchema = z.looseObject({ comments: z.array(planCommentSchema) })

/** The latest plan of a ticket, with the comments that belong beside it: those that are not sent, and those that this or the version before was sent back with. */
export interface TicketPlan {
  ticketId: string
  id: string
  version: number
  at: number
  text: string
  state: PlanState
  isCut?: boolean
  hadHidden?: boolean
  noCopy?: boolean
  isTyped?: boolean
  comments: PlanComment[]
}

/** What the window sends for a comment. An empty `text` takes it away. */
export interface PlanCommentInput {
  id: string
  planId: string
  step: number | null
  text: string
}
/** `reason` and `note` are shown as they are. */
export type PlanResult = { ok: true; note?: string } | { ok: false; reason: string }

export const stateOf = (v: Pick<PlanVersion, 'state'>): PlanState => PLAN_STATES.find((s) => s === v.state) ?? 'closed'
export const unsentOf = (comments: readonly PlanComment[]): PlanComment[] => comments.filter((c) => c.sentWith === undefined)

/** There is something for the user to do or to know, so a line says it. */
export const isOutstanding = (p: TicketPlan): boolean => (p.state !== 'approved' && p.state !== 'closed') || p.isTyped === true || unsentOf(p.comments).length > 0

/**
 * The comments that can go into the terminal as a draft: once the plan is no longer open those that were not sent, and those that were
 * when no new plan came of them. None while they are there already.
 */
export function forTerminal(p: Pick<TicketPlan, 'id' | 'state' | 'isTyped' | 'comments'>): PlanComment[] {
  if (p.isTyped || p.state === 'open' || p.state === 'approving' || p.state === 'sent') return []
  return p.comments.filter((c) => c.sentWith === undefined || (p.state === 'unanswered' && c.sentWith === p.id))
}

/**
 * A comment that an earlier version was sent back with can be sent again: when that plan was answered in the terminal first, Claude Code
 * took no notice of it, and nothing tells of that.
 */
export const canSendAgain = (p: Pick<TicketPlan, 'id' | 'state' | 'isTyped'>, c: PlanComment): boolean =>
  !p.isTyped && p.state !== 'approving' && p.state !== 'approved' && p.state !== 'sent' && c.sentWith !== undefined && c.sentWith !== p.id

/** Why a plan can be approved in the terminal only, as it is shown; undefined when it can be here too. */
export function onlyInTerminal(p: Pick<PlanVersion, 'noCopy' | 'isCut'>): string | undefined {
  if (p.noCopy) return 'This session works in your main folder, so its plan can be approved in the terminal only.'
  return p.isCut ? 'You do not see all of this plan here, so it can be approved in the terminal only.' : undefined
}

/**
 * The step beside which a comment stands: of an earlier plan the one with the same title, else the one with the same number, as Claude
 * is asked to keep the numbers. Null for the whole plan.
 */
export function placeOf(c: Pick<PlanComment, 'step' | 'title'>, steps: PlanParts['steps']): number | null {
  if (c.step === null) return null
  const named = steps.filter((s) => s.title === c.title)
  if (named.length === 1) return named[0]!.n
  return steps.find((s) => s.n === c.step)?.n ?? null
}

/** "3 steps", or nothing for a plan without any. */
export function countSteps({ kind, steps }: PlanParts): string {
  const what = kind === 'headings' ? 'part' : 'step'
  return steps.length === 0 ? '' : `${steps.length} ${what}${steps.length === 1 ? '' : 's'}`
}
export const stepsOf = (plan: Pick<PlanVersion, 'text'>): string => countSteps(planParts(plan.text))

/**
 * One line for each comment, in the order of the steps: `Step 1, "Write the script": match parts of words too`. One on an older
 * version whose step is gone names that step by its title: the number would mean another one here.
 */
function commentLines({ kind, steps }: PlanParts, comments: readonly PlanComment[]): string[] {
  const nameOf = (c: PlanComment): string => {
    if (c.step === null) return 'On the whole plan'
    const step = steps.find((s) => s.n === placeOf(c, steps))
    if (step?.title !== c.title) return `On ${quotedTitle(c.title)}, a step of an earlier plan`
    return kind === 'list' ? `Step ${step.n}, ${quotedTitle(step.title)}` : quotedTitle(step.title)
  }
  return [...steps.map((s) => s.n), null].flatMap((place) => comments.filter((c) => placeOf(c, steps) === place).map((c) => `${nameOf(c)}: ${c.text}`))
}

/** What Claude is told when a plan is sent back. Nothing of the plan is in it but the cut titles of its steps. */
export function sentBackMessage(plan: Pick<PlanVersion, 'text'>, comments: readonly PlanComment[]): string {
  const lines = commentLines(planParts(plan.text), comments)
  const on = comments.some((c) => c.step !== null) ? 'its steps' : 'it'
  return [`The user read this plan in the Tallyho app and has not approved it. Comments on ${on}:`, ...lines, 'Change the plan and present it again.'].join('\n')
}

/** The draft in the terminal, in the user's name. What Claude is to do with it is theirs to add: it may be at work by now. */
export const draftMessage = (plan: Pick<PlanVersion, 'text'>, comments: readonly PlanComment[]): string => ['My comments on your plan:', ...commentLines(planParts(plan.text), comments)].join('\n')
