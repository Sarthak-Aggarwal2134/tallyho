// Where a function ends in its file, and whether that is sure. The marks of its language are read, so that a text, a comment, a label or a line of the
// preprocessor at the left edge ends nothing. What cannot be sure says so: from the end it follows whether the function counts as changed.

export interface End {
  /** Its last line. Where that is not sure the best guess, for what is shown and for no word on it. */
  to: number
  isSure: boolean
}

interface Language {
  /** Blocks are told by how far in they stand. */
  isByIndent?: true
  /** What begins a comment up to the end of the line. */
  line: string
  block?: true
  /** Texts that go over several lines, by what opens and closes them, the longest first. `raw`: a backslash is only itself in them. */
  long: ReadonlyArray<[open: string, close: string, raw?: 'raw']>
  /** `'` is around one letter only, and can stand alone. */
  hasLetters?: true
  /** Lines that begin with "#" are for the compiler. */
  hasDirectives?: true
  /** A text in backticks has code in it, and a "/" can begin a pattern. */
  isScript?: true
}
const C: Language = { line: '//', block: true, hasLetters: true, hasDirectives: true, long: [['R"(', ')"', 'raw']] }
const LANGUAGES: ReadonlyArray<[file: RegExp, language: Language]> = [
  [/\.pyi?$/i, { isByIndent: true, line: '#', long: [['"""', '"""'], ["'''", "'''"]] }],
  [/\.[cm]?[jt]sx?$/i, { line: '//', block: true, long: [], isScript: true }],
  [/\.go$/i, { line: '//', block: true, hasLetters: true, long: [['`', '`', 'raw']] }],
  [/\.(java|kts?|scala|groovy|gradle)$/i, { line: '//', block: true, hasLetters: true, long: [['"""', '"""']] }],
  [/\.cs$/i, { ...C, long: [['"""', '"""', 'raw'], ['$@"', '"', 'raw'], ['@$"', '"', 'raw'], ['@"', '"', 'raw']] }],
  [/\.rs$/i, { line: '//', block: true, hasLetters: true, long: [['r##"', '"##', 'raw'], ['r#"', '"#', 'raw'], ['"', '"']] }],
  [/\.(c|h|cc|cxx|[ch]pp|hh|m|mm)$/i, C],
  [/\.swift$/i, { line: '//', block: true, hasLetters: true, hasDirectives: true, long: [['"""', '"""']] }],
  [/\.dart$/i, { line: '//', block: true, long: [['"""', '"""'], ["'''", "'''"]] }]
]
const languageOf = (file: string): Language | undefined => LANGUAGES.find(([its]) => its.test(file))?.[1]

export const indentOf = (line: string): number => /^\s*/.exec(line)![0].replace(/\t/g, '    ').length
export const isBlank = (line: string): boolean => line.trim() === ''

/** So far the guess looks. */
const LONGEST = 600
/** Before the next line that stands as far out and closes nothing. */
function guessed(lines: readonly string[], at: number): number {
  const its = indentOf(lines[at - 1] ?? '')
  let end = at
  for (let n = at + 1; n <= Math.min(lines.length, at + LONGEST); n++) {
    const line = lines[n - 1]!
    if (isBlank(line)) continue
    if (indentOf(line) <= its) {
      const [closes, opens] = [/^\s*[)\]}]/.test(line), /[({[:]\s*$/.test(line)]
      // A brace on a line of its own opens it.
      if (!closes && !(n === at + 1 && line.trim() === '{')) break
      end = n
      if (closes && !opens) break
      continue
    }
    end = n
  }
  return end
}

