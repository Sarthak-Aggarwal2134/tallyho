// The numbers that a test runner prints at its end. Only they are kept; the output is not (it can hold secrets).

export interface TestCounts {
  passed: number
  failed: number
  /** Left out, by a mark in the code or by the command. Absent for none. */
  skipped?: number
  /** How many ends of a run the output has: more than one when several runners ran. */
  runs: number
  /** What is counted, when it is not tests: go counts packages. */
  of?: 'packages'
}

/**
 * A longer line is not read at all: no runner prints its numbers in one. The hook of a check waits for this, and with it every
 * terminal, so no pattern below may take more than one way through a line: the tests feed each reader lines made to be slow.
 */
const MAX_LINE = 500
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g

const numberBefore = (line: string, words: string): number => {
  const m = new RegExp(`(?:^|[^\\d.])(\\d{1,9}) (?:${words})\\b`).exec(line)
  return m ? Number(m[1]) : 0
}

type Reader = (lines: string[]) => TestCounts | undefined

const total = (lines: string[], words: string): number => lines.reduce((n, l) => n + numberBefore(l, words), 0)
const withSkipped = (c: TestCounts, skipped: number): TestCounts => (skipped > 0 ? { ...c, skipped } : c)

/** Of all lines that fit: what failed in any of them, and the fewest that passed in one. Each of `skipped` can stand in a line. */
function sum(lines: string[], fits: RegExp, failed: string, skipped: string[] = []): TestCounts | undefined {
  const all = lines.filter((l) => fits.test(l))
  if (all.length === 0) return undefined
  const counts = { passed: all.reduce((n, l) => Math.min(n, numberBefore(l, 'passed')), Infinity), failed: total(all, failed), runs: all.length }
  return withSkipped(counts, skipped.reduce((n, words) => n + total(all, words), 0))
}

/** `      Tests  1 failed | 211 passed (212)`; the line of the files before it counts a file that could not be read. */
const vitest: Reader = (lines) => {
  const tests = sum(lines, /^\s*Tests {2,}(?:\d+ (?:failed|passed|skipped|todo|expected fail)\b|no tests)/, 'failed', ['skipped', 'todo'])
  if (!tests) return undefined
  const files = sum(lines, /^\s*Test Files {2,}\d+ /, 'failed')
  const errors = sum(lines, /^\s*Errors {2,}\d+ errors?\b/, 'errors?')
  return { ...tests, failed: Math.max(tests.failed, files?.failed ?? 0, errors?.failed ?? 0) }
}
/** `Tests:       1 failed, 211 passed, 212 total` */
const jest: Reader = (lines) => {
  const tests = sum(lines, /^Tests: +\d+ .*\btotal$/, 'failed', ['skipped', 'todo'])
  const suites = sum(lines, /^Test Suites: +\d+ .*\btotal$/, 'failed')
  return tests && { ...tests, failed: Math.max(tests.failed, suites?.failed ?? 0) }
}
/** `==== 1 failed, 211 passed in 3.21s ====`, with -q without the signs. */
const pytest: Reader = (lines) => {
  const line = /^(?:=+ )?\d+ [a-z]+(?:, \d+ [a-z]+)* in [\d.]+s(?: \([\d:]+\))?(?: =+)?$/
  const tests = sum(lines, line, 'failed', ['skipped', 'deselected'])
  const errors = sum(lines, line, 'errors?')
  return tests && errors && { ...tests, failed: tests.failed + errors.failed }
}
/** One line for each word: `  1 failed`, `  211 passed (41s)`. */
const playwright: Reader = (lines) => {
  const passed = sum(lines, /^ {2}\d+ passed \([\d.]+m?s?m?\)$/, 'failed')
  const failed = sum(lines, /^ {2}\d+ failed$/, 'failed')
  const cut = sum(lines, /^ {2}\d+ (?:interrupted|did not run)$/, 'interrupted|did not run')
  if (!passed && !failed) return undefined
  const counts = { passed: passed?.passed ?? 0, failed: (failed?.failed ?? 0) + (cut?.failed ?? 0), runs: Math.max(passed?.runs ?? 0, failed?.runs ?? 0) }
  return withSkipped(counts, total(lines.filter((l) => /^ {2}\d+ skipped$/.test(l)), 'skipped'))
}
const goTest: Reader = (lines) => {
  const all = lines.filter((l) => /^ok +\t\S+\t/.test(l))
  const ok = all.filter((l) => !l.includes('[no tests to run]')).length
  const failed = lines.filter((l) => /^FAIL\t\S+/.test(l)).length
  return ok + failed === 0 ? undefined : withSkipped({ passed: ok, failed, runs: 1, of: 'packages' }, all.length - ok)
}
/** One line for each crate: they belong together. */
const cargo: Reader = (lines) => {
  const all = lines.filter((l) => /^test result: \w+\. \d+ passed; \d+ failed;/.test(l))
  if (all.length === 0) return undefined
  return withSkipped({ passed: total(all, 'passed'), failed: total(all, 'failed'), runs: 1 }, total(all, 'ignored'))
}

