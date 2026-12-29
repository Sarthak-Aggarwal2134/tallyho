// How many tests a change has more than before, by its lines. The first line of a test looks another way in each language. What is not known here is not
// guessed at.
import type { DiffHunk } from '@shared/diff'
import { commentReader } from './comments'

/** `mark`: what stands above the first line of a test, once or several times. */
const LANGUAGES: Array<[file: RegExp, first: RegExp, mark?: RegExp]> = [
  // One that is left out (`skip`, `todo`) runs nothing.
  [/\.([cm]?[jt]sx?|vue|svelte)$/i, /^(?:it|test)(?:\.(?:only|each|for|concurrent|sequential|fails|failing|runIf|skipIf))*\s*[(`]/],
  [/\.py$/i, /^(?:async\s+)?def\s+test\w*\s*\(/],
  [/\.go$/i, /^func\s+(?:Test|Fuzz)\w*\s*\(/],
  [/\.(java|kts?|groovy|scala)$/i, /^@(?:\w+\.)*(?:Test|ParameterizedTest|RepeatedTest)\b/],
  [/\.cs$/i, /^$/, /^\[(?:Fact|Theory|Test|TestMethod|TestCase|TestCaseSource)\b/],
  [/\.rs$/i, /^#\[(?:\w+::)*test\b/],
  [/\.rb$/i, /^(?:(?:it|specify|scenario|test)\s+['"]|def\s+test_)/],
  [/\.swift$/i, /^(?:@Test\b|(?:\w+\s+)*func\s+test\w*\s*\()/],
  [/\.php$/i, /^(?:\w+\s+)*function\s+test\w*\s*\(/, /^(?:#\[(?:\w*\\)*Test\b|\/?\*+\s*@test\b)/]
]
/** What stands among tests and has none. */
const DATA = /\.(json|jsonl|snap|txt|md|csv|tsv|ya?ml|toml|xml|html?|css|sql|lock|png|jpe?g|gif|svg|webp|pdf|zip|gz|bin|golden|ini|cfg|env)$/i
const languageOf = (file: string): (typeof LANGUAGES)[number] | undefined => LANGUAGES.find(([its]) => its.test(file))
/** One that ran nothing before, and only does now. */
const LEFT_OUT = /^(?:x(?:it|test|specify)|(?:it|test)(?:\.\w+)*\.(?:skip|todo)(?:\.\w+)*)\s*\(/
const titleOf = (line: string): string => line.slice(line.indexOf('('))
/** It begins what the marks stand above. */
const BEGINS = /^[^[#@*/].*\(/

/** `no`: it can have tests, and nobody here knows how one looks. */
export const isCountable = (file: string): 'yes' | 'data' | 'no' => (languageOf(file) ? 'yes' : DATA.test(file) ? 'data' : 'no')

/** Those that came less those that went: one that only has another name is no new one. */
export function testsMore(hunks: readonly DiffHunk[], file: string): number {
  const [, first, mark] = languageOf(file) ?? []
  if (!first) return 0
  let more = 0
  for (const h of hunks) {
    const leftOut = new Set(h.lines.filter((l) => l[0] === '-' && LEFT_OUT.test(l.slice(1).trim())).map((l) => titleOf(l.slice(1).trim())))
    // Before and now are two texts, and each has the lines between them.
    for (const [sign, by] of [['-', -1], ['+', 1]] as const) {
      const isComment = commentReader(file)
      let isMarked = false
      for (const l of h.lines) {
        if (l[0] !== sign && l[0] !== ' ') continue
        const [text, isQuiet] = [l.slice(1).trim(), isComment(l.slice(1))]
        const isMark = mark?.test(text) === true
        if (isQuiet && !isMark) continue
        const isTest = isMark || first.test(text)
        if (isTest && !isMarked && l[0] === sign && !(sign === '+' && leftOut.has(titleOf(text)))) more += by
        if (isMark) isMarked = true
        else if (BEGINS.test(text)) isMarked = false
      }
    }
  }
  return more
}
