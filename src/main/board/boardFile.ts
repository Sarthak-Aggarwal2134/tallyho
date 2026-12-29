// The last board of a ticket, in its folder. One that cannot be read is never written over: the next one goes into a file beside it.
import { join } from 'node:path'
import * as z from 'zod'
import { BOARD_KINDS, STEP_MARKS, type Drawn } from '@shared/board'
import { ticketDir } from '../paths'
import { readJson } from '../plans/planFiles'
import { createSaver, UnreadableFileError, writeAtomic } from '../store/files'

/** The first that can be read, or is not there yet, is the one. */
const NAMES = ['board.json', ...Array.from({ length: 8 }, (_, i) => `board-${i + 2}.json`)]

/** A field that a newer version writes in another form counts as left out. */
const maybe = <S extends z.ZodType>(schema: S) => schema.optional().catch(undefined)
const word = maybe(z.string())
const place = { file: word, line: maybe(z.number().int().positive()) }
const kind = z.enum(BOARD_KINDS).catch('service')
const value = z.object({ name: z.string(), type: word, before: word, now: word, fails: maybe(z.literal(true)) })
const step = z.object({ text: z.string(), mark: maybe(z.enum(['new', 'fails'])), ...place })
const neighbour = z.object({ name: z.string(), does: word, kind, mark: maybe(z.enum(['new', 'gone'])), how: word, howBefore: word, in: z.array(value), out: z.array(value), sample: maybe(z.enum(['test', 'code', 'made-up'])), wrong: z.array(z.string()), ...place })
/** Of a story each part is read by itself: one that a newer version has written in another form is left out, and the rest stays. */
const [how, numbers] = [maybe(z.enum(['good', 'bad'])), maybe(z.array(z.number().int().min(0)))]
const box = { who: word, text: z.string(), key: word, real: word, note: word, keeps: numbers, drops: numbers, ...place }
const end = maybe(z.object({ ...box, is: how }))
const test = maybe(z.union([z.literal('none'), z.object(place)]))
const [line, count] = [z.number().int().positive(), z.number().int().min(0)]
const pathStep = z.object({
  name: z.string(),
  file: z.string(),
  line,
  to: maybe(line),
  print: word,
  whole: word,
  library: maybe(z.object({ name: z.string(), version: word })),
  as: word,
  isChanged: maybe(z.literal(true)),
  isUnsure: maybe(z.literal(true)),
  before: z.enum(STEP_MARKS),
  now: z.enum(STEP_MARKS),
  says: word,
  was: word,
  is: word,
  key: maybe(z.object({ line, to: line })),
  passed: maybe(line)
})
const path = z.object({ steps: z.array(pathStep).min(2), caught: maybe(count), tested: maybe(z.object({ from: maybe(count), to: maybe(count), says: word })) })
const story = z.object({
  kind: maybe(z.enum(['new', 'faster'])),
  start: z.object({ ...box, chips: z.array(z.object({ text: z.string(), real: word })) }),
  before: maybe(z.object(box)),
  now: z.object(box),
  columns: z.array(z.object({ who: z.string(), verb: word, before: end, now: end })),
  size: maybe(z.object({ text: z.string(), key: word, more: word, moreKey: word, from: z.string() })),
  measure: maybe(z.union([z.literal('none'), z.object({ what: z.string(), unit: z.string(), before: z.number(), now: z.number(), how: z.string(), by: z.string() })])),
  risk: maybe(z.union([z.literal('none'), z.object({ text: z.string(), example: word, test, ...place })])),
  other: maybe(z.object({ when: z.string(), text: z.string() })),
  stays: word,
  whyHere: word,
  explains: z.array(z.object({ file: z.string(), line: z.number().int().positive(), text: z.string(), print: word })),
  know: maybe(z.object({ text: z.string(), by: maybe(z.enum(['author', 'code'])) })),
  tests: z.array(z.object({ says: z.string(), ...place })),
  path: maybe(path),
  isPathLost: maybe(z.literal(true))
})
const service = z.object({
  name: z.string(),
  does: word,
  situation: word,
  kind,
  before: z.array(step),
  now: z.array(step),
  facts: z.array(value),
  calledBy: z.array(neighbour),
  calls: z.array(neighbour),
  story: maybe(story),
  ...place
})
const board = z.object({ headline: z.string(), services: z.array(service).min(1), cases: z.array(z.object({ when: z.string(), before: word, now: word, note: word, was: how, is: how, isRisk: maybe(z.literal(true)), often: word, test })), casesOf: word, oftenIn: word, watch: word })
const drawnSchema: z.ZodType<Drawn> = z.discriminatedUnion('kind', [z.object({ kind: z.literal('board'), board }), z.object({ kind: z.literal('nothing'), why: z.string() })])
const fileSchema = z.looseObject({ drawnAt: z.number(), tree: word, drawn: drawnSchema })

export interface KeptFile {
  drawnAt: number
  /** The code that it was drawn from (testing/fingerprint.ts). Absent when nobody could tell. */
  tree?: string
  drawn: Drawn
}

export interface BoardFile {
  readonly kept: KeptFile | undefined
  /** A file is there that cannot be used, and nothing was drawn since. */
  readonly isUnreadable: boolean
  /** From here on it is the one that is kept, also when it cannot be written. */
  save(next: KeptFile): Promise<void>
}

/** Rejects with an UnreadableFileError when there is no file that could be written either. */
export async function openBoardFile(root: string, ticketId: string): Promise<BoardFile> {
  for (const [at, name] of NAMES.entries()) {
    let read: z.output<typeof fileSchema> | undefined
    try {
      read = await readJson(root, ticketId, name, fileSchema)
    } catch (err) {
      if (err instanceof UnreadableFileError && at < NAMES.length - 1) continue
      throw err
    }
    let kept: KeptFile | undefined = read && { drawnAt: read.drawnAt, ...(read.tree !== undefined && { tree: read.tree }), drawn: read.drawn }
    const save = createSaver(() => writeAtomic(join(ticketDir(root, ticketId), name), { ...read, tree: undefined, ...kept }))
    return {
      get kept() {
        return kept
      },
      get isUnreadable() {
        return at > 0 && kept === undefined
      },
      save(next) {
        kept = next
        return save()
      }
    }
  }
  throw new Error('There is always a last name')
}
