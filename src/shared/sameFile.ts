// Two tickets at work that change the same file: what main and the window know alike of it.
import * as z from 'zod'

/** `same`: git could not put the two changes together by itself. `other`: it could. */
export const LINES = ['same', 'other'] as const
export type Lines = (typeof LINES)[number]

/** One file that both change. Without `lines` nobody could tell whether they change the same ones. */
export interface SharedFile {
  path: string
  lines?: Lines
  /** The user has put the line about it away. */
  isAway?: true
}
/** Another ticket at work in the same repo, with the files that it changes too: those on the same lines first. */
export interface OtherTicket {
  ticketId: string
  key: string
  files: SharedFile[]
}
/** What is known of one ticket. Without others there is nothing to say. */
export interface SameFile {
  ticketId: string
  others: OtherTicket[]
}

/** What the user has put away, as it was then. */
export interface PutAway {
  ticketId: string
  path: string
  lines?: Lines | undefined
}
const putAway: z.ZodType<PutAway> = z.looseObject({ ticketId: z.string(), path: z.string(), lines: z.enum(LINES).optional().catch(undefined) })
export const putAwaySchema: z.ZodType<{ away: PutAway[] }> = z.looseObject({ away: z.array(putAway) })

/** So many files are put away at one press, and so many are kept at all: more than two real changes have in common, or the line could not be put away. */
export const MAX_SHOWN = 20_000

/** What was put away comes back only as something else: another file, another ticket, or by now on the same lines. */
export const isPutAway = (away: readonly PutAway[], { ticketId, path, lines }: PutAway): boolean =>
  away.some((a) => a.ticketId === ticketId && a.path === path && (a.lines === 'same' || lines !== 'same'))

const RANK = { same: 0, unknown: 1, other: 2 } as const
const rank = ({ lines }: SharedFile): number => RANK[lines ?? 'unknown']
/** What asks most for a look comes first: what was not put away, and then the same lines. */
const byNeed = (a: SharedFile, b: SharedFile): number => Number(a.isAway ?? false) - Number(b.isAway ?? false) || rank(a) - rank(b) || (a.path < b.path ? -1 : 1)

export function inOrder(others: readonly OtherTicket[]): OtherTicket[] {
  const sorted = others.filter((o) => o.files.length > 0).map((o) => ({ ...o, files: o.files.toSorted(byNeed) }))
  return sorted.sort((a, b) => byNeed(a.files[0]!, b.files[0]!) || (a.key < b.key ? -1 : 1))
}

/** Something of it was not put away. */
export const isTold = ({ others }: SameFile): boolean => others.some((o) => o.files.some((f) => !f.isAway))

/** ", on the same lines", or nothing when nobody could tell. */
export const linesWords = (lines: Lines | undefined): string => (lines === undefined ? '' : lines === 'same' ? ', on the same lines' : ', on other lines')
