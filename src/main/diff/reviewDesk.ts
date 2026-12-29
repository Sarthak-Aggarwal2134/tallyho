// The user's comments on lines, and their way into the terminal: one draft of all that are open, typed for his press and without Enter.
import { ON_TICKET, type ReadBody } from '@shared/diff'
import { PASTE_REFUSED } from '@shared/ipc'
import { TEXT_IN_PROMPT } from '@shared/planRequest'
import { copyOf, draftOf, isOpen, MAX_COMMENTS, placed, type CommentInput, type PlacedComment, type ReviewComment, type ReviewNotes, type ReviewResult } from '@shared/review'
import { plainParagraphs } from '@shared/sanitize'
import { setTimeout as pause } from 'node:timers/promises'
import type { CommandOutcome } from '../sessions/sessionManager'
import type { ReviewFile } from './reviewFile'
import { marksOf } from './reviewSender'

export interface TerminalWay {
  isRunning(ticketId: string): boolean
  /** A paste without Enter, now or not at all. */
  paste(ticketId: string, text: string): CommandOutcome
  /** Puts a text on the clipboard. Absent in tests that do not need it. */
  copy?(text: string): void
  /** Claude Code may have a question on screen. */
  hasQuestion(ticketId: string): Promise<boolean>
  /** How long a session that has just begun may take until it can be typed into, and how often that is tried. Tests set them. */
  waitMs?: number
  tryMs?: number
}

export interface ReviewDesk {
  notes(ticketId: string): Promise<ReviewNotes>
  /** The user's comment as it is now, with each letter. On disk once this resolves. */
  comment(ticketId: string, c: CommentInput): Promise<ReviewResult>
  again(ticketId: string, commentId: string): Promise<ReviewResult>
  /** One comment on the clipboard, as it is saved: the window says only which. */
  copy(ticketId: string, commentId: string): Promise<ReviewResult>
  /** What stands above the comments of a review, with each letter. */
  text(ticketId: string, on: string, text: string): Promise<ReviewResult>
  tell(ticketId: string, file: ReviewFile): void
  /** Only for the press on its button. `read`: the lines of a file as they are now. `nameNow`: the name that a file has by now. */
  toClaude(ticketId: string, on: string, read: (path: string) => Promise<ReadBody>, nameNow?: (path: string) => string): Promise<ReviewResult>
}

const WAIT_MS = 45_000
const TRY_MS = 300
const NOT_TYPED: Record<Exclude<CommandOutcome, 'ok'>, string> = {
  'not-running': 'Resume the session first. Your comments stay here.',
  'trust-question': `${PASTE_REFUSED.trustQuestion}.`,
  'not-ready': `${PASTE_REFUSED.notReady}. Try again in a moment.`,
  'text-in-prompt': TEXT_IN_PROMPT
}
const IN_OPEN = 'This went to GitHub, and nobody knows yet whether it arrived.'
const refused = (reason: string): ReviewResult => ({ ok: false, reason })

