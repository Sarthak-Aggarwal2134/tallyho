// The sub-session beside Why / Impact (docs/specs/2026-12-27-why-sub-session-design.md), as main keeps it and as the window shows it.
// It branches off the ticket's main session, reads and answers. Its tools can only read; the hooks of the user and of the repo run in it
// as in every session, and what they do is theirs. Its process, its words and what it may do are
// decided in main alone (src/main/side/); here is only what both sides have to know alike.
import type { PageWords } from './pageWords'

/** The most characters of one question, and the most turns that are kept of a ticket. */
export const MAX_QUESTION_CHARS = 4000
export const KEPT_TURNS = 200
/** Of what is typed and not sent, while the chat is in its own window: a field shows more than one question may have, and says so. */
export const MAX_KEPT_CHARS = 5 * MAX_QUESTION_CHARS
/** Of an answer: buttons under it, and the characters of each. */
export const MAX_CHOICES = 4
export const MAX_NEXT = 3
export const MAX_BUTTON_CHARS = 80
export const MAX_FOR_MAIN_CHARS = 2000

/** From this many tokens on, a first question is asked about before it is sent, when the main session's memory has to be read anew. */
export const DEAR_TOKENS = 100_000

/**
 * `waiting`: nothing has come yet. `answering`: words come. `done`. `stopped`: by the user, or as the app or the ticket ended.
 * `failed`: `why` says it, as it is shown.
 */
export type SideTurnState = 'waiting' | 'answering' | 'done' | 'stopped' | 'failed'

/** One question of the user, and what came back. */
export interface SideTurn {
  /** Made by the window: a UUID. The same one never asks twice. */
  id: string
  at: number
  question: string
  /** The part of the page the question is about, as it is headed there. */
  about?: string
  answer: string
  state: SideTurnState
  why?: string
  /** What it looks at just now, such as "Reading retry.ts". Only while it is at work. */
  doing?: string
  /** It asked the user something: a press on one sends that as the next question. */
  choices?: string[]
  /** What the user could ask next. */
  next?: string[]
  /** What the main session could be told to do. The user hands it over with a click. */
  forMain?: string
  /** When it was put into the main session's prompt as a draft. */
  handedAt?: number
}

/**
 * Why nothing can be asked: the ticket was never started, or nothing was ever sent in it; its folder is gone; Claude Code is missing or
 * too old for it.
 */
export type NoSide = 'no-conversation' | 'no-folder' | 'no-claude' | 'old-claude' | /** The file of this chat cannot be read; it is left as it is. */ 'unreadable'

export interface SideChat {
  ticketId: string
  turns: SideTurn[]
  cannot?: NoSide
  /** Up to when it knows the main session. Absent: it has not branched off yet; the next question does that. */
  knowsUntil?: number
  /** The main session went on after that. */
  isBehind?: boolean
  /** What the next question has to read of the main session first, in tokens. Absent: a process is there already, or nobody knows. */
  toRead?: { tokens: number; /** Nothing of it is kept at Anthropic any more: it counts in full. */ isCold: boolean }
}

export interface SideQuestion {
  id: string
  text: string
  about?: string
}

/** What was typed and not sent, or only the part of the page that the next question is about. */
export interface Unsent {
  text: string
  about?: string
}
/**
 * What waits in main for the window that has the chat, or the ticket's page. `question`: a press on "Ask about this" in another window, to be
 * asked there as it would be here. `page`: words of the page and not of the chat, which can be in another window than that.
 */
export interface ForChat extends Unsent {
  /** Counts up, so that none is taken twice. */
  n: number
  question?: string
  page?: PageWords
}
/** All that a window with the chat, or with the whole ticket, has and main has not: told with each letter, as the window can go at any time. */
export interface KeptUnsent {
  /** The `n` up to which it has what waited for it. */
  taken: number
  draft?: Unsent
  /** Typed ones that are held as dear, or on their way. Main knows by the id whether it has one by then. */
  questions: SideQuestion[]
  page?: PageWords
}

/** `reason` is shown as it is. */
export type SideResult = { ok: true } | { ok: false; reason: string }

/** The next words of an answer. They come between two `SideChat`s, each of which has the whole answer so far. */
export interface SideWords {
  ticketId: string
  turnId: string
  /** The whole answer up to now, so that one that is lost does no harm. */
  answer: string
}
