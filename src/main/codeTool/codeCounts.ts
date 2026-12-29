// How often a session looks for something in the code, by which way, and how much comes back: by these numbers a trial of the tool `code` is judged.
// Numbers alone, for the log: no name, no path and no word of anybody.
import { CODE_TOOL } from '@shared/codeTool'

const KINDS = ['code', 'Grep', 'Glob', 'Read', 'Bash'] as const
/** `Bash`: with grep or rg in it. */
export type CallKind = (typeof KINDS)[number]
export type Counts = Partial<Record<'main' | 'helpers', Partial<Record<CallKind, { calls: number; chars: number }>>>>

/** At the place of a command, not in a text: at the begin, or behind what begins another one. */
const SEARCHES = /(?:^|[|;&(\n]|\bxargs\s(?:-\S+\s)*|\bgit\s|\w=\S*\s)\s*(?:\S*\/)?(?:grep|rg|egrep|fgrep)\s/

export function kindOfCall(tool: unknown, input: unknown): CallKind | undefined {
  if (tool === CODE_TOOL) return 'code'
  if (tool === 'Grep' || tool === 'Glob' || tool === 'Read') return tool
  const command = typeof input === 'object' && input !== null && 'command' in input ? input.command : undefined
  return tool === 'Bash' && typeof command === 'string' && SEARCHES.test(command) ? 'Bash' : undefined
}

/** The characters of all texts in an answer. What kind of answer it is (`type`) is none. */
export function sizeOf(response: unknown): number {
  if (typeof response === 'string') return response.length
  if (typeof response !== 'object' || response === null) return 0
  return Object.entries(response).reduce((n, [key, value]) => n + (key === 'type' ? 0 : sizeOf(value)), 0)
}

/** With one more call, by the body of the hook PostToolUse. Unchanged when it is none that counts. */
export function countCall(counts: Counts, body: unknown): Counts {
  if (typeof body !== 'object' || body === null) return counts
  const { tool_name: tool, tool_input: input, tool_response: response, agent_id: helper } = body as Record<string, unknown>
  const kind = kindOfCall(tool, input)
  if (!kind) return counts
  const who = typeof helper === 'string' && helper !== '' ? 'helpers' : 'main'
  const before = counts[who]?.[kind] ?? { calls: 0, chars: 0 }
  return { ...counts, [who]: { ...counts[who], [kind]: { calls: before.calls + 1, chars: before.chars + sizeOf(response) } } }
}

export function countWords(counts: Counts): string {
  return (['main', 'helpers'] as const)
    .flatMap((who) => {
      const own = counts[who]
      return own ? [`${who}: ${KINDS.flatMap((kind) => (own[kind] ? [`${kind} ${own[kind].calls} (${own[kind].chars} characters)`] : [])).join(', ')}`] : []
    })
    .join('; ')
}

export interface CodeCounts {
  /** The body of a PostToolUse hook of this ticket's process. */
  onCall(ticketId: string, body: unknown): void
  onTurn(ticketId: string): void
  /** The tickets with a process now: what was counted for any other is over. */
  onRunning(ticketIds: readonly string[]): void
}

export function createCodeCounts(log: (line: string) => void): CodeCounts {
  const all = new Map<string, Counts>()
  /** What the log has already. */
  const said = new Map<string, Counts>()
  /** Which session of this run of the app: two at once would not be told apart, and a key of a ticket is no number. */
  const numbers = new Map<string, number>()
  let last = 0
  const say = (id: string): void => {
    const counts = all.get(id)
    if (!counts || counts === said.get(id)) return
    said.set(id, counts)
    log(`Searches, session ${numbers.get(id)}: ${countWords(counts)}`)
  }
  return {
    onCall(id, body) {
      const before = all.get(id) ?? {}
      const now = countCall(before, body)
      if (now === before) return
      all.set(id, now)
      if (!numbers.has(id)) numbers.set(id, ++last)
    },
    onTurn: say,
    onRunning(ids) {
      for (const id of [...all.keys()].filter((x) => !ids.includes(x))) {
        say(id)
        for (const map of [all, said, numbers]) map.delete(id)
      }
    }
  }
}
