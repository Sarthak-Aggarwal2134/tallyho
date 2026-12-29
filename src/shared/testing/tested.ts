// What a line has tested, for the eye: the check alone, as somebody would type it, whatever stood around it. Two runs with the same key stand under one
// name in the tab. That says nothing of which run takes back which: of that the judge knows by itself, and by more words (scope.ts).
import { plainText } from '../sanitize'
import { shorten } from '../text'
import { checksOf, MANAGERS, programOf, type CommandLine, type Part } from './command'
import { keyOf, scopeOf } from './scope'

export interface Tested {
  key: string
  /** Without the folder of the program, variables, pipes, and flags that only change what it prints or keeps for the next time. */
  name: string
  /** The words of the name, all of them. */
  words: string[]
  part: Part
  /** The same as it stands in the line. */
  from: Part
}

const MAX_NAME = 120
/** Where a package manager, Python or the Mac has put a program. */
const PROGRAMS = /^(?:\S*\/)?(?:node_modules\/\.bin|\.?venv\/bin)\/|^\/(?:usr|opt)\/(?:[\w.-]+\/)*bin\//

/** Of a flag that only changes what is printed or kept: nothing follows it, one value does, or a yes or no may. */
type Follows = 'nothing' | 'value' | 'maybe'
const FOR_ALL: Record<string, Follows> = { '--silent': 'nothing', '--verbose': 'nothing', '--no-color': 'nothing', '--color': 'maybe', '--colors': 'nothing' }
const OF_JS: Record<string, Follows> = { '--cache': 'nothing', '--no-cache': 'nothing', '--cacheDirectory': 'value' }
const FLAGS: Record<string, Record<string, Follows>> = {
  vitest: OF_JS,
  jest: OF_JS,
  pytest: { '--tb': 'value', '--no-header': 'nothing', '--no-summary': 'nothing', '--show-capture': 'value', '--capture': 'value', '--durations': 'value', '--cache-clear': 'nothing' },
  go: { '-v': 'nothing', '-json': 'nothing' },
  cargo: { '-q': 'nothing', '--quiet': 'nothing', '--nocapture': 'nothing' },
  tsc: { '--pretty': 'maybe' },
  mypy: { '--pretty': 'nothing', '--no-error-summary': 'nothing', '--no-color-output': 'nothing', '--no-incremental': 'nothing', '--cache-dir': 'value' },
  eslint: { '--cache': 'nothing', '--no-cache': 'nothing', '--cache-location': 'value', '--cache-strategy': 'value', '--format': 'value', '-f': 'value' },
  ruff: { '--no-cache': 'nothing', '--cache-dir': 'value', '--output-format': 'value', '-q': 'nothing', '--quiet': 'nothing' }
}
/** What follows these is a part of the name of a test, also when it looks like a flag. */
const NAMES = new Set(['-t', '-k', '-m', '-g', '--grep', '-run', '--testNamePattern', '--test-name-pattern'])
const YES_OR_NO = /^(?:auto|always|never|yes|no|true|false)$/
/** Where its output goes or its input comes from. A word that was quoted can begin with such a sign too, so `<` counts only alone or as `<<EOF`. */
const REDIRECT = /^(?:\d|&)?>|^<{1,3}$|^<<-?\w/
/** The file is the next word. */
const REDIRECT_ALONE = /^(?:(?:\d|&)?>>?|<{1,3})$/

/** The words behind a program that say what it does. */
function plainWords(program: string, words: string[]): string[] {
  const kept: string[] = []
  const flags = Object.hasOwn(FLAGS, program) ? FLAGS[program]! : {}
  for (let i = 0; i < words.length; i++) {
    const [word, next] = [words[i]!, words[i + 1]]
    if (REDIRECT.test(word)) {
      if (REDIRECT_ALONE.test(word)) i++
      continue
    }
    if (NAMES.has(word) && next !== undefined) {
      kept.push(word, next)
      i++
      continue
    }
    const flag = word.replace(/=.*$/, '')
    const hasOwn = flag !== word
    // One of the runner's own. A file of the user's could do anything.
    const isReporter = flag === '--reporter' && /^[a-z-]+$/.test((hasOwn ? word.slice(flag.length + 1) : next) ?? '')
    const isPytests = program === 'pytest' && (/^-(?:[qvs]+|r\w+)$/.test(word) || (word === '-p' && next === 'no:cacheprovider'))
    const follows: Follows | undefined = isReporter || (isPytests && word === '-p') ? 'value' : isPytests || (program === 'go' && word === '-count=1') ? 'nothing' : Object.hasOwn(FOR_ALL, flag) ? FOR_ALL[flag] : Object.hasOwn(flags, flag) ? flags[flag] : undefined
    if (follows === undefined) kept.push(word)
    else if (!hasOwn && (follows === 'value' || (follows === 'maybe' && YES_OR_NO.test(next ?? '')))) i++
  }
  return kept.at(-1) === '--' ? kept.slice(0, -1) : kept
}

/** As a shell would need it, but for signs that only a shell works out: they stay as they were typed. */
const quoted = (word: string): string => (/\$\(|`|^[^(]*\)$/.test(word) ? word : word === '' || /[\s'"|&;<>()]/.test(word) ? (word.includes('"') ? `'${word}'` : `"${word}"`) : word)

/** How the log notes that it has cut a line (`commandText()`) is no word of the command. */
function withoutNote(words: string[]): string[] {
  const at = words.findIndex((w, i) => w.endsWith('…') && /^\[\d+$/.test(words[i + 1] ?? '') && words[i + 2] === 'characters,')
  return at === -1 ? words : words.slice(0, at + 1)
}

const nameOf = (words: string[]): string => shorten(plainText(words.join(' ')), MAX_NAME)
/** So much of the beginning stays where names are told apart: "npx vitest run". */
const BEGINNING = 3
/** Names for some that have the same one, as each was cut before the words that differ: what they have in common is left out. */
export function namesApart(all: readonly Tested[]): string[] {
  const [first, ...others] = all
  const same = first?.words.findIndex((word, i) => others.some((t) => t.words[i] !== word)) ?? -1
  return same <= BEGINNING + 1 ? all.map((t) => t.name) : all.map(({ words }) => nameOf([...words.slice(0, BEGINNING), '…', ...words.slice(same)]))
}

function read({ part, from }: { part: Part; from: Part }): Tested {
  const [first = '', ...others] = withoutNote(part.words)
  const all = [first.replace(PROGRAMS, ''), ...others]
  const [program = '', ...rest] = programOf(all)
  const words = [...all.slice(0, all.length - rest.length), ...plainWords(program === 'py.test' ? 'pytest' : MANAGERS.has(program) ? 'npm' : program, rest)]
  return { key: keyOf(scopeOf({ ...part, words })), name: nameOf(words.map(quoted)), words: words.map(quoted), part, from }
}

/** The judge asks about each line of the log at each event, and `readCommand()` gives the same one for the same text. */
const known = new WeakMap<CommandLine, Tested[]>()

export function testedIn(line: CommandLine): Tested[] {
  const before = known.get(line)
  if (before) return before
  // The same twice in the same folder is one.
  const found = [...new Map(checksOf(line).map(read).map((t) => [`${t.key}\u0002${t.from.into === null ? '?' : (t.from.into ?? []).join('/')}`, t] as const).reverse()).values()].reverse()
  known.set(line, found)
  return found
}
