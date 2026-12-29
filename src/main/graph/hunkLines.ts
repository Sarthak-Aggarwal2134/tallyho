// What one changed line says of where it stands, by its own words: git shows no more of a file than the lines that changed. Of a line
// that could be more than one thing, it says so. The languages are told apart by the name of the file.

const IS_PYTHON = /\.pyi?$/
const IS_SCRIPT = /\.[cm]?[jt]sx?$/
/** Here a function needs a word of its own, `name(...)` is a call, and a class can have any line that a function has. */
const NEEDS_DEF = /\.(?:pyi?|rb)$/
/** Here a method names its type, so that `Client(` without one is a constructor. */
const NAMES_TYPES = /\.(?:java|kts?|cs|scala|cpp|cc|cxx|hpp|hh?)$/

/** Longer than any first line of a method. */
const MAX_LINE = 300

/** What only closes something. It says nothing of where the change stands. */
const CLOSES = /^(?:(?:[)\]}{;,\s]|end\b)+|\*(?:[\s/].*)?)$/
/** Nor does a comment, unless it stands at the left edge: beside a field it would look like one. `#count` is a field. */
const COMMENT = /^(?:\/[/*]|#(?=[\s#]|$))/
export const isSilent = (text: string, indent: number): boolean => CLOSES.test(text) || (indent > 0 && COMMENT.test(text))

const GOES_ON = /^(?:[)\]}{]|end\b(?!\s*[?!]?[:=(]))/
/** One step in, where a class has its fields and methods: what can be neither, and so belongs to what stands above it. */
const GOES_ON_INSIDE = /^(?:[|&.?:+\-'"`\d]|(?:extends|implements|throws|if|for|while|switch|do|try|return|throw|await|yield)(?:\s|;|$))/
/** `go(x)`, `useIt(() => {` or `const it = 1`: in a class of these languages nothing can be called or declared. */
const CALL = /^[\w$.]+(?:<[^(]*>)?\((?:.*\);?|.*=>\s*\{?)$/
const STATEMENT = /^(?:const|let|var|(?:async\s+)?function|class|type|interface|enum|delete|typeof|else|case)\b\s*[\w$*{['"`]/
/** It goes on with what stands above it, or lies inside of it. */
export const goesOn = (text: string, indent: number, file: string): boolean =>
  GOES_ON.test(text) ||
  (indent > 0 && !NEEDS_DEF.test(file) && (GOES_ON_INSIDE.test(text) || (IS_SCRIPT.test(file) && (STATEMENT.test(text) || CALL.test(text)))))

const DEFINES = /^(?:async\s+)?(?:def|class|module)\s+(?:self\.)?(\w+)/
const DECLARES = /^(?:[\w$]+\s+)*?(?:fun|func|fn|function|class|interface|enum|struct|trait)\b[\s*]+([\w$]+)/
/** The name of the function or class whose first line this is. */
export const declaredIn = (text: string, file: string): string | undefined => (NEEDS_DEF.test(file) ? DEFINES : DECLARES).exec(text)?.[1]
/** `private int send(`: words alone before a name. Of a call it is only `return send(`, `new Client(` and the like that look so. */
const TYPED_METHOD = /^(?!(?:return|new|else|throw|case|await|yield|co_\w+)\b)(?:[\w<>[\],.?&*]+\s+)+[&*]*\w+\s*\([^;]*$/
/** Further in than one step: a function in a function, or a method of a class inside a class. Told only where a call looks different. */
export const isNested = (text: string, file: string): boolean =>
  NEEDS_DEF.test(file) ? DEFINES.test(text) : NAMES_TYPES.test(file) && (DECLARES.test(text) || TYPED_METHOD.test(text.slice(0, MAX_LINE)))
/** `@cached`, above a function or a class. */
export const isNote = (text: string): boolean => text.startsWith('@')

/** `@Inject()` and the like, before anything else on the line. */
const NOTES = /^(?:@[\w.]+(?:\([^()]*\))?(?:\s+|$))+/
const TRAILING_COMMENT = /\s(?:\/\/|#\s).*$/
const INIT = /^(?:constructor|__init__|__new__|__construct)$/
const TYPE_INIT = /^(?:(?:public|private|protected|internal|explicit)\s+)*[A-Z]\w*\s*\(/
const FUNCTION_VALUE = /=\s*(?:async\s*)?(?:function\b|(?:<[^>]*>\s*)?\([^()]*\)\s*(?::[^=]*)?=>|[\w$]+\s*=>)/
const OPEN_VALUE = /=\s*(?:async\s*)?\($/

export type Part = 'own' | 'method' | 'note' | 'unclear'

/**
 * What a line one step into a class is. `own`: a field, or a constructor, by which the class changes for all who use it. `method`: the
 * first line of a method, or of a class in the class, with its name. `note`: it stands above one of these.
 */
export function partOf(line: string, file: string): { part: Part; name?: string | undefined } {
  const text = line.slice(0, MAX_LINE).replace(NOTES, '').replace(TRAILING_COMMENT, '').trimEnd()
  if (text === '' || isNote(text)) return { part: 'note' }
  const declared = declaredIn(text, file)
  const before = /^([^=(:;]*)\(/.exec(text)?.[1] // what stands before its parameters
  if (before !== undefined || declared !== undefined) {
    const name = declared ?? /([\w$]+)[\]?!]*\s*(?:<.*>)?\s*$/.exec(before ?? '')?.[1]
    if (INIT.test(name ?? '') || (name === 'initialize' && file.endsWith('.rb')) || (NAMES_TYPES.test(file) && TYPE_INIT.test(text))) return { part: 'own' }
    return NEEDS_DEF.test(file) && declared === undefined ? { part: 'unclear' } : { part: 'method', name }
  }
  if (IS_SCRIPT.test(file)) {
    if (FUNCTION_VALUE.test(text)) return { part: 'method' }
    if (OPEN_VALUE.test(text)) return { part: 'unclear' }
  }
  return { part: isField(text, file) ? 'own' : 'unclear' }
}

function isField(text: string, file: string): boolean {
  // The lines of a docstring look like any other: only `name = ...` and `name: type`, of which no two words stand side by side.
  if (IS_PYTHON.test(file)) return /^\w+(?:\s*,\s*\w+)*(?:\[[^=]*\])?\s*(?::[^=]+)?[-+|]?=(?!=)/.test(text) || (/^\w+\s*:(?!:)\s*\S/.test(text) && !/\w\s+\w/.test(text))
  return (
    /^[^=(]*[^=(!<>]=(?![=>])/.test(text) || // name = ...
    /^[^=(:]*[\w$\])?!"']\s*:(?!:)\s*\S/.test(text) || // name: type
    /^[^(]*[;,]$/.test(text) || // int name;
    /^(?:\w+\s+)*(?:val|var|let)\s+\w/.test(text) ||
    (file.endsWith('.rb') && /^(?:attr_\w+|include|extend|prepend)\s/.test(text)) ||
    (file.endsWith('.go') && !text.includes('(')) // name int
  )
}
