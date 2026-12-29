// Whether Claude Code's prompt is empty for certain. `mayHoldText()` in pasteGate.ts guesses by a count of keys, which is good enough for a
// draft that the user reads before Enter. A request that begins with "/" is a command only at the very beginning, so for it every key counts,
// and only what Claude Code itself told, or a key that clears the prompt, takes them away again. In any doubt there may be text.

/** What Claude does at the moment of a key, as its events say. Only `rests` is certain to have the prompt alone on screen. */
export type ClaudeNow = 'rests' | 'works' | 'asks'

export interface PromptWatch {
  /** Keys of the user, without their pastes. `isTwice`: the second of two quick presses of Escape. */
  keys(keys: string, claude: ClaudeNow, isTwice: boolean): void
  /** Text that was pasted, or a piece of it. `isOwn`: by the app. */
  pasted(text: string, isOwn: boolean): void
  /** Claude Code told of a prompt that was sent. */
  sent(prompt: string): void
  /**
   * The question whether to trust the folder stands there. It comes before the first prompt, and what the app pasted before it went nowhere.
   * Once the user has typed something it can only be words of the conversation, and nothing changes.
   */
  reset(): void
  mayHoldText(): boolean
  /** This very text of the app may still stand there, or may have been brought back. */
  mayHold(own: string): boolean
}

interface Line {
  /** What it holds, as far as the keys tell. */
  text: string
  /** False once a key came whose effect only the terminal shows, such as an arrow or Tab. */
  isKnown: boolean
  /** Where the last paste ends in `text`: one Backspace can take all of it. */
  pasteEnd: number
  /** What the app has pasted into it. */
  own: string[]
  /** Before Escape was pressed once it had text for certain, and no list was open that takes the first press. */
  hadText?: boolean
}
/** Enter was pressed on it. That can also have chosen a file of the `@` list, and then nothing was sent. */
interface Entered extends Line {
  wasAtRest: boolean
  at: number
}

