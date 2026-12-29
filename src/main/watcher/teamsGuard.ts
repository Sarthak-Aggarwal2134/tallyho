// What a Teams check may do. Claude Code asks the app before every tool call (the hook of writeWatcherPlugin), and what is not
// written down here is refused, whatever a message, the model or the user's own allow rules say. The same connector opens mail, files
// and the calendar, and it can write in the user's name. A Teams check never runs without this.
import * as z from 'zod'
import { TEAMS_REPORT, teamsTools } from '@shared/watcherTools'
import type { TeamsFound } from './teamsFound'

const askedSchema = z.object({ hook_event_name: z.literal('PreToolUse'), tool_name: z.string(), tool_input: z.unknown(), tool_use_id: z.string().min(1) })

export interface TeamsGuard {
  /** `asked`: the body of the hook. */
  permits(asked: unknown): boolean
  /** What it said to a call; undefined for one that it was never asked about. */
  said(callId: string): 'permitted' | 'refused' | undefined
  /** From now on nothing is allowed: the check is over, or being stopped. */
  end(): void
}

/**
 * The two known addresses of a chat, whole: its messages, or one of them. Not one with `/replies/`, which gives the first message of
 * the thread under the name of the reply.
 */
const ADDRESS = /^teams:\/\/\/chats\/([^/?#\s]+)\/messages(?:\/\d{13})?$/

/**
 * One field with such an address and nothing else. What the field is called is not documented, and does not matter: under a wrong
 * name the connector opens nothing. The id is compared as it is written, and never decoded: only as it was found, or as a link has it.
 */
function isOfFoundChat(input: object, found: Pick<TeamsFound, 'hasChat'>): boolean {
  const [address, ...others]: unknown[] = Object.values(input)
  if (typeof address !== 'string' || others.length > 0 || Array.isArray(input)) return false
  const id = ADDRESS.exec(address)?.[1]
  if (id === undefined) return false
  const plain = id.replace('%3A', ':').replace('%40', '@')
  return found.hasChat(plain) && (id === plain || id === encodeURIComponent(plain))
}

/** `server`: how the tools of the connector begin (teamsServer). */
export function createTeamsGuard(o: { server: string; found: Pick<TeamsFound, 'hasChat'> }): TeamsGuard {
  const t = teamsTools(o.server)
  const answers = new Map<string, 'permitted' | 'refused'>()
  let isOver = false

  function isAllowed(tool: string, input: unknown): boolean {
    if (isOver || typeof input !== 'object' || input === null) return false
    if (tool === t.read) return isOfFoundChat(input, o.found)
    // These read nothing but Teams, and the app looks at a report itself.
    return tool === t.search || tool === t.chats || tool === t.channel || tool === TEAMS_REPORT
  }

  return {
    permits(asked) {
      const call = askedSchema.safeParse(asked).data
      if (!call) return false
      const answer = isAllowed(call.tool_name, call.tool_input) ? 'permitted' : 'refused'
      answers.set(call.tool_use_id, answer)
      return answer === 'permitted'
    },
    said: (callId) => answers.get(callId),
    end: () => void (isOver = true)
  }
}
