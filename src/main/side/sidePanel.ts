// The last line of an answer, `<panel>{"choices":[…],"next":[…],"forMain":"…"}</panel>`: buttons and words for the main session. It is
// never shown as words, also not while it is being written, and one that cannot be read is left out.
import { MAX_BUTTON_CHARS, MAX_CHOICES, MAX_FOR_MAIN_CHARS, MAX_NEXT, type SideTurn } from '@shared/sideChat'
import { plainParagraphs, plainText } from '@shared/sanitize'
import { shorten } from '@shared/text'

export type Panel = Pick<SideTurn, 'choices' | 'next' | 'forMain'>

const OPEN = '<panel>'
const CLOSE = '</panel>'

function buttons(value: unknown, max: number): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const words = value.flatMap((v) => (typeof v === 'string' ? [shorten(plainText(v), MAX_BUTTON_CHARS)] : [])).filter((v) => v !== '')
  return words.length === 0 ? undefined : [...new Set(words)].slice(0, max)
}

/** Without what would make a command of it in Claude Code's prompt. Taken off here, so that the user is shown what will be typed. */
function forTheMain(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const words = plainParagraphs(value).replace(/^[\s/!#]+/, '')
  return words === '' ? undefined : shorten(words, MAX_FOR_MAIN_CHARS)
}

function readPanel(json: string): Panel | undefined {
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    return undefined
  }
  if (typeof value !== 'object' || value === null) return undefined
  const given = value as Record<string, unknown>
  const [choices, next, forMain] = [buttons(given['choices'], MAX_CHOICES), buttons(given['next'], MAX_NEXT), forTheMain(given['forMain'])]
  if (!choices && !next && forMain === undefined) return undefined
  return { ...(choices && { choices }), ...(next && { next }), ...(forMain !== undefined && { forMain }) }
}

/**
 * Only the very last line can be one, with nothing else in it: one that stands anywhere else is quoted, and what others wrote into a
 * file must not become what Claude proposes. A last line that has only begun to be one is held back.
 */
export function takePanel(text: string): { text: string; panel?: Panel } {
  const all = text.trimEnd()
  const from = all.lastIndexOf('\n') + 1
  const line = all.slice(from).trimStart()
  const isBegun = line !== '' && OPEN.startsWith(line)
  if (!isBegun && !/^<panel>\s*\{/.test(line)) return { text: all }
  const end = line.indexOf(CLOSE)
  if (end !== -1 && end + CLOSE.length < line.length) return { text: all }
  const panel = end === -1 ? undefined : readPanel(line.slice(OPEN.length, end))
  return { text: all.slice(0, from).trimEnd(), ...(panel && { panel }) }
}
