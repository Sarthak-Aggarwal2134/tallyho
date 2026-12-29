// What main and the window have to know alike of a question that can be answered in the app. What is open says openQuestions.ts; who may
// answer, and when, says main (src/main/questions/questionDesk.ts).

/** A question of the main Claude that Claude Code holds open for the app, so that the window can offer an answer to it. */
export interface HeldQuestion {
  /** Of this one request: made by main, and never used again. */
  id: string
  /** The question of the log that it is (`OpenQuestion`). */
  question: string
  /** Its input as it came, as JSON, for the log has long texts cut. Absent when it is more than a card shows: then it is allowed in the terminal alone. */
  json?: string
}

/** `reason` is shown as it is. */
export type QuestionResult = { ok: true } | { ok: false; reason: string }

/** The most characters of what the user tells Claude with a No. */
export const MAX_WHY_CHARS = 4000

/** The most characters of a call that a card shows, the most lines, and how deep a list may stand in a list. */
const MAX_CHARS = 40_000
const MAX_LINES = 2000
const MAX_DEPTH = 40
/** Whether this input is more than a card shows whole. What stands in its texts counts too, as nothing is lost by a No here. */
export function isTooMuch(json: string): boolean {
  if (json.length > MAX_CHARS || json.split('\\n').length > MAX_LINES) return true
  let depth = 0
  for (const c of json) {
    if (c === '{' || c === '[') depth++
    else if (c === '}' || c === ']') depth--
    if (depth > MAX_DEPTH) return true
  }
  return false
}
export const TOO_MUCH = 'This call is too long to show all of it here, so it can be allowed in the terminal only.'
