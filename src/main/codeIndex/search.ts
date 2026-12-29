// Where a word stands, in the files as they are now: what no link explains is counted and said, so that no use goes without a word.
import { type CodeIndex, type Definition, explained, isIn, isLinked, lastPart, nearTo, type Search, type Unread, type UnreadReason, type Users } from '@shared/codeIndex'
import { utf8Of } from './decode'
import { ENDS, otherWays, plainly, STARTS } from './perhaps'
import { isQuiet } from './quiet'

/** So many places are shown when no link leads to a definition, and so many beside the uses of one; all are counted. */
const MAX_PLACES = 20
const MAX_BESIDE = 5
/** A larger file is only looked through for the name as it is. */
const MAX_LOOKED_TWICE = 4_000_000

/** Which bytes are a letter, a digit or `_` of ASCII. */
const WORD = Uint8Array.from({ length: 256 }, (_, code) => (/\w/.test(String.fromCharCode(code)) && code < 128 ? 1 : 0))

/** What stands in a file, or why nobody can say. Undefined for one that is gone, or that needs no look: a link to another file of the repo. */
export type ReadWhole = (path: string) => Uint8Array | { why: UnreadReason } | undefined

export interface Folder {
  files: readonly string[]
  read: ReadWhole
  /** Of a word: false for each file that it is certainly not in, which is not opened then. */
  mayHave?(word: string): (path: string) => boolean
  words?: InWords
}

/**
 * For an answer in words: only places of this folder are given (`''`: of all), all are counted and those of it apart, and a place in a comment or
 * a document is counted as such and not given.
 */
export interface InWords {
  within: string
}

export function searchFor(index: CodeIndex, own: Definition, users: Users, { files, read, mayHave, words: asWords }: Folder): Search {
  const within = asWords?.within ?? ''
  const name = lastPart(own.name)
  const word = Buffer.from(name, 'utf8')
  const exact = new RegExp(STARTS + plainly(name) + ENDS, 'u')
  const known = explained(index, own, users)
  const near = nearTo(index, own.file)
  const most = isLinked(users) ? MAX_BESIDE : MAX_PLACES
  /** The unexplained ones, by how near they are. */
  const open: Search['places'][] = [[], [], [], []]
  const others: Search['places'] = []
  const unread: Unread[] = []
  const inFiles = new Set<string>()
  const isThere = mayHave?.(name)
  const inner = { total: 0, open: 0 }
  const innerFiles = new Set<string>()
  let [count, total, isOpen, quiet] = [0, 0, 0, 0]
  for (const file of files) {
    if (isThere && !isThere(file)) {
      count++
      continue
    }
    const bytes = read(file)
    if (!bytes) continue
    if ('why' in bytes) {
      unread.push({ file, why: bytes.why })
      continue
    }
    count++
    const text = bufferOf(bytes)
    let line = 1
    let starts: Uint32Array | undefined
    for (let at = text.indexOf(word); at >= 0; ) {
      // Most hits of a short name lie within another word: seen by the letters beside it, before the line is read.
      if ((WORD[text[at - 1] ?? 0] === 1 && text[at - 2] !== 92) || WORD[text[at + word.length] ?? 0] === 1) {
        at = text.indexOf(word, at + 1)
        continue
      }
      starts ??= startsOf(bytes)
      while (line < starts.length && starts[line]! <= at) line++
      const from = starts[line - 1]!
      const end = text.indexOf(10, at)
      const isOf = known.get(`${file}:${line}`)
      // What is said already is no other place.
      const said = isOf === '' || (file === own.file && line === own.line) ? '' : text.toString('utf8', from, end < 0 ? text.length : end)
      if (exact.test(said)) {
        total++
        inFiles.add(file)
        if (isOf === undefined) isOpen++
        const list = isOf === undefined ? open[near(file)]! : others
        const isInside = isIn(file, within)
        if (isInside) {
          inner.total++
          innerFiles.add(file)
          if (isOf === undefined) inner.open++
        }
        // One that says little is counted, and takes the room of none.
        const isLittle = asWords && isInside && isOf === undefined && isQuiet(file, said, exact, () => text.lastIndexOf('/*', from) > text.lastIndexOf('*/', from))
        if (isLittle) quiet++
        if (isInside && !isLittle && list.length < most) list.push({ file, line, ...(isOf !== undefined && { isOf }) })
      }
      at = end < 0 ? -1 : text.indexOf(word, end)
    }
  }
  const places = [...open.flat(), ...(isLinked(users) ? [] : others)].slice(0, most)
  const perhaps = total === 0 && !isLinked(users) ? perhapsIn(name, own, { files, read, ...(mayHave && { mayHave }) }, near) : []
  return { name, files: count, places, total, open: isOpen, inFiles: inFiles.size, ...(quiet > 0 && { quiet }), ...(within !== '' && { within: { ...inner, inFiles: innerFiles.size } }), unread, ...(perhaps.length > 0 && { perhaps }) }
}

/** Where each line begins. Known for as long as somebody holds these bytes (`Indexer.searched`). */
function startsOf(bytes: Uint8Array): Uint32Array {
  const known = lineStarts.get(bytes)
  if (known) return known
  const text = bufferOf(bytes)
  const all = [0]
  for (let i = 0; i < text.length; i++) if (text[i] === 10) all.push(i + 1)
  const own = Uint32Array.from(all)
  lineStarts.set(bytes, own)
  return own
}
const lineStarts = new WeakMap<Uint8Array, Uint32Array>()

/** The nearest few of each kind. */
function perhapsIn(name: string, own: Definition, { files, read, mayHave }: Folder, near: (file: string) => number): NonNullable<Search['perhaps']> {
  const ways = otherWays(name)
  const isThere = mayHave && ways.words.map(mayHave)
  const found: Array<NonNullable<Search['perhaps']>[number] & { near: number }> = []
  for (const file of files) {
    if (isThere && !isThere.some((has) => has(file))) continue
    const bytes = read(file)
    if (!bytes || 'why' in bytes || bytes.length > MAX_LOOKED_TWICE) continue
    const text = bufferOf(bytes).toString('utf8')
    const lines = new Set<string>()
    for (const { at, how } of ways.placesIn(text)) {
      let line = 1
      for (let next = text.indexOf('\n'); next >= 0 && next < at; next = text.indexOf('\n', next + 1)) line++
      if ((file === own.file && line === own.line) || lines.has(`${how} ${line}`)) continue
      lines.add(`${how} ${line}`)
      found.push({ file, line, how, near: near(file) })
      if (lines.size === MAX_PLACES) break
    }
  }
  found.sort((a, b) => a.near - b.near)
  return (['parts', 'writing'] as const).flatMap((how) => found.filter((f) => f.how === how).slice(0, MAX_BESIDE).map(({ file, line }) => ({ file, line, how })))
}

function bufferOf(bytes: Uint8Array): Buffer {
  const own = utf8Of(bytes)
  return Buffer.from(own.buffer, own.byteOffset, own.byteLength)
}
