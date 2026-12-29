// Whether a place of a word is only in a comment or in a document. Told by the line alone, so roughly: in doubt it is code, as code is shown.

/** `CMakeLists.txt` and the like are no documents, and MDX holds code. */
const DOCUMENT = /(?<!CMakeLists)\.(?:md|markdown|txt|rst|adoc)$/i

interface Marks {
  line?: string
  block?: [string, string]
}
const SLASH: Marks = { line: '//', block: ['/*', '*/'] }
const HASH: Marks = { line: '#' }
const DASH: Marks = { line: '--' }
const MARKUP: Marks = { block: ['<!--', '-->'] }
const BY_ENDING: Record<string, Marks> = Object.fromEntries(
  (
    [
      [SLASH, 'ts tsx js jsx mjs cjs mts cts go java c h cc cpp hpp cs rs kt swift scala php dart proto scss less css'],
      [HASH, 'py rb sh bash zsh yaml yml toml tf hcl pl r'],
      [DASH, 'sql lua hs'],
      [MARKUP, 'html htm xml svg']
    ] as const
  ).flatMap(([marks, endings]) => endings.split(' ').map((ending) => [ending, marks]))
)

/**
 * `isInBlock`: a block comment that began above is still open. Only asked for a line that begins with a star, as `/*` can stand in a text above.
 */
export function isQuiet(file: string, line: string, word: RegExp, isInBlock: () => boolean): boolean {
  if (DOCUMENT.test(file)) return true
  const marks = BY_ENDING[file.slice(file.lastIndexOf('.') + 1).toLowerCase()]
  if (!marks) return false
  const comments = commentsIn(line, marks, marks === SLASH && /^\s*\*(?:[\s/@]|$)/.test(line) && isInBlock())
  const hits = [...line.matchAll(new RegExp(word.source, `${word.flags}g`))]
  return hits.every(({ index }) => comments.some(([from, to]) => index >= from && index < to))
}

/** Where on a line comments stand: from where to where. What is in quotes opens none. */
function commentsIn(line: string, { line: single, block }: Marks, isOpen: boolean): Array<[number, number]> {
  const found: Array<[number, number]> = []
  let at = 0
  let quote = ''
  const closeAt = (from: number): number => {
    const end = line.indexOf(block![1], from)
    return end < 0 ? line.length : end + block![1].length
  }
  if (isOpen) found.push([0, (at = closeAt(0))])
  while (at < line.length) {
    const sign = line[at]!
    if (sign === '\\') at += 2
    else if (quote !== '') {
      if (sign === quote) quote = ''
      at++
    } else if (block && line.startsWith(block[0], at)) {
      const end = closeAt(at + block[0].length)
      found.push([at, end])
      at = end
      // `#` is also a part of a name and of `${#x}`, `--` a sign of its own, and `://` an address.
    } else if (single && line.startsWith(single, at) && (single === '//' ? line[at - 1] !== ':' : at === 0 || /\s/.test(line[at - 1]!))) {
      found.push([at, line.length])
      break
    } else {
      if (sign === '"' || sign === "'" || sign === '`') quote = sign
      at++
    }
  }
  return found
}
