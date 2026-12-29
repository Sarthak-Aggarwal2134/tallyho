// The one call that writes to GitHub: a review with all its comments, for the user's press on "Send" and never otherwise
// (tests/reviewCallers.test.ts). It is written down before it goes, so that whatever ends the app then, the next start knows that it may
// have arrived. Nothing is ever tried again by itself.
import { randomUUID } from 'node:crypto'
import * as z from 'zod'
import { GITHUB, parsePull, type PullAddress } from '@shared/pulls'
import { nameNow, payloadOf, placed, reviewProblem, type ReviewMark, type ReviewNotes, type ReviewRequest, type ReviewResult, type ReviewState, type SendResult } from '@shared/review'
import { plainText } from '@shared/sanitize'
import { notSignedIn, type Gh, type GhEnd } from './gh'
import { pullBody, type PullReader, type ReadPull } from './pullReader'
import type { ReviewFile } from './reviewFile'

export const UNSURE = 'Nobody knows whether your review arrived. Look on GitHub before you send anything again.'

const answerSchema = z.object({ id: z.number(), state: z.enum(['APPROVED', 'CHANGES_REQUESTED', 'COMMENTED']) })

/** What became of the call. Only what GitHub has surely refused counts as not sent. */
export function judge({ code, stdout, stderr, why }: GhEnd, host = GITHUB): { is: 'sent'; state: ReviewState } | { is: 'not-sent'; reason: string } | { is: 'unsure' } {
  if (code === 0) {
    try {
      return { is: 'sent', state: answerSchema.parse(JSON.parse(stdout)).state }
    } catch {
      return { is: 'unsure' }
    }
  }
  if (why === 'missing') return { is: 'not-sent', reason: 'gh, the program of GitHub, is not on this Mac any more. Nothing was sent.' }
  if (why !== undefined) return { is: 'unsure' }
  const status = Number(/\(HTTP (\d{3})\)/.exec(stderr)?.[1] ?? 0)
  if (status < 400 || status >= 500 || status === 408) return { is: 'unsure' }
  const own = /own pull request/i.test(stderr + stdout)
  const reason = own
    ? 'GitHub lets nobody approve or refuse a pull request of their own. Send it as a comment.'
    : /pending review/i.test(stderr + stdout)
      ? 'You have begun a review on GitHub already. Send or discard that one there first.'
      : status === 401
        ? notSignedIn(host).reason
        : status === 403 || status === 404
          ? 'GitHub does not let you review this pull request.'
          : `GitHub has refused it: ${plainText(stderr).slice(0, 300)}`
  return { is: 'not-sent', reason: `${reason} Your comments stay here.` }
}

export interface ReviewSender {
  sendReview(ticketId: string, r: ReviewRequest): Promise<SendResult>
  /** The user has looked on GitHub. Sends nothing. */
  settle(ticketId: string, on: string, isThere: boolean): Promise<ReviewResult>
}

