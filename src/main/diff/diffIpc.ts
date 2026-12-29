// The window's side of the Changes tab: what it may ask for, by name and within bounds.
import * as z from 'zod'
import { ON_TICKET, type DiffList, type ReadBody } from '@shared/diff'
import { IPC } from '@shared/ipc'
import { commentInputSchema, MAX_COMMENTS, MAX_REVIEW_CHARS, REVIEW_EVENTS, type ReviewNotes, type ReviewResult, type SendResult } from '@shared/review'
import { TICKET_ID_PATTERN, WATCHER_TICKET_ID } from '@shared/ticket'
import type { GraphService } from '../graph/service'
import { UnreadableFileError } from '../store/files'
import type { PullResult } from '@shared/pulls'
import type { OwnPull } from '@shared/saw'
import { createDiffDesk, type Place, type TicketPlace } from './diffDesk'
import type { Gh } from './gh'
import type { GhHosts } from './ghHosts'
import { createReviewDesk, type TerminalWay } from './reviewDesk'
import { createPullReader } from './pullReader'
import { createReviewFiles } from './reviewFile'
import { createReviewSender } from './reviewSender'

export interface ReviewDeps extends TerminalWay {
  /** The app's data. */
  root: string
  /** The user's `gh` (gh.ts). Absent in tests that do not need it: no pull request can be read then. */
  gh?: Gh
  /** Where it is signed in. The way to the browser asks that too. */
  hosts?: GhHosts
  /** Filled with the pull requests to which a review is on its way: a quit waits for them. */
  sending?: Set<string>
  /** Filled with the pull request that each ticket was given last: a window of one ticket may name no other. */
  shownBy?: Map<string, string>
  /** Filled with the pull request of each ticket's branch, once the user has read it. Nothing asks GitHub for this alone. */
  ownPulls?: Map<string, OwnPull>
}

const ticketId = z.string().regex(TICKET_ID_PATTERN).refine((id) => id !== WATCHER_TICKET_ID, 'The watcher is managed by the app')
const on = z.string().min(1).max(500)
const path = z.string().min(1).max(4096)
const reviewRequest = z.strictObject({ on, commit: z.string().regex(/^[0-9a-f]{40,64}$/), event: z.enum(REVIEW_EVENTS), comments: z.array(z.uuid()).max(MAX_COMMENTS), shown: z.string().max(8_000_000) })

