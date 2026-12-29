// The way of a draft into a ticket's terminal: typed for the user's press, without Enter, and never while Claude Code may wait for an answer. The comments
// on lines (reviewDesk.ts) and "What people get" (people/peopleDesk.ts) go it.
import { setTimeout as pause } from 'node:timers/promises'
import { PASTE_REFUSED } from '@shared/ipc'
import { TEXT_IN_PROMPT } from '@shared/planRequest'
import type { CommandOutcome } from '../sessions/sessionManager'

export interface TerminalWay {
  isRunning(ticketId: string): boolean
  /** A paste without Enter, now or not at all. */
  paste(ticketId: string, text: string): CommandOutcome
  /** Puts a text on the clipboard. Absent in tests that do not need it. */
  copy?(text: string): void
  /** Claude Code may have a question on screen. */
  hasQuestion(ticketId: string): Promise<boolean>
  /** How long a session that has just begun may take until it can be typed into, and how often that is tried. Tests set them. */
  waitMs?: number
  tryMs?: number
}

export interface TypedWords {
  notRunning: string
  /** A second press while the first one still waits. */
  onItsWay: string
  /** What was to be typed is not there any more. */
  nothing: string
}
/** `of`: what the draft is made of, now. Another one is made anew, and without one there is nothing to type. */
export interface Draft {
  of(): string | undefined
  make(): Promise<string | { tooLong: string }>
}
export type Typed = { ok: true } | { ok: false; reason: string }

const WAIT_MS = 45_000
const TRY_MS = 300
const refused = (reason: string): Typed => ({ ok: false, reason })

export interface Typist {
  /** All of one press: a second one of the ticket is refused until `work` is over. */
  begin(ticketId: string, work: () => Promise<Typed>): Promise<Typed>
  /** Only within `begin`. It nears the terminal again and again for a while: a session that was resumed a moment ago takes nothing yet. */
  type(ticketId: string, draft: Draft): Promise<Typed>
}

export function createTypist(deps: TerminalWay & { now(): number }, words: TypedWords): Typist {
  /** Tickets with something on its way into the terminal. */
  const typing = new Set<string>()
  const notTyped: Record<Exclude<CommandOutcome, 'ok'>, string> = {
    'not-running': words.notRunning,
    'trust-question': `${PASTE_REFUSED.trustQuestion}.`,
    'not-ready': `${PASTE_REFUSED.notReady}. Try again in a moment.`,
    'text-in-prompt': TEXT_IN_PROMPT
  }
  return {
    async begin(ticketId, work) {
      if (!deps.isRunning(ticketId)) return refused(words.notRunning)
      if (typing.has(ticketId)) return refused(words.onItsWay)
      typing.add(ticketId)
      try {
        return await work()
      } finally {
        typing.delete(ticketId)
      }
    },

    async type(ticketId, draft) {
      let seen: string | undefined
      let text = ''
      const until = deps.now() + (deps.waitMs ?? WAIT_MS)
      for (;;) {
        const its = draft.of()
        if (its === undefined) return refused(words.nothing)
        if (its !== seen) {
          seen = its
          const made = await draft.make()
          if (typeof made !== 'string') return refused(made.tooLong)
          text = made
          // It can have become another one meanwhile.
          continue
        }
        // Last, right before the paste: the text could answer it.
        if (await deps.hasQuestion(ticketId)) return refused('Claude Code may have a question open. Answer it in the terminal first.')
        if (draft.of() !== seen) continue
        const outcome = deps.paste(ticketId, text)
        if (outcome === 'ok') return { ok: true }
        // A session that was resumed a moment ago.
        if (outcome !== 'not-ready' || deps.now() >= until) return refused(notTyped[outcome])
        await pause(deps.tryMs ?? TRY_MS)
      }
    }
  }
}
