// The syntax tree of a file as numbers in arrays. One walk with a cursor makes it, as each question to tree-sitter crosses over to WebAssembly.
import type { Language, Parser, Tree } from 'web-tree-sitter'

/** 0 is none: it has no children, no fields and no text, so that a part that is not there can be asked like any other. */
export type NodeAt = number
export const ROOT: NodeAt = 1

let size = 1 << 16
// Used again for each file: only one is read at a time.
let [kinds, fields, starts, ends] = [new Uint16Array(size), new Uint16Array(size), new Uint32Array(size), new Uint32Array(size)]
let [firsts, nexts, parents] = [new Uint32Array(size), new Uint32Array(size), new Uint32Array(size)]

function grow(): void {
  size *= 2
  const more = <T extends Uint16Array | Uint32Array>(old: T, fresh: T): T => (fresh.set(old), fresh)
  kinds = more(kinds, new Uint16Array(size))
  fields = more(fields, new Uint16Array(size))
  starts = more(starts, new Uint32Array(size))
  ends = more(ends, new Uint32Array(size))
  firsts = more(firsts, new Uint32Array(size))
  nexts = more(nexts, new Uint32Array(size))
  parents = more(parents, new Uint32Array(size))
}

const pieces = new Map<string, string>()
const MAX_PIECES = 300_000
/**
 * The same text, once for all files. A piece of a text holds on to all of that text, so what is kept is a copy: the facts of a file stay, and
 * its text shall not.
 */
export function kept(piece: string): string {
  const known = pieces.get(piece)
  if (known !== undefined) return known
  const own = piece.length < 13 ? piece : Buffer.from(piece, 'utf8').toString('utf8')
  if (pieces.size >= MAX_PIECES) pieces.clear()
  pieces.set(own, own)
  return own
}

/** Once all files are read, nobody needs to know which texts were there. */
export const forgetKept = (): void => pieces.clear()

const named = new WeakMap<Language, boolean[]>()
/** By the number of a type: whether a rule of the grammar has it, and it is no bracket, word of the language or comment. */
function namedTypes(language: Language): boolean[] {
  const known = named.get(language)
  if (known) return known
  const list = language.types.map((type, id) => language.nodeTypeIsNamed(id) && !type.includes('comment'))
  named.set(language, list)
  return list
}

export class FlatTree {
  readonly count: number
  private readonly types: readonly string[]
  private readonly isName: readonly boolean[]
  private readonly names: ReadonlyArray<string | null>
  private readonly lineStarts: number[] = [0]
  /** The pieces that could not be read, from place to place: errors, and where the grammar put something in that is not there to get on. */
  readonly faults: ReadonlyArray<readonly [number, number]>

  /** `leftOut`: pieces that nobody read, as the rest could not be read with them. */
  constructor(tree: Tree, readonly source: string, language: Language, leftOut: ReadonlyArray<readonly [number, number]> = []) {
    this.faults = [...leftOut, ...faultsOf(tree)]
    this.types = language.types
    this.names = language.fields
    this.isName = namedTypes(language)
    for (let at = source.indexOf('\n'); at >= 0; at = source.indexOf('\n', at + 1)) this.lineStarts.push(at + 1)

    const cursor = tree.walk()
    let count = ROOT
    let parent = 0
    let before = 0
    for (let isDown = true; ; ) {
      if (isDown) {
        if (count === size) grow()
        const me = count++
        kinds[me] = cursor.nodeTypeId
        fields[me] = cursor.currentFieldId
        starts[me] = cursor.startIndex
        ends[me] = cursor.endIndex
        firsts[me] = 0
        nexts[me] = 0
        parents[me] = parent
        if (before) nexts[before] = me
        else if (parent) firsts[parent] = me
        before = me
        if (cursor.gotoFirstChild()) {
          parent = me
          before = 0
          continue
        }
      }
      if (cursor.gotoNextSibling()) {
        isDown = true
        continue
      }
      if (!cursor.gotoParent()) break
      before = parent
      parent = parents[parent]!
      isDown = false
    }
    cursor.delete()
    this.count = count
  }

  type(n: NodeAt): string {
    return this.types[kinds[n]!] ?? 'ERROR'
  }
  text(n: NodeAt): string {
    return kept(this.source.slice(starts[n], ends[n]))
  }
  start(n: NodeAt): number {
    return starts[n]!
  }
  end(n: NodeAt): number {
    return ends[n]!
  }
  parent(n: NodeAt): NodeAt {
    return parents[n]!
  }
  first(n: NodeAt): NodeAt {
    return firsts[n]!
  }
  next(n: NodeAt): NodeAt {
    return nexts[n]!
  }
  fieldOf(n: NodeAt): string | null {
    return this.names[fields[n]!] ?? null
  }
  /** The first child with this field, or 0. */
  field(n: NodeAt, name: string): NodeAt {
    for (let c = firsts[n]!; c; c = nexts[c]!) if (this.names[fields[c]!] === name) return c
    return 0
  }
  /** The first child of one of these types, or 0. */
  child(n: NodeAt, ...types: string[]): NodeAt {
    for (let c = firsts[n]!; c; c = nexts[c]!) if (types.includes(this.type(c))) return c
    return 0
  }
  children(n: NodeAt): NodeAt[] {
    const out: NodeAt[] = []
    for (let c = firsts[n]!; c; c = nexts[c]!) out.push(c)
    return out
  }
  /** Without brackets, commas, words of the language and comments. */
  named(n: NodeAt): NodeAt[] {
    const out: NodeAt[] = []
    for (let c = firsts[n]!; c; c = nexts[c]!) if (this.isNamed(c)) out.push(c)
    return out
  }
  isNamed(n: NodeAt): boolean {
    return this.isName[kinds[n]!] ?? true
  }
  /** 1-based. */
  line(at: number): number {
    let [low, high] = [0, this.lineStarts.length - 1]
    while (low < high) {
      const middle = (low + high + 1) >> 1
      if (this.lineStarts[middle]! <= at) low = middle
      else high = middle - 1
    }
    return low + 1
  }
  /** 1-based, in the characters of a JavaScript string. */
  column(at: number): number {
    return at - this.lineStarts[this.line(at) - 1]! + 1
  }
}

