// The lines of a change, as main reads them and as the window draws them: from git's own words to parts of a file. Everything in here
// was written by others: text, never HTML.
import type { ChangedFile } from './changeImpact'

/** Whose lines: those of the ticket's own work. Anything else is the address of a pull request. */
export const ON_TICKET = 'ticket'

/** More changed lines than this, or a longer line, are shown on request alone; and no more than those of `MOST` at all. */
export const LARGE = { lines: 3000, line: 2000 } as const
export const MOST = { lines: 20_000, line: 100_000 } as const

export interface DiffFile extends ChangedFile {
  /** Its name before. */
  was?: string
  /** Of a deleted one: the name it has now, under which its lines are shown. */
  isNow?: string
  /** The user ticked it: `yes`, or `older` when its lines are others by now. */
  viewed?: 'yes' | 'older'
}
export type DiffList = { kind: 'empty'; reason: 'no-worktree'; /** The ticket has a folder, but git has nothing to say of it: one sentence for the user. */ why?: string } | { kind: 'ok'; files: DiffFile[]; /** With no files: none differs from this branch. */ sameAs?: string }

/** Lines that stand together. Each begins with its sign: a space, "+" or "-". */
export interface DiffHunk {
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  /** What git says stands above it, such as the name of a function. */
  head: string
  lines: string[]
}

export type DiffBody =
  | {
      is: 'lines'
      hunks: DiffHunk[]
      /** All lines of the file as it is now, for what stands between the parts. Absent when nobody has them. */
      after?: string[]
      /** The side whose last line does not end with a line break. */
      noEnd?: 'old' | 'new' | 'both'
    }
  /** It is large: `count` changed lines, or characters in one line. Asked for as `whole` it comes. */
  | { is: 'held'; why: 'lines' | 'line'; count: number }
  /** Larger than what the app shows at all. */
  | { is: 'too-large' }
  /** `picture`: its kind, such as "PNG". The sizes are in bytes. */
  | { is: 'binary'; picture?: string; bytes?: number; bytesBefore?: number }
  /** `gone`: it is no longer among the changes. */
  | { is: 'nothing'; why: 'empty' | 'renamed' | 'rights' | 'gone' }

/** `seal`: what the lines are, for the tick "Viewed". Absent when nobody has read them. */
export type ReadBody = DiffBody & { seal?: string }

/** One file of a patch. */
export interface PatchFile {
  path: string
  was?: string
  state: ChangedFile['state']
  hunks: DiffHunk[]
  added: number
  removed: number
  isBinary?: true
  /** Its rights changed. */
  hasOtherMode?: true
  noEnd?: 'old' | 'new' | 'both'
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/
const ESCAPES: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92 }

/** A name as git writes it: in quotes, with the bytes of odd characters as numbers, when there are any. */
function unquoted(name: string): string {
  if (!name.startsWith('"') || !name.endsWith('"') || name.length < 2) return name
  const bytes: number[] = []
  const inner = name.slice(1, -1)
  for (let i = 0; i < inner.length; i++) {
    if (inner[i] !== '\\') {
      const char = String.fromCodePoint(inner.codePointAt(i)!)
      bytes.push(...new TextEncoder().encode(char))
      i += char.length - 1
      continue
    }
    const octal = /^[0-3][0-7]{2}/.exec(inner.slice(i + 1))?.[0]
    if (octal) bytes.push(parseInt(octal, 8))
    else bytes.push(ESCAPES[inner[i + 1] ?? ''] ?? 63)
    i += octal ? 3 : 1
  }
  return new TextDecoder().decode(new Uint8Array(bytes))
}
/** Behind "--- " and "+++ ". A name with a space in it has a tab behind it. */
const sideName = (raw: string): string | undefined => {
  const name = unquoted(raw.replace(/\t$/, ''))
  return name === '/dev/null' ? undefined : name.replace(/^[ab]\//, '')
}
/** "a/x b/x", for a file without lines: both names are the same there. */
function bothName(rest: string): string {
  if (rest.startsWith('"')) return unquoted(/^"(?:[^"\\]|\\.)*"/.exec(rest)?.[0] ?? rest).replace(/^a\//, '')
  return rest.slice(2, (rest.length - 1) / 2)
}