/** What a terminal sends by itself: whether it has the focus, where the cursor and the mouse are, what it is. */
const REPLY = String.raw`\x1b\[M[\s\S]{3}|\x1b\[<[0-9;]*[Mm]|\x1b\[[IO]|\x1b\[[?>=]?[0-9;]*(?:\$y|[cRnt])|\x1b\[\?[0-9;]*u|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\|$)|\x1b[P^_X][\s\S]*?(?:\x1b\\|$)`
const REPLIES = new RegExp(REPLY, 'g')
/** The reports of the mouse, with what it did in the first number, or the first character. */
const MOUSE = /\x1b\[<(\d+);[0-9;]*[Mm]|\x1b\[M([\s\S])[\s\S]{2}/g
/** What the number says of a move and of the wheel. Without either a button went down or up. */
const MOVES_OR_WHEEL = 32 | 64
/**
 * Whether the user has done something in the terminal that can answer a question there: a key, arrows and Esc among them, a paste, or a
 * button of the mouse, as Claude Code's full screen takes a click on an answer. Not the terminal's own reports, a move or the wheel.
 */
export const isByUser = (data: string): boolean =>
  data.replace(REPLIES, '') !== '' || [...data.matchAll(MOUSE)].some(([, code, char]) => ((code === undefined ? char!.charCodeAt(0) - 32 : Number(code)) & MOVES_OR_WHEEL) === 0)
/** One key each: a sequence, Option with another key, or a character. */
const KEYS = /\x1b\[[0-9;:<=>?]*[ -/]*[@-~]|\x1bO[\s\S]|\x1b[^\x1b]|[\s\S]/gu
/** Keys that can bring back what was in the prompt before: Up, Ctrl+P, Ctrl+R, Ctrl+S, and Escape, which stops Claude. */
const BRINGS_BACK = new Set(['\x1b[A', '\x1bOA', '\x10', '\x12', '\x13', '\x1b'])
/** The end of a text by which Claude Code opens a list: of commands, or of files. */
const OPENS_LIST = /(?:^\/|(?:^|\s)@)\S*$/
/** The events of a prompt come a moment after its Enter. Ctrl+C in between stops that turn, and its words can come back. */
const JUST_SENT_MS = 1000

const squeezed = (text: string): string => text.replace(/\s+/g, '')
/** Claude Code tells of a command with its name in front or without. */
const isSame = (typed: string, prompt: string): boolean => {
  const sent = squeezed(prompt)
  return sent !== '' && (squeezed(typed) === sent || (typed.startsWith('/') && squeezed(typed.replace(/^\/\S+/, '')) === sent))
}

export function createPromptWatch(now: () => number = Date.now): PromptWatch {
  /** Undefined: nothing at all came since the prompt was empty. */
  let line: Line | undefined
  let entered: Entered[] = []
  /** What the app pasted earlier, which one of `BRINGS_BACK` can fetch. */
  let gone: string[] = []
  /** Ctrl+S has put text aside. It comes back with the next one, and may do so by itself once something was sent. */
  let mayBeAside = false
  let ownAside: string[] = []
  let isAsideSince = false
  /** Ctrl+C leaves the search first, and that gives back what was there. */
  let isSearching = false
  let hasTyped = false
  /** A line that was entered at work, and whose event was not seen, can still wait for the end of a turn. */
  let mayWait = false

  const touch = (): Line => (line ??= { text: '', isKnown: true, pasteEnd: 0, own: [] })
  const away = (parts: Line[]): void => void (gone = [...new Set([...gone, ...parts.flatMap((p) => p.own)])])
  function clear(): void {
    mayWait ||= entered.some((p) => !p.wasAtRest)
    away([...entered, ...(line ? [line] : [])])
    entered = []
    line = undefined
  }
  function add(text: string): void {
    const l = touch()
    if (l.isKnown) l.text += text
  }
  const hasText = (l: Line | undefined): boolean => l !== undefined && l.isKnown && l.text.trim() !== '' && !OPENS_LIST.test(l.text)
  function unknown(key: string): void {
    const l = touch()
    if (key === '\x1b') l.hadText = hasText(l)
    l.isKnown = false
    if (BRINGS_BACK.has(key)) l.own.push(...gone, ...entered.flatMap((p) => p.own))
  }
  /** The first Ctrl+S leaves an empty prompt whatever was there, but as a key it is one all the same. */
  function aside(): void {
    const parts = [...entered, touch()]
    ownAside = [...new Set([...ownAside, ...parts.flatMap((p) => p.own)])]
    isAsideSince = true
    if (mayBeAside) return unknown('\x13')
    away(parts)
    for (const p of parts) Object.assign(p, { own: [], isKnown: false })
    mayBeAside = true
  }
  function back(): void {
    const l = touch()
    if (!l.isKnown || l.text === '') return
    if (l.text.length <= l.pasteEnd) l.isKnown = false
    else l.text = l.text.slice(0, (l.text.codePointAt(l.text.length - 2) ?? 0) > 0xffff ? -2 : -1)
  }
  function enter(isAtRest: boolean): void {
    if (line?.isKnown && line.text.endsWith('\\')) {
      // Behind a backslash it only begins a new line.
      line.text = `${line.text.slice(0, -1)}\n`
    } else if (line || entered.length > 0) {
      entered.push({ ...touch(), wasAtRest: isAtRest, at: now() })
      // What was put aside can stand there now.
      line = mayBeAside ? { text: '', isKnown: false, pasteEnd: 0, own: [...ownAside] } : undefined
      isAsideSince = false
    }
  }

  return {
    keys(raw, claude, isTwice) {
      const keys = raw.replace(REPLIES, '')
      if (keys === '') return
      if (claude === 'asks') {
        // They go to the question. Letters can be for its answer or for the prompt, once the answer is given and nothing has told of it.
        if (/[^\x00-\x1f\x7f0-9 ]/.test(keys.replace(/\x1b(?:\[[0-9;:<=>?]*[ -/]*[@-~]|O[\s\S])/g, ''))) touch().isKnown = false
        return
      }
      hasTyped = true
      const isAtRest = claude === 'rests'
      if (isTwice || keys === '\x1b\x1b') {
        // With text it clears the prompt, without it another list opens. At work the first one stops Claude.
        const hadText = keys === '\x1b\x1b' ? hasText(line) : line?.hadText
        if (isAtRest && hadText && entered.length === 0) clear()
        else unknown('\x1b')
        return
      }
      for (const key of keys.match(KEYS) ?? []) {
        if (key === '\r') enter(isAtRest)
        else if (key === '\x1b\r') add('\n')
        else if (key === '\x7f') back()
        else if (key === '\x03') {
          // At work it stops Claude, and the text stays.
          const last = entered.at(-1)
          if (isSearching || !isAtRest || (last && now() - last.at < JUST_SENT_MS)) unknown(key)
          else clear()
          isSearching = false
        } else if (key === '\x13') aside()
        else if (key.length <= 2 && key >= ' ' && key !== '\x7f' && !key.startsWith('\x1b')) add(key)
        else {
          if (key === '\x12') isSearching = true
          unknown(key)
        }
      }
    },
    pasted(text, isOwn) {
      hasTyped ||= !isOwn
      add(text)
      const l = touch()
      l.pasteEnd = l.text.length
      if (isOwn) l.own.push(text)
    },
    sent(prompt) {
      if (entered.length === 0) return
      const whole = squeezed(prompt)
      // At rest each Enter is dealt with at once, so what was sent is all that was there, with the names of files that a list has put in.
      // Nobody typed one that begins with "<". Of a line that is not known it can also be the event of one before, which was late or waited.
      const isIn = (p: Entered): boolean => isSame(p.text, prompt) || (whole.includes(squeezed(p.text)) && (p.text === '' || p.text.trim() !== '')) || (p.pasteEnd > 0 && whole.includes('[Pastedtext'))
      const isAll = !whole.startsWith('<') && !mayWait && entered.every((p) => p.wasAtRest && (p.isKnown || entered.length === 1) && isIn(p))
      // At work it can be one that waited: one Enter by itself, or several that went together. What came after those is still a question.
      const until = entered.findIndex((_, to) =>
        entered.slice(0, to + 1).some((_part, from) => {
          const parts = entered.slice(from, to + 1)
          return parts.every((p) => p.isKnown) && isSame(parts.map((p) => p.text).join(''), prompt)
        })
      )
      const over = entered.splice(0, isAll ? entered.length : until + 1)
      away(over)
      mayWait ||= over.slice(0, -1).some((p) => !p.wasAtRest)
      // If it comes back by itself, it has done so with that.
      if (over.length > 0 && !isAsideSince) ownAside = []
    },
    reset() {
      if (hasTyped) return
      entered = []
      line = undefined
    },
    mayHoldText: () => line !== undefined || entered.length > 0,
    mayHold: (own) => [...entered, ...(line ? [line] : [])].some((p) => p.own.includes(own))
  }
}