const MAX_BRACKETS = 1_000
const MAX_STEPS = 200
/** Brackets in brackets, or steps to the right, by the thousand: no person writes that, and a grammar can break on it for good. */
export function isTooDeep(text: string): boolean {
  let depth = 0
  const steps: number[] = []
  let indent = 0
  let isStart = true
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c === 10) {
      indent = 0
      isStart = true
    } else if (isStart && (c === 32 || c === 9)) indent++
    else if (isStart && c !== 13) {
      isStart = false
      while (steps.length > 0 && steps.at(-1)! >= indent) steps.pop()
      if (steps.push(indent) > MAX_STEPS) return true
    }
    if (c === 40 || c === 91 || c === 123) {
      if (++depth > MAX_BRACKETS) return true
    } else if ((c === 41 || c === 93 || c === 125) && depth > 0) depth--
  }
  return false
}

/** A file that takes longer than this is left out: no file that a person wrote does. */
const PARSE_LIMIT_MS = 5_000

/** Undefined when it took too long. */
export function flatten(parser: Parser, language: Language, source: string, repair?: (source: string) => string): FlatTree | undefined {
  const until = Date.now() + PARSE_LIMIT_MS
  // It goes on while this says false, whatever its type says.
  const parse = (text: string): Tree | null => {
    const tree = parser.parse(text, null, { progressCallback: (() => Date.now() > until) as () => void })
    if (!tree) parser.reset()
    return tree
  }
  let tree = parse(source)
  if (!tree) return undefined
  const left: Array<[number, number]> = []
  try {
    if (tree.rootNode.hasError) {
      let text = source
      /** Takes the other text when less of it is lost. */
      const change = (other: string, lost: number): boolean => {
        const again = other === text || other.length !== source.length ? null : parse(other)
        if (!again) return false
        const isBetter = lostIn(again) + lost < lostIn(tree!)
        const worse = isBetter ? tree! : again
        if (isBetter) [tree, text] = [again, other]
        worse.delete()
        return isBetter
      }
      if (repair) change(repair(source), 0)
      for (let i = 0; i < MAX_LEFT_OUT; i++) {
        const piece = pieceAround(tree, text)
        if (!piece || !change(text.slice(0, piece[0]) + text.slice(...piece).replace(/[^\r\n]/g, ' ') + text.slice(piece[1]), piece[1] - piece[0])) break
        left.push(piece)
      }
    }
    return new FlatTree(tree, source, language, left)
  } finally {
    tree.delete()
  }
}

const MAX_LEFT_OUT = 8

/** A text that has no end takes all that comes after it along. */
const ENDLESS = /heredoc|template|string|quot|comment/

/** Each piece that could not be read: the outermost errors, and what the grammar filled in. */
function faultsOf(tree: Tree): Array<[number, number]> {
  const faults: Array<[number, number]> = []
  if (!tree.rootNode.hasError) return faults
  const cursor = tree.walk()
  for (let isDown = true; ; ) {
    if (isDown) {
      if (cursor.nodeType === 'ERROR') faults.push([cursor.startIndex, cursor.endIndex])
      else if (cursor.nodeIsMissing) {
        let around = cursor.currentNode.parent
        let piece: [number, number] = [cursor.startIndex, cursor.startIndex]
        for (; around && ENDLESS.test(around.type); around = around.parent) piece = [around.startIndex, around.endIndex]
        if (faults.at(-1)?.[0] !== piece[0] || faults.at(-1)![1] < piece[1]) faults.push(piece)
      } else if (cursor.currentNode.hasError && cursor.gotoFirstChild()) continue
    }
    isDown = cursor.gotoNextSibling()
    if (!isDown && !cursor.gotoParent()) break
  }
  cursor.delete()
  return faults
}

/** How much of it could not be read, in characters. */
const lostIn = (tree: Tree): number => faultsOf(tree).reduce((sum, [from, to]) => sum + to - from + 1, 0)

/**
 * An open bracket can take the rest of the file along. So the piece in which it stands, from one line at the left edge to the next that
 * begins something, is left out, and the rest is read without it. Undefined when no error goes on past its piece.
 */
function pieceAround(tree: Tree, text: string): [number, number] | undefined {
  for (const [start, end] of faultsOf(tree)) {
    let from = text.lastIndexOf('\n', Math.max(0, start - 1)) + 1
    if (start === 0) from = 0
    while (from > 0 && !BEGINS.test(text[from] ?? '')) from = from < 2 ? 0 : text.lastIndexOf('\n', from - 2) + 1
    let to = text.indexOf('\n', from) + 1
    while (to > 0 && !BEGINS.test(text[to] ?? '')) to = text.indexOf('\n', to) + 1
    if (to > 0 && to < end) return [from, to]
  }
  return undefined
}
/** What a line at the left edge begins with when it is no end of what stands above. */
const BEGINS = /[\p{L}_@#$"'<]/u