export function registerDiff({ handle, broadcast, graph, review, now, placeOf, whyNoGit }: {
  handle<S extends z.ZodType, R>(channel: string, schema: S, fn: (args: z.output<S>) => Promise<R> | R): void
  broadcast(channel: string, ...args: unknown[]): void
  graph: Pick<GraphService, 'change'>
  review: ReviewDeps | undefined
  now(): number
  /** The ticket's folder and its repo; undefined when it has none. */
  placeOf(ticketId: string): Promise<TicketPlace | undefined>
  /** Why it has none though it has a folder. Absent in tests that do not need it. */
  whyNoGit?(ticketId: string): Promise<string | undefined>
}): void {
  const files = review && createReviewFiles(review.root)
  const desk = createDiffDesk({ graph, now, ...(files && { review: files }), ...(review?.gh && { gh: review.gh, hosts: review.hosts }), ...(review?.shownBy && { shownBy: review.shownBy }), ...(review?.ownPulls && { ownPulls: review.ownPulls }) })
  /** The lines of a pull request need no folder. */
  const placeFor = async (id: string, whose: string): Promise<Place> => (whose === ON_TICKET ? await placeOf(id) : undefined) ?? { id }
  const sending = review?.sending ?? new Set<string>()
  const notes = review && files && createReviewDesk({ ...review, sending, files, now, onChanged: (n) => broadcast(IPC.diffOnNotes, n) })
  const gh = review?.gh
  const sender = gh !== undefined && notes ? createReviewSender({ gh, reader: createPullReader(gh), pull: desk.pulled, files, sending, now, tell: notes.tell }) : undefined
  const NO_NOTES = { ok: false as const, reason: 'Nothing can be written here.' }
  /** Whatever goes wrong with the user's own words comes back as a reason: the window keeps them, and shows it. */
  const saving = (what: Promise<ReviewResult>, failed: string): Promise<ReviewResult> =>
    what.catch((err: unknown) => {
      console.error('Changes', err)
      return { ok: false, reason: err instanceof UnreadableFileError ? err.message : failed }
    })

  handle(IPC.diffList, z.tuple([ticketId]), async ([id]): Promise<DiffList> => {
    const place = await placeOf(id)
    if (place) return desk.list(place)
    const why = await whyNoGit?.(id)
    return { kind: 'empty', reason: 'no-worktree', ...(why !== undefined && { why }) }
  })
  handle(IPC.diffFile, z.tuple([ticketId, on, path, z.boolean()]), async ([id, whose, name, whole]): Promise<ReadBody> => {
    return desk.file(await placeFor(id, whose), whose, name, whole)
  })
  handle(IPC.diffView, z.tuple([ticketId, on, path, z.boolean(), z.string().regex(/^[0-9a-f]{40}$/).optional()]), async ([id, whose, name, isViewed, seal]): Promise<ReviewResult> => {
    return saving(desk.view(await placeFor(id, whose), whose, name, isViewed, seal), 'That could not be saved.')
  })
  handle(IPC.diffPull, z.tuple([ticketId, z.string().max(500).nullable(), z.boolean().optional()]), async ([id, typed, byItself]): Promise<PullResult> => desk.pull((await placeOf(id)) ?? { id }, typed, byItself))
  handle(IPC.diffAfter, z.tuple([ticketId, on, path]), ([id, whose, name]) => desk.after(id, whose, name))
  handle(IPC.diffNotes, z.tuple([ticketId]), ([id]): Promise<ReviewNotes> | ReviewNotes => notes?.notes(id) ?? { ticketId: id, comments: [], texts: {}, reviews: [] })
  handle(IPC.diffComment, z.tuple([ticketId, commentInputSchema]), ([id, c]) => (notes ? saving(notes.comment(id, c), 'Your comment could not be saved.') : NO_NOTES))
  handle(IPC.diffAgain, z.tuple([ticketId, z.uuid()]), ([id, comment]) => (notes ? saving(notes.again(id, comment), 'That could not be saved.') : NO_NOTES))
  handle(IPC.diffCopy, z.tuple([ticketId, z.uuid()]), ([id, comment]) => (notes ? saving(notes.copy(id, comment), 'This comment cannot be copied.') : NO_NOTES))
  handle(IPC.diffToClaude, z.tuple([ticketId, on]), async ([id, whose]): Promise<ReviewResult> => {
    if (!notes) return NO_NOTES
    const place = await placeFor(id, whose)
    return saving(notes.toClaude(id, whose, (name) => desk.file(place, whose, name, true), (name) => desk.nameNow(id, whose, name)), 'Your comments could not be saved, so nothing was typed.')
  })
  handle(IPC.diffText, z.tuple([ticketId, on, z.string().max(MAX_REVIEW_CHARS)]), ([id, whose, text]) => (notes ? saving(notes.text(id, whose, text), 'Your text could not be saved.') : NO_NOTES))
  // The press on "Send" under the review is the only thing that ever calls `sendReview`.
  handle(IPC.diffSend, z.tuple([ticketId, reviewRequest]), async ([id, r]): Promise<SendResult> => {
    if (!sender) return { ok: false, reason: 'No review can be sent from here.' }
    return sender.sendReview(id, r).catch((err: unknown) => {
      console.error('Changes', err)
      // Before the mark nothing goes out, and what fails after it is caught there.
      return { ok: false, reason: err instanceof UnreadableFileError ? err.message : 'Nothing was sent. Try again.' }
    })
  })
  handle(IPC.diffSettle, z.tuple([ticketId, on, z.boolean()]), ([id, whose, isThere]) => (sender ? saving(sender.settle(id, whose, isThere), 'That could not be saved.') : NO_NOTES))
}
