// The signs with which Slack makes words *bold*, _italic_ or ~struck through~: a look of the words, and no characters to read. They are
// taken as Slack takes them: around words of one line, and not in the middle of a name, a path or a sum. In doubt a text stays as typed.
import type { SlackPart } from './slackThread'

const LOOKS = { '*': 'bold', _: 'italic', '~': 'strike' } as const
type Sign = keyof typeof LOOKS
type Look = Partial<Record<(typeof LOOKS)[Sign], true>>

const isSign = (c: string | undefined): c is Sign => c !== undefined && c in LOOKS
/** Right before or behind a pair these say that it is none: `a*b*`, `src/*.ts`, `~5-~10`. */
const JOINS_BEFORE = /[\p{L}\p{N}\p{M}\\/.@#&=+%$]/u
const JOINS_AFTER = /[\p{L}\p{N}\p{M}\\/@#=+$]/u
/** `*.ts`, `~/one`: a path or a pattern begins so, and no words do. */
const BEGINS_NO_WORDS = /[\s./\\]/

interface Pair {
  from: number
  to: number
  sign: Sign
}

/** The pairs of signs in `text` from `start` to `end`. `isInside`: that is all that stands between two others. */
function pairsIn(text: string, start: number, end: number, isInside: boolean, found: Pair[]): void {
  // What stands between two signs is of one line.
  let lineEnd = isInside ? end : -1
  for (let i = start; i < end; i++) {
    const sign = text[i]
    if (!isSign(sign)) continue
    if (lineEnd < i) {
      const at = text.indexOf('\n', i)
      lineEnd = at < 0 || at > end ? end : at
    }
    const [before, close] = [text[i - 1], text.indexOf(sign, i + 1)]
    if (close < 0 || close >= lineEnd || before === sign || (before !== undefined && JOINS_BEFORE.test(before))) continue
    const after = text[close + 1]
    const words = text.slice(i + 1, close)
    if (words.trim() === '' || after === sign || (after !== undefined && JOINS_AFTER.test(after))) continue
    // Some apps write "*_ Hello _*": with spaces it is a pair only when it fills another one.
    const isWhole = isInside && i === start && close === end - 1
    if (!isWhole && (BEGINS_NO_WORDS.test(words[0]!) || /\s$/.test(words))) continue
    found.push({ from: i, to: close, sign })
    pairsIn(text, i + 1, close, true, found)
    i = close
  }
}

/**
 * The parts of a message (`slackParts`) without these signs, each part with the look they gave it. Names, links and code are never looked
 * into, and stay whole. The same parts when there is no pair.
 */
export function readSigns(parts: SlackPart[]): SlackPart[] {
  // One letter for each character of what is no text, so that a pair can go around it; code of several lines ends a line.
  const text = parts.map((p) => (p.kind === 'text' ? p.text : (p.text.includes('\n') ? '\n' : 'x').repeat(p.text.length))).join('')
  const pairs: Pair[] = []
  pairsIn(text, 0, text.length, false, pairs)
  if (pairs.length === 0) return parts

  const gone = new Set<number>()
  /** Where a look begins and ends. */
  const turns = new Map<number, Look>()
  const looks = new Map<number, { sign: Sign; isOn: boolean }>()
  for (const { from, to, sign } of pairs) {
    looks.set(from, { sign, isOn: true }).set(to, { sign, isOn: false })
    gone.add(from).add(to)
    for (let i = from + 1; i < to && /\s/.test(text[i]!); i++) gone.add(i)
    for (let i = to - 1; i > from && /\s/.test(text[i]!); i--) gone.add(i)
  }
  let look: Look = {}
  for (const [at, { sign, isOn }] of [...looks].sort(([a], [b]) => a - b)) {
    look = { ...look }
    if (isOn) look[LOOKS[sign]] = true
    else delete look[LOOKS[sign]]
    turns.set(at, look)
  }

  const shown: SlackPart[] = []
  let [at, now]: [number, Look] = [0, {}]
  for (const part of parts) {
    if (part.kind !== 'text') {
      shown.push({ ...part, ...now })
      at += part.text.length
      continue
    }
    let run = ''
    const end = (): void => {
      if (run !== '') shown.push({ kind: 'text', text: run, ...now })
      run = ''
    }
    for (let i = 0; i < part.text.length; i++, at++) {
      const next = turns.get(at)
      if (next) {
        end()
        now = next
      }
      if (!gone.has(at)) run += part.text[i]
    }
    end()
  }
  return shown
}
