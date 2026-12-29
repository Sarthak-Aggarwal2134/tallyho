// "What people get": for about twelve situations of a change, what is kept, sent back and shown in each (docs/architecture/people.md). Claude reads the code for
// it in a run of its own (src/main/people/), and the app checks and keeps the answer. What stands here is only worked out from the fields of a row, for main and
// the windows alike: where a row holds, in which order the rows stand, and the draft for Claude.
import { quotedLines, showUnseenLine, showUnseenName, withoutMentions } from './sanitize'

/** What is stored afterwards, what the service gives back to whoever called, and what one surface draws. Never mixed, and with the same names in every row. */
export const LAYERS = ['kept', 'sent', 'shown'] as const
export type LayerName = (typeof LAYERS)[number]
export const LAYER_NAME: Record<LayerName, string> = { kept: 'Kept', sent: 'Sent back', shown: 'Shown' }

export const SURFACE_KINDS = ['page', 'interface', 'message', 'file'] as const
export type SurfaceKind = (typeof SURFACE_KINDS)[number]
export const WHOSE = ['product', 'tests', 'unknown'] as const
export type Whose = (typeof WHOSE)[number]

/** One receiving end that the change reaches. */
export interface Surface {
  name: string
  kind: SurfaceKind
  whose: Whose
  /** Its files that are in the ticket's folder. */
  files: string[]
  /** What in the repo told Claude whose it is. */
  saysSo?: string
  /** The user said whose it is, and that counts. */
  isSaid?: true
}

/** Why a layer was not read: what lies there. */
export const LIES = ['another repo', 'another service', 'a library', 'not found'] as const
export type Lies = (typeof LIES)[number]
export interface PeoplePlace {
  file: string
  line?: number
  /** Of what stands there, by Claude's word. */
  name?: string
}
/** `place`: absent when what Claude named is not there. `surface`: only of what is shown, by its name. */
export type Layer = { is: 'read'; says: string; place?: PeoplePlace; surface?: string } | { is: 'not read'; lies?: Lies }
export type Layers = Record<LayerName, Layer>

export const MARKS = ['right', 'not so', 'not clear'] as const
export type Mark = (typeof MARKS)[number]

/** One person or program that does one thing, and what they get. No text of it is ever cut. */
export interface PeopleRow extends Layers {
  id: number
  /** When its code was read: with the list, or by a later look. */
  readAt: number
  situation: string
  example: { in?: string; out?: string }
  why?: string
  /** Words that nobody outside knows, each with its meaning. */
  terms: Array<{ word: string; means: string }>
  /** Words that Claude quotes. `isThere`: they stand so in the code. Absent: nobody could look. */
  quoted: Array<{ words: string; isThere?: boolean }>
  /** Claude's own word on it. */
  since?: 'this change' | 'before it'
  /** One of its places is in lines that git says this change touched. */
  isOfChange?: true
  /** What it said before it was looked at again, when that was something else. */
  then?: Layers
  /** It was looked at again, and Claude gave the same words. */
  isSame?: true
  /** The user's. It holds only while the row says the same. */
  mark?: { is: Mark; at: number }
  /** When its draft was put into the terminal. */
  toldAt?: number
}

export interface PeopleReading {
  readAt: number
  /** Nobody at a receiving end would notice the change: why, in one sentence. Then there is no row. */
  nothing?: string
  surfaces: Surface[]
  rows: PeopleRow[]
  /** So many were not clear enough to be shown. */
  unclear: number
  /** Changed files that Claude was not given, as there was no room. */
  noRoom: string[]
  /** Documents and lock files, which are left out. */
  leftOut: string[]
  /** The last look again: at so many rows, and so many of them that Claude did not follow. */
  look?: { at: number; rows: number; missed: number }
}

export interface PeopleState {
  /** The rows in the order in which they stand. */
  now: PeopleReading | null
  /** The list before the last whole press, with its marks. */
  earlier?: PeopleReading
  /** A file is there that cannot be read. It stays as it is. */
  isUnreadable?: true
  /** Not all of it was read from the code as it is now. Absent when nobody can tell. */
  isOld?: boolean
  /**
   * Of an old one, rows by their id. `touched`: read from files that have changed since. `ask`: those, and the ones that Claude was told of. `before`: read from another
   * code than that of now, whatever their files say: Claude can have left out a file that a row hangs on.
   */
  again?: { touched: number[]; ask: number[]; before: number[] }
  /** `again`: it looks again at so many rows. */
  run?: { startedAt: number; doing?: string; again?: number }
  /** Why the last press gave nothing. It goes with the next one. */
  failure?: string
  /** It is old, and nothing is changed on the ticket any more: `cannot` says that. */
  isTakenBack?: true
  /** Why nothing can be followed now. */
  cannot?: string
}

/** Which row, as it was shown: another window may have made another list, or looked again. */
export interface RowAt {
  list: number
  row: number
  readAt: number
}
export type ToldResult = { ok: true } | { ok: false; reason: string }

export interface PeopleApi {
  read(ticketId: string): Promise<PeopleState>
  /** Uses some of the user's limit: only for a press of theirs. Resolves once it runs, or says in the state why not. */
  follow(ticketId: string): Promise<PeopleState>
  /** As `follow`, for the rows of `again.ask` alone, or for every row of the list. `list`: when the list was read that is shown. */
  again(ticketId: string, list: number, isAll: boolean): Promise<PeopleState>
  stop(ticketId: string): Promise<void>
  /** Null takes it back. */
  mark(ticketId: string, at: RowAt, mark: Mark | null): Promise<PeopleState>
  /** The user's word on a surface of the list, kept for the repo. Null takes it back. */
  whose(ticketId: string, list: number, surface: string, whose: 'product' | 'tests' | null): Promise<PeopleState>
  /** Types a draft about this row into the ticket's terminal, without Enter. */
  toClaude(ticketId: string, at: RowAt): Promise<ToldResult>
  onChanged(cb: (ticketId: string, state: PeopleState) => void): () => void
}