/** `ℹ pass 211`, or `# pass 211` as TAP. One that was cancelled did not pass. */
const nodeTest: Reader = (lines) => {
  const of = (word: string): number[] => lines.flatMap((l) => new RegExp(`^(?:ℹ|#) ${word} (\\d{1,9})$`).exec(l)?.[1] ?? []).map(Number)
  const [passed, failed] = [of('pass'), of('fail')]
  if (passed.length === 0 || failed.length === 0) return undefined
  const sum = (list: number[]): number => list.reduce((a, b) => a + b, 0)
  return withSkipped({ passed: Math.min(...passed), failed: sum(failed) + sum(of('cancelled')), runs: passed.length }, sum(of('skipped')) + sum(of('todo')))
}

/** Against an exit code of 0: it counts an error, it says that nothing was done, or the app has only a piece of it. */
export type Trouble = 'errors' | 'nothing' | 'cut'

const COUNTED = '[1-9][\\d,]{0,11}'
const ERRORS = [
  new RegExp(`(?:^|[^\\d.,])${COUNTED} (?:errors?|failures?|failed)\\b`, 'i'),
  new RegExp(`\\b(?:errors?|failed|failures?): {0,8}${COUNTED}\\b`, 'i'),
  /\berror(?: TS\d|\[\w{1,12}\]:|:)/i,
  /\bError [1-9]/,
  /^(?:npm ERR!|npm error|\[ERROR\]|BUILD FAILED|FAILED\b)/,
  /Code style issues|^would reformat /
]
/** A linter that counts no errors apart: any problem is one. */
const PROBLEMS = new RegExp(`(?:^|[^\\d.,])${COUNTED} problems?\\b`)
const NOTHING = [
  /\bis up to date\b/,
  /\bnothing to (?:be done|do|build|lint|check|compile)\b/i,
  /\bno (?:[a-z]{1,12} )?(?:files|tasks|projects|targets|inputs)(?: were| was| are)? (?:found|matching|matched|to|run|executed|processed|checked|linted|selected)\b/i,
  /\b(?:no staged files|0 files|dry[ -]run|non-dry build)\b/i,
  /\bSKIPPED\b/,
  /^\d+ actionable tasks?: \d+ up-to-date$/
]
const PIECE = [/^<persisted-output>|^Output too large \(/, /\[\d+ (?:lines|characters) truncated\]/]

const trouble = (lines: string[]): Trouble | undefined => {
  const says = (what: RegExp[]): boolean => lines.some((l) => what.some((w) => w.test(l)))
  if (says(ERRORS) || lines.some((l) => PROBLEMS.test(l) && !/\d errors?\b/.test(l))) return 'errors'
  return says(NOTHING) ? 'nothing' : says(PIECE) ? 'cut' : undefined
}

/**
 * Why a command never began to test: there is no such command, no such script, no such module, no such tests, it does not know an option, or it ended
 * before that for another reason (`start`, also for a word of a newer version).
 */
export const NEVER_BEGAN = ['command', 'script', 'module', 'tests', 'option', 'start'] as const
export type NeverBegan = (typeof NEVER_BEGAN)[number]
const NO_BEGINNING: Array<[NeverBegan, RegExp]> = [
  ['script', /^(?:npm (?:ERR!|error) )?\s{0,4}Missing script: |^\s{0,2}ERR_PNPM_NO_SCRIPT\b|^error:? (?:Script not found|Command) "[^"]{1,200}"(?: not found\.?)?$|^Couldn't find a script named |^(?:g?make(?:\[\d\])?: )?\*{3} No rule to make target /],
  ['command', /^\s{0,2}ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL\b.{0,20}Command "[^"]{1,200}" not found|^npm (?:ERR!|error) could not determine executable to run|^npm (?:ERR!|error) (?:code E404|404 )/],
  ['module', /^\S{0,200}python[\d.]{0,8}(?:\.exe)?: No module named |^\s{0,4}requireStack: \[\]/],
  ['tests', /\bno test specified\b|^(?:Error: )?No tests? (?:files )?found\b|^(?:=+ )?no tests ran in |^ERROR: file or directory not found: /],
  ['option', /^(?:CACError|error): unknown option|: error: unrecognized arguments: |^\s{0,4}● Unrecognized CLI Parameter|^error: unexpected argument |^flag provided but not defined: |Failed to load custom Reporter/i]
]
/** Of a check that ended with an error and printed no numbers. A suite that fails to load, or does not compile, has begun: that is red. */
const neverBegan = (lines: string[]): NeverBegan | undefined => NO_BEGINNING.find(([, what]) => lines.some((l) => what.test(l)))?.[0]

const READERS = { vitest, jest, pytest, playwright, goTest, cargo, nodeTest }
/** All that reads output, for the test that feeds each of them lines made to be slow. */
export const OUTPUT_READERS: Record<string, (lines: string[]) => unknown> = { ...READERS, trouble, neverBegan }

const linesOf = (output: string): string[] =>
  output
    .split(/\r\n|\r|\n/)
    .filter((l) => l.length <= MAX_LINE)
    .map((l) => l.replace(ANSI, ''))

/** What a step that is no test has to be free of. */
export const readTrouble = (output: string): Trouble | undefined => trouble(linesOf(output))

/** `code`: 126 and 127 are the shell's own words that there is nothing to run. */
export const readNeverBegan = (output: string, code: number): NeverBegan | undefined => (code === 126 || code === 127 ? 'command' : neverBegan(linesOf(output)))

/** Undefined when no known runner says how it ended. Two that both do are two runs. */
export function readCounts(output: string): TestCounts | undefined {
  const lines = linesOf(output)
  const found = Object.values(READERS).map((r) => r(lines)).filter((c) => c !== undefined)
  const first = found[0]
  if (!first || found.length === 1) return first
  const counts = { passed: Math.min(...found.map((c) => c.passed)), failed: Math.max(...found.map((c) => c.failed)), runs: found.reduce((n, c) => n + c.runs, 0) }
  return withSkipped(counts, found.reduce((n, c) => n + (c.skipped ?? 0), 0))
}

/** "1 failed, 211 passed, 3 skipped" */
export function countWords(c: TestCounts): string {
  const what = c.of === 'packages' ? (n: number) => ` ${n === 1 ? 'package' : 'packages'}` : () => ''
  return [...(c.failed > 0 ? [`${c.failed}${what(c.failed)} failed`] : []), `${c.passed}${what(c.passed)} passed`, ...(c.skipped ? [`${c.skipped}${what(c.skipped)} skipped`] : [])].join(', ')
}
