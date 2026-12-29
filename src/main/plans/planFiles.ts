// The two files of a ticket's plans, in its folder: what Claude presented, and what the user wrote about it.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type * as z from 'zod'
import { planCommentsFileSchema, plansFileSchema, type PlanComment, type PlanVersion } from '@shared/plans'
import { ticketDir } from '../paths'
import { createSaver, UnreadableFileError, unlessMissing, writeAtomic } from '../store/files'

export interface PlanBook {
  /** Oldest first. */
  versions: PlanVersion[]
  comments: PlanComment[]
}

/** One ticket's files, read once. Each `save` resolves when what the book holds by then is on disk. */
export interface PlanFile {
  book: PlanBook
  saveVersions(): Promise<void>
  saveComments(): Promise<void>
}

/** Undefined when there is none. Rejects with an UnreadableFileError when it is there and cannot be used. */
export async function readJson<S extends z.ZodType>(root: string, ticketId: string, name: string, schema: S): Promise<z.output<S> | undefined> {
  const shown = `tickets/${ticketId}/${name}`
  const text = await unlessMissing(shown, () => readFile(join(ticketDir(root, ticketId), name), 'utf8'))
  if (text === undefined) return undefined
  try {
    return schema.parse(JSON.parse(text))
  } catch {
    throw new UnreadableFileError(`${shown} is damaged or from a newer version of the app`)
  }
}

/** Rejects with an UnreadableFileError when one of the files is there and cannot be used: it is never written over. */
export async function openPlanFile(root: string, ticketId: string): Promise<PlanFile> {
  const [plans, notes] = [await readJson(root, ticketId, 'plans.json', plansFileSchema), await readJson(root, ticketId, 'plan-comments.json', planCommentsFileSchema)]
  const book: PlanBook = { versions: plans?.versions ?? [], comments: notes?.comments ?? [] }
  const path = (name: string): string => join(ticketDir(root, ticketId), name)
  return {
    book,
    saveVersions: createSaver(() => writeAtomic(path('plans.json'), { ...plans, versions: book.versions })),
    saveComments: createSaver(() => writeAtomic(path('plan-comments.json'), { ...notes, comments: book.comments }))
  }
}
