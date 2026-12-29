// The steps of a path as they are in the files: whether one stands where Claude says, whose it is, whether it changed, and its code for the window. What
// is not found is not there. The text of a file goes to the window that asked, and nowhere else.
import { createHash } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import type { StepCode, StepUse, StoryStep } from '@shared/board'
import type { CodeGraph, CodeNode } from '@shared/codeGraph'
import type { DiffHunk } from '@shared/diff'
import { isFileNode } from '@shared/impactGraph'
import { showUnseen } from '@shared/sanitize'
import { insideFolder, isOfGit, readCappedText } from '../untrustedFile'
import { endOf } from './ends'
import { findInPackages, isInPackages, packageFolders, type Library, type PackageFolder } from './packages'
import { createPlaceLook } from './places'
import { isTouched, wasThere } from './touched'

export type StepWhere = Parameters<typeof packageFolders>[0]
/** What git says of the change. */
export interface ChangeLook {
  /** The parts of a file that changed, none where it did not. `new`: all of it came. */
  of(file: string): Promise<readonly DiffHunk[] | 'new' | 'unknown'>
  /** The lines that went, in all files, without the spaces around them. */
  gone(): Promise<ReadonlySet<string>>
}
/** `wasThere`: before the change, by git. Absent where that does not say it, and for a library. */
export type FoundStep = Pick<StoryStep, 'name' | 'file' | 'line' | 'to' | 'print' | 'whole' | 'library' | 'isChanged' | 'isUnsure'> & { wasThere?: boolean }
/** What Claude says of a step, unread. */
export type StepLook = (said: { name: unknown; file: unknown; line: unknown; library?: unknown }) => Promise<FoundStep | undefined>

const MAX_BYTES = 5 * 1024 * 1024
const MAX_NAME = 80
/** Claude can be off by a line or two. */
const NEAR = 3
/** Since it was drawn the file can have got more lines. */
const MOVED = 300

