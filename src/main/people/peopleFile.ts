// The last list of a ticket with the user's marks, and the one before it, in the ticket's folder (codeRun/besideFile.ts). It is read strictly: a file that a
// newer version wrote in another form, or that is damaged, stays as it is. Fields that are not known here stay too.
import * as z from 'zod'
import { LIES, MARKS, SURFACE_KINDS, WHOSE, type PeopleReading, type PeopleRow } from '@shared/people'
import { openBesideFile, type BesideFile } from '../codeRun/besideFile'
import type { ReadFile } from './fitPeople'

/** `tree`: the code that it was read from by a look again. Absent: that of the list. */
export type KeptRow = PeopleRow & { files: ReadFile[]; tree?: string }
export interface KeptReading extends Omit<PeopleReading, 'rows'> {
  /** The code that it was read from (testing/fingerprint.ts). Absent when nobody could tell. */
  tree?: string
  rows: KeptRow[]
}
export interface PeopleBook {
  now: KeptReading
  earlier?: KeptReading
}
export type PeopleFile = BesideFile<PeopleBook>

const [text, time, count] = [z.string(), z.number(), z.number().int().min(0)]
const layer = z.discriminatedUnion('is', [
  z.looseObject({ is: z.literal('read'), says: text, place: z.looseObject({ file: text, line: z.number().int().positive().optional(), name: text.optional() }).optional(), surface: text.optional() }),
  z.looseObject({ is: z.literal('not read'), lies: z.enum(LIES).optional() })
])
const layers = { kept: layer, sent: layer, shown: layer }
const row = z.looseObject({
  id: count,
  readAt: time,
  situation: text,
  example: z.looseObject({ in: text.optional(), out: text.optional() }),
  ...layers,
  why: text.optional(),
  terms: z.array(z.looseObject({ word: text, means: text })),
  quoted: z.array(z.looseObject({ words: text, isThere: z.boolean().optional() })),
  since: z.enum(['this change', 'before it']).optional(),
  isOfChange: z.literal(true).optional(),
  then: z.looseObject(layers).optional(),
  isSame: z.literal(true).optional(),
  mark: z.looseObject({ is: z.enum(MARKS), at: time }).optional(),
  toldAt: time.optional(),
  files: z.array(z.looseObject({ path: text, print: text.optional() })),
  tree: text.optional()
})
const reading = z.looseObject({
  readAt: time,
  tree: text.optional(),
  nothing: text.optional(),
  surfaces: z.array(z.looseObject({ name: text, kind: z.enum(SURFACE_KINDS), whose: z.enum(WHOSE), files: z.array(text), saysSo: text.optional() })),
  rows: z.array(row),
  unclear: count,
  noRoom: z.array(text),
  leftOut: z.array(text),
  look: z.looseObject({ at: time, rows: count, missed: count }).optional()
})
const fileSchema = z.looseObject({ now: reading, earlier: reading.optional() })

/** Rejects with an UnreadableFileError when there is no file that could be written either. */
export const openPeopleFile = (root: string, ticketId: string): Promise<PeopleFile> =>
  openBesideFile<PeopleBook, typeof fileSchema>(root, ticketId, 'people', fileSchema, {
    // The schema says the same as the types, but for fields that may be there and undefined.
    of: (read) => read as unknown as PeopleBook,
    write: (kept, read) => ({ ...read, earlier: undefined, ...kept })
  })