// ---------- Where a row holds ----------

/** By the outermost layer that was read, and never by a text of Claude's. */
export type TrueOf = { is: 'service' } | { is: Whose; kind: SurfaceKind; surface?: string; isSaid?: true }
export const outermost = (row: Layers): LayerName => (row.shown.is === 'read' ? 'shown' : row.sent.is === 'read' ? 'sent' : 'kept')

export function trueOf(row: Layers, surfaces: readonly Surface[]): TrueOf {
  if (row.shown.is !== 'read') return { is: 'service' }
  const { surface: name } = row.shown
  const its = surfaces.find((s) => s.name === name)
  return { is: its?.whose ?? 'unknown', kind: its?.kind ?? 'page', ...(name !== undefined && { surface: name }), ...(its?.isSaid && { isSaid: true as const }) }
}
/** `note`: what was not read, or is not known. */
export function trueWords(of: TrueOf): { text: string; note?: string } {
  if (of.is === 'service') return { text: 'the service, whoever calls it' }
  if (of.is === 'product') return { text: `the product's ${of.kind}` }
  if (of.is === 'tests') return { text: `the test ${of.kind} only`, note: `The product's own ${of.kind} was not read.` }
  return { text: `this ${of.kind} only`, note: 'It is not known whether your users ever see it.' }
}

/** The surface that the user is asked about next: one that a row is shown on, and of which only Claude said whose it is. A page always, anything else when Claude cannot tell. */
export const toAsk = ({ rows, surfaces }: Pick<PeopleReading, 'rows' | 'surfaces'>): Surface | undefined =>
  surfaces.find((s) => !s.isSaid && (s.kind === 'page' || s.whose === 'unknown') && rows.some((r) => r.shown.is === 'read' && r.shown.surface === s.name))

// ---------- The order ----------

/** All three layers were read. */
export const isToTheEnd = (row: Layers): boolean => LAYERS.every((l) => row[l].is === 'read')
const OF: Record<TrueOf['is'], number> = { service: 0, product: 0, unknown: 1, tests: 2 }
function weights(row: PeopleRow, surfaces: readonly Surface[]): number[] {
  const { is } = trueOf(row, surfaces)
  // Nothing but what a test page draws: below all others.
  const isOnlyThere = is === 'tests' && row.kept.is !== 'read' && row.sent.is !== 'read'
  return [isOnlyThere ? 1 : 0, row.isOfChange ? 0 : 1, OF[is], isToTheEnd(row) ? 0 : 1, row.id]
}
/** First what this change touched, then what holds for the product or the service, then what was read in all three layers. */
export function inOrder<R extends PeopleRow>(rows: readonly R[], surfaces: readonly Surface[]): R[] {
  const by = new Map(rows.map((r) => [r, weights(r, surfaces)]))
  return rows.toSorted((a, b) => {
    const [x, y] = [by.get(a)!, by.get(b)!]
    const at = x.findIndex((n, i) => n !== y[i])
    return at === -1 ? 0 : x[at]! - y[at]!
  })
}
/** The lines of a row: the outermost layer first, then the others that were read, and at last those that were not. */
export function layersOf(row: Layers): LayerName[] {
  const first = outermost(row)
  const rest = LAYERS.filter((l) => l !== first)
  return [first, ...rest.filter((l) => row[l].is === 'read'), ...rest.filter((l) => row[l].is !== 'read')]
}
// ---------- To Claude ----------

export const placeWords = ({ file, line, name }: PeoplePlace): string => `${showUnseenName(file)}${line === undefined ? '' : `, line ${line}`}${name === undefined ? '' : `, ${showUnseenLine(name)}`}`

const MAX_DRAFT_CHARS = 60_000
/** What is typed into the terminal, without Enter: the row is quoted, one line for each field, as others' words are in it. The user writes on behind it. */
export function draftFor(row: PeopleRow, surfaces: readonly Surface[]): string | { tooLong: string } {
  const line = (name: string, text: string): string => quotedLines(`${name}: ${withoutMentions(showUnseenLine(text))}`)
  const places = layersOf(row).flatMap((l) => {
    const its = row[l]
    return its.is === 'read' && its.place ? [placeWords(its.place)] : []
  })
  const { text, note } = trueWords(trueOf(row, surfaces))
  const draft = [
    'In this situation people do not get what I want. The lines behind ">" were read from the code by another Claude, and nothing was run.',
    line('Situation', row.situation),
    ...(row.example.in === undefined ? [] : [line('For example, in', row.example.in)]),
    ...(row.example.out === undefined ? [] : [line('For example, out', row.example.out)]),
    ...layersOf(row).flatMap((l) => {
      const its = row[l]
      return its.is === 'read' ? [line(l === 'shown' && its.surface !== undefined ? `Shown by ${showUnseenLine(its.surface)}` : LAYER_NAME[l], its.says)] : []
    }),
    line('True of', note === undefined ? text : `${text}. ${note}`),
    ...(places.length === 0 ? [] : [line('Read at', [...new Set(places)].join('; '))]),
    'First check in the code that this is so. If it is not, say so and change nothing.',
    'What I want instead: '
  ].join('\n')
  return draft.length > MAX_DRAFT_CHARS ? { tooLong: 'This situation is too long to go into the terminal.' } : draft
}
