// What a command line runs, as far as the app can be sure of it. Every doubt is a reason not to know: a check that is not
// recognised, or that stands in a line the app cannot follow, is never taken for one that went well.
import { plainText, showUnseen } from '../sanitize'
import { mayRunTests } from './mayRunTests'

/** What a check looks at. Only `test` has to say how many tests ran; `other` is a program that the app does not know. */
export type CheckKind = 'types' | 'lint' | 'format' | 'build' | 'test' | 'other'

/** One command of a line, without what changes nothing (`2>&1`, colours). */
export interface Part {
  words: string[]
  kind: CheckKind
  /** Of tests: variables that are set for it. With others it is another command. */
  env?: string[]
  /** Of tests: the package of the workspace that they are of, as the command names it. */
  package?: string
  /** Folders that it goes into after those of the line; null when nobody can tell where it runs. Such a line always has a `doubt`. */
  into?: string[] | null
  /** What stands right behind it in the line, and has the last word on how that ends: `| tail`, `; echo`, `|| true`. */
  then?: string
  /** The programs that its output goes through, one after the other (`| grep x | tail`). */
  behind?: string[]
}

export interface CommandLine {
  /** The commands that `&&` joins, or all that could be told apart when there is a `doubt`. */
  parts: Part[]
  /** Folders that the line goes into before its first command, in order. */
  into: string[]
  /** Why the end of the line says nothing about its checks, in plain words. */
  doubt?: string
  /** No test command is known in it, and it may run tests all the same (mayRunTests.ts). */
  mayTest?: true
}

export const DOUBT = {
  pipe: 'It ran behind a pipe, which hides how it ended.',
  joined: 'Other commands in the same line hide how it ended.',
  background: 'It ran in the background, so its end was not seen.',
  toFile: 'Its output went into a file.',
  shell: 'The line does more than the app can follow.',
  mixed: 'Something else ran in the same line, and could have changed the code.',
  several: 'More than one test command stands in the line, and nobody can say which of them the numbers belong to.',
  long: 'The line is so long that the app keeps only its beginning.',
  elsewhere: 'It names another folder, so it may have looked at other code.',
  ignored: 'It ran in a place that git ignores, or names one, and the app does not see the code there.',
  helperTree: 'It ran in the worktree of a helper or of another ticket, or names one, and that is other code.',
  otherRepo: 'It ran in another repository inside the folder, or names one, and that is other code.',
  place: 'The app could not find out whether it sees the code there.',
  big: 'More than 100 MB of files are new or changed, and the app does not look at so much.',
  unknown: 'The app does not know this program, or not with these options, so its end says nothing.',
  unread: 'It could not be read.',
  deep: 'It runs others, more than two levels deep.',
  others: 'It runs scripts of other packages, which the app does not read.'
} as const
export type DoubtName = keyof typeof DOUBT
export const nameOfDoubt = (text: string): DoubtName => (Object.keys(DOUBT) as DoubtName[]).find((k) => DOUBT[k] === text) ?? 'shell'

/** How shortInput.ts ends a text that it has cut. */
const CUT = /… \[\d+ characters, SHA-256 [0-9a-f]+\]$/
/** Main asks about a command as Claude typed it, which can be a whole file. Of one that the log will cut only the beginning is read. */
const MAX_LENGTH = 2000
const READ_OF_LONGER = 600
/** A longer one is not looked through for its files either: main reads it while Claude Code waits. */
const MAX_WITH_FILES = 100_000
const OPERATOR = /^(\|\||&&|\|&|;;|[|;&\n])/
/** Before a command, these change nothing of what it is. */
const HARMLESS_ENV = /^(CI|NODE_ENV|NO_COLOR|FORCE_COLOR)=\w*$/
const ASSIGNMENT = /^[A-Za-z_]\w*\+?=/

