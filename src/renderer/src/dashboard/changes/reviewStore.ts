// The user's comments on lines, as main has them, and those that are being written. These are kept here and not in the field: he looks at
// another file or ticket while he writes. Main saves each letter; what it could not save stays here, with the reason.
import { useEffect } from 'react'
import { create } from 'zustand'
import type { OpenComment } from '@shared/pageWords'
import type { CommentInput, ReviewComment, ReviewNotes, ReviewResult } from '@shared/review'
import { errorMessage, getApi } from '../../api'

export interface Draft {
  input: CommentInput
  /** Why it is not saved. */
  problem?: string
  /** It was there before, and is being changed. */
  isKnown: boolean
}
interface Reviews {
  notes: Record<string, ReviewNotes>
  /** Why a ticket's comments could not be read. */
  failed: Record<string, string>
  /** By ticket, and by the comment's id. */
  drafts: Record<string, Record<string, Draft>>
}
export const reviews = create<Reviews>()(() => ({ notes: {}, failed: {}, drafts: {} }))
/** For tests: as after a start of the app. */
export const resetReviews = (): void => reviews.setState({ notes: {}, failed: {}, drafts: {} })

const NONE: ReviewComment[] = []
const NO_NOTES: Omit<ReviewNotes, 'ticketId'> = { comments: NONE, texts: {}, reviews: [] }
export interface Review {
  comments: ReviewComment[]
  /** With what stands above the comments of a review, and what became of those that were sent. */
  notes: Omit<ReviewNotes, 'ticketId'>
  drafts: Record<string, Draft>
  failed: string | undefined
  /** False until main has answered. */
  isRead: boolean
}
const NO_DRAFTS: Record<string, Draft> = {}

/** The ticket's comments, read once and then as main tells of them. */
export function useReview(ticketId: string): Review {
  useEffect(() => {
    let isTold = false
    const off = getApi().diff.onNotes((notes) => {
      if (notes.ticketId === ticketId) isTold = true
      reviews.setState((s) => ({ notes: { ...s.notes, [notes.ticketId]: notes } }))
    })
    getApi()
      .diff.notes(ticketId)
      .then(
        // What was told meanwhile is newer.
        (notes) => !isTold && reviews.setState((s) => ({ notes: { ...s.notes, [ticketId]: notes }, failed: without(s.failed, ticketId) })),
        (err: unknown) => reviews.setState((s) => ({ failed: { ...s.failed, [ticketId]: errorMessage(err) } }))
      )
    return off
  }, [ticketId])
  const known = reviews((s) => s.notes[ticketId])
  const failed = reviews((s) => s.failed[ticketId])
  const notes = known ?? NO_NOTES
  return { comments: notes.comments, notes, drafts: reviews((s) => s.drafts[ticketId]) ?? NO_DRAFTS, failed, isRead: known !== undefined || failed !== undefined }
}

const without = <T>(all: Record<string, T>, key: string): Record<string, T> => Object.fromEntries(Object.entries(all).filter(([k]) => k !== key))
const setDrafts = (ticketId: string, change: (all: Record<string, Draft>) => Record<string, Draft>): void =>
  reviews.setState((s) => ({ drafts: { ...s.drafts, [ticketId]: change(s.drafts[ticketId] ?? {}) } }))

export const beginDraft = (ticketId: string, input: CommentInput, isKnown = false): void => setDrafts(ticketId, (all) => ({ ...all, [input.id]: { input, isKnown } }))
export const endDraft = (ticketId: string, id: string): void => setDrafts(ticketId, (all) => without(all, id))

async function save(ticketId: string, input: CommentInput): Promise<ReviewResult> {
  return getApi()
    .diff.comment(ticketId, input)
    .catch((err: unknown): ReviewResult => ({ ok: false, reason: errorMessage(err) }))
}
/** With each letter. */
export async function writeDraft(ticketId: string, input: CommentInput): Promise<boolean> {
  setDrafts(ticketId, (all) => ({ ...all, [input.id]: { ...all[input.id], isKnown: all[input.id]?.isKnown ?? false, input } }))
  const r = await save(ticketId, input)
  setDrafts(ticketId, (all) => {
    const now = all[input.id]
    if (!now) return all
    return { ...all, [input.id]: { input: now.input, isKnown: now.isKnown, ...(!r.ok && { problem: r.reason }) } }
  })
  return r.ok
}
/** The page of this ticket goes into another window: the fields that are open go along, as what main could not save is nowhere else. */
export function takeOpenComments(ticketId: string): OpenComment[] {
  const open = Object.values(reviews.getState().drafts[ticketId] ?? {})
  if (open.length > 0) setDrafts(ticketId, () => ({}))
  return open
}
/** What came first, then what is only in the other one: both began with the words that main had. */
function joined(before: string, here: string): string {
  if (here.startsWith(before)) return here
  if (before.startsWith(here)) return before
  let shared = 0
  while (before[shared] === here[shared]) shared++
  // At the beginning of a word.
  while (shared > 0 && !/\s/.test(here[shared - 1]!)) shared--
  return `${before}\n${here.slice(shared)}`
}
/** Its fields are open here again. One that is open here already has the words of both, and main hears of them. */
export function putOpenComments(ticketId: string, open: readonly OpenComment[]): void {
  for (const d of open) {
    const here = reviews.getState().drafts[ticketId]?.[d.input.id]
    if (!here) setDrafts(ticketId, (all) => ({ ...all, [d.input.id]: d }))
    else {
      const text = joined(d.input.text, here.input.text)
      if (text !== here.input.text) void writeDraft(ticketId, { ...here.input, text })
    }
  }
}
/** Takes a comment away. What could not be taken away says why. */
export async function removeComment(ticketId: string, input: CommentInput): Promise<ReviewResult> {
  const r = await save(ticketId, { ...input, text: '' })
  if (r.ok) endDraft(ticketId, input.id)
  return r
}
/** As the window sends it: without what main has added. */
export const inputOf = ({ id, on, path, side, start, end, lines, before, behind, text }: ReviewComment): CommentInput => ({
  id, on, path, side, start, end, lines, text, ...(before !== undefined && { before }), ...(behind !== undefined && { behind })
})
