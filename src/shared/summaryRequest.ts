// The request for a new summary, which Refresh and "Ask Claude for the story" type for the user to send: its words, and those about it.

/** Names the skill `trace-impact` (src/main/claude/impactSkill.ts). A shorter form, without the ways and the ideas, was tried with the real Claude Code. */
export const REFRESH_PROMPT = 'Use the trace-impact skill, then send the summary with the affected places, the story, the other ways and the ideas behind the change to the dashboard.'
/** Without a copy of the repo nothing is changed there, so there is nothing to trace. */
export const REFRESH_WITHOUT_COPY = 'Please update the dashboard summary with update_summary.'

const onOneLine = (s: string): string => s.replace(/\s+/g, ' ')
/** Whether the request is in a prompt that was sent. The user may have written something around it. */
export const holdsRequest = (prompt: string): boolean => [REFRESH_PROMPT, REFRESH_WITHOUT_COPY].some((words) => onOneLine(prompt).includes(words))

/** The notices of a session that tell of this request and of nothing else: the window knows by them that it is over. */
export const REFRESH_NOTICE = {
  notTyped: "Couldn't type into Claude Code. Type your request in the terminal.",
  maybeLost: 'Claude Code may have missed the request for a new summary. Ask for it again once its question is answered.',
  noConversation: 'Claude Code had kept no conversation, so a new one has begun, and the request for a new summary was not typed. Send the ticket first, then ask again.'
} as const
