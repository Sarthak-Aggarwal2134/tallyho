// The comments and ticks of the Changes tab, in a file of the ticket's own folder: tickets/<id>/review.json.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type * as z from 'zod'
import { reviewFileSchema } from '@shared/review'
import { ticketDir } from '../paths'
import { createSaver, UnreadableFileError, unlessMissing, writeAtomic } from '../store/files'

export type ReviewBook = z.output<typeof reviewFileSchema>
export interface ReviewFile {
  book: ReviewBook
  /** Resolves when what the book holds by then is on disk. */
  save(): Promise<void>
}

/** Reads each ticket's file once. Rejects with an UnreadableFileError when it is there and cannot be used: it is never written over. */
export function createReviewFiles(root: string): (ticketId: string) => Promise<ReviewFile> {
  const files = new Map<string, Promise<ReviewFile>>()
  const open = async (ticketId: string): Promise<ReviewFile> => {
    const [path, shown] = [join(ticketDir(root, ticketId), 'review.json'), `tickets/${ticketId}/review.json`]
    const text = await unlessMissing(shown, () => readFile(path, 'utf8'))
    let book: ReviewBook
    try {
      book = text === undefined ? { comments: [] } : reviewFileSchema.parse(JSON.parse(text))
    } catch {
      throw new UnreadableFileError(`${shown} is damaged or from a newer version of the app`)
    }
    return { book, save: createSaver(() => writeAtomic(path, book)) }
  }
  return (ticketId) => {
    const known = files.get(ticketId) ?? open(ticketId)
    files.set(ticketId, known)
    known.catch(() => files.delete(ticketId))
    return known
  }
}
