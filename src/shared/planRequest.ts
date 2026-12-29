// The request for a plan, which the tab Plan types for the user to send: its words, and those about it.

const WORDS = 'Change nothing yet. Present your plan to me with numbered steps, so that I can comment on each of them.'
/**
 * Claude Code's own command, so that the turn is in plan mode from its first line, also in a session that edits without asking. Asked for
 * plan mode in words alone, Claude has to go there itself: tried with 2.1.358 on 27 December 2026 (docs/architecture/plans.md). A command
 * is one only at the beginning of the prompt.
 */
export const ASK_PLAN_PROMPT = `/plan ${WORDS}`

const onOneLine = (prompt: string): string => prompt.replace(/\s+/g, ' ').trim()
/** Whether a prompt that was sent is the request. Claude Code can tell of it with the command in front or without. */
export const holdsPlanRequest = (prompt: string): boolean => [WORDS, ASK_PLAN_PROMPT].some((words) => onOneLine(prompt).startsWith(words))
/** Its words went behind others, so they were no command: the request is not there any more, and no plan mode has begun. */
export const spoilsPlanRequest = (prompt: string): boolean => onOneLine(prompt).includes(WORDS) && !holdsPlanRequest(prompt)

/**
 * For the request for a plan while something may stand in the prompt, and for whatever else the app would type while that request may. Said
 * is what `isEmpty()` of the gate takes as an end: a prompt that Claude Code tells of, and Ctrl+C while nothing runs, which clears it.
 */
export const TEXT_IN_PROMPT =
  "There may be text in Claude Code's prompt, and nothing is typed behind it. Send it, or press Ctrl+C in the terminal once while Claude is not working, which clears it. Then try again."
const SINCE = 'The app hears of plans from Claude Code 2.1.356 on'
/** Why it was not typed, and what helps. */
export const PLAN_REFUSED = {
  textInPrompt: TEXT_IN_PROMPT,
  /** Of a session that runs: its plugin has no hook for plans. */
  oldSession: `${SINCE}, and this session runs an older one. Update Claude Code, then resume the session.`,
  oldClaude: `${SINCE}. Update it first.`
} as const

/** The notices of a session that tell of this request and of nothing else: the window knows by them that it is over. */
export const PLAN_NOTICE = {
  notTyped: "Couldn't type the request for a plan. Ask for it again once Claude Code is ready.",
  textInPrompt: TEXT_IN_PROMPT,
  maybeLost: 'Claude Code may have missed the request for a plan. Ask for it again once its question is answered.',
  noConversation: 'Claude Code had kept no conversation, so a new one has begun, and the request for a plan was not typed. Send the ticket first, then ask again.'
} as const
