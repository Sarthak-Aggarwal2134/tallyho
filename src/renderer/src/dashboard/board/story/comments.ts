// Which lines of a file are only a comment, by the marks of its language. Pure, and careful: where it cannot be told, as in a file of a kind that is not
// known here, a line is code.
interface Marks {
  /** Begins a comment that goes on to the end of the line. */
  line?: RegExp
  /** Around one that can go over several lines. */
  block?: [open: string, close: string]
  /** A text in three quotes says what a function does when it is the first thing in it. */
  hasDocs?: true
}
const HASH: Marks = { line: /^#(?!!)/ }
const SLASH: Marks = { line: /^\/\//, block: ['/*', '*/'] }
const KINDS: Array<[file: RegExp, marks: Marks]> = [
  [/\.pyi?$/i, { ...HASH, hasDocs: true }],
  [/(\.(rb|sh|bash|zsh|ya?ml|toml|tf|pl|r|exs?|mk)|(^|\/)(Dockerfile|Makefile|\.env[^/]*|\.gitignore))$/i, HASH],
  [/\.([cm]?[jt]sx?|java|kts?|go|rs|[ch]|cc|[ch]pp|cs|swift|scala|dart|php|scss|less|proto|groovy|gradle)$/i, SLASH],
  [/\.css$/i, { block: ['/*', '*/'] }],
  [/\.(sql|lua|hs)$/i, { line: /^--/ }],
  [/\.(html?|xml|svg|vue|svelte)$/i, { block: ['<!--', '-->'] }]
]
/** The words that tools read before a colon or "=", also with room behind it. Elsewhere such a word is only a word: "# failed: …". */
const TOOLS =
  'type|pylint|pyright|mypy|pytype|flake8|ruff|isort|fmt|yapf|black|coding|encoding|cython|distutils|frozen_string_literal|typed|rubocop|vim?|yaml-language-server|yamllint|renovate|checkov|cspell|globals?|exported|jshint|jslint|webpack\\w+|buildifier|gazelle|syntax|escape|check|jscpd|sonar'
/** It says something to a tool, so another one is another program: "//go:build", "# syntax=", "// @ts-expect-error". */
const STEERS = new RegExp(
  `^(?:\\/{2,3}|\\/\\*+|#+|--|<!--)\\s*(?:@\\w|(?!https?:)[a-z][\\w.-]*(?::|=)\\S|(?:${TOOLS})\\s*[:=]|globals?\\s|exported\\s|\\+build\\b|-\\*-|<reference|(?:eslint|prettier|biome|tslint|stylelint|noqa|nosec|nolint|noinspection|shellcheck|hadolint|swiftlint|ktlint|istanbul|c8|v8)\\b)`
)
const QUOTES = /"""|'''/

/** Takes the lines of one side of a file, one after the other, and says of each whether it is only a comment. */
export function commentReader(file: string): (text: string) => boolean {
  const marks = KINDS.find(([its]) => its.test(file))?.[1]
  if (!marks) return () => false
  const { line, block, hasDocs } = marks
  /** What ends the comment or the text that the line before stands in. */
  let until: { mark: string; isComment: boolean } | undefined
  /** The last line that says something. */
  let last: string | undefined
  return (text) => {
    const its = text.trim()
    if (its === '') return until?.isComment === true
    const before = last
    last = its
    if (until) {
      const { mark, isComment } = until
      const at = its.indexOf(mark)
      if (at < 0) return isComment
      until = undefined
      return isComment && its.slice(at + mark.length).trim() === ''
    }
    if (line?.test(its)) return !STEERS.test(its)
    if (block) {
      // In the middle of a page of React a comment stands in braces.
      const inner = /^\{\s*(\/\*.*\*\/)\s*\}$/.exec(its)?.[1] ?? its
      const [open, close] = block
      // Only at the beginning of a line: elsewhere the marks can stand in a text.
      if (!inner.startsWith(open)) return false
      const to = inner.indexOf(close, open.length)
      if (to < 0) until = { mark: close, isComment: true }
      return !STEERS.test(inner) && (to < 0 || to === inner.length - close.length)
    }
    const quotes = hasDocs && QUOTES.exec(its)
    if (!quotes) return false
    const [mark] = quotes
    const isOpen = its.split(mark).length % 2 === 0
    const isDocs = /^[rubf]{0,2}$/i.test(its.slice(0, quotes.index)) && (before === undefined ? false : before.endsWith(':'))
    if (isOpen) until = { mark, isComment: isDocs }
    return isDocs && (isOpen || its.endsWith(mark))
  }
}
