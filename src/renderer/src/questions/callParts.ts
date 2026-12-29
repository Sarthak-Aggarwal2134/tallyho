// A call of Claude's as it is drawn on its card: what kind it is in a sentence, and below it every field that it has. Nothing here is left
// out without a word, as the user allows what they see (docs/architecture/questions.md).
import { isTooMuch } from '@shared/questions'
import { seenName } from '@shared/sanitize'

type Input = Record<string, unknown>
type Line = readonly [sign: '-' | '+' | ' ', text: string]
/** `isText`: what reads like a number, a list or a yes or no is a text all the same, and the card says so. */
export type Part = { is: 'command'; text: string } | { is: 'lines'; lines: Line[] } | { is: 'field'; name: string; text: string; isText?: true }

const SAYS = new Map([
  ['Bash', 'wants to run a command'],
  ['Edit', 'wants to change a file'],
  ['NotebookEdit', 'wants to change a file'],
  ['Write', 'wants to write a file'],
  ['Read', 'wants to read a file'],
  ['Glob', 'wants to search for files'],
  ['Grep', 'wants to search in files'],
  ['WebFetch', 'wants to open a web page'],
  ['WebSearch', 'wants to search the web'],
  ['AskUserQuestion', 'asks you a question'],
  ['ExitPlanMode', 'has a plan ready']
])
const MCP = /^mcp__(.+?)__(.+)$/
const inWords = (name: string): string => seenName(name.replaceAll('_', ' '))

/** What stands behind "Claude" or the helper's kind. */
export function saysOf(tool: string | undefined): string {
  if (tool === undefined) return 'asks something'
  const [, server, name] = MCP.exec(tool) ?? []
  return SAYS.get(tool) ?? (server !== undefined && name !== undefined ? `wants to use ${inWords(server)}: ${inWords(name)}` : `wants to use ${seenName(tool)}`)
}

/** The old lines and the new ones, with what is the same at the beginning and at the end once. */
function changeOf(before: string, after: string): Line[] {
  const [old, now] = [before.split('\n'), after.split('\n')]
  const most = Math.min(old.length, now.length)
  let head = 0
  while (head < most && old[head] === now[head]) head++
  let tail = 0
  while (tail < most - head && old.at(-1 - tail) === now.at(-1 - tail)) tail++
  const same = (l: string): Line => [' ', l]
  return [...old.slice(0, head).map(same), ...old.slice(head, old.length - tail).map((l): Line => ['-', l]), ...now.slice(head, now.length - tail).map((l): Line => ['+', l]), ...old.slice(old.length - tail).map(same)]
}

const textOf = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v, null, 2))
/** A text that would look the same as another value: "false" beside false. */
function readsLikeValue(v: unknown): boolean {
  if (typeof v !== 'string') return false
  try {
    JSON.parse(v)
    return true
  } catch {
    return false
  }
}

function partsOf(tool: string, fields: Array<[string, unknown]>): Part[] {
  const has = (name: string): string | undefined => {
    const v = fields.find(([k]) => k === name)?.[1]
    return typeof v === 'string' ? v : undefined
  }
  const [before, after] = [has('old_string'), has('new_string')]
  const isEdit = tool === 'Edit' && before !== undefined && after !== undefined
  return [
    ...(MCP.test(tool) ? [{ is: 'field' as const, name: 'Tool', text: tool }] : []),
    ...fields.flatMap(([name, v]): Part[] => {
      if (isEdit && name === 'new_string') return []
      if (isEdit && name === 'old_string') return [{ is: 'lines', lines: changeOf(before, after) }]
      if (tool === 'Bash' && name === 'command' && typeof v === 'string') return [{ is: 'command', text: v }]
      if (tool === 'Write' && name === 'content' && typeof v === 'string') return [{ is: 'lines', lines: v.split('\n').map((l) => ['+', l]) }]
      return [{ is: 'field', name, text: textOf(v), ...(readsLikeValue(v) && { isText: true as const }) }]
    })
  ]
}

/** How main cuts a long text for the log (src/main/store/shortInput.ts). */
const CUT = / \[\d+ characters, SHA-256 [0-9a-f]{64}\]/g

/** `isWhole`: the input came from Claude Code itself, and not from the log, which has long texts cut. `cut`: what the card says of that. */
export function callOf(tool: string, input: Input, isWhole: boolean): { parts: Part[]; cut?: string } {
  if (isWhole) return { parts: partsOf(tool, Object.entries(input)) }
  const json = JSON.stringify(input)
  if (isTooMuch(json)) return { parts: [], cut: 'This call is too long to show here.' }
  const short = json.replace(CUT, '')
  return { parts: partsOf(tool, Object.entries(JSON.parse(short) as Input)), ...(short !== json && { cut: 'Only the beginning of a long text is shown here.' }) }
}
