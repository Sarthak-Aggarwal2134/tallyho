// Holds a run of Claude Code to the tools that only read (`SIDE_TOOLS`, and `code` where it was lent), whatever its flags came to: each line in which it says what it
// has is looked at, and each call of another tool. Shared by the side conversations (src/main/side/), the board (src/main/board/) and the look for matches (src/main/matches/).
import { basename } from 'node:path'
import { CODE_SERVER, CODE_TOOL } from '@shared/codeTool'
import { plainText } from '@shared/sanitize'
import { shorten } from '@shared/text'
import { SIDE_TOOLS } from './args'

export type Json = Record<string, unknown>
export const isJson = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
export const listOf = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isJson) : [])

const MAX_NAME_CHARS = 80
const nameOf = (v: unknown): string => shorten(plainText(typeof v === 'string' ? v.slice(0, 1000) : ''), MAX_NAME_CHARS)

const ENDED = 'so the app ended it. It may only read.'

export interface ToolWatch {
  /** Why the run must not go on, by the line that says what it has. What cannot be read counts as too much. */
  tooMuch(init: Json): string | undefined
  /** The same by any other line. `blocks`: those of Claude's message in it. */
  ranOther(line: Json, blocks: readonly Json[]): string | undefined
  isAllowed(name: unknown): boolean
}

/**
 * `who`: what the run is, for the user. `answers`: a tool that Claude Code itself adds for the answer, and that does nothing else. `tools`: none, for a
 * run that gets all it needs with its question. `hasCode`: it was started with the tool that asks the code index, and with the server of that one.
 */
export function createToolWatch(who: string, { answers, tools = SIDE_TOOLS, hasCode = false }: { answers?: string; tools?: readonly string[]; hasCode?: boolean } = {}): ToolWatch {
  const has: readonly unknown[] = hasCode ? [...tools, CODE_TOOL] : tools
  const isAllowed = (name: unknown): boolean => has.includes(name) || (answers !== undefined && name === answers)
  /** Calls of a tool that it does not have, by their id: Claude tries one now and then, and Claude Code refuses it. */
  const refused = new Map<string, string>()
  const used = (name: string): string => `The ${who} used another tool than those that read (${name}), ${ENDED}`

  return {
    isAllowed,
    tooMuch({ tools: its, mcp_servers: servers }) {
      if (!Array.isArray(its) || !Array.isArray(servers)) return `Claude Code did not say which tools the ${who} has, ${ENDED}`
      const other = its.find((t) => !isAllowed(t))
      if (other !== undefined) return `The ${who} had another tool than those that read (${nameOf(other)}), ${ENDED}`
      const others = servers.filter((s) => !(hasCode && isJson(s) && s['name'] === CODE_SERVER))
      return others.length > 0 ? `The ${who} had an MCP server (${nameOf(listOf(others)[0]?.['name'])}), ${ENDED}` : undefined
    },
    ranOther(line, blocks) {
      for (const b of blocks) {
        if (typeof b['type'] !== 'string' || !b['type'].endsWith('tool_use') || (b['type'] === 'tool_use' && isAllowed(b['name']))) continue
        // One that runs at Anthropic or on a server was never refused by Claude Code.
        if (b['type'] !== 'tool_use' || typeof b['id'] !== 'string') return used(nameOf(b['name']))
        refused.set(b['id'], nameOf(b['name']))
      }
      // It has none of the others, so each of their calls comes back as an error. If one does not, something ran that must not.
      if (line['type'] !== 'user' || !isJson(line['message'])) return undefined
      const ran = listOf(line['message']['content']).find((b) => b['type'] === 'tool_result' && refused.has(String(b['tool_use_id'])) && b['is_error'] !== true)
      return ran && used(refused.get(String(ran['tool_use_id']))!)
    }
  }
}

/** What a call of one of them does, in a few words. `says`: the verbs, as the sentence around it wants them. */
export function doingOf({ name, input }: Json, says: Record<(typeof SIDE_TOOLS)[number] | 'code', string>): string {
  const given = isJson(input) ? input : {}
  const word = (key: string): string => (typeof given[key] === 'string' ? plainText(given[key].slice(0, 1000)) : '')
  const what = name === CODE_TOOL ? `${says.code} ${word('name') || 'the code'}` : name === 'Read' ? `${says.Read} ${basename(word('file_path')) || 'a file'}` : name === 'Grep' ? `${says.Grep} ${word('pattern') || 'words'}` : `${says.Glob} ${word('pattern') || 'files'}`
  return shorten(what, MAX_NAME_CHARS)
}