export function createReviewSender(deps: {
  gh: Gh
  reader: Pick<PullReader, 'commitNow'>
  /** One that was read, as main has it. */
  pull(on: string): ReadPull | undefined
  files(ticketId: string): Promise<ReviewFile>
  /** Pull requests with a review on its way now, by their address. */
  sending: Set<string>
  now(): number
  tell(ticketId: string, file: ReviewFile): void
}): ReviewSender {
  const refused = (reason: string): SendResult => ({ ok: false, reason })
  const post = ({ host, owner, repo, number }: PullAddress, body: string): Promise<GhEnd> =>
    deps.gh(['api', '--method', 'POST', '--hostname', host, '-H', 'Accept: application/vnd.github+json', `repos/${owner}/${repo}/pulls/${number}/reviews`, '--input', '-'], { input: body })

  /** What would go now, by what main has: the lines that were read and the comments that are saved. */
  function build(read: ReadPull, file: ReviewFile, r: ReviewRequest): string | undefined {
    const comments = r.comments.flatMap((id) => file.book.comments.find((c) => c.id === id && c.on === r.on && c.sentIn === undefined) ?? []).map((c) => ({ ...c, path: nameNow(c.path, read.pull.files) }))
    if (comments.length !== r.comments.length) return undefined
    // The very lines that the window was given.
    const linesOf = (path: string) => {
      const its = read.files.get(path)
      const body = its && pullBody(its, true, read.afters.get(path))
      return body?.is === 'lines' ? body : undefined
    }
    const of = (path: string) => linesOf(path)?.hunks ?? []
    const payload = payloadOf({ commit: read.pull.commit, event: r.event, text: file.book.texts?.[r.on] ?? '', comments: comments.flatMap((c) => placed([c], of(c.path), linesOf(c.path)?.after)), of })
    return reviewProblem(payload) === undefined ? JSON.stringify(payload) : undefined
  }

  async function sendOnce(ticketId: string, r: ReviewRequest): Promise<SendResult> {
    const [file, read, at] = [await deps.files(ticketId), deps.pull(r.on), parsePull(r.on)]
    if (!read || !at || at.url !== r.on) return refused('Read the pull request again first.')
    if (file.book.reviews?.some((m) => m.on === r.on && m.isOpen)) return { ok: false, reason: UNSURE, isUnsure: true }
    const MOVED: SendResult = { ok: false, hasMoved: true, reason: 'This pull request has changed since you read it, so nothing was sent. Read it again, look at your comments, and send them then.' }
    // Main can have read it again meanwhile, also for another ticket. What counts is what the user saw.
    if (read.pull.commit !== r.commit) return MOVED
    const OTHERS = 'Your review has just changed, so nothing was sent. Close this, look at it again, then send it.'
    if (build(read, file, r) !== r.shown) return refused(OTHERS)
    const now = await deps.reader.commitNow(at)
    if ('reason' in now) return refused(`${now.reason} Nothing was sent.`)
    if (now.commit !== read.pull.commit) return MOVED
    // Anything can have happened meanwhile. From here on it is this text.
    if (build(read, file, r) !== r.shown) return refused(OTHERS)

    const mark: ReviewMark = { id: randomUUID(), on: r.on, at: deps.now(), event: r.event, comments: r.comments, isOpen: true }
    const last = file.book.reviews?.filter((m) => m.on === r.on) ?? []
    file.book.reviews = [...(file.book.reviews ?? []).filter((m) => m.on !== r.on), mark]
    /** Only the own mark goes: one of another pull request can have come meanwhile, and nothing else says that it may have arrived. */
    const takeBack = (): void => void (file.book.reviews = file.book.reviews!.flatMap((m) => (m.id === mark.id ? last : [m])))
    try {
      await file.save()
    } catch {
      takeBack()
      return refused('The app could not save that it sends a review, so nothing was sent.')
    }
    deps.tell(ticketId, file)
    const end = judge(await post(at, r.shown).catch((): GhEnd => ({ code: null, stdout: '', stderr: '' })), at.host)
    // Without a note that can be written the mark stays as it was on disk, and asks the user to look: never the other way round.
    if (end.is === 'unsure') return { ok: false, reason: UNSURE, isUnsure: true }
    if (end.is === 'not-sent') {
      takeBack()
      await file.save().catch((err: unknown) => console.error('Changes', err))
      return refused(end.reason)
    }
    arrived(file, mark, end.state)
    await file.save().catch((err: unknown) => console.error('Changes', err))
    return { ok: true, state: end.state }
  }

  function arrived(file: ReviewFile, mark: ReviewMark, state?: ReviewState): void {
    delete mark.isOpen
    if (state) mark.state = state
    for (const c of file.book.comments) if (mark.comments.includes(c.id)) c.sentIn = mark.id
    file.book.texts = Object.fromEntries(Object.entries(file.book.texts ?? {}).filter(([on]) => on !== mark.on))
  }

  return {
    async sendReview(ticketId, r) {
      if (deps.sending.has(r.on)) return refused('Your review is on its way.')
      deps.sending.add(r.on)
      try {
        return await sendOnce(ticketId, r)
      } finally {
        deps.sending.delete(r.on)
        await deps.files(ticketId).then((file) => deps.tell(ticketId, file), () => undefined)
      }
    },

    async settle(ticketId, on, isThere) {
      if (deps.sending.has(on)) return { ok: false, reason: 'Your review is on its way.' }
      const file = await deps.files(ticketId)
      const mark = file.book.reviews?.find((m) => m.on === on && m.isOpen)
      if (!mark) return { ok: true }
      if (isThere) arrived(file, mark)
      else file.book.reviews = file.book.reviews!.filter((m) => m !== mark)
      await file.save().finally(() => deps.tell(ticketId, file))
      return { ok: true }
    }
  }
}

/** The marks as the window sees them. */
export const marksOf = (file: ReviewFile, sending: ReadonlySet<string>): ReviewNotes['reviews'] => (file.book.reviews ?? []).map((m) => ({ ...m, ...(sending.has(m.on) && { isSending: true as const }) }))