/** `join`: what stands behind it, up to the next one. `opens`, `closes`: brackets around it that make a shell of their own. */
interface Piece {
  words: string[]
  join?: string
  opens: number
  closes: number
  /** It stands inside a `$( … )` that is a part of a word of another command. */
  isInWord?: true
}
interface Split {
  commands: Piece[]
  doubt?: string
}
/** Before a bracket these leave it one of the shell's own. */
const BEFORE_BRACKET = /^(?:do|then|else|elif|if|while|until|!|\{|time|command|nohup|[A-Za-z_]\w*\+?=.*)$/

/** Into commands and their words, as a shell would. What only a shell can work out is a doubt. */
function split(text: string): Split {
  let now: Piece = { words: [], opens: 0, closes: 0 }
  const commands = [now]
  let [open, inWord] = [0, 0]
  let word: string | undefined
  let doubt: string | undefined
  const doubts = (d: string): void => void (doubt ??= d)
  const endWord = (): void => {
    if (word !== undefined) now.words.push(word)
    word = undefined
  }
  for (let i = 0; i < text.length; ) {
    const rest = text.slice(i)
    const c = text[i] ?? ''
    const merged = /^\d?>&\d(?=[\s;|&]|$)/.exec(rest)
    if (merged && word === undefined) {
      i += merged[0].length
      continue
    }
    const operator = OPERATOR.exec(rest)?.[0]
    if (operator !== undefined) {
      endWord()
      if (operator === '|' || operator === '|&') doubts(DOUBT.pipe)
      else if (operator === '&') doubts(DOUBT.background)
      else if (operator !== '&&' && rest.slice(operator.length).trim() !== '') doubts(DOUBT.joined)
      now.join = operator
      now = { words: [], opens: 0, closes: 0, ...(inWord > 0 && { isInWord: true as const }) }
      commands.push(now)
      i += operator.length
      continue
    }
    if (/\s/.test(c)) {
      endWord()
      i++
      continue
    }
    if (c === "'") {
      const end = text.indexOf("'", i + 1)
      if (end === -1) return { commands, doubt: doubt ?? DOUBT.shell }
      word = (word ?? '') + text.slice(i + 1, end)
      i = end + 1
      continue
    }
    if (c === '"') {
      let j = i + 1
      word ??= ''
      for (; j < text.length && text[j] !== '"'; j++) {
        if (text[j] === '$' || text[j] === '`') doubts(DOUBT.shell)
        if (text[j] === '\\') j++
        word += text[j] ?? ''
      }
      if (j >= text.length) return { commands, doubt: doubt ?? DOUBT.shell }
      i = j + 1
      continue
    }
    if (c === '\\') {
      // A line that goes on in the next one.
      if (text[i + 1] === '\n') endWord()
      else word = (word ?? '') + (text[i + 1] ?? '')
      i += 2
      continue
    }
    if (c === '(' && (word === undefined || /^(?:[A-Za-z_]\w*\+?=)?\$$/.test(word)) && now.words.every((w) => BEFORE_BRACKET.test(w))) {
      doubts(DOUBT.shell)
      word = undefined
      now.opens++
      open++
      i++
      continue
    }
    if (c === '(' && word?.endsWith('$')) inWord++
    else if (c === ')' && inWord > 0) inWord--
    else if (c === ')' && open > 0) {
      endWord()
      now.closes++
      open--
      i++
      continue
    }
    if (c === '>') doubts(DOUBT.toFile)
    // Something is handed to it, as with `<<EOF`.
    else if (c === '<') doubts(DOUBT.shell)
    else if ('$`(){}!'.includes(c) || (c === '#' && word === undefined)) doubts(DOUBT.shell)
    word = (word ?? '') + c
    i++
  }
  endWord()
  return { commands: withoutEmpty(commands), ...(doubt !== undefined && { doubt }) }
}
/** One without words hands its brackets on: `(npm test;)` ends behind the last sign. */
function withoutEmpty(all: Piece[]): Piece[] {
  const full: Piece[] = []
  let opens = 0
  for (const c of all) {
    if (c.words.length > 0) full.push({ ...c, opens: c.opens + opens })
    else if (full.length > 0) full.at(-1)!.closes += c.closes
    opens = c.words.length > 0 ? 0 : opens + c.opens
  }
  return full
}
/** Behind one of these the end of a line is no longer that of the command before it. */
const HIDES: Record<string, string> = { '|': '|', '|&': '|', '||': '||', ';': ';', ';;': ';', '\n': ';' }

const RUNNERS: Record<string, CheckKind> = {
  vitest: 'test',
  jest: 'test',
  playwright: 'test',
  pytest: 'test',
  'py.test': 'test',
  mocha: 'test',
  ava: 'test',
  cypress: 'test',
  rspec: 'test',
  phpunit: 'test',
  tox: 'test',
  ctest: 'test',
  tsc: 'types',
  'vue-tsc': 'types',
  mypy: 'types',
  pyright: 'types',
  eslint: 'lint',
  oxlint: 'lint',
  biome: 'lint',
  stylelint: 'lint',
  flake8: 'lint',
  pylint: 'lint',
  'golangci-lint': 'lint',
  shellcheck: 'lint',
  webpack: 'build',
  rollup: 'build',
  esbuild: 'build'
}
export const MANAGERS: ReadonlySet<string> = new Set(['npm', 'pnpm', 'yarn', 'bun'])
/**
 * With one of these a program shows or lists something, tries without doing, or is content without having looked at anything. For
 * tests they do not matter: without a number of tests nothing has passed.
 */
const NOTHING_DONE = new Set(['--help', '-h', '--version', '-v', '-V', '--init', '--showConfig', '--show-config', '--print-config', '--listFiles', '--listFilesOnly', '--if-present', '--dry-run', '--dry', '--just-print', '-n', '--no-run', '--list', '--collect-only', '--co', '--listTests', '--passWithNoTests', '--pass-with-no-tests', '--no-error-on-unmatched-pattern', '--exit-zero', '--clean', '--watch', '-w', '--serve', '--noCheck', '-d', '--env-info', '--inspect-config', '--fix-dry-run', '--suppress-all', '--suppress-rule', '--issues-exit-code', '--exit-code', '--allow-empty-input', '--no-errors-on-unmatched', '--pass-on-no-patterns', '--fail-never', '--continue-on-error'])
/** With one of these a test program runs no test at all, whatever its end says. */
const TESTS_NOTHING = new Set(['--help', '--version', '--collect-only', '--co', '--listTests', '--list', '--showConfig', '--show-config', '--clearCache', '--init', '--no-run'])
/** Nor with one of these behind it. */
const NO_TEST_COMMAND: Record<string, readonly string[]> = {
  playwright: ['install', 'install-deps', 'uninstall', 'codegen', 'open', 'show-report', 'show-trace', 'merge-reports', 'clear-cache'],
  cypress: ['install', 'verify', 'open', 'info', 'cache', 'version'],
  vitest: ['list', 'init']
}
const testsNothing = (words: string[]): boolean => words.some((w) => TESTS_NOTHING.has(w)) || (NO_TEST_COMMAND[baseOf(words[0] ?? '')]?.includes(words[1] ?? '') ?? false)
/** Of these a target says what runs. They have many ways to go on after an error, so only a flag that changes nothing of that may stand there. */
const BY_TARGET = new Set(['make', 'just', 'rake', 'task', 'gradle', './gradlew', 'mvn', './mvnw'])
const HARMLESS_FLAG = /^(?:-j\d*|--jobs(?:=\d+)?|-s|--silent|-B|--always-make|--no-print-directory|--no-daemon|--stacktrace|--info|--console=plain|--parallel|--rerun-tasks|--batch-mode|-ntp|--no-transfer-progress)$/
/** These work only with one of their own commands. */
const COMMANDS: Record<string, readonly string[]> = { biome: ['check', 'lint', 'ci', 'format'], 'golangci-lint': ['run'] }

/** What a script of package.json or a target of make is for, by its name. "test" anywhere in it wins, as that asks for more. */
function kindOfName(name: string): CheckKind {
  const words = name.toLowerCase().split(/[^a-z0-9]+/)
  const has = (...any: string[]): boolean => any.some((w) => words.includes(w))
  if (has('test', 'tests', 'e2e', 'unit', 'spec', 'integration', 'smoke', 'coverage')) return 'test'
  if (has('clean', 'watch', 'dry')) return 'other'
  if (has('typecheck', 'type', 'types', 'tsc')) return 'types'
  if (has('lint', 'eslint')) return 'lint'
  if (has('format', 'fmt', 'prettier')) return 'format'
  if (has('build', 'compile')) return 'build'
  // These may run tests: then they have to say how many.
  if (has('check', 'verify', 'validate', 'ci')) return 'test'
  return 'other'
}

/** The words from the program on, without what only starts it (`npx`, `pnpm exec`, `uv run`, `python -m`). */
export function programOf(words: string[]): string[] {
  const [a = '', b = ''] = words
  if (a === 'npx' || a === 'bunx') return words.slice(b === '-y' || b === '--yes' || b === '--no-install' || b === '--no' ? 2 : 1)
  if ((MANAGERS.has(a) && b === 'exec') || (a === 'pnpm' && b === 'dlx')) return words.slice(words[2] === '--' ? 3 : 2)
  if ((a === 'yarn' || a === 'pnpm') && Object.hasOwn(RUNNERS, b)) return words.slice(1)
  if ((a === 'uv' || a === 'poetry' || a === 'pipenv') && b === 'run') return programOf(words.slice(2))
  if (/^python[\d.]*$/.test(a) && b === '-m') return words.slice(2)
  return words
}

/** `turbo` and `nx` end well also when a script that they run hides its end, and the numbers of several packages stand in their output. */
export const runsOthers = (part: Part): boolean => ['turbo', 'nx'].includes((programOf(part.words)[0] ?? '').replace(/^.*\//, ''))

/** Several targets are checks only when each is one, and then the one that asks for most names them. */
function kindOfTargets(words: string[]): CheckKind {
  const targets = words.filter((w) => !HARMLESS_FLAG.test(w))
  if (targets.length === 0 || !targets.every((w) => /^[\w:.-]+$/.test(w) && !w.startsWith('-') && /test|lint|check|build/i.test(w))) return 'other'
  const kinds = targets.map(kindOfName)
  return kinds.includes('other') ? 'other' : kinds.includes('test') ? 'test' : (kinds[0] ?? 'other')
}

function kindOf(all: string[]): CheckKind {
  const words = programOf(all)
  const kind = ASSIGNMENT.test(words[0] ?? '') ? 'other' : kindOfProgram(words)
  if (kind === 'test') return testsNothing(words) ? 'other' : kind
  return words.some((w) => NOTHING_DONE.has(w.replace(/=.*$/, ''))) ? 'other' : kind
}

/** The program of that name, also where a package manager or Python has put it. */
export const baseOf = (program: string): string => program.replace(/^(?:\.\/)?(?:node_modules\/\.bin|\.?venv\/bin)\//, '')

function kindOfProgram(words: string[]): CheckKind {
  const [first = '', second = '', third = ''] = words
  const program = baseOf(first)
  if (MANAGERS.has(program)) {
    if (second === 't' || second === 'test') return 'test'
    if (second === 'run' || second === 'run-script') return kindOfName(third)
    // yarn and pnpm run a script by its bare name; for npm that is a command of its own.
    return program === 'npm' || program === 'bun' ? 'other' : kindOfName(second)
  }
  if (BY_TARGET.has(program)) return kindOfTargets(words.slice(1))
  const own = Object.hasOwn(COMMANDS, program) ? COMMANDS[program] : undefined
  if (own && !own.includes(second)) return 'other'
  switch (program) {
    case 'dotnet':
    case 'swift':
      return kindOfName(second)
    case 'webpack':
      return second === '' || second.startsWith('-') || second === 'build' || second === 'bundle' ? 'build' : 'other'
    case 'go':
      return second === 'test' ? 'test' : second === 'vet' ? 'lint' : second === 'build' ? 'build' : 'other'
    case 'node':
      return words.includes('--test') ? 'test' : 'other'
    case 'cargo':
      return second === 'test' ? 'test' : second === 'clippy' ? 'lint' : second === 'check' ? 'types' : second === 'build' ? 'build' : 'other'
    case 'vite':
    case 'next':
    case 'electron-vite':
      return second === 'build' ? 'build' : 'other'
    case 'turbo':
    case 'nx':
      return kindOfName(second === 'run' ? third : second)
    case 'prettier':
    case 'black':
      return words.some((w) => w === '--check' || w === '-c' || w === '-l' || w === '--list-different') ? 'format' : 'other'
    case 'ruff':
      return second === 'check' ? 'lint' : 'other'
    default:
      return Object.hasOwn(RUNNERS, program) ? (RUNNERS[program] ?? 'other') : 'other'
  }
}

/** A word that leads out of the folder, or may: an absolute path, `..`, or a path in the home folder. */
const leadsAway = (word: string): boolean => /(^|[=,:])(\/|~)/.test(word) || /(^|[=/\\])\.\.([/\\]|$)/.test(word) || /^-[A-Za-z](\/|~|\.\.)/.test(word)

/** They begin with a word of the shell, or with a bracket: what stands behind it is the command. */
const SHELL_WORDS = new Set(['do', 'then', 'else', 'elif', 'if', 'while', 'until', '!', '{', '('])
/** They only end what the shell began, and name nothing that a reader would know. */
const SHELL_ENDS = new Set(['done', 'fi', 'esac', '}', ')'])
/** What only starts another command, and ends as that one ends. How many words it takes, or undefined when it is used in a way that the app does not know. */
function starterOf(words: string[]): number | undefined {
  const [a = '', b = '', c = ''] = words
  const flags = (from: number, value: RegExp = /^$/): number => {
    let i = from
    while (/^-/.test(words[i] ?? '')) i += value.test(words[i] ?? '') ? 2 : 1
    return i
  }
  switch (a) {
    case 'time':
    case 'command':
    case 'nohup':
    case 'env':
    case 'caffeinate':
      return b.startsWith('-') && !(a === 'time' && b === '-p') && a !== 'caffeinate' ? undefined : flags(1)
    case 'nice':
      return flags(1, /^-n$/)
    case 'timeout':
    case 'gtimeout': {
      const at = flags(1, /^-[ks]$/)
      return /^[\d.]+[smhd]?$/.test(words[at] ?? '') ? at + 1 : undefined
    }
    case 'bundle':
      return b === 'exec' ? 2 : undefined
    case 'xvfb-run':
      return flags(1)
    case 'cross-env':
      return 1
    case 'npx':
      return b === 'cross-env' ? 2 : b === 'dotenv' && c === '--' ? 3 : undefined
    case 'dotenv':
      return b === '--' ? 2 : undefined
    default:
      return undefined
  }
}
/** `isShell`: words of the shell stood before it. */
interface Command {
  words: string[]
  env: string[]
  isShell: boolean
}
/** The command itself, without what starts it, and the variables that are set for it. */
function commandOf(all: string[]): Command {
  let words = all
  let isShell = false
  const env: string[] = []
  for (let i = 0; i < 12; i++) {
    const [first = ''] = words
    const inside = /^(?:[A-Za-z_]\w*=)?["']?(?:\$\(|`|[({]+)(.+)$/.exec(first)?.[1]
    if (inside !== undefined || SHELL_WORDS.has(first)) {
      isShell = true
      words = inside === undefined ? words.slice(1) : [inside, ...words.slice(1)]
    } else if (ASSIGNMENT.test(first)) {
      if (!HARMLESS_ENV.test(first)) env.push(first)
      words = words.slice(1)
    } else {
      const starts = starterOf(words)
      if (starts === undefined) break
      words = words.slice(starts)
    }
  }
  const last = words.at(-1) ?? ''
  if (isShell && /^[^({]+[)}`]+$/.test(last)) words = [...words.slice(0, -1), last.replace(/[)}`]+$/, '')]
  return { words, env, isShell }
}

/** With one of these a package manager runs the script of another package than the one it stands in. */
const OTHER_PACKAGE = /^(?:-w|-ws|--workspaces?|--filter|-F|-r|--recursive|--include-workspace-root|--prefix|-C|--cwd|--dir)(?:=|$)/
/** `isMany`: several packages, or one that is named in a way that the app does not follow. */
interface Packaged {
  words: string[]
  into?: string
  package?: string
  isMany?: true
}
/** Where a package manager is told to go first, and which one package it is about. */
function packageOf(all: string[]): Packaged {
  const [manager = ''] = all
  const INTO: Record<string, readonly string[]> = { npm: ['--prefix', '-C'], pnpm: ['-C', '--dir'], yarn: ['--cwd'], bun: ['--cwd'], make: ['-C', '--directory'] }
  const NAMED: Record<string, readonly string[]> = { npm: ['-w', '--workspace'], pnpm: ['--filter', '-F'] }
  if (!Object.hasOwn(INTO, manager)) return { words: all }
  const words = [manager]
  const found: { into?: string; package?: string } = {}
  let isMany = false
  const take = (what: 'into' | 'package', value: string | undefined): void => {
    if (value === undefined || value === '' || found[what] !== undefined || (what === 'package' && (value.includes('...') || !/^(?:@[\w.-]+\/)?[\w./-]+$/.test(value)))) isMany = true
    else found[what] = value
  }
  let i = 1
  if (manager === 'yarn' && all[1] === 'workspace') {
    take('package', all[2])
    i = 3
  }
  for (; i < all.length; i++) {
    const word = all[i] ?? ''
    if (word === '--') {
      words.push(...all.slice(i))
      break
    }
    const flag = word.replace(/=.*$/, '')
    const what = INTO[manager]?.includes(flag) ? 'into' : NAMED[manager]?.includes(flag) ? 'package' : undefined
    if (what) take(what, word.includes('=') ? word.slice(flag.length + 1) : all[++i])
    else words.push(word)
  }
  // `-r` and the like: all of them.
  if (words.slice(0, words.indexOf('--') + 1 || undefined).some((w) => OTHER_PACKAGE.test(w))) isMany = true
  return { words, ...found, ...(isMany && { isMany: true as const }) }
}

const namesPackage = (words: string[]): boolean => {
  if (!MANAGERS.has(words[0] ?? '')) return false
  const end = words.indexOf('--')
  return words.slice(1, end === -1 ? undefined : end).some((w) => OTHER_PACKAGE.test(w))
}

/** The script of package.json that a command runs. `mayBeProgram`: without such a script it runs the program of that name. */
export function scriptOf({ words }: Part): { name: string; mayBeProgram?: true } | undefined {
  const [manager = '', second = '', third = ''] = words
  if (!MANAGERS.has(manager) || second === 'exec' || second === 'dlx') return undefined
  const isRun = second === 'run' || second === 'run-script'
  if (!isRun && (second === 't' || second === 'test')) return manager === 'bun' ? undefined : { name: 'test' }
  // yarn and pnpm run a script by its bare name; npm and bun have commands of their own.
  if (!isRun && (manager === 'npm' || manager === 'bun')) return undefined
  const name = isRun ? third : second
  return { name, ...(manager !== 'npm' && Object.hasOwn(RUNNERS, name) && { mayBeProgram: true as const }) }
}

const WITH_COMMAND = new Set(['vitest', 'playwright', 'cypress', 'biome', 'golangci-lint', 'ruff', 'go', 'cargo', 'vite', 'next', 'electron-vite', 'webpack', 'turbo', 'nx', 'dotnet', 'swift'])
/** What follows them is where something is written, not what is looked at. */
const WRITES_TO = new Set(['--outdir', '--out-dir', '--outfile', '--out-file', '--outputfile', '--output-file', '--cache-location', '--cache-dir', '--tsbuildinfofile', '--declarationdir', '--coveragedirectory', '--coverage.reportsdirectory'])

/** All that may be a place in what a command is given, as written. Most are none: whoever asks looks on disk. */
export function pathsOf(part: Part): string[] {
  const { words } = part
  if (scriptOf(part) && !scriptOf(part)?.mayBeProgram) return places(words.slice(words[1] === 'run' || words[1] === 'run-script' ? 3 : 2))
  const [program = '', ...rest] = programOf(words)
  if (BY_TARGET.has(program)) return []
  return places(WITH_COMMAND.has(program) && /^[\w-]+$/.test(rest[0] ?? '') && !rest[0]?.startsWith('-') ? rest.slice(1) : rest)
}
function places(words: string[]): string[] {
  const found: string[] = []
  words.forEach((word, i) => {
    const flag = /^--?[^=]+/.exec(word)?.[0]
    if (WRITES_TO.has((flag ?? words[i - 1] ?? '').toLowerCase())) return
    const value = word.startsWith('--') ? word.slice((flag ?? word).length + 1) : /^-[A-Za-z]/.test(word) ? word.slice(2).replace(/^=/, '') : word
    // `a.spec.ts:12`, `a_test.py::one`, a list, or a place inside of a value.
    const pieces = value.split(/[=,:'"{}()[\]]+/).filter((p) => p !== '' && !p.startsWith('/'))
    if (value !== '' && value !== '-') found.push(...new Set([value, ...pieces]))
  })
  return found
}

const read = new Map<string, CommandLine>()
/** The judge asks about each command of the log at each event, and a long session has some thousand. */
const MAX_READ = 5000
export const MEMORY = { most: MAX_READ, size: () => read.size }

export function readCommand(text: string): CommandLine {
  if (text.length > MAX_LENGTH) {
    const line = lineToKeep(text)
    return line === undefined ? { ...readLine(text.slice(0, READ_OF_LONGER)), doubt: DOUBT.long } : readCommand(line)
  }
  const known = read.get(text)
  if (known) return known
  const line = readLine(text)
  // Only the oldest goes: with an empty memory all the others would be read again.
  for (const oldest of read.keys()) {
    if (read.size < MAX_READ) break
    read.delete(oldest)
  }
  read.set(text, line)
  return line
}

/** What is only handed over to a program (`<<EOF`) is no command, but for a shell. `keepsEnds`: with the word that ends it, so that the line can be read again. */
function withoutHeredocs(text: string, keepsEnds = false): string {
  if (!text.includes('<<')) return text
  const kept: string[] = []
  let until: string | undefined
  for (const line of text.split('\n')) {
    if (until !== undefined) {
      if (line.trim() !== until) continue
      if (keepsEnds) kept.push(until)
      until = undefined
      continue
    }
    kept.push(line)
    if (!/(?:^|[\s;|&(])(?:ba|z)?sh\b[^\n]{0,200}<</.test(line)) until = /<<-?\s{0,9}["']?([A-Za-z_]\w{0,99})/.exec(line)?.[1]
  }
  return kept.join('\n')
}
/**
 * Of a command that is too long only for the files that it writes on the way (`<<EOF`): the line around them, which is all that runs. The log keeps it
 * beside the beginning of such a command (`line` of a `tool-start`). Undefined for any other one.
 */
export function lineToKeep(text: string): string | undefined {
  if (text.length <= MAX_LENGTH || text.length > MAX_WITH_FILES) return undefined
  const line = withoutHeredocs(text.trim(), true)
  return line.length <= MAX_LENGTH ? line : undefined
}
/** The line that a shell is handed (`bash -c "…"`), when it stands alone. */
const handedOver = (commands: Piece[]): string | undefined => {
  const words = commands.length === 1 ? commandOf(commands[0]!.words).words : []
  return words.length === 3 && /^(?:ba|z)?sh$/.test(words[0]!) && /^-l?c$/.test(words[1]!) ? words[2] : undefined
}

/** A folder that stands there as it is. What only a shell works out is none. */
const isPlainFolder = (to: string): boolean => to !== '' && !/[$`*?[\]{}]/.test(to)
/** A shell inside of a word, or a program on another computer: the folder is changed where nobody follows. */
const GOES_INSIDE = /(?:^|[\s;&|(])(?:cd|pushd)\s/
/**
 * Where the commands of a line run, as its `cd` say: the folders gone into after those of the line, or null when that cannot be told. A `cd` counts for
 * what stands behind it, up to the end of its own shell. One that ran only if something else did, that stands in a loop, or that names what only a
 * shell can work out leaves it open for all the rest.
 */
class Places {
  now: string[] | null = []
  /** Where it was before, for `cd -`, and what `popd` goes back to. */
  private before: string[] | null = null
  private pushed: Array<string[] | null> = []
  private readonly shells: Array<{ now: string[] | null; before: string[] | null; pushed: Array<string[] | null> }> = []
  /** A `cd` behind `&&` holds only as long as the line goes on with `&&`. */
  private isOnlyIf = false
  private blocks = 0

  /** The line itself has gone into this one, and from there on all is counted. */
  begin(to: string): void {
    this.before = /^[/~]|\.\./.test(to) ? null : to.split('/').flatMap((name) => (name === '' || name === '.' ? [] : ['..']))
  }
  open(): void {
    this.shells.push({ now: this.now, before: this.before, pushed: [...this.pushed] })
  }
  close(): void {
    Object.assign(this, this.shells.pop())
  }
  get isInShell(): boolean {
    return this.shells.length > 0
  }
  /** Words of the shell before a command. True when a body begins that can run more than once, or not at all. */
  block(words: string[]): void {
    if (/^(?:do|then)$/.test(words[0] ?? '')) this.blocks++
    if (/^(?:done|fi)$/.test(words[0] ?? '')) this.blocks = Math.max(0, this.blocks - 1)
  }
  get isInBlock(): boolean {
    return this.blocks > 0
  }
  lose(): void {
    this.now = null
  }
  /** The command behind this sign no longer stands or falls with the ones before it. */
  next(join: string | undefined): void {
    if (join !== '&&' && this.isOnlyIf) this.lose()
    if (join !== '&&') this.isOnlyIf = false
  }
  /** `cd`, `pushd` and `popd`; false for any other command. */
  go(words: string[], before: string | undefined, after: string | undefined): boolean {
    const [how = '', to] = words
    if (!['cd', 'pushd', 'popd'].includes(how)) return false
    const was = this.now
    const back = how === 'popd' ? this.pushed.pop() : to === '-' ? this.before : undefined
    if (how === 'pushd') this.pushed.push(was)
    const isSure = !this.isInBlock && (before === undefined || ['&&', ';', '\n'].includes(before)) && (after === undefined || ['&&', ';', '\n', '||'].includes(after))
    if (!isSure) this.now = null
    else if (how === 'popd' ? words.length === 1 : to === '-') this.now = back ?? null
    else if (words.length !== 2 || !isPlainFolder(to!)) this.now = null
    else this.now = to!.startsWith('/') || to!.startsWith('~') ? [to!] : was && [...was, to!]
    this.before = was
    if (before === '&&') this.isOnlyIf = true
    return true
  }
}

/** What the output of a command goes through: its own pipes, or those behind the brackets, the loop or the body that it stands in. */
function pipesBehind(commands: readonly Piece[], i: number): string[] {
  const isPiped = (c: Piece | undefined): boolean => c?.join === '|' || c?.join === '|&'
  const from = isPiped(commands[i]) ? i : commands.findIndex((c, k) => k > i && isPiped(c) && (c.closes > 0 || SHELL_ENDS.has(c.words[0]!)))
  const found: string[] = []
  for (let k = from; k !== -1 && isPiped(commands[k]) && commands[k + 1]; k++) found.push(baseOf(commandOf(commands[k + 1]!.words).words[0] ?? ''))
  return found
}

function readLine(text: string, depth = 0): CommandLine {
  const { commands, doubt: found } = split(withoutHeredocs(text.trim()))
  let doubt = CUT.test(text) ? DOUBT.long : found
  const inner = depth === 0 ? handedOver(commands) : undefined
  if (inner !== undefined) {
    const line = readLine(inner, 1)
    // Only for tests: of all else the app has never followed this.
    if (line.mayTest || line.parts.some((p) => p.kind === 'test')) return { ...line, ...((doubt ?? line.doubt) !== undefined && { doubt: doubt ?? line.doubt! }) }
  }
  const into: string[] = []
  const parts: Part[] = []
  const places = new Places()
  /** The first command of the loop or the body that the line is in: one more time round, it can run elsewhere. */
  let bodyFrom = 0
  const isAlone = commands.filter((c) => c.words[0] !== 'cd').length === 1
  const at = (its: string[] | null = places.now): Pick<Part, 'into'> => (its === null ? { into: null } : its.length > 0 ? { into: its } : {})
  for (const [i, { words: all, join, opens, closes, isInWord }] of commands.entries()) {
    const before = commands[i - 1]?.join
    places.next(before)
    for (let n = 0; n < opens; n++) places.open()
    const close = (): void => {
      for (let n = 0; n < closes; n++) places.close()
    }
    const [sign, next] = [HIDES[join ?? ''], commands[i + 1]?.words[0]]
    const then = sign === undefined || next === undefined || SHELL_ENDS.has(next) || SHELL_WORDS.has(next) ? {} : { then: `${sign} ${baseOf(next)}` }
    const pipes = pipesBehind(commands, i)
    const behind = { ...then, ...(pipes.length > 0 && { behind: pipes }) }
    const words = all.slice(all.findIndex((w) => !HARMLESS_ENV.test(w)))
    if (words[0] === 'cd' && parts.length === 0 && !places.isInShell) {
      if (words.length !== 2 || words[1] === '-') doubt ??= DOUBT.shell
      else if (isPlainFolder(words[1]!) && places.now?.length === 0 && [before, join].every((sign) => sign === undefined || ['&&', ';', '\n'].includes(sign))) {
        into.push(words[1]!)
        places.begin(words[1]!)
        continue
      }
      places.go(words, before, join)
      continue
    }
    if (!places.isInBlock) bodyFrom = parts.length
    places.block(words)
    const bare = commandOf(words).words
    // The right side of `cd web || exit` runs only where the line ends.
    const isGoing = !(before === '||' && /^(?:exit|return)$/.test(bare[0] ?? '')) && places.go(bare, before, join)
    if (before === '||' && commands[i - 1] && /^(?:cd|pushd)$/.test(commandOf(commands[i - 1]!.words).words[0] ?? '') && !/^(?:exit|return)$/.test(bare[0] ?? '')) places.lose()
    if (/^(?:eval|function)$/.test(bare[0] ?? '') || /^[\w-]+\(\)$/.test(words[0] ?? '')) places.lose()
    if (isGoing && places.isInBlock) for (const part of parts.slice(bodyFrom)) part.into = null
    const isInside = isInWord === true || words.some((w) => /\s/.test(w) && GOES_INSIDE.test(w)) || words.some((w) => w.includes('$(') && /\bcd\b/.test(words.join(' ')))
    const part = testPartOf(all)
    if (part === undefined) {
      if (words.some(leadsAway) || namesPackage(words)) doubt ??= DOUBT.elsewhere
      parts.push({ words, kind: kindOf(words), ...at(isInside || namesPackage(words) ? null : undefined), ...behind })
      close()
      continue
    }
    if (part.isShell) doubt ??= DOUBT.shell
    let its: string[] | null = isInside ? null : places.now
    // A folder is one for the whole line.
    if (part.into !== undefined && isAlone && !places.isInShell && its?.length === 0 && !leadsAway(part.into)) into.push(part.into)
    else if (part.into !== undefined || part.isMany) {
      doubt ??= DOUBT.elsewhere
      its = part.isMany || part.into === undefined || !isPlainFolder(part.into) ? null : /^[/~]/.test(part.into) ? [part.into] : its && [...its, part.into]
    }
    if ([...part.words, ...part.env].some(leadsAway)) doubt ??= DOUBT.elsewhere
    parts.push({ words: part.words, kind: 'test', ...(part.env.length > 0 && { env: part.env }), ...(part.package !== undefined && { package: part.package }), ...at(its), ...behind })
    close()
  }
  // `git stash && npm test && git stash pop` leaves the code as it was, and tested another one.
  if (parts.length > 1 && parts.some((p) => p.kind === 'other')) doubt ??= DOUBT.mixed
  const tests = parts.filter((p) => p.kind === 'test').length
  if (tests > 1) doubt ??= DOUBT.several
  if (parts.some((p) => p.into !== undefined)) doubt ??= DOUBT.elsewhere
  return { parts, into, ...(doubt !== undefined && { doubt }), ...(tests === 0 && commands.some((c) => mayBeTest(c.words)) && { mayTest: true as const }) }
}
/** Those that say of the line itself that it cannot be followed, and nothing of the place or of what else is wrong. */
const OF_THE_LINE: ReadonlySet<string> = new Set([DOUBT.pipe, DOUBT.joined, DOUBT.toFile, DOUBT.shell])
/**
 * Why nobody knows how this check of the line ended, in the words that fit it. `doubt` of the line is only the first thing in all of it that speaks
 * against it, such as the file that was written before the test ran. It is there exactly when that one is.
 */
export function doubtOf({ parts, doubt }: CommandLine, part: Part): string | undefined {
  if (doubt === undefined || !OF_THE_LINE.has(doubt)) return doubt
  if (part.kind === 'test' && parts.filter((p) => p.kind === 'test').length > 1) return DOUBT.several
  if (part.then !== undefined) return `How it ended was hidden by "${plainText(part.then)}".`
  if (part.words.some((w) => /^\d?>/.test(w))) return DOUBT.toFile
  if (parts.length > 1 && parts.at(-1) === part) return DOUBT.mixed
  // The pipe is another one's.
  return doubt === DOUBT.pipe && part.behind === undefined ? DOUBT.joined : doubt
}

/** They print nothing by themselves, or nothing that could be read as the numbers of a test. */
const SILENT = new Set(['cd', 'pushd', 'popd', 'source', '.', 'export', 'set', 'unset', 'true', ':', 'mkdir', 'touch', 'cp', 'mv', 'rm', 'ln', 'chmod', 'sleep', 'wait', 'exit', 'return', '}', 'done', 'fi'])
function isSilent({ words, kind }: Part): boolean {
  const { words: its } = commandOf(words)
  const program = baseOf(programOf(its)[0] ?? '')
  if (its.length === 0 || SILENT.has(program)) return true
  if (program === 'echo' || program === 'printf') return !/passed|failed|tests?\b|\$[({A-Za-z_]|`/i.test(its.join(' '))
  return (kind === 'types' || kind === 'lint' || kind === 'format') && scriptOf({ words: its, kind }) === undefined
}
/**
 * Whose the numbers are that a line printed. `own`: of this test alone, as nothing else in the line could have printed them. `isCut`: a program behind it
 * can have left some of the output out, a failure too.
 */
export function outputOf({ parts }: CommandLine, part: Part): { isOwn: boolean; isCut: boolean } {
  const { behind = [] } = part
  // What stands behind a pipe only passes on what came before it.
  const others = parts.filter((p, k) => p !== part && !parts[k - 1]?.then?.startsWith('| '))
  return { isOwn: !part.words.some((w) => /^1?>/.test(w)) && others.every(isSilent), isCut: behind.some((program) => program !== 'cat' && program !== 'tee') }
}
function mayBeTest(all: string[]): boolean {
  const { words } = commandOf(all)
  return !testsNothing(programOf(words)) && mayRunTests(words, programOf)
}
/**
 * The commands of a line that somebody would ask about: its checks, and beside them what may be a run of tests. Without any of these it is all that the
 * line runs, as with a script of which only main knows that it runs tests.
 */
export function checksOf({ parts }: CommandLine): Array<{ part: Part; from: Part }> {
  const may = new Set(parts.filter((p) => p.kind === 'other' && mayBeTest(p.words)))
  const found = parts.filter((p) => p.kind !== 'other' || may.has(p))
  return (found.length > 0 ? found : parts).map((from) => {
    const { words, env } = from.kind === 'other' ? commandOf(from.words) : { words: [], env: [] }
    return { from, part: words.length === 0 ? from : { ...from, words, ...(env.length > 0 && { env }) } }
  })
}
/** A test command in all its clothes; undefined when it is none that the app knows. */
function testPartOf(all: string[]): (Command & Packaged) | undefined {
  const command = commandOf(all)
  const its = packageOf(command.words)
  return kindOf(its.words) === 'test' ? { ...command, ...its } : undefined
}

/** Whether the app looks at the code before and after it: only such a line can ever pass a step. */
export const isCheck = (text: string): boolean => readCommand(text).parts.some((p) => p.kind !== 'other')
/** It runs a script of package.json whose name says nothing of a check: only the script itself can say whether it runs tests. */
export const startsUnknownScript = (text: string): boolean => readCommand(text).parts.some((p) => p.kind === 'other' && scriptOf(p) !== undefined && !scriptOf(p)?.mayBeProgram)
/** Whether it may be a run of tests without being known as one. It never passes and never fails: nobody can tell. */
export const mayBeTests = (text: string): boolean => readCommand(text).mayTest === true

const NAMES: Record<Exclude<CheckKind, 'other'>, string> = { types: 'Types', lint: 'Lint', format: 'Format', build: 'Build', test: 'Tests' }

/** What a check is called that no plan has a name for. */
export const nameOf = (parts: readonly Part[]): string => [...new Set(parts.map((p) => (p.kind === 'other' ? (p.words[0] ?? 'Command') : NAMES[p.kind])))].join(', ') || NAMES.test

/** For the screen: one line. */
export const shownCommand = (text: string): string => plainText(text)
/** With its own line breaks and blanks, and a sign for each character that nobody would see. `isCut`: the log has only its beginning. */
export function commandText(text: string): { text: string; isCut?: true } {
  const isCut = CUT.test(text)
  return { text: showUnseen(text.replace(CUT, '…').replace(/\r\n?/g, '\n')), ...(isCut && { isCut }) }
}