const CLOSER: Record<string, string> = { '(': ')', '[': ']', '{': '}' }
const LETTER = /'(?:\\[^']{1,10}|[^\\'])'/y
const TEXT = { "'": /'(?:\\.|[^'\\])*'/y, '"': /"(?:\\.|[^"\\])*"/y }
const PATTERN = /\/(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\[])+\/[a-z]*/y
/** What can stand before a pattern: behind a value a "/" divides. */
const BEFORE_PATTERN = /(?:^|[(,=:[!&|?{;+*%~^-]|\b(?:return|typeof|case|in|of|do|else|void|delete|throw|new|await|yield))\s*$/

/** Reads one line after the other, and knows what is open behind each. */
function reader(language: Language): { read(line: string): 'fits' | 'closes more' | 'does not fit'; isOpen(): boolean; isIn(): 'comment' | 'text' | undefined } {
  /** What closes each bracket that is open. A text in backticks is one of them, as it can have code in it. */
  const open: string[] = []
  let text: { close: string; isRaw: boolean; isComment?: true } | undefined
  let goesOn = false
  const has = (its: RegExp, line: string, at: number): number => {
    its.lastIndex = at
    return its.test(line) ? its.lastIndex : at
  }
  return {
    isOpen: () => open.length > 0 || goesOn || (text !== undefined && !text.isComment),
    isIn: () => (text ? (text.isComment ? 'comment' : 'text') : open.at(-1) === '`' ? 'text' : undefined),
    read(line) {
      goesOn = false
      if (!text && language.hasDirectives && /^\s*#/.test(line)) return 'fits'
      let how: 'fits' | 'closes more' = 'fits'
      for (let i = 0; i < line.length; ) {
        const c = line[i]!
        if (text) {
          if (c === '\\' && !text.isRaw) i += 2
          else if (line.startsWith(text.close, i)) {
            i += text.close.length
            text = undefined
          } else i++
          continue
        }
        if (open.at(-1) === '`') {
          if (c === '\\') i += 2
          else {
            const isCode = line.startsWith('${', i)
            if (c === '`') open.pop()
            else if (isCode) open.push('}')
            i += isCode ? 2 : 1
          }
          continue
        }
        if (line.startsWith(language.line, i)) break
        if (language.block && line.startsWith('/*', i)) {
          text = { close: '*/', isRaw: true, isComment: true }
          i += 2
          continue
        }
        const long = language.long.find(([start]) => line.startsWith(start, i))
        if (long) {
          text = { close: long[1], isRaw: long[2] === 'raw' }
          i += long[0].length
          continue
        }
        if (language.isScript && c === '`') open.push('`')
        // One that does not end on its line is only a sign, as in "Don't" on a page of React.
        const behind = c === "'" || c === '"' ? has(c === "'" && language.hasLetters ? LETTER : TEXT[c], line, i) : c === '/' && language.isScript && BEFORE_PATTERN.test(line.slice(0, i)) ? has(PATTERN, line, i) : i
        if (behind > i) {
          i = behind
          continue
        }
        if (CLOSER[c]) open.push(CLOSER[c])
        else if (c === ')' || c === ']' || c === '}') {
          if (open.length === 0) how = 'closes more'
          else if (open.pop() !== c) return 'does not fit'
        }
        i++
      }
      goesOn = language.isByIndent === true && line.endsWith('\\')
      return how
    }
  }
}

const LABEL = /^\s*\w+:\s*(?:\/\/.*)?$/
const CLOSED = /\}[;,)\s]*$/

/** `at`: the line with its name. */
export function endOf(lines: readonly string[], at: number, file: string): End {
  const doubt = (): End => ({ to: guessed(lines, at), isSure: false })
  const language = languageOf(file)
  if (!language) return doubt()
  const { read, isOpen, isIn } = reader(language)
  const its = indentOf(lines[at - 1] ?? '')
  let end = at
  /** Its last line has to stand as far in as the first, where it closes something: two ways to the same end. */
  const found = (): End => (language.isByIndent || end === at || !/^\s*[)\]}]/.test(lines[end - 1]!) || indentOf(lines[end - 1]!) === its ? { to: end, isSure: true } : doubt())
  for (let n = at; n <= lines.length; n++) {
    const line = lines[n - 1]!
    const inside = isIn()
    if (n > at && !inside && isBlank(line)) continue
    const isQuiet = inside ? inside === 'comment' : (line.trimStart().startsWith(language.line) || (language.block === true && /^\s*\/\*/.test(line)) || (language.hasDirectives === true && /^\s*#/.test(line)))
    if (n > at && !inside && !isQuiet) {
      const isOut = indentOf(line) <= its
      if (!isOpen()) {
        const opensIt = !language.isByIndent && line.trimStart().startsWith('{') && !CLOSED.test(lines[end - 1]!)
        if (isOut && !opensIt) return found()
        // A block is closed, and more of it comes further in: nobody knows what that is.
        if (!isOut && !language.isByIndent && CLOSED.test(lines[end - 1]!)) return doubt()
      } else if (!language.isByIndent && isOut && !/^\s*[)\]}{]/.test(line) && !LABEL.test(line)) return doubt()
    }
    const wasOpen = isOpen()
    const how = read(line)
    if (how === 'does not fit') return doubt()
    // It stands in brackets that began before it.
    if (how === 'closes more' && n > at) return wasOpen ? { to: n, isSure: true } : found()
    // A comment that stands further in belongs to it, where that alone tells.
    if (!isQuiet || wasOpen || (language.isByIndent && indentOf(line) > its)) end = n
  }
  return isOpen() || isIn() ? doubt() : found()
}