export function createReviewDesk(deps: TerminalWay & { /** Pull requests with a review on its way. */ sending?: ReadonlySet<string>; files(ticketId: string): Promise<ReviewFile>; now(): number; onChanged(notes: ReviewNotes): void }): ReviewDesk {
  /** Tickets whose comments are on their way into the terminal. */
  const typing = new Set<string>()
  const viewOf = (ticketId: string, file: ReviewFile): ReviewNotes => ({ ticketId, comments: file.book.comments.map((c) => ({ ...c })), texts: { ...file.book.texts }, reviews: marksOf(file, deps.sending ?? new Set()) })
  /** Told of also when it could not be saved: it counts here all the same, and what the window does not show nobody can remove. */
  const save = (ticketId: string, file: ReviewFile): Promise<void> => file.save().finally(() => deps.onChanged(viewOf(ticketId, file)))

  async function whereNow(comments: readonly ReviewComment[], read: (path: string) => Promise<ReadBody>): Promise<PlacedComment[]> {
    const paths = [...new Set(comments.map((c) => c.path))]
    const found = await Promise.all(
      paths.map(async (path) => {
        const its = comments.filter((c) => c.path === path)
        // A file that cannot be read now keeps no comment back: it goes with the words of its lines.
        const body = await read(path).catch(() => undefined)
        return body?.is === 'lines' ? placed(its, body.hunks, body.after) : its.map((comment) => ({ comment, place: null, ...(body?.is !== 'nothing' && { isUnsure: true as const }) }))
      })
    )
    return found.flat()
  }

  async function type(ticketId: string, on: string, read: (path: string) => Promise<ReadBody>, nameNow: (path: string) => string): Promise<ReviewResult> {
    const file = await deps.files(ticketId)
    await file.save()
    const open = (): ReviewComment[] => file.book.comments.filter((c) => c.on === on && isOpen(c))
    let seen = ''
    let draft = ''
    const until = deps.now() + (deps.waitMs ?? WAIT_MS)
    for (;;) {
      const comments = open()
      if (comments.length === 0) return refused('There is no comment here that is still open.')
      if (JSON.stringify(comments) !== seen) {
        seen = JSON.stringify(comments)
        const made = draftOf(await whereNow(comments.map((c) => ({ ...c, path: nameNow(c.path) })), read), on === ON_TICKET ? undefined : on)
        if (typeof made !== 'string') return refused(made.tooLong)
        draft = made
        // One can have been written meanwhile.
        continue
      }
      // Last, right before the paste: the text could answer it.
      if (await deps.hasQuestion(ticketId)) return refused('Claude Code may have a question open. Answer it in the terminal first.')
      if (JSON.stringify(open()) !== seen) continue
      const outcome = deps.paste(ticketId, draft)
      if (outcome === 'ok') {
        const at = deps.now()
        for (const c of file.book.comments) if (comments.some((x) => x.id === c.id)) c.toClaudeAt = at
        // It stands in the terminal, whatever becomes of the note about it.
        await save(ticketId, file).catch((err: unknown) => console.error('Changes', err))
        return { ok: true }
      }
      // A session that was resumed a moment ago.
      if (outcome !== 'not-ready' || deps.now() >= until) return refused(NOT_TYPED[outcome])
      await pause(deps.tryMs ?? TRY_MS)
    }
  }

  return {
    tell: (ticketId, file) => deps.onChanged(viewOf(ticketId, file)),

    async text(ticketId, on, text) {
      const file = await deps.files(ticketId)
      if (file.book.reviews?.some((m) => m.on === on && m.isOpen)) return refused(IN_OPEN)
      file.book.texts = { ...file.book.texts, [on]: text }
      await save(ticketId, file)
      return { ok: true }
    },

    notes: async (ticketId) => viewOf(ticketId, await deps.files(ticketId)),

    async comment(ticketId, input) {
      const file = await deps.files(ticketId)
      const { book } = file
      const text = plainParagraphs(input.text)
      const known = book.comments.find((c) => c.id === input.id)
      if (known && book.reviews?.some((m) => m.isOpen && m.comments.includes(known.id))) return refused(IN_OPEN)
      if (known?.sentIn !== undefined && text !== '') return refused('This comment is on GitHub already.')
      if (text === '') {
        if (!known) return { ok: true }
        book.comments = book.comments.filter((c) => c !== known)
      } else if (known) {
        if (known.text === text) return { ok: true }
        known.text = text
        // The terminal has the one before.
        delete known.toClaudeAt
      } else {
        if (book.comments.length >= MAX_COMMENTS) return refused(`At most ${MAX_COMMENTS} comments are kept. Remove one first.`)
        book.comments = [...book.comments, { ...input, text, at: deps.now() }]
      }
      await save(ticketId, file)
      return { ok: true }
    },

    async again(ticketId, commentId) {
      const file = await deps.files(ticketId)
      const known = file.book.comments.find((c) => c.id === commentId)
      if (!known || known.sentIn !== undefined) return refused('This comment is not here any more.')
      delete known.toClaudeAt
      await save(ticketId, file)
      return { ok: true }
    },

    async copy(ticketId, commentId) {
      const known = (await deps.files(ticketId)).book.comments.find((c) => c.id === commentId)
      if (!known || !deps.copy) return refused('This comment cannot be copied.')
      deps.copy(copyOf(known))
      return { ok: true }
    },

    async toClaude(ticketId, on, read, nameNow = (path) => path) {
      if (!deps.isRunning(ticketId)) return refused(NOT_TYPED['not-running'])
      if (typing.has(ticketId)) return refused('Your comments are on their way into the terminal.')
      typing.add(ticketId)
      try {
        return await type(ticketId, on, read, nameNow)
      } finally {
        typing.delete(ticketId)
      }
    }
  }
}