const SIMPLE = /^[\p{L}\p{N}_$]+$/u
/** "putBack" of "Desk.putBack()": what stands in the code. */
export function wordOf(name: string): string | undefined {
  const word = name.replace(/\(.*$/s, '').split(/[.#:>]+/).at(-1)!
  return SIMPLE.test(word) ? word : undefined
}
/** What stands before it has to be in the file too, or in its name. */
function nameIn(said: string, word: string, file: string, lines: readonly string[]): string {
  const name = said.replace(/\(.*$/s, '').trim()
  const parts = name.split(/::|->|[.#:]/)
  return parts.every((p, i) => SIMPLE.test(p) && (i === parts.length - 1 || hasWord(file, p) || lines.some((l) => hasWord(l, p)))) ? name : word
}
const isPartOfName = (c: string | undefined): boolean => c !== undefined && SIMPLE.test(c)
function hasWord(line: string, word: string): boolean {
  for (let at = line.indexOf(word); at >= 0; at = line.indexOf(word, at + 1)) if (!isPartOfName(line[at - 1]) && !isPartOfName(line[at + word.length])) return true
  return false
}
/** The nearest line that is it, the one above first. */
function nearest(lines: readonly string[], line: number, far: number, isIt: (text: string) => boolean): number | undefined {
  for (let d = 0; d <= far; d++) for (const at of d === 0 ? [line] : [line - d, line + d]) if (at >= 1 && at <= lines.length && isIt(lines[at - 1]!)) return at
  return undefined
}
const lineWith = (lines: readonly string[], word: string, line: number): number | undefined => nearest(lines, line, NEAR, (text) => hasWord(text, word))
/** Of a line of code only this is kept, never its text. */
const printOf = (line: string): string => createHash('sha256').update(line.trim()).digest('hex').slice(0, 12)
const wholeOf = (lines: readonly string[], at: number, to: number): string => printOf(lines.slice(at - 1, to).join('\n'))

/** Of the user's own code, by no link out of the folder. */
async function ownText(folder: string, file: string): Promise<string | undefined> {
  const top = await realpath(folder).catch(() => undefined)
  const real = top === undefined ? undefined : await realpath(resolve(top, file)).catch(() => undefined)
  if (top === undefined || real === undefined || !insideFolder(top, real) || !insideFolder(top, resolve(top, file)) || isOfGit(relative(top, real))) return undefined
  const read = await readCappedText(real, MAX_BYTES, '')
  return read.ok ? read.text : undefined
}
const libraryText = async (path: string): Promise<string | undefined> => {
  const read = await readCappedText(path, MAX_BYTES, '')
  return read.ok ? read.text : undefined
}
const linesOf = (text: string): string[] => text.split(/\r?\n/)

export function createStepLook(where: StepWhere, change: ChangeLook): StepLook {
  const place = createPlaceLook(where.folder)
  let folders: Promise<PackageFolder[]> | undefined
  const texts = new Map<string, Promise<string[] | undefined>>()
  const once = (key: string, read: () => Promise<string | undefined>): Promise<string[] | undefined> => {
    const known = texts.get(key) ?? read().then((text) => (text === undefined ? undefined : linesOf(text)))
    texts.set(key, known)
    return known
  }

  async function fileOf(file: string, line: number, said: string | undefined): Promise<{ file: string; lines: string[] | undefined; library?: Library } | undefined> {
    const own = isInPackages(file) ? {} : await place(file, undefined)
    if (own.file !== undefined) return { file: own.file, lines: await once(`own ${own.file}`, () => ownText(where.folder, own.file!)) }
    const found = await findInPackages(await (folders ??= packageFolders(where)), file, said)
    return found && { file: found.file, lines: await once(found.path, () => libraryText(found.path)), library: found.library }
  }

  return async ({ name, file, line, library }) => {
    if (typeof name !== 'string' || name.length > MAX_NAME || typeof file !== 'string' || !Number.isSafeInteger(line)) return undefined
    const word = wordOf(name)
    if (word === undefined) return undefined
    const found = await fileOf(file, line as number, typeof library === 'string' ? library : undefined)
    const at = found?.lines && lineWith(found.lines, word, line as number)
    if (!found?.lines || at === undefined) return undefined
    const { lines } = found
    const end = endOf(lines, at, found.file)
    const its = { name: nameIn(name, word, found.file, lines), file: found.file, line: at, to: end.to, print: printOf(lines[at - 1]!), whole: wholeOf(lines, at, end.to) }
    if (found.library) return { ...its, library: found.library }
    const hunks = await change.of(found.file)
    const [isChanged, there] =
      hunks === 'new' ? [true, false] : hunks === 'unknown' ? [undefined, undefined] : [isTouched(lines, at, end, hunks), wasThere(at, hunks, (l) => hasWord(l, word))]
    // It can have come from another file, as it is.
    const was = there === false && (await change.gone()).has(lines[at - 1]!.trim()) ? undefined : there
    return { ...its, ...(isChanged && { isChanged }), ...(isChanged === undefined && { isUnsure: true as const }), ...(was !== undefined && { wasThere: was }) }
  }
}

/** Rows for one look: more would hide what matters. */
const MOST_ROWS = 44
const [HEAD, AROUND] = [3, 8]
const MAX_CHARS = 400
const MOST_USES = 8

function rowsOf(lines: readonly string[], from: number, to: number, key: StoryStep['key']): Extract<StepCode, { is: 'lines' }>['rows'] {
  const isKey = (n: number): boolean => key !== undefined && n >= key.line && n <= key.to
  const isShort = to - from < MOST_ROWS
  const shown = Array.from({ length: to - from + 1 }, (_, i) => from + i).filter((n) => isShort || (key ? n < from + HEAD || (n >= key.line - AROUND && n <= key.to + AROUND) : n < from + MOST_ROWS))
  return shown.slice(0, MOST_ROWS).map((n) => ({ at: n, text: showUnseen(lines[n - 1]!.slice(0, MAX_CHARS)), ...(isKey(n) && { isKey: true as const }) }))
}

const CALLS: ReadonlySet<string> = new Set(['calls', 'uses', 'indirect_call'])
const nameOf = (n: CodeNode): string => n.label.replace(/^\./, '').replace(/\(\)$/, '')
/** Nothing where the graph does not know the function: it can be older than that. */
function usesOf({ nodes, edges }: CodeGraph, word: string, file: string, line: number): Pick<Extract<StepCode, { is: 'lines' }>, 'usedBy' | 'uses'> {
  const its = nodes.filter((n) => n.file === file && nameOf(n) === word).toSorted((a, b) => Math.abs((a.line ?? 0) - line) - Math.abs((b.line ?? 0) - line))[0]
  if (!its) return {}
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const listed = (ids: string[]): { count: number; some: StepUse[] } | undefined => {
    const all = [...new Set(ids)].flatMap((id) => (id === its.id ? [] : (byId.get(id) ?? []))).filter((n) => n.file !== '')
    const some = all.toSorted((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : (a.line ?? 0) - (b.line ?? 0))).slice(0, MOST_USES)
    return all.length === 0 ? undefined : { count: all.length, some: some.map((n) => ({ name: isFileNode(n) ? n.label : nameOf(n), file: n.file, ...(n.line !== undefined && { line: n.line }) })) }
  }
  const calls = edges.filter((e) => CALLS.has(e.relation))
  const [usedBy, uses] = [listed(calls.filter((e) => e.target === its.id).map((e) => e.source)), listed(calls.filter((e) => e.source === its.id).map((e) => e.target))]
  return { ...(usedBy && { usedBy }), ...(uses && { uses }) }
}

/** The code of a step of a kept board. What the board names is looked up anew, by the same rules. */
export async function readStep({ name, file, line, print, whole, library, key }: StoryStep, where: StepWhere, graph?: CodeGraph): Promise<StepCode> {
  const word = wordOf(name)
  const found = library && (await findInPackages(await packageFolders(where), file, library.name, library))
  const text = library ? found && (await libraryText(found.path)) : await ownText(where.folder, file)
  if (text === undefined || word === undefined) return { is: 'unread' }
  const lines = linesOf(text)
  // The name alone would find whoever calls it, once it stands elsewhere.
  const at = nearest(lines, line, MOVED, (its) => hasWord(its, word) && printOf(its) === print) ?? lineWith(lines, word, line)
  // It can be further away, or that is somebody who calls it.
  if (at === undefined) return { is: lines.some((its) => hasWord(its, word)) ? 'unread' : 'gone' }
  const moved = at - line
  const { to } = endOf(lines, at, file)
  const isSame = whole === undefined || whole === wholeOf(lines, at, to)
  return {
    is: 'lines',
    rows: rowsOf(lines, at, to, key && isSame ? { line: key.line + moved, to: key.to + moved } : undefined),
    to,
    ...(graph && !library && usesOf(graph, word, file, at))
  }
}
