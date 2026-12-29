// When the app may paste into a Claude Code terminal (R4, R9). Pure byte heuristics over the pty's output and the
// user's input; every doubt keeps the gate shut, because a paste must never land in a question of Claude Code's own.
import { createPromptWatch, type ClaudeNow } from './promptWatch'

/**
 * The words of the question whether to trust a folder, without their spaces: Claude Code draws them by moving the cursor from word to
 * word, so there are none in its output. In a repository it asks for that and not for the folder (both recorded with 2.1.358,
 * tests/fixtures/terminal/trust-question.json). "No, exit" is an answer of each such question, also of one in other words.
 */
const TRUST_PATTERN = /trust(?:this|everylisted)(?:folder|repo|directory|project|workspace|worktree)|no,exit/i
const withoutSpaces = (text: string): string => text.replace(/\s+/g, '')
/** Whether this text would look like the trust question when a prompt shows it. */
export const readsLikeQuestion = (text: string): boolean => TRUST_PATTERN.test(withoutSpaces(text))
const PLAIN_TAIL = 500

/** Questions to the terminal itself (the cursor, its kind, its keys) and nothing that is drawn: a program that waits for a key can ask on and on. */
export const onlyAsksTerminal = (chunk: string): boolean => /^(?:\x1b\[(?:\??6n|[>=]?0?c|>0?q|\?u))+$/.test(chunk)

/**
 * The words of the question whether to go on with all of a long conversation, or with a summary of it: its title, or its two answers
 * together. Built from Claude Code's documents and from the texts in 2.1.358. Nobody has seen it: the documents name the plans Pro, Max
 * and Ultra, and on a Team plan it did not come.
 */
const RESUME_PATTERN = /resumethisconversation\?|resumefromsummary.{0,300}?resumefullsessionas-is/gi
/**
 * The prompt between its two lines, as 2.1.358 draws it below a conversation (recorded in the same file). The question marks its answers
 * with the same sign, and nobody knows its lines, so one with an answer behind the sign is no prompt.
 */
const PROMPT_PATTERN = /─{2,}❯(?!(?:\d\.)?(?:resume|startanewconversation))[^─]{0,300}─{2,}/gi
/** Where the last match begins and ends. */
const lastOf = (pattern: RegExp, text: string): { at: number; end: number } => {
  const m = [...text.matchAll(pattern)].at(-1)
  return m ? { at: m.index, end: m.index + m[0].length } : { at: -1, end: 0 }
}
/** An unterminated escape sequence longer than this is not held back any more (a broken stream must not stall the scan). */
const MAX_PENDING = 64

/**
 * Escape sequences, so only what a person reads is left: CSI with any parameter class `[0-9;:<=>?]` and intermediates;
 * OSC to BEL or ST; DCS, SOS, PM and APC strings to ST, or to the end when unterminated; SS3 (ESC O + one byte); any other
 * two-byte escape.
 */
const ESCAPES = String.raw`\x1b\[[0-9;:<=>?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\|$)|\x1b[P^_X][\s\S]*?(?:\x1b\\|$)|\x1bO[\s\S]|\x1b[ -~]`
const OUTPUT_ESCAPES = new RegExp(ESCAPES, 'g')
/** In what the user's terminal sends, also X10 mouse reports (ESC [ M + three raw bytes), which look like typing otherwise. */
const INPUT_ESCAPES = new RegExp(String.raw`\x1b\[M[\s\S]{3}|${ESCAPES}`, 'g')

/** Terminal output without its escape sequences. */
export const stripAnsi = (s: string): string => s.replace(OUTPUT_ESCAPES, '')

/** Is the escape sequence that starts at `s[0]` (an ESC) complete? */
function completeEscape(s: string): boolean {
  if (s.length < 2) return false
  const kind = s[1]
  if (kind === '[') return /^\x1b\[[0-9;:<=>?]*[ -/]*[@-~]/.test(s)
  if (kind === ']') return /^\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/.test(s)
  if (kind === 'P' || kind === '^' || kind === '_' || kind === 'X') return /^\x1b[P^_X][\s\S]*?\x1b\\/.test(s)
  if (kind === 'O') return s.length >= 3
  return true
}

/** Splits off an escape sequence cut off at the end of the output so far; it is read again with the next chunk. */
export function holdBackPartial(s: string): { complete: string; partial: string } {
  // Inside a DCS or OSC string an ESC only starts its terminator, so the last ESC is where an unfinished sequence begins.
  const at = s.lastIndexOf('\x1b')
  if (at === -1) return { complete: s, partial: '' }
  const rest = s.slice(at)
  if (rest.length > MAX_PENDING || completeEscape(rest)) return { complete: s, partial: '' }
  return { complete: s.slice(0, at), partial: rest }
}

/**
 * Did the person type or paste something? Terminal auto-replies (device attributes, cursor and mouse reports, focus in/out,
 * XTVERSION) are only escape sequences.
 */
export function isUserAnswer(data: string): boolean {
  return /[\x20-\x7e\u00a0-\uffff\r]/.test(data.replace(INPUT_ESCAPES, ''))
}

/**
 * Keys that choose an option of the trust dialog: Enter, or a digit where the options have numbers. Any other key, and any
 * paste, leaves it waiting (Claude Code 2.1.355 does not even draw it again), and what is wrongly taken for no answer only
 * keeps the gate shut.
 */
const choosesOption = (keys: string): boolean => /[\r0-9]/.test(holdBackPartial(keys).complete.replace(INPUT_ESCAPES, ''))

/** Keys that take all of it away, or as good as: Enter sends it, Ctrl+C and Ctrl+U clear it, Ctrl+W and Option+Backspace take a word. */
const CLEARS = new Set(['\r', '\x03', '\x15', '\x17'])

export interface PasteGate {
  /** Every chunk of terminal output, in order. */
  output(chunk: string): void
  /** What the user typed or pasted. True when keys in it answered a question that was waiting. `claude`: what it does now, as its events say. */
  input(data: string, claude?: ClaudeNow): boolean
  /** The user's own paste is under way: a long one arrives in pieces, and anything in between would become part of it. */
  pasting(): boolean
  /** Its end did not come: go on without it. */
  forgetPaste(): void
  /** A trust dialog waits for the user's answer. */
  asking(): boolean
  /** The question whether to go on with a long conversation waits, as far as its words can tell. */
  askingToResume(): boolean
  /** A prompt was drawn already: what the app has typed since then went into it. */
  hasPrompt(): boolean
  /**
   * A paste may be written now: bracketed paste is on, no question of these two waits for the user, and no paste of theirs is under way. Never
   * before it is on: Claude Code keeps what comes earlier for its prompt, and swallows what comes between that and its trust question
   * (measured, 2.1.356). So what is pasted again after a late question can only be there once.
   */
  open(): boolean
  /** The app has pasted this. */
  filled(text: string): void
  /**
   * A prompt was sent: Claude Code said so itself. That says nothing of what the prompt holds now: it may be one that waited for the end
   * of the turn, or that nobody typed. Enter has taken away already what went with it. `isEmpty()` looks at its words.
   */
  sent(prompt: string): void
  /**
   * The prompt may hold text that was not sent yet, of the app or of the user: a command that is pasted behind it would be a part
   * of that text. A count of keys, and no more than a guess: what the user brings back from the history is not seen, nor an open list
   * such as that of `/model`. Nothing is
   * sent on it, so where it is wrong the user sees it in the terminal.
   */
  mayHoldText(): boolean
  /** The prompt is empty for certain (promptWatch.ts): what a request that begins with "/" needs. */
  isEmpty(): boolean
  /** This very text of the app may stand there, not sent. */
  mayHold(own: string): boolean
}

/** The start (0) and the end (1) of a paste. */
const PASTE_MARKERS = /\x1b\[20([01])~/g
const MARKER_LENGTH = 6

/** Two Escapes clear the prompt only right after each other. Claude Code does not say how long it waits; with a shorter time there may only be a doubt too many. */
const TWICE_MS = 500

/** `canAskToResume`: the process goes on with a saved conversation. Only then can that question come, and only before its first prompt. */
export function createPasteGate({ canAskToResume = false, now = Date.now }: { canAskToResume?: boolean; now?: () => number } = {}): PasteGate {
  let partial = ''
  let plain = ''
  let bracketed = false
  let trustWaiting = false
  let resumeWaiting = false
  let hasPrompt = false
  /** As `plain`, for the words of the question about resuming and for the prompt. */
  let unread = ''
  let pasting = false
  /** The end of what was typed so far, one short of a marker: a piece can end inside one. */
  let typed = ''
  /** How many keys and pastes the prompt may hold. A paste is one: Claude Code can show it as one piece, which one Backspace takes away. */
  let held = 0
  /** Put aside with Ctrl+S, which brings it back when it is pressed again. */
  let isAside = false
  /** When Escape was pressed, as long as no other key came. */
  let escapeAt: number | undefined
  let lastKey = ''
  const prompt = createPromptWatch(now)

  /** Gives whether they were the second of two quick presses of Escape. */
  function followKeys(keys: string, claude: ClaudeNow): boolean {
    const isEscape = keys === '\x1b'
    const isTwice = isEscape && escapeAt !== undefined && now() - escapeAt <= TWICE_MS
    if (keys === '\x1b\x1b' || isTwice) held = 0
    escapeAt = isEscape && !isTwice ? now() : undefined
    // Option with Backspace, and with Enter, which only begins a new line.
    const text = holdBackPartial(keys).complete.replaceAll('\x1b\x7f', '\x17').replaceAll('\x1b\r', ' ').replace(INPUT_ESCAPES, '')
    // It chooses an answer.
    if (claude === 'asks' && /^[0-9]$/.test(text)) return isTwice
    for (const key of text) {
      const before = lastKey
      lastKey = key
      // Behind a backslash Enter only begins a new line.
      if (key === '\r' && before === '\\') continue
      if (CLEARS.has(key)) held = 0
      else if (key === '\x7f') held = Math.max(0, held - 1)
      else if (key === '\x13') {
        const [now, aside] = [held > 0, isAside]
        held = !now && aside ? 1 : 0
        isAside = now
      } else if (key >= ' ') held++
    }
    return isTwice
  }

  /**
   * A conversation that is drawn again can have the very words in it. Below that comes the prompt, and below the question there is none:
   * so what was drawn last says which of the two it is.
   */
  function followResume(text: string): void {
    unread += text
    const words = lastOf(RESUME_PATTERN, unread)
    const prompt = lastOf(PROMPT_PATTERN, unread)
    if (prompt.at >= 0) hasPrompt = true
    if (words.at >= 0 || prompt.at >= 0) resumeWaiting = words.at > prompt.at
    unread = unread.slice(Math.max(words.end, prompt.end)).slice(-PLAIN_TAIL)
  }
  function noMoreResume(): void {
    canAskToResume = false
    resumeWaiting = false
  }

  return {
    output(chunk) {
      const { complete, partial: rest } = holdBackPartial(partial + chunk)
      partial = rest
      // Bracketed paste, also as one of several modes (`ESC[?1004;2004h`); the last one wins.
      for (const m of complete.matchAll(/\x1b\[\?([0-9;]*)([hl])/g)) {
        if ((m[1] ?? '').split(';').includes('2004')) bracketed = m[2] === 'h'
      }
      // Always watched, also after an answer: a dialog drawn again waits for the user again.
      const text = withoutSpaces(stripAnsi(complete))
      if (canAskToResume) followResume(text)
      plain += text
      if (plain.length > PLAIN_TAIL) plain = plain.slice(-PLAIN_TAIL)
      if (TRUST_PATTERN.test(plain)) {
        trustWaiting = true
        plain = ''
        // It stands before the first prompt, and what was pasted before it went nowhere.
        held = 0
        prompt.reset()
      }
    },
    input(data, claude = 'rests') {
      const recent = typed + data
      /** `data` in the order it came, cut where a paste begins or ends. */
      const parts: Array<{ text: string; isPaste: boolean }> = []
      let begins = 0
      let at = typed.length
      for (const marker of recent.matchAll(PASTE_MARKERS)) {
        parts.push({ text: recent.slice(at, marker.index), isPaste: pasting })
        pasting = marker[1] === '0'
        if (pasting) begins++
        at = marker.index + MARKER_LENGTH
      }
      parts.push({ text: recent.slice(at), isPaste: pasting })
      const keys = parts.filter((p) => !p.isPaste).map((p) => p.text).join('')
      typed = recent.slice(1 - MARKER_LENGTH)
      const doing = trustWaiting || resumeWaiting ? 'asks' : claude
      let isTwice = false
      if (!trustWaiting) {
        isTwice = followKeys(keys, doing)
        held += begins
      }
      for (const { text, isPaste } of parts) {
        if (text === '') continue
        if (isPaste) prompt.pasted(text, false)
        else prompt.keys(text, doing, isTwice)
      }
      if ((!trustWaiting && !resumeWaiting) || !choosesOption(keys)) return false
      // The trust question comes first, and its answer is none to the other.
      if (trustWaiting) {
        trustWaiting = false
        plain = ''
      } else if (keys.includes('\r')) noMoreResume()
      // Nobody knows whether its answers have numbers: when it is drawn again, it still waits.
      else resumeWaiting = false
      return true
    },
    pasting: () => pasting,
    forgetPaste: () => void (pasting = false),
    asking: () => trustWaiting,
    askingToResume: () => resumeWaiting,
    hasPrompt: () => hasPrompt,
    open: () => bracketed && !trustWaiting && !resumeWaiting && !pasting,
    filled(text) {
      held++
      prompt.pasted(text, true)
    },
    sent(words) {
      noMoreResume()
      prompt.sent(words)
    },
    mayHoldText: () => held > 0,
    isEmpty: () => !prompt.mayHoldText(),
    mayHold: (own) => prompt.mayHold(own)
  }
}