/** What `git diff` or a pull request says, by file. Each part has as many lines as its head says, so no line can pass for the head of something. */
export function parsePatch(text: string): PatchFile[] {
  const files: PatchFile[] = []
  const rows = text.split('\n')
  let file: PatchFile | undefined
  /** The new one is a link: it has no line break at its end, and nobody has to hear of it. */
  const links = new Set<PatchFile>()
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!
    if (row.startsWith('diff --git ')) {
      files.push((file = { path: bothName(row.slice(11)), state: 'changed', hunks: [], added: 0, removed: 0 }))
      continue
    }
    if (!file) continue
    const [, oldStart, oldLines = '1', newStart, newLines = '1', head = ''] = HUNK.exec(row) ?? []
    if (oldStart !== undefined && newStart !== undefined) {
      const hunk: DiffHunk = { oldStart: Number(oldStart), oldLines: Number(oldLines), newStart: Number(newStart), newLines: Number(newLines), head, lines: [] }
      let [olds, news] = [hunk.oldLines, hunk.newLines]
      const isNote = (at: number): boolean => rows[at]?.startsWith('\\') === true
      while ((olds > 0 || news > 0 || isNote(i + 1)) && i + 1 < rows.length) {
        const line = rows[++i]!
        // An empty one is a line that is the same, by one of git's settings.
        const sign = line === '' ? ' ' : line[0]!
        if (sign === '\\') {
          const last = hunk.lines.at(-1)?.[0]
          const side = last === '-' ? 'old' : last === '+' ? 'new' : 'both'
          file.noEnd = file.noEnd !== undefined && file.noEnd !== side ? 'both' : side
          continue
        }
        if (sign !== '+' && sign !== '-' && sign !== ' ') break
        if (sign !== '+') olds--
        if (sign !== '-') news--
        if (sign === '+') file.added++
        if (sign === '-') file.removed++
        hunk.lines.push(line === '' ? ' ' : line)
      }
      file.hunks.push(hunk)
    } else if (row.startsWith('new file mode ')) {
      file.state = 'new'
      if (row.endsWith(' 120000')) links.add(file)
    }
    else if (row.startsWith('deleted file mode ')) file.state = 'deleted'
    else if (row.startsWith('old mode ')) file.hasOtherMode = true
    else if (row.startsWith('rename from ') || row.startsWith('copy from ')) file.was = unquoted(row.slice(row.indexOf('from ') + 5))
    else if (row.startsWith('rename to ') || row.startsWith('copy to ')) file.path = unquoted(row.slice(row.indexOf('to ') + 3))
    else if (row.startsWith('--- ')) file.path = sideName(row.slice(4)) ?? file.path
    else if (row.startsWith('+++ ')) file.path = sideName(row.slice(4)) ?? file.path
    else if (row.startsWith('Binary files ') || row === 'GIT binary patch') file.isBinary = true
  }
  return files.reduce<PatchFile[]>((all, f) => {
    if (links.has(f)) delete f.noEnd
    const before = all.at(-1)
    if (before?.path === f.path && before.state === 'deleted' && f.state === 'new') all[all.length - 1] = asOne(before, f)
    else all.push(f)
    return all
  }, [])
}
/** Of a file that became a link, or the other way round, git says that it is deleted and that it is new. It is one file, with all of its lines before and all of now. */
function asOne(gone: PatchFile, now: PatchFile): PatchFile {
  const [a, b] = [gone.hunks[0], now.hunks[0]]
  const noEnd = gone.noEnd && now.noEnd ? 'both' : (gone.noEnd ?? now.noEnd)
  return {
    path: now.path,
    state: 'changed',
    hunks: a && b ? [{ oldStart: a.oldStart, oldLines: a.oldLines, newStart: b.newStart, newLines: b.newLines, head: '', lines: [...a.lines, ...b.lines] }] : [...gone.hunks, ...now.hunks],
    added: now.added,
    removed: gone.removed,
    ...((gone.isBinary || now.isBinary) && { isBinary: true as const }),
    ...(noEnd && { noEnd })
  }
}

/** The lines of a text; one that ends with a line break has none behind it. */
export function linesOf(text: string): string[] {
  const lines = text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  return lines
}

export const changedIn = (hunks: readonly DiffHunk[]): number => hunks.reduce((sum, h) => sum + h.lines.filter((l) => l[0] !== ' ').length, 0)
const longestIn = (hunks: readonly DiffHunk[]): number => hunks.reduce((most, h) => h.lines.reduce((m, l) => Math.max(m, l.length - 1), most), 0)

/** Whether these lines are what the parts say of the file as it is now: it can have been changed between two readings. */
export const isOf = (after: readonly string[], hunks: readonly DiffHunk[]): boolean =>
  hunks.every((h) => h.lines.filter((l) => l[0] !== '-').every((l, i) => after[h.newStart - 1 + i] === l.slice(1)))

/** Whether no line of the file is missing here: somebody has read all of it, or its one part is all of it, as of a new or a deleted file. */
export const isWhole = (hunks: readonly DiffHunk[], after?: readonly string[]): boolean =>
  after !== undefined || (hunks.length === 1 && ((hunks[0]!.oldLines === 0 && hunks[0]!.newStart === 1) || (hunks[0]!.newLines === 0 && hunks[0]!.oldStart === 1)))

/** Lines within the bounds, or what to say in their place. */
export function boundedBody(hunks: DiffHunk[], whole: boolean, more: { after?: string[] | undefined; noEnd?: 'old' | 'new' | 'both' | undefined } = {}): DiffBody {
  const [lines, line] = [changedIn(hunks), longestIn(hunks)]
  if (lines > MOST.lines || line > MOST.line) return { is: 'too-large' }
  if (!whole && lines > LARGE.lines) return { is: 'held', why: 'lines', count: lines }
  if (!whole && line > LARGE.line) return { is: 'held', why: 'line', count: line }
  return { is: 'lines', hunks, ...(more.after && isOf(more.after, hunks) && { after: more.after }), ...(more.noEnd && { noEnd: more.noEnd }) }
}

/** A new file as one part. */
export const allNew = (lines: readonly string[]): DiffHunk[] =>
  lines.length === 0 ? [] : [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: lines.length, head: '', lines: lines.map((l) => `+${l}`) }]

const PICTURES: Record<string, string> = { png: 'PNG', jpg: 'JPEG', jpeg: 'JPEG', gif: 'GIF', webp: 'WebP', ico: 'ICO', icns: 'ICNS', bmp: 'BMP', tiff: 'TIFF', heic: 'HEIC', avif: 'AVIF' }
/** What kind of picture it is by its name. */
export const pictureKind = (path: string): string | undefined => PICTURES[/\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? '']
