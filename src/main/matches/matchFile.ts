// What the app remembers of tickets that look like the same work, in <appData>/matches.json: which pairs the user keeps apart or was asked about, and
// what the small model has found. One that cannot be read is never written over: "Keep apart" is for good, so then nobody is asked anything.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import type { Match } from '@shared/matches'
import { TICKET_ID_PATTERN } from '@shared/ticket'
import { createSaver, unlessMissing, UnreadableFileError, writeAtomic } from '../store/files'

const NAME = 'matches.json'

export interface Kept {
  /** Each `pairOf()` of two tickets. */
  apart: string[]
  asked: string[]
  /** When the question was last shown. */
  askedAt?: number | undefined
  /** When a look last began, also one that a quit has cut off. */
  beganAt?: number | undefined
  /** When one last ended well. */
  lookedAt?: number | undefined
  /** Something new has come that no look has seen. */
  isDue: boolean
  /** So many looks in a row have failed. */
  misses: number
  problem?: string | undefined
  /** Until the user presses "Look now". */
  hasNoHaiku?: boolean | undefined
  /** Fingerprints of the lists that were looked at, the latest at the end. */
  seen: string[]
  /** What Claude has found. */
  found: Match[]
}

const id = z.string().regex(TICKET_ID_PATTERN)
const pairs = z.array(z.string().max(300)).default(() => [])
const at = z.number().optional()
const fileSchema = z.looseObject({
  apart: pairs,
  asked: pairs,
  askedAt: at,
  beganAt: at,
  lookedAt: at,
  isDue: z.boolean().default(false),
  misses: z.number().int().min(0).default(0),
  problem: z.string().max(1000).optional(),
  hasNoHaiku: z.boolean().optional(),
  seen: z.array(z.string().max(100)).default(() => []),
  found: z.array(z.object({ ids: z.array(id), why: z.string().max(1000), by: z.literal('claude'), isSure: z.boolean() })).default(() => [])
})

export interface MatchFile {
  readonly kept: Kept
  /** Why nothing can be kept. */
  readonly problem?: string
  /** What is in `kept` by now. */
  save(): Promise<void>
}

export async function openMatchFile(root: string, onError: (err: unknown) => void): Promise<MatchFile> {
  const path = join(root, NAME)
  try {
    const text = await unlessMissing(NAME, () => readFile(path, 'utf8'))
    let kept: Kept
    try {
      kept = fileSchema.parse(text === undefined ? {} : JSON.parse(text))
    } catch {
      throw new UnreadableFileError(`${NAME} is damaged or from a newer version of the app`)
    }
    return { kept, save: createSaver(() => writeAtomic(path, kept)) }
  } catch (err) {
    onError(err)
    return { kept: fileSchema.parse({}), problem: 'What you have said about tickets that look alike cannot be read, so the app looks for none.', save: () => Promise.resolve() }
  }
}
