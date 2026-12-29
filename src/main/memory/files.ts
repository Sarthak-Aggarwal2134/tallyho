// The two files of a ticket's memory, in its folder. The store reads and writes them (`readNote`, `updateNote`): one that cannot be read is not
// written over, and fields of a newer version stay.
import * as z from 'zod'
import { COMMAND_ENDS, type Checkpoint, type CheckpointHead } from '@shared/memory'
import type { Note } from '../store/ticketStore'

const words = z.string().optional()
const time = z.number().optional()
const mark = z.boolean().optional()

const reading = z.looseObject({
  /** All of it is about this conversation. */
  sessionId: z.string(),
  /** What the model can hold, and which model that is, as a hook said it. */
  size: z.number().optional(),
  model: words,
  /** Of Claude's last answer that was read. */
  use: z.looseObject({ tokens: z.number(), at: time, model: words }).optional(),
  /** When it was made shorter, until an answer after that was read: the record can still end with one from before. */
  shortenedAt: time,
  isShort: mark
})
export type KeptReading = z.infer<typeof reading>
/** Small, and written after a turn; the checkpoints are large, and written with each shortening. */
export const READING_NOTE: Note<KeptReading> = { file: 'memory.json', schema: reading }

const checkpoint = z.looseObject({
  id: z.string(),
  sessionId: z.string(),
  at: z.number(),
  endedAt: time,
  isRead: mark,
  by: words,
  commands: z.array(z.looseObject({ at: z.number(), command: z.string(), isCut: mark, end: z.string(), error: words, helper: words })),
  left: z.number(),
  ways: z.array(z.looseObject({ name: z.string(), gist: z.string(), isLate: mark, con: words })),
  noneTaken: mark,
  ideas: z.array(z.looseObject({ name: z.string(), what: z.string() })),
  leftOut: mark,
  summary: words,
  summaryChars: z.number().optional()
})
export type KeptCheckpoint = z.infer<typeof checkpoint>
/** The oldest first. */
const checkpoints = z.looseObject({ checkpoints: z.array(checkpoint) })
export const CHECKPOINTS_NOTE: Note<z.infer<typeof checkpoints>> = { file: 'checkpoints.json', schema: checkpoints }

export const headOf = ({ id, at, endedAt, isRead }: KeptCheckpoint): CheckpointHead => ({ id, at, ...(endedAt !== undefined && { endedAt }), ...(isRead && { isRead }) })

/** As the window gets it: a word of a newer version reads as the careful one. */
export const shownCheckpoint = (c: KeptCheckpoint): Checkpoint => ({
  ...headOf(c),
  ...((c.by === 'manual' || c.by === 'auto') && { by: c.by }),
  commands: c.commands.map(({ at, command, isCut, end, error, helper }) => ({
    at,
    command,
    end: COMMAND_ENDS.find((e) => e === end) ?? 'ended',
    ...(isCut && { isCut }),
    ...(error !== undefined && { error }),
    ...(helper !== undefined && { helper })
  })),
  left: c.left,
  ways: c.ways.map(({ name, gist, isLate, con }) => ({ name, gist, ...(isLate && { isLate }), ...(con !== undefined && { con }) })),
  ...(c.noneTaken && { noneTaken: true }),
  ideas: c.ideas.map(({ name, what }) => ({ name, what })),
  ...(c.leftOut && { leftOut: true }),
  ...(c.summary !== undefined && { summary: c.summary }),
  ...(c.summaryChars !== undefined && { summaryChars: c.summaryChars })
})
