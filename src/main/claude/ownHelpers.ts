// Claude Code starts helpers of its own too, such as the one that writes the summary of a conversation, and a SubagentStop hook tells of their end
// as of any other. By its documents they have no type, or in a session that runs as an agent the name of that agent. Their last message is
// nobody's report, and that one's is the whole conversation in short: it goes into neither the log nor the window.
import type { TdEvent } from '@shared/events'
import { MAIN, typeAskedFor } from '@shared/helpersAtWork'
import { processGone } from '@shared/status'
import { clip } from '@shared/text'

type HelperStop = Extract<TdEvent, { kind: 'helper-stop' }>

/** What is known of a ticket's process. */
interface Session {
  /** The agent that the main Claude runs as. */
  agent?: string
  /** Helpers that made a call, or that a call or a Stop has named. Claude Code's own are never among them. */
  real: Set<string>
  /** Open calls that can have started a helper: whose they are, and the type it has, undefined when the call does not say. */
  starts: Map<string, { by: string; type: string | undefined }>
  /** Whom a message was sent to: a helper by its id or by a name. */
  sentTo: Set<string>
  /** Something works in the background that has helpers which nothing names. */
  hasUnnamed: boolean
}

/** Tools that can start a helper without a word of its type. */
const MAY_START: ReadonlySet<string> = new Set(['Skill', 'Workflow'])
/** Background tasks with helpers of their own. */
const WITH_HELPERS: ReadonlySet<string> = new Set(['workflow', 'teammate'])

const MAX_DOUBTFUL = 2000
const NOT_KEPT = "[Not kept: it reads as Claude Code's own summary of the conversation.]"
/** As Claude Code 2.1.358 wrote it. */
const readsAsSummary = (text: string): boolean => /<summary>[\s\S]*<\/summary>\s*$/.test(text)

function without(e: HelperStop): HelperStop {
  const rest = { ...e }
  delete rest.lastMessage
  return rest
}

export interface OwnHelpers {
  /** Takes each event of a ticket's process, with the body it was made of, and gives it back as it may be kept. */
  clean(ticketId: string, e: TdEvent, body: unknown): TdEvent
}

export function createOwnHelpers(): OwnHelpers {
  const sessions = new Map<string, Session>()

  function sessionOf(ticketId: string): Session {
    const known = sessions.get(ticketId)
    if (known) return known
    const s: Session = { real: new Set(), starts: new Map(), sentTo: new Set(), hasUnnamed: false }
    sessions.set(ticketId, s)
    return s
  }

  /** With whoever made them its calls are over. A helper in the background goes on after the turn of the main Claude. */
  function over(s: Session, by: string): void {
    for (const [id, start] of s.starts) if (start.by === by) s.starts.delete(id)
  }

  function hear(s: Session, e: TdEvent, body: unknown): void {
    if ('agentId' in e && e.agentId !== undefined) s.real.add(e.agentId)
    else if (typeof body === 'object' && body !== null) {
      const { agent_id: helper, agent_type: name } = body as Record<string, unknown>
      if (!helper && typeof name === 'string' && name !== '') s.agent = name
    }
    switch (e.kind) {
      case 'tool-start': {
        const by = e.agentId ?? MAIN
        if (e.tool === 'Agent') s.starts.set(e.toolUseId, { by, type: typeAskedFor(e) })
        else if (MAY_START.has(e.tool)) s.starts.set(e.toolUseId, { by, type: undefined })
        const to = e.tool === 'SendMessage' ? e.input['to'] : undefined
        if (typeof to === 'string') s.sentTo.add(to)
        break
      }
      case 'tool-end':
        s.starts.delete(e.toolUseId)
        if (e.launchedAgentId !== undefined) s.real.add(e.launchedAgentId)
        break
      case 'turn-stop':
        s.hasUnnamed = e.backgroundTasks.some((t) => t.status === 'running' && WITH_HELPERS.has(t.type))
        for (const t of e.backgroundTasks) s.real.add(t.id)
        over(s, MAIN)
        break
      case 'interrupt':
      case 'turn-failed':
        over(s, MAIN)
        break
      default:
    }
  }

  function cleanStop(s: Session, e: HelperStop): HelperStop {
    const text = e.lastMessage
    if (text === undefined || s.real.has(e.agentId) || s.sentTo.has(e.agentId)) return e
    const hasName = e.agentType === s.agent
    // Whether it could be one that a call has started, and that has done nothing but speak.
    const mayBeReal = s.hasUnnamed || [...s.starts.values()].some(({ type }) => type === undefined || type === e.agentType) || [...s.sentTo].some((to) => !s.real.has(to))
    if (hasName && !mayBeReal) return without(e)
    // Without the name it is Claude Code's own only if its hooks do not say as whom the session runs.
    if (readsAsSummary(text) && (hasName || !mayBeReal)) return { ...e, lastMessage: NOT_KEPT }
    if (!hasName || text.length <= MAX_DOUBTFUL) return e
    return { ...e, lastMessage: `${clip(text, MAX_DOUBTFUL)}… [Cut: ${text.length.toLocaleString('en-US')} characters. It may be of Claude Code's own helper.]` }
  }

  return {
    clean(ticketId, e, body) {
      if (processGone(e)) {
        sessions.delete(ticketId)
        return e
      }
      const s = sessionOf(ticketId)
      if (e.kind === 'helper-stop') {
        over(s, e.agentId)
        return cleanStop(s, e)
      }
      hear(s, e, body)
      return e
    }
  }
}
