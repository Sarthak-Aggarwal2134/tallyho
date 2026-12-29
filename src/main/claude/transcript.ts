// How much a conversation held when it was last used, from the end of Claude Code's own record of it: for a side conversation (side/) and for the
// meter of Claude's memory (memory/). That is no interface of Claude
// Code's: whatever is not as expected means that nobody knows, and never a guess.
import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { isSessionId } from '@shared/sessionId'

/** Where Claude Code keeps what is the user's: its settings and its records. */
export const claudeConfigDir = (env: NodeJS.ProcessEnv = process.env): string => env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude')
export const claudeProjectsDir = (env: NodeJS.ProcessEnv = process.env): string => join(claudeConfigDir(env), 'projects')

/** One answer with all that belongs to it can be long, and the file many times that. */
const END_BYTES = 1024 * 1024

export interface LastUse {
  /** All that the last answer had before it, and itself. */
  tokens: number
  at?: number
  model?: string
}

type Json = Record<string, unknown>
const isJson = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The end of a plain file in this folder, without the line that it begins in. Undefined for everything else. */
async function endOf(projects: string, folder: string, name: string): Promise<string | undefined> {
  try {
    const dir = join(await realpath(projects), folder)
    if (!(await lstat(dir)).isDirectory()) return undefined
    // Not through a link, and without waiting at a pipe.
    const file = await open(join(dir, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const found = await file.stat()
      if (!found.isFile()) return undefined
      const from = Math.max(0, found.size - END_BYTES)
      const { buffer, bytesRead } = await file.read(Buffer.alloc(found.size - from), 0, found.size - from, from)
      const text = buffer.toString('utf8', 0, bytesRead)
      return from === 0 ? text : text.slice(text.indexOf('\n') + 1)
    } finally {
      await file.close()
    }
  } catch {
    return undefined
  }
}

/** Its memory was made shorter since the last answer, and nobody has said to what. */
export type Shortened = 'shortened'

function useIn(text: string): LastUse | Shortened | undefined {
  for (const line of text.split('\n').reverse()) {
    if (!line.includes('"usage"') && !line.includes('compact_boundary')) continue
    let said: unknown
    try {
      said = JSON.parse(line)
    } catch {
      continue
    }
    if (!isJson(said)) continue
    if (said['type'] === 'system' && said['subtype'] === 'compact_boundary') return 'shortened'
    const { message } = said
    if (said['type'] !== 'assistant' || said['isSidechain'] === true || said['isApiErrorMessage'] === true || !isJson(message) || !isJson(message['usage'])) continue
    const { model, usage } = message as { model?: unknown; usage: Json }
    if (model === '<synthetic>') continue
    const counts = ['input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens', 'output_tokens'].map((k) => usage[k] ?? 0)
    const tokens = counts.reduce<number>((n, c) => n + (typeof c === 'number' ? c : NaN), 0)
    if (!(tokens > 0)) return undefined
    const at = typeof said['timestamp'] === 'string' ? Date.parse(said['timestamp']) : NaN
    return { tokens, ...(Number.isFinite(at) && { at }), ...(typeof model === 'string' && { model }) }
  }
  return undefined
}

/** What the conversation held when it was last used, in the folder it works in. Undefined when nobody knows. */
export async function readUse(projects: string, cwd: string, sessionId: string): Promise<LastUse | Shortened | undefined> {
  if (!isSessionId(sessionId)) return undefined
  const real = await realpath(cwd).catch(() => cwd)
  for (const path of new Set([real, cwd])) {
    // As Claude Code names them. It shortens a long one in a way of its own: that one is not found.
    const text = await endOf(projects, path.replace(/[^a-zA-Z0-9]/g, '-'), `${sessionId}.jsonl`)
    if (text !== undefined) return useIn(text)
  }
  return undefined
}

/** For whoever needs the number alone. */
export async function lastUse(projects: string, cwd: string, sessionId: string): Promise<LastUse | undefined> {
  const use = await readUse(projects, cwd, sessionId)
  return use === 'shortened' ? undefined : use
}
